#!/usr/bin/python3
"""Manually capture preprod, verify the transfer and save it to local restic."""

import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile


BACKUPS = Path('/Users/ilija/Backups')
REPOSITORY = BACKUPS / 'alina-preprod-restic'
REMOTE = 'deploy@45.155.171.121'
REMOTE_ARCHIVE = '/var/lib/alina-preprod-backup/current.tar'
SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
               '-o', 'UseKeychain=yes', '-o', 'ConnectTimeout=15',
               '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
               '-i', '/Users/ilija/.ssh/alina_server']
PASSWORD_COMMAND = ('/usr/bin/security find-generic-password '
                    '-a ilija -s alina-preprod-restic -w')


def digest(stream):
    result = hashlib.sha256()
    size = 0
    for block in iter(lambda: stream.read(1024 * 1024), b''):
        result.update(block)
        size += len(block)
    return size, result.hexdigest()


def validate_archive(path):
    """Verify all bundled files without extracting private files onto disk."""
    with tarfile.open(path) as archive:
        members = archive.getmembers()
        names = [m.name for m in members]
        if len(set(names)) != len(names):
            raise RuntimeError('Duplicate archive paths')
        for member in members:
            name = PurePosixPath(member.name)
            if name.is_absolute() or '..' in name.parts:
                raise RuntimeError('Unsafe archive path')
            if not (member.isfile() or member.isdir()):
                raise RuntimeError('Unsupported archive entry')
        manifest_entry = archive.getmember('manifest.json')
        if not manifest_entry.isfile() or manifest_entry.size > 1024 * 1024:
            raise RuntimeError('Invalid manifest')
        with archive.extractfile(manifest_entry) as stream:
            manifest = json.load(stream)
        expected = {'database.sql', 'storage.tar',
                    'configuration/project.env', 'configuration/backend.env',
                    'configuration/compose.yaml', 'configuration/preview-nginx.conf',
                    'configuration/host-nginx.conf', 'configuration/htpasswd-preprod'}
        if manifest.get('schemaVersion') != 1 or set(manifest.get('files', {})) != expected:
            raise RuntimeError('Unexpected backup manifest')
        actual = {m.name for m in members if m.isfile()}
        if actual != expected | {'manifest.json'}:
            raise RuntimeError('Archive file list does not match manifest')
        for name in sorted(expected):
            with archive.extractfile(name) as stream:
                size, checksum = digest(stream)
            metadata = manifest['files'][name]
            if size != metadata['bytes'] or checksum != metadata['sha256']:
                raise RuntimeError('Backup file verification failed: ' + name)
        if not archive.getmember('database.sql').size:
            raise RuntimeError('Empty database dump')
        with archive.extractfile('storage.tar') as stream:
            with tarfile.open(fileobj=stream, mode='r|*') as storage:
                for member in storage:
                    name = PurePosixPath(member.name)
                    if name.is_absolute() or '..' in name.parts:
                        raise RuntimeError('Unsafe storage path')
                    if not (member.isfile() or member.isdir()):
                        raise RuntimeError('Unsupported storage entry')


def run(command, *, timeout=120, stdin=None, env=None):
    result = subprocess.run(command, stdin=stdin if stdin is not None else subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=None, timeout=timeout, env=env)
    if result.returncode:
        raise RuntimeError('Command failed with exit code ' + str(result.returncode))
    return result.stdout.decode()


def backup():
    restic = shutil.which('restic') or '/opt/homebrew/bin/restic'
    if not Path(restic).is_file() or not (REPOSITORY / 'config').is_file():
        raise RuntimeError('restic or the existing repository was not found')
    os.umask(0o077)
    env = os.environ.copy()
    for name in ['RESTIC_PASSWORD', 'RESTIC_PASSWORD_FILE', 'RESTIC_PASSWORD_COMMAND']:
        env.pop(name, None)
    command = [restic, '--repo', str(REPOSITORY), '--password-command', PASSWORD_COMMAND]
    with (BACKUPS / '.alina-preprod-backup.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError('Another Mac backup is running') from None

        # Check the repository/password before briefly stopping the server backend.
        run([*command, 'snapshots', '--json', '--latest', '1'], env=env)
        print('Creating server snapshot (backend will briefly stop)...', flush=True)
        receipt = json.loads(run(['/usr/bin/ssh', *SSH_OPTIONS, REMOTE,
                                  'sudo -n /usr/local/sbin/alina-preprod-backup'],
                                 timeout=1500))
        if (receipt.get('archive') != REMOTE_ARCHIVE
                or not isinstance(receipt.get('bytes'), int) or receipt['bytes'] <= 0
                or not re.fullmatch('[a-f0-9]{64}', str(receipt.get('sha256', '')))):
            raise RuntimeError('Invalid server backup receipt')
        if shutil.disk_usage(BACKUPS).free < receipt['bytes'] * 2 + 512 * 1024**2:
            raise RuntimeError('Not enough free disk space on Mac')

        with tempfile.TemporaryDirectory(prefix='.alina-transfer-', dir=BACKUPS) as temporary:
            archive = Path(temporary) / 'current.tar'
            print('Downloading and verifying snapshot...', flush=True)
            run(['/usr/bin/scp', *SSH_OPTIONS, REMOTE + ':' + REMOTE_ARCHIVE,
                 str(archive)], timeout=900)
            with archive.open('rb') as stream:
                size, checksum = digest(stream)
            if size != receipt['bytes'] or checksum != receipt['sha256']:
                raise RuntimeError('Transfer checksum mismatch; snapshot was not saved to restic')
            validate_archive(archive)
            print('Saving verified archive to encrypted restic repository...', flush=True)
            with archive.open('rb') as stream:
                output = run([*command, 'backup', '--stdin', '--stdin-filename',
                              'alina-preprod.tar', '--host', 'alina-preprod',
                              '--tag', 'verified-server-archive', '--json'],
                             stdin=stream, timeout=1800, env=env)
            summaries = [item for item in map(json.loads, output.splitlines())
                         if item.get('message_type') == 'summary']
            if not summaries or not summaries[-1].get('snapshot_id'):
                raise RuntimeError('restic did not confirm a snapshot ID')
            snapshot = summaries[-1]['snapshot_id']
            run([*command, 'check'], timeout=1800, env=env)
            print('Snapshot saved: ' + snapshot, flush=True)
            print('Applying retention: 7 daily, 4 weekly, 3 monthly snapshots...', flush=True)
            try:
                output = run([*command, 'forget', '--host', 'alina-preprod',
                              '--group-by', 'host', '--keep-daily', '7',
                              '--keep-weekly', '4', '--keep-monthly', '3', '--prune'],
                             timeout=3600, env=env)
                print(output, end='', flush=True)
                run([*command, 'check'], timeout=1800, env=env)
            except Exception as error:
                raise RuntimeError('Snapshot ' + snapshot + ' was saved, but retention '
                                   'or the following check failed: ' + str(error)) from error
            print('Backup complete. Snapshot: ' + snapshot, flush=True)
            print('Local temporary archive removed on exit. Server retains its latest archive.',
                  flush=True)


if __name__ == '__main__':
    if len(sys.argv) != 1:
        print('Usage: python3 backup-preprod-to-mac.py', file=sys.stderr)
        sys.exit(2)
    try:
        backup()
    except Exception as error:
        print('Backup failed: ' + str(error), file=sys.stderr)
        sys.exit(1)
