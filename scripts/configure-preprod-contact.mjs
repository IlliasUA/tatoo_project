// Run manually on the Mac after approving the source, destination and recipient.
// Secrets travel through SSH stdin, never through command arguments or console output.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const remoteScript = String.raw`
import json, os, re, shutil, sys
from pathlib import Path
from datetime import datetime

payload = json.load(sys.stdin)
allowed = {
    'CONTACT_FORM_ENABLED', 'CONTACT_FROM', 'CONTACT_TO', 'RESEND_API_KEY',
    'TURNSTILE_ENABLED', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_HOSTNAMES'
}
if set(payload) != allowed or any(not isinstance(v, str) or not v or '\n' in v or '\r' in v or '\x00' in v for v in payload.values()):
    raise SystemExit('Invalid settings; no changes made.')
if payload['TURNSTILE_HOSTNAMES'] != 'preprod.alina-storonina.fr' or payload['CONTACT_TO'] != 'ilija.airdrop@gmail.com':
    raise SystemExit('Unexpected hostname or recipient; no changes made.')
if payload['CONTACT_FROM'] != 'Alina Tattoo <contact@alina-storonina.fr>':
    raise SystemExit('Unexpected sender; no changes made.')
if any(payload[k] != 'true' for k in ['CONTACT_FORM_ENABLED', 'TURNSTILE_ENABLED']):
    raise SystemExit('Protection and form must both be enabled.')
path = Path('/srv/alina-preprod/backend/.env')
original = path.read_text()
lines = original.splitlines()
seen = set()
for i, line in enumerate(lines):
    match = re.match(r'^\s*(?:export\s+)?([A-Z_][A-Z_0-9]*)\s*=', line)
    if match and match.group(1) in payload:
        key = match.group(1)
        if key in seen:
            raise SystemExit('Duplicate setting; no changes made.')
        seen.add(key)
        lines[i] = key + '=' + json.dumps(payload[key], ensure_ascii=True)
for key in sorted(allowed - seen):
    lines.append(key + '=' + json.dumps(payload[key], ensure_ascii=True))
backup = path.with_name('.env.before-contact-' + datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
old_mask = os.umask(0o077)
temporary = None
try:
    # Exclusive creation prevents accidental replacement or following a symlink.
    with backup.open('x') as stream:
        stream.write(original)
    temporary = path.with_name('.env.contact-tmp-' + str(os.getpid()))
    with temporary.open('x') as stream:
        stream.write('\n'.join(lines) + '\n')
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)
finally:
    os.umask(old_mask)
    if temporary is not None and temporary.exists():
        temporary.unlink()
print('Settings saved. Backup: ' + str(backup))
print('Backend has not been restarted; new settings are not active yet.')
`;

function run() {
  const source = fileURLToPath(new URL('../backend/.env', import.meta.url));
  const env = parseEnv(readFileSync(source, 'utf8'));
  const names = ['CONTACT_FROM', 'CONTACT_TO', 'RESEND_API_KEY', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'];
  const payload = Object.fromEntries(names.map(name => [name, env[name]]));
  if (names.some(name => !payload[name] || /[\r\n\0]/.test(payload[name]))) throw new Error('Required setting missing or invalid; nothing transferred.');
  if (payload.CONTACT_TO !== 'ilija.airdrop@gmail.com' || payload.CONTACT_FROM !== 'Alina Tattoo <contact@alina-storonina.fr>') throw new Error('Sender or recipient changed; review before transfer.');
  if (payload.TURNSTILE_SITE_KEY !== '0x4AAAAAAGaQVIR0uKK8-fi0') throw new Error('Turnstile widget changed; review before transfer.');
  payload.CONTACT_FORM_ENABLED = 'true';
  payload.TURNSTILE_ENABLED = 'true';
  payload.TURNSTILE_HOSTNAMES = 'preprod.alina-storonina.fr';
  const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const result = spawnSync('ssh', [
    '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=10',
    '-i', `${homedir()}/.ssh/alina_server`, 'deploy@45.155.171.121',
    'python3 -c ' + shellQuote(remoteScript),
  ], { input: JSON.stringify(payload), stdio: ['pipe', 'inherit', 'inherit'] });
  if (result.error || result.status !== 0) throw new Error('Transfer did not complete successfully. Check the SSH output.');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) run();
