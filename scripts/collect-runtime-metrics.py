#!/usr/bin/python3
"""Read host CPU and an anonymous nginx status log. No requests or network calls."""
import collections
import argparse
import json
import math
import os
from pathlib import Path
import signal
import stat
import threading
import time

INTERVAL = 10
WINDOW = 300
LOG = Path('/var/log/alina-runtime-metrics/access.log')
OUTPUT = Path('/srv/alina-preprod/runtime-metrics/snapshot.json')


def cpu_counters(path=Path('/proc/stat')):
    fields = [int(value) for value in path.read_text().splitlines()[0].split()[1:9]]
    if len(fields) != 8:
        raise ValueError('cpu')
    # guest time is already included in user/nice; do not add it twice.
    return sum(fields), fields[3] + fields[4]


def cpu_percent(previous, current):
    total, idle = current[0] - previous[0], current[1] - previous[1]
    if total <= 0 or idle < 0 or idle > total:
        return None
    return 100 * (1 - idle / total)


def memory_sample(path=Path('/proc/meminfo')):
    """Use MemAvailable (including reclaimable cache), not just MemFree."""
    try:
        fields = {}
        for line in path.read_text().splitlines():
            name, _, value = line.partition(':')
            if name in ('MemTotal', 'MemAvailable'):
                parts = value.split()
                if len(parts) != 2 or parts[1] != 'kB':
                    return None
                fields[name] = int(parts[0]) * 1024
        total, available = fields['MemTotal'], fields['MemAvailable']
        if total <= 0 or not 0 <= available <= total:
            return None
        used = total - available
        return {'totalBytes': total, 'availableBytes': available, 'usedBytes': used,
                'usedPercent': round(100 * used / total, 2)}
    except (OSError, ValueError, KeyError):
        return None


class LogTail:
    """Follow rename/reopen and truncation without rereading historical lines."""
    def __init__(self, path):
        self.path = Path(path)
        self.streams = []
        self.started = None
        self.incomplete = False
        self.first_open = True

    def read(self, now):
        result = []
        try:
            info = self.path.stat()
            identity = (info.st_dev, info.st_ino)
            if not any(item['identity'] == identity for item in self.streams):
                fd = os.open(self.path, os.O_RDONLY | os.O_NOFOLLOW)
                stream = os.fdopen(fd, 'rb')
                actual = os.fstat(fd)
                if not stat.S_ISREG(actual.st_mode):
                    stream.close()
                    raise ValueError('log')
                if self.first_open:
                    stream.seek(0, os.SEEK_END)
                    self.first_open = False
                    self.started = now
                self.streams.append({'identity': (actual.st_dev, actual.st_ino),
                                     'stream': stream, 'activeAt': now})
            if len(self.streams) > 4:
                raise ValueError('rotations')
            budget = 1024 * 1024
            for item in list(self.streams):
                stream = item['stream']
                if os.fstat(stream.fileno()).st_size < stream.tell():
                    # copytruncate can lose unread data; restart coverage honestly.
                    stream.seek(0)
                    self.started = now
                while budget > 0:
                    offset = stream.tell()
                    line = stream.readline(min(256, budget))
                    if not line:
                        break
                    if not line.endswith(b'\n'):
                        stream.seek(offset)
                        if len(line) >= 256:
                            raise ValueError('line')
                        break
                    budget -= len(line)
                    item['activeAt'] = now
                    parts = line.split()
                    if len(parts) != 2:
                        raise ValueError('format')
                    at, status_code = float(parts[0]), int(parts[1])
                    if not math.isfinite(at) or not 100 <= status_code <= 599:
                        raise ValueError('format')
                    if now - WINDOW <= at <= now + 1:
                        result.append((at, status_code))
                if item['identity'] != identity and now - item['activeAt'] > 30:
                    stream.close()
                    self.streams.remove(item)
            # Backlog is not reported as zero/low traffic. Drain on following ticks.
            self.incomplete = any(os.fstat(item['stream'].fileno()).st_size > item['stream'].tell()
                                  for item in self.streams)
            return result
        except Exception:
            self.incomplete = True
            return result

    def close(self):
        for item in self.streams:
            item['stream'].close()
        self.streams.clear()


