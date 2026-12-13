#!/usr/bin/env python3
"""Publish the already-tested production site, restoring preview on failure."""

import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from urllib.request import urlopen


STAGE = Path(__file__).resolve().parent
HOST = Path('/etc/nginx/sites-available')
HTTP = HOST / 'alina-production'
HTTPS = HOST / 'alina-production-https'


def run(*args, timeout=30):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=timeout)


def put(target, content):
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=f'.{target.name}.', delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(content)
    try:
        temporary.chmod(0o644)
        os.chown(temporary, 0, 0)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def response(url, host, port):
    result = run('curl', '--silent', '--show-error', '--noproxy', '*', '--max-time', '10',
                 '--dump-header', '-', '--output', '/dev/null',
                 '--resolve', f'{host}:{port}:127.0.0.1', url)
    lines = result.stdout.splitlines()
    status = int(lines[0].split()[1])
    headers = {}
    for line in lines[1:]:
        if ':' in line:
            key, value = line.split(':', 1)
            headers[key.lower()] = value.strip()
    return status, headers


def expected_public():
    apex, headers = response('https://alina-storonina.fr/', 'alina-storonina.fr', 443)
    admin, _ = response('https://alina-storonina.fr/admin/', 'alina-storonina.fr', 443)
    www, www_headers = response('https://www.alina-storonina.fr/', 'www.alina-storonina.fr', 443)
    plain, plain_headers = response('http://alina-storonina.fr/', 'alina-storonina.fr', 80)
    return (apex == 200 and admin == 200 and www == 301 and plain == 301
            and www_headers.get('location') == 'https://alina-storonina.fr/'
            and plain_headers.get('location') == 'https://alina-storonina.fr/'
            and 'noindex' not in headers.get('x-robots-tag', '').lower()
            and 'www-authenticate' not in headers)


def wait_for_public():
    for _ in range(30):
        if expected_public():
            return
        time.sleep(0.5)
    raise RuntimeError('Public HTTP/HTTPS, admin, redirect, or robots check failed')


def main():
    if os.geteuid() != 0:
        raise RuntimeError('Run with sudo on the server')
    with urlopen('http://127.0.0.1:8081/api/health', timeout=5) as reply:
        if reply.status != 200:
            raise RuntimeError('Production backend is unhealthy')
    with urlopen('http://127.0.0.1:8081/api/site/status', timeout=5) as reply:
        if b'"maintenance":false' not in reply.read():
            raise RuntimeError('Production maintenance mode is active')
    original = {}
    for target, name in ((HTTP, 'host-nginx-preview-http.conf'),
                         (HTTPS, 'host-nginx-preview-https.conf')):
        if not target.is_file() or target.is_symlink():
            raise RuntimeError(f'Unexpected host config: {target}')
        current = target.read_bytes()
        if current != (STAGE / name).read_bytes():
            raise RuntimeError(f'Protected preview config changed: {target}')
        original[target] = current

    candidate = (STAGE / 'host-nginx-launch.conf').read_text()
    blocks = re.findall(r'(?ms)^server \{\n.*?^\}\n?', candidate)
    if (len(blocks) != 3 or 'listen 80;' not in blocks[0]
            or 'server_name www.alina-storonina.fr;' not in blocks[1]
            or 'server_name alina-storonina.fr;' not in blocks[2]
            or 'alina-production-runtime-metrics/access.log' not in blocks[2]
            or 'auth_basic' in candidate or 'noindex' in candidate):
        raise RuntimeError('Unexpected public launch candidate')
    next_config = {HTTP: blocks[0].encode(), HTTPS: ('\n'.join(blocks[1:])).encode()}
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backups = {}
    for target in original:
        saved = target.with_name(f'{target.name}.before-public-{stamp}')
        if saved.exists():
            raise RuntimeError(f'Backup already exists: {saved}')
        shutil.copy2(target, saved)
        backups[target] = saved

    changed = False
    try:
        for target, content in next_config.items():
            put(target, content)
            changed = True
        run('nginx', '-t')
        run('systemctl', 'reload', 'nginx')
        wait_for_public()
    except Exception:
        if changed:
            for target, saved in backups.items():
                put(target, saved.read_bytes())
            run('nginx', '-t')
            run('systemctl', 'reload', 'nginx')
        raise
    print('Production site is public at https://alina-storonina.fr/.')
    print('HTTPS, www redirect, admin login, and public robots headers verified.')
    print('Previous password-protected vhosts were saved in /etc/nginx/sites-available/.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Publication stopped: {error}', file=sys.stderr)
        raise SystemExit(1)
