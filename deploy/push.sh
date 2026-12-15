#!/usr/bin/env bash
# Run on your Mac: push main to GitHub and to the VPS, then back up and rebuild there.
#     ./deploy/push.sh
# One-time setup: git remote add vps root@<server-ip>:/opt/connect
#   and on the server: git -C /opt/connect config receive.denyCurrentBranch updateInstead
set -euo pipefail
cd "$(dirname "$0")/.."
git push caracal main   # GitHub (sarthwaghela7/Caracal_connect)
git push vps main
ssh "$(git remote get-url vps | cut -d: -f1)" 'cd /opt/connect && ./deploy/backup.sh && docker compose up -d --build && docker image prune -f >/dev/null && docker compose ps'
