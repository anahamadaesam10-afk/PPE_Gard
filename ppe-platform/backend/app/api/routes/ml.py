from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from app.services.ml_manager import MLManager
from pathlib import Path
from fastapi import UploadFile, File
from typing import Literal, Optional
from ultralytics import YOLO
from urllib.parse import unquote
import uuid as _uuid
import json
import os
import sys

router = APIRouter()
ml = MLManager()

# ✅ بايثون الجهاز — بياخد الـ Python اللي شغّال بيها الـ backend تلقائياً
PYTHON_EXE  = os.getenv("PYTHON_EXE", sys.executable)
ML_API_URL  = "http://127.0.0.1:8000"   # backend و ML دايماً على نفس الجهاز
ML_CAMERA_ID = "cam-01"                  # label نصي بس — غيّره من الـ UI مش من هنا


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────
def _project_root() -> Path:
    return Path(__file__).resolve().parents[3].parent   # ppe-platform/

def _uploads_dir() -> Path:
    d = Path(__file__).resolve().parents[3] / "uploads"
    d.mkdir(parents=True, exist_ok=True)
    return d

def _script_path() -> Path:
    return _project_root() / "ML" / "src" / "run_yolo_send.py"

def _allowed_path(p: Path) -> bool:
    root = _project_root()
    a1 = (root / "ML").resolve()
    a2 = _uploads_dir().resolve()
    s = str(p)
    return s.startswith(str(a1)) or s.startswith(str(a2))


# ──────────────────────────────────────────────────────────────────
# Models (Pydantic)
# ──────────────────────────────────────────────────────────────────

class ModelConfig(BaseModel):
    """Config لموديل واحد"""
    model_id: str | None = None          # اختياري، لو مش موجود بنعمله UUID
    label: str | None = None             # اسم الموديل اللي يظهر على الشاشة
    model_path: str
    tracker_path: str | None = None
    violation_classes: list[str] = []
    conf: float = 0.4
    threshold_seconds: float = 4.0
    clear_seconds: float = 10.0


class ProximityRule(BaseModel):
    """قاعدة قرب واحدة"""
    name: str
    class1: str
    class2: str
    max_distance: float = 150.0
    threshold: float = 4.0
    clear: float = 10.0


class AbsenceRule(BaseModel):
    """مخالفة غياب: person موجود لكن كلاس معين غايب من منطقته"""
    name: str                    # اسم المخالفة  e.g. "No Safety Vest"
    person_class: str = "person" # اسم كلاس الشخص في الموديل
    absent_class: str            # الكلاس المفروض يكون موجود  e.g. "safety-vest"
    threshold: float = 4.0       # ثواني قبل تسجيل المخالفة
    clear: float = 10.0          # ثواني بعد الاختفاء لإعادة الضبط


class ZoneRule(BaseModel):
    """مخالفة منطقة نسبية: كلاس X لازم يكون في % معينة من box الـ person"""
    name: str                      # اسم المخالفة  e.g. "Helmet Not On Head"
    person_class: str = "person"   # اسم كلاس الشخص
    target_class: str              # الكلاس المفروض يكون في المنطقة e.g. "helmet"
    zone: str = "top"              # top | bottom | left | right
    zone_pct: float = 0.35         # نسبة من ارتفاع/عرض الـ person (0.0–1.0)
    threshold: float = 4.0
    clear: float = 10.0


class MLStartPayload(BaseModel):
    """Payload جديد: list من الموديلات + shared video settings"""
    models: list[ModelConfig]

    source_type: str = "webcam"
    video_path: str | None = None
    rtsp_url: str | None = None

    resize_w: int = 1280
    resize_h: int = 720

    proximity_rules: list[ProximityRule] = []
    absence_rules:   list[AbsenceRule]   = []
    zone_rules:      list[ZoneRule]      = []


# ──────────────────────────────────────────────────────────────────
# STATUS
# ──────────────────────────────────────────────────────────────────
@router.get("/ml/status")
def ml_status():
    return ml.status()


# ──────────────────────────────────────────────────────────────────
# LOGS
# ──────────────────────────────────────────────────────────────────
@router.get("/ml/logs")
def ml_logs(limit: int = 200):
    return {"lines": ml.get_logs(limit)}


