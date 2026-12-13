#!/usr/bin/env python3
"""Switch only the production host vhosts to a password-protected preview."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from urllib.request import urlopen


HERE = Path(__file__).resolve().parent
HOST = Path('/etc/nginx/sites-available')
FILES = {
    'alina-production': 'host-nginx-preview-http.conf',
    'alina-production-https': 'host-nginx-preview-https.conf',
}


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=30)


def put(target, content):
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=f'.{target.name}.', delete=False) as tmp:
        temporary = Path(tmp.name)
        tmp.write(content)
    try:
        temporary.chmod(0o644)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def http_status(path):
    result = run(
        'curl', '--silent', '--show-error', '--noproxy', '*', '--max-time', '10',
        '--output', '/dev/null',
        '--write-out', '%{http_code}', '--resolve',
        'alina-storonina.fr:443:127.0.0.1',
        f'https://alina-storonina.fr{path}',
    )
    return result.stdout.strip()


def wait_for_preview():
    last_public = last_admin = 'not checked'
    for _ in range(30):
        last_public = http_status('/')
        last_admin = http_status('/admin/')
        if last_public == '401' and last_admin == '200':
            return
        time.sleep(0.5)
    raise RuntimeError(f'Preview returned public={last_public}, admin={last_admin}; expected 401/200')


def main():
    if os.geteuid() != 0:
        raise RuntimeError('Run with sudo on the server')
    if not Path('/etc/nginx/.htpasswd-preprod').is_file():
        raise RuntimeError('Existing preprod Basic Auth file is missing')
    if not Path('/etc/letsencrypt/live/alina-storonina.fr/fullchain.pem').is_file():
        raise RuntimeError('Production TLS certificate is missing')
    with urlopen('http://127.0.0.1:8081/api/health', timeout=5) as response:
        if response.status != 200:
            raise RuntimeError('Production backend is not healthy')

    originals = {}
    replacements = {}
    for name, template in FILES.items():
        target = HOST / name
        if not target.is_file() or target.is_symlink():
            raise RuntimeError(f'Unexpected host config: {target}')
        originals[target] = target.read_bytes()
        replacements[target] = (HERE / template).read_bytes()
        if originals[target] == replacements[target]:
            continue
        if b'return 503;' not in originals[target]:
            raise RuntimeError(f'{target} is not the expected maintenance vhost')

    if all(originals[path] == replacements[path] for path in originals):
        print('Protected preview is already installed.')
        return

    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backups = {}
    for target in originals:
        backup = target.with_name(f'{target.name}.before-preview-{stamp}')
        if backup.exists():
            raise RuntimeError(f'Backup already exists: {backup}')
        shutil.copy2(target, backup)
        backups[target] = backup

    changed = False
    try:
        for target, content in replacements.items():
            put(target, content)
            changed = True
        run('nginx', '-t')
        run('systemctl', 'reload', 'nginx')
        wait_for_preview()
    except Exception:
        if changed:
            for target, backup in backups.items():
                shutil.copy2(backup, target)
            run('nginx', '-t')
            run('systemctl', 'reload', 'nginx')
        raise
    print('Production preview is protected by Basic Auth; /admin/ uses application login.')
    print('The original maintenance vhosts were backed up in /etc/nginx/sites-available/.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Protected preview was not activated: {error}', file=sys.stderr)
        raise SystemExit(1)
