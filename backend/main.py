"""Connect - chat + video meetings backend (FastAPI + SQLite).

- Accounts: one account per email (email + password), bearer tokens.
- Chats: direct + group conversations, text / image / file messages, pins, search, unread counts.
- Realtime: /ws/_user pushes chat events; /ws/{room} is meeting presence/lobby/chat; audio/video go through LiveKit (SFU).
- Files live on local disk (CONNECT_UPLOADS) and are served only to conversation members.
"""
import asyncio
import csv
import io
import json
import hashlib
import hmac
import mimetypes
import os
import re
import secrets
import sqlite3
import string
import time
from contextlib import contextmanager
from urllib.parse import quote
from typing import Any, Dict, List, Optional, Set

from fastapi import BackgroundTasks, Depends, FastAPI, Request, File, Form, Header, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import invites
import livekit_token
import storage

BASE = os.path.dirname(os.path.abspath(__file__))
MAX_UPLOAD = 25 * 1024 * 1024
INLINE_MIMES = {"application/pdf", "text/plain", "text/csv", "text/markdown", "application/json"}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

app = FastAPI(title="Connect")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- database (SQLite, one file on the server's disk) ----------
DB_PATH = os.environ.get("CONNECT_DB", os.path.join(BASE, "data", "connect.db"))
os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)


class Row(dict):
    """Row that supports row["col"], row[0] and dict(row)."""

    def __getitem__(self, k):
        return list(self.values())[k] if isinstance(k, int) else super().__getitem__(k)


def _row_factory(cursor, values):
    return Row(zip([d[0] for d in cursor.description], values))


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=15, isolation_level=None, check_same_thread=False)
    conn.row_factory = _row_factory
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=15000")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


@contextmanager
def db():
    """Transaction: commits on success, rolls back on error. A fresh connection each time is cheap in SQLite
    and keeps nested db() calls (and the threadpool) independent of each other."""
    conn = _connect()
    try:
        conn.execute("BEGIN")
        yield conn
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


SCHEMA = [
    """CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        pw_hash TEXT NOT NULL,
        created_at REAL NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at REAL NOT NULL)""",
    "CREATE INDEX IF NOT EXISTS idx_tokens_user ON tokens(user_id)",
    """CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        host_id TEXT NOT NULL REFERENCES users(id),
        created_at REAL NOT NULL,
        starts_at REAL,
        duration INTEGER NOT NULL DEFAULT 30,
        notes TEXT NOT NULL DEFAULT '')""",
    "CREATE INDEX IF NOT EXISTS idx_rooms_host ON rooms(host_id)",
    """CREATE TABLE IF NOT EXISTS attendance (
        room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined_at REAL NOT NULL,
        PRIMARY KEY (room_code, user_id))""",
    "CREATE INDEX IF NOT EXISTS idx_attendance_user ON attendance(user_id)",
    """CREATE TABLE IF NOT EXISTS room_invites (
        room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
        email TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending',   -- pending | accepted | declined
        invited_at REAL NOT NULL,
        responded_at REAL,
        PRIMARY KEY (room_code, email))""",
    "CREATE INDEX IF NOT EXISTS idx_invites_email ON room_invites(email)",
    """CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'dm',   -- dm | group
        title TEXT,
        created_by TEXT,
        a_id TEXT,                         -- dm only (sorted pair)
        b_id TEXT,
        created_at REAL NOT NULL,
        last_at REAL NOT NULL,
        UNIQUE (a_id, b_id))""",
    """CREATE TABLE IF NOT EXISTS conv_members (
        conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        role TEXT NOT NULL DEFAULT 'member',  -- admin | member
        joined_at REAL NOT NULL,
        PRIMARY KEY (conv_id, user_id))""",
    "CREATE INDEX IF NOT EXISTS idx_members_user ON conv_members(user_id)",
    """CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at REAL NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        sender_id TEXT NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL,            -- text | image | file | voice | system
        text TEXT NOT NULL DEFAULT '',
        file_id TEXT REFERENCES files(id),
        created_at REAL NOT NULL,
        pinned_at REAL,
        pinned_by TEXT,
        reply_to INTEGER,
        edited_at REAL,
        deleted_at REAL)""",
    "CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conv_id, id)",
    """CREATE TABLE IF NOT EXISTS hidden_messages (
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        PRIMARY KEY (message_id, user_id))""",
    """CREATE TABLE IF NOT EXISTS reads (
        conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        last_read INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (conv_id, user_id))""",
    """CREATE TABLE IF NOT EXISTS reactions (
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        emoji TEXT NOT NULL,
        created_at REAL NOT NULL,
        PRIMARY KEY (message_id, user_id, emoji))""",
    """CREATE TABLE IF NOT EXISTS stars (
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        created_at REAL NOT NULL,
        PRIMARY KEY (message_id, user_id))""",
]
SCHEMA += [
    """CREATE TABLE IF NOT EXISTS trackers (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        owner_id TEXT NOT NULL REFERENCES users(id),
        columns TEXT NOT NULL DEFAULT '[]',   -- JSON list of column definitions
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS tracker_members (
        tracker_id TEXT NOT NULL REFERENCES trackers(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        role TEXT NOT NULL,                   -- owner | edit | view
        added_at REAL NOT NULL,
        PRIMARY KEY (tracker_id, user_id))""",
    "CREATE INDEX IF NOT EXISTS idx_tmembers_user ON tracker_members(user_id)",
    """CREATE TABLE IF NOT EXISTS tracker_rows (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tracker_id TEXT NOT NULL REFERENCES trackers(id) ON DELETE CASCADE,
        pos REAL NOT NULL,
        cells TEXT NOT NULL DEFAULT '{}',     -- JSON object: column id -> value
        updated_at REAL NOT NULL,
        updated_by TEXT)""",
    "CREATE INDEX IF NOT EXISTS idx_trows ON tracker_rows(tracker_id, pos)",
]
# Columns added after the first release; older database files get them on boot.
MIGRATIONS = {"users": [("contact_email", "TEXT")],  # guests only: the address they typed, unverified
              "messages": [("reply_to", "INTEGER"), ("edited_at", "REAL"), ("deleted_at", "REAL"), ("meta", "TEXT")],
              "reads": [("last_delivered", "INTEGER NOT NULL DEFAULT 0")],
              "tokens": [("kind", "TEXT NOT NULL DEFAULT 'session'")],
              "rooms": [("seq", "INTEGER NOT NULL DEFAULT 0")]}


def init_db() -> None:
    conn = _connect()
    try:
        conn.execute("PRAGMA journal_mode=WAL")  # readers never block the writer; persistent per file
        with db() as c:
            for stmt in SCHEMA:
                c.execute(stmt)
            for table, cols in MIGRATIONS.items():
                have = {r["name"] for r in c.execute(f"PRAGMA table_info({table})")}
                for col, typ in cols:
                    if col not in have:
                        c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {typ}")
    finally:
        conn.close()


init_db()
storage.init()


# ---------- auth helpers ----------
def hash_pw(pw: str, salt: Optional[bytes] = None) -> str:
    salt = salt or os.urandom(16)
    return salt.hex() + "$" + hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 200_000).hex()


def verify_pw(pw: str, stored: str) -> bool:
    salt_hex, _ = stored.split("$", 1)
    return hmac.compare_digest(hash_pw(pw, bytes.fromhex(salt_hex)), stored)


def norm_email(email: str) -> str:
    email = email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(400, "Enter a valid email address")
    return email


def issue_token(uid: str, kind: str = "session") -> str:
    tok = secrets.token_urlsafe(32)
    with db() as c:
        c.execute("INSERT INTO tokens (token, user_id, created_at, kind) VALUES (?,?,?,?)", (tok, uid, time.time(), kind))
    return tok


def user_for_token(token: Optional[str]) -> Optional[dict]:
    if not token:
        return None
    with db() as c:
        row = c.execute(
            "SELECT u.id, u.name, u.email FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.token=?", (token,)
        ).fetchone()
    return dict(row) if row else None


def bearer(authorization: str) -> Optional[str]:
    return authorization[7:] if authorization.lower().startswith("bearer ") else None


def current_user(authorization: str = Header(default="")) -> dict:
    user = user_for_token(bearer(authorization))
    if not user:
        raise HTTPException(401, "Not authenticated")
    return user


def public_user(row) -> dict:
    return {"id": row["id"], "name": row["name"], "email": row["email"]}


# ---------- auth ----------
class RegisterIn(BaseModel):
    name: str
    email: str
    password: str


class LoginIn(BaseModel):
    email: str
    password: str


@app.post("/api/auth/register")
def register(body: RegisterIn):
    email = norm_email(body.email)
    name = body.name.strip()[:60]
    if not name:
        raise HTTPException(400, "Enter your name")
    if len(body.password) < 6:
        raise HTTPException(400, "Password must be at least 6 characters")
    uid = secrets.token_hex(8)
    try:
        with db() as c:
            c.execute("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES (?,?,?,?,?)",
                      (uid, email, name, hash_pw(body.password), time.time()))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "An account with this email already exists. Log in instead.")
    return {"token": issue_token(uid), "user": {"id": uid, "name": name, "email": email}}


class GuestIn(BaseModel):
    name: str
    email: str
    room: str


GUEST_DOMAIN = "@guest.local"


def no_guests(user: dict) -> None:
    if str(user.get("email", "")).endswith(GUEST_DOMAIN):
        raise HTTPException(403, "Guests can only join meetings. Create an account to use this.")


@app.post("/api/auth/guest")
def guest_login(body: GuestIn):
    """Password-less account for someone opening a meeting link: they give an email and a name and can only join meetings.
    The email is unverified, so it is kept apart from users.email and never gives access to anything tied to that address."""
    contact = norm_email(body.email)
    name = body.name.strip()[:60]
    if not name:
        raise HTTPException(400, "Enter your name")
    uid = secrets.token_hex(8)
    with db() as c:
        if not c.execute("SELECT 1 FROM rooms WHERE code=?", (body.room,)).fetchone():
            raise HTTPException(404, "Meeting not found. Check the link.")
        if c.execute("SELECT 1 FROM users WHERE email=?", (contact,)).fetchone():
            raise HTTPException(409, "This email already has an account. Sign in to join.")
        c.execute("INSERT INTO users (id, email, name, pw_hash, created_at, contact_email) VALUES (?,?,?,?,?,?)",
                  (uid, f"guest-{uid}{GUEST_DOMAIN}", name, hash_pw(secrets.token_urlsafe(24)), time.time(), contact))
    return {"token": issue_token(uid), "user": {"id": uid, "name": name, "email": f"guest-{uid}{GUEST_DOMAIN}"}}


@app.post("/api/auth/login")
def login(body: LoginIn):
    email = norm_email(body.email)
    with db() as c:
        row = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if not row or not verify_pw(body.password, row["pw_hash"]):
        raise HTTPException(401, "Incorrect email or password")
    return {"token": issue_token(row["id"]), "user": public_user(row)}


@app.post("/api/auth/logout")
def logout(authorization: str = Header(default=""), user: dict = Depends(current_user)):
    with db() as c:
        c.execute("DELETE FROM tokens WHERE token=?", (bearer(authorization),))
    return {"ok": True}


@app.get("/api/me")
def me(user: dict = Depends(current_user)):
    return user


# ---------- people ----------
@app.get("/api/users/search")
def search_users(q: str = "", user: dict = Depends(current_user)):
    no_guests(user)
    q = q.strip().lower()
    if not q:
        return []
    like = f"%{q}%"
    with db() as c:
        rows = c.execute(
            """SELECT id, name, email FROM users
               WHERE id != ? AND email NOT LIKE '%@guest.local' AND (lower(name) LIKE ? OR email LIKE ?)
               ORDER BY (email = ?) DESC, (lower(name) LIKE ?) DESC, name LIMIT 20""",
            (user["id"], like, like, q, q + "%"),
        ).fetchall()
    return [dict(r) for r in rows]


# ---------- realtime user channel ----------
class UserHub:
    def __init__(self) -> None:
        self.sockets: Dict[str, Set[WebSocket]] = {}

    def online(self, uid: str) -> bool:
        return bool(self.sockets.get(uid))

    async def push(self, uid: str, msg: dict) -> None:
        for ws in list(self.sockets.get(uid, ())):
            try:
                await ws.send_json(msg)
            except Exception:
                pass

    async def push_many(self, uids, msg: dict, exclude: Optional[str] = None) -> None:
        for u in set(uids):
            if u != exclude:
                await self.push(u, msg)


users_hub = UserHub()


def member_ids(conv_id: str) -> List[str]:
    with db() as c:
        return [r[0] for r in c.execute("SELECT user_id FROM conv_members WHERE conv_id=?", (conv_id,))]


def contacts_of(uid: str) -> List[str]:
    with db() as c:
        rows = c.execute(
            """SELECT DISTINCT m2.user_id FROM conv_members m1 JOIN conv_members m2 ON m1.conv_id = m2.conv_id
               WHERE m1.user_id=? AND m2.user_id != ?""", (uid, uid)).fetchall()
    return [r[0] for r in rows]


async def mark_delivered(uid: str, conv_id: Optional[str] = None, upto: Optional[int] = None) -> None:
    """Record that `uid`'s device has received messages (the grey double tick) and tell the senders."""
    changed = []
    with db() as c:
        convs = [conv_id] if conv_id else [r[0] for r in c.execute("SELECT conv_id FROM conv_members WHERE user_id=?", (uid,))]
        for cid in convs:
            top = upto or c.execute("SELECT MAX(id) FROM messages WHERE conv_id=?", (cid,)).fetchone()[0]
            if not top:
                continue
            cur = c.execute("SELECT last_delivered FROM reads WHERE conv_id=? AND user_id=?", (cid, uid)).fetchone()
            if cur and cur["last_delivered"] >= top:
                continue
            c.execute("""INSERT INTO reads (conv_id, user_id, last_read, last_delivered) VALUES (?,?,0,?) ON CONFLICT(conv_id,user_id)
                         DO UPDATE SET last_delivered=MAX(reads.last_delivered, excluded.last_delivered)""", (cid, uid, top))
            changed.append((cid, top))
    for cid, top in changed:
        await users_hub.push_many(member_ids(cid), {"type": "delivered", "conv_id": cid, "id": uid, "message_id": top}, exclude=uid)


@app.websocket("/ws/_user")
async def ws_user(ws: WebSocket, token: str = ""):
    user = user_for_token(token)
    if not user:
        await ws.close(code=4401)
        return
    await ws.accept()
    uid = user["id"]
    first = not users_hub.online(uid)
    users_hub.sockets.setdefault(uid, set()).add(ws)
    if first:
        await users_hub.push_many(contacts_of(uid), {"type": "presence", "id": uid, "online": True})
    try:
        await mark_delivered(uid)
    except Exception:
        pass
    try:
        while True:
            msg = await ws.receive_json()
            if msg.get("type") == "ping":
                await ws.send_json({"type": "pong"})
            elif msg.get("type") == "typing":
                conv = conv_for(msg.get("conv_id", ""), uid)
                if conv:
                    await users_hub.push_many(member_ids(conv["id"]),
                                              {"type": "typing", "conv_id": conv["id"], "id": uid, "name": user["name"]}, exclude=uid)
    except Exception:
        pass
    finally:
        users_hub.sockets.get(uid, set()).discard(ws)
        if not users_hub.online(uid):
            users_hub.sockets.pop(uid, None)
            await users_hub.push_many(contacts_of(uid), {"type": "presence", "id": uid, "online": False})


# ---------- conversations (direct + group) ----------
def conv_for(conv_id: str, uid: str):
    with db() as c:
        return c.execute(
            """SELECT cv.*, m.role FROM conversations cv JOIN conv_members m ON m.conv_id = cv.id
               WHERE cv.id=? AND m.user_id=?""", (conv_id, uid)).fetchone()


