# kahwa-goalbot

Source mirror of the Kahwa Sports goalbot — the Cloudflare Worker that posts
match goals, kickoffs and full-times to the Kahwa Sports Facebook page
(FotMob-first, Bluesky feed, per-league big-team gates).

## Live state

- **Repo head `a8dad490` (main, 10 Dec 2026)** — `worker.js` 17,788 lines,
  1,963,214 bytes, sha256 `d8dcecb4…`. The last snapshotted live version in
  this file is #296 (9 Dec 2026, see Deploy history below); the repo has
  moved 3 commits since that deploy (main `6429cf3b` → `a8dad490`), so the
  #296 block is history, not current live state.
  `manifest.json` in this repo is likewise stale (still live #156, last
  re-derived 30 Nov 2026 22:13 UTC).
- **Publishing STOPPED — `ENABLED=false`, `ENABLED2=true`** (wrangler.toml,
  repo main; live settings agree, /ping `enabled:false` 10 Dec 2026):
  Sports posting stopped 30 Nov 2026 (PR #162). Do not read the older
  "ENABLED/ENABLED2=true" line in the history below as current.
- Cron `* * * * *` (every minute). 61 bindings, DAILY_CAP=200.
  (45 plain vars incl. `D1_PRIMARY`, 11 secrets, 1 KV, 1 DO, 2 services,
  1 D1 — wrangler.toml, repo main; live settings agree.)

## Deploy history

- Live version #296 (`d75451fc`), deployed 9 Dec 2026 14:53:56 UTC —
  FotMob systemic fix, goalbot leg phases 1–4 (main `6429cf3b`): validated
  KV live-constants store + hardened re-derive. Verified at deploy: live
  bundle byte-identical to main `6429cf3b`; /ping 200, gates
  ENABLED=false / ENABLED2=true. Repo main has since advanced 3 commits
  to `a8dad490` (Zernio v2 #429, LOW-5 Omonia #430, LOW-6 Riga #432) —
  NOT deployed. Live version re-verified 10 Dec 2026 (still #296, no
  redeploy since: `list_scripts` modified_on == #296 created_on).
- Live version #163 (`8c8b5f33`), deployed 22 Nov 2026 11:56:52 CET — the
  Algeria Cup patch (E39: `ALG_CUP_RE` + "Algeria Cup", bare-"Cup" from the
  algeria actor only, `LG_MORE` "Algeria Cup" line; deploy before the 3 Dec
  cup start) **plus, by a race, the S4 patch** (E25 Xavi dict — "Xavi" /
  "Xavi Hernández" entries; E23 grouped Arab caption in the FIFA ranking
  post; E13 Shapeless fallback connection id 1bdd42a2… → 156f60a5…, the live
  Sports id). The two fixes landed in one live file because two coordinator
  streams edited live-sync in the same minute with no lock and the deploy
  script had no repo step — see `~/workspace/kahwa-project/
  goalbot-163-mirror-2026-11-22/REPORT.md`. Tests on the exact live file:
  alg-cup 12/12, s4-fixes 14/14, goalbot-fixes 41/41, feed-split 69/69.
  Verified: live bundle sha256 `93a24645…` == local `worker.js`.
- Previous live: #162 (`478abf43`), deployed 22 Nov 2026 09:43:33 CET —
  `SHAPELESS_CONN` var update to the new Sports connection id (PR #3).
- Previous live: #161 (`a107bb20`), deployed 22 Nov 2026 08:33:06 CET —
  the 3rd-place gate fix (3P rounds entry + pre-strip mapping).
- Previous live: #157 (`a7e0fcd5`), deployed 22 Nov 2026 01:31 CET — the
  Real Madrid FT-miss radical fix (code #157, wrangler, 00:31Z): pre-send
  budget sentinel (no more Hermoso "assumed published" phantom), per-item
  try/catch with claim release (no more orphaned claims), P1 ±1 tolerance
  (Espi 85' regression test), fmLgKey fixes (LaLiga, Série A/BRA, EPL short
  names), missed-goal sweep at FT time, magic-byte image validation (corrupt
  monobb `/img/*.jpg` rejected → text-only), stale-drop guard logging.
  Tests 19/0 verify-goal, 11/0 ft-image-fallback, 21/4 v90 (4 pre-existing).
  Verified: live sourcemap `sourcesContent[0]` sha256 == local `worker.js`
  (`a5c18e64…`); /health 200, no new phantom errors. Report:
  `~/workspace/kahwa-project/goalbot-ft-miss-2026-11-21/REPORT.md`.
  Late Real Madrid FT payload prepared but UNPOSTED (Momo's 00:58 CET order).
- Previous live: #156 (`1d4f922c`), deployed 21 Nov 2026 ~21:43 CET — code is
  #153 (wrangler, 20:30 CET): API-Football second verifier for EGY_BIG3 goals
  (fail-open — only a proven contradiction drops a goal; cap 8/tick) on top of
  the /health hang fix from #151/#152 (parallel probes, 2.5 s caps; /health now
  0.4–2.6 s, was >12 s). #154/#155/#156 are secret-triggered re-versions
  (code identical to #153); #156's triggering secret put (20:43 CET) left no
  audit-log entry and changed no binding — no functional change. Tests 30/30
  new (test-af-verify); goalbot-fixes 41/41. Verified: live sourcemap
  `sourcesContent[0]` sha256 == local `worker.js` (re-verified 21:37Z).
- Older live: #155 `92753ba4` (21 Nov 2026 20:32 CET, `API_FOOTBALL_KEY`
  secret put); #152 `6050da4e` (21 Nov 2026 20:21 CET, /health hang fix,
  2.5 s caps); #151 `799233ee` (20:16 CET, /health 5 s caps); #150
  `44766f43` (21 Nov 2026 19:22 CET, HT dedupe radical fix); #149
  `836fb6e6` (21 Nov 2026 18:55 CET, items 55+56); #148
  `1ca65fe6` (21 Nov 2026 12:05 CET, item-9 card fixes + Qadsiah).

## Deploys

**Deploys go ONLY through `../deploy.py --worker kahwa-goalbot` — never raw
`wrangler deploy`, never a one-off deploy script.** The wrapper enforces the
discipline in code: an exclusive per-worker lock (no two agents deploy at
once), a mirror gate (live-sync content must match repo main or a matching
open `mirror/*` PR must exist — otherwise it REFUSES with exit 3), the flips
gate, the deploy, and the live-bundle sha256 + service verification. The
one-off script that deployed #163 without a PR is the reason this rule
exists; ad-hoc deploy scripts are banned. Full record:
`~/workspace/kahwa-project/live-sync/deploy.py` +
`test_deploy_guard.py` (28 checks, incl. the synthetic unmirrored-change
refusal proof).

## Files

- `worker.js` — the deployed source (repo main @ `a8dad490`: 17,788 lines,
  sha256 `d8dcecb4…`; `manifest.json` still records live #156 — stale).
- `wrangler.toml` — worker config (crons, bindings, compat date).
- `test-*.mjs` — the test suite (419 files: 410 root `test-*.mjs` +
  3 `tests/*.mjs` + 6 `contract/*.mjs`, run with node).
- `audit-teams.mjs`, `build-fm-seed.mjs`, `build_matrix.mjs` — helpers.
- `manifest.json` — live manifest (version, bindings, source sha256).
- `live-sync.meta.json` — live-sync metadata.
- `kahwa-goalbot-settings.json`, `kahwa-goalbot-schedules.json`,
  `kahwa-goalbot-service.json` — live worker metadata snapshots.

## Rules

- No secrets in this repo — ever. Secrets live in Infisical / Cloudflare only.
- Publishing rules live in the code (big-team gates, Tier B, cup-final rule);
  only the page owner changes them.
