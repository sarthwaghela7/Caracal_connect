#!/usr/bin/env bash
# Pull the latest code and rebuild. Users in a meeting get reconnected automatically.
set -euo pipefail
cd "$(dirname "$0")/.."
git pull --ff-only
./deploy/backup.sh
docker compose up -d --build
docker image prune -f >/dev/null
docker compose ps