def message_out(row) -> dict:
    m = {"id": row["id"], "conv_id": row["conv_id"], "sender_id": row["sender_id"], "kind": row["kind"],
         "text": row["text"], "created_at": row["created_at"], "file": None,
         "pinned_at": row["pinned_at"], "pinned_by": row["pinned_by"],
         "reply_to": row.get("reply_to"), "edited_at": row.get("edited_at"), "deleted": bool(row.get("deleted_at"))}
    if m["deleted"]:
        m["text"] = ""
        return m
    if row["file_id"]:
        m["file"] = {"id": row["file_id"], "name": row["f_name"], "mime": row["f_mime"], "size": row["f_size"]}
    if row.get("meta"):
        try:
            m["meta"] = json.loads(row["meta"])
        except ValueError:
            pass
    return m


MSG_SELECT = """SELECT m.*, f.name AS f_name, f.mime AS f_mime, f.size AS f_size
                FROM messages m LEFT JOIN files f ON f.id = m.file_id"""


def reactions_for(c: sqlite3.Connection, ids: List[int]) -> Dict[int, List[dict]]:
    out: Dict[int, Dict[str, List[str]]] = {}
    if not ids:
        return {}
    ph = ",".join("?" * len(ids))
    for r in c.execute(f"SELECT message_id, emoji, user_id FROM reactions WHERE message_id IN ({ph}) ORDER BY created_at", tuple(ids)).fetchall():
        out.setdefault(r["message_id"], {}).setdefault(r["emoji"], []).append(r["user_id"])
    return {k: [{"emoji": e, "user_ids": u} for e, u in v.items()] for k, v in out.items()}


def reply_previews(c: sqlite3.Connection, msgs: List[dict]) -> None:
    """Attach a small quote of the message each one replies to."""
    ids = list({m["reply_to"] for m in msgs if m.get("reply_to")})
    if not ids:
        return
    ph = ",".join("?" * len(ids))
    rows = c.execute(f"""SELECT m.id, m.sender_id, m.kind, m.text, m.deleted_at, u.name AS sender_name, f.name AS f_name
                         FROM messages m JOIN users u ON u.id = m.sender_id LEFT JOIN files f ON f.id = m.file_id
                         WHERE m.id IN ({ph})""", tuple(ids)).fetchall()
    by_id = {r["id"]: {"id": r["id"], "sender_id": r["sender_id"], "sender_name": r["sender_name"], "kind": r["kind"],
                       "text": "" if r["deleted_at"] else r["text"][:300], "file_name": None if r["deleted_at"] else r["f_name"],
                       "deleted": bool(r["deleted_at"])} for r in rows}
    for m in msgs:
        if m.get("reply_to"):
            m["reply"] = by_id.get(m["reply_to"])


def decorate(c: sqlite3.Connection, msgs: List[dict], uid: Optional[str]) -> List[dict]:
    """Add reactions (shared), reply quotes and the viewer's own starred flag."""
    reply_previews(c, msgs)
    ids = [m["id"] for m in msgs]
    rx = reactions_for(c, ids)
    starred = set()
    if uid and ids:
        ph = ",".join("?" * len(ids))
        starred = {r["message_id"] for r in c.execute(f"SELECT message_id FROM stars WHERE user_id=? AND message_id IN ({ph})", (uid, *ids)).fetchall()}
    for m in msgs:
        m["reactions"] = rx.get(m["id"], [])
        m["starred"] = m["id"] in starred
    return msgs


def members_out(c: sqlite3.Connection, conv_id: str) -> List[dict]:
    rows = c.execute(
        """SELECT u.id, u.name, u.email, m.role FROM conv_members m JOIN users u ON u.id = m.user_id
           WHERE m.conv_id=? ORDER BY (m.role='admin') DESC, m.joined_at""", (conv_id,)).fetchall()
    return [{**dict(r), "online": users_hub.online(r["id"])} for r in rows]


def conv_summary(c: sqlite3.Connection, conv, uid: str) -> dict:
    last = c.execute(MSG_SELECT + " WHERE m.conv_id=? ORDER BY m.id DESC LIMIT 1", (conv["id"],)).fetchone()
    read = c.execute("SELECT last_read FROM reads WHERE conv_id=? AND user_id=?", (conv["id"], uid)).fetchone()
    unread = c.execute(
        "SELECT COUNT(*) FROM messages WHERE conv_id=? AND sender_id!=? AND kind!='system' AND id>?",
        (conv["id"], uid, read["last_read"] if read else 0)).fetchone()[0]
    pinned = c.execute("SELECT COUNT(*) FROM messages WHERE conv_id=? AND pinned_at IS NOT NULL", (conv["id"],)).fetchone()[0]
    out = {"id": conv["id"], "kind": conv["kind"], "last": message_out(last) if last else None,
           "last_at": conv["last_at"], "unread": unread, "pinned": pinned}
    if last:
        sender = c.execute("SELECT name FROM users WHERE id=?", (last["sender_id"],)).fetchone()
        out["last"]["sender_name"] = sender["name"] if sender else ""
        # read ticks in the chat list: has everyone else read my latest message?
        if last["sender_id"] == uid:
            others = c.execute("""SELECT MIN(COALESCE(r.last_read, 0)) AS rd, MIN(MAX(COALESCE(r.last_delivered, 0), COALESCE(r.last_read, 0))) AS dl
                                  FROM conv_members m LEFT JOIN reads r ON r.conv_id = m.conv_id AND r.user_id = m.user_id
                                  WHERE m.conv_id=? AND m.user_id != ?""", (conv["id"], uid)).fetchone()
            out["last"]["seen"] = bool(others["rd"] is not None and others["rd"] >= last["id"])
            out["last"]["delivered"] = bool(others["dl"] is not None and others["dl"] >= last["id"])
    if conv["kind"] == "group":
        out.update(title=conv["title"], created_by=conv["created_by"], members=members_out(c, conv["id"]))
    else:
        oid = conv["b_id"] if conv["a_id"] == uid else conv["a_id"]
        out["other"] = dict(c.execute("SELECT id, name, email FROM users WHERE id=?", (oid,)).fetchone())
        out["online"] = users_hub.online(oid)
    return out


async def push_summaries(conv_id: str, event: str = "conversation", uids: Optional[List[str]] = None) -> None:
    """Send each member their own view of the conversation (unread counts differ per user)."""
    with db() as c:
        conv = c.execute("SELECT * FROM conversations WHERE id=?", (conv_id,)).fetchone()
        targets = uids if uids is not None else member_ids(conv_id)
        payloads = {u: conv_summary(c, conv, u) for u in targets}
    for u, s in payloads.items():
        await users_hub.push(u, {"type": event, "conversation": s})


def add_system(c: sqlite3.Connection, conv_id: str, actor: str, text: str) -> int:
    msg_id = c.execute(
        "INSERT INTO messages (conv_id, sender_id, kind, text, created_at) VALUES (?,?,?,?,?) RETURNING id",
        (conv_id, actor, "system", text, time.time())).fetchone()["id"]
    c.execute("UPDATE conversations SET last_at=? WHERE id=?", (time.time(), conv_id))
    return msg_id


async def broadcast_message(conv_id: str, msg_id: int) -> dict:
    with db() as c:
        out = message_out(c.execute(MSG_SELECT + " WHERE m.id=?", (msg_id,)).fetchone())
        out["sender_name"] = c.execute("SELECT name FROM users WHERE id=?", (out["sender_id"],)).fetchone()["name"]
        reply_previews(c, [out])
        out["reactions"] = reactions_for(c, [msg_id]).get(msg_id, [])
    members = member_ids(conv_id)
    await users_hub.push_many(members, {"type": "message", "message": out})
    for u in members:
        if u != out["sender_id"] and users_hub.online(u):
            await mark_delivered(u, conv_id, msg_id)
    return out


@app.get("/api/conversations")
def list_conversations(user: dict = Depends(current_user)):
    uid = user["id"]
    with db() as c:
        convs = c.execute(
            """SELECT cv.* FROM conversations cv JOIN conv_members m ON m.conv_id = cv.id
               WHERE m.user_id=? ORDER BY cv.last_at DESC""", (uid,)).fetchall()
        return [conv_summary(c, cv, uid) for cv in convs]


class NewConv(BaseModel):
    user_id: str


@app.post("/api/conversations")
async def open_conversation(body: NewConv, user: dict = Depends(current_user)):
    no_guests(user)
    uid = user["id"]
    if body.user_id == uid:
        raise HTTPException(400, "You can't start a chat with yourself")
    a, b = sorted([uid, body.user_id])
    with db() as c:
        if not c.execute("SELECT 1 FROM users WHERE id=?", (body.user_id,)).fetchone():
            raise HTTPException(404, "User not found")
        conv = c.execute("SELECT * FROM conversations WHERE kind='dm' AND a_id=? AND b_id=?", (a, b)).fetchone()
        created = conv is None
        if created:
            now = time.time(); cid = secrets.token_hex(8)
            c.execute("INSERT INTO conversations (id, kind, a_id, b_id, created_at, last_at) VALUES (?,?,?,?,?,?)",
                      (cid, "dm", a, b, now, now))
            c.executemany("INSERT INTO conv_members VALUES (?,?,?,?)", [(cid, a, "member", now), (cid, b, "member", now)])
            conv = c.execute("SELECT * FROM conversations WHERE id=?", (cid,)).fetchone()
        mine = conv_summary(c, conv, uid)
    if created:
        await push_summaries(conv["id"], uids=[body.user_id])
    return mine


# ---------- groups ----------
class GroupIn(BaseModel):
    title: str
    member_ids: List[str] = []


class GroupPatch(BaseModel):
    title: str


class MembersIn(BaseModel):
    user_ids: List[str]


def require_admin(conv, uid: str) -> None:
    if not conv or conv["kind"] != "group":
        raise HTTPException(404, "Group not found")
    if conv["role"] != "admin":
        raise HTTPException(403, "Only group admins can do that")


def names(c: sqlite3.Connection, ids: List[str]) -> List[str]:
    return [c.execute("SELECT name FROM users WHERE id=?", (i,)).fetchone()["name"] for i in ids]


def join_names(n: List[str]) -> str:
    return n[0] if len(n) == 1 else ", ".join(n[:-1]) + " and " + n[-1]


@app.post("/api/groups")
async def create_group(body: GroupIn, user: dict = Depends(current_user)):
    no_guests(user)
    title = body.title.strip()[:80]
    if not title:
        raise HTTPException(400, "Give the group a name")
    uid = user["id"]; now = time.time(); gid = secrets.token_hex(8)
    with db() as c:
        ids = [i for i in dict.fromkeys(body.member_ids) if i != uid
               and c.execute("SELECT 1 FROM users WHERE id=?", (i,)).fetchone()]
        c.execute("INSERT INTO conversations (id, kind, title, created_by, created_at, last_at) VALUES (?,?,?,?,?,?)",
                  (gid, "group", title, uid, now, now))
        c.execute("INSERT INTO conv_members VALUES (?,?,?,?)", (gid, uid, "admin", now))
        c.executemany("INSERT INTO conv_members VALUES (?,?,?,?)", [(gid, i, "member", now) for i in ids])
        add_system(c, gid, uid, f"{user['name']} created the group “{title}”")
        if ids:
            add_system(c, gid, uid, f"{user['name']} added {join_names(names(c, ids))}")
        conv = c.execute("SELECT * FROM conversations WHERE id=?", (gid,)).fetchone()
        mine = conv_summary(c, conv, uid)
    await push_summaries(gid, uids=ids)
    return mine


@app.patch("/api/groups/{gid}")
async def rename_group(gid: str, body: GroupPatch, user: dict = Depends(current_user)):
    conv = conv_for(gid, user["id"])
    require_admin(conv, user["id"])
    title = body.title.strip()[:80]
    if not title:
        raise HTTPException(400, "Give the group a name")
    with db() as c:
        c.execute("UPDATE conversations SET title=? WHERE id=?", (title, gid))
        mid = add_system(c, gid, user["id"], f"{user['name']} renamed the group to “{title}”")
    await broadcast_message(gid, mid)
    await push_summaries(gid, event="conversation_update")
    return {"ok": True}


@app.post("/api/groups/{gid}/members")
async def add_members(gid: str, body: MembersIn, user: dict = Depends(current_user)):
    conv = conv_for(gid, user["id"])
    require_admin(conv, user["id"])
    existing = set(member_ids(gid)); now = time.time()
    with db() as c:
        ids = [i for i in dict.fromkeys(body.user_ids) if i not in existing
               and c.execute("SELECT 1 FROM users WHERE id=?", (i,)).fetchone()]
        if not ids:
            raise HTTPException(400, "Those people are already in the group")
        c.executemany("INSERT INTO conv_members VALUES (?,?,?,?)", [(gid, i, "member", now) for i in ids])
        mid = add_system(c, gid, user["id"], f"{user['name']} added {join_names(names(c, ids))}")
    await push_summaries(gid, uids=ids)
    await broadcast_message(gid, mid)
    await push_summaries(gid, event="conversation_update", uids=list(existing))
    return {"ok": True}


@app.delete("/api/groups/{gid}/members/{member_id}")
async def remove_member(gid: str, member_id: str, user: dict = Depends(current_user)):
    conv = conv_for(gid, user["id"])
    if not conv or conv["kind"] != "group":
        raise HTTPException(404, "Group not found")
    leaving = member_id == user["id"]
    if not leaving:
        require_admin(conv, user["id"])
    with db() as c:
        target = c.execute("SELECT u.name, m.role FROM conv_members m JOIN users u ON u.id=m.user_id WHERE m.conv_id=? AND m.user_id=?",
                           (gid, member_id)).fetchone()
        if not target:
            raise HTTPException(404, "Not a member")
        c.execute("DELETE FROM conv_members WHERE conv_id=? AND user_id=?", (gid, member_id))
        left = [r[0] for r in c.execute("SELECT user_id FROM conv_members WHERE conv_id=? ORDER BY joined_at", (gid,))]
        if not left:
            c.execute("DELETE FROM conversations WHERE id=?", (gid,))
            mid = None
        else:
            # never leave a group without an admin
            if target["role"] == "admin" and not c.execute(
                    "SELECT 1 FROM conv_members WHERE conv_id=? AND role='admin'", (gid,)).fetchone():
                c.execute("UPDATE conv_members SET role='admin' WHERE conv_id=? AND user_id=?", (gid, left[0]))
            text = f"{target['name']} left" if leaving else f"{user['name']} removed {target['name']}"
            mid = add_system(c, gid, user["id"], text)
    await users_hub.push(member_id, {"type": "removed_from", "conv_id": gid, "by_self": leaving})
    if mid:
        await broadcast_message(gid, mid)
        await push_summaries(gid, event="conversation_update")
    return {"ok": True}


# ---------- messages ----------
@app.get("/api/conversations/{conv_id}/messages")
def get_messages(conv_id: str, before: Optional[int] = None, limit: int = 50, user: dict = Depends(current_user)):
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    limit = max(1, min(limit, 100))
    with db() as c:
        rows = c.execute(
            MSG_SELECT + """ WHERE m.conv_id=? AND m.id < ?
              AND NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.message_id = m.id AND h.user_id = ?)
              ORDER BY m.id DESC LIMIT ?""",
            (conv_id, before or 2 ** 62, user["id"], limit)).fetchall()
        name_of = {r["id"]: r["name"] for r in c.execute(
            "SELECT u.id, u.name FROM users u WHERE u.id IN (SELECT DISTINCT sender_id FROM messages WHERE conv_id=?)", (conv_id,))}
    msgs = []
    for r in reversed(rows):
        m = message_out(r); m["sender_name"] = name_of.get(r["sender_id"], "Former member"); msgs.append(m)
    with db() as c:
        decorate(c, msgs, user["id"])
    return {"messages": msgs, "has_more": len(rows) == limit}


