"""From backend, run python seed_resource_demo.py against a development database."""

from app.api.seed_resource_assessments import seed_resource_assessments
from app.core.config import settings
from app.db.initialize import initialize_database
from app.db.session import SessionLocal
from app.modules.auth.seed_local import seed_demo_users


def main():
    if settings.ENV.casefold() != "development":
        raise RuntimeError("Resource demo seeding requires the development environment")
    initialize_database()
    with SessionLocal.begin() as db:
        created = seed_demo_users(db)
    with SessionLocal() as db:
        scenarios = seed_resource_assessments(db)
    assert len({ecr_id for ecr_id, _ in scenarios}) == 5, "Expected five demo ECRs"
    print(f"Created {created} demo accounts.")
    for ecr_id, title in scenarios:
        print(f"{ecr_id}: {title}")


if __name__ == "__main__":
    main()
