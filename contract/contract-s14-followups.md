# CONTRACT.md §14 follow-ups — record — 10 Dec 2026

- **Repo:** `kahouanews/kahwa-goalbot` — `CONTRACT.md` (frozen v1, 381 lines, exactly ONE commit ever: `4f4d9a5c`, 30 Nov 2026 — re-verified live).
- **Base:** goalbot main `01f5f14b` (after the go02 README merge #433; `worker.js` byte-identical to `a8dad490`, sha256 `d8dcecb4…`, 17,788 lines).
- **Rule honoured throughout:** §12 rule 1 — ONLY THE OWNER MERGES a CONTRACT.md amendment. **One PR opened (#434, item 1) and NOT merged; items 2/4/5 were implemented INTO PR #434 as sequential commits (see §0 below); items 3 and 6(b) are BLOCKED on trio/owner.** Nothing merged, no deploy, no gate/secret/schedule change, nothing deleted. PR #427 untouched.
- **Work dir:** `contract-s14/` in the round dir (scripts, evidence JSONs, `suite-mirror/` + `suite-item{N}/` API-mirror trees, `drafts/`).

## 0. Current state — 10 Dec 2026 (PR #434)

- PR #434 holds §14 items 1+2+4+5 (head `44b84c5b` when items 2/4/5 landed, base `01f5f14b`): item 1 (`bdc4a1ad`), item 2 (`bef10c52`), item 4 (`43859330`), item 5 (`44b84c5b`). **NOT merged — owner only (§12 rule 1).**
- Items 3 and 6(b) remain BLOCKED on trio/owner, as do new OPEN-28 (item-5 split) and the `"make_failed"` ruling (item-4 draft).
- This file is the §14 follow-ups record, committed into the repo as `contract/contract-s14-followups.md` by the 10 Dec 2026 follow-up amendment in PR #434 — it closes the dangling pointer the three `contract/` test files cite (`test-contract-meta-`, `test-contract-static-`, `test-contract-remainder-static-2026-12-01.mjs`, all in `contract/`, so the bare filename resolves in their own directory). Its status table below is updated to this state; the evidence sections are unchanged.
- The C-DO-01 drift flagged in "Other findings" is fixed in the same amendment (26 ops, not 25; new count-pin test `contract/test-contract-do-count-2026-12-10.mjs`).
- The `drafts/item{N}.patch` files this record cites were applied into PR #434; the `drafts/` directory lives outside the repo (round workdir) and is not committed.

## Status table

| §14 # | Item | Status | Output |
|---|---|---|---|
| 1 | Re-run extractor on kahwa-worker `785a5895` | **PR OPENED #434 — NOT merged** | [PR #434](https://github.com/kahouanews/kahwa-goalbot/pull/434), branch `contract-s14-item1-open00`, commit `bdc4a1ad`, base `01f5f14b`; closes OPEN-00 |
| 2 | Fix evKey section; add `goalEvKey`, `evClaimTtl`, `claimMinKeys`, `koDropMark` | **IMPLEMENTED in PR #434** — commit `bef10c52` (10 Dec 2026) | Closes OPEN-09/10/11/13; new clauses C-EVK-08/09, C-TTL-04/05, C-MIN-06, C-KO-07 |
| 3 | Extract KO seal function(s) around L844 | **BLOCKED — trio verdict** | Not done; evidence + the exact trio question recorded below |
| 4 | Extract every `return "<outcome>"` site + `bufferPost` leg order | **IMPLEMENTED in PR #434** — commit `43859330` (10 Dec 2026) | Closes OPEN-15/16/17; new clauses C-PUB-11..15; amends C-PUB-01 |
| 5 | Dump `sqlite_master` from live D1 (read-only) | **IMPLEMENTED in PR #434** — commit `44b84c5b` (10 Dec 2026) | Closes OPEN-01 (schema half) + OPEN-02; splits call-site half into new OPEN-28; new clauses C-D1-07/08/09 |
| 6(a) | Run the contract suite at head | **DONE — GREEN** | 6 files, 385 passed, 0 failed at head `01f5f14b` (see §6) |
| 6(b) | 6 banked trio-owned clauses | **BLOCKED — trio/owner** | Unchanged: C-D1-06, C-INV-07, C-KO-05, C-DO-04, C-GATE-04, C-GATE-08 |

**Application order for the drafts (sequential, verified):** base `CONTRACT.md` @ `01f5f14b` → `item1.patch` (PR #434) → `item2.patch` → `item4.patch` → `item5.patch`. Verified with `git apply --check` + `git apply` in order in `drafts/apply-check/` — all four apply cleanly, final file == `drafts/item5.md`. Each draft also carries its new/changed test + evidence files (see per-item sections); the meta-test COVERED manifest grows cumulatively (81/87 → 87/93 → 92/98 → 95/101). The drafts have since been applied into PR #434 as sequential commits (`bef10c52` → `43859330` → `44b84c5b`); the PR head now carries the full sequential state (10 test files, 505 passed, 0 failed).

**Full sequential state verified green:** mirror `suite-item5/` (CONTRACT.md = `drafts/item5.md` + all new files): **10 test files, 505 passed, 0 failed**; meta coverage 95/101, uncovered = only the 6 banked trio-owned clauses. This is also the state of PR #434's head (`44b84c5b`).

## 1. Item 1 — OPEN-00 — PR #434 (opened, NOT merged)

- **Evidence re-run at exactly `785a5895`:** kahwa-worker commit `785a589518ac8a8ec3839480f5e060153f5e8633` (29 Nov 2026, "fix(mancity-gate-v2)… (#93)"), `worker.js` 882,171 B / sha256 `32bd9b34…` / 12,558 lines. Probes (`step4_item1.py`, `item1-785a5895-extract.json`): 0 `env.DB` refs, 0 D1 helpers, 0 `CREATE TABLE`, 0 `INSERT INTO`, 0 `"d1: no binding"`, 0 `op:` literals, 0 `kc_`/`sp_` names, 0 occurrences of each of the 10 goalbot outcome strings, 0 `evKey` definitions/mentions, 0 `claimOnce`/`claimHeld`. Claim fns on `env.KAHWA_STATE`: `budgetClaim` L6829, `budgetRefund` L6835, `claimBreakingEvent` L9254, `claimStoryEvent` L9724. Wrangler at `785a5895`: no `d1_databases`, no `durable_objects`, KV id `a9a763a6…` only.
- **Agreement with appendix B** (kahwa-worker `c53819f2`, from `d33a1874`): same findings in substance. Two differences recorded in the clauses: (a) appendix B's `op: "claim"` / `op: "refund"` log-detail strings (d33a1874 L7453/L7459) are NOT present at `785a5895` — added 29 Nov–1 Dec; (b) the probe-marker constants exist at both SHAs (`kahwa:hermoso_probe_done` / `kahwa:shapeless_probe_done`, L7043–L7044 at `785a5895`). Probe nuance: the `FROM <table>` probe returns one false positive, the English word "THE" in a prose comment (L2745) — no real table reference.
- **PR contents (4 files at opening; 9 files after items 2/4/5 landed in the same PR):** `CONTRACT.md` (header + §1 scope row + new §1.1 with C-WKR-01..05 + OPEN-00 row removed + Summary counts 27→26 OPEN, 74→87 clauses + the Summary's KO-seal citation "(OPEN-10)" corrected to OPEN-14), `contract/worker-785a5895-evidence.json` (new), `contract/test-contract-worker-2026-12-10.mjs` (new, 25 assertions), `contract/test-contract-meta-2026-12-01.mjs` (COVERED +5 → 81/87). Items 2/4/5 added 3 new tests + 1 evidence JSON and modified the meta/static/worker tests (see §0).
- **Verified in mirror `suite-item1/`:** 7 files, **410 passed, 0 failed**.
- **PR state at record time:** #434 open, mergeable true, head `bdc4a1ad`, base `01f5f14b`. **NOT merged — owner only (§12 rule 1).** (Head has since advanced to `44b84c5b` with items 2/4/5; still NOT merged — owner only.)

## 2. Item 2 — OPEN-09/10/11/13 — IMPLEMENTED in PR #434 (`bef10c52`)

- **Evidence check (strong):** every Appendix A code block cited here (§§A.1–A.7: evKey, goalEvKey/goalEvKeyOld, claimGoalScoreKey, evClaimTtl, KO_SHARED_TTL, claimMinKeys, koDropKey/koDropMark/koDroppedFor, gate #2, d1db helpers, postFixtureRecord) is **byte-identical at live main `01f5f14b`** (substring containment check over all 21 appendix blocks; only blocks 12/17/20 — fixtureTruth, koPublish, kickoffTick, all item-3 territory — drifted).
- **Current-head line numbers (worker.js @ `01f5f14b`):** evKey L8829, goalEvKey L9965, goalEvKeyOld L9966, claimGoalScoreKey L9968, evClaimTtl L8679, KO_SHARED_TTL L9964, claimMinKeys L8878, koDropKey L2945, koDropMark L2949, koDroppedFor L2952, gate #2 (`ko_missing` hold) L6924–L6927 in `run__0` (L6430).
- **New clauses:** C-EVK-08 (evKey formats + "strips +" 90+4 → 90p4), C-EVK-09 (canonical score key `ev:goal:fm<id>:<H>-<A>`, old minute key read-only, claim value `"actor:minute"`, VAR rule appendix-cited), C-TTL-04 (evClaimTtl returns SECONDS; else-branch 30 min incl. unknown kinds), C-TTL-05 (`ko:shared:` 6h via `KO_SHARED_TTL`), C-MIN-06 (claimMinKeys return contract: keys / [] / null-on-dup, nameless {gm-1,gm,gm+1}, named {gm,gm-1} + alias-last owner rule), C-KO-07 (koDropKey sorted pair on the COMPACT `ymd()` day `YYYYMMDD`; koDropMark 6h TTL 21600; koDroppedFor today+yesterday; gate #2).
- **Probe corrections made while drafting:** (a) `goalEvKeyOld("7000006", "80'")` returns `ev:goal:fm7000006:0` — `goalMin` does not parse the quote form; the test uses numeric minutes. (b) `koDroppedFor` takes the COMPACT day — a dashed `YYYY-MM-DD` day makes `ymdShift` throw inside its try/catch and it returns false; the test uses compact days (same-day true, next-day true, other-fixture false). (c) `claimMinKeys` needs `في الدقيقة N` in the first line + 2 `🔸` lines to find a minute; probed: nameless 3 keys, identical re-fire null, 1′-off re-report null, named 3 keys, same-scorer re-fire null.
- **Draft files:** `drafts/item2.patch` (CONTRACT.md: §4.1/§4.3/§4.4/§5.1 clauses + §13 rows removed + counts 87→93, 26→22 OPEN), `drafts/item2/test-contract-evkey-2026-12-10.mjs` (new, **31 passed, 0 failed** in mirror), `drafts/item2/test-contract-meta-2026-12-01.mjs` (COVERED +6 → 87/93).
- **Owed, noted in the draft (not blocking):** a D1-stubbed test for the claimGoalScoreKey VAR-collision `:b` matrix and the claimMinKeys alias-holder branches (both appendix-cited in the clauses).
- **Verified in mirror `suite-item2/`:** 8 files, **441 passed, 0 failed**.

## 3. Item 3 — OPEN-14 — BLOCKED (trio verdict required)

- **Not done, per the task.** Evidence state (Appendix A §A.10, verified): the premise is WRONG — L844 (now L1019) is a `d1Backfill` comment about legacy `st:<comp>:<day>` keys ("the runtime seal check for them stays as-is"), NOT KO sealing. No KO seal-source order exists in the evidence. Appendix A documents the KO decision chain instead (`kickoffTick` detector, `verifyFeedKo` → `fixtureTruth`, `koDecide`/`koGatePass`, `ko:claim:`/`ko:shared:`/`ko:fm:` claims).
- **Drift note:** three appendix-A §A.10 blocks (fixtureTruth, koPublish, kickoffTick) are NO LONGER byte-identical at `01f5f14b` — the KO chain moved since `e2293280`. Any trio verdict must be taken against current head, not the appendix text.
- **Trio question (exact, for the owner to fire):** is the KO decision chain (as documented in §A.10) the answer to OPEN-14, or does OPEN-14 need a verdict on what "seal" should mean for KO — and if the latter, what is the seal-source order (functions, ordered sources, each source's absence/disagreement → hold/drop/fail-open)? Until answered, §5.2 stays as the OPEN-14 text and no KO-sealing change may land (§12 rule 4).

## 4. Item 4 — OPEN-15/16/17 — IMPLEMENTED in PR #434 (`43859330`)

- **Extraction (`item4-outcome-sites.json`, `item4-all-occurrences.json`, `item4-pass2.txt`):** 126 outcome-literal occurrences in `worker.js` @ `01f5f14b`; 11 direct `return "<outcome>"` sites.
- **Findings:**
  - `bufferPost` (L8929–L8978) pre-chain returns, in order: `"plan_block"` L8932 (unplanned story; `spbypass` KV note, no claim taken), `"guard_block"` L8934 (guard log `"blocked"`), `"dup_block"` L8947 (`pub:` held; guard log `"dup_publish"`), `"quota_skip"` L8951 (`publishGate` no type; `pub:` released by `finally` L8977).
  - Leg order: story `[["zernio", zernioPost], ["buffer", bufferPost0]]`; post `[["buffer", bufferPost0], ["zernio", zernioPost], ["woop", woopPost], ["hermoso", hermosoPost], ["shapeless", shapelessPost]]`. Cooling (`cool:<name>`) → end; `force_pub` → front. ONLY `"budget"` short-circuits (L8969); all other leg failures fall through. Returns `true` | `false` | `"budget"`.
  - Legs return `"budget"` on pre-send error: woopPost L8018, zernioPost L8655, zernioPostV2 L8334/L8389, hermosoPost L9134, shapelessPost L9066, bufferPost0 L9244.
  - `"dup"` only from `foPost` (L6297 `fo:` held → `"failover_dup_claim"`; L6302 `dup_block` → `"failover_dup_block"`, never retried, `fo:` NOT released) and `publishAlbum` L16519; `foPost` maps `"guard_block"` → `"blocked"` (dropped, L6303).
  - `"ap_failed"` / `"make_cap"` / `"disabled"` are `via:`/`why:` objects, never bare strings: koPublish L10586/L10592/L10569, send2 L13429/L13414. All three sit in the caller failure sets (kickoffTick L10908, mcPublish L13338): `capUndo` + unclaim → retried.
  - OPEN-17 answered YES: both handoffs go through the SAME `makeAccept(env, url, payload)` (L6273) — AP = `AP_WEBHOOK`, Make = `MAKE_WEBHOOK`; `feed:ap_accepted` (L7118) / `feed:make_accepted` (L7128) are the `posted_fixtures` `via` for 2xx-only handoffs (consumed, not counted posted, claims stay held).
  - **C-PUB-01 correction:** `"guard"` is NEVER returned by any leg (only guard-log internals: `issues: ["guard"]`, `"guard_overflow"`, `"guard_flush_timeout"`). The frozen set is 9 returned outcomes, not 10. **KNOWN EXTRA (owner/trio to rule, flagged in the draft, NOT silently added):** `"make_failed"` is a live `via` value from `koPublish` (L10598, Make webhook refused) compared in the caller failure sets — outside the frozen set.
- **Probes:** `plan_block` (unplanned story) and `dup_block` (pre-claimed `pub:` via `dedupKey`) and `"budget"` (fetch throwing a pre-send error, with `BUFFER_ON`/`BUFFER_KEY` set — without them the legs return `false` before any fetch) all confirmed behaviourally.
- **Draft files:** `drafts/item4.patch` (CONTRACT.md: §6.1 C-PUB-01 amended + §6.3 rewritten as C-PUB-11..15 + §13 rows removed + counts 93→98, 22→19 OPEN), `drafts/item4/test-contract-pub-outcomes-2026-12-10.mjs` (new, **39 passed, 0 failed**), `drafts/item4/test-contract-static-2026-12-01.mjs` (C-PUB-01 presence-only assertion replaced by the return/via/why check), `drafts/item4/test-contract-meta-2026-12-01.mjs` (COVERED +5 → 92/98).
- **Verified in mirror `suite-item4/`:** 9 files, **481 passed, 0 failed**.

## 5. Item 5 — OPEN-01/02 — IMPLEMENTED in PR #434 (`44b84c5b`)

- **Live D1 dump (read-only, Cloudflare D1 query API via `cf_api.py`):** database `kahwa-goalbot-db` (`ea31a991-fb9f-4f88-bb3f-829b8488d0fe`), 9 contract tables + internal `_cf_KV` + `sqlite_sequence`, file 3,526,656 B, region WNAM. `d1-sqlite-master.json` (24 rows) + `d1-pragma.json` (per-table columns/indexes), dumped 2026-12-10T12:26:50Z. Schemas (full CREATE TABLE texts in `drafts/item5/d1-schema-2026-12-10.json`):
  - `actor_trust` PK actor (5 cols); `blocked_fixtures` PK fixture_key (6); `claims` PK key, `value` DEFAULT '1' (4), idx_claims_expires; `guard_log` PK id AUTOINCREMENT (5), `issues` DEFAULT '[]', idx_guard_log_ts + idx_guard_log_what; `mc_matches` PK (day, espn_id) (5), idx_mc_matches_fm; `phantom_flags` PK id AUTOINCREMENT (9), idx_phantom_flags_day; `posted_fixtures` PK (fm_id, day, kind) (11), idx_posted_fixtures_day; `posted_goals` PK (fm_id, min_raw, team_key, pk) (7); `round_posts` PK (comp, zone, round_no, kind) (8), `zone` DEFAULT '', `kind` DEFAULT 'round'.
- **OPEN-02 answered (appendix A §A.9, byte-identical at `01f5f14b`):** `INSERT OR REPLACE INTO posted_fixtures` (`postFixtureRecord` L3031–L3038) — a duplicate row is an OVERWRITE.
- **OPEN-01 SPLIT:** schema half closed (§2.1a). Call-site half answered by appendix A §A.8 (byte-identical at `01f5f14b`) — but it CONTRADICTS C-D1-06: the four D1 helpers THROW `Error("d1: no binding")` (L639–L642), they do not return/log the string. So the draft closes the schema half and splits the remainder into **new OPEN-28 (trio-owned)**: correct the clause to the throwing behaviour, or change the code to the clause. OPEN-28 joins the 6 banked trio-owned clauses (C-D1-06 was already among them — no new uncovered clause).
- **Draft files:** `drafts/item5.patch` (CONTRACT.md: new §2.1a schema table + C-D1-07/08/09 + §2.2 OPEN-01/02 replacement + OPEN-28 + §13 rows removed/added + counts 98→101, 19→18 OPEN), `drafts/item5/test-contract-d1-schema-2026-12-10.mjs` (new, **24 passed, 0 failed**), `drafts/item5/d1-schema-2026-12-10.json` (evidence), `drafts/item5/test-contract-meta-2026-12-01.mjs` (COVERED +3 → 95/101).
- **Verified in mirror `suite-item5/` (full sequential state):** 10 files, **505 passed, 0 failed**; meta coverage 95/101, uncovered = only the 6 banked trio-owned clauses.

## 6. Item 6(a) — contract suite at head — GREEN

- **Correction to the sweep:** `contract/run_suite.sh` does NOT exist in the repo (404 via contents API + absent from the full recursive tree). The suite is the 6 `contract/test-*.mjs` files run with node (the meta test describes exactly that). `run_suite.sh` is referenced by CONTRACT.md §0/C-META-02 and by §14 item 6's "done when" — the done-when condition as written ("green at `8588ac77`") is stale/unattainable literally (the tests postdate the pin); the live proof is green at current head.
- **Method:** API-mirror tree (`suite-mirror/`: `worker.js` + `CONTRACT.md` + `contract/*.mjs` + `test-sabah-fa-ko-crest-2026-11-25.mjs`, the one extra root file the remainder-static test reads), node v24.22.1, each file run separately with exit codes captured (`run_suite_mirror.py`, `item6a-suite-run.json`).
- **Results at head `01f5f14b`:**

| File | Result |
|---|---|
| `contract/test-contract-behavioural-2026-12-01.mjs` | 52 passed, 0 failed |
| `contract/test-contract-meta-2026-12-01.mjs` | 3 passed, 0 failed; coverage 76/82, uncovered = 6 banked trio-owned |
| `contract/test-contract-remainder-a-2026-12-01.mjs` | 148 passed, 0 failed |
| `contract/test-contract-remainder-b-2026-12-01.mjs` | 115 passed, 0 failed |
| `contract/test-contract-remainder-static-2026-12-01.mjs` | 45 passed, 0 failed |
| `contract/test-contract-static-2026-12-01.mjs` | 22 passed, 0 failed |
| **Total** | **385 passed, 0 failed** |

- Note: the first remainder-static run failed with ENOENT only because the mirror initially lacked `test-sabah-fa-ko-crest-2026-11-25.mjs` (C-MIN-05 reads it from the repo root); fetching it via API fixed the mirror, not the suite.

## 6(b). Item 6(b) — 6 banked trio-owned clauses — BLOCKED

- Unchanged: **C-D1-06, C-INV-07, C-KO-05, C-DO-04, C-GATE-04, C-GATE-08** — live code contradicts each as written; the trio/owner must decide (correct the clause or change the code). This run adds two corroborations, not new blocks: (a) appendix A §A.8 proves C-D1-06's contradiction concretely (helpers throw — now tracked as OPEN-28 in the item-5 draft); (b) the item-4 draft surfaces `"make_failed"` as a live outcome outside the C-PUB-01 frozen set (owner/trio ruling owed).

## Other findings (flagged, not acted on)

1. **Sweep correction — `run_suite.sh` does not exist** (see §6(a)). The meta test's pointer "see `contract-s14-followups.md`" also dangled — no such file existed in the goalbot tree. This record file IS the §14 follow-ups record; it is committed into the repo as `contract/contract-s14-followups.md` by the 10 Dec 2026 follow-up amendment in PR #434, which closes the dangling pointer (the three test files that cite it all live in `contract/`, so the bare filename resolves in their own directory).
2. **C-DO-01 drift — FIXED 10 Dec 2026 (PR #434 follow-up amendment):** CONTRACT.md §8.1 froze 25 DO ops while `test-contract-static-2026-12-01.mjs` asserted 26. Live verification proved the test right: `kc_del_if` is a real DO op (d1FbUnlock :916 issues it; kcHandle :7811 dispatches it, token-checked conditional delete). The contract text was amended to 26 ops (+ `kc_del_if` in the §8.1 table) and a new test `contract/test-contract-do-count-2026-12-10.mjs` pins contract-count == frozen-list == live-extracted op set, so the drift cannot recur silently. (The meta test still does not catch this class of drift — it only checks clause IDs exist — which is why the pin test exists.)
3. **Summary "74 testable clauses" was stale** (actual 82 at the item-1 base) — corrected to 87/93/98/101 across the sequential drafts.
4. **Summary's KO-seal citation "(OPEN-10)" was a typo** for OPEN-14 — corrected in the item-1 PR.
5. **Appendix A drift (item-3 territory):** blocks 12/17/20 (fixtureTruth, koPublish, kickoffTick) are no longer byte-identical at `01f5f14b` — the KO chain moved since `e2293280`.

## Work files

Round dir `wave7-2026-12-06/round2-batches/q-queue-fix-round/contract-s14/`:
- Shared: `gh.py` (via `../go02/gh.py`), `cf_api.py` (Cloudflare surrogate auth), `CONTRACT-head.md`, `APPENDIX-A-head.md`, `APPENDIX-B-head.md` (kahwa-worker), `worker-head.js` (= `01f5f14b`, sha256 `d8dcecb4…`), `contract-history.json`.
- Item 1: `step4_item1.py`, `item1-785a5895-extract.json`, `worker-kahwa-worker-785a5895.js`, `wrangler-worker-785a5895.toml`, `step5_pr1.py`, `drafts/item1/` (patch, PR commit, `pr.json`).
- Item 4: `step3_extract4.py`, `step3b_extract4.py`, `item4-outcome-sites.json`, `item4-all-occurrences.json`, `item4-pass2.txt`.
- Item 5: `step2_d1.py`, `d1-sqlite-master.json`, `d1-pragma.json`, `cf-goalbot-*.json` (live version/settings evidence, shared with go02).
- Item 6(a): `run_suite_mirror.py`, `item6a-suite-run.json`, `suite-mirror/`, `suite-item1/` … `suite-item5/` (sequential verification mirrors).
- Drafts: `drafts/item1.patch`, `drafts/item2.patch`, `drafts/item4.patch`, `drafts/item5.patch` (+ per-item test/evidence/meta files), `drafts/make_item{N}.py` (builders), `drafts/apply-check/` (sequential-apply proof), `drafts/item{N}.md` (sequential CONTRACT.md states).
