# Connect — video conferencing

- **backend/** — FastAPI + Postgres (Supabase). Each email address is a single user entity (unique, case-insensitive). Email/password auth with bearer tokens, meeting rooms, and a WebSocket signaling server. An email can be in a room only once: joining from a second tab/device replaces the first session.
- **frontend/** — React + Vite. Peer-to-peer WebRTC (mesh; best for ~2–8 people), mic/camera toggle, screen share, chat, participant list, responsive layout for phone, tablet and desktop.

## Run

```bash
# backend
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn main:app --reload --port 8000

# frontend (new terminal)
cd frontend
npm install
npm run dev    # http://localhost:5173  (proxies /api and /ws to :8000)
```

Camera/mic need a secure context: `localhost` works; for other devices on your network serve over HTTPS (e.g. `npm run dev -- --host` behind a tunnel). Users on restrictive networks may need a TURN server added to `ICE` in `frontend/src/pages/Room.jsx`.

## Deploy: Render + Supabase

1. **Supabase**: create a project. Copy the *Session pooler* connection string (Connect → Session pooler) as `DATABASE_URL`, the project URL as `SUPABASE_URL`, and the secret / `service_role` key as `SUPABASE_SERVICE_KEY`. Tables (with RLS on) and the private `uploads` bucket are created on first boot.
2. **Render**: New → Blueprint → pick this repo (`render.yaml`). Fill in the three env vars above (and optionally `TURN_*`).
3. **Existing SQLite data** (optional, once, from your machine):
   ```bash
   cd backend && DATABASE_URL=... SUPABASE_URL=... SUPABASE_SERVICE_KEY=... \
     .venv/bin/python import_sqlite.py connect.db uploads
   ```

Local dev needs `DATABASE_URL` too (a Supabase project, or `postgresql://localhost/connect`); without the Supabase vars, uploads go to `backend/uploads/`.
Meeting and presence state is in memory, so run a single instance.
