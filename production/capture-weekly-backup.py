#!/usr/bin/python3
"""Root-only, unattended encrypted snapshot of the production database and media."""

import fcntl
import grp
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from datetime import datetime, timezone

ROOT = Path('/var/lib/alina-production-backup')
PROJECT = Path('/srv/alina-production')
KEY = Path('/etc/alina-production-backup.passphrase')
DOCKER = ['/usr/bin/docker', '--host=unix:///var/run/docker.sock',
          '--config=' + str(ROOT / 'docker-config')]
ENV = {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8'}


def command(args, *, output=None, timeout=120):
    result = subprocess.run(args, stdin=subprocess.DEVNULL,
                            stdout=output if output is not None else subprocess.PIPE,
                            stderr=subprocess.PIPE, env=ENV, cwd='/', timeout=timeout)
    if result.returncode:
        # stderr from Docker/GPG can contain private data.
        raise RuntimeError('Operation failed: ' + args[0])
    return result.stdout.decode().strip() if output is None else None


def docker(*args, output=None, timeout=120):
    return command([*DOCKER, *args], output=output, timeout=timeout)


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def container(service):
    ids = docker('ps', '-aq', '--filter',
                 'label=com.docker.compose.project=alina-production', '--filter',
                 'label=com.docker.compose.service=' + service).splitlines()
    if len(ids) != 1:
        raise RuntimeError('Expected exactly one production ' + service + ' container')
    info = json.loads(docker('inspect', ids[0]))[0]
    if not info['State']['Running'] or info['State'].get('Paused'):
        raise RuntimeError(service + ' must be running')
    return ids[0], info


def copy_config(source, destination):
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > 2 * 1024 * 1024:
            raise RuntimeError('Invalid configuration file: ' + str(source))
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open('xb') as target:
            shutil.copyfileobj(stream, target)


def validate_inner_tar(path):
    with tarfile.open(path) as archive:
        for member in archive:
            parts = Path(member.name)
            if parts.is_absolute() or '..' in parts.parts:
                raise RuntimeError('Unsafe media archive path')
            if not (member.isfile() or member.isdir()):
                raise RuntimeError('Unsupported media archive entry')


def capture():
    backend, info = container('backend')
    database, _ = container('database')
    mounts = {(m.get('Destination'), m.get('Type')) for m in info.get('Mounts', [])}
    for destination in ('/app/storage', '/app/site-state'):
        if (destination, 'volume') not in mounts:
            raise RuntimeError('Missing expected production volume: ' + destination)
    if shutil.disk_usage(ROOT).free < 2 * 1024**3:
        raise RuntimeError('At least 2 GiB free disk space is required')

    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    name = 'production-' + stamp + '.tar.gz.gpg'
    if (ROOT / name).exists():
        raise RuntimeError('Snapshot name already exists')
    with tempfile.TemporaryDirectory(prefix='.capture-', dir=ROOT) as temporary:
        stage = Path(temporary)
        config = stage / 'configuration'
        for source, target in [
            (PROJECT / '.env', 'project.env'),
            (PROJECT / 'backend/.env', 'backend.env'),
            (PROJECT / 'compose.yaml', 'compose.yaml'),
            (PROJECT / 'production/nginx-default.conf', 'container-nginx.conf'),
            (Path('/etc/nginx/sites-available/alina-production-https'), 'host-nginx.conf'),
        ]:
            copy_config(source, config / target)

        stopped = False
        try:
            # A stop-timeout error may still leave the backend stopped.
            stopped = True
            docker('stop', '--timeout', '30', backend, timeout=60)
            with (stage / 'database.sql').open('xb') as sql:
                docker('exec', database, 'sh', '-c',
                       'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; '
                       'exec mysqldump -uroot --single-transaction --quick '
                       '--routines --events --triggers --no-tablespaces '
                       '--set-gtid-purged=OFF --column-statistics=0 '
                       '--hex-blob "$MYSQL_DATABASE"', output=sql, timeout=600)
            if not (stage / 'database.sql').stat().st_size:
                raise RuntimeError('Database dump is empty')
            for path, target in [('/app/storage/.', 'storage.tar'),
                                 ('/app/site-state/.', 'site-state.tar')]:
                with (stage / target).open('xb') as media:
                    docker('cp', backend + ':' + path, '-', output=media, timeout=600)
                validate_inner_tar(stage / target)
        finally:
            if stopped:
                docker('start', backend, timeout=120)
                print('Production backend restarted.', file=sys.stderr)

        manifest = {'schemaVersion': 1, 'createdAt': datetime.now(timezone.utc).isoformat(),
                    'files': {}}
        for path in sorted(stage.rglob('*')):
            if path.is_file():
                manifest['files'][str(path.relative_to(stage))] = {
                    'bytes': path.stat().st_size, 'sha256': sha256(path)}
        (stage / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
        bundle = stage / 'snapshot.tar.gz'
        with tarfile.open(bundle, 'w:gz') as archive:
            for item in ('configuration', 'database.sql', 'storage.tar',
                         'site-state.tar', 'manifest.json'):
                archive.add(stage / item, arcname=item)
        with tarfile.open(bundle, 'r:gz') as archive:
            if set(archive.getnames()) != set(manifest['files']) | {'configuration', 'manifest.json'}:
                raise RuntimeError('Unexpected bundle contents')

        encrypted = ROOT / ('.' + name + '.part')
        try:
            command(['/usr/bin/gpg', '--batch', '--yes', '--pinentry-mode', 'loopback',
                     '--passphrase-file', str(KEY), '--symmetric', '--cipher-algo',
                     'AES256', '--output', str(encrypted), str(bundle)], timeout=900)
            if encrypted.stat().st_size == 0:
                raise RuntimeError('Encrypted backup is empty')
            command(['/usr/bin/gpg', '--batch', '--yes', '--pinentry-mode', 'loopback',
                     '--passphrase-file', str(KEY), '--decrypt', '--output',
                     '/dev/null', str(encrypted)], timeout=900)
            os.chown(encrypted, 0, grp.getgrnam('deploy').gr_gid)
            os.chmod(encrypted, 0o640)
            encrypted.replace(ROOT / name)
        finally:
            encrypted.unlink(missing_ok=True)

    receipt = {'file': name, 'bytes': (ROOT / name).stat().st_size,
               'sha256': sha256(ROOT / name), 'createdAt': manifest['createdAt']}
    temp_receipt = ROOT / '.latest.json.part'
    temp_receipt.write_text(json.dumps(receipt) + '\n')
    os.chown(temp_receipt, 0, grp.getgrnam('deploy').gr_gid)
    os.chmod(temp_receipt, 0o640)
    temp_receipt.replace(ROOT / 'latest.json')
    print('Encrypted production snapshot completed: ' + name)
    # Keep twelve weekly archives; never remove the new one.
    old = sorted(p for p in ROOT.iterdir()
                 if re.fullmatch(r'production-\d{8}T\d{6}Z\.tar\.gz\.gpg', p.name))
    for path in old[:-12]:
        path.unlink()


def main():
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise RuntimeError('Run installed helper as root without arguments')
    for path, expected in ((ROOT, stat.S_IFDIR), (KEY, stat.S_IFREG)):
        info = path.lstat()
        if stat.S_IFMT(info.st_mode) != expected or info.st_uid != 0 or info.st_mode & 0o022:
            raise RuntimeError('Unsafe backup directory or key permissions')
    if KEY.stat().st_mode & 0o077:
        raise RuntimeError('Backup key must be readable by root only')
    os.umask(0o077)
    (ROOT / 'docker-config').mkdir(mode=0o700, exist_ok=True)
    with (ROOT / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        capture()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('Backup failed: ' + str(error), file=sys.stderr)
        sys.exit(1)
