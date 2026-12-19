from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.db.initialize import initialize_database
from app.api.resource_assessment import assessment_context, router as preparation_router
from app.api.routes import public_router, router
from app.modules import REGISTERED_MODULES
from app.modules.analysis.api import router as analysis_router
from app.modules.auth.api import require_app_access, router as auth_router
from app.modules.change.api import router as change_router
from app.modules.planner.api import router as planner_router
from app.modules.resource.api import assessment_reader, router as resource_router

initialize_database()

app = FastAPI(
    title=settings.APP_NAME,
    openapi_tags=[
        {"name": "system", "description": "Service status and health."},
        {"name": "auth", "description": "Login and session management."},
        {"name": "dashboard", "description": "Executive dashboard summary."},
        {"name": "change-management", "description": "Engineering change requests and revisions."},
        {"name": "resource-planning", "description": "CSV uploads, master data, constraints, and reports."},
        {"name": "analysis", "description": "Impact, forecasts, scenarios, and conflicts."},
        {"name": "planner", "description": "Review inbox, decisions, and outcomes."},
    ],
)
app.dependency_overrides[assessment_reader] = lambda: assessment_context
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
app.include_router(change_router, prefix='/api')
app.include_router(resource_router, prefix='/api')
app.include_router(preparation_router, prefix='/api')
app.include_router(analysis_router, prefix='/api')
app.include_router(planner_router, prefix='/api')
app.include_router(router, prefix='/api', dependencies=[Depends(require_app_access)])

@app.get('/', summary="Read service status and documentation URL", tags=['system'])
def root():
    return {'name': settings.APP_NAME, 'status': 'running', 'docs': '/docs'}
