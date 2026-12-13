#!/usr/bin/env python3
"""Apply the small production form/video update without touching secrets or media."""

import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from urllib.request import Request, urlopen


PROJECT = Path('/srv/alina-production')
STAGE = Path(__file__).resolve().parent
BACKUPS = Path('/var/backups')
PUBLIC = (
    'public/formation.html',
    'public/index.html',
    'public/maquillage-permanent.html',
    'public/mentions-legales.html',
    'public/portfolio.html',
    'public/admin/index.html',
    'public/css/contact-form.css',
    'public/css/home.css',
    'public/css/video-strip.css',
    'public/js/admin-locales.js',
    'public/js/admin-workspace.js',
    'public/js/contact-form.js',
    'public/js/video-strip.js',
    'public/js/locales/en.js',
    'public/js/locales/ru.js',
)
BACKEND = (
    'backend/app/controllers/admin_requests_controller.ts',
    'backend/app/controllers/contact_controller.ts',
    'backend/app/services/contact_notification.ts',
    'backend/app/validators/contact.ts',
    'backend/database/migrations/1796950000000_add_contact_method.ts',
)
FILES = PUBLIC + BACKEND
COMPOSE = ('docker', 'compose', '--project-directory', str(PROJECT), '-f', str(PROJECT / 'compose.yaml'))


def command(args, log, timeout=1800, stdout=None):
    result = subprocess.run(args, cwd=PROJECT, stdin=subprocess.DEVNULL,
                            stdout=stdout or log, stderr=log, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed with exit {result.returncode}; see {log.name}')


def output(args, log):
    result = subprocess.run(args, cwd=PROJECT, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=log, timeout=30)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed with exit {result.returncode}; see {log.name}')
    return result.stdout.decode().strip()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def replace(source, target, uid, gid):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=f'.{target.name}.', delete=False) as tmp:
        temporary = Path(tmp.name)
        with source.open('rb') as original:
            shutil.copyfileobj(original, tmp)
    try:
        temporary.chmod(0o644)
        os.chown(temporary, uid, gid)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def healthy():
    for _ in range(90):
        try:
            with urlopen('http://127.0.0.1:8081/api/health', timeout=3) as response:
                if response.status == 200:
                    return
        except OSError:
            pass
        time.sleep(2)
    raise RuntimeError('Production backend did not become healthy')


def backup_database(container, target, log):
    sql = target.with_suffix('.sql')
    with sql.open('wb') as stream:
        sql.chmod(0o600)
        command(['docker', 'exec', container, 'sh', '-c',
                 'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysqldump -uroot '
                 '--single-transaction --quick --routines --events --triggers --no-tablespaces '
                 '--set-gtid-purged=OFF --column-statistics=0 --hex-blob "$MYSQL_DATABASE"'],
                log, timeout=600, stdout=stream)
    if sql.stat().st_size < 100:
        raise RuntimeError('Database backup is unexpectedly small')
    with sql.open('rb') as source, gzip.open(target, 'wb') as compressed:
        shutil.copyfileobj(source, compressed)
    target.chmod(0o600)
    sql.unlink()


def main():
    if os.geteuid() != 0:
        raise RuntimeError('Run with sudo on the server')
    if not PROJECT.is_dir() or not (PROJECT / 'compose.yaml').is_file():
        raise RuntimeError('Production project is missing')
    if not (PROJECT / 'backend/.env').is_file():
        raise RuntimeError('Production backend environment is missing')
    if shutil.disk_usage(PROJECT).free < 2 * 1024**3:
        raise RuntimeError('At least 2 GiB free disk space is required')
    manifest = json.loads((STAGE / 'manifest.json').read_text())
    if set(manifest) != set(FILES):
        raise RuntimeError('Staged file list differs from the allowed update')
    for name in FILES:
        source = STAGE / 'code' / name
        target = PROJECT / name
        if source.is_symlink() or not source.is_file() or digest(source) != manifest[name]:
            raise RuntimeError(f'Invalid staged file: {name}')
        if target.is_symlink() or not target.parent.is_dir():
            raise RuntimeError(f'Unexpected production path: {name}')
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup = BACKUPS / f'alina-production-before-release-{stamp}'
    backup.mkdir(mode=0o700)
    uid, gid = PROJECT.stat().st_uid, PROJECT.stat().st_gid
    changed = [name for name in FILES if not (PROJECT / name).is_file() or digest(PROJECT / name) != manifest[name]]
    with (backup / 'deploy.log').open('wb') as log:
        if not changed:
            print('Production already contains this form/video release.')
            return
        database = output([*COMPOSE, 'ps', '-q', 'database'], log)
        backend = output([*COMPOSE, 'ps', '-q', 'backend'], log)
        if not database or not backend:
            raise RuntimeError('Production database or backend is not running')
        old_image = output(['docker', 'inspect', '--format', '{{.Image}}', backend], log)
        (backup / 'old-image.txt').write_text(old_image + '\n')
        for name in changed:
            target = PROJECT / name
            if target.is_file():
                saved = backup / 'before' / name
                saved.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, saved)
        print('Backing up the production database before migration.', flush=True)
        backup_database(database, backup / 'database.sql.gz', log)
        backend_changed = any(name in BACKEND for name in changed)
        try:
            for name in changed:
                if name in BACKEND:
                    replace(STAGE / 'code' / name, PROJECT / name, uid, gid)
            if backend_changed:
                print('Building and restarting the production backend.', flush=True)
                command([*COMPOSE, 'build', 'backend'], log)
                command([*COMPOSE, 'up', '-d', '--no-build', '--no-deps', 'backend'], log)
                healthy()
            for name in sorted((name for name in changed if name in PUBLIC), key=lambda n: n.endswith('.html')):
                replace(STAGE / 'code' / name, PROJECT / name, uid, gid)
            request = Request('http://127.0.0.1:8081/api/contact/config', headers={'Host': 'alina-storonina.fr'})
            with urlopen(request, timeout=10) as response:
                config = json.load(response)
            if not config.get('enabled') or not config.get('turnstile', {}).get('required'):
                raise RuntimeError('Production form or Turnstile is unavailable')
            with urlopen('http://127.0.0.1:8081/', timeout=10) as response:
                if response.read() != (PROJECT / 'public/index.html').read_bytes():
                    raise RuntimeError('Public HTML does not match the installed release')
        except Exception:
            print('Update failed; restoring previous files and backend image.', flush=True)
            for name in changed:
                target = PROJECT / name
                saved = backup / 'before' / name
                if saved.is_file():
                    replace(saved, target, uid, gid)
                else:
                    target.unlink(missing_ok=True)
            if backend_changed:
                override = backup / 'rollback.json'
                override.write_text(json.dumps({'services': {'backend': {'image': old_image}}}))
                command([*COMPOSE, '-f', str(override), 'up', '-d', '--no-build', '--no-deps', 'backend'], log)
                healthy()
            raise
    print(f'Production form/video release updated: {len(changed)} files.')
    print(f'Backup: {backup}')
    print('Database backup is private; never send it or the deploy log in chat.')


if __name__ == '__main__':
    os.umask(0o077)
    try:
        main()
    except Exception as error:
        print(f'Production update stopped: {error}', file=sys.stderr)
        raise SystemExit(1)
