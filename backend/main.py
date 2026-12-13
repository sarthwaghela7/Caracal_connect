"""Connect - chat + video meetings backend (FastAPI + Postgres/Supabase).

- Accounts: one account per email (email + password), bearer tokens.
- Chats: direct + group conversations, text / image / file messages, pins, search, unread counts.
- Realtime: /ws/_user pushes chat events; /ws/{room} is WebRTC meeting signaling.
- Files live in Supabase Storage (or ./uploads locally) and are served only to conversation members.
"""
import asyncio
import hashlib
import hmac
import mimetypes
import os
import re
import secrets
import string
import time
from contextlib import contextmanager
from urllib.parse import quote
from typing import Dict, List, Optional, Set

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
import psycopg
from psycopg_pool import ConnectionPool
from pydantic import BaseModel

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


# ---------- database (Postgres / Supabase) ----------
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
if not DATABASE_URL:
    raise RuntimeError("Set DATABASE_URL to your Supabase Postgres connection string")


class Row(dict):
    """Row that supports row["col"], row[0] and dict(row), like sqlite3.Row did."""

    def __getitem__(self, k):
        return list(self.values())[k] if isinstance(k, int) else super().__getitem__(k)


def _row_factory(cursor):
    cols = [d.name for d in cursor.description] if cursor.description else []
    return lambda values: Row(zip(cols, values))


class Conn:
    """Thin wrapper so the SQL below can keep using `?` placeholders."""

    def __init__(self, raw: psycopg.Connection) -> None:
        self.raw = raw

    @staticmethod
    def _q(sql: str) -> str:
        return sql.replace("%", "%%").replace("?", "%s")

    def execute(self, sql: str, args=()):
        return self.raw.execute(self._q(sql), args)

    def executemany(self, sql: str, seq):
        cur = self.raw.cursor()
        cur.executemany(self._q(sql), seq)
        return cur


pool = ConnectionPool(
    DATABASE_URL,
    min_size=1,
    max_size=int(os.environ.get("DB_POOL_MAX", "10")),
    # prepare_threshold=None keeps this working behind Supabase's transaction pooler (port 6543)
    kwargs={"row_factory": _row_factory, "prepare_threshold": None},
    check=ConnectionPool.check_connection,
    open=True,
)


@contextmanager
def db():
    """Transaction: commits on success, rolls back on error, returns the connection to the pool."""
    with pool.connection() as raw:
        yield Conn(raw)


SCHEMA = [
    """CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        pw_hash TEXT NOT NULL,
        created_at DOUBLE PRECISION NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at DOUBLE PRECISION NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        host_id TEXT NOT NULL REFERENCES users(id),
        created_at DOUBLE PRECISION NOT NULL,
        starts_at DOUBLE PRECISION,
        duration INTEGER NOT NULL DEFAULT 30,
        notes TEXT NOT NULL DEFAULT '')""",
    """CREATE TABLE IF NOT EXISTS attendance (
        room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined_at DOUBLE PRECISION NOT NULL,
        PRIMARY KEY (room_code, user_id))""",
    """CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'dm',   -- dm | group
        title TEXT,
        created_by TEXT,
        a_id TEXT,                         -- dm only (sorted pair)
        b_id TEXT,
        created_at DOUBLE PRECISION NOT NULL,
        last_at DOUBLE PRECISION NOT NULL,
        UNIQUE (a_id, b_id))""",
    """CREATE TABLE IF NOT EXISTS conv_members (
        conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        role TEXT NOT NULL DEFAULT 'member',  -- admin | member
        joined_at DOUBLE PRECISION NOT NULL,
        PRIMARY KEY (conv_id, user_id))""",
    "CREATE INDEX IF NOT EXISTS idx_members_user ON conv_members(user_id)",
    """CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size BIGINT NOT NULL,
        created_at DOUBLE PRECISION NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS messages (
        id BIGSERIAL PRIMARY KEY,
        conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        sender_id TEXT NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL,            -- text | image | file | system
        text TEXT NOT NULL DEFAULT '',
        file_id TEXT REFERENCES files(id),
        created_at DOUBLE PRECISION NOT NULL,
        pinned_at DOUBLE PRECISION,
        pinned_by TEXT)""",
    "CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conv_id, id)",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to BIGINT",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at DOUBLE PRECISION",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at DOUBLE PRECISION",
    """CREATE TABLE IF NOT EXISTS hidden_messages (
        message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        PRIMARY KEY (message_id, user_id))""",
    """CREATE TABLE IF NOT EXISTS reads (
        conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        last_read BIGINT NOT NULL DEFAULT 0,
        PRIMARY KEY (conv_id, user_id))""",
    """CREATE TABLE IF NOT EXISTS reactions (
        message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        emoji TEXT NOT NULL,
        created_at DOUBLE PRECISION NOT NULL,
        PRIMARY KEY (message_id, user_id, emoji))""",
    """CREATE TABLE IF NOT EXISTS stars (
        message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        created_at DOUBLE PRECISION NOT NULL,
        PRIMARY KEY (message_id, user_id))""",
]
TABLES = ["hidden_messages", "reactions", "stars", "users", "tokens", "rooms", "attendance", "conversations", "conv_members", "files", "messages", "reads"]


