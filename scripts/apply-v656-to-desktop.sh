#!/usr/bin/env bash
set -euo pipefail
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$HOME/Desktop/calorie-runner"
TS="$(date +%Y%m%d-%H%M%S)"
if [ -d "$DEST" ]; then
  BACKUP="$HOME/Desktop/calorie-runner-backup-$TS"
  echo "Backing up existing project to: $BACKUP"
  cp -R "$DEST" "$BACKUP"
fi
mkdir -p "$DEST"
rsync -a --delete --exclude node_modules --exclude dist "$SRC_DIR/" "$DEST/"
cd "$DEST"
npm install
echo "Done. Run: cd ~/Desktop/calorie-runner && npm run dev"
