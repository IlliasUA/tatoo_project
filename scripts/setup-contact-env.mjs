import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const databaseEnv = resolve(root, '.env');
const backendEnv = resolve(root, 'backend/.env');
if (existsSync(databaseEnv) || existsSync(backendEnv)) {
  throw new Error('Local .env files already exist. Keep their credentials; no files were overwritten.');
}
const password = randomBytes(24).toString('hex');
const db = readFileSync(resolve(root, '.env.example'), 'utf8')
  .replace('REPLACE_WITH_RANDOM_PASSWORD', password)
  .replace('REPLACE_WITH_DIFFERENT_RANDOM_PASSWORD', randomBytes(24).toString('hex'));
const backend = readFileSync(resolve(root, 'backend/.env.example'), 'utf8')
  .replace('APP_KEY=\n', `APP_KEY=${randomBytes(32).toString('base64')}\n`)
  .replace('REPLACE_WITH_ROOT_ENV_MYSQL_PASSWORD', password);
writeFileSync(databaseEnv, db, { mode: 0o600 });
writeFileSync(backendEnv, backend, { mode: 0o600 });
console.log('Created .env and backend/.env with matching random credentials. Email delivery remains disabled.');
