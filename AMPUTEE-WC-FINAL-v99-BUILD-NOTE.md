# Amputee World Cup Final — v99 build note (2026-11-20)

> **Correction — 30 Nov 2026 (verified against live main `a0d04e03`, worker.js 14,658 lines, sha256 `57790b64…`).** The note below is the 20 Nov build record; these statements in it no longer hold (or were wrong when written) and are corrected in place:
> - **SF coverage:** SF has FULL ko+goal+ft coverage since v99 itself (Momo 20 Nov) — `AMPUTEE_WC.rounds.SF = ["ko","goal","ft"]` (worker.js L9691); only QF stays FT-only. The "SF stays FT-only" line below was wrong even on 20 Nov: test-v99 §(e) asserts SF ko+goal post, and test-v98 L41 asserts the same.
> - **Finalists / scores:** the example payloads below (Egypt 2–1 Ghana, Ahmed Ali 23', Kwame Mensah 67' pen) are illustrative shape examples mirroring the test fixtures — they are NOT the real final. Real 2026 Amputee World Cup: semifinalists Ghana, Türkiye, Morocco, Brazil; Ghana beat Egypt 2–0 in the QF; final Sun 22 Nov, Ghana 1–0 Morocco (Opentil 32').
> - **Test renders:** the tests render Egypt/Ghana only; no Ghana/Turkey pairing render exists in test-v99 (no "Turkey" string in the file).
> - **Deployed status:** the v99 build is now in repo main — `manualRound` (worker.js L9693), `manualFtTick` (L9993), the restored `unclaim` `CLAIM_MEM.delete(key)` (L7194). "Live-sync only, no repo, NOT deployed" no longer holds as a repo-state statement (live-worker deploy state not verified here). The v98 coverage report (`AMPUTEE-WC-COVERAGE-REPORT.md`) is not in repo main.
> - **Test-count drift:** the v99 test file has since gained one check (56 `check()` calls now vs 55 on 20 Nov, from the 24/27 Nov edits); the 55/55 figure below is the 20 Nov run.
> - Minor: live `manualRound` returns the raw stripped string for an unknown round; FT-only comes from `manualFtTick`'s `(AMPUTEE_WC.rounds[rn] || ["ft"])` fallback (worker.js L10005), not from the normaliser itself. Behaviour is unchanged.

Follow-up to v98 (AMPUTEE-WC-COVERAGE-REPORT.md). Final is Sun 22 Nov.
`POST /manual` with round `"Final"` (or `"F"`) now produces FULL coverage —
kickoff + goal + FT — through the normal leg chain exactly like
`mustCoverTick`: same raw formats, same `toArabic` text builder, same
`mcPublish` (koPublish legs), same exactly-once `manual:ft:<key>` claim,
same DAILY_CAP accounting. QF stays FT-only; SF has full ko+goal+ft
coverage (Momo 20 Nov — see correction note above).
A Final ko/goal entry is never reported as skipped.

## Files changed (live-sync only, no repo, nothing deployed)

- `kahwa-goalbot/worker.js` (5,432 lines, `node --check` OK) — `manualFtTick`
  generalised to all kinds + new `manualRound()` normaliser (`Final`/`F`,
  `Semi-final`/`SF`, `Quarter-final`/`QF`, unknown → FT-only) + `/manual`
  comment. Plus ONE restored line: `unclaim` again deletes the `CLAIM_MEM`
  entry — the v98 fix was missing from the live-sync file on disk (found
  because v98's own test failed 28/5 without it, 33/0 with it). Without it a
  failed publish's retry stays blocked for the full claim TTL when the DO
  is down.
- `kahwa-goalbot/test-v99-manual-final.mjs` (new) — **55 passed, 0 failed**.
- `kahwa-goalbot/test-v98-manual-ft.mjs` — 1 stale assertion updated (Final
  ko now posts instead of "ko/goal not built yet") + export check updated
  for `manualRound`; **33 passed, 0 failed**.

## Entry schemas (POST /manual, `x-kahwa-key: <QUOTA_KEY>`)

The entries below are illustrative shape examples (they mirror the test
fixtures); the real final was Ghana 1–0 Morocco — see correction note above.

```json
{"list":[
 {"key":"amputee-final-ko-2026-11-22","home":"Egypt","away":"Ghana","comp":"Amputee World Cup","round":"Final","date":"2026-11-22","kind":"ko","status":"KO"},
 {"key":"amputee-final-goal1-2026-11-22","home":"Egypt","away":"Ghana","hs":1,"as":0,"comp":"Amputee World Cup","round":"Final","date":"2026-11-22","kind":"goal","status":"LIVE","player":"Ahmed Ali","min":"23","team":"Egypt"},
 {"key":"amputee-final-goal2-2026-11-22","home":"Egypt","away":"Ghana","hs":1,"as":1,"comp":"Amputee World Cup","round":"Final","date":"2026-11-22","kind":"goal","status":"LIVE","player":"Kwame Mensah","min":"67","team":"Ghana","pen":true},
 {"key":"amputee-final-ft-2026-11-22","home":"Egypt","away":"Ghana","hs":2,"as":1,"comp":"Amputee World Cup","round":"Final","date":"2026-11-22","kind":"ft","status":"FT"}
]}
```

- KO: only `home`/`away` needed; the entry itself is the trigger (write it
  at kickoff). Goal: `player` (+ `min` + `team` = side credited) and
  `hs`/`as` AFTER the goal; `pen:true` for a penalty, `og:true` for an own
  goal (then `team` = the side that benefits). **Each goal needs its OWN
  `key`** — the key is the exactly-once guard. Aliases accepted:
  `scorer` for `player`, `minute` for `min`, `credited` for `team`.
- Incomplete entries are reported as `skip: "incomplete"` (visible, never
  silent). QF ko/goal → `skip: "round allows ft only"` (SF ko/goal post).
- The minute tick publishes within ~1 min. Verify via `GET /manual` +
  `?zstat` + the Sports page. Dry check first: `GET /?dry=1` shows the
  `manual` tick result (read-only).
- Egypt, Ghana, Turkey and Japan are all in the BIG set (worker.js L56–75),
  and so are the real finalists Ghana and Morocco, so the normal text gates
  pass for any Final pairing. (The tests render Egypt/Ghana; the "four
  possible finalists" framing is corrected in the note above — the real
  semifinalists were Ghana, Türkiye, Morocco and Brazil.)

## Tests

- v99: 55/55 — round normalisation; Final ko/goal/ft dry-run (Arabic text,
  no claim, repeatable); pen + OG variants; SF ko+goal post, QF ko+goal
  skipped;
  incomplete/unknown-kind visible skips; live stubbed-Zernio run (ko+goal+ft
  post, 3 claims set, zokday +3, pday +3, second tick all "already posted",
  pday unchanged); duplicate key in one list posts once; legs-off failure
  retryable with no cap burn; goal blocked at DAILY_CAP (retryable).
- v98: 33/33. Full suite: every previously-passing file still passes
  (v75 19/0, v81 12/0, v82 16/0, v84 12/0, v85 9/0, v93 17/0, v94 7/0,
  v95-concacaf 27/0, v96 10/0, v97 46/1, v98 33/0, v99 55/0, china-dup 9/0,
  radical-fixes 9/0). Pre-existing live-data failures UNCHANGED: v86 6/1,
  v87 3/1, v89 13/12, v90 15/4, ft-scorers. (v89/v97 counts differ by one
  from the v98 report; verified by A/B re-run with the unclaim line
  reverted — identical counts, so pre-existing drift, not this change.)

## Behaviour risks (known, out of scope)

- Pre-existing `mcPublish` quirk (untouched, minimal change): if a goal
  re-submitted under a DIFFERENT manual key collides with the second-level
  `ev:` dedupe (same scorer+minute+teams), its manual claim stays held for
  the 30-min claim TTL instead of being released. Harmless in practice —
  the goal already posted once under the first key — but the skip reason
  on later ticks reads "already posted". Mitigation: use one key per goal
  and don't re-submit a posted goal under a new key.
- A goal's `hs`/`as` must be the score AFTER that goal; a wrong score
  posts a wrong scoreline (no source to cross-check — manual path).

## Deploy step left for a tap (NOT done)

From `~/workspace/kahwa-project/live-sync/kahwa-goalbot/`:
`wrangler deploy --keep-vars` — then verify the live version + a dry
`GET /?dry=1` shows the `manual` tick. **Warning (v120 lesson):** verify
runtime via the live version's snapshot + `/breaking-check` `preview`
flag, never the settings endpoint alone; the repo toml still carries
stale flip values — this is a live-sync deploy, not a repo deploy.
