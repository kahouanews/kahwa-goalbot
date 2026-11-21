# kahwa-goalbot

Source mirror of the Kahwa Sports goalbot — the Cloudflare Worker that posts
match goals, kickoffs and full-times to the Kahwa Sports Facebook page
(FotMob-first, Bluesky feed, per-league big-team gates).

## Live state

- **Live version #146 (`31fd6c29`), deployed 21 Nov 2026 09:49 CET** — One Gate
  leftovers + card fixes G1–G6 (romanised mcGoalKey, scorer ±1-min keys,
  fmClock edges + clock-blind guard, missed-penalty CARD.sub, HT scorers,
  locks). Tests 41/41 new; full-suite baseline FAIL lines byte-identical.
- Cron `* * * * *` (every minute). 55 bindings, DAILY_CAP=200,
  ENABLED/ENABLED2=true.
- Previous live: #145 `8a1ca41f` (21 Nov 2026 03:39 CET, /manual pens fix).

## Deploys

**Deploys are DIRECT from live-sync** — `wrangler deploy --keep-vars` in
`~/workspace/kahwa-project/live-sync/kahwa-goalbot/` on the operator VM.
This repo is the source mirror only. Never deploy from here without the
deploy discipline (backup, flip gate, settings check, sourcemap verification
that `sourcesContent[0]` sha256 equals local `worker.js`).

## Files

- `worker.js` — the deployed source (sha256 `df1be439…`, see `manifest.json`).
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
