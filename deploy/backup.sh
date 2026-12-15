#!/usr/bin/env bash
# Consistent SQLite snapshot (safe while the app is running) + uploads, kept for 14 days.
set -euo pipefail
cd "$(dirname "$0")/.."
STAMP=$(date +%Y%m%d-%H%M%S)
OUT=deploy/backups/$STAMP
mkdir -p "$OUT"
docker compose exec -T app python -c "
import sqlite3
src = sqlite3.connect('/data/connect.db'); dst = sqlite3.connect('/data/backup.tmp.db')
src.backup(dst); dst.close(); src.close()"
mv data/backup.tmp.db "$OUT/connect.db"
tar -czf "$OUT/uploads.tar.gz" -C data uploads
find deploy/backups -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +
echo "backup ok: $OUT"
