# Build notes: decisions, deviations, assumptions

## Stack: local-first, production-shaped

The architecture doc plans Go services, Kafka, ClickHouse and Postgres. This build runs as **one Node/TypeScript process on SQLite**
so it starts with `npm start` and no infrastructure. It keeps the production shape so the move is a port, not a rewrite:

* Tables and columns mirror the planned schemas: control plane (`games`, `builds`, `placements`, `campaigns`, `line_items`, `creatives`,
  `creative_assignments`, `users`, `audit_log`) is Postgres-shaped; data plane (`events_raw`, `exposures`, `audio_exposures`, `ad_plays`,
  `interactions`, `sessions`, `billable_daily`) is ClickHouse-shaped. The metric SQL in `backend/src/lib/metrics.ts` uses only constructs both support.
* Ingestion (`lib/ingest.ts`) is a pure function from a batch to rows, the same contract a Kafka consumer would have.
* Nightly jobs (`lib/jobs.ts`) are idempotent and can move to a scheduler unchanged.

What would change for production: Kafka between the API and the projections, ClickHouse materialized views instead of upserts, a GeoIP edge for
region, object storage and a CDN for creatives, SSO instead of static tokens.

## Spec additions (all optional fields, so schema_version stays 1)

* `ad_play_id` on exposure, interaction and engagement events, so a TV exposure joins to exactly one ad play.
* `met_audibility` on `audio_exposure_ended`, mirroring `met_viewability`.
* `plugin_ms_avg` on `session_heartbeat`, for the plugin performance budget on the Data quality page.
* `end_reason: play_changed`: a TV visual exposure is split at ad play boundaries so each creative is measured separately.
* `force_creative_id` on an ad-request slot, honoured for dev and staging builds only (QA command `ads.ForceCreative`).

## API deviations

* Campaign actions are `POST /v1/campaigns/{id}/pause` and `/resume` (the doc has `{id}:pause`); same for creative approve/reject.
  `POST /v1/placements:import`, `/v1/reports:query` and `/v1/reports:export` keep the colon form.
* Exports are generated in memory and served from `GET /v1/exports/{id}` (production: signed object-storage URL).

## Assumptions (open questions from the docs)

* Ad interactions never leave the game: no browser opens, so `ad_click` exists in the schema but the plugin never sends it.
* ~~Blind Sight does not limit the player's vision.~~ Corrected 2026-11-24: the Hunter is nearly blind (`SightRadius` 250 cm in the game code).
  The plugin now takes a `VisibilityModifier`; the game's `UBSAdsGameHooks` gives full credit inside the sight radius, fading to none 150 cm beyond it.
  Hiders see normally. Hearing is not limited, so audibility is unchanged for the Hunter.
* Events are queued only after the game reports consent, and nothing is queued without analytics consent.
  Without ad-tracking consent events carry no player ID (counted for impressions, not for reach or frequency).
* Advertiser views show final data only, with a 50-unique-player minimum per row.

## Findings from the ad test room (2026-11-24)

* **Small props rarely pass the viewability rule.** A wine bottle label (8 x 11 cm) seen from 1.5 m covers about 0.1% of the screen,
  below the 0.5% exposure gate and the 1.5% viewable rule, which were set with billboards and TVs in mind. It becomes viewable only when picked up.
  Recommendation: per surface type thresholds (props: for example 0.1% gate, 0.3% viewable), decided with advertisers before selling props on viewable CPM.
* **Alcohol.** Amryn is a wine brand (category IAB8-18). Blind Sight is rated M; alcohol placements need age gating or rating review per market.
  The other seeded placements block alcohol; the Amryn bottle is baked in, so the block does not apply to it.
* **Kato.8 TV ad** (2026-11-24): first the Kato.8 Studios YouTube uploads (replacing the AAGC test campaign), then Terry's SLICE clip as a hosted
  `video/mp4` creative served by URL without a sha256. The plugin now treats such a rendition as external, like YouTube, and the game's TV page plays it
  with `?src=`. Production needs a CDN rendition with a hash so the plugin can cache and verify it.
* **YouTube creatives** are played by YouTube's embedded player, not downloaded (the plugin never touches the files). The ad server returns a
  `video/youtube` rendition with the channel's uploads playlist; the game's player reports each video as an ad play.
  Programmatic here means "served by our ad server on a non-guaranteed line item"; there is no SSP connection yet.

