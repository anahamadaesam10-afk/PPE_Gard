from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.db.schemas import ViolationCreate, ViolationOut
from app.services.violation_service import create_violation, list_violations
from pathlib import Path
from app.services.notifier import send_telegram
from app.services.settings_service import get_settings
from app.db.models import Violation
from datetime import datetime, timedelta

router = APIRouter()

# ─── Cooldown config ───────────────────────────────────────────────
# نفس الشخص (camera_id + track_id + violation_type) مش هيتسجل تاني
# إلا بعد COOLDOWN_MINUTES دقيقة
COOLDOWN_MINUTES = 5
# ───────────────────────────────────────────────────────────────────


def snapshot_abs_path(snapshot_url_path: str) -> str:
    backend_dir = Path(__file__).resolve().parents[3]
    rel = snapshot_url_path.lstrip("/")
    return str(backend_dir / rel)


def is_duplicate(db: Session, payload: ViolationCreate) -> bool:
    """
    بترجع True لو نفس الـ (camera_id, track_id, violation_type)
    اتسجل خلال آخر COOLDOWN_MINUTES دقايق.
    """
    cutoff = datetime.utcnow() - timedelta(minutes=COOLDOWN_MINUTES)
    existing = (
        db.query(Violation)
        .filter(
            Violation.camera_id     == payload.camera_id,
            Violation.track_id      == payload.track_id,
            Violation.violation_type == payload.violation_type,
            Violation.created_at    >= cutoff,
        )
        .first()
    )
    return existing is not None


@router.post("/violations", response_model=ViolationOut)
def post_violation(payload: ViolationCreate, db: Session = Depends(get_db)):

    # ✅ Cooldown check — امنع التكرار قبل أي حاجة
    if is_duplicate(db, payload):
        print(
            f"[COOLDOWN] Skipped duplicate — camera={payload.camera_id} "
            f"track={payload.track_id} type={payload.violation_type}"
        )
        # نرجع آخر violation موجودة بدل ما نعمل error
        last = (
            db.query(Violation)
            .filter(
                Violation.camera_id      == payload.camera_id,
                Violation.track_id       == payload.track_id,
                Violation.violation_type == payload.violation_type,
            )
            .order_by(Violation.created_at.desc())
            .first()
        )
        return last

    v = create_violation(db, payload)

    s = get_settings(db)
    if s.telegram_enabled:
        msg = (
            "🚨 *PPE Violation Detected*\n\n"
            f"📷 *Camera:* {v.camera_id}\n"
            f"👤 *Track ID:* {v.track_id}\n"
            f"⚠️ *Type:* `{v.violation_type}`\n"
            f"🕒 *Time:* {v.created_at}"
        )

        img_abs = None
        if v.snapshot_path:
            backend_dir = Path(__file__).resolve().parents[3]
            rel = v.snapshot_path.lstrip("/")
            img_abs = str(backend_dir / rel)

        ok, info = send_telegram(msg, img_abs)
        print("[TELEGRAM]", ok, info)
    else:
        print("[TELEGRAM] skipped (disabled)")

    return v


@router.get("/violations", response_model=list[ViolationOut])
def get_violations(limit: int = 100, db: Session = Depends(get_db)):
    return list_violations(db, limit=limit)


from fastapi import HTTPException, Header
from sqlalchemy import delete
import os

_DELETE_SECRET = os.getenv("DELETE_API_KEY", "")


def _check_delete_key(x_api_key: str | None = Header(default=None)):
    """
    لو DELETE_API_KEY متحددة في .env، كل طلب حذف لازم يبعت
    الـ header: X-Api-Key: <القيمة>.
    لو مش متحددة → مش هيطلب مفتاح (dev mode).
    """
    if _DELETE_SECRET and x_api_key != _DELETE_SECRET:
        raise HTTPException(status_code=403, detail="Invalid or missing X-Api-Key")


@router.delete("/violations/{violation_id}")
def delete_violation(
    violation_id: int,
    db: Session = Depends(get_db),
    _: None = Depends(_check_delete_key),
):
    v = db.query(Violation).filter(Violation.id == violation_id).first()
    if not v:
        raise HTTPException(status_code=404, detail="Violation not found")
    db.delete(v)
    db.commit()
    return {"ok": True, "deleted_id": violation_id}


@router.delete("/violations")
def delete_all_violations(
    db: Session = Depends(get_db),
    _: None = Depends(_check_delete_key),
):
    db.execute(delete(Violation))
    db.commit()
    return {"ok": True, "deleted_all": True}