def init_db() -> None:
    with db() as c:
        c.execute("SELECT pg_advisory_xact_lock(727274)")  # serialise concurrent boots
        for stmt in SCHEMA:
            c.execute(stmt)
        # Supabase exposes `public` tables over its REST API. RLS with no policies blocks that
        # route entirely; this backend connects as a privileged role, so it is unaffected.
        for t in TABLES:
            c.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")


init_db()
storage.init()


@app.on_event("shutdown")
def _close_pool() -> None:
    pool.close()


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


def issue_token(uid: str) -> str:
    tok = secrets.token_urlsafe(32)
    with db() as c:
        c.execute("INSERT INTO tokens VALUES (?,?,?)", (tok, uid, time.time()))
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
            c.execute("INSERT INTO users VALUES (?,?,?,?,?)", (uid, email, name, hash_pw(body.password), time.time()))
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "An account with this email already exists. Log in instead.")
    return {"token": issue_token(uid), "user": {"id": uid, "name": name, "email": email}}


class GuestIn(BaseModel):
    name: str


GUEST_DOMAIN = "@guest.local"


def no_guests(user: dict) -> None:
    if str(user.get("email", "")).endswith(GUEST_DOMAIN):
        raise HTTPException(403, "Guests can only join meetings. Create an account to use this.")


# Guest login disabled for now. Uncomment to re-enable (frontend button is in pages/Auth.jsx).
# @app.post("/api/auth/guest")
# def guest_login(body: GuestIn):
#     """Temporary account so someone with a meeting link can join without signing up."""
#     name = body.name.strip()[:60]
#     if not name:
#         raise HTTPException(400, "Enter your name")
#     uid = secrets.token_hex(8)
#     email = f"guest-{uid}{GUEST_DOMAIN}"
#     with db() as c:
#         c.execute("INSERT INTO users VALUES (?,?,?,?,?)", (uid, email, name, hash_pw(secrets.token_urlsafe(24)), time.time()))
#     return {"token": issue_token(uid), "user": {"id": uid, "name": name, "email": email}}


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
    return m


MSG_SELECT = """SELECT m.*, f.name AS f_name, f.mime AS f_mime, f.size AS f_size
                FROM messages m LEFT JOIN files f ON f.id = m.file_id"""


