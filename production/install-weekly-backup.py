#!/usr/bin/python3
"""One-time server setup. Run with sudo from the staged installation directory."""

import getpass
import grp
import os
from pathlib import Path
import subprocess
import sys

SOURCE = Path(__file__).resolve().parent / 'capture-weekly-backup.py'
HELPER = Path('/usr/local/sbin/alina-production-weekly-backup')
KEY = Path('/etc/alina-production-backup.passphrase')
ROOT = Path('/var/lib/alina-production-backup')
SERVICE = Path('/etc/systemd/system/alina-production-weekly-backup.service')
TIMER = Path('/etc/systemd/system/alina-production-weekly-backup.timer')

SERVICE_TEXT = '''[Unit]
Description=Encrypted weekly Alina production backup
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/alina-production-weekly-backup
UMask=0077
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
'''

TIMER_TEXT = '''[Unit]
Description=Alina production backup, Monday 03:00 Europe/Paris

[Timer]
OnCalendar=Mon *-*-* 03:00:00 Europe/Paris
AccuracySec=1min
Persistent=false
Unit=alina-production-weekly-backup.service

[Install]
WantedBy=timers.target
'''


def write_root_file(path, data, mode):
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW
    fd = os.open(path, flags, mode)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    os.chown(path, 0, 0)
    os.chmod(path, mode)


def run(*args):
    subprocess.run(args, check=True)


def main():
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise RuntimeError('Run with sudo, without arguments')
    if not SOURCE.is_file() or not Path('/srv/alina-production/compose.yaml').is_file():
        raise RuntimeError('Production project or backup helper missing')
    if KEY.exists():
        raise RuntimeError('Backup key already exists; refusing to overwrite it')
    if HELPER.exists() or SERVICE.exists() or TIMER.exists():
        raise RuntimeError('Backup installation already exists; refusing to overwrite it')
    first = getpass.getpass('New weekly backup passphrase (20+ characters): ')
    second = getpass.getpass('Repeat weekly backup passphrase: ')
    if len(first) < 20 or first != second or '\n' in first:
        raise RuntimeError('Passphrases must match and contain at least 20 characters')
    ROOT.mkdir(mode=0o750)
    os.chown(ROOT, 0, grp.getgrnam('deploy').gr_gid)
    os.chmod(ROOT, 0o750)
    write_root_file(KEY, (first + '\n').encode(), 0o600)
    write_root_file(HELPER, SOURCE.read_bytes(), 0o700)
    write_root_file(SERVICE, SERVICE_TEXT.encode(), 0o644)
    write_root_file(TIMER, TIMER_TEXT.encode(), 0o644)
    run('/usr/bin/systemd-analyze', 'verify', str(SERVICE), str(TIMER))
    run('/usr/bin/systemctl', 'daemon-reload')
    run('/usr/bin/systemctl', 'enable', '--now', TIMER.name)
    print('Weekly production backup scheduled for Monday 03:00 Europe/Paris.')
    print('Keep the passphrase separately from the server. It is not shown again.')
    run('/usr/bin/systemctl', 'list-timers', '--no-pager', TIMER.name)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('Installation failed: ' + str(error), file=sys.stderr)
        sys.exit(1)
