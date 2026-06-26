from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.db.schemas import NotificationSettingsOut, NotificationSettingsUpdate
from app.services.settings_service import get_settings, set_telegram_enabled

router = APIRouter()

@router.get("/settings/notifications", response_model=NotificationSettingsOut)
def read_notification_settings(db: Session = Depends(get_db)):
    return get_settings(db)

@router.put("/settings/notifications", response_model=NotificationSettingsOut)
def update_notification_settings(payload: NotificationSettingsUpdate, db: Session = Depends(get_db)):
    return set_telegram_enabled(db, payload.telegram_enabled)