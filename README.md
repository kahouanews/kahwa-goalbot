# kahwa-goalbot

Source mirror of the Kahwa Sports goalbot — the Cloudflare Worker that posts
match goals, kickoffs and full-times to the Kahwa Sports Facebook page
(FotMob-first, Bluesky feed, per-league big-team gates).

## Live state

- **Live version #156 (`1d4f922c`), deployed 21 Nov 2026 ~21:43 CET** — code is
  #153 (wrangler, 20:30 CET): API-Football second verifier for EGY_BIG3 goals
  (fail-open — only a proven contradiction drops a goal; cap 8/tick) on top of
  the /health hang fix from #151/#152 (parallel probes, 2.5 s caps; /health now
  0.4–2.6 s, was >12 s). #154/#155/#156 are secret-triggered re-versions
  (code identical to #153); #156's triggering secret put (20:43 CET) left no
  audit-log entry and changed no binding — no functional change. Tests 30/30
  new (test-af-verify); goalbot-fixes 41/41. Verified: live sourcemap
  `sourcesContent[0]` sha256 == local `worker.js` (re-verified 21:37Z).
- Cron `* * * * *` (every minute). 56 bindings, DAILY_CAP=200,
  ENABLED/ENABLED2=true.
- Previous live: #155 `92753ba4` (21 Nov 2026 20:32 CET, `API_FOOTBALL_KEY`
  secret put); #152 `6050da4e` (21 Nov 2026 20:21 CET, /health hang fix,
  2.5 s caps); #151 `799233ee` (20:16 CET, /health 5 s caps); #150
  `44766f43` (21 Nov 2026 19:22 CET, HT dedupe radical fix); #149
  `836fb6e6` (21 Nov 2026 18:55 CET, items 55+56); #148
  `1ca65fe6` (21 Nov 2026 12:05 CET, item-9 card fixes + Qadsiah).

## Deploys

**Deploys are DIRECT from live-sync** — `wrangler deploy --keep-vars` in
`~/workspace/kahwa-project/live-sync/kahwa-goalbot/` on the operator VM.
This repo is the source mirror only. Never deploy from here without the
deploy discipline (backup, flip gate, settings check, sourcemap verification
that `sourcesContent[0]` sha256 equals local `worker.js`).

## Files

- `worker.js` — the deployed source (sha256 `fc965fb3…`, see `manifest.json`).
- `wrangler.toml` — worker config (crons, bindings, compat date).
- `test-*.mjs` — the test suite (run with node).
- `audit-teams.mjs`, `build-fm-seed.mjs`, `build_matrix.mjs` — helpers.
- `manifest.json` — live manifest (version, bindings, source sha256).
- `live-sync.meta.json` — live-sync metadata.
- `kahwa-goalbot-settings.json`, `kahwa-goalbot-schedules.json`,
  `kahwa-goalbot-service.json` — live worker metadata snapshots.

## Rules

- No secrets in this repo — ever. Secrets live in Infisical / Cloudflare only.
- Publishing rules live in the code (big-team gates, Tier B, cup-final rule);
  only the page owner changes them.
