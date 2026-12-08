-- Local development schema (SQLite).
-- Control-plane tables mirror the PostgreSQL model and data-plane tables mirror the
-- ClickHouse tables in the product docs (tab 3, "Data model and event schema").
-- Column names match so the SQL in src/lib/metrics.ts ports to ClickHouse with
-- minor dialect changes (countDistinct, toDate, etc.).

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ───────────── Control plane ─────────────

CREATE TABLE IF NOT EXISTS games (
  game_id     TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  engine      TEXT NOT NULL DEFAULT 'unreal',
  age_rating  TEXT,
  status      TEXT NOT NULL DEFAULT 'active',
  player_id_salt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS builds (
  build_id       TEXT PRIMARY KEY,
  game_id        TEXT NOT NULL REFERENCES games(game_id),
  version        TEXT NOT NULL,
  platform       TEXT NOT NULL,
  environment    TEXT NOT NULL CHECK (environment IN ('dev','staging','prod')),
  build_key      TEXT NOT NULL UNIQUE,      -- sent as X-Ads-Key
  signing_secret TEXT NOT NULL,             -- HMAC secret; never returned by the API
  allowlisted    INTEGER NOT NULL DEFAULT 1,
  ads_enabled    INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS levels (
  level_id       TEXT NOT NULL,
  game_id        TEXT NOT NULL REFERENCES games(game_id),
  name           TEXT NOT NULL,
  map_asset_path TEXT,
  PRIMARY KEY (game_id, level_id)
);

CREATE TABLE IF NOT EXISTS placements (
  placement_id       TEXT PRIMARY KEY,          -- readable slug, stable forever
  game_id            TEXT NOT NULL REFERENCES games(game_id),
  level_id           TEXT NOT NULL,
  name               TEXT,
  ad_format          TEXT NOT NULL CHECK (ad_format IN ('placement','tv','radio')),
  surface_type       TEXT NOT NULL DEFAULT 'prop',
  world_size_m       TEXT,                      -- JSON [w,h]
  swappable          INTEGER NOT NULL DEFAULT 0,
  allowed_categories TEXT NOT NULL DEFAULT '[]',
  blocked_categories TEXT NOT NULL DEFAULT '[]',
  floor_cpm          REAL,
  status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','archived')),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS advertisers (
  advertiser_id      TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  category           TEXT,
  contacts           TEXT NOT NULL DEFAULT '[]',
  brand_safety_rules TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS campaigns (
  campaign_id   TEXT PRIMARY KEY,
  advertiser_id TEXT NOT NULL REFERENCES advertisers(advertiser_id),
  name          TEXT NOT NULL,
  start_at      TEXT NOT NULL,
  end_at        TEXT NOT NULL,
  budget        REAL,
  billing_unit  TEXT NOT NULL CHECK (billing_unit IN ('flat','cpm_viewable','cpm_audible')),
  rate          REAL,                      -- CPM or flat fee, for revenue estimates
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','paused','ended'))
);

CREATE TABLE IF NOT EXISTS line_items (
  line_item_id      TEXT PRIMARY KEY,
  campaign_id       TEXT NOT NULL REFERENCES campaigns(campaign_id),
  name              TEXT NOT NULL,
  priority          TEXT NOT NULL CHECK (priority IN ('sponsorship','guaranteed','programmatic','house')),
  ad_format         TEXT NOT NULL CHECK (ad_format IN ('placement','tv','radio')),
  goal_impressions  INTEGER,
  pacing            TEXT NOT NULL DEFAULT 'even' CHECK (pacing IN ('even','asap')),
  freq_cap          INTEGER,               -- per player per day
  targeting         TEXT NOT NULL DEFAULT '{}',
  demand_partner_id TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused'))
);

CREATE TABLE IF NOT EXISTS creatives (
  creative_id   TEXT PRIMARY KEY,
  advertiser_id TEXT NOT NULL REFERENCES advertisers(advertiser_id),
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('image','video','audio','3d')),
  source_uri    TEXT,
  renditions    TEXT NOT NULL DEFAULT '[]',
  loudness_lufs REAL,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','ready','approved','rejected')),
  version       INTEGER NOT NULL DEFAULT 1,
  asset_id      TEXT                    -- the library file this creative was made from (NULL for older creatives)
);

CREATE TABLE IF NOT EXISTS creative_assignments (
  line_item_id TEXT NOT NULL REFERENCES line_items(line_item_id),
  creative_id  TEXT NOT NULL REFERENCES creatives(creative_id),
  weight       INTEGER NOT NULL DEFAULT 1,
  start_at     TEXT,
  end_at       TEXT,
  PRIMARY KEY (line_item_id, creative_id)
);

-- ── Asset library (CMS) ──
-- Folders file assets by advertiser and campaign. A folder with advertiser_id set is visible to that advertiser.
CREATE TABLE IF NOT EXISTS asset_folders (
  folder_id     TEXT PRIMARY KEY,
  parent_id     TEXT REFERENCES asset_folders(folder_id),
  name          TEXT NOT NULL,
  advertiser_id TEXT REFERENCES advertisers(advertiser_id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One file (or link) in the library. Uploaded files are stored once by content hash (storage_key = <sha256>.<ext>).
CREATE TABLE IF NOT EXISTS assets (
  asset_id      TEXT PRIMARY KEY,
  folder_id     TEXT REFERENCES asset_folders(folder_id),
  advertiser_id TEXT REFERENCES advertisers(advertiser_id),
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('video','image','audio','3d','youtube','other')),
  mime          TEXT,
  bytes         INTEGER,
  sha256        TEXT,
  storage_key   TEXT,
  youtube_playlist_id TEXT,
  source_url    TEXT,
  width         INTEGER,
  height        INTEGER,
  duration_ms   INTEGER,
  tags          TEXT NOT NULL DEFAULT '[]',
  notes         TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  uploaded_by   TEXT,
  uploaded_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS assets_folder ON assets (folder_id);
CREATE UNIQUE INDEX IF NOT EXISTS assets_sha ON assets (sha256) WHERE sha256 IS NOT NULL;

-- Labels for the asset library. assets.tags holds label names; every name used there has a row here.
CREATE TABLE IF NOT EXISTS labels (
  label_id    TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  group_name  TEXT NOT NULL DEFAULT 'Other',
  color       TEXT NOT NULL DEFAULT 'gray' CHECK (color IN ('blue','orange','green','purple','teal','red','gray')),
  description TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Run schedules: which creative runs on which placements, from when until when (UTC). A creative that has
-- schedules is served only inside an active window; one without schedules follows its line item's flight.
CREATE TABLE IF NOT EXISTS schedules (
  schedule_id   TEXT PRIMARY KEY,
  creative_id   TEXT NOT NULL REFERENCES creatives(creative_id),
  placement_ids TEXT NOT NULL DEFAULT '[]',   -- empty = every placement the line item targets
  start_at      TEXT NOT NULL,
  end_at        TEXT NOT NULL,
  weight        INTEGER NOT NULL DEFAULT 1,
  daypart       TEXT,                         -- optional {"days":[0..6],"from":"HH:MM","to":"HH:MM"} in UTC
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  note          TEXT,
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS schedules_creative ON schedules (creative_id);

-- Company accounts. One 'platform' account (Kato.8, the studio running the ad tool) whose members are staff
-- (role admin/ops), and one 'advertiser' account per advertiser company whose members see that advertiser only.
-- Accounts with is_demo = 1 exist only in the demo database (data/demo.db), never next to real data.
CREATE TABLE IF NOT EXISTS accounts (
  account_id      TEXT PRIMARY KEY,
  slug            TEXT NOT NULL UNIQUE,          -- sign-in URL: /?account=<slug> shows the company's logo
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('platform','advertiser')),
  advertiser_id   TEXT REFERENCES advertisers(advertiser_id),
  logo            BLOB,                          -- NULL = the Kato.8 octopus (default)
  logo_mime       TEXT,
  logo_sha        TEXT,
  show_powered_by INTEGER NOT NULL DEFAULT 1,     -- "Powered by Kato.8" in the sidebar when a custom logo is set
  theme           TEXT,                          -- company colours (JSON: name, base, light, dark tokens); NULL = Kato.8 colours
  is_demo         INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS users (
  user_id       TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL CHECK (role IN ('admin','ops','advertiser_viewer')),
  advertiser_id TEXT REFERENCES advertisers(advertiser_id),
  api_token     TEXT NOT NULL UNIQUE,     -- local dev stand-in for OIDC bearer tokens ('none:<id>' for people who sign in)
  account_id    TEXT REFERENCES accounts(account_id),
  name          TEXT,
  password_hash TEXT,                     -- scrypt$N$r$p$salt$hash
  account_role  TEXT NOT NULL DEFAULT 'member' CHECK (account_role IN ('admin','member')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','disabled','removed')),
  created_at    TEXT,
  last_login_at TEXT
);

-- Console sign-in sessions. Only a SHA-256 of the token is stored.
CREATE TABLE IF NOT EXISTS console_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS console_sessions_user ON console_sessions (user_id);

CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  account_id TEXT NOT NULL,
  created_by TEXT,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

-- Per-user dashboard preferences: Overview widgets (order, shown), navigation (order, shown), theme.
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id    TEXT PRIMARY KEY,
  prefs      TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  user_id    TEXT,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  action     TEXT NOT NULL,
  diff       TEXT NOT NULL
);

-- Ad decisions (served ads), used for frequency caps, pacing and reconciliation.
CREATE TABLE IF NOT EXISTS ad_decisions (
  ad_request_id TEXT PRIMARY KEY,
  ts            INTEGER NOT NULL,
  day           TEXT NOT NULL,
  session_id    TEXT NOT NULL,
  player_id     TEXT,
  placement_id  TEXT NOT NULL,
  line_item_id  TEXT NOT NULL,
  campaign_id   TEXT NOT NULL,
  creative_id   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_decisions_li_day ON ad_decisions(line_item_id, day);
CREATE INDEX IF NOT EXISTS ix_decisions_player ON ad_decisions(player_id, line_item_id, day);

-- ───────────── Data plane ─────────────

-- Every received event that passed envelope checks (all types). Dedup key: event_id.
CREATE TABLE IF NOT EXISTS events_raw (
  event_id       TEXT PRIMARY KEY,
  event_type     TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  client_ts      INTEGER NOT NULL,
  server_ts      INTEGER NOT NULL,
  day            TEXT NOT NULL,            -- UTC day of client_ts
  batch_id       TEXT NOT NULL,
  session_id     TEXT NOT NULL,
  player_id      TEXT,
  game_id        TEXT NOT NULL,
  build_id       TEXT NOT NULL,
  platform       TEXT NOT NULL,
  region         TEXT,
  level_id       TEXT,
  placement_id   TEXT,
  ad_object_id   TEXT,
  creative_id    TEXT,
  campaign_id    TEXT,
  ad_format      TEXT,
  seq            INTEGER,
  clock_skew     INTEGER NOT NULL DEFAULT 0,
  data           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_raw_type_day ON events_raw(event_type, day);
CREATE INDEX IF NOT EXISTS ix_raw_session ON events_raw(session_id);

CREATE TABLE IF NOT EXISTS events_rejected (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    TEXT,
  batch_id    TEXT,
  event_type  TEXT,
  build_id    TEXT,
  platform    TEXT,
  server_ts   INTEGER NOT NULL,
  day         TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  detail      TEXT,
  payload     TEXT
);
CREATE INDEX IF NOT EXISTS ix_rej_day ON events_rejected(day, reason_code);

-- Shared dimension columns on every fact table:
-- day, game_id, build_id, platform, region, level_id, placement_id, ad_format,
-- creative_id, campaign_id, session_id, player_id

CREATE TABLE IF NOT EXISTS exposures (
  exposure_id          TEXT PRIMARY KEY,
  day TEXT NOT NULL, game_id TEXT NOT NULL, build_id TEXT, platform TEXT NOT NULL, region TEXT,
  level_id TEXT, placement_id TEXT NOT NULL, ad_format TEXT, creative_id TEXT, campaign_id TEXT,
  session_id TEXT NOT NULL, player_id TEXT,
  ad_object_id         TEXT,
  ad_play_id           TEXT,
  started_ts           INTEGER,
  ended_ts             INTEGER,
  duration_ms          INTEGER NOT NULL DEFAULT 0,
  viewable_ms          INTEGER NOT NULL DEFAULT 0,
  met_viewability      INTEGER NOT NULL DEFAULT 0,
  max_screen_share_pct REAL, avg_screen_share_pct REAL, avg_unoccluded_pct REAL,
  min_view_angle_deg   REAL, avg_distance_m REAL,
  video_ms_played      INTEGER,
  end_reason           TEXT,              -- NULL while open; 'inferred' when closed server-side
  clock_skew           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_exp_day ON exposures(day, placement_id);
CREATE INDEX IF NOT EXISTS ix_exp_session ON exposures(session_id);
CREATE INDEX IF NOT EXISTS ix_exp_play ON exposures(ad_play_id);

CREATE TABLE IF NOT EXISTS audio_exposures (
  exposure_id          TEXT PRIMARY KEY,
  day TEXT NOT NULL, game_id TEXT NOT NULL, build_id TEXT, platform TEXT NOT NULL, region TEXT,
  level_id TEXT, placement_id TEXT NOT NULL, ad_format TEXT, creative_id TEXT, campaign_id TEXT,
  session_id TEXT NOT NULL, player_id TEXT,
  ad_object_id         TEXT,
  ad_play_id           TEXT,
  started_ts           INTEGER,
  ended_ts             INTEGER,
  start_volume_db      REAL,
  distance_m           REAL,
  duration_ms          INTEGER NOT NULL DEFAULT 0,
  audible_ms           INTEGER NOT NULL DEFAULT 0,
  met_audibility       INTEGER NOT NULL DEFAULT 0,
  avg_perceived_volume_db REAL,
  was_muted_ms         INTEGER NOT NULL DEFAULT 0,
  competing_audio      INTEGER NOT NULL DEFAULT 0,
  end_reason           TEXT,
  clock_skew           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_aexp_day ON audio_exposures(day, placement_id);
CREATE INDEX IF NOT EXISTS ix_aexp_play ON audio_exposures(ad_play_id);

CREATE TABLE IF NOT EXISTS ad_plays (
  ad_play_id           TEXT PRIMARY KEY,
  day TEXT NOT NULL, game_id TEXT NOT NULL, build_id TEXT, platform TEXT NOT NULL, region TEXT,
  level_id TEXT, placement_id TEXT NOT NULL, ad_format TEXT, creative_id TEXT, campaign_id TEXT,
  session_id TEXT NOT NULL, player_id TEXT,
  ad_object_id         TEXT,
  ad_request_id        TEXT,
  creative_duration_ms INTEGER,
  started_ts           INTEGER,
  ended_ts             INTEGER,
  played_ms            INTEGER,
  end_reason           TEXT,
  clock_skew           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_plays_day ON ad_plays(day, placement_id);

CREATE TABLE IF NOT EXISTS interactions (
  event_id             TEXT PRIMARY KEY,
  day TEXT NOT NULL, game_id TEXT NOT NULL, build_id TEXT, platform TEXT NOT NULL, region TEXT,
  level_id TEXT, placement_id TEXT NOT NULL, ad_format TEXT, creative_id TEXT, campaign_id TEXT,
  session_id TEXT NOT NULL, player_id TEXT,
  kind                 TEXT NOT NULL CHECK (kind IN ('interaction','click','engagement')),
  subtype              TEXT NOT NULL,     -- interaction_type / click_type / engagement_type
  exposure_id          TEXT,
  ad_play_id           TEXT,
  client_ts            INTEGER NOT NULL,
  duration_ms          INTEGER,
  value                REAL,
  deduped              INTEGER NOT NULL DEFAULT 0,  -- 1 = repeat of same type within 2 s; not counted
  clock_skew           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_int_day ON interactions(day, placement_id);
CREATE INDEX IF NOT EXISTS ix_int_exp ON interactions(exposure_id);
CREATE INDEX IF NOT EXISTS ix_int_session ON interactions(session_id, placement_id, subtype);
CREATE INDEX IF NOT EXISTS ix_aexp_session ON audio_exposures(session_id);
CREATE INDEX IF NOT EXISTS ix_plays_session ON ad_plays(session_id);

CREATE TABLE IF NOT EXISTS sessions (
  session_id     TEXT PRIMARY KEY,
  game_id        TEXT NOT NULL,
  build_id       TEXT NOT NULL,
  platform       TEXT NOT NULL,
  region         TEXT,
  player_id      TEXT,
  consent_analytics  INTEGER,
  consent_ad_tracking INTEGER,
  first_ts       INTEGER NOT NULL,
  last_ts        INTEGER NOT NULL,
  last_heartbeat_ts INTEGER,
  heartbeats     INTEGER NOT NULL DEFAULT 0,
  max_seq        INTEGER NOT NULL DEFAULT 0,
  event_count    INTEGER NOT NULL DEFAULT 0,
  fps_sum        REAL NOT NULL DEFAULT 0,
  ivt_flag       TEXT,                    -- NULL, 'ivt_general' or 'ivt_suspect'
  anonymized     INTEGER NOT NULL DEFAULT 0  -- 1 = player id removed for good (under 13); later events stay anonymous
);

CREATE INDEX IF NOT EXISTS ix_sessions_ivt ON sessions(ivt_flag);

-- Frozen daily billing snapshot. Never updated; corrections are new rows with correction_id.
CREATE TABLE IF NOT EXISTS billable_daily (
  day TEXT NOT NULL, game_id TEXT NOT NULL, campaign_id TEXT, creative_id TEXT,
  placement_id TEXT NOT NULL, ad_format TEXT, platform TEXT NOT NULL, region TEXT,
  rendered_impressions INTEGER NOT NULL,
  viewable_impressions INTEGER NOT NULL,
  viewable_ms          INTEGER NOT NULL,
  audible_impressions  INTEGER NOT NULL,
  audible_ms           INTEGER NOT NULL,
  ad_plays             INTEGER NOT NULL,
  interactions         INTEGER NOT NULL,
  correction_id        TEXT,
  finalized_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_billable_day ON billable_daily(day);

CREATE TABLE IF NOT EXISTS finalized_days (
  day          TEXT PRIMARY KEY,
  finalized_at TEXT NOT NULL
);

-- Streaming partnerships (Twitch, Kick, YouTube). Filled with sample data by the seed until the platform APIs are connected.
CREATE TABLE IF NOT EXISTS partner_creators (
  creator_id  TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  platform    TEXT NOT NULL CHECK (platform IN ('twitch','kick','youtube')),
  channel_url TEXT,
  followers   INTEGER NOT NULL DEFAULT 0,
  deal_type   TEXT NOT NULL CHECK (deal_type IN ('sponsored','affiliate','organic')),
  fee_usd     REAL NOT NULL DEFAULT 0,          -- total fee for the deal period
  deal_start  TEXT,
  deal_end    TEXT,
  deliverables TEXT
);
CREATE TABLE IF NOT EXISTS partner_daily (
  day TEXT NOT NULL, creator_id TEXT NOT NULL REFERENCES partner_creators(creator_id), platform TEXT NOT NULL,
  streams INTEGER NOT NULL DEFAULT 0, hours_streamed REAL NOT NULL DEFAULT 0, hours_watched REAL NOT NULL DEFAULT 0,
  avg_viewers REAL NOT NULL DEFAULT 0, peak_viewers INTEGER NOT NULL DEFAULT 0, chat_messages INTEGER NOT NULL DEFAULT 0,
  clips INTEGER NOT NULL DEFAULT 0, new_followers INTEGER NOT NULL DEFAULT 0, vod_views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, creator_id)
);
-- In-game ads seen on stream: seconds an advertiser's ad was on the streamer's screen, times the viewers watching.
CREATE TABLE IF NOT EXISTS partner_ad_exposure (
  day TEXT NOT NULL, creator_id TEXT NOT NULL, platform TEXT NOT NULL, advertiser_id TEXT NOT NULL,
  seconds_on_screen INTEGER NOT NULL DEFAULT 0, stream_impressions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, creator_id, advertiser_id)
);

-- ───────────── Players (pseudonymous) ─────────────
-- One row per player_id (salted hash of the platform account id; the account id itself never reaches the backend).
-- Written only for sessions with analytics and ad tracking consent. Demographic columns stay NULL unless the player
-- also gave demographics consent. Players under 13 are never stored (COPPA). Location is country and state/province
-- only; no city, IP or coordinates. See docs/NOTES.md, "Player data and privacy".
CREATE TABLE IF NOT EXISTS player_profiles (
  player_id        TEXT PRIMARY KEY,
  game_id          TEXT NOT NULL,
  first_seen_ts    INTEGER NOT NULL,
  last_seen_ts     INTEGER NOT NULL,
  account_platform TEXT,                 -- steam, epic, xbox, psn, other
  account_created_ts INTEGER,            -- when the platform account was made (tenure on the platform)
  age_band         TEXT,                 -- 13_17, 18_20, 21_24, 25_34, 35_44, 45_plus, unknown
  age_source       TEXT,                 -- platform (verified by the store account), self_declared, none
  gender           TEXT,                 -- self-declared and optional: female, male, nonbinary, other, undisclosed
  country          TEXT,                 -- ISO 3166-1 alpha-2
  subdivision      TEXT,                 -- ISO 3166-2 suffix (state/province), only where the game asks for it
  language         TEXT,
  linked_streaming TEXT NOT NULL DEFAULT '[]',  -- streaming accounts linked in the game: twitch, kick, youtube
  is_streaming     INTEGER NOT NULL DEFAULT 0,  -- live right now, as of last_stream_check_ts
  streaming_platform TEXT,
  last_stream_check_ts INTEGER,
  last_live_ts     INTEGER,
  friends_count    INTEGER,              -- size of the platform friends list (a number only; no friend ids)
  consent_demographics INTEGER NOT NULL DEFAULT 0,
  updated_ts       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_profiles_seen ON player_profiles(last_seen_ts);

-- Friends a player played with: one row per session and friend in the party. Friend ids are hashed the same way.
CREATE TABLE IF NOT EXISTS player_party (
  session_id TEXT NOT NULL,
  player_id  TEXT NOT NULL,
  friend_id  TEXT NOT NULL,
  ts         INTEGER NOT NULL,
  PRIMARY KEY (session_id, player_id, friend_id)
);
CREATE INDEX IF NOT EXISTS ix_party_player ON player_party(player_id);
CREATE INDEX IF NOT EXISTS ix_party_friend ON player_party(friend_id);

CREATE INDEX IF NOT EXISTS ix_sessions_player ON sessions(player_id);
CREATE INDEX IF NOT EXISTS ix_int_player ON interactions(player_id);
CREATE INDEX IF NOT EXISTS ix_exp_player ON exposures(player_id);
CREATE INDEX IF NOT EXISTS ix_aexp_player ON audio_exposures(player_id);
