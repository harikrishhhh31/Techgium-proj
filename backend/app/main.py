from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.db.session import engine, Base, SessionLocal
from app.api.routes import router
from app.modules import REGISTERED_MODULES
from app.seed.seed_data import seed

Base.metadata.create_all(bind=engine)

app = FastAPI(title=settings.APP_NAME)
app.state.modules = REGISTERED_MODULES

origins = [o.strip() for o in settings.CORS_ORIGINS.split(',') if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins or ['*'],
    allow_credentials=True,
    allow_methods=['*'],
    allow_headers=['*'],
)

app.include_router(router, prefix='/api')

def _ensure_seed():
    db = SessionLocal()
    try:
        seed(db, force=False)
    finally:
        db.close()

# Seed on import for fresh DBs (idempotent). Also covers test clients.
_ensure_seed()

@app.on_event('startup')
def on_startup():
    _ensure_seed()

@app.get('/')
def root():
    return {'name': settings.APP_NAME, 'status': 'running', 'docs': '/docs'}
