#!/usr/bin/env python3
"""Configure isolated production providers after their delivery preflight passes."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from urllib.request import Request, urlopen


PREPROD_ENV = Path('/srv/alina-preprod/backend/.env')
PRODUCTION_ENV = Path('/srv/alina-production/backend/.env')
PRODUCTION = Path('/srv/alina-production')
BACKUPS = Path('/var/backups')
COPY_KEYS = ('CONTACT_FROM', 'CONTACT_TO', 'RESEND_API_KEY',
             'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY',
             'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_IDS')


def fields(content):
    result = {}
    for line in content.splitlines():
        if '=' not in line or line.lstrip().startswith('#'):
            continue
        key, value = line.split('=', 1)
        result[key.strip()] = value.strip()
    return result


def plain(value):
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
        return value[1:-1]
    return value


def rewrite(content, changes):
    lines = []
    seen = set()
    for line in content.splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            key = line.split('=', 1)[0].strip()
            if key in changes:
                lines.append(f'{key}={changes[key]}')
                seen.add(key)
                continue
        lines.append(line)
    for key, value in changes.items():
        if key not in seen:
            lines.append(f'{key}={value}')
    return '\n'.join(lines) + '\n'


def save_env(content):
    temporary = PRODUCTION_ENV.with_name('.env.production-next')
    if temporary.exists() or temporary.is_symlink():
        raise RuntimeError('Unexpected temporary environment file')
    descriptor = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'w') as output:
        output.write(content)
        output.flush()
        os.fsync(output.fileno())
    os.replace(temporary, PRODUCTION_ENV)


def run(*args):
    process = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if process.returncode:
        raise RuntimeError(f'{args[0]} failed (exit {process.returncode})')
    return process.stdout


def backend_container():
    container = run('docker', 'compose', '--project-directory', str(PRODUCTION),
                    '-f', str(PRODUCTION / 'compose.yaml'), 'ps', '-q', 'backend').decode().strip()
    if not container or '\n' in container:
        raise RuntimeError('Production backend is not running')
    return container


def vapid_keys(container):
    output = run('docker', 'exec', container, 'node', '-e',
                 "process.stdout.write(JSON.stringify(require('web-push').generateVAPIDKeys()))")
    keys = json.loads(output)
    for name in ('publicKey', 'privateKey'):
        if not isinstance(keys.get(name), str) or not re.fullmatch(r'[A-Za-z0-9_-]{40,120}', keys[name]):
            raise RuntimeError('VAPID key generation failed')
    return keys


def restart():
    run('docker', 'compose', '--project-directory', str(PRODUCTION),
        '-f', str(PRODUCTION / 'compose.yaml'), 'up', '-d',
        '--force-recreate', '--no-deps', 'backend')


def api(host, route):
    request = Request('http://127.0.0.1:8081' + route, headers={'Host': host})
    with urlopen(request, timeout=8) as response:
        return json.load(response)


def verify():
    for attempt in range(30):
        try:
            if api('alina-storonina.fr', '/api/health').get('status') != 'ok':
                raise RuntimeError('Backend health is not ready')
            contact = api('alina-storonina.fr', '/api/contact/config')
            analytics = api('alina-storonina.fr', '/api/analytics/config')
            other_host = api('preprod.alina-storonina.fr', '/api/analytics/config')
            if not contact.get('enabled') or not contact.get('turnstile', {}).get('required'):
                raise RuntimeError('Contact or Turnstile is not enabled')
            if analytics.get('environment') != 'production' or not analytics.get('enabled'):
                raise RuntimeError('Production analytics is not enabled')
            if other_host.get('enabled'):
                raise RuntimeError('Production analytics accepted the preprod hostname')
            return
        except (OSError, RuntimeError):
            if attempt == 29:
                raise
            time.sleep(2)


def main():
    if os.geteuid() != 0:
        raise SystemExit('Run with sudo in the server terminal')
    os.umask(0o077)
    if PREPROD_ENV.is_symlink() or PRODUCTION_ENV.is_symlink():
        raise RuntimeError('Unexpected environment symlink')
    original = PRODUCTION_ENV.read_text()
    previous = fields(original)
    if any(plain(previous.get(key, '')).lower() == 'true' for key in
           ('CONTACT_FORM_ENABLED', 'TURNSTILE_ENABLED', 'TELEGRAM_ENABLED',
            'PUSH_ENABLED', 'ANALYTICS_PRODUCTION_ENABLED')):
        raise RuntimeError('Production services are already enabled; refusing to overwrite them')
    source = fields(PREPROD_ENV.read_text())
    if any(not plain(source.get(key, '')) for key in COPY_KEYS):
        raise RuntimeError('A required preprod provider setting is missing')
    if re.match(r'^[123]x0{10}', plain(source['TURNSTILE_SITE_KEY'])) or \
       re.match(r'^[123]x0{10}', plain(source['TURNSTILE_SECRET_KEY'])):
        raise RuntimeError('Turnstile dummy keys cannot be used')
    if 'alina-storonina.fr' not in plain(previous.get('TURNSTILE_HOSTNAMES', '')).split(',') or \
       'alina-storonina.fr' not in plain(previous.get('ANALYTICS_PRODUCTION_HOSTS', '')).split(','):
        raise RuntimeError('Production hostname configuration is incomplete')
    keys = vapid_keys(backend_container())
    changes = {key: source[key] for key in COPY_KEYS}
    changes.update({
        'CONTACT_FORM_ENABLED': 'true',
        'CONTACT_CLEANUP_ENABLED': 'true',
        'TURNSTILE_ENABLED': 'true',
        'TELEGRAM_ENABLED': 'true',
        'PUSH_ENABLED': 'true',
        'PUSH_VAPID_PUBLIC_KEY': keys['publicKey'],
        'PUSH_VAPID_PRIVATE_KEY': keys['privateKey'],
        'ANALYTICS_PRODUCTION_ENABLED': 'true',
    })
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup = BACKUPS / f'alina-production-env-before-services-{stamp}.env'
    descriptor = os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'w') as output:
        output.write(original)
    try:
        save_env(rewrite(original, changes))
        restart()
        verify()
    except Exception:
        save_env(original)
        try:
            restart()
        except Exception:
            print('Rollback restart failed; production backend needs manual attention.', file=sys.stderr)
        raise
    print('Isolated production providers configured: contact, Turnstile, Telegram, Push, analytics.')
    print('Production VAPID keys were generated separately from preprod.')
    print(f'Previous production environment backup: {backup}')
    print('Create a new encrypted off-server backup of the updated production secrets.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Production provider configuration stopped: {error}', file=sys.stderr)
        raise SystemExit(1)