def reactions_for(c: Conn, ids: List[int]) -> Dict[int, List[dict]]:
    out: Dict[int, Dict[str, List[str]]] = {}
    if not ids:
        return {}
    ph = ",".join("?" * len(ids))
    for r in c.execute(f"SELECT message_id, emoji, user_id FROM reactions WHERE message_id IN ({ph}) ORDER BY created_at", tuple(ids)).fetchall():
        out.setdefault(r["message_id"], {}).setdefault(r["emoji"], []).append(r["user_id"])
    return {k: [{"emoji": e, "user_ids": u} for e, u in v.items()] for k, v in out.items()}


def reply_previews(c: Conn, msgs: List[dict]) -> None:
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


def decorate(c: Conn, msgs: List[dict], uid: Optional[str]) -> List[dict]:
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


def members_out(c: Conn, conv_id: str) -> List[dict]:
    rows = c.execute(
        """SELECT u.id, u.name, u.email, m.role FROM conv_members m JOIN users u ON u.id = m.user_id
           WHERE m.conv_id=? ORDER BY (m.role='admin') DESC, m.joined_at""", (conv_id,)).fetchall()
    return [{**dict(r), "online": users_hub.online(r["id"])} for r in rows]


def conv_summary(c: Conn, conv, uid: str) -> dict:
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
            others = c.execute("SELECT MIN(COALESCE(r.last_read, 0)) FROM conv_members m LEFT JOIN reads r ON r.conv_id = m.conv_id AND r.user_id = m.user_id WHERE m.conv_id=? AND m.user_id != ?", (conv["id"], uid)).fetchone()[0]
            out["last"]["seen"] = bool(others is not None and others >= last["id"])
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


def add_system(c: Conn, conv_id: str, actor: str, text: str) -> int:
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
    await users_hub.push_many(member_ids(conv_id), {"type": "message", "message": out})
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


