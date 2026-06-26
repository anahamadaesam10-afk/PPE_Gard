from pydantic import BaseModel
from datetime import datetime
from typing import Optional

# -------------------------
# Violations
# -------------------------
class ViolationCreate(BaseModel):
    camera_id: str
    track_id: int
    violation_type: str
    snapshot_path: Optional[str] = None

class ViolationOut(BaseModel):
    id: int
    camera_id: str
    track_id: int
    violation_type: str
    snapshot_path: Optional[str]
    created_at: datetime

    class Config:
        from_attributes = True


# -------------------------
# Notification Settings
# -------------------------
class NotificationSettingsOut(BaseModel):
    telegram_enabled: bool

    class Config:
        from_attributes = True

class NotificationSettingsUpdate(BaseModel):
    telegram_enabled: bool