#!/usr/bin/env python3
"""Run with sudo on the preprod server. Changes only worker-src and its URI map."""
import datetime
from pathlib import Path
import re
import subprocess

project = Path('/srv/alina-preprod')
path = project / 'preview/nginx-default.conf'
original = path.read_text()
block = '''# BEGIN admin-push-worker
map $uri $admin_worker_source {
    default "'none'";
    ~^/admin/ "'self'";
}
# END admin-push-worker
'''
if '# BEGIN admin-push-worker' in original:
    if original.count('worker-src $admin_worker_source') != 1:
        raise SystemExit('Unexpected CSP. No changes made.')
    print('Admin worker policy already present.')
    raise SystemExit(0)
if original.count("worker-src 'none'") != 1:
    raise SystemExit('Expected one worker-src policy. No changes made.')
updated = block + '\n' + original.replace("worker-src 'none'", 'worker-src $admin_worker_source')
stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S-%f')
backup = path.with_name(path.name + '.before-admin-push-' + stamp)
backup.write_text(original)
def compose(*args):
    subprocess.run(['docker', 'compose', *args], cwd=project, check=True)
try:
    path.write_text(updated)
    # A new container reads this file even when the previous bind mount points to an old inode.
    compose('run', '--rm', '--no-deps', '-T', 'preview', 'nginx', '-t')
    compose('up', '-d', '--force-recreate', '--no-deps', 'preview')
except subprocess.CalledProcessError:
    path.write_text(original)
    compose('up', '-d', '--force-recreate', '--no-deps', 'preview')
    raise SystemExit('Activation failed. Previous configuration restored.')
print('Service Workers allowed only for /admin/. Backup:', backup)
