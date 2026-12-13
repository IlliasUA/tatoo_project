#!/usr/bin/env bash
# Run on the server as deploy. Enter sudo and GPG passphrases only in that terminal.
set -euo pipefail
umask 077

project=/srv/alina-production
backup_dir=/home/deploy/alina-production-backups
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
backup="$backup_dir/secrets-$(date -u +%Y%m%dT%H%M%SZ).tar.gz.gpg"
if [[ -e "$backup" ]]; then
  echo 'Backup destination already exists; nothing was changed.' >&2
  exit 1
fi
export GPG_TTY
GPG_TTY=$(tty)
sudo -v

if ! sudo -n tar -C "$project" -czf - .env backend/.env |
  gpg --symmetric --cipher-algo AES256 --output "$backup"; then
  rm -f "$backup"
  echo 'Encrypted backup failed; incomplete file removed.' >&2
  exit 1
fi

if [[ ! -s "$backup" ]]; then
  rm -f "$backup"
  echo 'Encrypted backup is empty.' >&2
  exit 1
fi
chmod 600 "$backup"
echo "Encrypted production secret backup: $backup"
echo 'Keep the passphrase in a password manager. Copy this encrypted file off the server.'
