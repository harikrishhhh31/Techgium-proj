#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[reset_dev] This will remove local dev DB (techgium.db) but NOT Docker volumes."
read -p "Continue? (y/N): " confirm
if [ "${confirm}" != "y" ] && [ "${confirm}" != "Y" ]; then
  echo "[reset_dev] Aborted."
  exit 0
fi

rm -f backend/techgium.db backend/tests/test_techgium.db
echo "[reset_dev] Removed local DB files."
echo "[reset_dev] Run scripts/migrate.sh and scripts/seed_data.sh to reinitialize."
