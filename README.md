# In-Game Ads

Measures how players see, hear and interact with ads inside games, and reports it to studios and advertisers.
First integration: **Blind Sight** (Unreal Engine), with product placements and interactive TV and radio ads.

```
unreal/Plugins/InGameAds   Unreal plugin: measurement, ad playback, signed event upload   (not compiled yet)
backend/                   Event ingestion API, storage, metric aggregation, ad decisions, management and reporting APIs
dashboard/                 Reporting dashboard (React) for the studio and for advertisers
web-demo/                  Browser ad test room and a playable Blind Sight web slice (Amryn bottle, Kato.8 SLICE video on a TV), JS port of the plugin
assets/amryn/              Amryn label generator, label texture and the bottle model (.glb) for Unreal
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

Open http://127.0.0.1:8787. The browser ad test room is at http://127.0.0.1:8787/demo/ and the playable Blind Sight slice at http://127.0.0.1:8787/demo/game.html. Use **View as** in the filter bar to switch between the studio view and an advertiser's view.
For dashboard development with hot reload, run `npm run dev` in `dashboard/` (port 5173, proxies `/v1` to the backend).

Other commands in `backend/`:

| | |
|---|---|
| `npm test` | API, ingestion and metric tests (node:test) |
| `npm run simulate` | Plays 5 sessions against the running server through the real signed, gzipped HTTP path, like the plugin |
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
