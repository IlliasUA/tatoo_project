#!/usr/bin/python3
"""Forced SSH command: accept only deployment input, never a remote shell."""
import os
import subprocess
import sys

if len(sys.argv) != 2 or sys.argv[1] not in ('preprod', 'production'):
    sys.exit('Unknown environment')
if os.environ.get('SSH_ORIGINAL_COMMAND') != 'deploy':
    sys.exit('Only the deploy command is allowed')
result = subprocess.run(['/usr/bin/sudo', '-n', '/usr/local/lib/alina-deploy/deploy.py', sys.argv[1]],
                        env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8'})
sys.exit(result.returncode)
