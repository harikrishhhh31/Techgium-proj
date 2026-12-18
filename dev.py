#!/usr/bin/env python3
"""Seed demo users (if missing) and start backend + frontend for local dev."""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"


def seed_development_data(env: dict[str, str]) -> None:
    print("[dev] Seeding demo users and Resource assessments if missing...")
    code = r"""
import sys
sys.path.insert(0, ".")
import app.main  # registers models and creates tables
from app.db.session import SessionLocal
from app.api.seed_resource_assessments import seed_resource_assessments
from app.core.config import settings
from app.modules.auth.models import AuthUser
from app.modules.auth.seed_local import seed_demo_users

if settings.ENV.casefold() != "development":
    sys.exit(0)

with SessionLocal.begin() as db:
    created = seed_demo_users(db, password=None)

with SessionLocal() as db:
    total = db.query(AuthUser).count()
    reports = seed_resource_assessments(db)
for ecr_id, title in reports:
    print(f"[dev] ECR-{ecr_id}: {title}")
print(f"[dev] Demo users ready (created={created}, total={total})")
"""
    subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=env, check=True)


def main() -> int:
    env = os.environ.copy()
    env.setdefault("DATABASE_URL", f"sqlite:///{(BACKEND / 'techgium.db').as_posix()}")

    seed_development_data(env)

    backend_cmd = [
        sys.executable,
        "-m",
        "uvicorn",
        "app.main:app",
        "--reload",
        "--host",
        "0.0.0.0",
        "--port",
        "8000",
    ]
    frontend_cmd = ["npm", "run", "dev"]

    print("[dev] Starting backend on http://localhost:8000")
    backend = subprocess.Popen(backend_cmd, cwd=BACKEND, env=env)
    print("[dev] Starting frontend on http://localhost:5173")
    frontend = subprocess.Popen(frontend_cmd, cwd=FRONTEND, env=env)

    procs = [("backend", backend), ("frontend", frontend)]
    shutting_down = False

    def shutdown(_signum: int = 0, _frame=None) -> None:
        nonlocal shutting_down
        if shutting_down:
            return
        shutting_down = True
        print("\n[dev] Shutting down...")
        for _name, proc in procs:
            if proc.poll() is None:
                try:
                    proc.terminate()
                except OSError:
                    pass
        deadline = time.time() + 10
        for _name, proc in procs:
            if proc.poll() is None:
                remaining = max(0, deadline - time.time())
                try:
                    proc.wait(timeout=remaining)
                except subprocess.TimeoutExpired:
                    try:
                        proc.kill()
                    except OSError:
                        pass

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)

    try:
        while True:
            for name, proc in procs:
                code = proc.poll()
                if code is not None:
                    print(f"[dev] {name} exited with code {code}")
                    shutdown()
                    return code
            time.sleep(1)
    except KeyboardInterrupt:
        shutdown()
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
