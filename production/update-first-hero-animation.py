#!/usr/bin/env python3
"""Deploy the first-slide LCP fix to the protected production site."""

from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
import os
import shutil
import tempfile


ROOT = Path('/srv/alina-production/public')
STAGING = Path('/home/deploy/alina-lcp-update')
FILES = {
    'index.html': (
        'e3823a02d74c7e515d6e9c5521f3f680fe7aaa2f0ea90dd297fbfbf812fbe279',
        'e594b628a4d6b190b6fb96f208dd49398108d65ea63845268cd05c51890b7496',
    ),
    'css/hero-slideshow.css': (
        'ab1be5057ca4175b52829f32ee4aa02fa3b9886eadd73a5c9e530bbc9103c6a6',
        'bdf4dfd4e0b26065b834fd7f4e46aa1efada874a43fb303dd0de1653ce4e54bb',
    ),
}


def digest(path: Path) -> str:
    value = sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(chunk)
    return value.hexdigest()


def atomic_copy(source: Path, destination: Path) -> None:
    fd, temporary = tempfile.mkstemp(prefix='.alina-lcp-', dir=destination.parent)
    try:
        with os.fdopen(fd, 'wb') as output, source.open('rb') as original:
            shutil.copyfileobj(original, output)
            output.flush()
            os.fsync(output.fileno())
        os.chmod(temporary, 0o644)
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def main() -> None:
    for name, (old_hash, new_hash) in FILES.items():
        target, source = ROOT / name, STAGING / name
        if not target.is_file() or target.is_symlink() or not source.is_file() or source.is_symlink():
            raise SystemExit(f'Expected regular files for {name}.')
        if digest(target) != old_hash or digest(source) != new_hash:
            raise SystemExit(f'Unexpected file content for {name}; no update made.')
    if digest(ROOT / 'images/hero-photo-artist.webp') != (
        'c7c54f855f7c1b000996a1a18d878921ba6393bd09d81e00426c21e26df9d60d'
    ):
        raise SystemExit('Optimized production hero image is missing; no update made.')

    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup_dir = STAGING / 'backups' / f'first-hero-animation-{stamp}'
    backup_dir.mkdir(mode=0o700, parents=True)
    for name in FILES:
        backup = backup_dir / name
        backup.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, backup)
        if digest(backup) != FILES[name][0]:
            raise SystemExit(f'Backup verification failed for {name}; no update made.')

    try:
        for name in FILES:
            atomic_copy(STAGING / name, ROOT / name)
        for name in FILES:
            if digest(ROOT / name) != FILES[name][1]:
                raise RuntimeError(f'Update verification failed for {name}.')
    except Exception:
        for name in FILES:
            atomic_copy(backup_dir / name, ROOT / name)
        raise
    print('First-slide LCP animation updated in production; site remains password protected.')
    print(f'Original files backup: {backup_dir}')


if __name__ == '__main__':
    main()
