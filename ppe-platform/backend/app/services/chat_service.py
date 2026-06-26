"""
PPE Platform — Chat Service  (Data-Injected Context Strategy)
=============================================================
Strategy: Instead of relying on the model to call tools (which fails with
weak free models), we inject ALL live dashboard data directly into the
system prompt on every request. This way ANY model can answer accurately.

The data snapshot is refreshed every call, so new violations are always
reflected in responses.
"""

from __future__ import annotations

import os
import json
import textwrap
import httpx
import asyncio
import uuid
from typing import Optional
from datetime import datetime, timedelta

# ── DB helpers ───────────────────────────────────────────────────────────────
from app.services.chat_data_service import (
    get_today_violations_count,
    get_yesterday_violations_count,
    get_top_violation_today,
    get_overall_top_violation,
    get_recent_violations,
    get_today_breakdown,
    get_violations_by_camera,
    get_violations_by_type_all,
    get_violations_last_n_days,
    get_camera_list,
    get_violations_by_camera_today,
    get_total_violations_count,
)

# ── Runtime config ────────────────────────────────────────────────────────────
_config: dict = {
    "provider":     os.getenv("CHAT_PROVIDER", "ollama"),
    "ollama_url":   os.getenv("OLLAMA_URL", "http://127.0.0.1:11434"),
    "ollama_model": os.getenv("OLLAMA_MODEL", "qwen2.5:3b"),
    "api_key":      os.getenv("CHAT_API_KEY", ""),
    "api_model":    os.getenv("CHAT_API_MODEL", ""),
    "timeout":      int(os.getenv("OLLAMA_TIMEOUT", "120")),
}

GROQ_MODELS = [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "gemma2-9b-it",
    "mixtral-8x7b-32768",
]
OPENROUTER_MODELS = [
    "meta-llama/llama-3.3-70b-instruct:free",
    "google/gemma-3-27b-it:free",
    "mistralai/mistral-7b-instruct:free",
    "deepseek/deepseek-r1:free",
    "qwen/qwen-2.5-72b-instruct:free",
]

def get_config() -> dict:
    return dict(_config)

def set_config(data: dict) -> None:
    for k in ("provider", "ollama_url", "ollama_model", "api_key", "api_model"):
        if k in data:
            _config[k] = str(data[k]).strip()


# ══════════════════════════════════════════════════════════════════════════════
#  MEMORY STORE
# ══════════════════════════════════════════════════════════════════════════════

_MEMORY_WINDOW = 10
_sessions: dict[str, list] = {}

def _get_history(session_id: str) -> list[dict]:
    return _sessions.setdefault(session_id, [])

def _append_history(session_id: str, role: str, content: str) -> None:
    hist = _get_history(session_id)
    hist.append({"role": role, "content": content})
    max_items = _MEMORY_WINDOW * 2
    if len(hist) > max_items:
        _sessions[session_id] = hist[-max_items:]

def clear_history(session_id: str) -> None:
    _sessions.pop(session_id, None)

def get_all_sessions() -> list[str]:
    return list(_sessions.keys())


# ══════════════════════════════════════════════════════════════════════════════
#  TASK STORE  — background tasks + polling
# ══════════════════════════════════════════════════════════════════════════════

# task_id -> { status: "pending"|"done"|"error", reply, model, provider, created_at }
_tasks: dict[str, dict] = {}
_TASK_TTL_MINUTES = 10   # نمسح الـ tasks القديمة بعد 10 دقيقة


def create_task(task_id: str) -> None:
    _tasks[task_id] = {
        "status": "pending",
        "reply": None,
        "model": None,
        "provider": None,
        "created_at": datetime.now(),
    }
    _cleanup_old_tasks()


def _cleanup_old_tasks() -> None:
    cutoff = datetime.now() - timedelta(minutes=_TASK_TTL_MINUTES)
    expired = [tid for tid, t in _tasks.items() if t["created_at"] < cutoff]
    for tid in expired:
        _tasks.pop(tid, None)


def get_task(task_id: str) -> dict | None:
    return _tasks.get(task_id)


async def run_task_in_background(task_id: str, message: str, session_id: str) -> None:
    """يشتغل في الـ background — يسأل الـ LLM ويحفظ النتيجة في _tasks."""
    try:
        history = _get_history(session_id)
        reply = await _run_agent(message, history)
        _append_history(session_id, "user", message)
        _append_history(session_id, "assistant", reply)
        cfg = get_config()
        model_label = (
            cfg["ollama_model"] if cfg["provider"] == "ollama"
            else cfg["api_model"] or cfg["provider"]
        )
        _tasks[task_id] = {
            **_tasks.get(task_id, {}),
            "status": "done",
            "reply": reply or "المساعد لم يرجع ردًا.",
            "model": model_label,
            "provider": cfg["provider"],
            "created_at": _tasks.get(task_id, {}).get("created_at", datetime.now()),
        }
    except Exception as e:
        _tasks[task_id] = {
            **_tasks.get(task_id, {}),
            "status": "error",
            "reply": str(e),
            "model": None,
            "provider": None,
            "created_at": _tasks.get(task_id, {}).get("created_at", datetime.now()),
        }


