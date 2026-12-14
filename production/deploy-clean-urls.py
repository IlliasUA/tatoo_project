#!/usr/bin/env python3
"""Install the four clean public URLs on the protected production site."""

from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, build_opener
import json
import os
import shutil
import subprocess
import tempfile
import time


PROJECT = Path('/srv/alina-production')
STAGING = Path('/home/deploy/alina-clean-urls/staging')
BACKUPS = Path('/var/backups')
CONFIG = 'production/nginx-default.conf'
PUBLIC = (
    'public/index.html',
    'public/portfolio.html',
    'public/formation.html',
    'public/maquillage-permanent.html',
    'public/mentions-legales.html',
    'public/css/responsive-home.css',
    'public/css/responsive-services.css',
    'public/css/responsive-legal.css',
    'public/js/home.js',
    'public/js/section-loader.js',
    'public/js/site-analytics.js',
    'public/sitemap.xml',
)
EXPECTED = {CONFIG, *PUBLIC}
COMPOSE = ('docker', 'compose', '--project-directory', str(PROJECT), '-f', str(PROJECT / 'compose.yaml'))


def digest(path: Path) -> str:
    value = sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(chunk)
    return value.hexdigest()


def atomic_copy(source: Path, destination: Path) -> None:
    original = destination.stat()
    fd, temporary = tempfile.mkstemp(prefix='.alina-clean-urls-', dir=destination.parent)
    try:
        with os.fdopen(fd, 'wb') as output, source.open('rb') as input_file:
            shutil.copyfileobj(input_file, output)
            output.flush()
            os.fsync(output.fileno())
        os.chown(temporary, original.st_uid, original.st_gid)
        os.chmod(temporary, original.st_mode & 0o777)
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def copy_config_in_place(source: Path) -> None:
    # Docker bind-mounts this file. Keep its inode so nginx reads the new bytes.
    target = PROJECT / CONFIG
    with source.open('rb') as input_file, target.open('r+b') as output:
        output.seek(0)
        shutil.copyfileobj(input_file, output)
        output.truncate()
        output.flush()
        os.fsync(output.fileno())


def nginx(*args: str) -> None:
    subprocess.run((*COMPOSE, 'exec', '-T', 'preview', 'nginx', *args), check=True)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def verify_http() -> None:
    opener = build_opener(NoRedirect())
    root = 'http://127.0.0.1:8081/'
    for slug in ('portfolio', 'maquillage-permanent', 'formation', 'mentions-legales'):
        with opener.open(root + slug, timeout=10) as response:
            if response.status != 200 or response.headers.get_content_type() != 'text/html':
                raise RuntimeError(f'Clean URL did not return HTML: {slug}')
            if f'https://alina-storonina.fr/{slug}' not in response.read().decode('utf-8'):
                raise RuntimeError(f'Canonical URL mismatch: {slug}')
        for old in (slug + '.html?check=1', slug + '/?check=1'):
            try:
                opener.open(root + old, timeout=10)
            except HTTPError as error:
                if error.code == 301 and error.headers.get('Location') == f'/{slug}?check=1':
                    continue
            raise RuntimeError(f'Permanent redirect missing: {old}')


def main() -> None:
    if os.geteuid() != 0:
        raise SystemExit('Run with sudo on the production server.')
    manifest_path = STAGING / 'alina-clean-urls-manifest.json'
    if not manifest_path.is_file() or manifest_path.is_symlink():
        raise SystemExit('Missing manifest; nothing changed.')
    manifest = json.loads(manifest_path.read_text())
    if set(manifest) != EXPECTED:
        raise SystemExit('Unexpected manifest entries; nothing changed.')
    for name in EXPECTED:
        target, staged = PROJECT / name, STAGING / name
        if not target.is_file() or target.is_symlink() or not staged.is_file() or staged.is_symlink():
            raise SystemExit(f'Missing or invalid file: {name}; nothing changed.')
        if digest(target) != manifest[name]['old'] or digest(staged) != manifest[name]['new']:
            raise SystemExit(f'File changed since staging: {name}; nothing changed.')

    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup_dir = BACKUPS / f'alina-production-before-clean-urls-{stamp}'
    backup_dir.mkdir(mode=0o700)
    for name in EXPECTED:
        backup = backup_dir / name
        backup.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(PROJECT / name, backup)
        if digest(backup) != manifest[name]['old']:
            raise SystemExit(f'Backup verification failed: {name}; nothing changed.')

    try:
        copy_config_in_place(STAGING / CONFIG)
        nginx('-t')
        nginx('-s', 'reload')
        for name in PUBLIC:
            atomic_copy(STAGING / name, PROJECT / name)
        for name in EXPECTED:
            if digest(PROJECT / name) != manifest[name]['new']:
                raise RuntimeError(f'Installed file mismatch: {name}')
        time.sleep(1)
        verify_http()
    except Exception:
        for name in PUBLIC:
            atomic_copy(backup_dir / name, PROJECT / name)
        copy_config_in_place(backup_dir / CONFIG)
        nginx('-t')
        nginx('-s', 'reload')
        raise

    print('Four clean URLs are active in protected production; old .html URLs return 301.')
    print(f'Backup: {backup_dir}')


if __name__ == '__main__':
    main()
