#!/usr/bin/env python3
"""Manage the persistent flag even when the application or its database is down."""
import argparse
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('action', choices=['on', 'off', 'status'])
args = parser.parse_args()
# Fixed shell programs only; neither credentials nor user input enter shell text.
programs = {
    'on': 'set -eu; mkdir -p /app/site-state; chown 1000:1000 /app/site-state; chmod 755 /app/site-state; umask 022; tmp=/app/site-state/.maintenance-$$; printf "enabled\\n" > "$tmp"; mv "$tmp" /app/site-state/maintenance.flag; echo "Maintenance enabled"',
    'off': 'set -eu; rm -f /app/site-state/maintenance.flag; echo "Site open"',
    'status': 'if [ -f /app/site-state/maintenance.flag ]; then echo "Maintenance enabled"; else echo "Site open"; fi',
}
try:
    subprocess.run(['docker', 'compose', 'run', '--rm', '--no-deps', '-T', '--user', '0', '--entrypoint', 'sh', 'backend', '-c', programs[args.action]], cwd=Path(__file__).resolve().parents[1], check=True)
except (OSError, subprocess.CalledProcessError):
    raise SystemExit('Command failed. Check Docker access and the deployed compose configuration.')