@app.post("/api/conversations/{conv_id}/messages")
async def send_message(
    conv_id: str,
    text: str = Form(default=""),
    reply_to: Optional[int] = Form(default=None),
    file: Optional[UploadFile] = File(default=None),
    voice: bool = Form(default=False),
    duration: float = Form(default=0),
    wave: str = Form(default=""),
    user: dict = Depends(current_user),
):
    conv = conv_for(conv_id, user["id"])
    if not conv:
        raise HTTPException(404, "Chat not found")
    if reply_to:
        with db() as c:
            if not c.execute("SELECT 1 FROM messages WHERE id=? AND conv_id=? AND kind!='system'", (reply_to, conv_id)).fetchone():
                reply_to = None
    text = text.strip()[:5000]
    file_id = None
    kind = "text"
    meta = None
    if file is not None and file.filename:
        data = await file.read(MAX_UPLOAD + 1)
        if len(data) > MAX_UPLOAD:
            raise HTTPException(413, "Files can be up to 25 MB")
        mime = file.content_type or mimetypes.guess_type(file.filename)[0] or "application/octet-stream"
        file_id = secrets.token_hex(12)
        await asyncio.to_thread(storage.put, file_id, data, mime)
        mime = mime.split(";")[0].strip()
        kind = "image" if mime.startswith("image/") and mime != "image/svg+xml" else "file"
        if voice and (mime.startswith("audio/") or mime.startswith("video/webm")):
            kind = "voice"
            mime = "audio/" + mime.split("/", 1)[1]
            meta = json.dumps({"duration": round(max(0.0, min(float(duration or 0), 3600.0)), 2),
                               "wave": "".join(ch for ch in wave if ch in "0123456789abcdefghijklmnopqrstuvwxyz")[:64]})
        with db() as c:
            c.execute("INSERT INTO files VALUES (?,?,?,?,?,?)",
                      (file_id, user["id"], os.path.basename(file.filename)[:200], mime, len(data), time.time()))
    elif not text:
        raise HTTPException(400, "Message is empty")
    now = time.time()
    with db() as c:
        msg_id = c.execute(
            "INSERT INTO messages (conv_id, sender_id, kind, text, file_id, created_at, reply_to, meta) VALUES (?,?,?,?,?,?,?,?) RETURNING id",
            (conv_id, user["id"], kind, text, file_id, now, reply_to, meta)).fetchone()["id"]
        c.execute("UPDATE conversations SET last_at=? WHERE id=?", (now, conv_id))
        c.execute("""INSERT INTO reads (conv_id, user_id, last_read) VALUES (?,?,?) ON CONFLICT(conv_id,user_id)
                     DO UPDATE SET last_read=excluded.last_read""", (conv_id, user["id"], msg_id))
    return await broadcast_message(conv_id, msg_id)


EDIT_WINDOW = 15 * 60  # seconds after sending that a message can still be edited


class EditIn(BaseModel):
    text: str


async def push_update(conv_id: str, msg_id: int) -> dict:
    """Send the current state of an edited or deleted message to every member."""
    with db() as c:
        out = message_out(c.execute(MSG_SELECT + " WHERE m.id=?", (msg_id,)).fetchone())
        out["sender_name"] = c.execute("SELECT name FROM users WHERE id=?", (out["sender_id"],)).fetchone()["name"]
        reply_previews(c, [out])
        out["reactions"] = reactions_for(c, [msg_id]).get(msg_id, [])
    await users_hub.push_many(member_ids(conv_id), {"type": "message_update", "message": out})
    await push_summaries(conv_id, event="conversation_update")
    return out


@app.patch("/api/conversations/{conv_id}/messages/{msg_id}")
async def edit_message(conv_id: str, msg_id: int, body: EditIn, user: dict = Depends(current_user)):
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    text = body.text.strip()[:5000]
    if not text:
        raise HTTPException(400, "Message is empty")
    with db() as c:
        row = c.execute("SELECT sender_id, kind, created_at, deleted_at FROM messages WHERE id=? AND conv_id=?", (msg_id, conv_id)).fetchone()
        if not row or row["kind"] != "text" or row["deleted_at"]:
            raise HTTPException(404, "Message not found")
        if row["sender_id"] != user["id"]:
            raise HTTPException(403, "You can only edit your own messages")
        if time.time() - row["created_at"] > EDIT_WINDOW:
            raise HTTPException(400, "Messages can only be edited for 15 minutes after sending")
        c.execute("UPDATE messages SET text=?, edited_at=? WHERE id=?", (text, time.time(), msg_id))
    return await push_update(conv_id, msg_id)


@app.delete("/api/conversations/{conv_id}/messages/{msg_id}")
async def delete_message(conv_id: str, msg_id: int, scope: str = "me", user: dict = Depends(current_user)):
    """scope=me hides the message for the caller; scope=everyone (sender only) deletes it for all."""
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        row = c.execute("SELECT sender_id, kind FROM messages WHERE id=? AND conv_id=?", (msg_id, conv_id)).fetchone()
        if not row or row["kind"] == "system":
            raise HTTPException(404, "Message not found")
        if scope != "everyone":
            c.execute("INSERT INTO hidden_messages VALUES (?,?) ON CONFLICT DO NOTHING", (msg_id, user["id"]))
            return {"ok": True, "hidden": msg_id}
        if row["sender_id"] != user["id"]:
            raise HTTPException(403, "You can only delete your own messages for everyone")
        c.execute("UPDATE messages SET deleted_at=?, text='', pinned_at=NULL, pinned_by=NULL WHERE id=?", (time.time(), msg_id))
        c.execute("DELETE FROM reactions WHERE message_id=?", (msg_id,))
        c.execute("DELETE FROM stars WHERE message_id=?", (msg_id,))
    return await push_update(conv_id, msg_id)


class PinIn(BaseModel):
    pinned: bool


@app.post("/api/conversations/{conv_id}/messages/{msg_id}/pin")
async def pin_message(conv_id: str, msg_id: int, body: PinIn, user: dict = Depends(current_user)):
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        row = c.execute("SELECT kind FROM messages WHERE id=? AND conv_id=?", (msg_id, conv_id)).fetchone()
        if not row or row["kind"] == "system":
            raise HTTPException(404, "Message not found")
        if body.pinned:
            c.execute("UPDATE messages SET pinned_at=?, pinned_by=? WHERE id=?", (time.time(), user["id"], msg_id))
        else:
            c.execute("UPDATE messages SET pinned_at=NULL, pinned_by=NULL WHERE id=?", (msg_id,))
        out = message_out(c.execute(MSG_SELECT + " WHERE m.id=?", (msg_id,)).fetchone())
        out["sender_name"] = c.execute("SELECT name FROM users WHERE id=?", (out["sender_id"],)).fetchone()["name"]
        count = c.execute("SELECT COUNT(*) FROM messages WHERE conv_id=? AND pinned_at IS NOT NULL", (conv_id,)).fetchone()[0]
    await users_hub.push_many(member_ids(conv_id), {"type": "pin", "message": out, "by": user["name"], "count": count})
    return out


@app.get("/api/conversations/{conv_id}/pins")
def list_pins(conv_id: str, user: dict = Depends(current_user)):
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        rows = c.execute(MSG_SELECT + " WHERE m.conv_id=? AND m.pinned_at IS NOT NULL ORDER BY m.pinned_at DESC", (conv_id,)).fetchall()
        out = []
        for r in rows:
            m = message_out(r)
            m["sender_name"] = c.execute("SELECT name FROM users WHERE id=?", (r["sender_id"],)).fetchone()["name"]
            out.append(m)
    return out


ALLOWED_EMOJI = {"👍", "❤️", "😂", "😮", "😢", "🙏", "🎉", "👀"}


class ReactIn(BaseModel):
    emoji: str


@app.post("/api/conversations/{conv_id}/messages/{msg_id}/react")
async def react_message(conv_id: str, msg_id: int, body: ReactIn, user: dict = Depends(current_user)):
    """Toggle the caller's reaction; pushes the message's full reaction list to every member."""
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    if body.emoji not in ALLOWED_EMOJI:
        raise HTTPException(400, "Unsupported reaction")
    with db() as c:
        row = c.execute("SELECT kind FROM messages WHERE id=? AND conv_id=?", (msg_id, conv_id)).fetchone()
        if not row or row["kind"] == "system":
            raise HTTPException(404, "Message not found")
        had = c.execute("SELECT 1 FROM reactions WHERE message_id=? AND user_id=? AND emoji=?", (msg_id, user["id"], body.emoji)).fetchone()
        if had:
            c.execute("DELETE FROM reactions WHERE message_id=? AND user_id=? AND emoji=?", (msg_id, user["id"], body.emoji))
        else:
            c.execute("INSERT INTO reactions VALUES (?,?,?,?)", (msg_id, user["id"], body.emoji, time.time()))
        rx = reactions_for(c, [msg_id]).get(msg_id, [])
    await users_hub.push_many(member_ids(conv_id), {"type": "reaction", "conv_id": conv_id, "message_id": msg_id, "reactions": rx})
    return {"reactions": rx}


class StarIn(BaseModel):
    starred: bool


@app.post("/api/conversations/{conv_id}/messages/{msg_id}/star")
def star_message(conv_id: str, msg_id: int, body: StarIn, user: dict = Depends(current_user)):
    """Stars are private to the person who set them."""
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        row = c.execute("SELECT kind FROM messages WHERE id=? AND conv_id=?", (msg_id, conv_id)).fetchone()
        if not row or row["kind"] == "system":
            raise HTTPException(404, "Message not found")
        if body.starred:
            c.execute("INSERT INTO stars VALUES (?,?,?) ON CONFLICT DO NOTHING", (msg_id, user["id"], time.time()))
        else:
            c.execute("DELETE FROM stars WHERE message_id=? AND user_id=?", (msg_id, user["id"]))
    return {"starred": body.starred}


@app.get("/api/conversations/{conv_id}/starred")
def list_starred(conv_id: str, user: dict = Depends(current_user)):
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        rows = c.execute(MSG_SELECT + " JOIN stars s ON s.message_id = m.id WHERE m.conv_id=? AND s.user_id=? ORDER BY s.created_at DESC",
                         (conv_id, user["id"])).fetchall()
        out = []
        for r in rows:
            m = message_out(r)
            m["sender_name"] = c.execute("SELECT name FROM users WHERE id=?", (r["sender_id"],)).fetchone()["name"]
            out.append(m)
        return decorate(c, out, user["id"])


@app.get("/api/conversations/{conv_id}/media")
def list_media(conv_id: str, user: dict = Depends(current_user)):
    """Every attachment in the chat, newest first."""
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        rows = c.execute(MSG_SELECT + " WHERE m.conv_id=? AND m.file_id IS NOT NULL AND m.deleted_at IS NULL ORDER BY m.id DESC LIMIT 500", (conv_id,)).fetchall()
        out = []
        for r in rows:
            m = message_out(r)
            m["sender_name"] = c.execute("SELECT name FROM users WHERE id=?", (r["sender_id"],)).fetchone()["name"]
            out.append(m)
    return out


class ReadIn(BaseModel):
    message_id: int


@app.post("/api/conversations/{conv_id}/read")
async def mark_read(conv_id: str, body: ReadIn, user: dict = Depends(current_user)):
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        c.execute("""INSERT INTO reads (conv_id, user_id, last_read) VALUES (?,?,?) ON CONFLICT(conv_id,user_id)
                     DO UPDATE SET last_read=MAX(reads.last_read, excluded.last_read)""", (conv_id, user["id"], body.message_id))
    await users_hub.push_many(member_ids(conv_id),
                              {"type": "read", "conv_id": conv_id, "id": user["id"], "message_id": body.message_id}, exclude=user["id"])
    return {"ok": True}


@app.get("/api/conversations/{conv_id}/read-state")
def read_state(conv_id: str, user: dict = Depends(current_user)):
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        rows = c.execute(
            """SELECT m.user_id, COALESCE(r.last_read, 0) AS last_read, COALESCE(r.last_delivered, 0) AS last_delivered FROM conv_members m
               LEFT JOIN reads r ON r.conv_id = m.conv_id AND r.user_id = m.user_id
               WHERE m.conv_id=? AND m.user_id != ?""", (conv_id, user["id"])).fetchall()
    return {"reads": {r["user_id"]: r["last_read"] for r in rows},
            "delivered": {r["user_id"]: max(r["last_read"], r["last_delivered"]) for r in rows}}


@app.get("/api/messages/search")
def search_messages(q: str = "", conv_id: Optional[str] = None, user: dict = Depends(current_user)):
    q = q.strip()
    if len(q) < 2:
        return []
    like = f"%{q}%"
    sql = MSG_SELECT + """ JOIN conv_members cm ON cm.conv_id = m.conv_id AND cm.user_id = ?
          WHERE m.kind != 'system' AND m.deleted_at IS NULL AND (m.text LIKE ? OR f.name LIKE ?)"""
    args: list = [user["id"], like, like]
    if conv_id:
        sql += " AND m.conv_id=?"
        args.append(conv_id)
    sql += " ORDER BY m.id DESC LIMIT 50"
    with db() as c:
        rows = c.execute(sql, args).fetchall()
        out = []
        for r in rows:
            m = message_out(r)
            m["sender_name"] = c.execute("SELECT name FROM users WHERE id=?", (r["sender_id"],)).fetchone()["name"]
            out.append(m)
    return out


@app.get("/api/files/{file_id}")
def get_file(file_id: str, token: str = Query(default=""), download: int = 0):
    user = user_for_token(token)
    if not user:
        raise HTTPException(401, "Not authenticated")
    with db() as c:
        row = c.execute(
            """SELECT f.* FROM files f JOIN messages m ON m.file_id=f.id
               JOIN conv_members cm ON cm.conv_id=m.conv_id AND cm.user_id=?
               WHERE f.id=? LIMIT 1""", (user["id"], file_id)).fetchone()
    if not row:
        raise HTTPException(404, "File not found")
    fpath = storage.path(row["id"])
    if fpath is None:
        raise HTTPException(404, "File not found")
    # Only types that can't run script are shown inline; everything else (html, svg, ...) is forced to download.
    safe = row["mime"].split(";")[0].strip().lower() in INLINE_MIMES or row["mime"].startswith(("image/", "video/", "audio/")) and row["mime"] != "image/svg+xml"
    disp = "inline" if safe and not download else "attachment"
    return FileResponse(fpath, media_type=row["mime"],
                        headers={"Content-Disposition": f"{disp}; filename*=UTF-8''{quote(row['name'])}",
                             "X-Content-Type-Options": "nosniff"})


# ---------- rooms ----------
class RoomIn(BaseModel):
    title: str = ""
    starts_at: Optional[float] = None
    duration: int = 30
    notes: str = ""
    invitees: List[str] = []
    tz: str = ""


class RoomPatch(BaseModel):
    title: Optional[str] = None
    starts_at: Optional[float] = None
    duration: Optional[int] = None
    notes: Optional[str] = None
    invitees: Optional[List[str]] = None
    tz: str = ""

ROOM_COLS = "code, title, host_id, created_at, starts_at, duration, notes"


def room_out(r) -> dict:
    st = hub.rooms.get(r["code"])
    return {**dict(r), "participants": len(st.peers) if st else 0}


def new_code() -> str:
    a = string.ascii_lowercase
    return "-".join("".join(secrets.choice(a) for _ in range(n)) for n in (3, 4, 3))


def app_url(request: Request) -> str:
    """Public base URL for links in emails: APP_URL if set, else what the browser used (Caddy forwards Host)."""
    env = os.environ.get("APP_URL", "").rstrip("/")
    if env:
        return env
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    return f"{proto}://{request.headers.get('host') or request.url.netloc}"


def clean_invitees(emails: List[str], host_email: str) -> List[str]:
    out = []
    for e in emails[:100]:
        e = norm_email(e)
        if e != host_email and e not in out:
            out.append(e)
    return out


def room_invitees(c, code: str) -> List[dict]:
    return [dict(r) for r in c.execute(
        "SELECT email, status, token FROM room_invites WHERE room_code=? ORDER BY invited_at", (code,))]


