from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.db.models import Base, NotificationSettings

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[2]  # backend/app
DB_PATH = BASE_DIR.parent / "ppe.db"           # backend/ppe.db
DB_URL = f"sqlite:///{DB_PATH}"


engine = create_engine(DB_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

def init_db():
    Base.metadata.create_all(bind=engine)

    # ✅ Ensure settings row exists
    db = SessionLocal()
    try:
        row = db.query(NotificationSettings).first()
        if not row:
            row = NotificationSettings(telegram_enabled=False)  # default OFF
            db.add(row)
            db.commit()
    finally:
        db.close()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()