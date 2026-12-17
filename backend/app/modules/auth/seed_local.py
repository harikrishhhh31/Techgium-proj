"""Seed demo auth users into SQLite (bcrypt-hashed passwords)."""

from __future__ import annotations

import json
from getpass import getpass
from pathlib import Path

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.session import SessionLocal, engine

from .models import AuthUser
from .security import hash_password

DEMO_USERS_PATH = Path(__file__).with_name("demo-users.json")
DEFAULT_DEMO_ACCOUNTS = {
    "plan@dev.com": "planner",
    "res@dev.com": "resource_manager",
    "change@dev.com": "change_manager",
}


def _load_seed_accounts() -> list[dict[str, str]]:
    if DEMO_USERS_PATH.exists():
        data = json.loads(DEMO_USERS_PATH.read_text())
        users = data.get("users", [])
        accounts: list[dict[str, str]] = []
        for item in users:
            email = str(item.get("email") or item.get("username") or "").strip().casefold()
            roles = item.get("realmRoles") or []
            role = str(roles[0]) if roles else ""
            password = ""
            creds = item.get("credentials") or []
            if creds:
                password = str(creds[0].get("value") or "")
            if email and role:
                accounts.append({"email": email, "role": role, "password": password})
        if accounts:
            return accounts
    return [{"email": e, "role": r, "password": ""} for e, r in DEFAULT_DEMO_ACCOUNTS.items()]


def seed_demo_users(db: Session, password: str | None = None) -> int:
    created = 0
    for account in _load_seed_accounts():
        email = account["email"]
        role = account["role"]
        raw_password = password if password is not None else (account.get("password") or "")
        if not raw_password:
            raise ValueError(f"No password provided for {email}")
        if not 1 <= len(raw_password) <= 256:
            raise ValueError("Password must be between 1 and 256 characters")
        existing = db.get(AuthUser, email)
        if existing is not None:
            continue
        try:
            with db.begin_nested():
                db.add(AuthUser(email=email, role=role, password_hash=hash_password(raw_password), is_active=True))
        except IntegrityError:
            if db.get(AuthUser, email) is None:
                raise
        else:
            created += 1
    return created


def main() -> None:
    supplied = getpass("Password for demo accounts (leave blank to use demo-users.json values): ")
    password = supplied if supplied else None
    AuthUser.__table__.create(bind=engine, checkfirst=True)
    with SessionLocal.begin() as db:
        created = seed_demo_users(db, password=password)
    print(f"Created {created} demo auth users.")


if __name__ == "__main__":
    main()
