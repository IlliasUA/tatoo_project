#!/usr/bin/env python3
"""Move the single host metrics collector from preprod to production."""

import json
import os
from pathlib import Path
import pwd
import grp
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone


STAGE = Path(__file__).resolve().parent
PREPROD = Path('/etc/nginx/sites-available/alina-preprod')
PRODUCTION = Path('/etc/nginx/sites-available/alina-production-https')
UNIT = Path('/etc/systemd/system/alina-runtime-metrics.service')
ROTATE = Path('/etc/logrotate.d/alina-runtime-metrics')
COLLECTOR = Path('/usr/local/lib/alina-runtime-metrics/collector.py')
MAP = Path('/etc/nginx/conf.d/alina-runtime-metrics.conf')
LOG_DIR = Path('/var/log/alina-production-runtime-metrics')
OUTPUT_DIR = Path('/srv/alina-production/runtime-metrics')
OUTPUT = OUTPUT_DIR / 'snapshot.json'
METRICS_BLOCK = (
    '    # BEGIN production-runtime-metrics\n'
    '    access_log /var/log/nginx/access.log combined;\n'
    '    access_log /var/log/alina-production-runtime-metrics/access.log alina_runtime_metrics buffer=16k flush=1s if=$alina_metrics_log;\n'
    '    # END production-runtime-metrics\n\n'
)


def run(*args, timeout=30):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=timeout)


def put(path, content, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f'.{path.name}.', delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(content)
    try:
        temporary.chmod(mode)
        os.chown(temporary, 0, 0)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def fresh_snapshot():
    for _ in range(35):
        try:
            data = json.loads(OUTPUT.read_text())
            at = datetime.fromisoformat(data['updatedAt'])
            if (datetime.now(timezone.utc) - at).total_seconds() < 30 and data.get('cpu') and data.get('memory'):
                return data
        except (OSError, ValueError, KeyError, TypeError):
            pass
        time.sleep(1)
    raise RuntimeError('Production snapshot was not written with CPU and RAM')


def main():
    if os.geteuid() != 0:
        raise RuntimeError('Run with sudo on the server')
    if not MAP.is_file() or 'log_format alina_runtime_metrics' not in MAP.read_text():
        raise RuntimeError('Anonymous nginx metrics format is missing')
    if not OUTPUT_DIR.is_dir():
        raise RuntimeError('Production metrics mount directory is missing')
    for path in (PREPROD, PRODUCTION, UNIT, ROTATE, COLLECTOR):
        if not path.is_file() or path.is_symlink():
            raise RuntimeError(f'Unexpected installed path: {path}')
    run('systemctl', 'is-active', '--quiet', 'alina-runtime-metrics.service')
    unit_before = UNIT.read_text()
    if '/srv/alina-preprod/runtime-metrics' not in unit_before:
        raise RuntimeError('Metrics service is no longer the expected preprod service')
    pattern = r'(?ms)^    # BEGIN runtime-metrics\n.*?^    # END runtime-metrics\n'
    preprod_before = PREPROD.read_text()
    if len(re.findall(pattern, preprod_before)) != 1:
        raise RuntimeError('Expected preprod metrics block is missing')
    preprod_after = re.sub(pattern, '    access_log /var/log/nginx/access.log combined;\n', preprod_before)
    production_before = PRODUCTION.read_text()
    template = (STAGE / 'host-nginx-preview-https.conf').read_text()
    if template.count(METRICS_BLOCK) != 1 or production_before != template.replace(METRICS_BLOCK, ''):
        raise RuntimeError('Production HTTPS vhost changed; review before applying')
    sources = {
        PREPROD: preprod_after.encode(),
        PRODUCTION: template.encode(),
        UNIT: (STAGE / 'alina-runtime-metrics.service').read_bytes(),
        ROTATE: (STAGE / 'alina-runtime-metrics.logrotate').read_bytes(),
        COLLECTOR: (STAGE / 'collect-runtime-metrics.py').read_bytes(),
    }
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup = Path('/var/backups') / f'alina-runtime-metrics-before-production-{stamp}'
    backup.mkdir(mode=0o700)
    for path in sources:
        saved = backup / str(path).lstrip('/')
        saved.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, saved)

    deploy = pwd.getpwnam('deploy')
    group = grp.getgrnam('deploy')
    nginx = pwd.getpwnam('www-data')
    LOG_DIR.mkdir(mode=0o755, exist_ok=True)
    os.chown(LOG_DIR, 0, group.gr_gid)
    LOG_DIR.chmod(0o755)
    log = LOG_DIR / 'access.log'
    log.touch(exist_ok=True)
    os.chown(log, nginx.pw_uid, group.gr_gid)
    log.chmod(0o640)
    os.chown(OUTPUT_DIR, deploy.pw_uid, group.gr_gid)
    OUTPUT_DIR.chmod(0o755)

    changed = False
    try:
        for path, content in sources.items():
            put(path, content, 0o755 if path == COLLECTOR else 0o644)
            changed = True
        run('nginx', '-t')
        run('systemd-analyze', 'verify', str(UNIT))
        run('systemctl', 'daemon-reload')
        run('systemctl', 'reload', 'nginx')
        run('systemctl', 'restart', 'alina-runtime-metrics.service')
        run('systemctl', 'is-active', '--quiet', 'alina-runtime-metrics.service')
        data = fresh_snapshot()
        run('docker', 'compose', '--project-directory', '/srv/alina-production',
            '-f', '/srv/alina-production/compose.yaml', 'exec', '-T', 'backend',
            'sh', '-c', 'test -s /app/runtime-metrics/snapshot.json')
    except Exception:
        if changed:
            for path in sources:
                saved = backup / str(path).lstrip('/')
                put(path, saved.read_bytes(), 0o755 if path == COLLECTOR else 0o644)
            run('nginx', '-t')
            run('systemctl', 'daemon-reload')
            run('systemctl', 'reload', 'nginx')
            run('systemctl', 'restart', 'alina-runtime-metrics.service')
        raise
    print('Metrics collector moved to production; preprod metrics logging stopped.')
    print('Production CPU and RAM: whole server; HTTP errors: production requests only.')
    print(f'Initial snapshot: {data["updatedAt"]}. The five-minute window is still filling.')
    print(f'Configuration backup: {backup}')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Metrics move stopped: {error}', file=sys.stderr)
        raise SystemExit(1)
