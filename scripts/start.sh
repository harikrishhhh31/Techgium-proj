#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[start] Starting backend (http://localhost:8000)..."
cd backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 &
BACK_PID=$!
cd "$ROOT_DIR"

echo "[start] Starting frontend (http://localhost:5173)..."
cd frontend
npm run dev &
FRONT_PID=$!
cd "$ROOT_DIR"

echo $BACK_PID > .backend.pid
echo $FRONT_PID > .frontend.pid

echo "[start] Backend PID: $BACK_PID"
echo "[start] Frontend PID: $FRONT_PID"
echo "[start] Press Ctrl+C to stop."

trap 'echo "[start] stopping..."; kill $BACK_PID $FRONT_PID 2>/dev/null || true; exit 0' INT TERM
wait
