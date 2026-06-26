# notifier.py
import os
import requests
from pathlib import Path

def send_telegram(text: str, image_abs_path: str | None = None) -> tuple[bool, str]:
    token = os.getenv("TELEGRAM_BOT_TOKEN")
    chat_id = os.getenv("TELEGRAM_CHAT_ID")

    if not token or not chat_id:
        return False, "Telegram not configured (missing TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID)"

    try:
        if image_abs_path and Path(image_abs_path).exists():
            url = f"https://api.telegram.org/bot{token}/sendPhoto"
            with open(image_abs_path, "rb") as f:
                r = requests.post(
                    url,
                    data={"chat_id": chat_id, "caption": text, "parse_mode": "Markdown"},
                    files={"photo": f},
                    timeout=20,
                )
        else:
            url = f"https://api.telegram.org/bot{token}/sendMessage"
            r = requests.post(
                url,
                json={"chat_id": chat_id, "text": text, "parse_mode": "Markdown"},
                timeout=20,
            )

        if r.ok:
            return True, "sent"
        return False, f"{r.status_code} {r.text}"

    except Exception as e:
        return False, f"exception: {e}"