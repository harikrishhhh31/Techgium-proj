#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FORCE="${1:-false}"
echo "[seed] Seeding database (force=$FORCE)..."
cd backend
python - <<PY
from app.db.session import SessionLocal
from app.seed.seed_data import seed
db = SessionLocal()
try:
    res = seed(db, force=${FORCE})
    print(res)
finally:
    db.close()
PY
cd "$ROOT_DIR"
echo "[seed] Done."
