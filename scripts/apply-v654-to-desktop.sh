#!/usr/bin/env bash
set -euo pipefail
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TARGET_DIR="$HOME/Desktop/calorie-runner"
BACKUP_DIR="$HOME/Desktop/calorie-runner-backup-$(date +%Y%m%d-%H%M%S)"
if [ -d "$TARGET_DIR" ]; then
  echo "Backing up existing project to $BACKUP_DIR"
  mv "$TARGET_DIR" "$BACKUP_DIR"
fi
mkdir -p "$TARGET_DIR"
rsync -a --exclude node_modules --exclude dist "$SRC_DIR/" "$TARGET_DIR/"
cd "$TARGET_DIR"
npm install
echo "Installed v6.5.4 hard-start fix at $TARGET_DIR"
echo "Run: cd ~/Desktop/calorie-runner && npm run dev"
