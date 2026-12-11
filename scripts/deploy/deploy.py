#!/usr/bin/python3
"""Installed root-owned deployment command; configuration and Docker options stay server-side."""
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid

from release import allowed, unpack, MAX_BYTES

ENV = {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'HOME': '/root'}
DOCKER = ['/usr/bin/docker', '--host=unix:///var/run/docker.sock', '--config=/root/.docker']


def command(args, cwd, log, timeout=600):
    result = subprocess.run(args, cwd=cwd, env=ENV, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)
    log.write(result.stdout); log.flush()
    if result.returncode:
        raise RuntimeError('Deployment command failed; inspect the protected server log')
    return result.stdout.decode().strip()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None


def safe_path(root, name):
    if not allowed(name):
        raise ValueError('Unsafe managed file')
    dest = root / name
    if dest.is_symlink() or any(p.is_symlink() for p in dest.parents):
        raise ValueError('Symlink in deployment destination')
    return dest


def replace(source, dest, uid, gid):
    missing = []
    parent = dest.parent
    while not parent.exists():
        missing.append(parent); parent = parent.parent
    for parent in reversed(missing):
        parent.mkdir(mode=0o755); parent.chmod(0o755); os.chown(parent, uid, gid)
    temporary = dest.with_name('.' + dest.name + '.deploy-' + uuid.uuid4().hex)
    try:
        shutil.copyfile(source, temporary)
        temporary.chmod(0o644); os.chown(temporary, uid, gid)
        os.replace(temporary, dest)
    finally:
        temporary.unlink(missing_ok=True)


def wait_healthy(compose, root, log):
    for _ in range(90):
        cid = command([*compose, 'ps', '-q', 'backend'], root, log)
        if cid:
            state = json.loads(command([*DOCKER, 'inspect', '--format', '{{json .State}}', cid], root, log))
            if state.get('Health', {}).get('Status') == 'healthy':
                return
        time.sleep(2)
    raise RuntimeError('Backend did not become healthy')


def verify(config, root):
    # Internal loopback avoids preprod Basic Auth and works while maintenance is enabled.
    base = config['health_origin']
    with urllib.request.urlopen(base + '/api/health', timeout=10) as response:
        if response.status != 200: raise RuntimeError('Backend health check failed')
    with urllib.request.urlopen(base + '/admin/', timeout=10) as response:
        if response.read() != (root / 'public/admin/index.html').read_bytes():
            raise RuntimeError('Admin HTML does not match release')
    with urllib.request.urlopen(base + '/api/site/status', timeout=10) as response:
        if not isinstance(json.load(response).get('maintenance'), bool):
            raise RuntimeError('Maintenance status unavailable')


