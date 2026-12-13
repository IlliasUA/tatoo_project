#!/usr/bin/env python3
"""Install the isolated stack on loopback; never change public host nginx."""

import importlib.util
import hashlib
import json
import os
from pathlib import Path
import pwd
import shutil
import socket
import subprocess
import sys
import tarfile
import time
import urllib.request


STAGE = Path('/home/deploy/alina-production-stage1')
PROJECT = Path('/srv/alina-production')
TEMPLATES = ('compose.yaml', 'nginx-default.conf', 'host-nginx-launch.conf', 'create-env.py', 'README.md')


def run(*args, cwd=None, timeout=1200):
    subprocess.run(args, cwd=cwd, check=True, timeout=timeout, env={
        'PATH': '/usr/local/bin:/usr/bin:/bin', 'HOME': '/root', 'LANG': 'C.UTF-8',
    })


def check_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 8081))


def check_resume():
    if PROJECT.is_symlink() or not PROJECT.is_dir():
        raise RuntimeError('Unexpected production project path')
    if (PROJECT / '.env').exists() or (PROJECT / 'backend/.env').exists():
        raise RuntimeError('Existing environment files require manual inspection')
    for name in TEMPLATES:
        staged = STAGE / 'production' / name
        installed = PROJECT / 'production' / name
        if not installed.is_file() or staged.read_bytes() != installed.read_bytes():
            raise RuntimeError(f'Staged and installed production/{name} differ')
    if (PROJECT / 'compose.yaml').read_bytes() != (STAGE / 'production/compose.yaml').read_bytes():
        raise RuntimeError('Installed Compose file differs from staged copy')
    with tarfile.open(STAGE / 'release.tar.gz', 'r:gz') as archive:
        manifest = json.load(archive.extractfile('manifest.json'))
    for name, metadata in manifest['files'].items():
        target = PROJECT / name
        if not target.is_file() or hashlib.sha256(target.read_bytes()).hexdigest() != metadata['sha256']:
            raise RuntimeError(f'Installed release file differs: {name}')


def verify():
    origin = 'http://127.0.0.1:8081'
    for attempt in range(60):
        try:
            for route in ('/api/health', '/api/site/status', '/api/gallery', '/api/studio/videos'):
                with urllib.request.urlopen(origin + route, timeout=5) as response:
                    if response.status != 200:
                        raise RuntimeError(f'{route}: {response.status}')
            request = urllib.request.Request(origin + '/api/contact/config', headers={
                'Host': 'alina-storonina.fr', 'X-Forwarded-Proto': 'https',
            })
            with urllib.request.urlopen(request, timeout=5) as response:
                if json.load(response).get('enabled') is not False:
                    raise RuntimeError('Contact form must stay disabled during preparation')
            return
        except (OSError, RuntimeError):
            if attempt == 59:
                raise
            time.sleep(2)


def main():
    if os.geteuid() != 0:
        raise SystemExit('Run with sudo in the server terminal')
    for name in TEMPLATES:
        if not (STAGE / 'production' / name).is_file():
            raise SystemExit(f'Missing staged production/{name}')
    if not (STAGE / 'release.tar.gz').is_file() or not (STAGE / 'release.py').is_file():
        raise SystemExit('Missing validated code archive or release.py')
    check_port()
    spec = importlib.util.spec_from_file_location('release', STAGE / 'release.py')
    release = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(release)
    resume = PROJECT.exists() or PROJECT.is_symlink()
    if resume:
        check_resume()
    else:
        account = pwd.getpwnam('deploy')
        PROJECT.mkdir(mode=0o750)
    try:
        if not resume:
            release.unpack(STAGE / 'release.tar.gz', PROJECT)
            destination = PROJECT / 'production'
            destination.mkdir(mode=0o755)
            for name in TEMPLATES:
                shutil.copyfile(STAGE / 'production' / name, destination / name)
            shutil.copyfile(destination / 'compose.yaml', PROJECT / 'compose.yaml')
            (PROJECT / 'runtime-metrics').mkdir(mode=0o755)
            for entry in [PROJECT, *PROJECT.rglob('*')]:
                if entry.is_dir():
                    entry.chmod(0o755)
                os.chown(entry, account.pw_uid, account.pw_gid)
            PROJECT.chmod(0o750)
        run('python3', 'production/create-env.py', cwd=PROJECT, timeout=10)
        compose = ('docker', 'compose', '-p', 'alina-production', '-f', 'compose.yaml')
        run(*compose, 'config', '--quiet', cwd=PROJECT, timeout=30)
        run(*compose, 'up', '-d', '--build', cwd=PROJECT)
        verify()
    except Exception:
        print('Installation incomplete. The public domain was not changed; inspect the isolated project.', file=sys.stderr)
        raise
    print('Isolated production stack is healthy at 127.0.0.1:8081.')
    print('The public domain still uses its existing 503 virtual host.')
    print('Contact, Turnstile, Telegram, Push and production analytics remain disabled.')


if __name__ == '__main__':
    os.umask(0o077)
    main()
