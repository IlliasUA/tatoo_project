#!/usr/bin/env python3
"""Build and validate a code-only deployment artifact. No environment files or volumes."""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile

MAX_BYTES = 128 * 1024 * 1024
MAX_FILES = 10000


def allowed(name):
    p = PurePosixPath(name)
    return (not p.is_absolute() and len(p.parts) > 1 and p.parts[0] in ('public', 'backend')
            and all(part not in ('', '.', '..', '.git', 'node_modules', 'storage', 'site-state', 'build', 'tmp')
                    and not part.startswith('.env') for part in p.parts)
            and p.as_posix() == name and '\\' not in name)


def pack(root, sha, output):
    if not re.fullmatch(r'[0-9a-f]{40}', sha):
        raise ValueError('Expected a full commit SHA')
    names = subprocess.check_output(['git', 'ls-files', '-z', 'public', 'backend'], cwd=root).decode().split('\0')
    files = {}
    payload = {}
    for name in sorted(filter(None, names)):
        if not allowed(name):
            continue
        path = root / name
        if path.is_symlink() or not path.is_file():
            raise ValueError('Only regular tracked files can be deployed: ' + name)
        data = path.read_bytes()
        payload[name] = data
        files[name] = {'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}
    manifest = {'version': 1, 'commit': sha, 'files': files}
    if not files or sum(x['bytes'] for x in files.values()) > MAX_BYTES:
        raise ValueError('Invalid release size')
    with tarfile.open(output, 'w:gz') as archive:
        for name, data in [('manifest.json', json.dumps(manifest, sort_keys=True).encode()), *payload.items()]:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            archive.addfile(info, io.BytesIO(data))
    return manifest


def unpack(source, destination):
    """Never extract tar paths, symlinks, permissions, or ownership supplied by a client."""
    options = {'fileobj': source} if hasattr(source, 'read') else {'name': source}
    with tarfile.open(mode='r:gz', **options) as archive:
        members = []
        total = 0
        for member in archive:
            total += member.size
            if len(members) >= MAX_FILES or total > MAX_BYTES or not member.isfile() or member.size < 0:
                raise ValueError('Unsupported archive entries or size')
            members.append(member)
        names = [m.name for m in members]
        if len(members) > MAX_FILES or len(names) != len(set(names)):
            raise ValueError('Duplicate files or oversized manifest')
        if any(not m.isfile() or m.size < 0 for m in members) or sum(m.size for m in members) > MAX_BYTES:
            raise ValueError('Unsupported archive entries or size')
        if names.count('manifest.json') != 1 or any(n != 'manifest.json' and not allowed(n) for n in names):
            raise ValueError('Unsupported deployment path')
        entry = archive.getmember('manifest.json')
        if entry.size > 4 * 1024 * 1024:
            raise ValueError('Manifest too large')
        manifest = json.load(archive.extractfile(entry))
        if manifest.get('version') != 1 or not re.fullmatch(r'[0-9a-f]{40}', manifest.get('commit', '')):
            raise ValueError('Invalid manifest')
        files = manifest.get('files', {})
        if not files or set(files) != set(names) - {'manifest.json'}:
            raise ValueError('Manifest does not match archive')
        for name, expected in files.items():
            data = archive.extractfile(name).read()
            if len(data) != expected['bytes'] or hashlib.sha256(data).hexdigest() != expected['sha256']:
                raise ValueError('File checksum mismatch')
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            target.chmod(0o644)
        for required in ('public/index.html', 'public/admin/index.html', 'backend/Dockerfile', 'backend/package-lock.json'):
            if required not in files:
                raise ValueError('Incomplete release: ' + required)
        return manifest


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--sha', required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    manifest = pack(Path.cwd(), args.sha, args.output)
    print('Release prepared:', manifest['commit'], len(manifest['files']), 'files')
