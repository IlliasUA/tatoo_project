#!/usr/bin/env python3
"""Atomically replace the current production hero image, keeping its original."""

from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
import os
import shutil
import tempfile


TARGET = Path('/srv/alina-production/public/images/hero-photo-artist.webp')
SOURCE = Path('/home/deploy/alina-lcp-update/hero-photo-artist.webp')
BACKUPS = Path('/home/deploy/alina-lcp-update/backups')
OLD_SHA256 = '0cd225b2536713e50738cdc0b41f6294721ba93c16acf6ac53497ce0543e836d'
NEW_SHA256 = 'c7c54f855f7c1b000996a1a18d878921ba6393bd09d81e00426c21e26df9d60d'


def digest(path: Path) -> str:
    value = sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(chunk)
    return value.hexdigest()


def atomic_copy(source: Path, destination: Path) -> None:
    fd, temporary = tempfile.mkstemp(prefix='.hero-photo-', dir=destination.parent)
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
    if not TARGET.is_file() or TARGET.is_symlink() or not SOURCE.is_file() or SOURCE.is_symlink():
        raise SystemExit('Expected regular production and staged image files.')
    if digest(SOURCE) != NEW_SHA256:
        raise SystemExit('The staged image does not match the reviewed candidate.')
    current = digest(TARGET)
    if current == NEW_SHA256:
        print('Production hero image is already updated.')
        return
    if current != OLD_SHA256:
        raise SystemExit('Production hero image changed unexpectedly; no update made.')

    BACKUPS.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup = BACKUPS / f'hero-photo-artist-before-lcp-{stamp}.webp'
    with backup.open('xb') as output, TARGET.open('rb') as original:
        shutil.copyfileobj(original, output)
    if digest(backup) != OLD_SHA256:
        backup.unlink()
        raise SystemExit('Image backup verification failed; no update made.')

    try:
        atomic_copy(SOURCE, TARGET)
        if digest(TARGET) != NEW_SHA256:
            raise RuntimeError('Image verification failed after replacement.')
    except Exception:
        atomic_copy(backup, TARGET)
        raise
    print(f'Production hero image updated: {TARGET.stat().st_size} bytes.')
    print(f'Original image backup: {backup}')


if __name__ == '__main__':
    main()