## Known gaps

* The Unreal plugin has not been compiled or run. See `unreal/Plugins/InGameAds/README.md`.
* Upload is built (Assets page) but transcoding is not. The fictional advertisers' seeded creatives still point to placeholder renditions that 404 on the local CDN; the Kato.8 and Amryn files are real.
* ~~No login screen.~~ Sign-in, company accounts and a demo were added on 2026-11-30 (below). Email sending is not connected: invites are links an admin copies.
* Programmatic demand (third-party SSPs) is not connected; the decision engine serves direct-sold and house line items.

## Asset library and run schedules (2026-11-24)

* Terry asked for a filing and CMS system for ad assets and how long they run. Added asset folders, a content-addressed asset store
  (`/cdn/c/<sha256>.<ext>`) and run schedules per creative. The ad server enforces schedules (`scheduleGate` in `lib/assets.ts`).
* Schedules sit on creatives, not line items: the line item keeps the sold flight and goal, a schedule says when one piece of
  creative may run inside it (e.g. the SLICE launch video for four weeks, the YouTube channel for the whole flight).
* Baked-in props (the Amryn bottle) cannot be switched off by the server; their schedule records the sold period and the
  dashboard shows when it ends. Removing the prop after that is a build change.
* Dayparts are UTC for now. Per-player local time needs the client's offset in the ad request.
* No transcoding: uploads keep their bytes. Width, height and duration are read in the browser at upload. Production needs a
  transcode step (H.264 web encode, loudness check) before a file can be approved.
* The browser demo (web-demo/) was removed at Terry's request; the Blind Sight Unreal project is the only game client.

## Amryn and Kato.8 analytics page (2026-11-25)

- Dashboard page **Amryn and Kato.8** (`dashboard/src/pages/AdTest.tsx`, staff only): one card per ad (bottle, SLICE video, YouTube channel),
  viewable impressions by day, how TV plays ended, a per-map table and a live feed of the newest events. It refreshes every 10 s so a playtest
  shows up while it runs. The global Format filter is ignored on this page; Level and date range apply.
- `GET /v1/reports/ad-test` (admin/ops) adds what `/v1/reports:query` cannot: interactions per creative and type, TV play end reasons per
  creative, session count, events in the last hour, and the newest 25 raw events for the two placements.
- Blind Sight's maps (L_Slice01-04, L_Dev) are now in the levels table so the Level filter and map names work for Unreal events.
- `npm run simulate:adtest` plays sample sessions of build bs-adtest-ue-staging-1 in those maps. The TV sends power_on before every play,
  as the real TV does. Sample sessions are mixed with real ones; reseed (`npm run seed`) for a clean slate before a real playtest.

## Labels, run tracker and automatic start and end in the game (2026-11-25)

- **Labels**: `labels` table (name, group, color). `assets.tags` holds label names; a tag that has no label yet is created in group
  "Other". `GET/POST /v1/labels`, `PATCH/DELETE /v1/labels/:id` (rename and delete follow through to every asset). Seeded groups:
  Campaign, Content, Format, Review. Assets page: label filter in the side panel, chips on cards, label picker in the file details,
  "Manage labels" table.
- **Run tracker**: Schedule page shows each ad's booked time in the game (first start to last end of its active schedules), progress,
  days left and the next automatic change; the asset details show the same for one file.
- **Automatic in and out of the game**: `/v1/config` placements now carry `shown`, `shown_until` and `next_shown_at` for baked-in
  (non-swappable) placements, from the schedules that name them, and the config version changes with them. The plugin exposes
  `UAdsSubsystem::IsPlacementShown` and `OnPlacementShownChanged`, checks the switch times every second, and does not measure a
  hidden placement. Blind Sight's `ABSAdProp` hides itself (mesh, collision, interaction) outside its run. Swappable placements (TVs)
  stay; the ad server stops serving their creatives when a schedule ends. Not compiled yet, like the rest of the Unreal code.
- Known gap: on a dedicated server (no ads plugin there) each client hides the prop itself; the server keeps its collision.

## Advertiser report, spend and ROI, streaming partners (2026-11-25)

