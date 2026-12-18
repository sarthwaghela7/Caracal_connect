# Connect — chat + video meetings

- **backend/** — FastAPI + **SQLite** (one file on the server's disk). One account per email, bearer tokens, direct and group chats with files, meeting rooms, a WebSocket server for presence, lobby, meeting chat and controls, and a LiveKit token endpoint.
- **frontend/** — React + Vite. Audio/video go through a **self-hosted LiveKit SFU** (each person uploads once; built for 10–15+ people). The frontend also has screen share, chat and a participant list, and adapts to phone, tablet and desktop.

## Run locally

```bash
# backend  (data goes to backend/data/connect.db and backend/data/uploads/)
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
LIVEKIT_URL=ws://localhost:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret \
  .venv/bin/uvicorn main:app --reload --port 8000

# LiveKit for video (optional locally; chat works without it)
docker run --rm -p 7880:7880 -p 7881:7881 -p 7882:7882/udp livekit/livekit-server:v1.14 --dev --bind 0.0.0.0
#   or: brew install livekit && livekit-server --dev

# frontend (new terminal)
cd frontend
npm install
npm run dev    # http://localhost:5173  (proxies /api and /ws to :8000)
```

Tests: `cd backend && .venv/bin/python -m unittest test_livekit_token -v`.

## Deploy to a VPS (one server: 2 vCPU / 4 GB is enough)

What runs (`docker-compose.yml`):

| Service | Role | Memory cap |
| --- | --- | --- |
| `app` | FastAPI + built frontend + SQLite. Data lives in `./data` on the server's disk | 1 GB |
| `livekit` | Self-hosted SFU with built-in STUN/TURN (UDP 3478, TLS 5349) | 1.5 GB |
| `caddy` | HTTPS via Let's Encrypt. Sends `/rtc` to LiveKit and everything else to the app | 256 MB |

Everything runs on **one domain**. The browser loads the app from `https://DOMAIN` and connects to video at `wss://DOMAIN/rtc`. TURN/TLS reuses the same certificate.

1. **Domain (optional)**: no domain is needed. Without one, setup uses a free hostname built from your server's IP via [sslip.io](https://sslip.io), e.g. `203-0-113-5.sslip.io`, and gets a real HTTPS certificate for it. Camera and mic only work over HTTPS, so plain `http://IP` would not work. To use your own domain, point an `A` record at the VPS and pass `DOMAIN=...`.
2. **If your provider has its own firewall/security group**, open: TCP `80, 443, 7881, 5349`; UDP `443, 3478, 30000-40000, 50000-60000`. (`setup.sh` opens the same ports in `ufw` on the server.)
3. On the VPS (Ubuntu/Debian):
   ```bash
   git clone <this repo> connect && cd connect
   sudo ACME_EMAIL=you@example.com ./deploy/setup.sh                              # free <ip>.sslip.io hostname
   # or: sudo DOMAIN=connect.example.com ACME_EMAIL=you@example.com ./deploy/setup.sh
   ```
   This installs Docker, configures the firewall, generates the LiveKit key/secret into `.env` and `deploy/livekit.yaml`, and builds and starts everything. It also installs cron jobs for a nightly backup and a monthly LiveKit restart, which picks up the renewed certificate.
4. Open the `https://...` address the script prints at the end, register, and start a meeting.

Day to day:

```bash
./deploy/update.sh                        # git pull + backup + rebuild
./deploy/backup.sh                        # manual backup -> deploy/backups/<time>/ (kept 14 days)
docker compose ps                         # status
docker compose logs -f app livekit caddy  # logs
```

Notes
- **Data**: `data/connect.db` (SQLite, WAL mode) and `data/uploads/`. Back up `deploy/backups/` off the server from time to time.
- **Restore**: `docker compose stop app`, copy a backup's `connect.db` to `data/connect.db` and extract `uploads.tar.gz` into `data/`, then `docker compose start app`.
- **Single app instance**: meeting/lobby/presence state is in memory, so the app runs one worker by design.
- **Uploads** are limited to 25 MB each.
- **Moving old data**: if you have an existing `connect.db` and `uploads/`, put them in `data/` before the first start. Missing columns are added automatically on boot.

## Meeting invites by email

Add guests' emails when scheduling a meeting. Each guest gets a standard calendar invite (`.ics`, METHOD:REQUEST). Gmail, Outlook and Apple Mail show Accept/Decline on it and add it to the guest's calendar. Edits send an update and deleting a meeting sends a cancellation. The email also links to `/invite/<token>`, a page where anyone (no account needed) can accept, decline, or add the meeting to Google, Outlook or Apple Calendar.

To send these emails, put SMTP settings in `.env` and restart the app:

```
SMTP_HOST=smtp.gmail.com      # or smtp.resend.com, smtp.sendgrid.net, ...
SMTP_PORT=587                 # 465 for SSL
SMTP_USER=you@gmail.com
SMTP_PASS=app-password
SMTP_FROM=you@gmail.com       # optional, defaults to SMTP_USER
APP_URL=https://your-domain   # optional, base for links in emails
```

Without SMTP, invites are still created and invitees who have a Connect account see them in their calendar, but no email goes out.

## Joining without an account

Anyone opening a meeting link without being signed in enters an email and a display name and joins as a guest, with no password. Guests go through the waiting room like everyone else and can't use chats, the calendar or trackers. The email isn't verified; the host sees it next to the guest's name in the waiting list. An email that already has an account has to sign in.

## Backgrounds and face centring

In a meeting (More options → Backgrounds and effects) or before joining, people can blur their background, pick a template or add their own image, and turn on "Centre my face". It all runs in the browser with MediaPipe; the model files are served by this app and custom images stay in that browser. The runtime (about 10 MB, 3 MB compressed) is only downloaded when an effect is first used. If an effect can't run, the camera is turned off instead of showing the room.

- Templates are 1280×720 JPEGs in `frontend/src/meet/backgrounds/`, listed in `frontend/src/meet/backgrounds.js`.
- `@mediapipe/tasks-vision` is pinned to 0.10.21. Version 1.x sends usage metrics to Google and asks apps to get users' consent, so don't upgrade it without deciding on that.

## Recording

Anyone in a meeting can record it; the file is saved on their own device. Before recording starts, everyone in the call is told who is recording, a red notice stays at the top until it stops, and people about to join see it too.

## Meeting sounds

The host hears a doorbell when someone is in the waiting room, and a small blip when someone comes in. Everyone hears a short welcome chime when they get into a meeting themselves. The sounds use the speaker picked in Settings, and aren't sent to the call or saved in recordings.
