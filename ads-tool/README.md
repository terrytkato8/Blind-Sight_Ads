# In-Game Ads

Measures how players see, hear and interact with ads inside games, and reports it to studios and advertisers.
First integration: **Blind Sight** (Unreal Engine), with product placements and interactive TV and radio ads.

```
unreal/Plugins/InGameAds   Unreal plugin: measurement, ad playback, signed event upload   (not compiled yet)
backend/                   Event ingestion API, storage, metric aggregation, ad decisions, management and reporting APIs
dashboard/                 Dashboard (React): reporting, the asset library (Assets) and run schedules (Schedule)
console/                   Kato.8 Ads console (React): campaigns, deals, billing, messaging, approvals; demo on its own, real with the backend (console/README.md)
DEPLOY.md                  Running the server for real: Render/Docker, Stripe, DocuSign, Resend
tv/tv-player.html          Page the in-game TV loads in its web browser widget: HTML5 video (?src=) or a YouTube playlist (?list=)
assets/amryn/              Amryn label generator, label texture and the bottle model (.glb) for Unreal
assets/kato8/              Kato.8 Studios SLICE video (web encode) and poster, filed in the asset library by the seed
docs/NOTES.md              Decisions, deviations from the product docs, and assumptions
```

## Live demo (no server)

`demo/` is a static copy of the dashboard on recorded sample data: open it on any static host and pick "Explore as the
studio" or "Explore as an advertiser". Deploy with `npx vercel demo --prod` from this folder, or GitHub Pages.
How it is built and refreshed: `tools/static-demo/README.md`.

## Run it locally

Needs Node 22.5 or later (uses the built-in `node:sqlite`).

```bash
cd dashboard && npm install && npm run build && cd ..
cd backend && npm install
npm run seed       # 14 days of simulated Blind Sight traffic (about a minute), plus data/demo.db for the demo
npm start          # API and dashboard on http://127.0.0.1:8787
```

Open http://127.0.0.1:8787 and sign in (seeded sign-ins below), or choose **Try the demo** on the sign-in screen to look around as
the studio or as an advertiser with sample data. A company's own sign-in link is `/?account=<slug>` (shows its logo).
For dashboard development with hot reload, run `npm run dev` in `dashboard/` (port 5173, proxies `/v1`, `/cdn` and `/tv` to the backend).

The game itself is the Blind Sight Unreal project: the ads branch adds this plugin and spawns the Amryn bottle and the Kato.8 TV
into its maps (see `AdTest/README.md` in that project).

## Asset library and run schedules (CMS)

* **Assets** (dashboard): folders per advertiser and campaign; upload videos, images, audio and .glb models (drag and drop), or add a
  YouTube playlist or channel. Files are stored once by SHA-256 under `backend/data/assets` (`ADS_ASSET_DIR`) and served at
  `/cdn/c/<sha256>.<ext>` with range requests; production puts the same keys in object storage behind a CDN. Each file shows whether
  it runs now and until when; **Add to rotation** turns it into an approved creative in a line item.
* **Schedule** (dashboard): a timeline of what runs on which placement, from when to when, and a form to add or change a run
  (dates, placements, weight, optional UTC days and hours, note). The ad server serves a creative that has schedules only inside an
  active, matching window, with that window's weight; a creative with no schedule follows its campaign flight. When every creative of
  a line item is outside its schedule, the line item drops out and lower priorities fill the slot.
* API: `/v1/asset-folders`, `/v1/assets` (raw-body upload, metadata in the query string), `/v1/assets:link`, `/v1/assets/:id/creative`,
  `/v1/schedules`. Staff can change things; an advertiser sees their own files and schedules. Every change goes to the audit log.

Other commands in `backend/`:

| | |
|---|---|
| `npm test` | API, ingestion and metric tests (node:test) |
| `npm run simulate` | Plays 5 sessions against the running server through the real signed, gzipped HTTP path, like the plugin |
| `npm run simulate:adtest` | Plays 12 sessions of the Unreal ad test build in Blind Sight's maps (Amryn bottle and Kato.8 TV), for a demo of the **Kato.8 TV ads** and **Amryn bottle** pages |
| `npm run finalize` | Runs the nightly jobs: close stale exposures, flag invalid traffic, finalize days |
| `npm run seed -- --days 30 --sessions 400` | Bigger dataset |

### Dev credentials (seed data only)

Every seeded sign-in uses the password `kato8-dev-password`. The bearer tokens still work for scripts and tests
(turn them off with `ADS_DEV_TOKENS=0`).

| Who | Company account | Email | Token |
|---|---|---|---|
| Studio admin (account admin) | Kato.8 (platform) | `admin@studio.local` | `dev-admin-token` |
| Ad ops | Kato.8 (platform) | `ops@studio.local` | `dev-ops-token` |
| Advertiser (account admin) | Lumen Audio | `buyer@lumen.example` | `dev-lumen-token` |
| Advertiser (account admin) | Amryn | `marketing@amryn.example` | `dev-amryn-token` |
| Advertiser (account admin) | Kato.8 Studios | `ads@kato8.example` | `dev-kato8-token` |

Game builds: `bk_dev_bs121` / `dev-secret-bs121-do-not-ship` (1.2.1, prod), `bk_dev_bs130` / `dev-secret-bs130-do-not-ship` (1.3.0, dev, excluded from reports),
`bk_dev_bs110` (1.1.0, not allowlisted, refused). All advertisers and creatives in the seed are fictional.

## API at a glance

Game-facing (HMAC-signed per build): `GET /v1/config`, `POST /v1/ad-requests`, `POST /v1/events`, `POST /v1/consent`.
Sign-in and accounts: `POST /v1/auth/login`, `/v1/auth/logout`, `/v1/auth/demo`, `GET|POST /v1/auth/invite`, `GET /v1/me`,
`GET|PUT /v1/me/preferences`, `/v1/accounts` (company accounts, members, logo, company colours). See `docs/NOTES.md`.
Console (bearer token): games, builds, placements (`POST /v1/placements:import`), advertisers, campaigns, line items, creatives, users, audit log,
`POST /v1/reports:query`, `POST /v1/reports:export`, `GET /v1/delivery`, `GET /v1/reports/health`. Event schema: `backend/schemas/events.v1.json`.
