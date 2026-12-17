from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.db.session import engine, Base
from app.api.routes import public_router, router
from app.modules import REGISTERED_MODULES
from app.modules.auth.api import require_app_access, router as auth_router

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

app.include_router(public_router, prefix='/api')
app.include_router(auth_router, prefix='/api')
app.include_router(router, prefix='/api', dependencies=[Depends(require_app_access)])

@app.get('/')
def root():
    return {'name': settings.APP_NAME, 'status': 'running', 'docs': '/docs'}
