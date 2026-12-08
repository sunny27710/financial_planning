# Portfolio Tracker

A self-hosted web app that tracks your stock portfolio in real time and alerts you when:

1. **A stock hits a price target**: above or below a price, as a one-shot or repeating alert.
2. **A covered call pays enough**: a call option on a stock you own has a premium above your threshold, with filters for days to expiry, % out of the money and annualized yield.

The server requires Node.js 18.17 or newer.

## Quick start

```bash
npm ci
npm start
```

Open http://localhost:3000, add your holdings, then set up alerts.

### Loading your holdings

You can add holdings on the page by share count, or by the **dollar amount** you invested. With a dollar amount, the app buys at today's price: shares = amount ÷ price, and that price becomes your cost basis.

To load many at once, copy `portfolio.example.csv` to `portfolio.csv` and list one holding per line (`VOO, 486,178`). On first start, when the app has no holdings yet, it loads them from that file. To reload the file later, delete `data/db.json` and start again. That also clears your alerts.

To try it with simulated prices and option chains (no internet needed):

```bash
npm run demo
```

### Demo with nothing to install

[`demo/portfolio-demo.html`](demo/portfolio-demo.html) is a single file that runs the whole app in your browser with simulated prices. Download it, then double-click it to open. It comes with example holdings and alerts. Use the **Market +3% / −3%** buttons to trigger price alerts, and **Reset demo** to start over. Changes are saved in that browser only. Desktop notifications may not work when the page is opened as a local file.

If you change the app, rebuild the demo with `npm run build:demo`. A test fails if the committed file is out of date.

## Features

**Live portfolio**
- Prices refresh every 15 s by default, and the server pushes them to the browser over Server-Sent Events.
- Shows market value, today's change, total gain/loss, cost basis and weight per position.
- Shows pre-market and after-hours prices when the regular session is closed.

**Price alerts**
- "Rises to or above" / "falls to or below" a target price, with an optional note.
- One-shot alerts turn off after they fire. Repeat alerts re-arm once the price crosses back over the target, so you aren't alerted on every tick.

**Covered-call alerts**
- Use symbol `*` to watch every holding with ≥ 100 shares, or name a single ticker.
- Conditions: minimum premium per share (by **bid**, mid or last), min/max days to expiry, minimum % out of the money and an optional minimum annualized yield.
- The live match table shows yield, annualized yield, open interest, and the total premium you'd collect for the number of contracts your shares cover.
- Each contract is notified at most once per cooldown window (24 h by default).

