from fastapi import APIRouter
from app.api.routes.health import router as health_router
from app.api.routes.violations import router as violations_router
from app.api.routes.dashboard import router as dashboard_router
from app.api.routes import ml
from app.api.routes.settings import router as settings_router
from app.api.routes import chat

api_router = APIRouter()

api_router.include_router(health_router, prefix="/api", tags=["health"])
api_router.include_router(violations_router, prefix="/api", tags=["violations"])
api_router.include_router(settings_router, prefix="/api", tags=["settings"])
api_router.include_router(ml.router, prefix="/api", tags=["ml"])

# HTML pages (not under /api)
api_router.include_router(dashboard_router, tags=["dashboard"])
api_router.include_router(chat.router, prefix="/chat", tags=["chat"])
