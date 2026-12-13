# Connect — video conferencing

- **backend/** — FastAPI + Postgres (Supabase). Each email address is a single user entity (unique, case-insensitive). Email/password auth with bearer tokens, meeting rooms, and a WebSocket server for meeting presence, lobby, chat and controls, and a LiveKit token endpoint. An email can be in a room only once: joining from a second tab/device replaces the first session.
- **frontend/** — React + Vite. Audio/video through a LiveKit SFU (each person uploads once; built for 10–15+ people), mic/camera toggle, screen share, chat, participant list, responsive layout for phone, tablet and desktop.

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

Camera/mic need a secure context: `localhost` works; for other devices on your network serve over HTTPS (e.g. `npm run dev -- --host` behind a tunnel).

## Deploy: Render + Supabase

1. **Supabase**: create a project. Copy the *Session pooler* connection string (Connect → Session pooler) as `DATABASE_URL`, the project URL as `SUPABASE_URL`, and the secret / `service_role` key as `SUPABASE_SERVICE_KEY`. Tables (with RLS on) and the private `uploads` bucket are created on first boot.
2. **Render**: New → Blueprint → pick this repo (`render.yaml`). Fill in the three env vars above plus the three `LIVEKIT_*` ones (next section).
3. **Existing SQLite data** (optional, once, from your machine):
   ```bash
   cd backend && DATABASE_URL=... SUPABASE_URL=... SUPABASE_SERVICE_KEY=... \
     .venv/bin/python import_sqlite.py connect.db uploads
   ```

## Meeting media: LiveKit Cloud (SFU)

Calls go through a LiveKit SFU instead of peer-to-peer connections, so each participant uploads their audio/video once.
Chat, the lobby/admission, mute controls and presence still use the app's own `/ws/{room}` WebSocket.

1. Create a project at [cloud.livekit.io](https://cloud.livekit.io). The defaults need no dashboard changes.
2. Copy its WebSocket URL and create an API key (Settings → Keys).
3. Set these on the backend (Render env vars, or your shell for local dev):

   | Variable | Example |
   | --- | --- |
   | `LIVEKIT_URL` | `wss://your-project.livekit.cloud` |
   | `LIVEKIT_API_KEY` | `API...` |
   | `LIVEKIT_API_SECRET` | server-side only; never sent to the browser |

The backend issues a 10-minute token from `POST /api/rooms/{code}/livekit-token`, only to someone already admitted to the meeting. If a variable is missing, that endpoint returns a 503 naming it.

**No TURN server is configured.** LiveKit Cloud's own relay is used where it applies, but some very restrictive networks (e.g. strict corporate firewalls) may still be unable to connect.

Tests for token issuance: `cd backend && python3 -m unittest test_livekit_token -v`.

Local dev needs `DATABASE_URL` too (a Supabase project, or `postgresql://localhost/connect`); without the Supabase vars, uploads go to `backend/uploads/`.
Meeting and presence state is in memory, so run a single instance.
