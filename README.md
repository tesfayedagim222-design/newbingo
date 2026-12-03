# DIL BINGO

Multiplayer 75-ball Bingo web application and Telegram Mini App featuring 45-second shared intermissions, deterministic cartellas (`1–300`), automated 3.5-second ball draws, dynamic DERASH prize pool (`80%` payout), PWA installability, and a built-in WebSocket + Telegram Bot server.

## Run Locally

```bash
npm install
npm start
```

Open `http://localhost:3000` in your browser. The server starts cleanly without `TELEGRAM_BOT_TOKEN` or `WEBAPP_URL` configured locally.

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | Optional | HTTP & WebSocket port (defaults to `3000`, set automatically by cloud hosts) |
| `TELEGRAM_BOT_TOKEN` | Optional | Bot token from `@BotFather` to enable `/start`, `/status`, and `/url` bot commands |
| `WEBAPP_URL` | Optional | Public `https://` Mini App URL (auto-detected from `RENDER_EXTERNAL_URL`, `RAILWAY_PUBLIC_DOMAIN`, or forwarded HTTPS headers if omitted) |

---

## Free Cloud Deployment

### Option 1: Render (Free Tier via `render.yaml`)

1. Push this repository to GitHub or GitLab.
2. In the Render dashboard, click **New +** -> **Blueprint** (or **Web Service**) and select your repository.
3. Render automatically reads `render.yaml`:
   - **Runtime**: `node`
   - **Plan**: `free`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/health`
4. Under **Environment**, add `TELEGRAM_BOT_TOKEN` (from `@BotFather`). `WEBAPP_URL` is automatically resolved from Render's `RENDER_EXTERNAL_URL` (or you can set `WEBAPP_URL` explicitly to your `https://<service>.onrender.com` URL).
5. Deploy and verify `https://<your-service>.onrender.com/health` returns `{ "status": "ok", "app": "DIL BINGO" }`.

### Option 2: Railway / Koyeb / Cloud Run (via `Dockerfile` or Node)

1. Push the repository to GitHub (or deploy from CLI).
2. On **Railway**: Click **New Project** -> **Deploy from GitHub repo**. Railway automatically detects either `Dockerfile` (`EXPOSE 3000`, `npm start`) or Node (`npm start`) and provides a public `https://` domain (`RAILWAY_PUBLIC_DOMAIN`).
3. On **Koyeb / Fly.io / Cloud Run**: Deploy using the included `Dockerfile` (`FROM node:20-alpine`, port `3000`) and set `TELEGRAM_BOT_TOKEN` (and optionally `WEBAPP_URL`) in the service environment variables.
4. Set the platform health check path to `/health`.

---

## Link Public HTTPS URL to `@BotFather` (Telegram Mini App)

1. Open `@BotFather` in Telegram and send `/newbot` to create your bot and copy the Bot Token.
2. Paste that token into your cloud host's `TELEGRAM_BOT_TOKEN` environment variable.
3. Wait for your app to deploy and grab your public `https://` URL (or send `/url` to your bot after deployment).
4. In `@BotFather`:
   - Send `/setmenubutton` -> choose your bot -> paste your public `https://` URL -> set button title to `Play DIL BINGO`.
   - Or send `/newapp` -> choose your bot -> follow the prompts and enter your public `https://` URL to create a direct `t.me/<bot>/<app>` Mini App link.
5. Open your bot chat in Telegram and test:
   - `/start` — Replies with `Welcome to DIL BINGO!` and a `▶ Play DIL BINGO` Mini App launch button.
   - `/status` — Replies with the live room phase, timer, player occupancy (`X / 300`), and DERASH prize pool.
   - `/url` — Displays the resolved public Mini App URL.
