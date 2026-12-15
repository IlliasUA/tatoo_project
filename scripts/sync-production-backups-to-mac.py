#!/usr/bin/python3
"""Download and verify encrypted weekly production archives when this Mac is online."""

import fcntl
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

DESTINATION = Path('/Users/ilija/Desktop/Alina production backups')
REMOTE = 'deploy@45.155.171.121'
REMOTE_DIR = '/var/lib/alina-production-backup'
SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
               '-o', 'UseKeychain=yes', '-o', 'ConnectTimeout=15',
               '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
               '-i', '/Users/ilija/.ssh/alina_server']
NAME = re.compile(r'production-\d{8}T\d{6}Z\.tar\.gz\.gpg')


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def run(args, timeout=600):
    result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True,
                            text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError('Transfer command failed: ' + args[0])
    return result.stdout


def sync():
    os.umask(0o077)
    if not DESTINATION.is_dir() or DESTINATION.stat().st_mode & 0o077:
        raise RuntimeError('Private local backup directory is missing or has unsafe permissions')
    with (DESTINATION / '.weekly-sync.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        listing = run(['/usr/bin/ssh', *SSH_OPTIONS, REMOTE,
                       'sha256sum /var/lib/alina-production-backup/production-*.tar.gz.gpg'],
                      timeout=60)
        entries = []
        for line in listing.splitlines():
            match = re.fullmatch(r'([a-f0-9]{64})  ' + re.escape(REMOTE_DIR) +
                                 r'/(production-\d{8}T\d{6}Z\.tar\.gz\.gpg)', line)
            if not match or not NAME.fullmatch(match.group(2)):
                raise RuntimeError('Unexpected server backup listing')
            entries.append((match.group(2), match.group(1)))
        if not entries:
            raise RuntimeError('No encrypted production archives on server yet')
        for name, digest in entries:
            target = DESTINATION / name
            if target.is_file() and sha256(target) == digest:
                continue
            if shutil.disk_usage(DESTINATION).free < 2 * 1024**3:
                raise RuntimeError('Less than 2 GiB free disk space on Mac')
            temporary = DESTINATION / ('.' + name + '.part')
            try:
                run(['/usr/bin/scp', *SSH_OPTIONS,
                     REMOTE + ':' + REMOTE_DIR + '/' + name, str(temporary)], timeout=900)
                if sha256(temporary) != digest:
                    raise RuntimeError('Checksum mismatch for ' + name)
                temporary.chmod(0o600)
                temporary.replace(target)
                print('Copied and verified ' + name, flush=True)
            finally:
                temporary.unlink(missing_ok=True)
        print('Encrypted production backups synchronized.', flush=True)


if __name__ == '__main__':
    if len(sys.argv) != 1:
        sys.exit('Usage: sync-production-backups-to-mac.py')
    try:
        sync()
    except Exception as error:
        print('Production backup sync failed: ' + str(error), file=sys.stderr)
        sys.exit(1)
