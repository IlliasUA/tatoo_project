#!/usr/bin/env python3
"""One-time, interactive sudo installation; never run by GitHub Actions."""
import argparse
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import subprocess


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--environment', choices=['preprod', 'production'], default='preprod')
    parser.add_argument('--project', type=Path, default=Path('/srv/alina-preprod'))
    parser.add_argument('--health-origin', default='http://127.0.0.1:8080')
    parser.add_argument('--public-key', type=Path, required=True)
    args = parser.parse_args()
    if os.geteuid() != 0: parser.error('Run with sudo in your terminal')
    if args.environment == 'production' and args.project == Path('/srv/alina-preprod'):
        parser.error('Production requires a separate project path and loopback port')
    if not re.fullmatch(r'http://127\.0\.0\.1:[0-9]{2,5}', args.health_origin):
        parser.error('Health checks must use a loopback HTTP origin')
    if args.project.is_symlink() or not (args.project / 'compose.yaml').is_file():
        parser.error('Expected an existing deployed Compose project')
    key = args.public_key.read_text().strip()
    if not re.fullmatch(r'ssh-ed25519 [A-Za-z0-9+/=]+(?: [A-Za-z0-9_@.\-]+)?', key):
        parser.error('Expected a single ed25519 public key')
    account = pwd.getpwnam('deploy')
    installed = Path('/usr/local/lib/alina-deploy')
    installed.mkdir(parents=True, exist_ok=True)
    installed.chmod(0o755); os.chown(installed, 0, 0)
    for name in ['release.py', 'receive.py', 'deploy.py']:
        target = installed / name
        if target.is_symlink(): parser.error('Unexpected installed symlink')
        shutil.copyfile(Path(__file__).parent / name, target)
        target.chmod(0o755); os.chown(target, 0, 0)
    config_dir = Path('/etc/alina-deploy')
    config_dir.mkdir(exist_ok=True, mode=0o755); config_dir.chmod(0o755); os.chown(config_dir, 0, 0)
    config = config_dir / (args.environment + '.json')
    if config.is_symlink(): parser.error('Unexpected configuration symlink')
    config.write_text(json.dumps({'environment': args.environment, 'project': str(args.project.resolve()),
                                 'health_origin': args.health_origin, 'uid': account.pw_uid, 'gid': account.pw_gid}))
    config.chmod(0o644); os.chown(config, 0, 0)
    state = Path('/var/lib/alina-deploy') / args.environment
    state.mkdir(parents=True, exist_ok=True, mode=0o700); state.chmod(0o700); os.chown(state, 0, 0)
    rule = Path('/etc/sudoers.d') / ('alina-deploy-' + args.environment)
    temporary = rule.with_name(rule.name + '.new')
    temporary.write_text('deploy ALL=(root) NOPASSWD: /usr/local/lib/alina-deploy/deploy.py ' + args.environment + '\n')
    temporary.chmod(0o440); os.chown(temporary, 0, 0)
    subprocess.run(['/usr/sbin/visudo', '-cf', str(temporary)], check=True)
    os.replace(temporary, rule)
    ssh = Path(account.pw_dir) / '.ssh'
    ssh.mkdir(mode=0o700, exist_ok=True); ssh.chmod(0o700); os.chown(ssh, account.pw_uid, account.pw_gid)
    authorized = ssh / 'authorized_keys'
    if authorized.is_symlink(): parser.error('Unexpected authorized_keys symlink')
    content = authorized.read_text() if authorized.exists() else ''
    restricted = 'restrict,command="/usr/bin/python3 /usr/local/lib/alina-deploy/receive.py ' + args.environment + '" ' + key
    # Keep personal SSH keys unchanged; replace only this CI public key if reinstalled.
    lines = [line for line in content.splitlines() if key.split()[1] not in line.split()]
    temporary = authorized.with_name('authorized_keys.deploy-next')
    temporary.write_text('\n'.join([*lines, restricted]) + '\n')
    temporary.chmod(0o600); os.chown(temporary, account.pw_uid, account.pw_gid); os.replace(temporary, authorized)
    print('Installed deployment helper and restricted SSH key for', args.environment)
    print('The website, containers, database and maintenance mode have not been changed.')


if __name__ == '__main__':
    main()