- **Advertiser report** (`/v1/advertiser-report`, page "Advertiser report"): only the formats an advertiser bought are reported
  (placement: impressions, players reached, interactions, interaction rate; TV: impressions, plays, completion, heard, reach;
  radio: heard, reach, time heard, listened to the end). Below that, "Opportunities to grow" for formats not bought (TV video,
  radio audio) and unsold placements, estimated from the last 30 days and `settings.rateCard`, plus their ads seen on streams.
  Advertiser logins see their own report, final data. New dev logins: `dev-amryn-token`, `dev-kato8-token`.
- **Spend and ROI** (`/v1/finance`): flat deals spread evenly over the flight, CPM deals billed on delivered units up to budget.
  eCPM, cost per interaction, cost per completed view. ROI is modelled: media value = delivered results x benchmark rates
  (editable on the page) and optionally stream impressions; replace with sales data when available.
- **Streaming partners** (`/v1/partners`): tables `partner_creators`, `partner_daily`, `partner_ad_exposure`, filled by
  `src/sim/partners.ts` with fictional creators until Twitch, Kick and YouTube APIs are connected. Advertisers see only their
  ads on stream.
- The seed now also plays ~60 ad test sessions a day (Amryn bottle, Kato.8 TV) so those advertisers have history.

## Player data and privacy (2026-11-25)

Player and audience data: who plays (age band, gender, country and state), how they play (time played, sessions,
last played, time since first session), what they did with each ad object (last seen, last interaction), whether they
have a Twitch, Kick or YouTube account linked and went live, and which friends they played with.

- **Events.** Two new optional event types, still schema_version 1: `player_profile` (age band, age source, gender,
  country, subdivision, language, account platform and creation date, linked streaming accounts, live now, friends
  count) and `party_changed` (salted hashes of the friends in the party). `consent.demographics` is a new optional flag.
- **Tables.** `player_profiles` (one row per pseudonymous player id) and `player_party` (session, player, friend).
  Play time and last played come from `sessions`; last interaction per object from `interactions`.
- **Pseudonymous ids.** The player id is SHA-256(salt + platform account id), made in the game. The backend never sees
  a name, email, account id, IP, city or coordinates. Country comes from the store account; the IP-derived region is
  dropped after lookup, as before.
- **Consent layers.** Nothing player-level without analytics and ad tracking consent (unchanged). Age, gender, country
  and state are stored only with the separate demographics consent; withdrawing it clears them (`POST /v1/consent`).
- **Children (COPPA).** An `under_13` profile is never stored. The server removes the player id from every row of that
  session and marks the session anonymous, so later events stay anonymous too. The plugin stops sending player ids.
- **Rights.** `GET /v1/players/:id/export` (admin; right of access) and `DELETE /v1/players/:id` (admin; erasure).
  The game's "Delete my data" button calls `POST /v1/privacy/erase` (signed). Both are written to the audit log.
  Erasure removes the id; totals keep the anonymous counts.
- **Who sees what.** Admin and ops see player rows (pseudonymous ids only). Advertisers see only aggregates of the
  players their ads reached; every group under 50 players folds into "Smaller groups" and is hidden if still under 50.
  Advertisers never see a player list.
- **Age gates.** `AGE_GATES` in `src/lib/players.ts`: alcohol (IAB8-18, Amryn) needs 18, or 21 in the US, 20 in Japan,
  19 in South Korea; unknown age or country fails closed. `/v1/config` sends the gate per placement; the plugin hides
  the placement for a player who does not pass (`UAdsSubsystem::PassesAgeGate`, wired into `IsPlacementShown`, so
  `ABSAdProp` hides the bottle with no game change). TV and radio decisions filter age-gated line items using
  `player_age_band` and `player_country` in the ad request, which are not stored. The Audience page shows a compliance
  check: viewable impressions of the gated ad by the stored age of the player (under-age should always be 0).
- **Blind Sight needs an age source.** Steam does not share a player's age, so until the game asks for one (an age
  prompt on first launch), the Amryn bottle stays hidden for players of unknown age. Blind Sight's non-shipping
  builds assume an adult tester in the US (`-AdsTestAge=18_20 -AdsTestCountry=DE` to try others; `ads.SetAge` in the
  console). A shipping build needs a real age prompt that calls `SetPlayerProfile`.
- **Sample data.** `src/sim/personas.ts` gives each simulated account a stable fictional profile and friends.

## Player journeys (2026-11-25)

- **Event** `level_started` (level_id; data: from_level_id, load_ms, reason continue/next/retry/back/travel). The plugin
  sends it on every map load (`FCoreUObjectDelegates::PostLoadMapWithWorld`), so maps without ads still appear in
  journeys. Sessions recorded before this fall back to `ad_object_spawned` to find map visits.
