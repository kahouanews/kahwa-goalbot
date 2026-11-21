# kahwa-goalbot

Source mirror of the Kahwa Sports goalbot — the Cloudflare Worker that posts
match goals, kickoffs and full-times to the Kahwa Sports Facebook page
(FotMob-first, Bluesky feed, per-league big-team gates).

## Live state

- **Live version #150 (`44766f43`), deployed 21 Nov 2026 ~19:22 CET** — HT dedupe
  radical fix (duplicate Nice-PSG HT 18:09/18:12 — feed + must-cover now share
  the canonical `ev:ht:fm<fmId>` key plus the text key; 30-min TTL). Tests
  25/25 new (test-ht-dedupe) + 29/29 new (test-ht-canonical); dup-goal 49/49, goalbot-fixes 41/41,
  items55-56 53/53, item9 24/24, qadsiah 12/12, egypt-wiring 125/125.
  test-cup-final 91/94 — 3 pre-existing feed-path FT-final dry-run failures,
  identical on pre-change code. Verified: 55 bindings, DAILY_CAP=200,
  ENABLED/ENABLED2=true, ?zstat=1 on=true, sourcemap byte-identical.
- Cron `* * * * *` (every minute). 55 bindings, DAILY_CAP=200,
  ENABLED/ENABLED2=true.
- Previous live: #149 `836fb6e6` (21 Nov 2026 18:55 CET, items 55+56); #148
  `1ca65fe6` (21 Nov 2026 12:05 CET, item-9 card fixes + Qadsiah).

## Deploys

**Deploys are DIRECT from live-sync** — `wrangler deploy --keep-vars` in
`~/workspace/kahwa-project/live-sync/kahwa-goalbot/` on the operator VM.
This repo is the source mirror only. Never deploy from here without the
deploy discipline (backup, flip gate, settings check, sourcemap verification
that `sourcesContent[0]` sha256 equals local `worker.js`).

## Files

- `worker.js` — the deployed source (sha256 `a7fa4f16…`, see `manifest.json`).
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
