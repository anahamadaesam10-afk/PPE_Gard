from fastapi import FastAPI
from app.api.router import api_router
from app.db.session import init_db
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, PlainTextResponse, Response
from dotenv import load_dotenv
from pathlib import Path
import os

def no_cache_file(path: Path, media_type: str) -> Response:
    """Serve a file with no-cache headers so browsers always fetch the latest version."""
    content = path.read_bytes()
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
        }
    )

# حمّل .env من backend/.env
BASE_DIR = Path(__file__).resolve().parents[1]  # backend/app -> backend
ENV_PATH = BASE_DIR / ".env"
load_dotenv(dotenv_path=str(ENV_PATH))

print("[ENV] TOKEN exists?", bool(os.getenv("TELEGRAM_BOT_TOKEN")))
print("[ENV] CHAT exists?", bool(os.getenv("TELEGRAM_CHAT_ID")))

app = FastAPI(title="PPE Platform API", version="0.1.0")

TEMPLATES_DIR = BASE_DIR / "templates"
STATIC_DIR = BASE_DIR / "static"

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

@app.on_event("startup")
def _startup():
    init_db()

app.include_router(api_router)

@app.get("/")
def root():
    return {"ok": True, "service": "ppe-platform-backend"}

@app.get("/assets/dashboard.css")
def dashboard_css():
    return no_cache_file(TEMPLATES_DIR / "dashboard.css", "text/css")

@app.get("/assets/dashboard.js")
def dashboard_js():
    return no_cache_file(TEMPLATES_DIR / "dashboard.js", "application/javascript")

@app.get("/assets/ml.css")
def ml_css():
    return no_cache_file(TEMPLATES_DIR / "ml.css", "text/css")

@app.get("/assets/ml.js")
def ml_js():
    return no_cache_file(TEMPLATES_DIR / "ml.js", "application/javascript")

@app.get("/assets/chatbot.css")
def chatbot_css():
    return no_cache_file(TEMPLATES_DIR / "chatbot.css", "text/css")

@app.get("/assets/chatbot.js")
def chatbot_js():
    return no_cache_file(TEMPLATES_DIR / "chatbot.js", "application/javascript")

@app.get("/ping")
def ping():
    return {"ok": True}

@app.get("/ml", include_in_schema=False)
def ml_page():
    path = TEMPLATES_DIR / "ml.html"
    if not path.exists():
        return PlainTextResponse(f"ml.html NOT FOUND at: {path}", status_code=404)
    return no_cache_file(path, "text/html")

@app.get("/assets/analytics.css")
def analytics_css():
    return no_cache_file(TEMPLATES_DIR / "analytics.css", "text/css")

@app.get("/assets/analytics.js")
def analytics_js():
    return no_cache_file(TEMPLATES_DIR / "analytics.js", "application/javascript")
