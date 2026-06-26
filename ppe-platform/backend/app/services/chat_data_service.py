import sqlite3
from pathlib import Path
from datetime import datetime, timedelta

CURRENT_FILE = Path(__file__).resolve()
PROJECT_ROOT = CURRENT_FILE.parents[3]
DB_PATH = PROJECT_ROOT / "ppe.db"


def _connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def get_today_date_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def get_yesterday_date_str() -> str:
    return (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")


def get_today_violations_count() -> int:
    today = get_today_date_str()
    with _connect() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS c FROM violations WHERE DATE(created_at) = ?",
            (today,),
        ).fetchone()
    return int(row["c"] if row and row["c"] is not None else 0)


def get_yesterday_violations_count() -> int:
    yesterday = get_yesterday_date_str()
    with _connect() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS c FROM violations WHERE DATE(created_at) = ?",
            (yesterday,),
        ).fetchone()
    return int(row["c"] if row and row["c"] is not None else 0)


def get_top_violation_today():
    today = get_today_date_str()
    with _connect() as conn:
        row = conn.execute(
            """
            SELECT violation_type, COUNT(*) AS c
            FROM violations
            WHERE DATE(created_at) = ?
            GROUP BY violation_type
            ORDER BY c DESC, violation_type ASC
            LIMIT 1
            """,
            (today,),
        ).fetchone()

    if not row:
        return None, 0

    return row["violation_type"], int(row["c"])


def get_overall_top_violation():
    with _connect() as conn:
        row = conn.execute(
            """
            SELECT violation_type, COUNT(*) AS c
            FROM violations
            GROUP BY violation_type
            ORDER BY c DESC, violation_type ASC
            LIMIT 1
            """
        ).fetchone()

    if not row:
        return None, 0

    return row["violation_type"], int(row["c"])


def get_today_breakdown(limit: int = 10):
    today = get_today_date_str()
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT violation_type, COUNT(*) AS c
            FROM violations
            WHERE DATE(created_at) = ?
            GROUP BY violation_type
            ORDER BY c DESC, violation_type ASC
            LIMIT ?
            """,
            (today, limit),
        ).fetchall()

    return [
        {"violation_type": r["violation_type"], "count": int(r["c"])}
        for r in rows
    ]


def get_recent_violations(limit: int = 5):
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT id, camera_id, track_id, violation_type, snapshot_path, created_at
            FROM violations
            ORDER BY datetime(created_at) DESC, id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

    return [dict(r) for r in rows]


def get_total_violations_count() -> int:
    with _connect() as conn:
        row = conn.execute("SELECT COUNT(*) AS c FROM violations").fetchone()
    return int(row["c"] if row and row["c"] is not None else 0)


def get_violations_by_camera() -> list:
    """Count violations grouped by camera."""
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT camera_id, COUNT(*) AS c
            FROM violations
            GROUP BY camera_id
            ORDER BY c DESC
            """
        ).fetchall()
    return [{"camera_id": r["camera_id"], "count": int(r["c"])} for r in rows]


def get_violations_by_type_all() -> list:
    """Count all violations grouped by type."""
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT violation_type, COUNT(*) AS c
            FROM violations
            GROUP BY violation_type
            ORDER BY c DESC
            """
        ).fetchall()
    return [{"violation_type": r["violation_type"], "count": int(r["c"])} for r in rows]


def get_violations_last_n_days(n: int = 7) -> list:
    """Daily violation counts for the last N days."""
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT DATE(created_at) AS day, COUNT(*) AS c
            FROM violations
            WHERE DATE(created_at) >= DATE('now', ?)
            GROUP BY day
            ORDER BY day DESC
            """,
            (f"-{n} days",),
        ).fetchall()
    return [{"date": r["day"], "count": int(r["c"])} for r in rows]


def get_camera_list() -> list:
    """Return distinct camera IDs in the system."""
    with _connect() as conn:
        rows = conn.execute(
            "SELECT DISTINCT camera_id FROM violations ORDER BY camera_id"
        ).fetchall()
    return [r["camera_id"] for r in rows]


def get_violations_by_camera_today() -> list:
    """Per-camera violation counts for today."""
    today = get_today_date_str()
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT camera_id, COUNT(*) AS c
            FROM violations
            WHERE DATE(created_at) = ?
            GROUP BY camera_id
            ORDER BY c DESC
            """,
            (today,),
        ).fetchall()
    return [{"camera_id": r["camera_id"], "count": int(r["c"])} for r in rows]


def get_dashboard_summary() -> dict:
    today_count = get_today_violations_count()
    yesterday_count = get_yesterday_violations_count()
    top_today, top_today_count = get_top_violation_today()
    overall_top, overall_top_count = get_overall_top_violation()
    recent = get_recent_violations(5)
    total = get_total_violations_count()

    if yesterday_count == 0:
        trend_text = "لا توجد بيانات كافية للمقارنة مع أمس."
    elif today_count > yesterday_count:
        trend_text = f"المخالفات اليوم أعلى من أمس بفارق {today_count - yesterday_count}."
    elif today_count < yesterday_count:
        trend_text = f"المخالفات اليوم أقل من أمس بفارق {yesterday_count - today_count}."
    else:
        trend_text = "عدد المخالفات اليوم يساوي عددها أمس."

    return {
        "today_count": today_count,
        "yesterday_count": yesterday_count,
        "top_violation_today": top_today,
        "top_violation_today_count": top_today_count,
        "overall_top_violation": overall_top,
        "overall_top_violation_count": overall_top_count,
        "recent_violations": recent,
        "total_violations": total,
        "trend_text": trend_text,
    }
