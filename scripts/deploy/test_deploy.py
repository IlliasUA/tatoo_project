import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))
import release
import deploy


def artifact(files=None, extra=None):
    files = files or {'public/index.html': b'home', 'public/admin/index.html': b'admin',
                      'backend/Dockerfile': b'FROM node:24', 'backend/package-lock.json': b'{}'}
    manifest = {'version': 1, 'commit': 'a' * 40, 'files': {name: {'sha256': hashlib.sha256(data).hexdigest(),
                'bytes': len(data)} for name, data in files.items()}}
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
        for name, data in [('manifest.json', json.dumps(manifest).encode()), *files.items()]:
            entry = tarfile.TarInfo(name); entry.size = len(data); archive.addfile(entry, io.BytesIO(data))
        if extra: archive.addfile(extra)
    buffer.seek(0)
    return buffer


class ReleaseTests(unittest.TestCase):
    def test_allowed_paths_exclude_secrets_runtime_and_host_configuration(self):
        for path in ['../public/a', '/public/a', 'public/../a', 'public/./a', 'backend/.env',
                     'backend/.env.test', 'backend/storage/a', 'backend/node_modules/a',
                     'compose.yaml', 'preview/nginx-default.conf', 'public/a\\b']:
            self.assertFalse(release.allowed(path), path)
        self.assertTrue(release.allowed('backend/.adonisjs/server/controllers.ts'))

    def test_valid_release_roundtrip(self):
        with tempfile.TemporaryDirectory() as temporary:
            manifest = release.unpack(artifact(), Path(temporary))
            self.assertEqual((Path(temporary)/'public/index.html').read_bytes(), b'home')
            self.assertEqual(manifest['commit'], 'a' * 40)

    def test_symlink_traversal_and_duplicate_entries_rejected(self):
        for name, kind in [('public/link', tarfile.SYMTYPE), ('../escape', tarfile.REGTYPE),
                           ('public/index.html', tarfile.REGTYPE), ('backend/.env', tarfile.REGTYPE)]:
            entry = tarfile.TarInfo(name); entry.type = kind; entry.linkname = '/etc/passwd'
            with tempfile.TemporaryDirectory() as temporary, self.assertRaises(ValueError):
                release.unpack(artifact(extra=entry), Path(temporary))

    def test_checksum_mismatch_rejected(self):
        data = artifact().getvalue()
        raw = io.BytesIO()
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as old, tarfile.open(fileobj=raw, mode='w:gz') as new:
            for entry in old:
                body = old.extractfile(entry).read()
                if entry.name == 'public/index.html': body = b'evil'
                entry.size = len(body); new.addfile(entry, io.BytesIO(body))
        raw.seek(0)
        with tempfile.TemporaryDirectory() as temporary, self.assertRaises(ValueError):
            release.unpack(raw, Path(temporary))

    def test_failure_rolls_back_files_without_touching_secrets_or_uploads(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()/'site'; root.mkdir()
            state = Path(temporary)/'state'; state.mkdir()
            code = Path(temporary)/'code'; code.mkdir()
            backup = Path(temporary)/'backup'; backup.mkdir()
            (root/'public').mkdir(); (root/'public/index.html').write_bytes(b'old')
            (root/'backend').mkdir(); (root/'backend/.env').write_bytes(b'secret')
            (root/'public/upload.webp').write_bytes(b'photo')
            (code/'public').mkdir(); (code/'public/index.html').write_bytes(b'new')
            manifest = {'commit': 'a'*40, 'files': {'public/index.html': {'sha256': hashlib.sha256(b'new').hexdigest()}}}
            with patch.object(deploy, 'verify', side_effect=RuntimeError('test failed')):
                with self.assertRaises(RuntimeError):
                    deploy.apply({'environment':'preprod','uid':os.getuid(),'gid':os.getgid()}, root, state,
                                 backup, code, manifest, io.BytesIO())
            self.assertEqual((root/'public/index.html').read_bytes(), b'old')
            self.assertEqual((root/'backend/.env').read_bytes(), b'secret')
            self.assertEqual((root/'public/upload.webp').read_bytes(), b'photo')
            self.assertFalse((state/'current.json').exists())

    def test_only_previously_managed_files_are_deleted_and_no_backend_restart_for_frontend(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary).resolve()
            root, state, code, backup = [base/name for name in ['site','state','code','backup']]
            for path in [root/'public', state, code/'public', backup]: path.mkdir(parents=True)
            (root/'public/index.html').write_bytes(b'old')
            (root/'public/retired.js').write_bytes(b'old script')
            (root/'public/unmanaged.webp').write_bytes(b'keep')
            (code/'public/index.html').write_bytes(b'new')
            previous = {'files': {'public/retired.js': {'sha256': 'x'}}}
            (state/'current.json').write_text(json.dumps(previous))
            manifest = {'commit':'b'*40,'files':{'public/index.html':{'sha256':hashlib.sha256(b'new').hexdigest()}}}
            with patch.object(deploy, 'verify') as verify, patch.object(deploy, 'command') as command:
                deploy.apply({'environment':'preprod','uid':os.getuid(),'gid':os.getgid()}, root, state,
                             backup, code, manifest, io.BytesIO())
            command.assert_not_called(); verify.assert_called_once()
            self.assertFalse((root/'public/retired.js').exists())
            self.assertEqual((root/'public/unmanaged.webp').read_bytes(), b'keep')
            self.assertEqual(json.loads((state/'current.json').read_text())['commit'], 'b'*40)

    def test_destination_symlink_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            (root/'public').mkdir(); (root/'public/link').symlink_to('/etc')
            with self.assertRaises(ValueError): deploy.safe_path(root, 'public/link/passwd')


if __name__ == '__main__': unittest.main()
