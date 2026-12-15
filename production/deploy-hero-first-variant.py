#!/usr/bin/python3
"""Install the first-photo variant backend with code/image rollback on failure."""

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
from urllib.request import urlopen

PROJECT = Path('/srv/alina-production')
STAGE = Path('/home/deploy/alina-hero-first-variant')
FILES = {
    'backend/app/controllers/admin_hero_controller.ts': (
        'fd3d5916d6f271e8dcdc160b20ab24be6801cca38969aa2706e6c4810308798b',
        'fa8d7ed8b1a7b16d4827152e1612d7f4fb448ee7321faecb7bb16afb9a068f76',
    ),
    'backend/app/services/gallery_storage.ts': (
        '42fb9887f21216fdddb44353fb5b418c2a0ea880fca91278e1843ee95d50987c',
        '8bdd65b1c88df84ebbf306f5e48084aba3f344d372ab427b0a5ac8d58a2244aa',
    ),
    'backend/app/services/hero_first_photo.ts': (
        None,
        'a7c7195cdf579e5afe3902e367d3630c5154aecc057ce23262970bef2956259a',
    ),
}
COMPOSE = ['docker', 'compose', '--project-directory', str(PROJECT),
           '-f', str(PROJECT / 'compose.yaml')]


def digest(path):
    value = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(block)
    return value.hexdigest()


def run(args, log, timeout=1800):
    result = subprocess.run(args, cwd=PROJECT, stdin=subprocess.DEVNULL,
                            stdout=log, stderr=log, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed with exit {result.returncode}')


def output(args, log):
    result = subprocess.run(args, cwd=PROJECT, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=log, timeout=30)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed with exit {result.returncode}')
    return result.stdout.decode().strip()


def replace(source, target, uid, gid):
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix='.hero-first-', delete=False) as handle:
        temporary = Path(handle.name)
        with source.open('rb') as stream:
            shutil.copyfileobj(stream, handle)
        handle.flush()
        os.fsync(handle.fileno())
    try:
        os.chown(temporary, uid, gid)
        temporary.chmod(0o644)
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


def verify_first():
    with urlopen('http://127.0.0.1:8081/api/hero', timeout=10) as response:
        catalogue = json.load(response)
    source = catalogue['items'][0]['src']
    with urlopen('http://127.0.0.1:8081/api/hero/first', timeout=20) as response:
        first = response.read()
        if response.status != 200 or not response.headers.get('Content-Type', '').startswith('image/webp'):
            raise RuntimeError('First photo did not return WebP')
    if not first.startswith(b'RIFF') or first[8:12] != b'WEBP':
        raise RuntimeError('First photo is not valid WebP data')
    if source.startswith('/api/gallery/images/'):
        with urlopen('http://127.0.0.1:8081' + source, timeout=20) as response:
            original = response.read()
        if len(first) > len(original):
            raise RuntimeError('First-photo variant is larger than gallery original')
    print(f'First photo: {len(first)} bytes, WebP response verified.')


def main():
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise RuntimeError('Run with sudo, without arguments')
    if shutil.disk_usage(PROJECT).free < 2 * 1024**3:
        raise RuntimeError('At least 2 GiB free disk space is required')
    for name, (old, new) in FILES.items():
        source, target = STAGE / name, PROJECT / name
        if source.is_symlink() or not source.is_file() or digest(source) != new:
            raise RuntimeError('Invalid staged file: ' + name)
        if target.is_symlink() or (target.exists() and not target.is_file()):
            raise RuntimeError('Unexpected production file: ' + name)
        if old is None:
            if target.exists():
                raise RuntimeError('New service already exists: ' + name)
        elif not target.exists() or digest(target) != old:
            raise RuntimeError('Production file differs from expected version: ' + name)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup = Path('/var/backups') / ('alina-hero-first-before-' + stamp)
    backup.mkdir(mode=0o700)
    uid, gid = (PROJECT / 'backend').stat().st_uid, (PROJECT / 'backend').stat().st_gid
    with (backup / 'deploy.log').open('wb') as log:
        backend = output([*COMPOSE, 'ps', '-q', 'backend'], log)
        if not backend:
            raise RuntimeError('Production backend is not running')
        old_image = output(['docker', 'inspect', '--format', '{{.Image}}', backend], log)
        (backup / 'old-image.txt').write_text(old_image + '\n')
        for name, (old, _) in FILES.items():
            if old:
                saved = backup / name
                saved.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(PROJECT / name, saved)
                if digest(saved) != old:
                    raise RuntimeError('Backup verification failed: ' + name)
        try:
            for name in FILES:
                replace(STAGE / name, PROJECT / name, uid, gid)
            print('Building and restarting production backend.', flush=True)
            run([*COMPOSE, 'build', 'backend'], log)
            run([*COMPOSE, 'up', '-d', '--no-build', '--no-deps', 'backend'], log)
            healthy()
            verify_first()
        except Exception:
            print('Update failed; restoring previous backend code and image.', flush=True)
            for name, (old, _) in FILES.items():
                if old:
                    replace(backup / name, PROJECT / name, uid, gid)
                else:
                    (PROJECT / name).unlink(missing_ok=True)
            override = backup / 'rollback.json'
            override.write_text(json.dumps({'services': {'backend': {'image': old_image}}}))
            run([*COMPOSE, '-f', str(override), 'up', '-d', '--no-build', '--no-deps', 'backend'], log)
            healthy()
            raise
    print('Production first-photo optimization installed. No gallery records changed.')
    print('Code and image backup: ' + str(backup))
    print('Deployment log is private; do not send it in chat.')


if __name__ == '__main__':
    os.umask(0o077)
    try:
        main()
    except Exception as error:
        print('Deployment stopped: ' + str(error), file=sys.stderr)
        sys.exit(1)