# ══════════════════════════════════════════════════════════════════════════════
#  LIVE DATA SNAPSHOT  — fetches ALL data from DB and formats as text
# ══════════════════════════════════════════════════════════════════════════════

def _build_live_data_snapshot() -> str:
    """
    Pull a complete, fresh snapshot from the database and format it as
    a structured Arabic text block to inject into the system prompt.
    This is called on every chat request so data is always current.
    """
    try:
        today_count     = get_today_violations_count()
        yesterday_count = get_yesterday_violations_count()
        total_count     = get_total_violations_count()
        top_today, top_today_n       = get_top_violation_today()
        top_overall, top_overall_n   = get_overall_top_violation()
        today_breakdown = get_today_breakdown(limit=20)
        all_types       = get_violations_by_type_all()
        camera_all      = get_violations_by_camera()
        camera_today    = get_violations_by_camera_today()
        recent          = get_recent_violations(limit=20)
        last_7_days     = get_violations_last_n_days(7)
        last_30_days    = get_violations_last_n_days(30)
        camera_list     = get_camera_list()

        lines = [
            "═══════════════════════════════════════════",
            "  بيانات الداشبورد الحية — محدَّثة الآن",
            f"  وقت السحب: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
            "═══════════════════════════════════════════",
            "",
            "📊 ملخص عام:",
            f"  • مخالفات اليوم:       {today_count}",
            f"  • مخالفات أمس:         {yesterday_count}",
            f"  • الإجمالي الكلي:       {total_count}",
            f"  • أكثر مخالفة اليوم:   {top_today or 'لا توجد'} ({top_today_n} مرة)",
            f"  • أكثر مخالفة إجمالاً: {top_overall or 'لا توجد'} ({top_overall_n} مرة)",
            "",
            f"📷 الكاميرات المتصلة: {', '.join(camera_list) if camera_list else 'لا توجد'}",
            "",
        ]

        # Today breakdown
        if today_breakdown:
            lines.append("📋 تفاصيل مخالفات اليوم حسب النوع:")
            for r in today_breakdown:
                lines.append(f"  • {r['violation_type']}: {r['count']}")
        else:
            lines.append("📋 لا توجد مخالفات اليوم حتى الآن.")
        lines.append("")

        # All-time by type
        if all_types:
            lines.append("📈 إجمالي المخالفات حسب النوع (كل الأوقات):")
            for r in all_types:
                lines.append(f"  • {r['violation_type']}: {r['count']}")
        lines.append("")

        # Camera stats
        if camera_all:
            lines.append("🎥 إجمالي المخالفات لكل كاميرا:")
            for r in camera_all:
                lines.append(f"  • {r['camera_id']}: {r['count']}")
        if camera_today:
            lines.append("🎥 مخالفات اليوم لكل كاميرا:")
            for r in camera_today:
                lines.append(f"  • {r['camera_id']}: {r['count']}")
        lines.append("")

        # Last 7 days trend
        if last_7_days:
            lines.append("📅 المخالفات اليومية (آخر 7 أيام):")
            for r in sorted(last_7_days, key=lambda x: x["date"]):
                lines.append(f"  • {r['date']}: {r['count']} مخالفة")
        lines.append("")

        # Last 30 days trend
        if last_30_days:
            lines.append("📅 المخالفات اليومية (آخر 30 يوم):")
            for r in sorted(last_30_days, key=lambda x: x["date"]):
                lines.append(f"  • {r['date']}: {r['count']} مخالفة")
        lines.append("")

        # Recent violations
        if recent:
            lines.append(f"🔴 آخر {len(recent)} مخالفة مسجلة:")
            for r in recent:
                lines.append(
                    f"  [{r.get('id')}] {r.get('violation_type')} | "
                    f"كاميرا {r.get('camera_id')} | "
                    f"track {r.get('track_id')} | "
                    f"{r.get('created_at')}"
                )
        lines.append("═══════════════════════════════════════════")

        return "\n".join(lines)

    except Exception as e:
        return f"[تعذّر جلب بيانات الداشبورد: {e}]"


# ══════════════════════════════════════════════════════════════════════════════
#  SYSTEM PROMPT
# ══════════════════════════════════════════════════════════════════════════════

