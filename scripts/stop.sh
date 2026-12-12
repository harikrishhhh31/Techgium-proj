#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ -f .backend.pid ]; then
  kill "$(cat .backend.pid)" 2>/dev/null || true
  rm -f .backend.pid
  echo "[stop] Backend stopped."
fi
if [ -f .frontend.pid ]; then
  kill "$(cat .frontend.pid)" 2>/dev/null || true
  rm -f .frontend.pid
  echo "[stop] Frontend stopped."
fi

# also stop docker if running
if command -v docker >/dev/null 2>&1; then
  docker compose down >/dev/null 2>&1 || true
  echo "[stop] Docker compose down attempted."
fi

echo "[stop] Done."
