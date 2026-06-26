from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.templating import Jinja2Templates
from app.services.chat_data_service import (
    get_today_violations_count,
    get_yesterday_violations_count,
    get_top_violation_today,
    get_overall_top_violation,
    get_total_violations_count,
    get_today_breakdown,
)
import sqlite3
from pathlib import Path
from datetime import datetime, timedelta

router = APIRouter()
templates = Jinja2Templates(directory="templates")

CURRENT_FILE = Path(__file__).resolve()
PROJECT_ROOT = CURRENT_FILE.parents[4]
DB_PATH = PROJECT_ROOT / "ppe.db"

def _connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


@router.get("/dashboard", response_class=HTMLResponse)
def dashboard(request: Request):
    return templates.TemplateResponse("dashboard.html", {"request": request})


@router.get("/ml", response_class=HTMLResponse)
def ml_page(request: Request):
    return templates.TemplateResponse("ml.html", {"request": request})


@router.get("/api/dashboard/summary")
def dashboard_summary():
    today_count      = get_today_violations_count()
    yesterday_count  = get_yesterday_violations_count()
    total            = get_total_violations_count()
    top_today, top_today_count         = get_top_violation_today()
    overall_top, overall_top_count     = get_overall_top_violation()
    breakdown                          = get_today_breakdown(10)

    if yesterday_count == 0:
        trend = "neutral"
        trend_diff = 0
    elif today_count > yesterday_count:
        trend = "up"
        trend_diff = today_count - yesterday_count
    elif today_count < yesterday_count:
        trend = "down"
        trend_diff = yesterday_count - today_count
    else:
        trend = "neutral"
        trend_diff = 0

    return {
        "today_count":           today_count,
        "yesterday_count":       yesterday_count,
        "total_violations":      total,
        "top_violation_today":   top_today,
        "top_violation_today_count": top_today_count,
        "overall_top_violation": overall_top,
        "overall_top_count":     overall_top_count,
        "trend":                 trend,
        "trend_diff":            trend_diff,
        "today_breakdown":       breakdown,
    }


@router.get("/api/dashboard/chart-data")
def dashboard_chart_data(days: int = 7):
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT DATE(created_at) AS day, COUNT(*) AS c
            FROM violations
            WHERE DATE(created_at) >= DATE('now', ? || ' days')
            GROUP BY DATE(created_at)
            ORDER BY day ASC
            """,
            (f"-{days - 1}",),
        ).fetchall()

    # fill in missing days with 0
    result = {}
    for i in range(days):
        d = (datetime.now() - timedelta(days=days - 1 - i)).strftime("%Y-%m-%d")
        result[d] = 0
    for row in rows:
        result[row["day"]] = int(row["c"])

    # violations by type (for donut)
    with _connect() as conn:
        type_rows = conn.execute(
            """
            SELECT violation_type, COUNT(*) AS c
            FROM violations
            GROUP BY violation_type
            ORDER BY c DESC
            """
        ).fetchall()

    return {
        "daily": [{"date": k, "count": v} for k, v in result.items()],
        "by_type": [{"type": r["violation_type"], "count": int(r["c"])} for r in type_rows],
    }


# ══════════════════════════════════════
#  Analytics page route + data endpoints
# ══════════════════════════════════════

@router.get("/analytics", response_class=HTMLResponse)
def analytics_page(request: Request):
    return templates.TemplateResponse("analytics.html", {"request": request})


@router.get("/api/analytics/overview")
def analytics_overview(days: int = 30):
    """KPI cards + trend data for the analytics page."""
    with _connect() as conn:
        total = conn.execute("SELECT COUNT(*) AS c FROM violations").fetchone()["c"]

        # per-day counts for sparkline / trend
        daily_rows = conn.execute(
            """
            SELECT DATE(created_at) AS day, COUNT(*) AS c
            FROM violations
            WHERE DATE(created_at) >= DATE('now', ? || ' days')
            GROUP BY day ORDER BY day ASC
            """,
            (f"-{days - 1}",),
        ).fetchall()

        # camera counts
        cam_rows = conn.execute(
            "SELECT camera_id, COUNT(*) AS c FROM violations GROUP BY camera_id ORDER BY c DESC"
        ).fetchall()

        # type counts
        type_rows = conn.execute(
            "SELECT violation_type, COUNT(*) AS c FROM violations GROUP BY violation_type ORDER BY c DESC"
        ).fetchall()

        # busiest hour of day (0-23)
        hour_rows = conn.execute(
            "SELECT CAST(strftime('%H', created_at) AS INTEGER) AS hr, COUNT(*) AS c FROM violations GROUP BY hr ORDER BY hr"
        ).fetchall()

        # busiest day of week (0=Mon..6=Sun in strftime: 0=Sun..6=Sat)
        dow_rows = conn.execute(
            "SELECT CAST(strftime('%w', created_at) AS INTEGER) AS dow, COUNT(*) AS c FROM violations GROUP BY dow ORDER BY dow"
        ).fetchall()

    # fill daily
    daily_map = {}
    for i in range(days):
        d = (datetime.now() - timedelta(days=days - 1 - i)).strftime("%Y-%m-%d")
        daily_map[d] = 0
    for r in daily_rows:
        daily_map[r["day"]] = int(r["c"])

    # fill hourly 0-23
    hour_map = {h: 0 for h in range(24)}
    for r in hour_rows:
        hour_map[int(r["hr"])] = int(r["c"])

    # fill dow 0-6 (Sun=0)
    dow_map = {d: 0 for d in range(7)}
    for r in dow_rows:
        dow_map[int(r["dow"])] = int(r["c"])

    # week-over-week
    this_week = sum(
        v for k, v in daily_map.items()
        if k >= (datetime.now() - timedelta(days=6)).strftime("%Y-%m-%d")
    )
    last_week = sum(
        v for k, v in daily_map.items()
        if (datetime.now() - timedelta(days=13)).strftime("%Y-%m-%d") <= k
        <= (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d")
    )

    return {
        "total":      int(total),
        "this_week":  this_week,
        "last_week":  last_week,
        "daily":      [{"date": k, "count": v} for k, v in daily_map.items()],
        "by_type":    [{"type": r["violation_type"], "count": int(r["c"])} for r in type_rows],
        "by_camera":  [{"camera": r["camera_id"],    "count": int(r["c"])} for r in cam_rows],
        "by_hour":    [{"hour": h, "count": hour_map[h]} for h in range(24)],
        "by_dow":     [{"dow": d, "count": dow_map[d]}   for d in range(7)],
    }


@router.get("/api/analytics/heatmap")
def analytics_heatmap(weeks: int = 12):
    """GitHub-style heatmap: last N weeks, one cell per day."""
    days = weeks * 7
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT DATE(created_at) AS day, COUNT(*) AS c
            FROM violations
            WHERE DATE(created_at) >= DATE('now', ? || ' days')
            GROUP BY day
            """,
            (f"-{days - 1}",),
        ).fetchall()
    day_map = {r["day"]: int(r["c"]) for r in rows}
    cells = []
    for i in range(days):
        d = (datetime.now() - timedelta(days=days - 1 - i)).strftime("%Y-%m-%d")
        cells.append({"date": d, "count": day_map.get(d, 0)})
    return {"cells": cells, "weeks": weeks}