**Notification channels**
- **In-app**: a toast plus a sound, and a desktop notification once you click *Enable notifications*. These need the page to be open.
- **Phone push (works with the browser closed)**: install the free [ntfy](https://ntfy.sh) app, subscribe to a hard-to-guess topic name, and enter it under *Settings*. The server sends the alerts.
- **Webhook**: a Discord or Slack-compatible incoming webhook URL.

## Household inventory accounts

Open **Household inventory** from the portfolio dashboard or go directly to
`/inventory.html`. Select **Create an account** to sign up with an email address
and a password of at least 12 characters. You can also select **Continue with Google**
when Google sign-in is configured.

Email and password accounts use the email address as a username. Google accounts
are identified by the Google account ID. Using the same address with both methods
creates two distinct accounts. A server restart ends active sessions.

Each new account starts as the head of its own household. Under **Household members**,
select **Create invite link** and share the link privately with the person you want
to add. Each link can be used once and expires after seven days. The recipient opens
the link, signs in or creates an account, and selects **Accept invite**. An account
with existing items or members needs to use a separate account to join.

All members can add and delete items in the shared inventory. An open inventory
refreshes every five seconds while visible and when you return to the page.

### Enable Google sign-in

1. Create a **Web application** OAuth client in Google Cloud and configure its
   consent screen. If the OAuth app is in testing mode, add the intended Google
   accounts as test users.
2. Register `<APP_ORIGIN>/api/auth/google/callback` as an authorized redirect URI,
   for example `http://localhost:3000/api/auth/google/callback` for local use.
3. Set `APP_ORIGIN` to the exact origin you open in the browser. Set
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to the OAuth web client credentials.

The [production setup](#production-deployment) derives `APP_ORIGIN` from your
public hostname. Household users can go directly to `/inventory.html` and use
their own credentials.

### Assign existing inventory items

Items saved before accounts were introduced stay in the database. To give those
items to their owner, have them create an account, then stop the server and back
up the database file. In the JSON file, find the intended account's `id` in
`accounts` and set `householdId` to the head of household's account ID on each
relevant entry in `inventory`. Restart the server to see the assigned items.

### Local debug environment

Run `npm run debug` and open <http://127.0.0.1:3001/inventory.html>. The debug
server listens only on your computer and uses simulated market data. If port
3001 is taken, set `PORT` to another port and use the URL printed at startup.
Debug accounts and items persist in `data/debug-db.json`. To start over, stop
the debug server and delete that file before restarting it.

### Room photo scanning

On the **Household inventory** page, take a photo with a supported mobile browser
or choose an existing photo, then select **Find items**. The detector suggests
names and visible counts for common objects. Use a suggestion to fill in the
item form and review it before saving.

The first scan needs an internet connection to download the TensorFlow.js
libraries and COCO-SSD model. The browser processes the photo locally and only
sends the item details you choose to save to the server.

## Production deployment

Run the app on an always-on server with Docker and Docker Compose. The Compose
setup runs one app instance and keeps its JSON database on a named volume.
Caddy serves HTTPS, redirects HTTP to HTTPS, and renews certificates automatically.
The app's port is private to the Compose network.

Point your domain's DNS at the server and allow inbound TCP ports 80 and 443.
From the project directory on the server, create a `.env` file readable only by
your deployment user:

```dotenv
APP_DOMAIN=inventory.example.com
APP_PASSWORD=replace-with-a-long-random-password
```

Use the hostname alone for `APP_DOMAIN`. To enable Google sign-in, add
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to the same file and register
`https://inventory.example.com/api/auth/google/callback` using your hostname.
Set `FINNHUB_API_KEY` there if you use Finnhub for portfolio quotes.

```bash
docker compose up -d --build --wait
```

Open `https://inventory.example.com/inventory.html` to sign in to the household
inventory. The portfolio at `https://inventory.example.com/` uses HTTP Basic
authentication with any username and the configured `APP_PASSWORD`. A fresh
deployment starts with an empty portfolio.

### Back up and update

Once the app has saved data, back up its database to a protected location off the
server. The file contains account data and may contain notification credentials.

```bash
umask 077
docker compose exec -T app cat /app/data/db.json > backup.json
```

To restore a backup or import an existing installation's `data/db.json`, stop
the app first. Copy the file into the volume before starting the app again.

```bash
docker compose stop app
docker compose run --rm --no-deps -T app sh -c \
  'umask 077 && cat > /app/data/db.json.tmp && mv /app/data/db.json.tmp /app/data/db.json' < backup.json
docker compose up -d --wait
```

To update, back up the database, check out the desired release, and refresh the
images before restarting the stack:

```bash
docker compose pull caddy
docker compose build --pull app
docker compose up -d --wait
```

Keep the same Compose project name so it reuses the existing volumes. Keep a
single app instance because its database and background alert monitor are local
to that instance.

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` to reach it from other devices |
| `APP_PASSWORD` | – | Turns on HTTP basic auth for the portfolio (any username). **Set this if you bind beyond localhost.** |
| `APP_ORIGIN` | – | Exact browser origin for household accounts. Local HTTP works by default on loopback. Set this for Google sign-in or a public HTTPS deployment. |
| `GOOGLE_CLIENT_ID` | – | Google OAuth web client ID |
| `GOOGLE_CLIENT_SECRET` | – | Google OAuth web client secret |
| `DATA_PROVIDER` | `yahoo` | `yahoo` for real data, `mock` for simulated data |
| `DB_FILE` | `data/db.json` | Where accounts, inventory, holdings, alerts and settings are stored |

Polling intervals, the cooldown and the notification channels can be changed in the *Settings* tab.

## Notes

- Market data comes from Yahoo Finance's public endpoints. They are free and need no key, but they are unofficial and can change or rate-limit. Option chains are polled less often (every 5 min by default) for that reason. The provider interface (`getQuotes`, `getCallChain` in `src/providers/`) is small, so you can add a broker or paid feed such as Tradier, Polygon or Schwab.
- Alerts are only checked while the server is running. For 24/7 alerts, run it on an always-on machine (a home server, a Raspberry Pi or a small VPS) and use ntfy for push.
- This is an informational tool, not financial advice. Check quotes with your broker before trading.

## Development

```bash
npm test
```

```
server.js              HTTP server, REST API, SSE stream
src/monitor.js         polling loops, alert evaluation
src/alerts.js          pure alert logic (tested)
src/notifier.js        in-app / ntfy / webhook delivery
src/providers/         yahoo.js (live), mock.js (simulated)
public/                dashboard (vanilla HTML/CSS/JS)
demo/                  standalone browser-only demo (built by scripts/build-demo.mjs)
```