- **API** `GET /v1/journeys`: journey map (Sankey: first 5 maps of each session and where sessions end), funnel
  (consenting players: played, second map, saw an ad, interacted, came back another day), most common paths (first four
  maps), and per-map stats (time per visit, retries, start and exit share, ads seen and used). With `advertiser_id`, or
  for an advertiser login, only sessions that saw or heard that advertiser's ads; counts and flow bands under 50 are hidden.
  `GET /v1/journeys/players/:id` (admin/ops): one player's sessions, map by map, with every ad seen, heard, played or used.
- **Privacy**: flows count all sessions without identifying anyone; the funnel and single-player timelines use only
  players who allowed ad tracking. Advertisers never see a single player's journey.
- The simulator now retries a map 14% of the time and steps back 8%, so journeys are not a straight line.

## Design system, company accounts, sign-in, demo, personal dashboards (2026-11-30)

Terry uploaded a design system ("Advertising Backend": Kato.8 pink and the pixel-art octopus) and asked for it to be applied, for
the Kato.8 logo as the default tool icon per company account, for per-user Overview and navigation, and for company accounts with
real sign-in plus a demo anyone can try.

- **Design.** `dashboard/src/styles.css` now starts with the design's tokens (surface, ink, brand, accent, spend, positive, negative,
  space, radius, Inter / JetBrains Mono / Pixelify Sans). The pages' older variable names are aliases, so every page took the new
  look without page edits. KPI values use the pixel `display` style; numbers in tables use the mono `figure` style; primary buttons
  are brand pink with ink text; the active nav item has the brand marker. Not in the design yet, so chosen here: two extra chart
  series colours (violet, amber) and a caution colour for "Ahead"/"Draft". No icon set is chosen in the design; the nav keeps its
  text glyphs. The design's open question on a per-company brand colour was built on 2026-12-08 (see "Company colours from the logo").
- **Company accounts** (`accounts` table, `src/lib/accounts.ts`, `src/routes/accounts.ts`). One platform account, Kato.8, whose
  members are staff (role admin or ops), and one advertiser account per advertiser company, whose members see that advertiser
  only (role advertiser_viewer, the existing advertiser rules: final data, 50-player minimum). A person's `account_role` (admin or
  member) is separate: account admins invite and remove people and set the logo. Kato.8 admins create company accounts and can
  manage any of them. Every account keeps at least one active admin. Existing databases are migrated at start (`ensureAccounts`).
- **Sign-in.** Email and password (scrypt), session tokens of 12 hours stored only as SHA-256, 5 failed attempts per email and
  address lock sign-in for 15 minutes, the same answer whether or not the email exists. Invites are one-time links valid 7 days
  (`/?invite=...`): the person sets a name and password. Removing or disabling someone ends their sessions. Changes go to the audit
  log. The old dev bearer tokens still work for scripts and tests unless `ADS_DEV_TOKENS=0`; production should set that and move
  to SSO (the planned OIDC) behind the same `consoleUser`.
