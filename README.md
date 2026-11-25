# In-Game Ads

Measures how players see, hear and interact with ads inside games, and reports it to studios and advertisers.
First integration: **Blind Sight** (Unreal Engine), with product placements and interactive TV and radio ads.

```
unreal/Plugins/InGameAds   Unreal plugin: measurement, ad playback, signed event upload   (not compiled yet)
backend/                   Event ingestion API, storage, metric aggregation, ad decisions, management and reporting APIs
dashboard/                 Dashboard (React): reporting, the asset library (Assets) and run schedules (Schedule)
tv/tv-player.html          Page the in-game TV loads in its web browser widget: HTML5 video (?src=) or a YouTube playlist (?list=)
assets/amryn/              Amryn label generator, label texture and the bottle model (.glb) for Unreal
assets/kato8/              Kato.8 Studios SLICE video (web encode) and poster, filed in the asset library by the seed
docs/NOTES.md              Decisions, deviations from the product docs, and assumptions
```

## Run it locally

Needs Node 22.5 or later (uses the built-in `node:sqlite`).

```bash
cd dashboard && npm install && npm run build && cd ..
cd backend && npm install
npm run seed       # 14 days of simulated Blind Sight traffic, ~3,600 sessions, ~690k events (about a minute)
npm start          # API and dashboard on http://127.0.0.1:8787
```

Open http://127.0.0.1:8787. Use **View as** in the filter bar to switch between the studio view and an advertiser's view.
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
| `npm run simulate:adtest` | Plays 12 sessions of the Unreal ad test build in Blind Sight's maps (Amryn bottle and Kato.8 TV), for a demo of the **Amryn and Kato.8** page |
| `npm run finalize` | Runs the nightly jobs: close stale exposures, flag invalid traffic, finalize days |
| `npm run seed -- --days 30 --sessions 400` | Bigger dataset |

### Dev credentials (seed data only)

| Who | Token |
|---|---|
| Studio admin | `dev-admin-token` |
| Ad ops | `dev-ops-token` |
| Advertiser (Lumen Audio) | `dev-lumen-token` |

Game builds: `bk_dev_bs121` / `dev-secret-bs121-do-not-ship` (1.2.1, prod), `bk_dev_bs130` / `dev-secret-bs130-do-not-ship` (1.3.0, dev, excluded from reports),
`bk_dev_bs110` (1.1.0, not allowlisted, refused). All advertisers and creatives in the seed are fictional.

## API at a glance

Game-facing (HMAC-signed per build): `GET /v1/config`, `POST /v1/ad-requests`, `POST /v1/events`, `POST /v1/consent`.
Console (bearer token): games, builds, placements (`POST /v1/placements:import`), advertisers, campaigns, line items, creatives, users, audit log,
`POST /v1/reports:query`, `POST /v1/reports:export`, `GET /v1/delivery`, `GET /v1/reports/health`. Event schema: `backend/schemas/events.v1.json`.
