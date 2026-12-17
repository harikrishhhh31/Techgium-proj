"""Create the three local development accounts without modifying existing users."""

from getpass import getpass

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.session import SessionLocal, engine

from .config import cookie_settings
from .local import hash_password
from .models import LocalUser

DEMO_ACCOUNTS = {
    "plan@dev.com": "planner",
    "res@dev.com": "resource_manager",
    "change@dev.com": "change_manager",
}


def seed_demo_users(db: Session, password: str) -> int:
    if cookie_settings().auth_provider != "local":
        raise ValueError("Demo accounts require AUTH_PROVIDER=local")
    if not 1 <= len(password) <= 256:
        raise ValueError("Enter a password between 1 and 256 characters")

    created = 0
    for email, role in DEMO_ACCOUNTS.items():
        if db.get(LocalUser, email) is not None:
            continue
        try:
            with db.begin_nested():
                db.add(LocalUser(email=email, role=role, password_hash=hash_password(password)))
        except IntegrityError:
            if db.get(LocalUser, email) is None:
                raise
        else:
            created += 1
    return created


def main() -> None:
    if cookie_settings().auth_provider != "local":
        raise SystemExit("Demo accounts require AUTH_PROVIDER=local")
    password = getpass("Password for the three localhost demo accounts: ")
    LocalUser.__table__.create(bind=engine, checkfirst=True)
    with SessionLocal.begin() as db:
        created = seed_demo_users(db, password)
    print(f"Created {created} local demo accounts.")


if __name__ == "__main__":
    main()