# ──────────────────────────────────────────────────────────────────
# MODEL CLASSES
# ──────────────────────────────────────────────────────────────────
@router.get("/ml/model-classes")
def ml_model_classes(path: str):
    try:
        raw = unquote(path)
        p = Path(raw).resolve()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid path")

    if not p.exists():
        raise HTTPException(status_code=404, detail=f"Model not found: {p}")

    if not _allowed_path(p):
        raise HTTPException(status_code=403, detail="Path not allowed")

    try:
        m = YOLO(str(p))
        names = m.names
        classes = [names[i] for i in sorted(names.keys())]
        return {"path": str(p), "classes": classes, "names": names}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to load model: {e}")


# ──────────────────────────────────────────────────────────────────
# START  (multi-model)
# ──────────────────────────────────────────────────────────────────
@router.post("/ml/start")
def ml_start(payload: MLStartPayload):
    if not payload.models:
        raise HTTPException(status_code=400, detail="لازم تضيف موديل واحد على الأقل")

    script = _script_path()
    if not script.exists():
        raise HTTPException(status_code=500, detail=f"Script not found: {script}")

    if not Path(PYTHON_EXE).exists():
        raise HTTPException(
            status_code=500,
            detail=f"PYTHON_EXE not found: {PYTHON_EXE}. Set PYTHON_EXE in your .env file."
        )

    # source
    if payload.source_type == "webcam":
        source_value = "0"
    elif payload.source_type == "file":
        if not payload.video_path:
            raise HTTPException(status_code=400, detail="video_path required for source_type='file'")
        if not Path(payload.video_path).exists():
            raise HTTPException(status_code=400, detail=f"video_path not found: {payload.video_path}")
        source_value = payload.video_path
    elif payload.source_type == "rtsp":
        if not payload.rtsp_url or not payload.rtsp_url.startswith("rtsp://"):
            raise HTTPException(status_code=400, detail="rtsp_url required and must start with rtsp://")
        source_value = payload.rtsp_url
    else:
        raise HTTPException(status_code=400, detail="source_type must be 'webcam', 'file', or 'rtsp'")

    started = []
    errors  = []

    # Body-part class names that should NEVER be treated as violations
    BODY_PART_NAMES = {
        "head", "face", "hands", "hand", "foot", "feet",
        "ear", "eyes", "body", "torso",
    }

    def clean_violations(raw: list[str]) -> list[str]:
        cleaned = [s for s in raw if s.strip() and s.strip().lower() not in BODY_PART_NAMES]
        excluded = [s for s in raw if s.strip().lower() in BODY_PART_NAMES]
        if excluded:
            print(f"[API] ⚠️  Excluded body-part classes from violations: {excluded}")
        return cleaned

    default_tracker = str(_project_root() / "ML" / "tracker.yaml")

    if len(payload.models) == 0:
        raise HTTPException(status_code=400, detail="لازم تضيف موديل واحد على الأقل")

    # ── Validate all models first ──
    validated = []
    for cfg in payload.models:
        mid = cfg.model_id or str(_uuid.uuid4())[:8]
        tracker = cfg.tracker_path or default_tracker
        model_p   = Path(cfg.model_path)
        tracker_p = Path(tracker)
        if not model_p.exists():
            errors.append(f"[{mid}] model_path not found: {cfg.model_path}")
            continue
        if not tracker_p.exists():
            errors.append(f"[{mid}] tracker_path not found: {tracker}")
            continue
        violations = clean_violations(cfg.violation_classes)
        validated.append({
            "mid": mid, "model_p": model_p,
            "tracker_p": tracker_p, "violations": violations,
            "cfg": cfg,
        })

    if not validated:
        return {
            "ok": False, "started": [], "errors": errors,
            "message": f"0 model(s) started, {len(errors)} error(s)",
        }

    # ── Strategy: ONE process handles ALL models dynamically ──
    combined_id = "combined"
    m1 = validated[0]  # used for conf/threshold/clear (shared settings)

    # Build --models, --trackers, --labels, --violations-list
    models_arg     = ",".join(str(v["model_p"])   for v in validated)
    trackers_arg   = ",".join(str(v["tracker_p"]) for v in validated)
    labels_arg     = ",".join(v["cfg"].label or v["mid"] for v in validated)
    violations_arg = "|".join(",".join(v["violations"]) for v in validated)

    base_args = [
        "--models",          models_arg,
        "--trackers",        trackers_arg,
        "--labels",          labels_arg,
        "--violations-list", violations_arg,
        "--source",          source_value,
        "--conf",            str(m1["cfg"].conf),
        "--resize",          f"{payload.resize_w}x{payload.resize_h}",
        "--threshold",       str(m1["cfg"].threshold_seconds),
        "--clear",           str(m1["cfg"].clear_seconds),
        "--api",             ML_API_URL,
        "--camera",          ML_CAMERA_ID,
    ]

    # ── Smart rules ──
    if payload.proximity_rules:
        rules_list = [r.model_dump() for r in payload.proximity_rules]
        base_args += ["--proximity-rules", json.dumps(rules_list, ensure_ascii=False)]

    if payload.absence_rules:
        rules_list = [r.model_dump() for r in payload.absence_rules]
        base_args += ["--absence-rules", json.dumps(rules_list, ensure_ascii=False)]

    if payload.zone_rules:
        rules_list = [r.model_dump() for r in payload.zone_rules]
        base_args += ["--zone-rules", json.dumps(rules_list, ensure_ascii=False)]

    ok, msg = ml.start_one(
        model_id=combined_id,
        python_exe=PYTHON_EXE,
        script_path=str(script),
        args=base_args,
        cwd=str(script.parent),
        meta={"model_count": len(validated)},
    )

    if ok:
        started.append({
            "id":         combined_id,
            "models":     [str(v["model_p"]) for v in validated],
            "violations": [v["violations"]   for v in validated],
        })
    else:
        errors.append(f"[{combined_id}] {msg}")

    return {
        "ok": len(started) > 0,
        "started": started,
        "errors": errors,
        "message": f"Started {len(started)} process(es)" + (f", {len(errors)} error(s)" if errors else ""),
    }


