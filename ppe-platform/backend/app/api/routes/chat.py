from fastapi import APIRouter, HTTPException, BackgroundTasks
from pydantic import BaseModel
from app.services import chat_service
import uuid

router = APIRouter()


class ChatRequest(BaseModel):
    message: str
    session_id: str = "default"


class ClearRequest(BaseModel):
    session_id: str = "default"


class ConfigPayload(BaseModel):
    provider:      str | None = None
    ollama_url:    str | None = None
    ollama_model:  str | None = None
    api_key:       str | None = None
    api_model:     str | None = None


@router.post("/ask")
async def chat_ask(payload: ChatRequest, background_tasks: BackgroundTasks):
    """
    يرجع task_id فوراً ويبدأ الشغل في الـ background.
    الـ frontend يـ poll على /chat/result/{task_id}.
    """
    task_id = str(uuid.uuid4())
    chat_service.create_task(task_id)
    background_tasks.add_task(
        chat_service.run_task_in_background,
        task_id,
        payload.message,
        payload.session_id,
    )
    return {"task_id": task_id, "status": "pending"}


@router.get("/result/{task_id}")
async def chat_result(task_id: str):
    """Polling endpoint — الـ frontend يسأل عليه كل ثانية."""
    task = chat_service.get_task(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found or expired")
    cfg = chat_service.get_config()
    return {
        "task_id":   task_id,
        "status":    task["status"],          # "pending" | "done" | "error"
        "reply":     task.get("reply"),
        "model":     task.get("model"),
        "provider":  task.get("provider"),
    }


@router.post("/clear-history")
def chat_clear_history(payload: ClearRequest):
    chat_service.clear_history(payload.session_id)
    return {"ok": True, "session_id": payload.session_id}


@router.get("/sessions")
def chat_sessions():
    return {"sessions": chat_service.get_all_sessions()}


@router.get("/config")
def chat_get_config():
    cfg = chat_service.get_config()
    masked = dict(cfg)
    if masked.get("api_key"):
        masked["api_key"] = masked["api_key"][:6] + "•" * 10
    return masked


@router.post("/config")
def chat_set_config(payload: ConfigPayload):
    data = {k: v for k, v in payload.model_dump().items() if v is not None}
    chat_service.set_config(data)
    return {"ok": True, "provider": chat_service.get_config()["provider"]}


@router.get("/ollama-models")
async def ollama_models():
    models = await chat_service.get_ollama_models()
    return {"models": models}