def deploy(environment):
    config_path = Path('/etc/alina-deploy') / (environment + '.json')
    if config_path.is_symlink() or config_path.stat().st_uid != 0 or config_path.stat().st_mode & 0o022:
        raise RuntimeError('Unsafe deployment configuration')
    config = json.loads(config_path.read_text())
    root = Path(config['project'])
    state = Path('/var/lib/alina-deploy') / environment
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (state / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if shutil.disk_usage(state).free < 2 * 1024**3:
            raise RuntimeError('At least 2 GiB free disk space is required')
        with tempfile.TemporaryDirectory(prefix='.incoming-', dir=state) as temporary:
            stage = Path(temporary)
            archive = stage / 'release.tar.gz'
            size = 0
            with archive.open('wb') as target:
                while block := sys.stdin.buffer.read(1024 * 1024):
                    size += len(block)
                    if size > MAX_BYTES: raise ValueError('Upload too large')
                    target.write(block)
            manifest = unpack(archive, stage / 'code')
            sha = manifest['commit']
            release = state / ('release-' + time.strftime('%Y%m%dT%H%M%S', time.gmtime()) + '-' + sha[:12] + '-' + uuid.uuid4().hex[:6])
            release.mkdir(mode=0o700)
            with (release / 'deploy.log').open('wb') as log:
                apply(config, root, state, release, stage / 'code', manifest, log)
            print('Deployment verified:', environment, sha)


def apply(config, root, state, release, code, manifest, log):
    compose = [*DOCKER, 'compose', '--project-directory', str(root), '-f', str(root / 'compose.yaml')]
    current_path = state / 'current.json'
    previous = json.loads(current_path.read_text()) if current_path.exists() else {'files': {}}
    managed = set(manifest['files']) | set(previous['files'])
    changed = [name for name in sorted(managed)
               if digest(safe_path(root, name)) != manifest['files'].get(name, {}).get('sha256')]
    backend_changed = any(name.startswith('backend/') for name in changed)
    old_image = None
    tag = 'alina-deploy-' + config['environment'] + ':' + manifest['commit']
    override = release / 'compose-image.json'
    override.write_text(json.dumps({'services': {'backend': {'image': tag}}}))
    new_compose = [*compose, '-f', str(override)]
    if backend_changed:
        print('Building backend image', flush=True)
        command([*DOCKER, 'build', '-t', tag, str(code / 'backend')], root, log, timeout=1200)
        cid = command([*compose, 'ps', '-q', 'backend'], root, log)
        if not cid: raise RuntimeError('Existing backend must be running before deployment')
        old_image = command([*DOCKER, 'inspect', '--format', '{{.Image}}', cid], root, log)
        command([*DOCKER, 'tag', old_image, 'alina-deploy-' + config['environment'] + ':rollback'], root, log)
        database = command([*compose, 'ps', '-q', 'database'], root, log)
        if not database: raise RuntimeError('Database must be running before deployment')
        # Dump credentials are read inside the DB container and never appear in argv or logs.
        print('Saving database backup before backend deployment', flush=True)
        sql = release / 'database.sql'
        with sql.open('wb') as output:
            result = subprocess.run([*DOCKER, 'exec', database, 'sh', '-c',
                'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysqldump -uroot --single-transaction --quick '
                '--routines --events --triggers --no-tablespaces --set-gtid-purged=OFF --column-statistics=0 '
                '--hex-blob "$MYSQL_DATABASE"'], cwd=root, env=ENV, stdin=subprocess.DEVNULL,
                stdout=output, stderr=log, timeout=600)
            if result.returncode or not sql.stat().st_size: raise RuntimeError('Database backup failed')
        with sql.open('rb') as source, gzip.open(release / 'database.sql.gz', 'wb') as compressed:
            shutil.copyfileobj(source, compressed)
        sql.unlink()
        if (release / 'database.sql.gz').stat().st_size < 40: raise RuntimeError('Empty database backup')
    existing = []
    for name in changed:
        dest = safe_path(root, name)
        if dest.exists():
            backup = release / 'before' / name
            backup.parent.mkdir(parents=True, exist_ok=True); shutil.copyfile(dest, backup); existing.append(name)
    recovery = {'changed': changed, 'existing': existing, 'previousImage': old_image,
                'previousManifest': previous, 'commit': manifest['commit']}
    (release / 'recovery.json').write_text(json.dumps(recovery, indent=2))
    try:
        # Publish referencing HTML last, after its CSS and JavaScript.
        for name in sorted(changed, key=lambda n: (n.endswith('.html'), n)):
            dest = safe_path(root, name)
            if name in manifest['files']:
                replace(code / name, dest, config['uid'], config['gid'])
            else:
                dest.unlink(missing_ok=True)
        if backend_changed:
            command([*new_compose, 'up', '-d', '--no-build', '--no-deps', 'backend'], root, log)
            wait_healthy(new_compose, root, log)
        # Docker DNS can briefly retain the address of the replaced container.
        for attempt in range(15):
            try:
                verify(config, root)
                break
            except OSError:
                if not backend_changed or attempt == 14: raise
                time.sleep(2)
    except Exception:
        print('Deployment failed; restoring previous files and backend image', flush=True)
        for name in changed:
            dest = safe_path(root, name)
            if name in existing: replace(release / 'before' / name, dest, config['uid'], config['gid'])
            else: dest.unlink(missing_ok=True)
        if backend_changed and old_image:
            rollback = release / 'compose-rollback.json'
            rollback.write_text(json.dumps({'services': {'backend': {'image': old_image}}}))
            command([*compose, '-f', str(rollback), 'up', '-d', '--no-build', '--no-deps', 'backend'], root, log)
            wait_healthy(compose, root, log)
        # Schema/data restoration is deliberately manual: never discard newer user submissions.
        raise
    temporary = state / '.current-next.json'
    temporary.write_text(json.dumps(manifest, sort_keys=True)); os.replace(temporary, current_path)
    (release / 'manifest.json').write_text(json.dumps(manifest, sort_keys=True))
    print('Updated files:', len(changed), '; backend rebuilt:', backend_changed, flush=True)


if __name__ == '__main__':
    os.umask(0o077)
    if os.geteuid() != 0 or len(sys.argv) != 2 or sys.argv[1] not in ('preprod', 'production'):
        sys.exit('Run the installed command as root for a configured environment')
    try:
        deploy(sys.argv[1])
    except Exception as error:
        # Private Docker output and database diagnostics remain in the root-only log.
        print('Deployment stopped:', type(error).__name__, file=sys.stderr)
        print('Inspect /var/lib/alina-deploy/' + sys.argv[1] + '/release-*/deploy.log on the server', file=sys.stderr)
        sys.exit(1)
