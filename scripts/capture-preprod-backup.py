#!/usr/bin/python3
"""Fixed-purpose root helper for the Alina preprod host; accepts no arguments."""

import fcntl
import grp
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from datetime import datetime, timezone


ROOT = Path('/var/lib/alina-preprod-backup')
PROJECT = Path('/srv/alina-preprod')
DOCKER = ['/usr/bin/docker', '--host=unix:///var/run/docker.sock',
          '--config=' + str(ROOT / 'docker-config')]
ENV = {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8'}


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def docker(*args, output=None, timeout=120):
    result = subprocess.run(
        [*DOCKER, *args], stdin=subprocess.DEVNULL,
        stdout=output if output is not None else subprocess.PIPE,
        stderr=subprocess.PIPE, env=ENV, cwd='/', timeout=timeout,
    )
    if result.returncode:
        # Container errors can contain private data: do not copy stderr to logs.
        raise RuntimeError('Docker operation failed: ' + args[0])
    return result.stdout.decode().strip() if output is None else None


def container(service):
    ids = docker('ps', '-aq', '--filter',
                 'label=com.docker.compose.project=alina-tattoo', '--filter',
                 'label=com.docker.compose.service=' + service).splitlines()
    if len(ids) != 1:
        raise RuntimeError('Expected exactly one container for ' + service)
    info = json.loads(docker('inspect', ids[0]))[0]
    if not info['State']['Running'] or info['State'].get('Paused'):
        raise RuntimeError(service + ' must be running and not paused')
    return ids[0], info


def copy_config(source, destination):
    # Never follow a project-controlled symlink while running as root.
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > 2 * 1024 * 1024:
            raise RuntimeError('Invalid configuration file: ' + str(source))
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open('xb') as target:
            shutil.copyfileobj(stream, target)


def capture():
    backend, info = container('backend')
    database, _ = container('database')
    mounts = [m for m in info.get('Mounts', [])
              if m.get('Destination') == '/app/storage' and m.get('Type') == 'volume']
    if len(mounts) != 1:
        raise RuntimeError('Expected a Docker volume mounted at /app/storage')
    if shutil.disk_usage(ROOT).free < 2 * 1024**3:
        raise RuntimeError('At least 2 GiB free space is required')

    with tempfile.TemporaryDirectory(prefix='.capture-', dir=ROOT) as temporary:
        stage = Path(temporary)
        config = stage / 'configuration'
        for source, name in [
            (PROJECT / '.env', 'project.env'),
            (PROJECT / 'backend/.env', 'backend.env'),
            (PROJECT / 'compose.yaml', 'compose.yaml'),
            (PROJECT / 'preview/nginx-default.conf', 'preview-nginx.conf'),
            (Path('/etc/nginx/sites-available/alina-preprod'), 'host-nginx.conf'),
            (Path('/etc/nginx/.htpasswd-preprod'), 'htpasswd-preprod'),
        ]:
            copy_config(source, config / name)

        # Mark restart necessary before stopping, including stop-timeout errors.
        try:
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
            # Keep Docker's tar stream intact: no root extraction of upload paths.
            with (stage / 'storage.tar').open('xb') as storage:
                docker('cp', backend + ':/app/storage/.', '-',
                       output=storage, timeout=600)
            with tarfile.open(stage / 'storage.tar') as storage:
                for member in storage:
                    path = Path(member.name)
                    if path.is_absolute() or '..' in path.parts:
                        raise RuntimeError('Unsafe storage archive path')
                    if not (member.isfile() or member.isdir()):
                        raise RuntimeError('Unsupported storage file type')
        finally:
            docker('start', backend, timeout=120)
            print('Backend start completed.', file=sys.stderr)

        manifest = {'createdAt': datetime.now(timezone.utc).isoformat(),
                    'schemaVersion': 1, 'files': {}}
        for path in sorted(stage.rglob('*')):
            if path.is_file():
                digest = sha256(path)
                manifest['files'][str(path.relative_to(stage))] = {
                    'bytes': path.stat().st_size, 'sha256': digest}
        (stage / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
        archive = stage / 'snapshot.tar'
        with tarfile.open(archive, 'w') as bundle:
            for name in ['configuration', 'database.sql', 'storage.tar', 'manifest.json']:
                bundle.add(stage / name, arcname=name)
        digest = sha256(archive)
        size = archive.stat().st_size
        os.chown(archive, 0, grp.getgrnam('deploy').gr_gid)
        os.chmod(archive, 0o640)
        archive.replace(ROOT / 'current.tar')
        print(json.dumps({'archive': str(ROOT / 'current.tar'),
                          'bytes': size, 'sha256': digest,
                          'createdAt': manifest['createdAt']}))


def main():
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise RuntimeError('Run the installed helper as root without arguments')
    info = ROOT.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
        raise RuntimeError('Backup directory must be root-owned and not writable by others')
    os.umask(0o077)
    (ROOT / 'docker-config').mkdir(mode=0o700, exist_ok=True)
    with (ROOT / '.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError('Another backup is running') from None
        capture()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('Backup failed: ' + str(error), file=sys.stderr)
        sys.exit(1)
