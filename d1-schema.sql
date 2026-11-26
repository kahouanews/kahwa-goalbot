-- D1 schema for kahwa-goalbot (D1 as primary state store, PR d1-primary-2026-11-26)
--
-- Applied ONCE at database creation (go-live step 3: wrangler d1 execute
-- --file d1-schema.sql, or POST /d1/database/{uuid}/query) — NEVER by the
-- worker. The worker only reads/writes rows; it never runs DDL.
-- Database (suggested): kahwa-goalbot-db, binding DB (see wrangler.toml).
-- Free tier: 5M rows read/day, 100k rows written/day (account-wide), 500 MB/DB.
--
-- Design notes (sections/migration.md):
--   * One row per claim/goal, never a JSON array (the mcgoalidx: / guard:log
--     arrays are exactly the read-modify-write shapes that lost data).
--   * The key IS the primary key — every hot read is a point lookup by key.
--   * Expiry is a column, not a delete: EVERY read carries
--     `AND expires_at > ?`. A query without it is a bug.
--   * No foreign keys, no triggers — one row + its PK index per write
--     (a write costs at most 2 rows written: table + one index).
--   * Atomic claim = INSERT OR IGNORE on the PK; winner = meta.changes = 1.
--     NO BEGIN/COMMIT (D1 rejects it); batch() is the only multi-statement
--     atomicity, and it is used for DELETE-expired + INSERT pairs.

-- (a) Exactly-once claims: ev:, mcgoal:/mcft:/mcred:/mccorr:/manual:ft: markers,
--     ko:shared:/ko:fire:, pub:. Replaces kc_claim/kc_claims/kc_put for every
--     claim-shaped key. tick:lock stays in the DO (not a KV-cap problem).
CREATE TABLE IF NOT EXISTS claims (
  key         TEXT PRIMARY KEY,          -- full key, e.g. 'ev:<sha16>', 'mcgoal:5989885:32:realmadrid:mbappe'
  value       TEXT NOT NULL DEFAULT '1', -- actor / 'mustcover' / state string
  created_at  INTEGER NOT NULL,          -- unix ms
  expires_at  INTEGER NOT NULL           -- unix ms; 0 = never (never 0 in practice)
);
CREATE INDEX IF NOT EXISTS idx_claims_expires ON claims (expires_at);

-- (b) Posted goals: one row per posted goal. Replaces mcgoalidx:<fmId>
--     (JSON array of [min, teamKey, pk]). The composite PK is the exact triple
--     kc_idxappend deduped on, so INSERT OR IGNORE is the append.
CREATE TABLE IF NOT EXISTS posted_goals (
  fm_id      TEXT NOT NULL,             -- FotMob match id, e.g. '5989885'
  min_raw    TEXT NOT NULL,             -- raw minute string as posted, e.g. '90+4'
  min_true   INTEGER NOT NULL,          -- goalMin(min_raw): 94 — numeric compare
  team_key   TEXT NOT NULL,             -- canonical teamKey, e.g. 'realmadrid'
  pk         TEXT NOT NULL,             -- scorer key: initial+surname, or 'u<hs>-<as>' unnamed
  posted_at  INTEGER NOT NULL,          -- unix ms
  expires_at INTEGER NOT NULL,          -- unix ms, posted_at + 24h
  PRIMARY KEY (fm_id, min_raw, team_key, pk)
);
-- No secondary index: both hot queries are PK-prefix scans on fm_id.

-- (c) Round keys: one row per posted standings round. Replaces
--     st:round:<comp>[:<zone>]:<round> (30d TTL); the settle snapshot
--     st:snap: lives here too (kind='snap') so a standings run is one SELECT.
--     Legacy st:<comp>:<day> keys are NOT backfilled (no round number in the
--     key); the runtime seal check for them stays in KV/DO.
CREATE TABLE IF NOT EXISTS round_posts (
  comp       TEXT NOT NULL,             -- e.g. 'esp.1'
  zone       TEXT NOT NULL DEFAULT '',  -- '' or group index '0'..'5'
  round_no   INTEGER NOT NULL,          -- round number from stTableSig
  kind       TEXT NOT NULL DEFAULT 'round', -- 'round' | 'snap'
  sig        TEXT,                      -- table signature, snap rows only
  settled_at INTEGER,                  -- snapshot time ms, snap rows only
  posted_at  INTEGER NOT NULL,          -- unix ms
  expires_at INTEGER NOT NULL,          -- unix ms, posted_at + 30d (round) / + 7d (snap)
  PRIMARY KEY (comp, zone, round_no, kind)
);

-- (d) Guard log: append-only, one row per line. Replaces the single guard:log
--     JSON array (the read-modify-write that lost batches when two flushes
--     raced). INSERT-only means no race at all; retention is the hourly
--     cleanup (newest 500 lines), not slicing.
CREATE TABLE IF NOT EXISTS guard_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         INTEGER NOT NULL,          -- unix ms
  what       TEXT NOT NULL,             -- e.g. 'goal_retracted', 'd1_fallback', 'd1_recovered'
  text       TEXT NOT NULL,             -- caption / key, sliced to 200 chars
  issues     TEXT NOT NULL DEFAULT '[]' -- JSON array of strings
);
CREATE INDEX IF NOT EXISTS idx_guard_log_ts   ON guard_log (ts);
CREATE INDEX IF NOT EXISTS idx_guard_log_what ON guard_log (what);

