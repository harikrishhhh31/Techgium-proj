from app.db.session import SessionLocal
from app.seed.seed_data import seed

if __name__ == '__main__':
    db = SessionLocal()
    try:
        res = seed(db, force=False)
        print(res)
    finally:
        db.close()