class Window:
    def __init__(self, started):
        self.started = started
        self.cpu = collections.deque()
        # Per-second status buckets keep memory bounded even at high request rates.
        self.traffic = {}

    def add_cpu(self, start, end, value):
        if value is not None and end > start:
            self.cpu.append((start, end, value))

    def add_requests(self, entries):
        for at, code in entries:
            bucket = self.traffic.setdefault(int(at), [0, 0, 0])
            bucket[0] += 1
            bucket[1] += int(code >= 500)
            bucket[2] += int(400 <= code < 500)

    def snapshot(self, now, traffic_started, traffic_complete):
        cutoff = max(self.started, now - WINDOW)
        while self.cpu and self.cpu[0][1] <= cutoff:
            self.cpu.popleft()
        for second in list(self.traffic):
            if second < math.floor(cutoff):
                del self.traffic[second]
        weighted = [(min(end, now) - max(start, cutoff), value)
                    for start, end, value in self.cpu if end > cutoff and start < now]
        cpu_seconds = sum(duration for duration, _ in weighted)
        average = sum(duration * value for duration, value in weighted) / cpu_seconds if cpu_seconds else None
        peak = max((value for _, value in weighted), default=None)
        # Use complete one-second buckets: denominator and counts cover the same interval.
        traffic_end = math.floor(now)
        traffic_cutoff = max(math.ceil(self.started), traffic_end - WINDOW, math.ceil(traffic_started or now))
        traffic_seconds = max(0, traffic_end - traffic_cutoff)
        counts = [sum(bucket[i] for second, bucket in self.traffic.items() if traffic_cutoff <= second < traffic_end)
                  for i in range(3)]
        observed = min(cpu_seconds, traffic_seconds) if traffic_complete else 0
        traffic = None
        if traffic_complete and traffic_seconds > 0:
            traffic = {'requests': counts[0], 'requestsPerSecond': round(counts[0] / traffic_seconds, 3),
                       'serverErrors': counts[1], 'clientErrors': counts[2],
                       'serverErrorPercent': round(100 * counts[1] / counts[0], 2) if counts[0] else 0,
                       'clientErrorPercent': round(100 * counts[2] / counts[0], 2) if counts[0] else 0}
        return {'schemaVersion': 1, 'sampleSeconds': INTERVAL, 'windowSeconds': WINDOW,
                'observedSeconds': round(observed, 1), 'ready': observed >= WINDOW - 1,
                'updatedAt': __import__('datetime').datetime.fromtimestamp(now, __import__('datetime').timezone.utc).isoformat(),
                'cpu': {'averagePercent': round(average, 2), 'peakPercent': round(peak, 2)} if average is not None else None,
                'traffic': traffic}


def atomic_snapshot(path, value):
    temporary = path.with_suffix('.tmp')
    with temporary.open('w') as stream:
        json.dump(value, stream, allow_nan=False, separators=(',', ':'))
    temporary.chmod(0o644)
    os.replace(temporary, path)


def main():
    parser = argparse.ArgumentParser(description='Collect anonymous host and site metrics')
    parser.add_argument('--log', type=Path, default=LOG)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    stopped = threading.Event()
    def stop(_signal, _frame):
        stopped.set()
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    tail = LogTail(args.log)
    now = time.time()
    window = Window(now)
    previous_cpu = cpu_counters()
    previous_time = now
    previous_mono = time.monotonic()
    try:
        while not stopped.is_set():
            now = time.time()
            mono = time.monotonic()
            current_cpu = cpu_counters()
            elapsed = mono - previous_mono
            if elapsed > 25 or now < previous_time or abs((now - previous_time) - elapsed) > 2:
                window = Window(now)
                tail.started = now
            elif elapsed > 0.1:
                window.add_cpu(previous_time, now, cpu_percent(previous_cpu, current_cpu))
            entries = tail.read(now)
            window.add_requests(entries)
            snapshot = window.snapshot(now, tail.started, not tail.incomplete)
            snapshot['memory'] = memory_sample()
            atomic_snapshot(args.output, snapshot)
            previous_cpu, previous_time, previous_mono = current_cpu, now, mono
            stopped.wait(max(0, INTERVAL - (time.monotonic() - mono)))
    finally:
        tail.close()


if __name__ == '__main__':
    try:
        main()
    except Exception:
        # Never log log contents, paths, request information or arbitrary exceptions.
        print('Runtime metrics collector failed.', file=__import__('sys').stderr)
        raise SystemExit(1)