# ──────────────────────────────────────────────────────────────────
# STOP ALL
# ──────────────────────────────────────────────────────────────────
@router.post("/ml/stop")
def ml_stop():
    ok, msg = ml.stop_all()
    return {"ok": ok, "message": msg}


# ──────────────────────────────────────────────────────────────────
# STOP ONE
# ──────────────────────────────────────────────────────────────────
@router.post("/ml/stop/{model_id}")
def ml_stop_one(model_id: str):
    ok, msg = ml.stop_one(model_id)
    return {"ok": ok, "message": msg}


# ──────────────────────────────────────────────────────────────────
# UPLOAD
# ──────────────────────────────────────────────────────────────────
@router.post("/ml/upload")
async def ml_upload(kind: str, file: UploadFile = File(...)):
    """
    kind: model | tracker | video
    لو kind=model → بنحفظه باسم فريد (model_<uuid>.pt)
    """
    uploads = _uploads_dir()
    allowed = {"model", "tracker", "video"}
    if kind not in allowed:
        raise HTTPException(status_code=400, detail=f"kind must be one of {allowed}")

    filename = file.filename or "upload.bin"
    ext = Path(filename).suffix.lower()

    if kind == "model" and ext not in {".pt"}:
        raise HTTPException(status_code=400, detail="Model must be .pt")
    if kind == "tracker" and ext not in {".yaml", ".yml"}:
        raise HTTPException(status_code=400, detail="Tracker must be .yaml/.yml")
    if kind == "video" and ext not in {".mp4", ".avi", ".mov", ".mkv"}:
        raise HTTPException(status_code=400, detail="Video must be mp4/avi/mov/mkv")

    # موديلات → اسم فريد عشان نتحمل أكتر من موديل
    if kind == "model":
        uid = str(_uuid.uuid4())[:8]
        save_path = uploads / f"model_{uid}{ext}"
    else:
        save_path = uploads / f"{kind}{ext}"

    data = await file.read()
    save_path.write_bytes(data)

    return {"ok": True, "path": str(save_path)}
