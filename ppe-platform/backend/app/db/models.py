from sqlalchemy.orm import declarative_base
from sqlalchemy import Column, Integer, String, DateTime, Boolean
from datetime import datetime

Base = declarative_base()

class Violation(Base):
    __tablename__ = "violations"

    id = Column(Integer, primary_key=True, index=True)
    camera_id = Column(String, index=True)
    track_id = Column(Integer, index=True)
    violation_type = Column(String, index=True)
    snapshot_path = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


# ✅ NEW TABLE
class NotificationSettings(Base):
    __tablename__ = "notification_settings"

    id = Column(Integer, primary_key=True, index=True)
    telegram_enabled = Column(Boolean, default=True)