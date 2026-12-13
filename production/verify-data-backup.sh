#!/usr/bin/env bash
# Verify the encrypted prelaunch backup without writing decrypted data to disk.
set -euo pipefail

directory=/home/deploy/alina-production-backups
database="$directory/database-20261213T211718Z.sql.gz.gpg"
files="$directory/files-20261213T211718Z.tar.gz.gpg"

if [[ ! -s "$database" || ! -s "$files" ]]; then
  echo 'One of the encrypted production backups is missing.' >&2
  exit 1
fi

read -r -s -p 'Backup passphrase: ' passphrase
printf '\n'
if [[ -z "$passphrase" ]]; then
  echo 'Empty passphrase; verification stopped.' >&2
  exit 1
fi

gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 --decrypt "$database" \
  3< <(printf '%s\n' "$passphrase") | gzip -t
echo 'Database archive decrypted and gzip integrity verified.'

gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 --decrypt "$files" \
  3< <(printf '%s\n' "$passphrase") | tar -tzf - >/dev/null
unset passphrase
echo 'Files archive decrypted and tar/gzip integrity verified.'