-- (e) Must-cover records: one row per match-day record. Replaces
--     mc:<day>:<espnId> (JSON record) and mcday:<day> (JSON array — another
--     read-modify-write). The day listing is SELECT ... WHERE day = ?.
CREATE TABLE IF NOT EXISTS mc_matches (
  day        TEXT NOT NULL,             -- 'YYYYMMDD'
  espn_id    TEXT NOT NULL,             -- ESPN id, e.g. 'fm5989885'
  fm_id      TEXT NOT NULL,             -- FotMob id ('' when ESPN-only)
  payload    TEXT NOT NULL,             -- full JSON record, as today
  expires_at INTEGER NOT NULL,          -- unix ms, KO + 4h (MC_TTL_AFTER_KO)
  PRIMARY KEY (day, espn_id)
);
CREATE INDEX IF NOT EXISTS idx_mc_matches_fm ON mc_matches (fm_id);

-- What stays in KV / DO (NOT in D1): count:/count2:/apcount: monthly counters,
-- zday:/pday:/zokday:/<leg>okday:, kvbw: (read/written by Make, watchdog, other
-- workers — D1 has no external reader); fo:pending, manual:ft list, rev:names,
-- caches (kosb:/tsdb:/crest/t2/luk:), skip flags, quota q24:, sp:plan, last:<actor>.

-- (f) CRB–CSC radical fix (2026-11-26, PR truth-foundation): fixture
--     blocklist, actor trust, posted-fixture records, phantom flags.
--     Applied by the SAME one-time D1 migration as the tables above
--     (the worker never runs DDL). Expiry is a column, not a delete:
--     every read carries AND expires_at > ? — EXCEPT posted_fixtures,
--     whose audit read is created_at > now-24h and whose retention is
--     the 30-day cleanup deleting created_at < now-30d (PR truth-audit).
CREATE TABLE IF NOT EXISTS blocked_fixtures (
  fixture_key TEXT PRIMARY KEY,          -- 'blocked:<fmId>' or 'blocked:<day>:<teamKey(home)>:<teamKey(away)>'
  reason      TEXT NOT NULL,             -- e.g. 'postponed', 'cancelled', 'phantom'
  actor       TEXT,                      -- feed actor that produced the phantom claim
  payload     TEXT,                      -- full JSON {reason, actor, firstSeen, home, away, fmId}
  created_at  INTEGER NOT NULL,          -- unix ms
  expires_at  INTEGER NOT NULL           -- unix ms, created_at + 7 days (TRUTH_BLOCK_TTL)
);
CREATE TABLE IF NOT EXISTS actor_trust (
  actor       TEXT PRIMARY KEY,          -- feed actor name, e.g. 'algeria.goalbot.dev'
  score       INTEGER NOT NULL,          -- starts 100; -25 per truth contradiction, -10 per score contradiction, +1 per 100 confirmed
  streak      INTEGER NOT NULL,          -- consecutive truth-confirmed items since the last decrement
  updated_at  INTEGER NOT NULL,          -- unix ms
  expires_at  INTEGER NOT NULL           -- unix ms, updated_at + 90 days (TRUTH_TRUST_TTL)
);
CREATE TABLE IF NOT EXISTS posted_fixtures (
  fm_id      TEXT NOT NULL,              -- FotMob id, or 'pair:<teamKey(home)>|<teamKey(away)>' when there is none
  day        TEXT NOT NULL,              -- 'YYYYMMDD'
  kind       TEXT NOT NULL,              -- 'ko' | 'goal' | 'ht' | 'ft' | 'red' | 'var' | 'pen' | 'lineup'
  post_id    TEXT,                       -- Facebook post id ('' when the leg returned none — Buffer)
  score      TEXT,                       -- '2-1' at publish time ('' for KO/lineup)
  home       TEXT,
  away       TEXT,
  league     TEXT,
  actor      TEXT,
  via        TEXT,                       -- 'feed' | 'mustcover' | 'detector' | 'manual' | 'outage'
  created_at INTEGER NOT NULL,           -- unix ms
  PRIMARY KEY (fm_id, day, kind)
);
CREATE TABLE IF NOT EXISTS phantom_flags (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  fm_id      TEXT,
  day        TEXT,
  kind       TEXT,
  post_id    TEXT,
  reason     TEXT,                       -- e.g. 'truth_postponed', 'truth_score_mismatch', 'truth_absent'
  payload    TEXT,                       -- full JSON {post, truth, checkedAt}
  created_at INTEGER NOT NULL,           -- unix ms
  expires_at INTEGER NOT NULL            -- unix ms, created_at + 30 days
);
CREATE INDEX IF NOT EXISTS idx_posted_fixtures_day ON posted_fixtures (day);
CREATE INDEX IF NOT EXISTS idx_phantom_flags_day ON phantom_flags (day);
