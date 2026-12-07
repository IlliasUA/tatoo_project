> Исторический отчёт на дату исходной проверки. Не описывает текущее состояние сайта; актуальная документация — [README](README.md).

# File cleanup completed

Archive: `backups/cleanup-20261128-214152/unused-files.tar.gz`.
Manifest: `backups/cleanup-20261128-214152/manifest.json`.

- Archived 38 unreferenced public files, the standalone whale prototype, and the historical nginx config.
- Moved 3 embedded originals to assets/sources.
- Removed 3 exact output duplicates; matching live public images retained.
- public: 101 -> 60 files.
- public size: 86.66 -> 48.68 MiB.
- All 60 active file hashes unchanged.
- Previous migration backups preserved.

The archive has been verified against SHA-256 hashes before originals were removed. The manifest maps moved originals and deleted duplicate copies to their retained files. FILE_AUDIT.md describes the state before cleanup. HTTP verification is recorded separately in this backup directory.

## Verification passed

Four pages, 56 local resources, 30 anchor references, seven JavaScript syntax checks, Docker folder updates, legacy homepage redirect and the public tunnel passed checks. No browser was opened.
