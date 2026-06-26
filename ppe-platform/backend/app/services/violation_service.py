from pathlib import Path
from sqlalchemy.orm import Session

from app.db.models import Violation
from app.db.schemas import ViolationCreate


def normalize_snapshot_path(p: str | None) -> str | None:
    """
    الهدف: نخزن snapshot_path في DB بشكل ثابت:
      /static/snapshots/<filename>

    وده بيحل مشكلة:
    - صور قديمة بتفتح وصور جديدة Not Found
    - لو ال ML بعت:
        E:\\...\\snapshots\\file.jpg
      أو:
        static/snapshots/file.jpg
      أو:
        snapshots/file.jpg
      أو:
        /snapshots/file.jpg
    """

    if not p:
        return None

    p = str(p).strip()
    if not p:
        return None

    # ✅ لو already صحيح
    if p.startswith("/static/"):
        return p

    # ✅ لو static/ بدون سلاش
    if p.startswith("static/"):
        return "/" + p

    # ✅ لو snapshots/ بس
    if p.startswith("snapshots/"):
        return "/static/" + p

    # ✅ لو /snapshots/...
    if p.startswith("/snapshots/"):
        return "/static" + p

    # ✅ لو path كامل بتاع ويندوز أو فيه backslashes
    # نخزن اسم الملف فقط ونحطه تحت /static/snapshots/
    if ":" in p or "\\" in p:
        name = Path(p).name
        return f"/static/snapshots/{name}"

    # fallback: اعتبره اسم ملف فقط
    return f"/static/snapshots/{p}"


def create_violation(db: Session, payload: ViolationCreate) -> Violation:
    data = payload.model_dump()

    # ✅ هنا أهم سطر: نصلح snapshot_path قبل التخزين
    data["snapshot_path"] = normalize_snapshot_path(data.get("snapshot_path"))

    v = Violation(**data)
    db.add(v)
    db.commit()
    db.refresh(v)
    return v


def list_violations(db: Session, limit: int = 100) -> list[Violation]:
    return db.query(Violation).order_by(Violation.created_at.desc()).limit(limit).all()