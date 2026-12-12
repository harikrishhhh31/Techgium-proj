#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[test] Running backend tests..."
python -m pytest backend/tests -v

echo "[test] Building frontend (typecheck + build)..."
cd frontend
npm run build
cd "$ROOT_DIR"

echo "[test] All tests/build checks passed."
