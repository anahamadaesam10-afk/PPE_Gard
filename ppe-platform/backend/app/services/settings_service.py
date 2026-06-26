from sqlalchemy.orm import Session
from app.db.models import NotificationSettings

def ensure_settings(db: Session) -> NotificationSettings:
    row = db.query(NotificationSettings).first()
    if not row:
        row = NotificationSettings(telegram_enabled=False)  # default OFF — matches init_db
        db.add(row)
        db.commit()
        db.refresh(row)
    return row

def get_settings(db: Session) -> NotificationSettings:
    return ensure_settings(db)

def set_telegram_enabled(db: Session, enabled: bool) -> NotificationSettings:
    row = ensure_settings(db)
    row.telegram_enabled = bool(enabled)
    db.commit()
    db.refresh(row)
    return row