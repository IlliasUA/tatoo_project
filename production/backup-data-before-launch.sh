#!/usr/bin/env bash
# Run as deploy on the server. Keep GPG passphrases out of chat and shell history.
set -euo pipefail
umask 077

project=/srv/alina-production
destination=/home/deploy/alina-production-backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
database_backup="$destination/database-$stamp.sql.gz.gpg"
files_backup="$destination/files-$stamp.tar.gz.gpg"

mkdir -p "$destination"
chmod 700 "$destination"
if [[ -e "$database_backup" || -e "$files_backup" ]]; then
  echo 'Backup destination already exists; no files were changed.' >&2
  exit 1
fi
if [[ ! -f "$project/compose.yaml" ]]; then
  echo 'Production Compose file is missing.' >&2
  exit 1
fi

sudo -v

read -r -s -p 'New backup passphrase: ' backup_passphrase
printf '\n'
read -r -s -p 'Repeat backup passphrase: ' backup_confirmation
printf '\n'
if [[ -z "$backup_passphrase" || "$backup_passphrase" != "$backup_confirmation" ]]; then
  echo 'Passphrases are empty or do not match; no backup was started.' >&2
  exit 1
fi
unset backup_confirmation

cleanup() {
  rm -f -- "$database_backup" "$files_backup"
}
trap cleanup EXIT

cd "$project"
echo 'Encrypting a consistent production MySQL dump...'
sudo -n docker compose exec -T database sh -c \
  'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysqldump -uroot --single-transaction --quick --routines --events --triggers --no-tablespaces --set-gtid-purged=OFF --column-statistics=0 --hex-blob "$MYSQL_DATABASE"' \
  | gzip -c \
  | gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 --output "$database_backup" \
      3< <(printf '%s\n' "$backup_passphrase")

echo 'Encrypting production uploads and site state...'
sudo -n docker compose exec -T backend tar -C /app -czf - storage site-state \
  | gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 --output "$files_backup" \
      3< <(printf '%s\n' "$backup_passphrase")

unset backup_passphrase

if [[ ! -s "$database_backup" || ! -s "$files_backup" ]]; then
  echo 'An encrypted backup is empty.' >&2
  exit 1
fi
chmod 600 "$database_backup" "$files_backup"
trap - EXIT
echo "Encrypted production database backup: $database_backup"
echo "Encrypted production files backup: $files_backup"
echo 'Copy both files off the server and verify their hashes and passphrases.'
