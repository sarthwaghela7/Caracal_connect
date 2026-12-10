"""File storage: Supabase Storage when configured, otherwise ./uploads on local disk (dev only).

Render's filesystem is wiped on every deploy, so production must use Supabase Storage.
Set SUPABASE_URL and SUPABASE_SERVICE_KEY (server-side secret; never ship it to the browser).
"""
import os
from typing import Optional

import httpx

BASE = os.path.dirname(os.path.abspath(__file__))
LOCAL = os.environ.get("CONNECT_UPLOADS", os.path.join(BASE, "uploads"))
URL = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
KEY = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
BUCKET = os.environ.get("SUPABASE_BUCKET", "uploads").strip()
REMOTE = bool(URL and KEY)


def _headers(extra: Optional[dict] = None) -> dict:
    h = {"apikey": KEY, **(extra or {})}
    if KEY.startswith("eyJ"):  # legacy JWT-style service_role key; new sb_secret_ keys go in apikey only
        h["Authorization"] = f"Bearer {KEY}"
    return h


def init() -> None:
    if not REMOTE:
        os.makedirs(LOCAL, exist_ok=True)
        return
    # Create a private bucket if it doesn't exist yet (409/400 = already there).
    httpx.post(f"{URL}/storage/v1/bucket", headers=_headers(), timeout=20,
               json={"id": BUCKET, "name": BUCKET, "public": False})


def put(file_id: str, data: bytes, mime: str) -> None:
    if not REMOTE:
        with open(os.path.join(LOCAL, file_id), "wb") as fh:
            fh.write(data)
        return
    r = httpx.post(f"{URL}/storage/v1/object/{BUCKET}/{file_id}", content=data, timeout=120,
                   headers=_headers({"Content-Type": mime or "application/octet-stream", "x-upsert": "true"}))
    r.raise_for_status()


def get(file_id: str) -> Optional[bytes]:
    if not REMOTE:
        try:
            with open(os.path.join(LOCAL, file_id), "rb") as fh:
                return fh.read()
        except FileNotFoundError:
            return None
    r = httpx.get(f"{URL}/storage/v1/object/{BUCKET}/{file_id}", headers=_headers(), timeout=120)
    return r.content if r.status_code == 200 else None