AGENT_SYSTEM_TEMPLATE = textwrap.dedent("""
أنت مساعد ذكاء اصطناعي متخصص في منصة مراقبة السلامة الصناعية PPE Guard.
تاريخ ووقت الآن: {today}

لديك في الأسفل بيانات حية ومحدَّثة مباشرة من قاعدة البيانات.
استخدم هذه البيانات للإجابة على أي سؤال يتعلق بالمخالفات أو الإحصائيات أو التقارير.

قواعد مهمة:
1. أجب بناءً على البيانات المقدمة لك فقط — لا تخترع أرقاماً.
2. إذا سألك المستخدم بالعربية، أجب بالعربية. إذا سألك بالإنجليزية، أجب بالإنجليزية.
3. كن دقيقاً ومختصراً ومفيداً.
4. يمكنك تقديم تقارير شاملة وتحليلات وتوصيات بناءً على البيانات.
5. استخدم الذاكرة السابقة للمحادثة للسياق.
6. البيانات أدناه محدَّثة لحظياً وتعكس أحدث حالة للنظام.

{live_data}
""").strip()


# ══════════════════════════════════════════════════════════════════════════════
#  LLM CALLERS
# ══════════════════════════════════════════════════════════════════════════════

async def _call_llm(messages: list[dict]) -> str:
    p = _config["provider"]
    if p == "groq":
        return await _call_groq(messages)
    if p == "openrouter":
        return await _call_openrouter(messages)
    return await _call_ollama(messages)


async def _call_ollama(messages: list[dict]) -> str:
    prompt = ""
    for m in messages:
        role = m["role"]
        content = m["content"]
        if role == "system":
            prompt += f"System: {content}\n\n"
        elif role == "user":
            prompt += f"User: {content}\n"
        elif role == "assistant":
            prompt += f"Assistant: {content}\n"
    prompt += "Assistant:"

    async with httpx.AsyncClient(timeout=_config["timeout"]) as client:
        r = await client.post(
            f"{_config['ollama_url']}/api/generate",
            json={"model": _config["ollama_model"], "prompt": prompt, "stream": False},
        )
        r.raise_for_status()
        return (r.json().get("response") or "").strip()


async def _call_groq(messages: list[dict]) -> str:
    api_key = _config.get("api_key", "").strip()
    if not api_key:
        raise ValueError("Groq API key مطلوبة. افتح ⚙️ Settings وادخل الـ key.")
    async with httpx.AsyncClient(timeout=60) as client:
        r = await client.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={"model": _config["api_model"] or GROQ_MODELS[0], "messages": messages, "max_tokens": 1024},
        )
        if not r.is_success:
            try:
                msg = r.json().get("error", {}).get("message") or r.text
            except Exception:
                msg = r.text
            raise ValueError(f"Groq error {r.status_code}: {msg}")
        return r.json()["choices"][0]["message"]["content"].strip()


async def _call_openrouter(messages: list[dict]) -> str:
    api_key = _config.get("api_key", "").strip()
    if not api_key:
        raise ValueError("OpenRouter API key مطلوبة. افتح ⚙️ Settings وادخل الـ key.")
    async with httpx.AsyncClient(timeout=60) as client:
        r = await client.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "HTTP-Referer": "https://ppe-platform.local",
                "X-Title": "PPE Safety Platform",
            },
            json={"model": _config["api_model"] or OPENROUTER_MODELS[0], "messages": messages},
        )
        if not r.is_success:
            try:
                msg = r.json().get("error", {}).get("message") or r.text
            except Exception:
                msg = r.text
            raise ValueError(f"OpenRouter error {r.status_code}: {msg}")
        return r.json()["choices"][0]["message"]["content"].strip()


async def _ask_ollama_models() -> list[str]:
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.get(f"{_config['ollama_url']}/api/tags")
            r.raise_for_status()
            return [m["name"] for m in r.json().get("models", [])]
    except Exception:
        return []


# ══════════════════════════════════════════════════════════════════════════════
#  MAIN CHAT HANDLER
# ══════════════════════════════════════════════════════════════════════════════

async def _run_agent(user_message: str, history: list[dict]) -> str:
    """
    Build messages with injected live data + history, then call LLM directly.
    No tool-calling loop needed — data is already in the context.
    """
    # Get fresh live data snapshot on every request
    live_data = _build_live_data_snapshot()

    system_content = AGENT_SYSTEM_TEMPLATE.format(
        today=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        live_data=live_data,
    )

    messages: list[dict] = [{"role": "system", "content": system_content}]

    # Inject conversation history (memory)
    for m in history:
        messages.append({"role": m["role"], "content": m["content"]})

    # Add current user message
    messages.append({"role": "user", "content": user_message})

    raw = await _call_llm(messages)
    return raw.strip()


# ══════════════════════════════════════════════════════════════════════════════
#  PUBLIC API
# ══════════════════════════════════════════════════════════════════════════════

async def ask_chatbot(message: str, session_id: str = "default") -> str:
    history = _get_history(session_id)
    reply = await _run_agent(message, history)
    _append_history(session_id, "user", message)
    _append_history(session_id, "assistant", reply)
    return reply or "المساعد لم يرجع ردًا."


async def get_ollama_models() -> list[str]:
    return await _ask_ollama_models()
