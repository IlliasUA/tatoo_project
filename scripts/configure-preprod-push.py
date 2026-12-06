#!/usr/bin/env python3
"""Run as deploy on the server after deploying the web-push dependency. Never prints keys."""
import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

project = Path('/srv/alina-preprod')
path = project / 'backend/.env'
if Path.cwd() != project:
    raise SystemExit('Run from /srv/alina-preprod on the server.')
original = path.read_text()
def field(name):
    found = re.findall(rf'^{name}=(.*)$', original, re.MULTILINE)
    if len(found) > 1:
        raise SystemExit('Duplicate push settings; no changes made.')
    return found[0].strip() if found else ''
public = field('PUSH_VAPID_PUBLIC_KEY')
private = field('PUSH_VAPID_PRIVATE_KEY')
if bool(public) != bool(private):
    raise SystemExit('Incomplete existing key pair; no keys rotated or settings changed.')
if not public:
    result = subprocess.run([
        'sudo', 'docker', 'compose', 'exec', '-T', 'backend', 'node', '--input-type=module', '-e',
        "import {generateVAPIDKeys} from 'web-push'; process.stdout.write(JSON.stringify(generateVAPIDKeys()))",
    ], capture_output=True, text=True, cwd=project)
    if result.returncode:
        raise SystemExit('Key generation unavailable. Run sudo -v first and check backend deployment.')
    try:
        keys = json.loads(result.stdout)
        public, private = keys['publicKey'], keys['privateKey']
    except (ValueError, KeyError):
        raise SystemExit('Key generation did not return valid keys. No settings changed.')
if not re.fullmatch(r'[A-Za-z0-9_-]{87}', public) or not re.fullmatch(r'[A-Za-z0-9_-]{43}', private):
    raise SystemExit('Unexpected key format; no changes made.')
settings = {'PUSH_ENABLED': 'true', 'PUSH_VAPID_PUBLIC_KEY': public,
            'PUSH_VAPID_PRIVATE_KEY': private, 'PUSH_VAPID_SUBJECT': 'mailto:alinastoronina@gmail.com'}
updated = original
for key, value in settings.items():
    updated = re.sub(rf'^{key}=.*\n?', '', updated, flags=re.MULTILINE)
    updated = updated.rstrip('\n') + f'\n{key}={value}\n'
stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S-%f')
backup = path.with_name('.env.before-push-' + stamp)
with backup.open('x') as out:
    backup.chmod(0o600)
    out.write(original)
fd, name = tempfile.mkstemp(prefix='.env-push-', dir=path.parent)
try:
    with os.fdopen(fd, 'w') as out:
        out.write(updated)
    os.replace(name, path)
finally:
    if os.path.exists(name):
        os.unlink(name)
print('Push settings saved. Existing keys preserved. Recreate backend to activate.')