- **Logo.** Per company account, the Kato.8 octopus by default (`dashboard/public/kato8-octopus.png`, rendered pixelated). Admins
  upload PNG, SVG or JPG up to 2 MB and at least 128 x 128 (checked in the browser and on the server from the file's bytes);
  "Restore Kato.8 logo" asks first. It shows in the sidebar, the browser tab (favicon), the sign-in screen at `/?account=<slug>` and
  the settings preview. "Powered by Kato.8" shows under a custom logo, on by default, switchable per account. Logos are served
  from `/v1/accounts/:id/logo` with a sandbox CSP so an uploaded SVG cannot run script.
- **Personal dashboards** (`user_preferences`, `GET|PUT /v1/me/preferences`). Overview: **Customize** shows every widget with a
  drag handle, arrows and Hide, and a tray to add the rest (6 KPIs and 2 cards by default; 9 more KPIs and 3 cards available: by
  format, top placements, top campaigns). Navigation: Settings > Your dashboard (or "Edit menu" in the sidebar) to reorder pages
  and hide them; pages stay in their Reporting or Operations section and hidden pages still open from links. Theme: match the
  computer, light or dark. Saved to the person's sign-in, so it follows them; new widgets or pages appear automatically.
- **Demo.** "Try the demo" on the sign-in screen, as the studio (Demo studio) or as an advertiser (Lumen Audio, with a sample
  custom logo). `npm run seed` writes `data/demo.db`, a copy of the sample data taken before any real playtest data can arrive,
  and the server answers every demo request from that database (tokens start `demo_`), so demo visitors never touch real data.
  The demo is read-only except reports and each visitor's own layout; every visitor gets a fresh demo user (cleared after a day).
  Without `data/demo.db` the button says the demo is not set up. Turn it off with `ADS_DEMO=0`.
- **Privacy.** Unchanged rules (see "Player data and privacy"). Advertiser accounts cannot get staff access whatever an admin
  asks for; the demo's player rows are the simulated personas only.
- Tests: `test/accounts.test.ts` (7 tests: accounts, sign-in and throttle, invites and members, company accounts, branding,
  preferences, demo isolation). 41 tests pass.
- Known gaps: no email sending (invite links are copied by hand), no password reset by email (an admin removes and re-invites),
  no SSO yet, report export headers do not carry the logo yet.

## Amryn and Kato.8 kept apart (2026-11-30)

Terry: "Amryn has nothing to do with Kato.8." The combined **Amryn and Kato.8** page is now two staff pages: **Kato.8 TV ads**
(SLICE video and YouTube channel on the test TV) and **Amryn bottle** (the wine bottle placement), the same `AdTest.tsx` with a
brand switch; neither shows the other's numbers, chart lines, map columns or live events. The Advertiser report no longer opens on
Amryn by default. Amryn stays a separate advertiser with its own company account; nothing links it to the Kato.8 platform account.

## Company colours from the logo (2026-12-08)

Terry asked for a tone and theme tool: after a company uploads its logo, suggest colour tones for the whole company account.

- **Reading the logo** (`src/lib/brandTheme.ts`). The dashboard draws the logo on a 64 px canvas (nearest pixel) and sends the RGBA
  samples, so every format works (JPG, SVG gradients). Without samples the server reads the stored file itself: PNG is decoded with
  node's zlib (8-bit, non-interlaced, palette at 1-8 bits), SVG colours are read from fill, stroke and stop-color. Transparent pixels
  are skipped, colours are grouped, and small groups that are just blends of two bigger colours (anti-aliased edges) are dropped.
- **Suggestions.** Up to four themes, each a full light and dark set of the tokens that carry the brand: surface, surface-raised,
  line, ink, ink-muted, brand, on-brand, accent, accent-soft. Signature (main colour, light wash), Two-tone (second logo colour for
  links, charts and highlights; only when the logo has one at least 30 degrees of hue away), Quiet (neutral grey pages), Bold
  (stronger wash; not offered for black-and-white logos). Status colours (positive, negative, spend, caution) never change.
- **Accessibility.** Every text pair is checked against WCAG 2.2 AA (4.5:1): text and secondary text on page and cards, links and
  highlights on page, cards and their tint, button text on the brand fill. Colours that fail are moved lighter or darker (same hue)
  until they pass, so every suggestion passes in light and dark (tested over random colours). Brand marks against the page (3:1)
  is shown but advisory; the Kato.8 pink itself is under it. The server refuses to save a theme that fails a text check.
- **API.** `POST /v1/accounts/:id/theme/suggestions` (anyone who can see the account, demo included; body `samples` base64 RGBA up to
  128 x 128, optional `primary` hex to build on a picked colour), `PUT /v1/accounts/:id/theme` and `DELETE` (account admins and
  Kato.8 admins; audit logged). Stored as JSON in `accounts.theme` (NULL = Kato.8 colours), returned on the account, on `/v1/me` and
  on the public `/v1/branding`, so the sign-in screen at `/?account=<slug>` uses the company colours too.
- **Dashboard.** Settings > Branding > Company colours: the logo's palette (click a colour to build on it), a card per theme with a
  mini dashboard drawn in its tokens, a light/dark switch, the contrast result with details, "Try on dashboard" (this screen only)
  and "Apply to <company>". A new logo shows the suggestions straight away but does not change the colours by itself.
  `src/companyTheme.ts` writes the theme into a style tag with the same selectors as styles.css, so light, dark and system still work.
- Tests: `test/theme.test.ts` (4 tests). 45 tests; the 3 schedule tests that check the seeded SLICE run fail on dates after its run
  window ended (seed dates are fixed), unrelated to this change.
