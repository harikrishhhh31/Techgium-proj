#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[migrate] Creating/updating database schema..."
cd backend
python - <<'PY'
from app.db.session import engine, Base
import app.models.models  # noqa
Base.metadata.create_all(bind=engine)
print('Schema created/updated.')
PY
cd "$ROOT_DIR"
echo "[migrate] Done."