def names(c: Conn, ids: List[str]) -> List[str]:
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
    if file is not None and file.filename:
        data = await file.read(MAX_UPLOAD + 1)
        if len(data) > MAX_UPLOAD:
            raise HTTPException(413, "Files can be up to 25 MB")
        mime = file.content_type or mimetypes.guess_type(file.filename)[0] or "application/octet-stream"
        file_id = secrets.token_hex(12)
        await asyncio.to_thread(storage.put, file_id, data, mime)
        kind = "image" if mime.startswith("image/") and mime != "image/svg+xml" else "file"
        with db() as c:
            c.execute("INSERT INTO files VALUES (?,?,?,?,?,?)",
                      (file_id, user["id"], os.path.basename(file.filename)[:200], mime, len(data), time.time()))
    elif not text:
        raise HTTPException(400, "Message is empty")
    now = time.time()
    with db() as c:
        msg_id = c.execute(
            "INSERT INTO messages (conv_id, sender_id, kind, text, file_id, created_at, reply_to) VALUES (?,?,?,?,?,?,?) RETURNING id",
            (conv_id, user["id"], kind, text, file_id, now, reply_to)).fetchone()["id"]
        c.execute("UPDATE conversations SET last_at=? WHERE id=?", (now, conv_id))
        c.execute("""INSERT INTO reads VALUES (?,?,?) ON CONFLICT(conv_id,user_id)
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
        c.execute("""INSERT INTO reads VALUES (?,?,?) ON CONFLICT(conv_id,user_id)
                     DO UPDATE SET last_read=GREATEST(reads.last_read, excluded.last_read)""", (conv_id, user["id"], body.message_id))
    await users_hub.push_many(member_ids(conv_id),
                              {"type": "read", "conv_id": conv_id, "id": user["id"], "message_id": body.message_id}, exclude=user["id"])
    return {"ok": True}


@app.get("/api/conversations/{conv_id}/read-state")
def read_state(conv_id: str, user: dict = Depends(current_user)):
    if not conv_for(conv_id, user["id"]):
        raise HTTPException(404, "Chat not found")
    with db() as c:
        rows = c.execute(
            """SELECT m.user_id, COALESCE(r.last_read, 0) AS last_read FROM conv_members m
               LEFT JOIN reads r ON r.conv_id = m.conv_id AND r.user_id = m.user_id
               WHERE m.conv_id=? AND m.user_id != ?""", (conv_id, user["id"])).fetchall()
    return {"reads": {r["user_id"]: r["last_read"] for r in rows}}


@app.get("/api/messages/search")
def search_messages(q: str = "", conv_id: Optional[str] = None, user: dict = Depends(current_user)):
    q = q.strip()
    if len(q) < 2:
        return []
    like = f"%{q}%"
    sql = MSG_SELECT + """ JOIN conv_members cm ON cm.conv_id = m.conv_id AND cm.user_id = ?
          WHERE m.kind != 'system' AND m.deleted_at IS NULL AND (m.text ILIKE ? OR f.name ILIKE ?)"""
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
    data = storage.get(row["id"])
    if data is None:
        raise HTTPException(404, "File not found")
    # Only types that can't run script are shown inline; everything else (html, svg, ...) is forced to download.
    safe = row["mime"].split(";")[0].strip().lower() in INLINE_MIMES or row["mime"].startswith(("image/", "video/", "audio/")) and row["mime"] != "image/svg+xml"
    disp = "inline" if safe and not download else "attachment"
    return Response(data, media_type=row["mime"],
                    headers={"Content-Disposition": f"{disp}; filename*=UTF-8''{quote(row['name'])}",
                             "X-Content-Type-Options": "nosniff"})


# ---------- ICE (STUN/TURN) ----------
_ice_cache: dict = {"at": 0.0, "servers": []}


def _managed_turn() -> list:
    """Short-lived TURN credentials from Cloudflare (CF_TURN_KEY_ID + CF_TURN_API_TOKEN)
    or Metered (METERED_DOMAIN + METERED_API_KEY). Cached for an hour."""
    import json as _json
    import urllib.request
    if time.time() - _ice_cache["at"] < 3600 and _ice_cache["servers"]:
        return _ice_cache["servers"]
    servers: list = []
    try:
        kid, tok = os.environ.get("CF_TURN_KEY_ID"), os.environ.get("CF_TURN_API_TOKEN")
        dom, key = os.environ.get("METERED_DOMAIN"), os.environ.get("METERED_API_KEY")
        if kid and tok:
            req = urllib.request.Request(
                f"https://rtc.live.cloudflare.com/v1/turn/keys/{kid}/credentials/generate-ice-servers",
                data=_json.dumps({"ttl": 86400}).encode(), method="POST",
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as r:
                data = _json.load(r)
            servers = data.get("iceServers", [])
        elif dom and key:
            with urllib.request.urlopen(f"https://{dom}/api/v1/turn/credentials?apiKey={key}", timeout=5) as r:
                servers = _json.load(r)
    except Exception:
        servers = []
    if servers:
        _ice_cache.update(at=time.time(), servers=servers)
    return servers


@app.get("/api/ice")
def ice_config(user: dict = Depends(current_user)):
    servers = [{"urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"]}]
    turn = os.environ.get("TURN_URLS")
    if turn:
        servers.append({
            "urls": [u.strip() for u in turn.split(",") if u.strip()],
            "username": os.environ.get("TURN_USERNAME", ""),
            "credential": os.environ.get("TURN_CREDENTIAL", ""),
        })
    servers += _managed_turn()
    return {"iceServers": servers}


# ---------- rooms ----------
class RoomIn(BaseModel):
    title: str = ""
    starts_at: Optional[float] = None
    duration: int = 30
    notes: str = ""


class RoomPatch(BaseModel):
    title: Optional[str] = None
    starts_at: Optional[float] = None
    duration: Optional[int] = None
    notes: Optional[str] = None

ROOM_COLS = "code, title, host_id, created_at, starts_at, duration, notes"


def room_out(r) -> dict:
    st = hub.rooms.get(r["code"])
    return {**dict(r), "participants": len(st.peers) if st else 0}


def new_code() -> str:
    a = string.ascii_lowercase
    return "-".join("".join(secrets.choice(a) for _ in range(n)) for n in (3, 4, 3))


@app.post("/api/rooms")
def create_room(body: RoomIn, user: dict = Depends(current_user)):
    no_guests(user)
    code = new_code()
    title = body.title.strip()[:100] or f"{user['name']}'s meeting"
    with db() as c:
        c.execute("INSERT INTO rooms (code, title, host_id, created_at, starts_at, duration, notes) VALUES (?,?,?,?,?,?,?)",
                  (code, title, user["id"], time.time(), body.starts_at, max(5, min(body.duration, 600)), body.notes[:2000]))
        row = c.execute(f"SELECT {ROOM_COLS} FROM rooms WHERE code=?", (code,)).fetchone()
    return room_out(row)


@app.patch("/api/rooms/{code}")
def update_room(code: str, body: RoomPatch, user: dict = Depends(current_user)):
    fields = {k: v for k, v in body.dict().items() if v is not None}
    if "title" in fields:
        fields["title"] = fields["title"].strip()[:100] or "Meeting"
    if "duration" in fields:
        fields["duration"] = max(5, min(fields["duration"], 600))
    with db() as c:
        if fields:
            sets = ", ".join(f"{k}=?" for k in fields)
            c.execute(f"UPDATE rooms SET {sets} WHERE code=? AND host_id=?", (*fields.values(), code, user["id"]))
        row = c.execute(f"SELECT {ROOM_COLS} FROM rooms WHERE code=? AND host_id=?", (code, user["id"])).fetchone()
    if not row:
        raise HTTPException(404, "Meeting not found")
    return room_out(row)


@app.get("/api/rooms/{code}")
def get_room(code: str, user: dict = Depends(current_user)):
    with db() as c:
        row = c.execute("SELECT code, title, host_id FROM rooms WHERE code=?", (code,)).fetchone()
    if not row:
        raise HTTPException(404, "Meeting not found")
    data = dict(row)
    st = hub.rooms.get(code)
    data["participants"] = len(st.peers) if st else 0
    return data


@app.delete("/api/rooms/{code}")
def delete_room(code: str, user: dict = Depends(current_user)):
    with db() as c:
        cur = c.execute("DELETE FROM rooms WHERE code=? AND host_id=?", (code, user["id"]))
    if not cur.rowcount:
        raise HTTPException(404, "Meeting not found")
    return {"ok": True}


@app.get("/api/rooms")
def my_rooms(user: dict = Depends(current_user)):
    with db() as c:
        rows = c.execute(
            f"SELECT {ROOM_COLS} FROM rooms WHERE host_id=? ORDER BY COALESCE(starts_at, created_at) DESC LIMIT 500",
            (user["id"],),
        ).fetchall()
        out = [room_out(r) for r in rows]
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
            guest.append({**d, "guest": True, "created_at": joined or d["created_at"]})
        out = guest + out
    return out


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
            "type": "lobby", "list": [{"id": u, "name": p["name"]} for u, p in st.lobby.items()],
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
STATE_KEYS = ("audio", "video", "screen", "hand")


def public(uid: str, p: dict) -> dict:
    return {"id": uid, "name": p["name"], **{k: p[k] for k in STATE_KEYS}}


@app.websocket("/ws/{room}")
async def ws_room(ws: WebSocket, room: str, token: str = ""):
    user = user_for_token(token)
    with db() as c:
        row = c.execute("SELECT host_id FROM rooms WHERE code=?", (room,)).fetchone()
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

    state = {"ws": ws, "name": user["name"], "audio": True, "video": True, "screen": False, "hand": False}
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
            if kind in ("offer", "answer", "ice", "retry"):
                if msg.get("to") in st.peers:
                    await hub.send(st, msg["to"], {"type": kind, "from": uid, "data": msg.get("data")})
            elif kind == "state":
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