def sync_invites(c, room: dict, wanted: List[str], host: dict, base: str, bg: BackgroundTasks, changed: bool) -> None:
    """Make the invite list match `wanted`: new people get an invite, removed people a cancellation,
    and everyone already invited gets an update when the time or details changed."""
    have = {r["email"]: r for r in room_invitees(c, room["code"])}
    jobs = []
    for e in wanted:
        if e in have:
            if changed:
                jobs.append(("REQUEST", have[e]))
        else:
            inv = {"email": e, "token": secrets.token_urlsafe(18), "status": "pending"}
            c.execute("INSERT INTO room_invites (room_code, email, token, status, invited_at) VALUES (?,?,?,?,?)",
                      (room["code"], e, inv["token"], "pending", time.time()))
            jobs.append(("REQUEST", inv))
    for e, inv in have.items():
        if e not in wanted:
            c.execute("DELETE FROM room_invites WHERE room_code=? AND email=?", (room["code"], e))
            jobs.append(("CANCEL", inv))
    if room.get("starts_at"):
        for method, inv in jobs:
            bg.add_task(invites.send_invite, dict(room), host, inv, base, method)


@app.post("/api/rooms")
def create_room(body: RoomIn, request: Request, bg: BackgroundTasks, user: dict = Depends(current_user)):
    no_guests(user)
    code = new_code()
    title = body.title.strip()[:100] or f"{user['name']}'s meeting"
    wanted = clean_invitees(body.invitees, user["email"])
    with db() as c:
        c.execute("INSERT INTO rooms (code, title, host_id, created_at, starts_at, duration, notes) VALUES (?,?,?,?,?,?,?)",
                  (code, title, user["id"], time.time(), body.starts_at, max(5, min(body.duration, 600)), body.notes[:2000]))
        row = c.execute(f"SELECT {ROOM_COLS}, seq FROM rooms WHERE code=?", (code,)).fetchone()
        sync_invites(c, {**row, "tz": body.tz}, wanted, user, app_url(request), bg, False)
        out = room_out(row)
        out["invitees"] = room_invitees(c, code)
    out["emailed"] = invites.enabled()
    return out


@app.patch("/api/rooms/{code}")
def update_room(code: str, body: RoomPatch, request: Request, bg: BackgroundTasks, user: dict = Depends(current_user)):
    fields = {k: v for k, v in body.dict().items() if v is not None and k not in ("invitees", "tz")}
    if "title" in fields:
        fields["title"] = fields["title"].strip()[:100] or "Meeting"
    if "duration" in fields:
        fields["duration"] = max(5, min(fields["duration"], 600))
    with db() as c:
        before = c.execute(f"SELECT {ROOM_COLS} FROM rooms WHERE code=? AND host_id=?", (code, user["id"])).fetchone()
        if not before:
            raise HTTPException(404, "Meeting not found")
        changed = any(before[k] != v for k, v in fields.items())
        if changed:
            fields["seq"] = None
            sets = ", ".join("seq=seq+1" if k == "seq" else f"{k}=?" for k in fields)
            c.execute(f"UPDATE rooms SET {sets} WHERE code=? AND host_id=?",
                      (*[v for k, v in fields.items() if k != "seq"], code, user["id"]))
        row = c.execute(f"SELECT {ROOM_COLS}, seq FROM rooms WHERE code=?", (code,)).fetchone()
        wanted = clean_invitees(body.invitees, user["email"]) if body.invitees is not None \
            else [r["email"] for r in room_invitees(c, code)]
        sync_invites(c, {**row, "tz": body.tz}, wanted, user, app_url(request), bg, changed)
        out = room_out(row)
        out["invitees"] = room_invitees(c, code)
    out["emailed"] = invites.enabled()
    return out


@app.get("/api/rooms/{code}")
def get_room(code: str, user: dict = Depends(current_user)):
    with db() as c:
        row = c.execute("SELECT code, title, host_id FROM rooms WHERE code=?", (code,)).fetchone()
    if not row:
        raise HTTPException(404, "Meeting not found")
    data = dict(row)
    st = hub.rooms.get(code)
    data["participants"] = len(st.peers) if st else 0
    data["recording"] = any(p["recording"] for p in st.peers.values()) if st else False  # shown before joining
    return data


@app.delete("/api/rooms/{code}")
def delete_room(code: str, request: Request, bg: BackgroundTasks, tz: str = "", user: dict = Depends(current_user)):
    with db() as c:
        row = c.execute(f"SELECT {ROOM_COLS}, seq FROM rooms WHERE code=? AND host_id=?", (code, user["id"])).fetchone()
        if not row:
            raise HTTPException(404, "Meeting not found")
        invs = room_invitees(c, code) if row["starts_at"] and row["starts_at"] + row["duration"] * 60 > time.time() else []
        c.execute("DELETE FROM rooms WHERE code=?", (code,))
    for inv in invs:  # tell invitees' calendars to drop it
        if inv["status"] != "declined":
            bg.add_task(invites.send_invite, {**row, "tz": tz}, user, inv, app_url(request), "CANCEL")
    return {"ok": True}


@app.get("/api/rooms")
def my_rooms(user: dict = Depends(current_user)):
    with db() as c:
        rows = c.execute(
            f"SELECT {ROOM_COLS} FROM rooms WHERE host_id=? ORDER BY COALESCE(starts_at, created_at) DESC LIMIT 500",
            (user["id"],),
        ).fetchall()
        out = [room_out(r) for r in rows]
        codes = [r["code"] for r in out]
        if codes:
            by = {}
            for i in c.execute(f"SELECT room_code, email, status, token FROM room_invites WHERE room_code IN ({','.join('?' * len(codes))}) "
                               "ORDER BY invited_at", codes):
                by.setdefault(i["room_code"], []).append({"email": i["email"], "status": i["status"], "token": i["token"]})
            for r in out:
                r["invitees"] = by.get(r["code"], [])
        invited = c.execute(
            "SELECT r.code, r.title, r.host_id, r.created_at, r.starts_at, r.duration, r.notes, i.status AS invite_status, "
            "i.token AS invite_token, u.name AS host_name FROM room_invites i JOIN rooms r ON r.code=i.room_code "
            "JOIN users u ON u.id=r.host_id WHERE i.email=? AND i.status!='declined' AND r.host_id!=?",
            (user["email"], user["id"]),
        ).fetchall()
        inv_codes = {r["code"] for r in invited}
        # meetings I attended as a guest (live or already ended), most recent first
        att = c.execute(
            "SELECT r.code, r.title, r.host_id, r.created_at, r.starts_at, r.duration, r.notes, a.joined_at "
            "FROM attendance a JOIN rooms r ON r.code=a.room_code "
            "WHERE a.user_id=? AND r.host_id!=? ORDER BY a.joined_at DESC LIMIT 200",
            (user["id"], user["id"]),
        ).fetchall()
        guest = []
        for r in att:
            d = room_out(r)
            joined = d.pop("joined_at", None)
            if d["code"] not in inv_codes:
                guest.append({**d, "guest": True, "created_at": joined or d["created_at"]})
        out = guest + [{**room_out(r), "invited": True} for r in invited] + out
    return out


# ---------- meeting invites (public, by token: the invitee may not have an account) ----------
def _invite(c, token: str):
    row = c.execute(
        "SELECT i.email, i.status, i.token, r.code, r.title, r.starts_at, r.duration, r.notes, r.seq, r.created_at, "
        "u.name AS host_name, u.email AS host_email FROM room_invites i JOIN rooms r ON r.code=i.room_code "
        "JOIN users u ON u.id=r.host_id WHERE i.token=?", (token,)).fetchone()
    if not row:
        raise HTTPException(404, "This invite was cancelled or doesn't exist")
    return row


@app.get("/api/invites/{token}")
def get_invite(token: str, request: Request):
    with db() as c:
        r = _invite(c, token)
    return {**dict(r), "link": f"{app_url(request)}/room/{r['code']}"}


class InviteReply(BaseModel):
    status: str


@app.post("/api/invites/{token}")
def reply_invite(token: str, body: InviteReply, request: Request, bg: BackgroundTasks):
    if body.status not in ("accepted", "declined"):
        raise HTTPException(400, "Status must be accepted or declined")
    with db() as c:
        r = _invite(c, token)
        c.execute("UPDATE room_invites SET status=?, responded_at=? WHERE token=?", (body.status, time.time(), token))
    if r["status"] != body.status:
        bg.add_task(invites.notify_host, dict(r), body.status, app_url(request))
    return {**dict(r), "status": body.status, "link": f"{app_url(request)}/room/{r['code']}"}


