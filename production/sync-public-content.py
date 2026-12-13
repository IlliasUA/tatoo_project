#!/usr/bin/env python3
"""Copy only public curation and its media from preprod into isolated production."""

import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from urllib.request import Request, urlopen


PREPROD = Path('/srv/alina-preprod')
PRODUCTION = Path('/srv/alina-production')
BACKUPS = Path('/var/backups')
TABLES = ('gallery_images', 'hero_settings', 'hero_slides', 'studio_videos')
KEY = re.compile(r'^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:webp|mp4|jpg)$', re.I)


def command(*args, input_bytes=None):
    result = subprocess.run(args, input=input_bytes, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, check=False)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed (exit {result.returncode}); inspect locally without sharing secrets')
    return result.stdout


def container(project, name, service):
    result = command('docker', 'compose', '--project-directory', str(project),
                     '-f', str(project / 'compose.yaml'), 'ps', '-q', service).decode().strip()
    if not result or '\n' in result:
        raise RuntimeError(f'{name} {service} is not running')
    return result


def mysql(database, sql):
    return command('docker', 'exec', '-i', database, 'sh', '-c',
                   'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysql -uroot '
                   '--default-character-set=utf8mb4 --batch --raw --skip-column-names '
                   '"$MYSQL_DATABASE"',
                   input_bytes=sql.encode()).decode().strip()


def dump(database):
    return command('docker', 'exec', database, 'sh', '-c',
                   'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysqldump -uroot '
                   '--default-character-set=utf8mb4 --single-transaction '
                   '--no-create-info --complete-insert --compact '
                   '--skip-triggers --skip-add-locks --skip-disable-keys --skip-set-charset '
                   '--set-gtid-purged=OFF --column-statistics=0 "$MYSQL_DATABASE" '
                   + ' '.join(TABLES))


def scalar(database, sql):
    value = mysql(database, sql)
    if not value.isdecimal():
        raise RuntimeError('Unexpected database result')
    return int(value)


def media_keys(database):
    keys = []
    for folder, table, column, suffix in (
        ('gallery', 'gallery_images', 'storage_key', '.webp'),
        ('studio', 'studio_videos', 'storage_key', '.mp4'),
        ('studio', 'studio_videos', 'poster_key', '.jpg'),
    ):
        output = mysql(database, f'SELECT {column} FROM {table} WHERE {column} IS NOT NULL ORDER BY id;')
        for key in output.splitlines():
            if not KEY.fullmatch(key) or not key.lower().endswith(suffix):
                raise RuntimeError('Unexpected media key in source database')
            keys.append((folder, key))
    if len(keys) != len(set(keys)):
        raise RuntimeError('Duplicate media key in source database')
    return keys


def static_paths(database):
    fields = (
        ('gallery_images', 'original_src'),
        ('hero_slides', 'original_src'),
        ('studio_videos', 'original_src'),
        ('studio_videos', 'original_poster'),
    )
    for table, field in fields:
        output = mysql(database, f'SELECT {field} FROM {table} WHERE {field} IS NOT NULL ORDER BY id;')
        for value in output.splitlines():
            if not re.fullmatch(r'(?:images|videos/studio)/[A-Za-z0-9_.-]+', value):
                raise RuntimeError('Unexpected static media path in source database')
            if not (PRODUCTION / 'public' / value).is_file():
                raise RuntimeError(f'Missing static production asset: {value}')


def api_json(port, host, path):
    request = Request(f'http://127.0.0.1:{port}{path}', headers={'Host': host})
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def http_bytes(port, host, path):
    request = Request(f'http://127.0.0.1:{port}{path}', headers={'Host': host})
    with urlopen(request, timeout=20) as response:
        return response.read()


def without_alt(value):
    if isinstance(value, dict):
        return {key: (None if key == 'alt' else without_alt(item)) for key, item in value.items()}
    if isinstance(value, list):
        return [without_alt(item) for item in value]
    return value


