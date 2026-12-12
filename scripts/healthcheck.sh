#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

BACKEND_URL="${BACKEND_URL:-http://localhost:8000/api/health}"
FRONTEND_URL="${FRONTEND_URL:-http://localhost:8080/}"

echo "[healthcheck] Checking backend: $BACKEND_URL"
python - <<PY
import urllib.request, sys
try:
    r = urllib.request.urlopen('$BACKEND_URL', timeout=5)
    print(r.read().decode())
    sys.exit(0)
except Exception as e:
    print('Backend healthcheck failed:', e)
    sys.exit(1)
PY

echo "[healthcheck] Checking frontend: $FRONTEND_URL"
python - <<PY
import urllib.request, sys
try:
    r = urllib.request.urlopen('$FRONTEND_URL', timeout=5)
    print('Frontend OK, bytes=', len(r.read()))
    sys.exit(0)
except Exception as e:
    print('Frontend healthcheck failed:', e)
    sys.exit(1)
PY

echo "[healthcheck] Done."
