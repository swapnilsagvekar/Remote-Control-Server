# Remote Control Server (Phase 2)

NestJS + SQLite API and WebSocket signaling for Master → many Hosts.

## Setup

```bash
cd Remote-Control-Server
cp .env.example .env
npm install
npm run start:dev
```

Listens on `0.0.0.0:3000`.

## REST

| Method | Path | Auth |
|--------|------|------|
| POST | `/auth/register` | — |
| POST | `/auth/login` | — |
| POST | `/hosts/register` | — |
| POST | `/hosts/pair` | Master JWT |
| GET | `/hosts` | Master JWT |
| PATCH | `/hosts/:id` | Master JWT |
| DELETE | `/hosts/:id` | Master JWT |
| POST | `/hosts/heartbeat` | Host device token (`Authorization: Bearer …`) |

## WebSocket

- Path: `/ws` (Socket.IO)
- Auth: `auth.token` = Master JWT or Host device token
- Events: `host.online`, `access.updated`, `policy.updated`, `session.*`, `frame`, `input`, `command.stopApps`
- `access.updated` is emitted to `host:{id}` when Master PATCHes that host
- `session.request` checks ownership + `screenShare`; `frame` relays JPEG binary Host → Master for active sessions

## Physical phones

Point Android `BuildConfig.API_BASE_URL` at your PC LAN IP, e.g. `http://192.168.1.10:3000`.

Emulator default in the app is `http://10.0.2.2:3000`.


## Phase 4 — Screen share relay

- Host emits binary `frame` (JPEG); server relays to the Master in the active session.
- Capture on Host: Magisk `screencap -p` → ~480p JPEG @ 5–10 fps (see Android README).


## Phase 5 — Control + policy

- `input` / `command.stopApps` relayed only during an active Master↔Host session
- Hosts store `blockedPackages` (PATCH); Host enforces when `appLock=true`


## Phase 6 — Internet + FCM wake

- Set `SESSION_IDLE_MS` (default 30 min) for idle session end
- Optional FCM: set `FIREBASE_SERVICE_ACCOUNT_PATH` to a Firebase service-account JSON
- Host registers push token via `POST /hosts/fcm-token` (Host Bearer)
- On `session.request`, server emits WS event **and** sends FCM data wake
- Do **not** start/stop cloud VMs from the APK — keep Lightsail/always-on server
- Put HTTPS/WSS in front (Caddy/nginx); point Android release `RC_API_BASE_URL` / `RC_WS_BASE_URL` at that origin


## Phase 7–8 — Audio + unlock

- WS `audio` relays AAC binary Host → Master (active session)
- WS `command.unlock` / `command.wake` Master → Host
- WS `host.status` `{ locked }` Host → Master owner room
- Heartbeat accepts `{ locked }`; list/heartbeat return `locked`
- Unlock credentials stay on Host only — never on server

## Deploy (Oracle Cloud Always Free)

See [`deploy/README.md`](deploy/README.md). Quick start on an Ubuntu VM:

```bash
sudo DOMAIN=rc.yourdomain.com bash deploy/setup-oracle.sh
```

Then set Master/Host **Server URL** to `https://rc.yourdomain.com`.