def check_counts(source, target, repair):
    source_counts = {table: scalar(source, f'SELECT COUNT(*) FROM {table};') for table in TABLES}
    target_counts = {table: scalar(target, f'SELECT COUNT(*) FROM {table};') for table in TABLES}
    if source_counts != {'gallery_images': 25, 'hero_settings': 1,
                         'hero_slides': 9, 'studio_videos': 9}:
        raise RuntimeError(f'Preprod public content changed: {source_counts}')
    seed = {'gallery_images': 15, 'hero_settings': 1,
            'hero_slides': 9, 'studio_videos': 9}
    if repair:
        if target_counts != source_counts or media_keys(target) != media_keys(source):
            raise RuntimeError('Production differs from the partial public import')
        for route in ('/api/gallery', '/api/hero', '/api/studio/videos'):
            before = api_json(8080, 'preprod.alina-storonina.fr', route)
            after = api_json(8081, 'alina-storonina.fr', route)
            if without_alt(before) != without_alt(after):
                raise RuntimeError(f'Production has unexpected changes in {route}')
    elif target_counts != seed:
        raise RuntimeError(f'Production is not the untouched seed: {target_counts}')
    if scalar(source, 'SELECT COUNT(*) FROM gallery_images WHERE home_position IS NOT NULL;') != 9:
        raise RuntimeError('Expected exactly nine home images')
    if not repair:
        if scalar(target, 'SELECT COUNT(*) FROM gallery_images WHERE storage_key IS NOT NULL;'):
            raise RuntimeError('Production already contains uploaded gallery media')
        if scalar(target, 'SELECT COUNT(*) FROM studio_videos WHERE storage_key IS NOT NULL;'):
            raise RuntimeError('Production already contains uploaded studio media')
    print('Preprod:', source_counts, 'Production seed:', target_counts, flush=True)


def main():
    if os.geteuid() != 0:
        raise SystemExit('Run with sudo in the server terminal')
    repair = sys.argv[1:] == ['--repair-encoding']
    if sys.argv[1:] and not repair:
        raise SystemExit('Only --repair-encoding is supported')
    os.umask(0o077)
    for project in (PREPROD, PRODUCTION):
        if project.is_symlink() or not (project / 'compose.yaml').is_file():
            raise RuntimeError(f'Unexpected project path: {project}')
    source_db = container(PREPROD, 'preprod', 'database')
    target_db = container(PRODUCTION, 'production', 'database')
    source_app = container(PREPROD, 'preprod', 'backend')
    target_app = container(PRODUCTION, 'production', 'backend')
    check_counts(source_db, target_db, repair)
    static_paths(source_db)
    keys = media_keys(source_db)
    print(f'Uploaded public media files to copy: {len(keys)}', flush=True)

    with tempfile.TemporaryDirectory(prefix='alina-public-sync-', dir=BACKUPS) as temporary:
        stage = Path(temporary)
        for folder, key in keys:
            file = stage / folder / key
            file.parent.mkdir(exist_ok=True)
            command('docker', 'cp', f'{source_app}:/app/storage/{folder}/{key}', str(file))
            if file.is_symlink() or not file.is_file() or not 0 < file.stat().st_size <= 20 * 1024**2:
                raise RuntimeError('Invalid source media file')

        source_sql = dump(source_db)
        if not source_sql or b'INSERT INTO' not in source_sql:
            raise RuntimeError('Source database export is empty')
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        backup = BACKUPS / f'alina-production-content-before-{stamp}.sql.gz'
        with gzip.open(backup, 'wb') as output:
            output.write(dump(target_db))
        backup.chmod(0o600)
        print(f'Production content backup: {backup}', flush=True)

        for folder, key in keys:
            command('docker', 'exec', '--user', 'node', target_app,
                    'mkdir', '-p', f'/app/storage/{folder}')
            command('docker', 'cp', str(stage / folder / key),
                    f'{target_app}:/app/storage/{folder}/{key}')
            command('docker', 'exec', '--user', 'root', target_app,
                    'chown', 'node:node', f'/app/storage/{folder}/{key}')

        sql = (b'SET NAMES utf8mb4;\nSTART TRANSACTION;\nDELETE FROM hero_slides;\n'
               b'DELETE FROM studio_videos;\nDELETE FROM gallery_images;\n'
               b'DELETE FROM hero_settings;\n' + source_sql + b'\nCOMMIT;\n')
        command('docker', 'exec', '-i', target_db, 'sh', '-c',
                'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysql -uroot '
                '--default-character-set=utf8mb4 "$MYSQL_DATABASE"',
                input_bytes=sql)
        for route in ('/api/gallery', '/api/hero', '/api/studio/videos'):
            if api_json(8080, 'preprod.alina-storonina.fr', route) != \
               api_json(8081, 'alina-storonina.fr', route):
                raise RuntimeError(f'Public API differs from preprod at {route}')
        for folder, key in keys:
            route = f'/api/gallery/images/{key}' if folder == 'gallery' else f'/api/studio/media/{key}'
            if hashlib.sha256(http_bytes(8080, 'preprod.alina-storonina.fr', route)).digest() != \
               hashlib.sha256(http_bytes(8081, 'alina-storonina.fr', route)).digest():
                raise RuntimeError('Uploaded media differs after copy')
        print('Production now serves 25 gallery photos, 9 hero slides and 9 studio videos.', flush=True)
        print(f'Copied media files: {len(keys)}; private tables and contact files were not copied.', flush=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Public content sync stopped: {error}', file=sys.stderr)
        raise SystemExit(1)
