"""File storage on the server's own disk (CONNECT_UPLOADS, default ./data/uploads).

Files are named by a random hex id; the original name and type live in the `files` table.
"""
import os
import re
import tempfile
from typing import Optional

BASE = os.path.dirname(os.path.abspath(__file__))
LOCAL = os.environ.get("CONNECT_UPLOADS", os.path.join(BASE, "data", "uploads"))
_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def init() -> None:
    os.makedirs(LOCAL, exist_ok=True)


def path(file_id: str) -> Optional[str]:
    """Absolute path of a stored file, or None if the id is malformed or the file is missing."""
    if not _SAFE_ID.match(file_id):
        return None
    p = os.path.join(LOCAL, file_id)
    return p if os.path.isfile(p) else None


def put(file_id: str, data: bytes, mime: str = "") -> None:
    if not _SAFE_ID.match(file_id):
        raise ValueError("bad file id")
    # Write to a temp file and rename, so a crash never leaves a half-written upload behind.
    fd, tmp = tempfile.mkstemp(dir=LOCAL, prefix=".tmp-")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.replace(tmp, os.path.join(LOCAL, file_id))
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
