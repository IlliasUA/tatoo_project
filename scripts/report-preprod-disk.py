#!/usr/bin/python3
"""Send host filesystem usage to the independent monitor; no Docker/root access."""
import fcntl
import json
import os
from pathlib import Path
import sys
import urllib.error
import urllib.parse
import urllib.request

CONFIG = Path.home() / '.config/alina-monitor/config.json'


def sample(path='/'):
    info = os.statvfs(path)
    total = info.f_blocks * info.f_frsize
    free = info.f_bavail * info.f_frsize
    if total <= 0:
        raise ValueError('filesystem')
    return {'totalBytes': total, 'freeBytes': free,
            'usedPercent': round((1 - free / total) * 100, 4)}


def main():
    if len(sys.argv) != 1:
        raise ValueError('arguments')
    if CONFIG.stat().st_mode & 0o077:
        raise ValueError('permissions')
    config = json.loads(CONFIG.read_text())
    url = urllib.parse.urlsplit(config['url'])
    if (url.scheme != 'https' or url.username or url.password or url.query
            or url.fragment or not url.hostname or not url.hostname.endswith('.workers.dev')
            or url.path != '/disk'):
        raise ValueError('url')
    with (CONFIG.parent / 'report.lock').open('w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        request = urllib.request.Request(config['url'], data=json.dumps(sample()).encode(),
                                         headers={'Content-Type': 'application/json', 'User-Agent': 'Alina-Disk-Reporter/1.0',
                                                  'Authorization': 'Bearer ' + config['token']})
        # Do not forward the report token through a redirect.
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *args, **kwargs):
                return None
        try:
            with urllib.request.build_opener(NoRedirect).open(request, timeout=20) as response:
                if response.status != 200:
                    raise ValueError('response')
        except urllib.error.HTTPError as error:
            if error.code == 429:
                return
            raise ValueError('response') from None
    print('Disk report accepted.')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        # Exceptions/URLs/headers can carry credentials. Log only a fixed code.
        print('Disk report failed.', file=sys.stderr)
        sys.exit(1)
