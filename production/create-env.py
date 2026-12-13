#!/usr/bin/env python3
"""Create isolated production secrets; never copy preprod .env files."""

import os
from pathlib import Path
import secrets


root = Path.cwd()
database_env = root / '.env'
backend_env = root / 'backend/.env'
if not (root / 'compose.yaml').is_file() or not (root / 'backend/Dockerfile').is_file():
    raise SystemExit('Run from a prepared production project directory')
if database_env.exists() or backend_env.exists() or database_env.is_symlink() or backend_env.is_symlink():
    raise SystemExit('An environment file already exists; no files were changed')

password = secrets.token_hex(24)
database = '\n'.join([
    'MYSQL_DATABASE=alina_prod',
    'MYSQL_USER=alina_prod',
    f'MYSQL_PASSWORD={password}',
    f'MYSQL_ROOT_PASSWORD={secrets.token_hex(24)}',
    '',
])
backend = '\n'.join([
    'TZ=UTC',
    'PORT=3333',
    'HOST=0.0.0.0',
    'NODE_ENV=production',
    'LOG_LEVEL=info',
    f'APP_KEY={secrets.token_hex(32)}',
    'APP_URL=https://alina-storonina.fr',
    'SESSION_DRIVER=database',
    'DB_HOST=database',
    'DB_PORT=3306',
    'DB_USER=alina_prod',
    f'DB_PASSWORD={password}',
    'DB_DATABASE=alina_prod',
    'CONTACT_FORM_ENABLED=false',
    'CONTACT_CLEANUP_ENABLED=false',
    'CONTACT_STORAGE_MAX_BYTES=1073741824',
    'CONTACT_STORAGE_MIN_FREE_BYTES=536870912',
    'CONTACT_FROM=',
    'CONTACT_TO=alinastoronina@gmail.com',
    'RESEND_API_KEY=',
    'TURNSTILE_ENABLED=false',
    'TURNSTILE_SITE_KEY=',
    'TURNSTILE_SECRET_KEY=',
    'TURNSTILE_HOSTNAMES=alina-storonina.fr,www.alina-storonina.fr',
    'ADMIN_PUBLIC_URL=https://alina-storonina.fr',
    'ANALYTICS_PRODUCTION_ENABLED=false',
    'ANALYTICS_PRODUCTION_HOSTS=alina-storonina.fr,www.alina-storonina.fr',
    'ANALYTICS_PREVIEW_HOSTS=',
    'TELEGRAM_ENABLED=false',
    'TELEGRAM_BOT_TOKEN=',
    'TELEGRAM_CHAT_IDS=',
    'PUSH_ENABLED=false',
    'PUSH_VAPID_PUBLIC_KEY=',
    'PUSH_VAPID_PRIVATE_KEY=',
    'PUSH_VAPID_SUBJECT=mailto:alinastoronina@gmail.com',
    '',
])

os.umask(0o077)
created = []
try:
    for destination, content in ((database_env, database), (backend_env, backend)):
        descriptor = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        created.append(destination)
        with os.fdopen(descriptor, 'w', encoding='utf-8') as output:
            output.write(content)
except Exception:
    for destination in created:
        destination.unlink(missing_ok=True)
    raise
print('Created isolated production environment files with mode 0600. External services remain disabled.')