@app.get("/api/invites/{token}/ics")
def invite_ics(token: str, request: Request):
    with db() as c:
        r = _invite(c, token)
    host = {"name": r["host_name"], "email": r["host_email"]}
    body = invites.build_ics(dict(r), host, dict(r), app_url(request), "PUBLISH")
    return Response(body, media_type="text/calendar; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{r["code"]}.ics"'})


# ---------- trackers (shared tables) ----------
COL_TYPES = {"text", "number", "date", "dropdown", "checkbox", "link"}
OPTION_COLORS = ["grey", "yellow", "orange", "red", "pink", "purple", "blue", "teal", "green"]
ID_RE = re.compile(r"^[a-z0-9]{1,16}$")
MAX_COLUMNS, MAX_ROWS, MAX_CELL = 100, 5000, 5000
ROLE_RANK = {"view": 0, "edit": 1, "owner": 2}


def short_id() -> str:
    return secrets.token_hex(4)


def clean_columns(cols: Any) -> List[dict]:
    """Validate a column list from the client; ids are kept so cell values stay attached."""
    if not isinstance(cols, list) or not cols:
        raise HTTPException(400, "A tracker needs at least one column")
    if len(cols) > MAX_COLUMNS:
        raise HTTPException(400, f"At most {MAX_COLUMNS} columns")
    out, seen = [], set()
    for c in cols:
        if not isinstance(c, dict):
            raise HTTPException(400, "Bad column")
        cid = str(c.get("id") or short_id())
        if not ID_RE.match(cid) or cid in seen:
            cid = short_id()
        seen.add(cid)
        typ = c.get("type") if c.get("type") in COL_TYPES else "text"
        col = {"id": cid, "name": (str(c.get("name") or "").strip() or "Untitled")[:80], "type": typ,
               "width": max(70, min(800, int(c.get("width") or 180)))}
        if typ == "dropdown":
            opts, oseen = [], set()
            for o in (c.get("options") or [])[:60]:
                if not isinstance(o, dict) or not str(o.get("label") or "").strip():
                    continue
                oid = str(o.get("id") or short_id())
                if not ID_RE.match(oid) or oid in oseen:
                    oid = short_id()
                oseen.add(oid)
                opts.append({"id": oid, "label": str(o["label"]).strip()[:60],
                             "color": o.get("color") if o.get("color") in OPTION_COLORS else "grey"})
            col["options"] = opts
        out.append(col)
    return out


def clean_value(v: Any) -> Any:
    if v is None or isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return v if v == v and abs(v) < 1e15 else None  # no NaN / huge numbers
    return str(v)[:MAX_CELL]


def default_columns() -> List[dict]:
    return clean_columns([
        {"name": "Task", "type": "text", "width": 260},
        {"name": "Status", "type": "dropdown", "width": 160, "options": [
            {"label": "Not started", "color": "grey"}, {"label": "In progress", "color": "blue"},
            {"label": "Blocked", "color": "red"}, {"label": "Done", "color": "green"}]},
        {"name": "Owner", "type": "text", "width": 180},
        {"name": "Due date", "type": "date", "width": 150},
        {"name": "Done", "type": "checkbox", "width": 100},
        {"name": "Notes", "type": "text", "width": 280},
    ])


def row_out(r) -> dict:
    return {"id": r["id"], "pos": r["pos"], "cells": json.loads(r["cells"] or "{}"),
            "updated_at": r["updated_at"], "updated_by": r["updated_by"]}


def tracker_access(tid: str, user: dict, need: str = "view"):
    """The tracker row plus the caller's role; 404 for non-members, 403 if the role is too low."""
    no_guests(user)
    with db() as c:
        t = c.execute("""SELECT t.*, m.role FROM trackers t JOIN tracker_members m ON m.tracker_id=t.id
                         WHERE t.id=? AND m.user_id=?""", (tid, user["id"])).fetchone()
    if not t:
        raise HTTPException(404, "Tracker not found")
    if ROLE_RANK[t["role"]] < ROLE_RANK[need]:
        raise HTTPException(403, "Only the owner can do that" if need == "owner" else "You have view-only access")
    return t


def tracker_member_ids(tid: str) -> List[str]:
    with db() as c:
        return [r[0] for r in c.execute("SELECT user_id FROM tracker_members WHERE tracker_id=?", (tid,))]


def tracker_members(c, tid: str) -> List[dict]:
    rows = c.execute("""SELECT u.id, u.name, u.email, m.role FROM tracker_members m JOIN users u ON u.id=m.user_id
                        WHERE m.tracker_id=? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'edit' THEN 1 ELSE 2 END, u.name""",
                     (tid,)).fetchall()
    return [dict(r) for r in rows]


def touch(c, tid: str) -> float:
    now = time.time()
    c.execute("UPDATE trackers SET updated_at=? WHERE id=?", (now, tid))
    return now


async def tracker_push(tid: str, msg: dict, uids: Optional[List[str]] = None) -> None:
    await users_hub.push_many(uids if uids is not None else tracker_member_ids(tid), {**msg, "tracker_id": tid})


def create_tracker_rows(c, tid: str, uid: str, title: str, columns: List[dict], rows: List[dict]) -> None:
    now = time.time()
    c.execute("INSERT INTO trackers VALUES (?,?,?,?,?,?)", (tid, title, uid, json.dumps(columns), now, now))
    c.execute("INSERT INTO tracker_members VALUES (?,?,?,?)", (tid, uid, "owner", now))
    c.executemany("INSERT INTO tracker_rows (tracker_id, pos, cells, updated_at, updated_by) VALUES (?,?,?,?,?)",
                  [(tid, float(i + 1), json.dumps(cells), now, uid) for i, cells in enumerate(rows)])


class TrackerIn(BaseModel):
    title: str = ""


@app.get("/api/trackers")
def list_trackers(user: dict = Depends(current_user)):
    no_guests(user)
    with db() as c:
        rows = c.execute(
            """SELECT t.id, t.title, t.owner_id, t.created_at, t.updated_at, m.role, u.name AS owner_name,
                      (SELECT COUNT(*) FROM tracker_rows r WHERE r.tracker_id=t.id) AS row_count,
                      (SELECT COUNT(*) FROM tracker_members x WHERE x.tracker_id=t.id) AS member_count
               FROM tracker_members m JOIN trackers t ON t.id=m.tracker_id JOIN users u ON u.id=t.owner_id
               WHERE m.user_id=? ORDER BY t.updated_at DESC""", (user["id"],)).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/trackers")
async def create_tracker(body: TrackerIn, user: dict = Depends(current_user)):
    no_guests(user)
    tid = secrets.token_hex(8)
    with db() as c:
        create_tracker_rows(c, tid, user["id"], body.title.strip()[:120] or "Untitled tracker", default_columns(), [{} for _ in range(5)])
    return {"id": tid}


# --- import ---
PALETTE_RGB = {"yellow": (253, 214, 99), "orange": (252, 173, 112), "red": (242, 139, 130), "pink": (255, 139, 203),
               "purple": (197, 138, 249), "blue": (138, 180, 248), "teal": (120, 217, 236), "green": (129, 201, 149)}


def nearest_color(hexrgb: str) -> str:
    """Map an Excel fill colour (AARRGGBB / RRGGBB) to the closest tracker option colour by hue."""
    import colorsys
    try:
        h = hexrgb[-6:]
        r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    except (TypeError, ValueError):
        return "grey"
    hue, light, sat = colorsys.rgb_to_hls(r, g, b)
    if sat < .2 or (max(r, g, b) - min(r, g, b)) < .06:
        return "grey"
    def dist(name):
        ph = colorsys.rgb_to_hls(*(v / 255 for v in PALETTE_RGB[name]))[0]
        d = abs(hue - ph)
        return min(d, 1 - d)
    return min(PALETTE_RGB, key=dist)


def _excel_hints(ws) -> Dict[int, dict]:
    """Per column index: dropdown options from data validation lists, and option colours from
    'cell equals "X"' conditional formatting rules."""
    from openpyxl.utils.cell import range_boundaries
    hints: Dict[int, dict] = {}
    try:
        for dv in ws.data_validations.dataValidation:
            f = (dv.formula1 or "").strip()
            if dv.type != "list" or not (f.startswith('"') and f.endswith('"')):
                continue  # only inline lists ("A,B,C"); ranges on other sheets are skipped
            labels = [x.strip() for x in f[1:-1].split(",") if x.strip()]
            for rng in str(dv.sqref).split():
                c1, _, c2, _ = range_boundaries(rng)
                for ci in range(c1, (c2 or c1) + 1):
                    hints.setdefault(ci - 1, {})["options"] = labels
        for rng, rules in ws.conditional_formatting._cf_rules.items():
            for rule in rules:
                fill = getattr(getattr(rule, "dxf", None), "fill", None)
                rgb = None
                for attr in ("bgColor", "fgColor", "start_color"):
                    col = getattr(fill, attr, None) if fill else None
                    if col is not None and getattr(col, "rgb", None) and isinstance(col.rgb, str) and col.rgb not in ("00000000",):
                        rgb = col.rgb
                        break
                if not rgb or rule.type != "cellIs" or rule.operator != "equal" or not rule.formula:
                    continue
                label = str(rule.formula[0]).strip().strip('"')
                for part in str(rng.sqref).split():
                    c1, _, c2, _ = range_boundaries(part)
                    for ci in range(c1, (c2 or c1) + 1):
                        hints.setdefault(ci - 1, {}).setdefault("colors", {})[label] = nearest_color(rgb)
    except Exception:
        pass  # hints are a bonus; never fail an import over them
    return hints


def _sheet_rows(filename: str, data: bytes):
    """(rows, hints) from a CSV or Excel file. hints: column index -> {options, colors} (Excel only)."""
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
    if ext in ("csv", "tsv", "txt"):
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("latin-1")
        dialect = "excel-tab" if ext == "tsv" else csv.Sniffer().sniff(text[:4096], delimiters=",;\t") if text.strip() else "excel"
        return [list(r) for r in csv.reader(io.StringIO(text), dialect)], {}
    if ext in ("xlsx", "xlsm"):
        import openpyxl  # imported lazily: only needed for imports/exports
        hints = {}
        if len(data) <= 3 * 1024 * 1024:  # full load (needed for dropdown lists / colours) only for modest files
            try:
                wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
                ws = wb.active
                hints = _excel_hints(ws)
                rows = [list(r) for _, r in zip(range(MAX_ROWS + 50), ws.iter_rows(values_only=True))]
                wb.close()
                return rows, hints
            except Exception:
                pass
        try:
            wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        except Exception:
            raise HTTPException(400, "Couldn't read that Excel file")
        try:
            return [list(r) for _, r in zip(range(MAX_ROWS + 50), wb.active.iter_rows(values_only=True))], hints
        finally:
            wb.close()
    if ext == "xls":
        raise HTTPException(400, "Old .xls files aren't supported. Save it as .xlsx in Excel and upload again.")
    raise HTTPException(400, "Upload an Excel (.xlsx) or CSV file")


def _blank(v) -> bool:
    return v is None or (isinstance(v, str) and not v.strip())


def _num(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    try:
        f = float(str(v).replace(",", "").strip())
        return int(f) if f.is_integer() else f
    except ValueError:
        return None


def build_from_sheet(raw: List[list], hints: Optional[Dict[int, dict]] = None) -> (List[dict], List[dict]):
    hints = hints or {}
    import datetime as dt
    raw = [r for r in raw if any(not _blank(v) for v in r)]
    if not raw:
        raise HTTPException(400, "That file has no data")
    width = min(MAX_COLUMNS, max(max((i + 1 for i, v in enumerate(r) if not _blank(v)), default=0) for r in raw))
    header, body = raw[0], raw[1:MAX_ROWS + 1]
    names, seen = [], {}
    for i in range(width):
        n = str(header[i]).strip() if i < len(header) and not _blank(header[i]) else f"Column {i + 1}"
        seen[n] = seen.get(n, 0) + 1
        names.append(n if seen[n] == 1 else f"{n} ({seen[n]})")
    columns, rows = [], [{} for _ in body]
    for i, name in enumerate(names):
        vals = [(r[i] if i < len(r) else None) for r in body]
        filled = [v for v in vals if not _blank(v)]
        col = {"id": short_id(), "name": name[:80], "type": "text", "width": 180}
        conv = lambda v: str(v).strip()
        hint = hints.get(i, {})
        listed = hint.get("options")
        if listed and filled and all(isinstance(v, str) for v in filled) and not all(str(v).strip().lower() in ("yes", "no", "true", "false") for v in filled):
            # the sheet itself defines a dropdown list here: keep it, plus any values typed outside it
            labels = list(dict.fromkeys(listed + [str(v).strip() for v in filled]))[:60]
            colors = hint.get("colors", {})
            palette = OPTION_COLORS[1:] + OPTION_COLORS[:1]
            col["type"], col["width"] = "dropdown", 170
            col["options"] = [{"id": short_id(), "label": l[:60], "color": colors.get(l, palette[k % len(palette)])} for k, l in enumerate(labels)]
            by_label = {o["label"]: o["id"] for o in col["options"]}
            conv = lambda v, m=by_label: m.get(str(v).strip()[:60])
        elif filled and all(isinstance(v, bool) or str(v).strip().lower() in ("true", "false", "yes", "no") for v in filled):
            col["type"], col["width"] = "checkbox", 110
            conv = lambda v: v if isinstance(v, bool) else str(v).strip().lower() in ("true", "yes")
        elif filled and all(isinstance(v, (dt.date, dt.datetime)) for v in filled):
            col["type"], col["width"] = "date", 150
            conv = lambda v: v.date().isoformat() if isinstance(v, dt.datetime) else v.isoformat()
        elif filled and all(_num(v) is not None for v in filled):
            col["type"], col["width"] = "number", 130
            conv = _num
        elif filled and all(str(v).strip().lower().startswith(("http://", "https://")) for v in filled):
            col["type"] = "link"
        else:
            labels = list(dict.fromkeys(str(v).strip() for v in filled))
            named = re.search(r"status|stage|priority|state|phase|category|type|severity|level", name, re.I)
            repeats = len(filled) >= 4 and len(labels) <= len(filled) / 2
            if 2 <= len(labels) <= 12 and (repeats or (named and len(filled) >= 2)) and max(map(len, labels)) <= 40:
                col["type"], col["width"] = "dropdown", 170
                palette = OPTION_COLORS[1:] + OPTION_COLORS[:1]
                colors = hint.get("colors", {})
                col["options"] = [{"id": short_id(), "label": l[:60], "color": colors.get(l, palette[k % len(palette)])} for k, l in enumerate(labels)]
                by_label = {o["label"]: o["id"] for o in col["options"]}
                conv = lambda v, m=by_label: m.get(str(v).strip()[:60])
            else:
                longest = max((len(str(v)) for v in filled), default=0)
                col["width"] = 140 if longest < 12 else 200 if longest < 30 else 280
        for r, v in zip(rows, vals):
            if not _blank(v):
                cv = clean_value(conv(v))
                if cv is not None and cv != "":
                    r[col["id"]] = cv
        columns.append(col)
    return clean_columns(columns), rows


@app.post("/api/trackers/import")
async def import_tracker(title: str = Form(default=""), file: UploadFile = File(...), user: dict = Depends(current_user)):
    no_guests(user)
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File is larger than 25 MB")
    name = file.filename or "sheet.xlsx"
    columns, rows = await asyncio.to_thread(lambda: build_from_sheet(*_sheet_rows(name, data)))
    tid = secrets.token_hex(8)
    with db() as c:
        create_tracker_rows(c, tid, user["id"], title.strip()[:120] or os.path.splitext(name)[0][:120] or "Imported tracker", columns, rows or [{}])
    return {"id": tid, "rows": len(rows), "columns": len(columns)}


# --- one tracker ---
@app.get("/api/trackers/{tid}")
def get_tracker(tid: str, user: dict = Depends(current_user)):
    t = tracker_access(tid, user)
    with db() as c:
        rows = c.execute("SELECT * FROM tracker_rows WHERE tracker_id=? ORDER BY pos, id", (tid,)).fetchall()
        members = tracker_members(c, tid)
    return {"id": t["id"], "title": t["title"], "owner_id": t["owner_id"], "role": t["role"], "updated_at": t["updated_at"],
            "columns": json.loads(t["columns"]), "rows": [row_out(r) for r in rows], "members": members}


class TrackerPatch(BaseModel):
    title: Optional[str] = None
    columns: Optional[List[dict]] = None


@app.patch("/api/trackers/{tid}")
async def update_tracker(tid: str, body: TrackerPatch, user: dict = Depends(current_user)):
    t = tracker_access(tid, user, "edit")
    title = (body.title.strip()[:120] or "Untitled tracker") if body.title is not None else t["title"]
    columns = clean_columns(body.columns) if body.columns is not None else json.loads(t["columns"])
    with db() as c:
        c.execute("UPDATE trackers SET title=?, columns=? WHERE id=?", (title, json.dumps(columns), tid))
        touch(c, tid)
    await tracker_push(tid, {"type": "tracker_meta", "title": title, "columns": columns, "by": user["id"]})
    if body.title is not None and title != t["title"]:
        await tracker_push(tid, {"type": "tracker_list"})
    return {"title": title, "columns": columns}


@app.delete("/api/trackers/{tid}")
async def delete_tracker(tid: str, user: dict = Depends(current_user)):
    tracker_access(tid, user, "owner")
    uids = tracker_member_ids(tid)
    with db() as c:
        c.execute("DELETE FROM trackers WHERE id=?", (tid,))
    await tracker_push(tid, {"type": "tracker_gone", "reason": "deleted"}, uids)
    return {"ok": True}


# --- rows ---
class RowIn(BaseModel):
    after: Optional[int] = None    # insert below this row
    before: Optional[int] = None   # or above this one; neither = at the end
    cells: Dict[str, Any] = {}


@app.post("/api/trackers/{tid}/rows")
async def add_row(tid: str, body: RowIn, user: dict = Depends(current_user)):
    tracker_access(tid, user, "edit")
    cells = {k: clean_value(v) for k, v in body.cells.items() if ID_RE.match(k) and v not in (None, "")}
    with db() as c:
        if c.execute("SELECT COUNT(*) FROM tracker_rows WHERE tracker_id=?", (tid,)).fetchone()[0] >= MAX_ROWS:
            raise HTTPException(400, f"A tracker can have at most {MAX_ROWS} rows")
        anchor = body.after if body.after is not None else body.before
        ref = c.execute("SELECT pos FROM tracker_rows WHERE id=? AND tracker_id=?", (anchor, tid)).fetchone() if anchor is not None else None
        if ref and body.after is not None:
            nxt = c.execute("SELECT MIN(pos) FROM tracker_rows WHERE tracker_id=? AND pos>?", (tid, ref["pos"])).fetchone()[0]
            pos = (ref["pos"] + nxt) / 2 if nxt is not None else ref["pos"] + 1
        elif ref:
            prv = c.execute("SELECT MAX(pos) FROM tracker_rows WHERE tracker_id=? AND pos<?", (tid, ref["pos"])).fetchone()[0]
            pos = (ref["pos"] + prv) / 2 if prv is not None else ref["pos"] - 1
        else:
            pos = (c.execute("SELECT MAX(pos) FROM tracker_rows WHERE tracker_id=?", (tid,)).fetchone()[0] or 0) + 1
        now = touch(c, tid)
        rid = c.execute("INSERT INTO tracker_rows (tracker_id, pos, cells, updated_at, updated_by) VALUES (?,?,?,?,?) RETURNING id",
                        (tid, pos, json.dumps(cells), now, user["id"])).fetchone()["id"]
        row = row_out(c.execute("SELECT * FROM tracker_rows WHERE id=?", (rid,)).fetchone())
    await tracker_push(tid, {"type": "tracker_row", "row": row, "by": user["id"]})
    return row


class CellsIn(BaseModel):
    cells: Dict[str, Any]


@app.patch("/api/trackers/{tid}/rows/{rid}")
async def update_cells(tid: str, rid: int, body: CellsIn, user: dict = Depends(current_user)):
    """Set or clear individual cells. Only the named cells change, so two people editing one row don't clash."""
    tracker_access(tid, user, "edit")
    changes = {k: clean_value(v) for k, v in list(body.cells.items())[:MAX_COLUMNS] if ID_RE.match(k)}
    with db() as c:
        if not c.execute("SELECT 1 FROM tracker_rows WHERE id=? AND tracker_id=?", (rid, tid)).fetchone():
            raise HTTPException(404, "Row not found")
        now = touch(c, tid)
        for k, v in changes.items():
            if v is None or v == "":
                c.execute(f"UPDATE tracker_rows SET cells=json_remove(cells, '$.{k}') WHERE id=?", (rid,))
            else:
                c.execute(f"UPDATE tracker_rows SET cells=json_set(cells, '$.{k}', json(?)) WHERE id=?", (json.dumps(v), rid))
        c.execute("UPDATE tracker_rows SET updated_at=?, updated_by=? WHERE id=?", (now, user["id"], rid))
    await tracker_push(tid, {"type": "tracker_cells", "row_id": rid, "cells": changes, "by": user["id"]})
    return {"ok": True}


class BulkCellsIn(BaseModel):
    updates: List[Dict[str, Any]]   # [{"row_id": 1, "cells": {...}}, ...]


@app.patch("/api/trackers/{tid}/cells")
async def update_cells_bulk(tid: str, body: BulkCellsIn, user: dict = Depends(current_user)):
    """Many cell changes in one transaction (paste, column type conversion)."""
    tracker_access(tid, user, "edit")
    applied = []
    with db() as c:
        now = touch(c, tid)
        valid = {r[0] for r in c.execute("SELECT id FROM tracker_rows WHERE tracker_id=?", (tid,))}
        for u in body.updates[:MAX_ROWS]:
            rid, cells = u.get("row_id"), u.get("cells")
            if rid not in valid or not isinstance(cells, dict):
                continue
            changes = {k: clean_value(v) for k, v in list(cells.items())[:MAX_COLUMNS] if ID_RE.match(str(k))}
            for k, v in changes.items():
                if v is None or v == "":
                    c.execute(f"UPDATE tracker_rows SET cells=json_remove(cells, '$.{k}') WHERE id=?", (rid,))
                else:
                    c.execute(f"UPDATE tracker_rows SET cells=json_set(cells, '$.{k}', json(?)) WHERE id=?", (json.dumps(v), rid))
            c.execute("UPDATE tracker_rows SET updated_at=?, updated_by=? WHERE id=?", (now, user["id"], rid))
            applied.append({"row_id": rid, "cells": changes})
    await tracker_push(tid, {"type": "tracker_cells_bulk", "updates": applied, "by": user["id"]})
    return {"updated": len(applied)}


@app.delete("/api/trackers/{tid}/rows/{rid}")
async def delete_row(tid: str, rid: int, user: dict = Depends(current_user)):
    tracker_access(tid, user, "edit")
    with db() as c:
        c.execute("DELETE FROM tracker_rows WHERE id=? AND tracker_id=?", (rid, tid))
        touch(c, tid)
    await tracker_push(tid, {"type": "tracker_row_deleted", "row_id": rid, "by": user["id"]})
    return {"ok": True}


# --- sharing ---
class TMembersIn(BaseModel):
    user_ids: List[str]
    role: str = "view"


class TRoleIn(BaseModel):
    role: str


@app.post("/api/trackers/{tid}/members")
async def add_tracker_members(tid: str, body: TMembersIn, user: dict = Depends(current_user)):
    tracker_access(tid, user, "owner")
    if body.role not in ("view", "edit"):
        raise HTTPException(400, "Role must be view or edit")
    now = time.time()
    with db() as c:
        ids = [r[0] for r in c.execute(
            f"SELECT id FROM users WHERE email NOT LIKE '%@guest.local' AND id IN ({','.join('?' * len(body.user_ids))})",
            body.user_ids[:200]).fetchall()] if body.user_ids else []
        for uid in ids:
            c.execute("""INSERT INTO tracker_members VALUES (?,?,?,?) ON CONFLICT(tracker_id,user_id)
                         DO UPDATE SET role=excluded.role WHERE tracker_members.role != 'owner'""", (tid, uid, body.role, now))
        members = tracker_members(c, tid)
    await tracker_push(tid, {"type": "tracker_members", "members": members})
    await tracker_push(tid, {"type": "tracker_list"}, ids)
    return members


@app.patch("/api/trackers/{tid}/members/{uid}")
async def set_tracker_role(tid: str, uid: str, body: TRoleIn, user: dict = Depends(current_user)):
    tracker_access(tid, user, "owner")
    if body.role not in ("view", "edit"):
        raise HTTPException(400, "Role must be view or edit")
    with db() as c:
        c.execute("UPDATE tracker_members SET role=? WHERE tracker_id=? AND user_id=? AND role != 'owner'", (body.role, tid, uid))
        members = tracker_members(c, tid)
    await tracker_push(tid, {"type": "tracker_members", "members": members})
    return members


@app.delete("/api/trackers/{tid}/members/{uid}")
async def remove_tracker_member(tid: str, uid: str, user: dict = Depends(current_user)):
    """The owner removes someone, or a member leaves (uid = themselves)."""
    t = tracker_access(tid, user, "view")
    if uid != user["id"] and t["role"] != "owner":
        raise HTTPException(403, "Only the owner can remove people")
    if uid == t["owner_id"]:
        raise HTTPException(400, "The owner can't be removed. Delete the tracker instead.")
    with db() as c:
        c.execute("DELETE FROM tracker_members WHERE tracker_id=? AND user_id=?", (tid, uid))
        members = tracker_members(c, tid)
    await tracker_push(tid, {"type": "tracker_gone", "reason": "removed"}, [uid])
    await tracker_push(tid, {"type": "tracker_members", "members": members})
    return members


# --- export ---
@app.get("/api/trackers/{tid}/export")
def export_tracker(tid: str, token: str = Query(default="")):
    user = user_for_token(token)
    if not user:
        raise HTTPException(401, "Not authenticated")
    t = tracker_access(tid, user)
    import datetime as dt
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    cols = json.loads(t["columns"])
    with db() as c:
        rows = [row_out(r) for r in c.execute("SELECT * FROM tracker_rows WHERE tracker_id=? ORDER BY pos, id", (tid,)).fetchall()]
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = (re.sub(r"[\\/*?:\[\]]", " ", t["title"]) or "Tracker")[:31]
    ws.append([col["name"] for col in cols])
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    for cell in ws[1]:
        cell.font, cell.alignment = Font(bold=True, color="202124"), center
        cell.fill = PatternFill("solid", fgColor="FDE293")
    for r in rows:
        out = []
        for col in cols:
            v = r["cells"].get(col["id"])
            if col["type"] == "dropdown":
                v = next((o["label"] for o in col.get("options", []) if o["id"] == v), None)
            elif col["type"] == "checkbox":
                v = bool(v)
            elif col["type"] == "date" and isinstance(v, str):
                try:
                    v = dt.date.fromisoformat(v[:10])
                except ValueError:
                    pass
            out.append(v)
        ws.append(out)
    for i, col in enumerate(cols, 1):
        ws.column_dimensions[get_column_letter(i)].width = max(10, col["width"] / 7)
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = center
    ws.freeze_panes = "A2"
    buf = io.BytesIO()
    wb.save(buf)
    name = re.sub(r"[^\w\- ]+", "", t["title"]).strip() or "tracker"
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}.xlsx"})


# ---------- MCP: let Claude (or any MCP client) read and edit trackers ----------
# Streamable-HTTP MCP endpoint at /mcp, JSON responses only (no server-initiated stream).
# Auth: "Authorization: Bearer <key>", where the key comes from POST /api/mcp/key in the app.
# Tools act as the key's user, with that user's tracker permissions, and go through the same
# code as the web app, so changes appear live for everyone who has the tracker open.
import datetime as _dt
from fastapi import Request
from fastapi.responses import JSONResponse

MCP_PROTOCOLS = ("2025-06-18", "2025-03-26", "2024-11-05")
MCP_ROW_LIMIT = 1000


class ToolError(Exception):
    pass


def _find_col(cols: List[dict], ref: Any) -> dict:
    key = str(ref).strip()
    for c in cols:
        if c["id"] == key:
            return c
    low = key.lower()
    for c in cols:
        if c["name"].lower() == low:
            return c
    raise ToolError(f'No column "{key}". Columns: ' + ", ".join(c["name"] for c in cols))


def _to_cell(col: dict, v: Any) -> Any:
    """A friendly value (dropdown label, yes/no, 2026-01-31, ...) -> the stored cell value. None clears."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    t = col["type"]
    if t == "dropdown":
        low = str(v).strip().lower()
        for o in col.get("options", []):
            if o["label"].lower() == low or o["id"] == str(v):
                return o["id"]
        raise ToolError(f'"{v}" is not an option of {col["name"]}. Options: ' + ", ".join(o["label"] for o in col.get("options", []))
                        + ". Add it first with update_tracker(set_options=...).")
    if t == "checkbox":
        if isinstance(v, bool):
            return v
        s = str(v).strip().lower()
        if s in ("true", "yes", "y", "1", "done", "checked", "x"):
            return True
        if s in ("false", "no", "n", "0", "unchecked"):
            return False
        raise ToolError(f'{col["name"]} is a checkbox: use true or false, not "{v}"')
    if t == "number":
        n = _num(v)
        if n is None:
            raise ToolError(f'{col["name"]} is a number column: "{v}" is not a number')
        return n
    if t == "date":
        if isinstance(v, (_dt.date, _dt.datetime)):
            return v.date().isoformat() if isinstance(v, _dt.datetime) else v.isoformat()
        s = str(v).strip()
        for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%S", "%Y/%m/%d", "%d %b %Y", "%d %B %Y", "%b %d %Y", "%B %d %Y", "%b %d, %Y", "%B %d, %Y"):
            try:
                return _dt.datetime.strptime(s[:len(s)], fmt).date().isoformat()
            except ValueError:
                pass
        try:
            return _dt.date.fromisoformat(s[:10]).isoformat()
        except ValueError:
            raise ToolError(f'{col["name"]} is a date column: use YYYY-MM-DD, not "{v}"')
    return str(v)[:MAX_CELL]


def _from_cell(col: dict, v: Any) -> Any:
    if col["type"] == "dropdown":
        return next((o["label"] for o in col.get("options", []) if o["id"] == v), None)
    return v


def _cells(cols: List[dict], values: Any) -> Dict[str, Any]:
    if not isinstance(values, dict):
        raise ToolError("values must be an object of {column name: value}")
    out = {}
    for k, v in values.items():
        col = _find_col(cols, k)
        out[col["id"]] = clean_value(_to_cell(col, v))
    return out


def _row_view(cols: List[dict], row: dict) -> dict:
    out = {"row_id": row["id"]}
    for c in cols:
        v = _from_cell(c, row["cells"].get(c["id"]))
        if v not in (None, ""):
            out[c["name"]] = v
    return out


def _col_view(c: dict) -> dict:
    out = {"name": c["name"], "type": c["type"]}
    if c["type"] == "dropdown":
        out["options"] = [{"label": o["label"], "color": o["color"]} for o in c.get("options", [])]
    return out


def _options(spec: Any, old: Optional[List[dict]] = None) -> List[dict]:
    """["Todo", {"label": "Done", "color": "green"}] -> options, keeping ids (and colours) of labels that already exist."""
    if not isinstance(spec, list):
        raise ToolError("options must be a list of labels")
    old_by = {o["label"].lower(): o for o in (old or [])}
    palette = OPTION_COLORS[1:] + OPTION_COLORS[:1]
    out = []
    for k, o in enumerate(spec[:60]):
        label = str(o.get("label") if isinstance(o, dict) else o).strip()[:60]
        if not label:
            continue
        prev = old_by.get(label.lower())
        color = o.get("color") if isinstance(o, dict) and o.get("color") in OPTION_COLORS else (prev["color"] if prev else palette[k % len(palette)])
        out.append({"id": prev["id"] if prev else short_id(), "label": label, "color": color})
    return out


def _new_col(spec: Any) -> dict:
    if isinstance(spec, str):
        spec = {"name": spec}
    if not isinstance(spec, dict) or not str(spec.get("name") or "").strip():
        raise ToolError("Each column needs a name")
    typ = spec.get("type") or "text"
    if typ not in COL_TYPES:
        raise ToolError(f'Unknown column type "{typ}". Use one of: ' + ", ".join(sorted(COL_TYPES)))
    col = {"id": short_id(), "name": str(spec["name"]).strip()[:80], "type": typ,
           "width": {"checkbox": 110, "number": 130, "date": 150, "dropdown": 170}.get(typ, 180)}
    if typ == "dropdown":
        col["options"] = _options(spec.get("options") or [])
    return col


def _http_detail(e: HTTPException) -> str:
    return e.detail if isinstance(e.detail, str) else json.dumps(e.detail)


# --- tool implementations: (args, user) -> result ---
def t_list_trackers(a: dict, user: dict):
    return [{"tracker_id": t["id"], "title": t["title"], "your_access": t["role"], "owner": t["owner_name"],
             "rows": t["row_count"], "people": t["member_count"],
             "updated": _dt.datetime.fromtimestamp(t["updated_at"], _dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")}
            for t in list_trackers(user=user)]


def t_get_tracker(a: dict, user: dict):
    t = get_tracker(a["tracker_id"], user=user)
    rows = t["rows"]
    offset = max(0, int(a.get("offset") or 0))
    limit = max(1, min(MCP_ROW_LIMIT, int(a.get("limit") or MCP_ROW_LIMIT)))
    return {"tracker_id": t["id"], "title": t["title"], "your_access": t["role"],
            "columns": [_col_view(c) for c in t["columns"]],
            "total_rows": len(rows), "offset": offset,
            "rows": [_row_view(t["columns"], r) for r in rows[offset:offset + limit]],
            "people": [{"name": m["name"], "email": m["email"], "access": m["role"]} for m in t["members"]]}


async def t_create_tracker(a: dict, user: dict):
    no_guests(user)
    title = str(a.get("title") or "").strip()[:120] or "Untitled tracker"
    cols = clean_columns([_new_col(c) for c in a["columns"]]) if a.get("columns") else default_columns()
    rows = [_cells(cols, r) for r in (a.get("rows") or [])][:MAX_ROWS]
    rows = [{k: v for k, v in r.items() if v not in (None, "")} for r in rows]
    tid = secrets.token_hex(8)
    with db() as c:
        create_tracker_rows(c, tid, user["id"], title, cols, rows or [{} for _ in range(3)])
    await tracker_push(tid, {"type": "tracker_list"}, [user["id"]])
    return {"tracker_id": tid, "title": title, "columns": [_col_view(c) for c in cols], "rows_added": len(rows)}


async def t_update_tracker(a: dict, user: dict):
    tid = a["tracker_id"]
    t = tracker_access(tid, user, "edit")
    cols = json.loads(t["columns"])
    conversions = []  # (column id, old column) whose stored values must be converted
    for name in a.get("remove_columns") or []:
        col = _find_col(cols, name)
        cols = [c for c in cols if c is not col]
    for old, new in (a.get("rename_columns") or {}).items():
        _find_col(cols, old)["name"] = str(new).strip()[:80] or "Untitled"
    for ch in a.get("change_column_types") or []:
        col = _find_col(cols, ch.get("column"))
        typ = ch.get("type")
        if typ not in COL_TYPES:
            raise ToolError(f'Unknown column type "{typ}"')
        if typ != col["type"]:
            conversions.append((col["id"], json.loads(json.dumps(col))))
            col["type"] = typ
            if typ == "dropdown" and not col.get("options"):
                col["options"] = []
    for so in a.get("set_options") or []:
        col = _find_col(cols, so.get("column"))
        if col["type"] != "dropdown":
            raise ToolError(f'{col["name"]} is not a dropdown column (change its type first)')
        col["options"] = _options(so.get("options") or [], col.get("options"))
    for spec in a.get("add_columns") or []:
        new = _new_col(spec)
        after = spec.get("after") if isinstance(spec, dict) else None
        if after:
            i = cols.index(_find_col(cols, after))
            cols.insert(i + 1, new)
        else:
            cols.append(new)
    if not cols:
        raise ToolError("A tracker needs at least one column")
    updates = []
    if conversions:
        with db() as c:
            rows = [row_out(r) for r in c.execute("SELECT * FROM tracker_rows WHERE tracker_id=?", (tid,)).fetchall()]
        for cid, old in conversions:
            col = next(c for c in cols if c["id"] == cid)
            shown = {r["id"]: _from_cell(old, r["cells"].get(cid)) for r in rows}
            if col["type"] == "dropdown":  # make an option for every distinct existing value
                labels = [str(v).strip() for v in shown.values() if v not in (None, "") and not isinstance(v, bool)]
                col["options"] = _options([o["label"] for o in col["options"]] + list(dict.fromkeys(labels)), col["options"])
            for rid, v in shown.items():
                if v in (None, ""):
                    continue
                try:
                    nv = _to_cell(col, v if not isinstance(v, bool) or col["type"] == "checkbox" else ("Yes" if v else "No"))
                except ToolError:
                    nv = None  # values that don't fit the new type are cleared, as in the app
                updates.append({"row_id": rid, "cells": {cid: clean_value(nv)}})
    title = a.get("title")
    res = await update_tracker(tid, TrackerPatch(title=title, columns=cols), user=user)
    if updates:
        await update_cells_bulk(tid, BulkCellsIn(updates=updates), user=user)
    return {"tracker_id": tid, "title": res["title"], "columns": [_col_view(c) for c in res["columns"]]}


async def t_delete_tracker(a: dict, user: dict):
    if a.get("confirm") is not True:
        raise ToolError("Pass confirm: true to delete. This removes the tracker for everyone and can't be undone.")
    t = tracker_access(a["tracker_id"], user, "owner")
    await delete_tracker(a["tracker_id"], user=user)
    return {"deleted": t["title"]}


async def t_add_rows(a: dict, user: dict):
    tid = a["tracker_id"]
    t = tracker_access(tid, user, "edit")
    cols = json.loads(t["columns"])
    rows = a.get("rows") or []
    if not rows or len(rows) > 500:
        raise ToolError("Give 1 to 500 rows")
    prepared = [_cells(cols, r) for r in rows]  # validate everything before writing anything
    after = a.get("after_row_id")
    out = []
    for cells in prepared:
        row = await add_row(tid, RowIn(after=after, cells={k: v for k, v in cells.items() if v not in (None, "")}), user=user)
        if after is not None:
            after = row["id"]
        out.append(_row_view(cols, row))
    return {"added": len(out), "rows": out}


async def t_update_rows(a: dict, user: dict):
    tid = a["tracker_id"]
    t = tracker_access(tid, user, "edit")
    cols = json.loads(t["columns"])
    ups = a.get("updates") or []
    if not ups:
        raise ToolError("Nothing to update")
    with db() as c:
        valid = {r[0] for r in c.execute("SELECT id FROM tracker_rows WHERE tracker_id=?", (tid,))}
    missing = [u.get("row_id") for u in ups if u.get("row_id") not in valid]
    if missing:
        raise ToolError(f"No such row_id in this tracker: {missing[:10]}. Use get_tracker to see row ids.")
    body = [{"row_id": u["row_id"], "cells": _cells(cols, u.get("values") or {})} for u in ups]
    r = await update_cells_bulk(tid, BulkCellsIn(updates=body), user=user)
    return {"updated_rows": r["updated"]}


async def t_delete_rows(a: dict, user: dict):
    tid = a["tracker_id"]
    tracker_access(tid, user, "edit")
    ids = a.get("row_ids") or []
    with db() as c:
        valid = {r[0] for r in c.execute("SELECT id FROM tracker_rows WHERE tracker_id=?", (tid,))}
    gone = [i for i in ids if i in valid]
    for rid in gone:
        await delete_row(tid, rid, user=user)
    return {"deleted": len(gone), "not_found": [i for i in ids if i not in valid]}


async def t_share_tracker(a: dict, user: dict):
    tid = a["tracker_id"]
    access = a.get("access")
    email = norm_email(str(a.get("email") or ""))
    with db() as c:
        u = c.execute("SELECT id, name FROM users WHERE email=?", (email,)).fetchone()
    if not u:
        raise ToolError(f"No Connect account uses {email}. They need to sign up first.")
    if access == "remove":
        members = await remove_tracker_member(tid, u["id"], user=user)
    elif access in ("view", "edit"):
        members = await add_tracker_members(tid, TMembersIn(user_ids=[u["id"]], role=access), user=user)
    else:
        raise ToolError("access must be view, edit or remove")
    return {"people": [{"name": m["name"], "email": m["email"], "access": m["role"]} for m in members]}


_VALUES = {"type": "object", "description": "Column name -> value. Dropdowns take the option label, checkboxes true/false, "
                                            "dates YYYY-MM-DD, numbers a number. null or \"\" clears a cell.",
           "additionalProperties": True}
_COLSPEC = {"type": "object", "properties": {
    "name": {"type": "string"},
    "type": {"type": "string", "enum": sorted(COL_TYPES)},
    "options": {"type": "array", "description": "Dropdown labels, or {label, color} objects. Colors: " + ", ".join(OPTION_COLORS),
                "items": {"anyOf": [{"type": "string"}, {"type": "object", "properties": {"label": {"type": "string"}, "color": {"type": "string", "enum": OPTION_COLORS}}, "required": ["label"]}]}},
    "after": {"type": "string", "description": "Insert after this column (update_tracker only); default: at the end"}},
    "required": ["name"]}
_TID = {"type": "string", "description": "From list_trackers"}

MCP_TOOLS = {
    "list_trackers": (t_list_trackers, "List the trackers you own or that are shared with you, with your access level (owner, edit, view).",
                      {"type": "object", "properties": {}}, True),
    "get_tracker": (t_get_tracker, "Read a tracker: its columns (with dropdown options), rows (each with a row_id) and who it is shared with.",
                    {"type": "object", "properties": {"tracker_id": _TID,
                                                      "offset": {"type": "integer", "minimum": 0},
                                                      "limit": {"type": "integer", "minimum": 1, "maximum": MCP_ROW_LIMIT}},
                     "required": ["tracker_id"]}, True),
    "create_tracker": (t_create_tracker, "Create a tracker. Without columns it gets the default set (Task, Status, Owner, Due date, Done, Notes).",
                       {"type": "object", "properties": {"title": {"type": "string"},
                                                         "columns": {"type": "array", "items": _COLSPEC},
                                                         "rows": {"type": "array", "items": _VALUES}},
                        "required": ["title"]}, False),
    "update_tracker": (t_update_tracker, "Change a tracker's title or columns: rename, add, remove, change type, or set a dropdown's options. "
                                         "Changing a type converts existing values; a text column turned into a dropdown gets an option per distinct value. "
                                         "Needs edit access.",
                       {"type": "object", "properties": {
                           "tracker_id": _TID, "title": {"type": "string"},
                           "rename_columns": {"type": "object", "description": "Old name -> new name", "additionalProperties": {"type": "string"}},
                           "add_columns": {"type": "array", "items": _COLSPEC},
                           "remove_columns": {"type": "array", "items": {"type": "string"}, "description": "Column names; their data is deleted"},
                           "change_column_types": {"type": "array", "items": {"type": "object", "properties": {
                               "column": {"type": "string"}, "type": {"type": "string", "enum": sorted(COL_TYPES)}}, "required": ["column", "type"]}},
                           "set_options": {"type": "array", "description": "Replace a dropdown's option list. Existing labels keep their colour; "
                                                                          "cells using a removed option become empty.",
                                           "items": {"type": "object", "properties": {"column": {"type": "string"}, "options": _COLSPEC["properties"]["options"]},
                                                     "required": ["column", "options"]}}},
                        "required": ["tracker_id"]}, False),
    "delete_tracker": (t_delete_tracker, "Permanently delete a tracker for everyone. Owner only. Ask the user before calling.",
                       {"type": "object", "properties": {"tracker_id": _TID, "confirm": {"type": "boolean", "description": "Must be true"}},
                        "required": ["tracker_id", "confirm"]}, False),
    "add_rows": (t_add_rows, "Add rows (up to 500) at the end, or after a given row. Needs edit access.",
                 {"type": "object", "properties": {"tracker_id": _TID, "rows": {"type": "array", "items": _VALUES},
                                                   "after_row_id": {"type": "integer"}},
                  "required": ["tracker_id", "rows"]}, False),
    "update_rows": (t_update_rows, "Set cells in existing rows. Only the columns you name change. Needs edit access.",
                    {"type": "object", "properties": {"tracker_id": _TID, "updates": {"type": "array", "items": {
                        "type": "object", "properties": {"row_id": {"type": "integer"}, "values": _VALUES}, "required": ["row_id", "values"]}}},
                     "required": ["tracker_id", "updates"]}, False),
    "delete_rows": (t_delete_rows, "Delete rows by row_id. Needs edit access.",
                    {"type": "object", "properties": {"tracker_id": _TID, "row_ids": {"type": "array", "items": {"type": "integer"}}},
                     "required": ["tracker_id", "row_ids"]}, False),
    "share_tracker": (t_share_tracker, "Give someone view or edit access by their Connect email, change it, or remove them. Owner only.",
                      {"type": "object", "properties": {"tracker_id": _TID, "email": {"type": "string"},
                                                        "access": {"type": "string", "enum": ["view", "edit", "remove"]}},
                       "required": ["tracker_id", "email", "access"]}, False),
}

MCP_INSTRUCTIONS = ("Caracal Connect trackers are shared tables. Call list_trackers to find a tracker_id, and get_tracker before editing "
                    "to learn the exact column names, dropdown options and row ids. Refer to columns by name and to dropdown values by label. "
                    "Edits show up live for everyone viewing the tracker.")


async def _mcp_call(name: str, args: dict, user: dict) -> dict:
    spec = MCP_TOOLS.get(name)
    if not spec:
        return {"content": [{"type": "text", "text": f"Unknown tool {name}"}], "isError": True}
    fn = spec[0]
    try:
        res = fn(args or {}, user)
        if asyncio.iscoroutine(res):
            res = await res
    except ToolError as e:
        return {"content": [{"type": "text", "text": str(e)}], "isError": True}
    except HTTPException as e:
        return {"content": [{"type": "text", "text": _http_detail(e)}], "isError": True}
    except (KeyError, TypeError, ValueError) as e:
        return {"content": [{"type": "text", "text": f"Bad arguments: {e}"}], "isError": True}
    text = json.dumps(res, ensure_ascii=False, default=str)
    out = {"content": [{"type": "text", "text": text}], "isError": False}
    if isinstance(res, dict):
        out["structuredContent"] = res
    return out


async def _mcp_one(msg: dict, user: dict) -> Optional[dict]:
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or "method" not in msg:
        return {"jsonrpc": "2.0", "id": msg.get("id") if isinstance(msg, dict) else None, "error": {"code": -32600, "message": "Invalid request"}}
    mid, method, params = msg.get("id"), msg["method"], msg.get("params") or {}
    if mid is None:
        return None  # notification (e.g. notifications/initialized)
    if method == "initialize":
        want = params.get("protocolVersion")
        result = {"protocolVersion": want if want in MCP_PROTOCOLS else MCP_PROTOCOLS[0],
                  "capabilities": {"tools": {"listChanged": False}},
                  "serverInfo": {"name": "caracal-connect", "title": "Caracal Connect", "version": "1.0.0"},
                  "instructions": MCP_INSTRUCTIONS}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": [{"name": n, "description": d, "inputSchema": s,
                             "annotations": {"readOnlyHint": ro, "destructiveHint": n in ("delete_tracker", "delete_rows", "update_tracker"),
                                             "openWorldHint": False}}
                            for n, (_, d, s, ro) in MCP_TOOLS.items()]}
    elif method == "tools/call":
        result = await _mcp_call(params.get("name", ""), params.get("arguments") or {}, user)
    elif method in ("resources/list", "prompts/list"):
        result = {method.split("/")[0]: []}
    else:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"Method not found: {method}"}}
    return {"jsonrpc": "2.0", "id": mid, "result": result}


@app.post("/mcp")
async def mcp_endpoint(request: Request, authorization: str = Header(default="")):
    user = user_for_token(bearer(authorization))
    if not user:
        o = _origin(request)
        return JSONResponse({"error": "Missing or invalid key. Create one in Connect: Trackers > Use with Claude."}, 401,
                            headers={"WWW-Authenticate": f'Bearer realm="caracal-connect", resource_metadata="{o}/.well-known/oauth-protected-resource"'})
    try:
        body = await request.json()
    except ValueError:
        return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}, 400)
    if isinstance(body, list):
        out = [r for r in [await _mcp_one(m, user) for m in body] if r is not None]
        return JSONResponse(out) if out else Response(status_code=202)
    r = await _mcp_one(body, user)
    return JSONResponse(r) if r is not None else Response(status_code=202)


@app.get("/mcp")
def mcp_get():
    return Response(status_code=405, headers={"Allow": "POST"})


@app.delete("/mcp")
def mcp_delete():
    return Response(status_code=405, headers={"Allow": "POST"})


@app.post("/api/mcp/key")
def mcp_key(user: dict = Depends(current_user)):
    """A long-lived key for Claude, acting as this user."""
    no_guests(user)
    return {"key": issue_token(user["id"], "mcp")}


@app.delete("/api/mcp/keys")
def mcp_revoke(user: dict = Depends(current_user)):
    """Revoke all of this user's Claude keys (browser sign-ins are untouched)."""
    with db() as c:
        n = c.execute("DELETE FROM tokens WHERE user_id=? AND kind='mcp'", (user["id"],)).rowcount
        c.execute("DELETE FROM oauth_refresh WHERE user_id=?", (user["id"],))
    return {"revoked": n}


# ---------- OAuth 2.1 for the MCP endpoint (claude.ai custom connectors) ----------
# Discovery (RFC 9728 + RFC 8414), dynamic client registration (RFC 7591), authorization code + PKCE (S256),
# refresh tokens with rotation. Access tokens are ordinary rows in `tokens` (kind 'mcp'), so /mcp accepts both
# OAuth tokens and keys created in the app, and "Revoke all my Claude keys" ends both.
import base64 as _b64
import html as _html
from urllib.parse import urlencode, urlparse
from fastapi.responses import HTMLResponse, RedirectResponse

with db() as _c:
    _c.execute("""CREATE TABLE IF NOT EXISTS oauth_clients (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at REAL NOT NULL)""")
    _c.execute("""CREATE TABLE IF NOT EXISTS oauth_codes (
        code TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, redirect_uri TEXT NOT NULL,
        challenge TEXT NOT NULL, expires_at REAL NOT NULL)""")
    _c.execute("""CREATE TABLE IF NOT EXISTS oauth_refresh (
        token TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        access_token TEXT NOT NULL, created_at REAL NOT NULL)""")

_login_fails: Dict[str, List[float]] = {}


def _origin(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}"


def _ok_redirect(uri: str) -> bool:
    try:
        u = urlparse(uri)
    except ValueError:
        return False
    if u.fragment or not u.netloc:
        return False
    return u.scheme == "https" or (u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1"))


@app.get("/.well-known/oauth-protected-resource")
@app.get("/.well-known/oauth-protected-resource/mcp")
def oauth_resource_meta(request: Request):
    o = _origin(request)
    return {"resource": f"{o}/mcp", "authorization_servers": [o], "bearer_methods_supported": ["header"],
            "resource_name": "Caracal Connect"}


@app.get("/.well-known/oauth-authorization-server")
@app.get("/.well-known/oauth-authorization-server/mcp")
@app.get("/.well-known/openid-configuration")
def oauth_server_meta(request: Request):
    o = _origin(request)
    return {"issuer": o, "authorization_endpoint": f"{o}/oauth/authorize", "token_endpoint": f"{o}/oauth/token",
            "registration_endpoint": f"{o}/oauth/register", "revocation_endpoint": f"{o}/oauth/revoke",
            "response_types_supported": ["code"], "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"], "token_endpoint_auth_methods_supported": ["none"],
            "scopes_supported": ["trackers"]}


@app.post("/oauth/register")
async def oauth_register(request: Request):
    try:
        body = await request.json()
    except ValueError:
        body = {}
    uris = body.get("redirect_uris") if isinstance(body, dict) else None
    if not isinstance(uris, list) or not uris or len(uris) > 10 or not all(isinstance(u, str) and _ok_redirect(u) for u in uris):
        return JSONResponse({"error": "invalid_redirect_uri", "error_description": "redirect_uris must be https URLs"}, 400)
    name = str(body.get("client_name") or "MCP client")[:80]
    cid = "cc_" + secrets.token_urlsafe(18)
    with db() as c:
        c.execute("INSERT INTO oauth_clients VALUES (?,?,?,?)", (cid, name, json.dumps(uris), time.time()))
    return JSONResponse({"client_id": cid, "client_name": name, "redirect_uris": uris, "token_endpoint_auth_method": "none",
                         "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
                         "client_id_issued_at": int(time.time())}, 201)


def _client(cid: str):
    with db() as c:
        return c.execute("SELECT * FROM oauth_clients WHERE id=?", (cid,)).fetchone()


_AUTH_PARAMS = ("client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "scope", "resource")


def _consent_page(client_name: str, params: dict, error: str = "", email: str = "") -> HTMLResponse:
    e = _html.escape
    hidden = "".join(f'<input type="hidden" name="{k}" value="{e(str(params.get(k) or ""))}">' for k in _AUTH_PARAMS)
    page = f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect {e(client_name)} to Caracal Connect</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1c1f;color:#e8eaed;
font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px}}
.card{{width:min(420px,100%);background:#28292c;border-radius:16px;padding:28px;box-shadow:0 8px 30px rgba(0,0,0,.35)}}
.brand{{font-weight:700;letter-spacing:.04em;font-size:18px}}.brand span{{font-weight:400;color:#9aa0a6;letter-spacing:0;margin-left:8px;padding-left:8px;border-left:1px solid #5f6368}}
h1{{font-size:20px;font-weight:500;margin:22px 0 6px}}p{{color:#9aa0a6;margin:0 0 18px}}
ul{{margin:0 0 20px;padding-left:20px;color:#bdc1c6}}li{{margin:3px 0}}
label{{display:block;font-size:13px;color:#9aa0a6;margin:12px 0 4px}}
input[type=email],input[type=password]{{width:100%;padding:11px 12px;border-radius:10px;border:1px solid #3c4043;background:#1f2023;color:#e8eaed;font:inherit;outline:none}}
input:focus{{border-color:#fdd663}}
.err{{background:rgba(242,139,130,.12);color:#f28b82;padding:9px 12px;border-radius:10px;margin:14px 0 0;font-size:14px}}
.row{{display:flex;gap:10px;margin-top:22px}}button{{flex:1;padding:11px;border-radius:999px;border:0;font:inherit;font-weight:600;cursor:pointer}}
.allow{{background:#fdd663;color:#1b1c1f}}.deny{{background:transparent;color:#e8eaed;border:1px solid #5f6368}}
small{{display:block;color:#80868b;margin-top:16px;font-size:12px}}
</style></head><body><form class="card" method="post" action="/oauth/authorize">
<div class="brand">CARACAL<span>Connect</span></div>
<h1>{e(client_name)} wants to use your trackers</h1>
<p>Sign in to allow it. It will act as you, with the access you already have.</p>
<ul><li>List and read your trackers</li><li>Create, edit and delete trackers, rows and columns</li><li>Share trackers with people</li></ul>
{hidden}
<label for="email">Email</label><input id="email" type="email" name="email" value="{e(email)}" required autocomplete="username" autofocus>
<label for="pw">Password</label><input id="pw" type="password" name="password" required autocomplete="current-password">
{f'<div class="err">{e(error)}</div>' if error else ''}
<div class="row"><button class="deny" name="decision" value="deny" formnovalidate>Cancel</button><button class="allow" name="decision" value="allow">Allow</button></div>
<small>You can disconnect any time in Connect: Trackers, Use with Claude, Disconnect Claude everywhere.</small>
</form></body></html>"""
    return HTMLResponse(page, headers={"X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'", "Cache-Control": "no-store"})


def _check_auth_request(p: dict):
    """Returns (client, error_text). Errors before a trusted redirect_uri is known are shown, never redirected."""
    client = _client(str(p.get("client_id") or ""))
    if not client:
        return None, "Unknown app. Remove the connector and add it again."
    if p.get("redirect_uri") not in json.loads(client["redirect_uris"]):
        return None, "This app's redirect address isn't registered."
    return client, ""


def _redirect(uri: str, **params) -> RedirectResponse:
    sep = "&" if "?" in uri else "?"
    return RedirectResponse(uri + sep + urlencode({k: v for k, v in params.items() if v}), 302)


@app.get("/oauth/authorize")
def oauth_authorize(request: Request):
    p = dict(request.query_params)
    client, err = _check_auth_request(p)
    if not client:
        return HTMLResponse(f"<p style='font-family:system-ui;padding:2rem'>{_html.escape(err)}</p>", 400)
    if p.get("response_type") != "code":
        return _redirect(p["redirect_uri"], error="unsupported_response_type", state=p.get("state"))
    if not p.get("code_challenge") or p.get("code_challenge_method", "S256") != "S256":
        return _redirect(p["redirect_uri"], error="invalid_request", error_description="PKCE S256 required", state=p.get("state"))
    return _consent_page(client["name"], p)


@app.post("/oauth/authorize")
async def oauth_authorize_post(request: Request):
    form = await request.form()
    p = {k: str(form.get(k) or "") for k in _AUTH_PARAMS}
    client, err = _check_auth_request(p)
    if not client:
        return HTMLResponse(f"<p style='font-family:system-ui;padding:2rem'>{_html.escape(err)}</p>", 400)
    if form.get("decision") != "allow":
        return _redirect(p["redirect_uri"], error="access_denied", state=p["state"])
    email = norm_email(str(form.get("email") or ""))
    now = time.time()
    fails = [t for t in _login_fails.get(email, []) if now - t < 600]
    if len(fails) >= 8:
        return _consent_page(client["name"], p, "Too many attempts. Wait a few minutes and try again.", email)
    with db() as c:
        row = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if not row or not verify_pw(str(form.get("password") or ""), row["pw_hash"]):
        _login_fails[email] = fails + [now]
        return _consent_page(client["name"], p, "Incorrect email or password.", email)
    _login_fails.pop(email, None)
    code = secrets.token_urlsafe(32)
    with db() as c:
        c.execute("DELETE FROM oauth_codes WHERE expires_at < ?", (now,))
        c.execute("INSERT INTO oauth_codes VALUES (?,?,?,?,?,?)",
                  (code, client["id"], row["id"], p["redirect_uri"], p["code_challenge"], now + 300))
    return _redirect(p["redirect_uri"], code=code, state=p["state"])


def _token_error(error: str, desc: str = "", status: int = 400) -> JSONResponse:
    return JSONResponse({"error": error, "error_description": desc}, status, headers={"Cache-Control": "no-store"})


def _issue_pair(client_id: str, uid: str) -> JSONResponse:
    access = issue_token(uid, "mcp")
    refresh = secrets.token_urlsafe(40)
    with db() as c:
        c.execute("INSERT INTO oauth_refresh VALUES (?,?,?,?,?)", (refresh, client_id, uid, access, time.time()))
    return JSONResponse({"access_token": access, "token_type": "Bearer", "refresh_token": refresh, "scope": "trackers"},
                        headers={"Cache-Control": "no-store", "Pragma": "no-cache"})


@app.post("/oauth/token")
async def oauth_token(request: Request):
    form = await request.form()
    f = {k: str(v) for k, v in form.items()}
    cid = f.get("client_id", "")
    auth = request.headers.get("authorization", "")
    if not cid and auth.lower().startswith("basic "):
        try:
            cid = _b64.b64decode(auth[6:]).decode().split(":", 1)[0]
        except Exception:
            pass
    if not _client(cid):
        return _token_error("invalid_client", "Unknown client", 401)
    grant = f.get("grant_type")
    if grant == "authorization_code":
        with db() as c:
            row = c.execute("SELECT * FROM oauth_codes WHERE code=?", (f.get("code", ""),)).fetchone()
            c.execute("DELETE FROM oauth_codes WHERE code=?", (f.get("code", ""),))  # single use
        if not row or row["expires_at"] < time.time() or row["client_id"] != cid:
            return _token_error("invalid_grant", "Code is invalid or expired")
        if f.get("redirect_uri") and f["redirect_uri"] != row["redirect_uri"]:
            return _token_error("invalid_grant", "redirect_uri mismatch")
        verifier = f.get("code_verifier", "")
        digest = _b64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        if not verifier or not hmac.compare_digest(digest, row["challenge"]):
            return _token_error("invalid_grant", "PKCE verification failed")
        return _issue_pair(cid, row["user_id"])
    if grant == "refresh_token":
        with db() as c:
            row = c.execute("SELECT * FROM oauth_refresh WHERE token=?", (f.get("refresh_token", ""),)).fetchone()
            if not row or row["client_id"] != cid:
                return _token_error("invalid_grant", "Refresh token is invalid")
            c.execute("DELETE FROM oauth_refresh WHERE token=?", (row["token"],))  # rotate
            c.execute("DELETE FROM tokens WHERE token=?", (row["access_token"],))
        return _issue_pair(cid, row["user_id"])
    return _token_error("unsupported_grant_type")


@app.post("/oauth/revoke")
async def oauth_revoke(request: Request):
    form = await request.form()
    tok = str(form.get("token") or "")
    with db() as c:
        r = c.execute("SELECT access_token FROM oauth_refresh WHERE token=? OR access_token=?", (tok, tok)).fetchone()
        if r:
            c.execute("DELETE FROM tokens WHERE token=?", (r["access_token"],))
            c.execute("DELETE FROM oauth_refresh WHERE access_token=?", (r["access_token"],))
        else:
            c.execute("DELETE FROM tokens WHERE token=? AND kind='mcp'", (tok,))
    return Response(status_code=200)


# ---------- meeting media token (LiveKit SFU) ----------
@app.post("/api/rooms/{code}/livekit-token")
def livekit_token_for(code: str, user: dict = Depends(current_user)):
    """Short-lived LiveKit token, only for someone already admitted to the meeting (past the lobby)."""
    try:
        cfg = livekit_token.settings()
    except livekit_token.LiveKitNotConfigured as e:
        raise HTTPException(503, str(e))
    st = hub.rooms.get(code)
    if not st or user["id"] not in st.peers:
        raise HTTPException(403, "Join the meeting first")
    tok = livekit_token.make_token(cfg["LIVEKIT_API_KEY"], cfg["LIVEKIT_API_SECRET"], code, user["id"], user["name"])
    return {"url": cfg["LIVEKIT_URL"], "token": tok}


# ---------- signaling ----------
class RoomState:
    def __init__(self, host_id: str, code: str = "") -> None:
        self.code = code
        self.host_id = host_id
        self.peers: Dict[str, dict] = {}   # in the meeting
        self.lobby: Dict[str, dict] = {}   # waiting to be admitted
        self.admitted: set = set()         # may rejoin without knocking
        self.waiting_room = True


class Hub:
    def __init__(self) -> None:
        self.rooms: Dict[str, RoomState] = {}

    @staticmethod
    async def raw(ws: WebSocket, msg: dict) -> None:
        try:
            await ws.send_json(msg)
        except Exception:
            pass

    async def send(self, st: RoomState, uid: str, msg: dict) -> None:
        p = st.peers.get(uid)
        if p:
            await self.raw(p["ws"], msg)

    async def broadcast(self, st: RoomState, msg: dict, exclude: Optional[str] = None) -> None:
        for uid in list(st.peers):
            if uid != exclude:
                await self.send(st, uid, msg)

    async def push_lobby(self, st: RoomState) -> None:
        """Tell the host who is waiting, and tell waiters whether the host is here."""
        await self.send(st, st.host_id, {
            "type": "lobby", "list": [{"id": u, "name": p["name"], "guest_email": p["guest_email"]} for u, p in st.lobby.items()],
        })
        for p in list(st.lobby.values()):
            await self.raw(p["ws"], {"type": "waiting", "host_present": st.host_id in st.peers})

    async def admit(self, st: RoomState, uid: str, state: dict) -> None:
        st.admitted.add(uid)
        if uid != st.host_id:  # remember who attended, so it shows on their dashboard even after the meeting ends
            try:
                with db() as c:
                    c.execute("""INSERT INTO attendance VALUES (?,?,?) ON CONFLICT(room_code,user_id)
                                 DO UPDATE SET joined_at=excluded.joined_at""", (st.code, uid, time.time()))
            except Exception:
                pass
        welcome = {
            "type": "welcome",
            "you": public(uid, state),
            "peers": [public(u, p) for u, p in st.peers.items()],
            "host_id": st.host_id,
            "waiting_room": st.waiting_room,
        }
        await self.raw(state["ws"], welcome)
        st.peers[uid] = state
        await self.broadcast(st, {"type": "peer-joined", "peer": public(uid, state)}, exclude=uid)
        if uid == st.host_id:
            await self.push_lobby(st)

    async def kick(self, st: RoomState, uid: str, reason: str, code: int, announce: bool = True) -> None:
        p = st.peers.pop(uid, None)
        if p:
            await self.raw(p["ws"], {"type": reason})
            try:
                await p["ws"].close(code=code)
            except Exception:
                pass
            if announce:
                await self.broadcast(st, {"type": "peer-left", "id": uid})


hub = Hub()
STATE_KEYS = ("audio", "video", "screen", "hand", "recording")


def public(uid: str, p: dict) -> dict:
    return {"id": uid, "name": p["name"], **{k: p[k] for k in STATE_KEYS}}


@app.websocket("/ws/{room}")
async def ws_room(ws: WebSocket, room: str, token: str = ""):
    user = user_for_token(token)
    with db() as c:
        row = c.execute("SELECT host_id FROM rooms WHERE code=?", (room,)).fetchone()
        contact = c.execute("SELECT contact_email FROM users WHERE id=?", (user["id"],)).fetchone() if user else None
    if not user or not row:
        await ws.close(code=4401 if not user else 4404)
        return
    await ws.accept()
    uid = user["id"]
    st = hub.rooms.get(room)
    if st is None:
        st = hub.rooms[room] = RoomState(row["host_id"], room)
    is_host = uid == st.host_id

    # Same identity connecting again (another tab / reconnect): replace the old session.
    await hub.kick(st, uid, "replaced", 4409, announce=False)  # reconnects look seamless to others
    old = st.lobby.pop(uid, None)
    if old:
        await hub.raw(old["ws"], {"type": "replaced"})

    state = {"ws": ws, "name": user["name"], "guest_email": contact[0] if contact else None,
             "audio": True, "video": True, "screen": False, "hand": False, "recording": False}
    if is_host or not st.waiting_room or uid in st.admitted:
        await hub.admit(st, uid, state)
    else:
        st.lobby[uid] = state
        await hub.push_lobby(st)

    try:
        while True:
            msg = await ws.receive_json()
            kind = msg.get("type")
            if kind == "ping":
                await hub.raw(ws, {"type": "pong"})
                continue
            if st.peers.get(uid) is not state:
                continue  # still in the lobby (or kicked): ignore everything
            if kind == "state":
                for k in STATE_KEYS:
                    if k in msg:
                        state[k] = bool(msg[k])
                await hub.broadcast(st, {"type": "peer-state", "peer": public(uid, state)}, exclude=uid)
            elif kind == "bye":
                break
            elif kind == "chat":
                text = str(msg.get("text", ""))[:2000].strip()
                if text:
                    await hub.broadcast(st, {
                        "type": "chat", "from": uid, "name": user["name"], "text": text, "ts": time.time(),
                    })
            elif is_host:
                target = msg.get("id")
                if kind == "admit" and target in st.lobby:
                    await hub.admit(st, target, st.lobby.pop(target))
                    await hub.push_lobby(st)
                elif kind == "deny" and target in st.lobby:
                    p = st.lobby.pop(target)
                    await hub.raw(p["ws"], {"type": "denied"})
                    await hub.push_lobby(st)
                elif kind == "admit-all":
                    for t in list(st.lobby):
                        await hub.admit(st, t, st.lobby.pop(t))
                    await hub.push_lobby(st)
                elif kind == "waiting-room":
                    st.waiting_room = bool(msg.get("on"))
                    await hub.broadcast(st, {"type": "settings", "waiting_room": st.waiting_room})
                    if not st.waiting_room:
                        for t in list(st.lobby):
                            await hub.admit(st, t, st.lobby.pop(t))
                        await hub.push_lobby(st)
                elif kind == "remove" and target in st.peers and target != uid:
                    st.admitted.discard(target)
                    await hub.kick(st, target, "removed", 4403)
                elif kind == "end-all":
                    for t in [t for t in st.peers if t != uid]:
                        st.admitted.discard(t)
                        await hub.kick(st, t, "ended", 4410)
                    for t in list(st.lobby):
                        p = st.lobby.pop(t)
                        await hub.raw(p["ws"], {"type": "ended"})
                    await hub.push_lobby(st)
                elif kind == "mute" and target in st.peers:
                    await hub.send(st, target, {"type": "force-mute"})
                elif kind == "mute-all":
                    await hub.broadcast(st, {"type": "force-mute"}, exclude=uid)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if st.peers.get(uid) is state:
            del st.peers[uid]
            await hub.broadcast(st, {"type": "peer-left", "id": uid})
            if is_host:
                await hub.push_lobby(st)
        if st.lobby.get(uid) is state:
            del st.lobby[uid]
            await hub.push_lobby(st)
        if not st.peers and not st.lobby:
            hub.rooms.pop(room, None)


# ---------- health + built frontend (single-service deploy) ----------
@app.get("/healthz")
def healthz():
    return {"ok": True}


DIST = os.environ.get("CONNECT_STATIC", os.path.join(BASE, "..", "frontend", "dist"))
if os.path.isdir(os.path.join(DIST, "assets")):
    app.mount("/assets", StaticFiles(directory=os.path.join(DIST, "assets")), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith(("api/", "ws/")):
            raise HTTPException(404, "Not found")
        target = os.path.realpath(os.path.join(DIST, path))
        if path and target.startswith(os.path.realpath(DIST) + os.sep) and os.path.isfile(target):
            return FileResponse(target)
        return FileResponse(os.path.join(DIST, "index.html"))
