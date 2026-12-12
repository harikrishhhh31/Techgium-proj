#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[build] Building frontend..."
cd frontend
npm run build
cd "$ROOT_DIR"

echo "[build] Building docker images..."
docker compose build

echo "[build] Done."
