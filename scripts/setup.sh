#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[setup] Installing backend dependencies..."
python -m pip install -r backend/requirements.txt

echo "[setup] Installing frontend dependencies..."
cd frontend
npm install
cd "$ROOT_DIR"

echo "[setup] Copying .env.example to .env if missing..."
if [ ! -f .env ]; then
  cp .env.example .env
  echo "[setup] Created .env"
else
  echo "[setup] .env already exists"
fi

echo "[setup] Done."
