/**
 * Server-side settings and measurement thresholds. The viewability/audibility
 * numbers are the ones in the metrics spec; they are sent to the plugin in
 * GET /v1/config so they can change without a client patch.
 */
export const settings = {
  port: Number(process.env.PORT ?? 8787),
  /** The seeded dev bearer tokens (dev-admin-token, ...). Turn off with ADS_DEV_TOKENS=0 anywhere people sign in for real. */
  devTokens: process.env.ADS_DEV_TOKENS !== '0',
  /** Requests whose X-Ads-Timestamp is further than this from server time are rejected. */
  signatureWindowMs: 5 * 60_000,
  /** client_ts older than this (vs server_ts) is kept but excluded from billing. */
  maxEventAgeMs: 24 * 3_600_000,
  /** client_ts newer than this (vs server_ts) is kept but excluded from billing. */
  maxClockAheadMs: 5 * 60_000,
  maxBatchEvents: 500,
  maxBatchBytes: 1_000_000,
  interactionDedupMs: 2_000,
  /** Advertisers only see rows with at least this many unique players (privacy tab). */
  advertiserMinUniquePlayers: Number(process.env.ADS_MIN_UNIQUE ?? 50),
  /** An exposure with no exposure_ended is closed at the last heartbeat after this long. */
  inferredCloseAfterMs: 30 * 60_000,
  /** Rate card for opportunity estimates on the advertiser report (USD). */
  rateCard: {
    tv: { cpm: 18, unit: 'viewable_impressions' },
    radio: { cpm: 12, unit: 'audible_impressions' },
    placement: { cpm: 10, unit: 'viewable_impressions' },
  } as Record<string, { cpm: number; unit: string }>,
  remote: {
    upload: { interval_s: 20, max_batch_events: 200, max_queue_mb: 20 },
    sampling: { tick_ms: 100, debug_raw_samples_pct: 1.0 },
    viewability: { min_gate_screen_pct: 0.5, min_screen_pct: 1.5, min_unoccluded_pct: 50, max_angle_deg: 55, min_continuous_ms: 1000, video_min_ms: 2000 },
    audibility: { min_volume_db: -30, min_continuous_ms: 2000 },
    interactions: { look_at_min_ms: 500, dedup_ms: 2000 },
  },
};
