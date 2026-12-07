#!/usr/bin/python3
"""Install the fixed-purpose 10s collector and anonymous log on the preprod host."""
import datetime
import grp
import os
from pathlib import Path
import pwd
import re
import shutil
import subprocess
import sys

PROJECT = Path('/srv/alina-preprod')
SOURCE = Path(__file__).resolve().parent.parent
SITE = Path('/etc/nginx/sites-available/alina-preprod')
MAP = Path('/etc/nginx/conf.d/alina-runtime-metrics.conf')
UNIT = Path('/etc/systemd/system/alina-runtime-metrics.service')
ROTATE = Path('/etc/logrotate.d/alina-runtime-metrics')
BIND = '      - ./runtime-metrics:/app/runtime-metrics:ro'


def nginx_config(original):
    pattern = r'(?ms)^    # BEGIN runtime-metrics\n.*?^    # END runtime-metrics\n'
    if len(re.findall(pattern, original)) > 1:
        raise ValueError('markers')
    original = re.sub(pattern, '', original)
    anchor = '    listen 443 ssl;\n'
    if original.count(anchor) != 1 or 'access_log ' in original:
        raise ValueError('unexpected nginx configuration')
    block = ('    # BEGIN runtime-metrics\n'
             '    access_log /var/log/nginx/access.log combined;\n'
             '    access_log /var/log/alina-runtime-metrics/access.log alina_runtime_metrics '
             'buffer=16k flush=1s if=$alina_metrics_log;\n'
             '    # END runtime-metrics\n')
    return original.replace(anchor, anchor + block, 1)


def compose_config(original):
    if BIND in original:
        return original
    anchor = '      - alina_contact_images:/app/storage\n'
    if original.count(anchor) != 1:
        raise ValueError('unexpected compose configuration')
    return original.replace(anchor, anchor + BIND + '\n', 1)


def main():
    if len(sys.argv) != 1 or os.geteuid() != 0 or sys.platform != 'linux':
        raise ValueError('Run on the server with sudo, without arguments')
    updated_site = nginx_config(SITE.read_text())
    compose = PROJECT / 'compose.yaml'
    updated_compose = compose_config(compose.read_text())
    uid, gid = pwd.getpwnam('deploy').pw_uid, grp.getgrnam('deploy').gr_gid
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup = Path('/var/backups/alina-runtime-metrics') / stamp
    backup.mkdir(parents=True, mode=0o700)
    backup.parent.chmod(0o700)
    originals = {}
    for path in [SITE, MAP, UNIT, ROTATE, compose]:
        originals[path] = path.read_bytes() if path.exists() else None
        if path.exists():
            target = backup / str(path).lstrip('/')
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, target)
    directory = Path('/var/log/alina-runtime-metrics')
    directory.mkdir(exist_ok=True, mode=0o755)
    os.chown(directory, 0, gid)
    directory.chmod(0o755)
    log = directory / 'access.log'
    if not log.exists():
        log.touch(mode=0o640)
    os.chown(log, 0, gid)
    log.chmod(0o640)
    output = PROJECT / 'runtime-metrics'
    output.mkdir(exist_ok=True, mode=0o755)
    os.chown(output, uid, gid)
    output.chmod(0o755)
    installed = Path('/usr/local/lib/alina-runtime-metrics')
    installed.mkdir(exist_ok=True, mode=0o755)
    collector = installed / 'collector.py'
    shutil.copyfile(SOURCE / 'scripts/collect-runtime-metrics.py', collector)
    os.chown(collector, 0, 0)
    collector.chmod(0o755)
    try:
        MAP.write_text((SOURCE / 'monitoring/runtime-nginx.conf').read_text())
        SITE.write_text(updated_site)
        subprocess.run(['/usr/sbin/nginx', '-t'], check=True)
        subprocess.run(['/usr/sbin/nginx', '-s', 'reload'], check=True)
    except Exception:
        for path in [MAP, SITE]:
            if originals[path] is None:
                path.unlink(missing_ok=True)
            else:
                path.write_bytes(originals[path])
        subprocess.run(['/usr/sbin/nginx', '-t'], check=True)
        subprocess.run(['/usr/sbin/nginx', '-s', 'reload'], check=True)
        raise
    compose.write_text(updated_compose)
    UNIT.write_text((SOURCE / 'monitoring/alina-runtime-metrics.service').read_text())
    ROTATE.write_text((SOURCE / 'monitoring/runtime-logrotate.conf').read_text())
    for path in [MAP, UNIT, ROTATE]:
        os.chown(path, 0, 0)
        path.chmod(0o644)
    subprocess.run(['/usr/bin/systemd-analyze', 'verify', str(UNIT)], check=True)
    subprocess.run(['/usr/sbin/logrotate', '-d', str(ROTATE)], check=True)
    subprocess.run(['/usr/bin/systemctl', 'daemon-reload'], check=True)
    subprocess.run(['/usr/bin/systemctl', 'enable', 'alina-runtime-metrics.service'], check=True)
    subprocess.run(['/usr/bin/systemctl', 'restart', 'alina-runtime-metrics.service'], check=True)
    subprocess.run(['/usr/bin/systemctl', 'is-active', '--quiet', 'alina-runtime-metrics.service'], check=True)
    print('Runtime collector installed: 10 second samples, five minute window.')
    print('Backend must be rebuilt/recreated to mount and expose the snapshot.')
    print('Configuration backup:', backup)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Runtime metrics installation failed. Review the preceding service checks.', file=sys.stderr)
        raise SystemExit(1)
