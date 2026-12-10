# End-round real tables — ARG-16 / ALG-10 (24 Nov 2026)

Real tables the goalbot posts, in the `/render-table` endpoint request format.
Built by recon agent B, 24 Nov 2026 ~14:05 CET. No scores or form letters invented.

## Files

| file | league | round | rows | what it is |
|---|---|---|---|---|
| `arg16.json` | arg.1 | 16 | 15 | Group A — the table the goalbot ACTUALLY posted 24 Nov 10:00 CET (FB post `122114020341518080`) |
| `arg16-group-b.json` | arg.1 | 16 | 15 | Group B — SUPPLEMENT, was NOT posted (old code took `children[0]` only); the table the current live-sync code (children loop) would post |
| `alg10.json` | alg | 10 | 16 | Full table — posted 24 Nov 10:00 CET (FB post `122114020125518080`) |

## Row format

`{rank, team, teamEn, teamAr, teamArVerified, played, W, D, L, GF, GA, GD, pts, form, crestUrl}`
- `team` = the name the card renders: Arabic when verified, else the English source name.
- `teamEn` = ESPN displayName (ARG) / Wikipedia team name (ALG), always exact.
- `teamArVerified` = true only when the Arabic name is verified (see below); false/null means the
  wiring agent must resolve it with the worker's own `resolveNames` chain — never guess.
- `form` = last-5 league form, **OLDEST first** (kit spec-k3: oldest leftmost). `t2Form` stores
  newest-first — the wiring agent must reverse it.
- `zones` = `[{start, end, label}]` (label is extra info; the contract needs start/end only).

## Sources (in order used)

**ARG-16** — (a) ESPN standings API `site.api.espn.com/apis/v2/sports/soccer/arg.1/standings`
fetched 24 Nov, HTTP 200: Group A + Group B, 15 teams each, all played 16. (b) Form computed
from the ESPN team-schedule endpoint per team (Clausura window 2026-07-01..2026-11-08, completed
only) and cross-checked against 4futbol.com/standings/argentina — **0 mismatches in 30 teams**.
(c) Group A Arabic names verbatim from the live FB post caption (post `122114020341518080`).
Zones 1–8 = Round of 16 playoffs: verified by Wikipedia "2026 AFA Liga Profesional de Fútbol"
(format: top eight in each group advance) + 4futbol's `ftb-z-playoff` class on ranks 1–8.
No relegation zone in these tables (relegation is decided by the annual table / promedio).
Crests: ESPN logo hrefs (`a.espncdn.com/i/teamlogos/soccer/500/<id>.png`, spot-checked 200).

**ALG-10** — (a) English Wikipedia "2026–27 Algerian Ligue Professionnelle 1", Sports table
module, source lfp.dz, `update=23 November 2026` — the exact source the goalbot's `tsdb` path
parses (`standingsRun`, worker.js). (b) Cross-checked row-by-row against foot-africa.com and
scoreaxis.com standings — identical on all 16 rows. (c) Arabic names: goalbot dictionary
(`tr()` in worker.js) for all 16, confirmed by the live FB post caption
(post `122114020125518080`). Zones: 1–2 CAF Champions League, 3 CAF Confederation Cup,
14–16 Relegation (foot-africa + scoreaxis agree; 22bet season guide confirms three relegation
spots from 2025/26). Crests: FotMob `image_resources/logo/teamlogo/<id>.png`, ids from the
goalbot's own `FM_BADGE_SEED` in worker.js (all 16 present; spot-checked 200 for 101630,
101633, 319205).

## Contract validation (kit spec-k3 data_contract)

Validated programmatically on build: `played==W+D+L`, `GD==GF-GA`, `pts==3W+D` (no deductions
in either table), `len(form)<=5` with letters only in {W,D,L}, zones in range, 2<=count<=24.
**Result: 0 violations in all three files.**

## Flags / gaps (for the wiring agent)

1. **ALG form is null on every row.** No form source exists in the goalbot ALG path (no ESPN;
   Wikipedia results matrix has no dates; FotMob API returns 404 from this VM). The endpoint
   must render empty form boxes, or the wiring agent must source form elsewhere. Never invent.
2. **ALG played counts are uneven (9 or 10).** Round 10 ended 20 Nov but some teams have 9
   played (postponed matches). `round` = max played = 10, matching the goalbot's `stTableSig`.
3. **ARG Group B: 11 of 15 Arabic names unverified** (`teamAr: null`). Verified only: River Plate
   → ريفر بليت, Racing Club → راسينغ كلوب, Independiente Rivadavia → إنديبندينتي ريفادافيا
   (worker.js dictionary). The rest must go through `resolveNames` at render time.
4. **ARG form vs live `t2Form`:** the live `t2Form` (worker.js:5857) caches `n = res.length`
   over ALL completed events in the ESPN schedule (Apertura + Clausura + playoffs = 33 for
   Instituto) and only trusts form when `n === P` (16) — so for arg.1 it NEVER validates and
   `T.form` has no ARG entries. The form in these JSONs is the correct league-only form; the
   wiring agent must fix/filter `t2Form` for arg.1 (or feed form from this pattern).
5. **As-of date:** 24 Nov 2026. Both tables are the round-16 / round-10 finals as posted that
   morning. Later results (playoffs from 20 Nov, round 11+) are NOT in these files.
