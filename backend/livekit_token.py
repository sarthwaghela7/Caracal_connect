"""LiveKit access tokens (HS256 JWT) minted server-side. The API secret never leaves the backend."""
import base64
import hashlib
import hmac
import json
import os
import time

TOKEN_TTL = 600  # seconds; the client only needs it to connect (LiveKit refreshes it itself afterwards)


class LiveKitNotConfigured(RuntimeError):
    pass


def settings() -> dict:
    """LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET, or a clear error naming what is missing."""
    cfg = {k: os.environ.get(k, "").strip() for k in ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET")}
    missing = [k for k, v in cfg.items() if not v]
    if missing:
        raise LiveKitNotConfigured("Video calls are not configured: set " + ", ".join(missing) + " on the server.")
    return cfg


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def make_token(api_key: str, api_secret: str, room: str, identity: str, name: str,
               ttl: int = TOKEN_TTL, now: float = None) -> str:
    now = int(now if now is not None else time.time())
    claims = {
        "iss": api_key, "sub": identity, "name": name, "nbf": now, "exp": now + ttl,
        "video": {"room": room, "roomJoin": True, "canPublish": True, "canSubscribe": True, "canPublishData": False},
    }
    head = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64(json.dumps(claims, separators=(",", ":")).encode())
    sig = hmac.new(api_secret.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest()
    return f"{head}.{body}.{_b64(sig)}"
