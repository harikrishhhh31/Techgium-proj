#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

fail() { echo "[validate] ERROR: $1" >&2; exit 1; }
ok() { echo "[validate] OK: $1"; }

command -v python >/dev/null 2>&1 || fail "python not found"
command -v npm >/dev/null 2>&1 || fail "npm not found"

python -c "import sys; print(sys.version)" >/dev/null 2>&1 && ok "python available"
npm --version >/dev/null 2>&1 && ok "npm available"

if [ -f .env ]; then
  ok ".env exists"
else
  echo "[validate] WARN: .env not found. Run scripts/setup.sh or copy .env.example"
fi

if [ -f backend/requirements.txt ]; then ok "backend requirements present"; else fail "backend/requirements.txt missing"; fi
if [ -f frontend/package.json ]; then ok "frontend package.json present"; else fail "frontend/package.json missing"; fi

echo "[validate] Environment looks good."
