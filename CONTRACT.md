# CONTRACT.md — Kahwa Workers Frozen Behavioural Contract

**Status:** FROZEN v1. This is the first artifact. No fix or rewrite work starts before it is merged.
**Pinned to:** kahwa-goalbot live main `8588ac77` (evidence extracted from clone `61f4740` + live stores). kahwa-worker live main `785a5895` is extracted in `CONTRACT-EVIDENCE-APPENDIX-B.md` (kahwa-worker `c53819f2`, from `d33a1874`) and re-extracted at exactly `785a5895` in `contract/worker-785a5895-evidence.json` — see §1.1 (OPEN-00 closed 10 Dec 2026).
**Source of truth:** CONTRACT-EVIDENCE.md. Every clause below cites the evidence section or the `worker.js` line number it was taken from. Strings in `code` are verbatim.

## Summary

- **Purpose:** freeze the observable behaviour of the Kahwa workers so that every later fix or rewrite can be checked against it. A change that breaks a clause fails the suite, or it needs an explicit amendment (section 12).
- **What it covers:** the 9 D1 tables, the claim/KV key formats, the canonical event-key construction, claim TTLs, the 26 DO ops, the 10 publish-leg outcome strings and the behaviour the evidence proves for them, the KO drop/seal behaviour the evidence shows, the gate tables, and the caption/card laws.
- **What it does not cover:** anything the evidence does not show. Each such gap is listed as **OPEN-nn** with the exact question to answer from code. There are 16 OPEN items. (OPEN-00 closed 10 Dec 2026 — see §1.1; OPEN-09/10/11/13 closed in item 2; OPEN-15/16/17 closed in item 4; OPEN-01 schema half + OPEN-02 closed in item 5; OPEN-14 + OPEN-28 and the six banked clauses closed 11 Dec 2026 in items 3+6(b), owner order — agents adjudicated without the trio, Infinall down.)
- **Clause count:** 105 testable clauses (C-…). Each one names what a test asserts. (+3 in item 5: C-D1-07/08/09; +4 in items 3+6(b): C-KO-08/09/10/11.)

## 0. How to read and enforce this contract

| Term | Meaning |
|---|---|
| **Clause (C-xx-nn)** | A frozen behaviour. A test in `run_suite.sh` must assert it. A diff that makes that test fail violates the contract. |
| **Verbatim string** | Must appear byte-for-byte in `worker.js` at main. A rename, a case change or a separator change is a violation. |
| **Static test** | Asserts that a string or construct is present in the source (grep-level). Use it where behaviour can't be exercised without live stores. |
| **Behavioural test** | Exercises the function with stubbed env/DO/D1 and asserts outputs and store writes. |
| **OPEN-nn** | The evidence is missing or ambiguous. No fix may change the area until the OPEN item is answered and promoted to a clause. |

Enforcement rule **C-META-01**: every clause ID in this file maps to at least one named test in the suite. A coverage test asserts that each `C-` ID listed here appears in at least one test file's header comment.
Enforcement rule **C-META-02**: the existing suite (`run_suite.sh`) stays green at main. This contract adds tests and never removes existing ones.

## 1. Scope

| Repo / unit | Main pinned | Evidence present | Covered here |
|---|---|---|---|
| kahwa-goalbot `worker.js` | `8588ac77` (clone `61f4740`) | Yes | Yes |
| kahwa-worker | `785a5895` | Yes (appendix B + `contract/worker-785a5895-evidence.json`) | Yes (§1.1) |
| Live stores (D1, KV, DO) | as of extraction | Table names, key prefixes and op names only | Names only. Schemas OPEN. |

**OPEN-00 — CLOSED by this amendment (10 Dec 2026):** the extractor was re-run against kahwa-worker `785a5895` (see §1.1). The answer to the second question is NO: no clause in this contract binds kahwa-worker through a shared store — the stores are disjoint (C-WKR-02).

### 1.1 kahwa-worker evidence (closes OPEN-00)

Source: `CONTRACT-EVIDENCE-APPENDIX-B.md` (kahwa-worker commit `c53819f2`, extracted from `worker.js` at `d33a1874`) + re-extraction at exactly `785a5895` (`contract/worker-785a5895-evidence.json`; `worker.js` 882,171 B, sha256 `32bd9b34…`, 12,558 lines; commit `785a589518ac8a8ec3839480f5e060153f5e8633`, 29 Nov 2026). The two extractions agree in substance; where they differ the `785a5895` reading governs (see the notes under C-WKR-03/C-WKR-04).

- **C-WKR-01:** kahwa-worker `worker.js` at `785a5895` contains no D1 surface: 0 `env.DB` references, 0 `d1All`/`d1Run`/`d1Batch`/`d1First` calls, 0 `CREATE TABLE`, 0 `INSERT INTO`, 0 occurrences of `"d1: no binding"`. (The `FROM <table>` probe returns one false positive, the English word "THE" in a prose comment — no real table reference.) *Test (static):* `contract/test-contract-worker-2026-12-10.mjs` pins these counts at 0 against the evidence JSON.
- **C-WKR-02:** No clause in this contract binds kahwa-worker through a shared store. Goalbot STATE KV id `1862b6ee99234e2b961bf6090677069c` ≠ worker KAHWA_STATE KV id `a9a763a617024e37816560b52c31e12a`; goalbot D1 `kahwa-goalbot-db` (`ea31a991-…`) has no worker counterpart (worker `wrangler.toml` has no `d1_databases`); goalbot DO `QuotaDO` has no worker counterpart (no `durable_objects` binding). The only shared surface is the Facebook pages / publish legs both workers call — a product-level overlap, not a store-level one. *Test (static):* the worker test pins the two KV ids and the absent bindings.
- **C-WKR-03:** kahwa-worker has no Durable Object ops and no `kc_*`/`sp_*` identifiers: 0 `op: "<x>"` literals, 0 `kc_` names, 0 `sp_` names at `785a5895`. Its exactly-once guards are KV claims on `env.KAHWA_STATE`: `budgetClaim` (L6829), `budgetRefund` (L6835), `claimBreakingEvent` (L9254), `claimStoryEvent` (L9724). (Appendix B's `op: "claim"` / `op: "refund"` log-detail strings at L7453/L7459 of `d33a1874` are NOT present at `785a5895` — added between 29 Nov and 1 Dec.) *Test (static):* the worker test pins the counts and line numbers.
- **C-WKR-04:** The 20 one-level `"<word>:"` key prefixes at `785a5895` are frozen verbatim: `bodypart:`, `burst:`, `data:`, `dup:`, `fixture:`, `form:`, `goalless:`, `goals:`, `ht:`, `manager:`, `minute:`, `month:`, `score:`, `shootout:`, `typo:`, `unfinished:`, `unparsed:`, `verb:`, `winner:`, `word:` — plus the two probe-marker constants `kahwa:hermoso_probe_done` / `kahwa:shapeless_probe_done` (L7043–L7044) and the two-level prefix `name:spelling:`. KV keys are built by interpolation (backtick templates, e.g. `` `slot:${page}:${date}:${slot}` ``, `` `kahwa:seen:${date}` ``), not by the goalbot's `"prefix" + id` literals. *Test (static):* the worker test pins the prefix list.
- **C-WKR-05:** None of the 10 goalbot publish-leg outcome strings (`"ap_failed"`, `"budget"`, `"disabled"`, `"dup"`, `"dup_block"`, `"guard"`, `"guard_block"`, `"make_cap"`, `"plan_block"`, `"quota_skip"`) occurs in kahwa-worker `worker.js` at `785a5895` (0 occurrences each), and there is no `evKey` function (0 definitions, 0 mentions) and no `claimOnce`/`claimHeld`. §6 therefore does not bind kahwa-worker. *Test (static):* the worker test pins the zero counts.

## 2. D1 tables

### 2.1 Frozen table names

Source: evidence § "D1 tables (from d1All queries)".

| # | Table (verbatim) | Read evidenced (`FROM`) | Write evidenced |
|---|---|---|---|
| 1 | `actor_trust` | Yes | Not in evidence |
| 2 | `blocked_fixtures` | Yes | Not in evidence |
| 3 | `claims` | Yes | Not in evidence |
| 4 | `guard_log` | Yes | `INSERT INTO guard_log` |
| 5 | `mc_matches` | Yes | Not in evidence |
| 6 | `phantom_flags` | Yes | `INSERT INTO phantom_flags` |
| 7 | `posted_fixtures` | Yes | `INTO posted_fixtures (` (explicit column list) |
| 8 | `posted_goals` | Yes | Not in evidence |
| 9 | `round_posts` | Yes | Not in evidence |

- **C-D1-01:** The worker reads from exactly these 9 table names, spelled as above. *Test (static):* the set of identifiers after `FROM ` in D1 query strings equals this set. A rename, an addition or a removal fails.
- **C-D1-02:** `guard_log` is written with `INSERT INTO guard_log`. *Test (behavioural):* a `guardLog(env, …)` call with a stub D1 binding issues one statement whose text starts with `INSERT INTO guard_log`.
- **C-D1-03:** `phantom_flags` is written with `INSERT INTO phantom_flags`. *Test (static):* the string is present.
- **C-D1-04:** `posted_fixtures` is written with an explicit column list (`INTO posted_fixtures (`). *Test (static):* the string is present, and no write to `posted_fixtures` omits the column list.
- **C-D1-05:** No code path drops, truncates or renames any of the 9 tables. *Test (static):* no `DROP TABLE`, `ALTER TABLE … RENAME` or `DELETE FROM <table>` without a `WHERE` targets these names.
- **C-D1-06 (AMENDED 11 Dec 2026, items 3+6(b) — the clause was wrong, OPEN-28 closed):** When the D1 binding is absent (`d1db(env)` falsy), all four D1 helpers (`d1Run`/`d1All`/`d1First`/`d1Batch`, worker.js L639–L642 at `54277a8c`) **throw** `Error("d1: no binding")`. They never return or log the string as a value. The throw is fail-closed: a missing binding must surface as an error the caller handles (claim paths treat it as unknown/held), never as a silent empty result that could read as "not claimed" and double-post. *Test (behavioural):* `contract/test-contract-s14-items36-2026-12-11.mjs` asserts the four throw sites verbatim and that no helper returns/logs the string.

### 2.1a Frozen schemas (live D1 dump, 10 Dec 2026)

Source: read-only dump of live D1 `kahwa-goalbot-db` (`ea31a991-fb9f-4f88-bb3f-829b8488d0fe`), `SELECT * FROM sqlite_master` + `PRAGMA table_info/index_list/index_info` per table, 2026-12-10T12:26:50Z (`contract/d1-schema-2026-12-10.json`). The live database also holds the internal tables `_cf_KV` and `sqlite_sequence`, which are NOT contract tables. `id INTEGER PRIMARY KEY AUTOINCREMENT` columns are the rowid alias.

| Table | Columns | PK | Indexes (non-PK) |
|---|---|---|---|
| `actor_trust` | actor TEXT, score INTEGER NOT NULL, streak INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL | actor | — |
| `blocked_fixtures` | fixture_key TEXT, reason TEXT NOT NULL, actor TEXT, payload TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL | fixture_key | — |
| `claims` | key TEXT, value TEXT NOT NULL DEFAULT '1', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL | key | idx_claims_expires (expires_at) |
| `guard_log` | id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, what TEXT NOT NULL, text TEXT NOT NULL, issues TEXT NOT NULL DEFAULT '[]' | id | idx_guard_log_ts (ts); idx_guard_log_what (what) |
| `mc_matches` | day TEXT NOT NULL, espn_id TEXT NOT NULL, fm_id TEXT NOT NULL, payload TEXT NOT NULL, expires_at INTEGER NOT NULL | day, espn_id | idx_mc_matches_fm (fm_id) |
| `phantom_flags` | id INTEGER PRIMARY KEY AUTOINCREMENT, fm_id TEXT, day TEXT, kind TEXT, post_id TEXT, reason TEXT, payload TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL | id | idx_phantom_flags_day (day) |
| `posted_fixtures` | fm_id TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, post_id TEXT, score TEXT, home TEXT, away TEXT, league TEXT, actor TEXT, via TEXT, created_at INTEGER NOT NULL | fm_id, day, kind | idx_posted_fixtures_day (day) |
| `posted_goals` | fm_id TEXT NOT NULL, min_raw TEXT NOT NULL, min_true INTEGER NOT NULL, team_key TEXT NOT NULL, pk TEXT NOT NULL, posted_at INTEGER NOT NULL, expires_at INTEGER NOT NULL | fm_id, min_raw, team_key, pk | — |
| `round_posts` | comp TEXT NOT NULL, zone TEXT NOT NULL DEFAULT '', round_no INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'round', sig TEXT, settled_at INTEGER, posted_at INTEGER NOT NULL, expires_at INTEGER NOT NULL | comp, zone, round_no, kind | — |

- **C-D1-07:** The 9 tables have exactly the columns, types, NOT NULL marks, DEFAULTs and primary keys in the table above. *Test (static):* `contract/test-contract-d1-schema-2026-12-10.mjs` pins the dump JSON and the §2.1a table.
- **C-D1-08:** The 6 explicit indexes above are the only non-PK indexes (`idx_claims_expires`, `idx_guard_log_ts`, `idx_guard_log_what`, `idx_mc_matches_fm`, `idx_phantom_flags_day`, `idx_posted_fixtures_day` — that is 6 index names on 5 tables). *Test (static):* the d1-schema test pins the index list per table.

### 2.2 D1 OPEN items

- **OPEN-01 — CLOSED (schema half item 5, call-site half items 3+6(b), 11 Dec 2026):** schemas are §2.1a; the call-site half is adjudicated in C-D1-06 above (helpers throw; clause corrected, code unchanged).
- **OPEN-02 — CLOSED by this amendment (10 Dec 2026):** the verb is `INSERT OR REPLACE INTO posted_fixtures` (`postFixtureRecord`, L3031–L3038 at `01f5f14b`; verbatim appendix A §A.9, byte-identical at `01f5f14b`).
- **C-D1-09:** `posted_fixtures` is written with `INSERT OR REPLACE INTO posted_fixtures (fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at)` by `postFixtureRecord(env, rec)`. A duplicate row is an OVERWRITE (PK `fm_id, day, kind`), not an error and not a no-op. *Test (static):* the d1-schema test asserts the verb and the writer.
- **OPEN-03:** No write is evidenced for `actor_trust`, `blocked_fixtures`, `claims`, `mc_matches`, `posted_goals` or `round_posts`. *Question: which functions write each table, and is `claims` the D1 mirror target of `pushClaim` at L874 (section 3.3)?*

## 3. Claim and KV key formats

### 3.1 Frozen key prefixes

Source: evidence § "Claim / KV key formats (key prefixes)". These strings are keys or key prefixes, and every one is frozen verbatim.

| Prefix (verbatim) | Evidenced use |
|---|---|
| `ev:` | Event dedupe claim. Text-key fallback is `"ev:" + sha16(evKey(...))` (L6322). |
| `ev:ft:` | FT event namespace |
| `ev:ft:fm` | Canonical FT claim: `"ev:ft:fm" + <fotmob id>` (L5861, L6322) |
| `ev:ht:` | HT event namespace |
| `ev:ht:fm` | Canonical HT claim: `"ev:ht:fm" + htMid` (L6238, L6322) |
| `pub:` | bufferPost content-dedupe claim (L5543, L5613, L5636) |
| `kc:` | DO key-cache namespace (also seen as `kc:<key>`) |
| `ko:fire:` | KO claim, routed as a claim (L874) |
| `ko:drop:` | KO drop marker (6h, per the L6083 comment) |
| `last:` | Per-actor high-water mark, `last:<actor>` (L7311) |
| `blocked:` | Not described in evidence |
| `count:` | Not described in evidence |
| `fmid:` | Not described in evidence |
| `fmleg:` | Not described in evidence |
| `force_log:` | Not described in evidence |
| `guard:log` | Not described in evidence (full key, not a prefix) |
| `lu:`, `luh:`, `luk:` | Not described in evidence |
| `manual:`, `manual:ft`, `manual:ft:` | Manual FT. `manual:ft:` is routed as a claim (L874). `manual:ft` is expected to hold an array (see 3.2). |
| `feed:lastrun` | Not described in evidence |
| `feed:wdlog` | Not described in evidence |
| `feed:ap_accepted`, `feed:make_accepted` | Not described in evidence |
| `d1:fb`, `d1:mirror` | Not described in evidence |
| `rev:names` | Not described in evidence (full key) |
| `spbypass` | Not described in evidence (full key) |
| `tick:cnt:` | Not described in evidence |

- **C-KEY-01:** Every prefix in the table above is present verbatim in `worker.js`. *Test (static):* each string occurs at least once as a string literal.
- **C-KEY-02:** No new code writes a key that shares a prefix from this table but uses a different separator or case (for example `ev-ft-fm`, `EV:` or `ev:ft:FM`). *Test (static):* no string literal matches a case-insensitive variant of a frozen prefix unless it is byte-identical.
- **C-KEY-03:** The `ev:ft:fm` and `ev:ht:fm` keys carry no caption text and no day: they are the literal prefix plus the FotMob match id and nothing else (L6323 comment: "rendering-independent (no caption text, no day)"). *Test (behavioural):* the same match id produces the same key regardless of team-name rendering (for example `ESTAC Troyes` vs `Troyes`) or UTC date.

### 3.2 Strings in the extractor's key list that are not keys

These were captured by the key extractor but contain spaces or prose, so they are log/error strings that start with a key name. They are frozen as **log strings**, because guard-log consumers and tests may match on them.

| String (verbatim) | Classification |
|---|---|
| `"d1: no binding"` | Error message thrown by the D1 helpers (C-D1-06) |
| `"feed:lastrun age "` | Log string about `feed:lastrun` (trailing space is part of it) |
| `"manual:ft is not an array"` | Error string: `manual:ft` must hold an array |
| `"manual:ft re-read failed"` | Error string |
| `"tick:lock :: token check after storyDrain — stored token no longer matches (lease lost)"` | Lease-loss log string |
| `"ev:..."`, `"kc:..."`, `"kc:<key>"`, `"manual:..."` | Placeholders in comments or messages, not keys |

- **C-KEY-04:** The five log/error strings above stay verbatim, including the trailing space and the em dash. *Test (static):* each one is present.
- **C-KEY-05:** When `manual:ft` holds a value that is not an array, the worker reports `manual:ft is not an array` and does not throw. *Test (behavioural):* seed `manual:ft` with an object and assert the string is logged and no exception escapes the tick. (The exact return path is OPEN-04.)
- **C-KEY-06:** After storyDrain, the tick re-checks its `tick:lock` token. On mismatch, it logs the lease-lost string above. *Test (behavioural):* overwrite the stored token during a stubbed storyDrain and assert the string is logged.

**OPEN-04:** *What does the tick do after `manual:ft is not an array`, `manual:ft re-read failed` or the `tick:lock` lease-lost check: skip the step, abort the tick, or continue? This decides whether a publish can happen after the lease is lost, and it must be frozen.*
**OPEN-05:** *For each prefix marked "Not described in evidence", which store holds it (KV, the DO `kc:` cache or both), what TTL does it use, and what value shape does it hold?*

### 3.3 Claim routing (prefixes that are claims)

Source: L874, verbatim:
`if (/^(ev:|mcgoal:|mcft:|mcred:|mccorr:|manual:ft:|ko:shared:|ko:fire:|pub:)/.test(k)) { pushClaim(k, e.v, claimExp(e.e)); continue; }`

- **C-CLM-01:** Exactly these 9 prefixes are routed to `pushClaim`: `ev:`, `mcgoal:`, `mcft:`, `mcred:`, `mccorr:`, `manual:ft:`, `ko:shared:`, `ko:fire:`, `pub:`. *Test (behavioural):* one key per prefix reaches `pushClaim` with `claimExp(e.e)` as its expiry. A key with another prefix (for example `last:x`, `ko:drop:x`, `hold:x`) does not.
- **C-CLM-02:** `mcgoal:`, `mcft:`, `mcred:`, `mccorr:` and `ko:shared:` are frozen claim prefixes even though they are absent from the § "key prefixes" list (evidenced at L874, L5861 and L6327). *Test (static):* each one is present.

**OPEN-06:** *The function containing L874 is not in the evidence. Is this the KV→DO / DO→D1 `claims` mirror, a migration seed or a batch flush? Which store does `pushClaim` write to?*

### 3.4 Other evidenced key constructions

- **C-KEY-07 (hold key, L5932):** the goal hold key is `"hold:" + actor + ":" + sha16(evKey("goal", ar, <indexedAt UTC day YYYY-MM-DD>))`. The day is the **event day** (`p.indexedAt`), never the wall-clock day. *Test (behavioural):* an item with `indexedAt` 23:50Z on day D, processed at 00:10Z on day D+1, yields the same hold key as when processed at 23:55Z on day D.
- **C-KEY-08 (failover claim, L5543):** failover dedupe takes a per-event `fo:` claim key **first**, then bufferPost takes its own `pub:` claim. *Test (behavioural):* the call order is `fo:` claim, then `pub:` claim. **OPEN-07:** *the `fo:` key format ("fo:claim key") is not shown verbatim. What exactly is it built from?*
- **C-KEY-09 (diagnostic day counter, evidence § evKey body):** `bumpOkDay(env, prefix)` increments `prefix + new Date().toISOString().slice(0, 10)` (wall-clock UTC day) through `kcIncr`. It is **diagnostics only**. *Test (behavioural):* two calls on the same UTC day leave the counter at +2. No publish decision reads these counters (static: no gate references a `bumpOkDay` key). **OPEN-08:** *which prefixes call `bumpOkDay`, and does `kcIncr` map to DO op `kc_incr`?*

## 4. Canonical event-key construction and claim TTLs

### 4.1 evK selection order (L6322)

Frozen order, evaluated top to bottom. The first match wins:

| Order | Condition | Key |
|---|---|---|
| 1 | `kind === "ft" && ftMid` | `"ev:ft:fm" + ftMid` |
| 2 | `kind === "ht" && htMid` | `"ev:ht:fm" + htMid` |
| 3 | `kind === "goal" && goalMid && (goalVMin \|\| (goalGt && goalGt.min))` | `goalEvKey(goalMid, goalVMin \|\| goalGt.min)` |
| 4 | otherwise | `"ev:" + sha16(evKey(kind, ar, <p.indexedAt UTC day>))` |

- **C-EVK-01:** The four branches above, in this order. *Test (behavioural):* one case per row, plus an FT with `ftMid` null that falls to row 4, an HT with `htMid` null that falls to row 4, and a goal with `goalMid` set but both minutes empty that falls to row 4.
- **C-EVK-02:** Feed FT and must-cover FT for the same match produce **one** key (L6323 RADICAL comment). *Test (behavioural):* a feed FT ("ESTAC Troyes") and an mcPublish FT ("Troyes") for the same FotMob id collide on the same `ev:ft:fm` key, and the second claim fails.
- **C-EVK-03:** A verified feed goal claims the same key that mustCover claims in mcPublish (L6323, P1-18). *Test (behavioural):* a feed goal with `goalVMin` and the mcPublish goal for the same match and minute produce the identical key. The second one does not publish.
- **C-EVK-04:** The row-4 text-key fallback uses the **event day** (`new Date(p.indexedAt).toISOString().slice(0, 10)`), not the wall-clock day. *Test (behavioural):* an item indexed at 23:58Z and re-fired at 00:03Z the next day yields the same `ev:` key.
- **C-EVK-05:** In verify, a non-null `vH.mid` overwrites `htMid` before key selection (L6238). *Test (behavioural):* with `vH.mid` set, the HT key uses `vH.mid`.

- **C-EVK-08 (evKey body, L8829 at `01f5f14b`; verbatim appendix A §A.1, byte-identical at `01f5f14b`):** `evKey(kind, ar, day)` returns `kind + "|" + day + "|" + first`, where `first` is the first line stripped to letters/digits/`:`/spaces. Goals with ≥2 `🔸` scorelines return `goal|day|teams|first` with the team names sorted and the scoreline stripped; `ko` returns `ko|day|team1|team2` with the pair sorted; `ft`/`ht`/`var` with ≥2 scorelines return `kind|day|sc` with the scores kept. "Strips +" is the minute handling: a stoppage minute reaches `first` as ONE merged digit-run ("90+4" -> "904") and is written back as runs joined by "p" ("90p4"), so "90+4" and "45+2" by the same scorer never collide. *Test (behavioural):* `contract/test-contract-evkey-2026-12-10.mjs` asserts all four formats plus the "90+4" -> "90p4" canonicalisation.
- **C-EVK-09 (goalEvKey / goalEvKeyOld / claimGoalScoreKey, L9965/L9966/L9968 at `01f5f14b`; verbatim appendix A §§A.2–A.3, byte-identical at `01f5f14b`):** the canonical goal key is `goalEvKey(fmId, score)` = `` `ev:goal:fm${fmId}:${score}` `` — FotMob id + post-goal score "H-A", never the minute. `goalEvKeyOld(fmId, min)` is the pre-deploy minute key, migration READ only (never written); a post-deploy re-fire probes it before claiming the score key. `claimGoalScoreKey(env, fmId, score, min, actor)` claims the score key with claim VALUE `"actor:minute"` (so a later fire can read the stored minute back), returns `{ok:true, key}` on claim or `{ok:false, why, key}` otherwise, and never throws: a store error on the value read is "held, minute unknown" (fail-closed). The VAR collision rule (§A.3) governs same-minute corrections vs disallowed-then-real goals. *Test (behavioural):* the evkey test asserts the key formats and the read-only comment; the full VAR-collision matrix is appendix-cited (a D1-stubbed test is owed — see the record).

### 4.2 FT already-posted check (L5861)

- **C-EVK-06:** "FT already posted for `fmid0`" is true when `ev:ft:fm<fmid0>` is held. **Only if it is not held**, `mcft:<fmid0>` is checked. Either one held means posted. *Test (behavioural):* the four combinations of (ev held, mcft held). When `ev:ft:fm` is held, `claimHeld` is not called for `mcft:`.
- **C-EVK-07:** `claimHeld` returns an object with `held` and `unknown`. When the first check is held, the result is `{ held: true, unknown: false }`. *Test (behavioural):* the shape is asserted.

### 4.3 Claim TTLs (evClaimTtl, L7277 + L6327)

| Kind | TTL | Source |
|---|---|---|
| goal | 48h (since 2026-11-29 audit Pass A) | L7277 comment |
| ht | 6h | L7277 / L6327 |
| ft | 6h | L7277 / L6327 |
| red | 6h | L7277 / L6327 |
| ko | 30 min (also covered by the 6h `ko:shared:` key) | L7277 |

- **C-TTL-01:** `evClaimTtl("goal")` = 48h, `evClaimTtl("ht")` = `evClaimTtl("ft")` = `evClaimTtl("red")` = 6h, `evClaimTtl("ko")` = 30 min. *Test (behavioural):* exact values (in whatever unit the function returns; see OPEN-11).
- **C-TTL-02:** An HT re-fire 41 min after the original, with the claim still held, does not post (Sabah–Barcelona regression). *Test (behavioural).*
- **C-TTL-03:** A goal re-fire 37 min after the original does not post, through either path (Ronaldo regression). *Test (behavioural).*

- **C-TTL-04 (evClaimTtl body, L8679 at `01f5f14b`; verbatim appendix A §A.4, byte-identical at `01f5f14b`):** `evClaimTtl(kind)` returns **seconds**: `goal` → 48h (`48 * 3600`), `ht`/`ft`/`red`/`var`/`pen` → 6h (`6 * 3600`), anything else (including `ko` and unknown kinds) → 30 min (`30 * 60`). The L6327 comment saying "GOALS keep 6h" is historical; the body is 48h since the 2026-11-29 audit Pass A. *Test (behavioural):* the evkey test asserts every branch including the unknown-kind fall-through.
- **C-TTL-05 (ko:shared: TTL, L9964 at `01f5f14b`; appendix A §A.4):** the `ko:shared:` key TTL is 6h via the named constant `KO_SHARED_TTL = 6 * 3600`. *Test (static):* the evkey test asserts the constant.

### 4.4 Minute-key claim (L6328)

- **C-MIN-01:** Minute keys are claimed only when `!dry && env.EV_DEDUPE !== "false"`. *Test (behavioural):* with `dry` true or `EV_DEDUPE="false"`, `claimMinKeys` is not called.
- **C-MIN-02:** `claimMinKeys` receives `evClaimTtl(kind)`, `goalScore` for goals (`""` otherwise), and the `p.indexedAt` UTC day. *Test (behavioural):* a 23:xx goal and its 00:xx re-fire hit the same minute key.
- **C-MIN-03:** When `claimMinKeys` returns `null`, **all** of the following happen, then the item is skipped (`continue`): guard log `"dup_goal_min"` (goal) or `"dup_min"` (other kinds) with `[actor]`; `capUndo(env, capRes && capRes.dayKey)`; `unclaim` of `evK`, `skK` and `skFmK`, each only if set. *Test (behavioural):* a stub that returns null asserts the log reason, the capUndo call and the three unclaims, and asserts no publish call.
- **C-MIN-04:** When the `ev:` claim is lost while the chain holds `koSharedKey`, the shared KO keys are released (L6327, N-P1-1). They are never held for 6h. *Test (behavioural):* a lost `ev:` claim leads to an `unclaim` of the held `ko:shared:` key(s).
- **C-MIN-05:** The existing test `test-sabah-fa-ko-crest-2026-11-25` keeps its pinned count of the bare-form release at **5** (L6327 comment). *Test:* that test stays unmodified and green.
- **C-MIN-06 (claimMinKeys body, L8878 at `01f5f14b`; verbatim appendix A §A.5, byte-identical at `01f5f14b`):** `claimMinKeys(env, kind, ar, actor, ttl, score, eventDay)` returns the claimed `["ev:..."]` keys, an empty array when the caption carries no minute (nothing to claim), or `null` on dup — releasing any keys claimed in the call first. Nameless events claim `{gm-1, gm, gm+1}`; named events claim `{gm, gm-1}` scorer keys plus the exact-minute scorer-less alias LAST, carrying the scorer as its owner value (`"scorer:<sk>"`): a different `"scorer:"` holder is a different scorer's goal (proceed WITHOUT the alias); the same scorer or a nameless holder is a dup (release and fail closed); an unreadable holder (store outage) fails OPEN. The score key (`ev:goal:fm<id>:<h>-<a>`) is the binding dedupe; the minute keys are the backstop. *Test (behavioural):* the evkey test asserts the nameless 3-key claim, the identical re-fire `null`, the 1-minute-off collision, the no-minute empty array, and the named 3-key claim plus same-scorer `null`. The D1-holder branches of the alias rule are appendix-cited (a D1-stubbed test is owed — see the record).

## 5. KO behaviour and seal-source order

### 5.1 What the evidence freezes

- **C-KO-01 (storage, L844):** `tick:lock` and the `ko:` state-machine keys live in the DO. *Test (static/behavioural):* writes to `tick:lock` and `ko:` state keys go through DO ops, never only through KV.
- **C-KO-02 (score-suspect branch, L6835 at `54277a8c`; cited as L6083 in v1):** when a KO item reaches this branch with `!nPosted`:
  1. guard log `"ko_score_suspect"` with `ar` and `[actor, "fm" + koMid, "ko=<hs>-<as>"]`;
  2. guard log `"truth_score_mismatch"` with the same payload;
  3. if not dry: `koDropMark(env, home, away, ymd(indexedAt))` and `trustDec(env, actor, TRUTH_TRUST_DEC_SCORE, "truth_score_mismatch")`;
  4. skip the item (`continue`).
  *Test (behavioural):* both log lines in this order with the exact payload. In dry mode, neither `koDropMark` nor `trustDec` is called.
- **C-KO-03 (no block on suspicion, P2-19):** the score-suspect branch (L6835 at `54277a8c`) writes **no** fixture block (the "7-day feed block"): it writes only the 6h `ko:drop:` marker (`koDropMark`) + trust decrement. Only the `ko_status_drop` branch (L6798), where fixture truth also contradicts, writes the block (`truthBlockWrite`). *Test (behavioural):* after the score-suspect branch, no write occurs to `blocked_fixtures` or to any `blocked:` key. **OPEN-12:** *which store holds the 7-day block (`blocked_fixtures`, `blocked:` or both)? This test must target the right one.*
- **C-KO-04:** The drop marker (`ko:drop:`) holds follow-ups for 6h through "gate #2". *Test (behavioural):* a follow-up for the same fixture within 6h of `koDropMark` is held.
- **C-KO-07 (koDropKey / koDropMark / koDroppedFor / gate #2, L2945/L2949/L2952 at `01f5f14b`; verbatim appendix A §§A.6–A.7, byte-identical at `01f5f14b`):** `koDropKey(day, home, away)` = `"ko:drop:" + day + ":" + [teamKey(home).k, teamKey(away).k].sort().join(":")` — the day is the COMPACT `ymd()` day (`YYYYMMDD`). `koDropMark(env, home, away, day)` writes `"1"` with `expirationTtl: 21600` (6h) via `env.STATE.put`, best-effort, never throws. `koDroppedFor(env, sc, day)` is true when a KO for the fixture was dropped today or yesterday (UTC-midnight boundary); a STATE failure reads as "not dropped" (fail open). "Gate #2" is the `ko_missing` hold in `run__0` (L6924–L6927 at `01f5f14b`): a goal/HT follow-up for a dropped fixture is held (`guardLog(env, "ko_missing", ar, [actor, kind, "ko-dropped-phantom"])`, `blockedAny = true`), skipped in dry mode. *Test (behavioural):* the evkey test asserts the key format, the marker write, same-day/next-day true, other-fixture false, and the gate #2 call site.
- **C-KO-05 (AMENDED 11 Dec 2026, items 3+6(b) — the clause was false):** mustCover **does** consult the blocklist: `mustCoverTick` refuses a blocklisted fixture-day record with `truth_blocked` (L12744 at `54277a8c`) before any goal/FT publish, and the feed path does the same per kind (L6526/L6642/L6753/L6808/L6956). After a `ko_status_drop` (L6798: `koDropMark` + `truthBlockWrite`) the fixture's goals/FTs are therefore **not** posted by mustCover or the feed until the block expires or a human clears it (`/unblock`). The check belongs in the **callers** (mustCoverTick, feed, manual, lineup, detector), **not** in `mcPublish` (L13257), which has no `isBlocked`/`koDroppedFor` call and relies on its caller — every mcPublish caller gates first. A score-suspect drop alone (C-KO-03, no block written) does not stop mustCover. *Test (static + behavioural):* `contract/test-contract-s14-items36-2026-12-11.mjs` asserts the mustCoverTick `truth_blocked` refusal site, the five feed sites, and zero `isBlocked`/`koDroppedFor` calls inside `mcPublish`.
- **C-KO-06 (Saudi actor first tick, L7):** for actor `saudi-pro-league.goalbot.dev`, the first tick posts nothing and only sets the high-water mark. *Test (behavioural):* with no `last:<actor>`, the tick publishes 0 items and writes `last:saudi-pro-league.goalbot.dev`.

### 5.2 KO seal-source order

**OPEN-14 — CLOSED 11 Dec 2026 (items 3+6(b), owner order; adjudicated by agents, Infinall down).** The premise was dead twice over: the cited fragment ("seal check for them stays as-is", L1120 at `54277a8c`, `d1Backfill` header) is about legacy standings keys, and KO sealing already exists in code as one choke point (Auxerre KO-order fix, 2026-11-29). Verbatim evidence: appendix A §A.11 (`koSealedFor` L10057, `hasInMatchPost` L10070, `koSealSource` L10089 at `54277a8c`). No code change; the clauses below freeze the live behaviour.

- **C-KO-08 (seal-source order):** `koSealSource(env, fx, truth, ctx)` is the ONE choke point for "may an in-match post overtake the KO?"; callers are the feed gate (L7049), the mustCover gate (L12775) and the mcPublish layer (L13284). It returns the first matching source, `"released"` (caller-side 90-min rescue only), or `null` (hold), in exactly this order: (1) `ko_posted` — `koSealedFor` true (canonical `ko:fm:` or team-pair `ko:shared:` claim held, event day or previous day); (2) `manual_ft` — `ctx.manualFt`; (3) `espn_in` — caller-established ESPN-live truth (`truth.source === "espn-live"` or `truth.why === "ko_truth_override"`); (4) `espn_final` — caller-established ESPN-final truth (`truth.why === "C3-espn-final"`, post + score match; a bare ESPN "post" never seals); (5) `live_fotmob` — caller-established live-rescue truth (`truth.source === "live"`); (6) `index_prior_post` — `hasInMatchPost` (posted-goals index, score-key grid, or `ev:ht`/`ev:ft` claim). `koSealSource` never fetches ESPN itself and consults no FotMob field directly: FotMob-only and stale records never seal. Positive seals memoise per invocation (`env.__koSealMemo`); `null` is never memoised. *Test:* `contract/test-contract-s14-items36-2026-12-11.mjs` pins the six source strings in order, the three call sites, and the no-fetch/no-FotMob-field properties.
- **C-KO-09 (absence, disagreement, fail-closed):** first match wins; disagreement between sources does not veto a seal. If no source matches, the result is `null` and the caller **holds** (bounded by the caller's own release rule, e.g. mustCover's 90-min `ko_order_release`). An unreadable claim store (`koSealedFor` → `"unknown"`, or any throw inside `koSealSource`) returns `null` immediately — hold, never post blind, and never fall through to a weaker source. `hasInMatchPost` store errors read as "no prior post" for that source only. *Test:* the items36 test pins the `"unknown"` → `return null` site and the memoisation rule.
- **C-KO-10 (caller bounds; the only fail-open paths):** gated kinds are goal/ht/ft/red only (`var`/`pen` ungated; dry mode ungated). Feed: an unidentifiable fixture (no fmId and no team pair) passes. mustCover: the gate applies only when truth is live/finished and KO age ≤ 90 min; an older KO proceeds with `ko_order_release`, a NaN KO time proceeds fail-open, both memoising `"released"` for mcPublish's second layer (`"released"` is written only by mustCover, never returned by `koSealSource`). mcPublish: no fmId or non-`YYYYMMDD` day = no gate. A lone FT does not self-seal (`seal_terminal_would_fire` L7066 is log-only). `ko_posted` is claim-held, not verified-posted (handed-off `make_accepted`/`ap_accepted` seals; the detector-only `ko:posted:` marker is not consulted), and `index_prior_post` probes claims as well as posts. *Test:* items36 test pins `ko_order_release`/`seal_terminal_would_fire` sites.
- **C-KO-11 (memoisation):** positive seals and `"released"` memoise on `env.__koSealMemo` keyed `fmId:day` (or `home|away:day`), invocation-scoped; `null` is never memoised, so a seal appearing mid-batch is honoured. *Test:* items36 test pins the memo key/write sites.

## 6. Publish legs and outcomes

### 6.1 Frozen outcome strings

Source: evidence § "Publish-leg outcomes". All 11 strings are frozen verbatim (`make_failed` ruled in 11 Dec 2026 — see C-PUB-01):

`"ap_failed"`, `"budget"`, `"disabled"`, `"dup"`, `"dup_block"`, `"guard"`, `"guard_block"`, `"make_cap"`, `"make_failed"`, `"plan_block"`, `"quota_skip"`

- **C-PUB-01 (AMENDED 10 Dec 2026; `make_failed` ruled in 11 Dec 2026, items 3+6(b)):** TEN strings are returned publish-leg outcomes: `"ap_failed"`, `"budget"`, `"disabled"`, `"dup"`, `"dup_block"`, `"guard_block"`, `"make_cap"`, `"make_failed"`, `"plan_block"`, `"quota_skip"`. `"make_failed"` (Make webhook refused) is returned as `via` by `koPublish` (L10595 at `54277a8c`) and as `why` by `send2` (L13434), and sits in every caller failure set (L10908/L11400/L13338) exactly like `ap_failed` — it is a returned outcome, not a separate via-only list, so it is frozen here as the 10th. `"guard"` is NEVER returned by any leg — it occurs only in guard-log internals (`issues: ["guard"]`, `"guard_overflow"`, `"guard_flush_timeout"`). No outcome string is added or renamed without an amendment. *Test (static + behavioural):* `contract/test-contract-pub-outcomes-2026-12-10.mjs` asserts each of the 10 appears as a `return`/`via:`/`why:` value and `"guard"` appears as none of those.

### 6.2 Evidenced return contracts

**`"budget"`: pre-send error (evidence § evKey body, 2026-11-22 block)**

- **C-PUB-02:** `isPreSendErr(why)` is true exactly when `String(why || "")` matches `/too many subrequests/i`. *Test (behavioural):* "Too many subrequests by single Worker invocation" → true; "TOO MANY SUBREQUESTS" → true; a timeout message → false; `null`/`undefined` → false.
- **C-PUB-03:** A leg (`hermosoPost`, `woopPost`, `bufferPost0`, `zernioPost`) whose fetch throws a pre-send error returns `"budget"`. It never returns `false`, and it never marks the post as sent or assumed. *Test (behavioural, one per leg):* a stub fetch that throws "Too many subrequests…" leads to the return `"budget"`, with no `hSent`/`wSent` set and no publish marker.
- **C-PUB-04:** When a leg returns `"budget"`, `bufferPost` short-circuits: no later leg in the chain is called. *Test (behavioural):* leg 1 returns `"budget"` and legs 2..n have zero calls.
- **C-PUB-05:** On `"budget"`, the caller releases its claims so the next tick retries. *Test (behavioural):* after a `"budget"` outcome, the `ev:`/`mcft:`/`mcgoal:` claim taken for that event is unclaimed, and the event publishes on the next stubbed tick (the Real Madrid FT regression, 22:03:58Z).
- **C-PUB-06:** Timeouts are **not** pre-send. They keep the existing assume/lookup behaviour. *Test (behavioural):* a stub fetch timeout does not return `"budget"`, and the existing assume/lookup path runs unchanged.

**`"dup_block"` → `"dup"`: failover (L5613, L5636)**

- **C-PUB-07:** In failover, when bufferPost returns `"dup_block"`, the worker logs guard reason `"failover_dup_block"` with message `ev.kind + " " + ev.actor + " " + ev.eventTime + " :: content already out (pub: claim)"` and actor list `[ev.actor]`, then returns `"dup"`. The event is dropped and **never retried**. *Test (behavioural):* exact log reason and message; return `"dup"`; the `fo:` claim is not released.
- **C-PUB-08:** In failover, when nothing went out, the `fo:` claim is released (`unclaim(env, ck)`) so the next tick can retry inside MAX_AGE. bufferPost has already released its own `pub:` claim. *Test (behavioural):* on a nothing-sent outcome, the `fo:` and `pub:` keys are both released after the call.

### 6.3 Outcome contracts (closes OPEN-15/16/17)

All line numbers at `01f5f14b`. "Released" below means the caller's `ev:`/`mc*:`/KO claims are unclaimed so the next tick can retry; "settled" means the event is consumed and never retried.

- **C-PUB-11 (bufferPost pre-chain returns, L8929–L8951):** before the chain runs, `bufferPost` returns in this order: `"plan_block"` (L8932: `fbType === "story"` without `opts.planned` — writes an `spbypass` KV note instead of a guard log; no claim taken yet, nothing to release); `"guard_block"` (L8934: `guardText`/`guardImageUrl` block — guard log reason `"blocked"`); `"dup_block"` (L8947: the `pub:` claim is already held — guard log reason `"dup_publish"`; the claim stays held by the earlier post); `"quota_skip"` (L8951: `publishGate` returns no type — story/reel quota full; the `pub:` claim taken at L8946 is released by the `finally` at L8977). *Test (behavioural + static):* the pub-outcomes test asserts the unplanned-story `"plan_block"`, the pre-claimed-key `"dup_block"`, and the four return sites.
- **C-PUB-12 (bufferPost leg order and short-circuit, L8953–L8977):** story chain: `[["zernio", zernioPost], ["buffer", bufferPost0]]`; post chain: `[["buffer", bufferPost0], ["zernio", zernioPost], ["woop", woopPost], ["hermoso", hermosoPost], ["shapeless", shapelessPost]]`. Cooling publishers (KV `cool:<name>`) move to the end of the chain; `force_pub` moves one leg to the front. ONLY `"budget"` short-circuits the chain (L8969: `ok = "budget"; break`); every other leg failure falls through to the next leg. `bufferPost` returns `true` | `false` | `"budget"`. The `finally` (L8977) releases the `pub:` claim on EVERY non-publish path. *Test (behavioural + static):* the pub-outcomes test asserts both chain literals, the single short-circuit, the `finally`, and the pre-send-error → `"budget"` behaviour.
- **C-PUB-13 (per-outcome caller contracts):** `"budget"` — every leg returns it on a pre-send error (`woopPost` L8018, `zernioPost` L8655, `zernioPostV2` L8334/L8389, `hermosoPost` L9134, `shapelessPost` L9066, `bufferPost0` L9244); the caller releases its claims AND holds the high-water mark (feed path L7105, Bellingham 66' fix), and the event is retried next tick. `"guard_block"` / `"quota_skip"` / `"plan_block"` — the caller releases its claims and the event is retried (`send2`: `capUndo`, `unpush`, `settled: false`); on the failover path `foPost` maps `"guard_block"` to `"blocked"` and DROPS the event (L6303: "will never pass the guard"). `"dup_block"` — settled: the identical post is already out; `send2` keeps the out entry (`settled: true`, L13424) and the caller does NOT unpush. `"dup"` — returned only by `foPost` (L6297: the `fo:` claim already held → guard log `"failover_dup_claim"`; L6302: `dup_block` → guard log `"failover_dup_block"`) and by `publishAlbum` (L16519: the `alb:` claim held); the `fo:` claim is NOT released and the event is never retried. *Test (behavioural + static):* the pub-outcomes test asserts the five leg `budget` returns, the two `foPost` mappings, and the `fo:` release on failure.
- **C-PUB-14 (`"ap_failed"` / `"make_failed"` / `"make_cap"` / `"disabled"` are `via`-objects, not bare strings):** `koPublish` returns `{via: "ap_failed"}` (L10586: the ActivePieces webhook refused — `refundMonthly`, no post claimed), `{via: "make_failed"}` (L10595: the Make webhook refused — `refundMonthly`, no post claimed), `{via: "make_cap"}` (L10592: monthly count ≥ `MONTHLY_CAP`), `{via: "disabled"}` (L10569: `ENABLED === "false"`). `send2` returns `{why: "make_failed"}` (L13434, `settled: false`), `{why: "make_cap"}` (L13429: `count2` ≥ `MONTHLY_CAP2`) and `{why: "disabled"}` (L13414: `ENABLED2` off / no webhook — `settled: true`, the out entry IS the product). All four sit in the caller failure sets (`kickoffTick` L10908, `mcPublish` L13338): `capUndo` + unclaim of the event's claims, so the event is retried once the cap lifts or the stop lifts. *Test (static):* the pub-outcomes + items36 tests assert the seven return sites.
- **C-PUB-15 (OPEN-17 answered — YES, same legs):** `"feed:ap_accepted"` and `"ap_failed"` belong to the ActivePieces leg; `"feed:make_accepted"`, `"make_failed"` and `"make_cap"` belong to the Make leg. Both legs go through the SAME helper `makeAccept(env, url, payload)` (L6273): AP = `makeAccept(env, env.AP_WEBHOOK, …)` (koPublish L10584, foPost L6315, feed path L7112), Make = `makeAccept(env, env.MAKE_WEBHOOK, …)` (koPublish L10595, foPost L6321, feed path L7122). The `feed:*_accepted` values are the `posted_fixtures` `via` for handoff records (feed path L7118/L7128): webhook 2xx only, Facebook delivery NOT verified — the item is consumed (no retry, to avoid a duplicate if the webhook did post) but NOT counted as posted, and the claims stay held so it cannot re-fire. *Test (static):* the pub-outcomes test asserts both `makeAccept` call sites and both handoff records.

### 6.4 Publish safety invariants

- **C-PUB-09:** A failed leg never leaves an event both "not posted" and "claimed forever". Either it is retried within TTL (claim released), or it is recorded as posted. *Test (behavioural):* for every outcome with an evidenced contract (`budget`, `dup_block`, nothing-sent), assert the claim state after the call matches C-PUB-05/07/08.
- **C-PUB-10:** Publish happens in the same tick as the claim. Any throw between claim and publish releases every claim taken (the "Bellingham try/catch", L6327/L7277). *Test (behavioural):* inject a throw after the `ev:` and minute claims and before publish, then assert that all claims for that event are released. **OPEN-18:** *name the function and line of the Bellingham try/catch so the test targets it directly.*

## 7. HT ordering

Source: L6241 (2026-11-29 audit Pass A, E6).

- **C-HT-01:** An HT post waits for its first-half goals: every goal score up to the HT score must have its goal score key claimed.
- **C-HT-02:** Goal key missing and HT item **< 8 min** old: HOLD, with guard reason `verify_hold_ht` and detail `goal_pending`. The HT is not posted this tick.
- **C-HT-03:** Goal key missing and HT item **≥ 8 min** old: RELEASE (post the HT) and log `ht_order_release`.
- **C-HT-04:** HT score 0-0 passes straight through.
- **C-HT-05:** No HT score (`scH` null) fails open (the HT posts).
- *Tests (behavioural):* one test per clause at the 7:59 / 8:00 boundary, with a 1-0 HT whose goal key is held vs missing, a 0-0 HT and a null `scH`.

## 8. DO ops

### 8.1 Frozen op names

Source: evidence § "DO ops". All 26 are frozen verbatim:

| Group (by name prefix only) | Ops |
|---|---|
| `kc_` | `kc_claim`, `kc_claims`, `kc_del`, `kc_del_if`, `kc_idxappend`, `kc_incr`, `kc_list`, `kc_mget`, `kc_mput`, `kc_put`, `kc_renew`, `kc_stats` |
| `sp_` | `sp_big`, `sp_check`, `sp_next`, `sp_release`, `sp_status` |
| ungrouped | `clear`, `published`, `rejected`, `release`, `reserve`, `rollback`, `seed`, `status`, `wc` |

- **C-DO-01:** The DO handler(s) accept exactly these 26 `op` values. *Test (static):* the set of `op: "<x>"` literals equals this set. *Test (behavioural):* an unknown op does not mutate state (expected response shape: OPEN-19).

### 8.2 Evidenced op semantics

- **C-DO-02:** `kc_claim` is the exactly-once guard. It is atomic: of two concurrent `kc_claim` calls on the same key, exactly one succeeds (L6892, L6934). *Test (behavioural):* two parallel claims on one DO key produce exactly one success.
- **C-DO-03:** `putBatched` queues a DO-mirror put that is flushed at end of tick by `kc_mput` (`kvFlush`), with read-your-writes through the memo. *Test (behavioural):* after `putBatched(k, v)`, a `get(k)` in the same tick returns `v` before the flush, and the flush issues one `kc_mput` containing `k`.
- **C-DO-04 (AMENDED 11 Dec 2026, items 3+6(b) — the clause was narrower than the code):** `putBatched` queues a DO-mirror put for the end-of-tick `kc_mput` flush. It is used **only** for writes whose loss at flush is safe — re-derived next tick, mirrored from a guard held elsewhere, or purely diagnostic — and **never** for claim acquisition itself (`kc_claim`/`claimOnce` is always direct). The live call sites (12 at `54277a8c`) are exactly: `guard:log` mirror (L557), truth-block keys (L9790), `ko:claim:` posted-marker overwrite (L10056), kickoffTick `ko:` held/state/posted writes (L10842/L10851/L10911/L10912), mcGoal marker mirror (L12347), goal drop markers (L12981/L13054), mcPublish `claimKey` marker (L13342), and the `stgskip:` log-throttle key (L14614). A new call site needs an amendment naming its loss-safety argument. *Test (static):* `contract/test-contract-s14-items36-2026-12-11.mjs` enumerates every `putBatched(` call site and asserts the set equals the 12 above.
- **C-DO-05:** Items dropped at flush produce one guard log line, reason `"batch_lost"`, with the dropped keys joined by `","` and an empty actor list. The log call is wrapped so that a logging failure cannot throw out of the flush. *Test (behavioural):* a flush that drops 2 keys gives one `batch_lost` line `"k1,k2"`. A throwing `guardLog` does not throw from the flush.
- **C-DO-06:** A lost batch is re-derived next tick and cannot cause a duplicate post, because the `kc_claim` still blocks it. *Test (behavioural):* drop the batch, run the next tick, and assert zero additional publishes for an already-claimed event.

**OPEN-19:** *Request and response shapes for all 26 ops, and the response to an unknown op.*
**OPEN-20:** *Which DO class(es) serve which ops: are `reserve`/`published`/`rejected`/`rollback`/`release` one class (a publish-slot ledger?) and `sp_*` another? The evidence lists ops without their class or binding.*
**OPEN-21:** *What do `kc_renew`, `kc_idxappend`, `seed`, `clear` and `wc` do, and which of them can be invoked from an HTTP route (and therefore need protecting from accidental live use)?*

## 9. Gate tables

### 9.1 BIG set and bigTeam (L56–L107)

- **C-GATE-01:** `bigTeam(s)` returns, in this order: `false` for empty `s`; `true` if `BIG.has(s)`; `false` if `teamKey(s)` is women or youth; `true` if the normalised key is in `BIG_N`; otherwise `true` only if `teamLookup(s)` maps to an Arabic name that some BIG entry maps to through `TEAMS`. *Test (behavioural):* one case per branch, including a BIG name with a " W" suffix (women) returning false.
- **C-GATE-02:** These evidenced BIG entries are present verbatim (L57, L62, L63, L65, L66): every string listed on those lines in the evidence, including `"Newcastle"` **and** `"Newcastle United"`, `"Al-Qadsiah"`, `"NEOM"`, `"Neom SC"`, `"Neom"`, `"Botafogo"`, `"Cruzeiro"`, `"Fluminense"`, `"Benfica"`, `"SL Benfica"`, `"Celtic"`, `"Celtic FC"`. *Test (static/behavioural):* `bigTeam(x) === true` for every string on those five lines.
- **C-GATE-03 (Newcastle, HIGH-1):** `bigTeam("Newcastle United") === true`, and the HIGH-1 change did not alter `TEAMS` (the full form is not mapped to the bare-Newcastle Arabic name). *Test:* `bigTeam("Newcastle United")` is true. `TEAMS["Newcastle United"]` equals its value at 8588ac77 (captured as a fixture value; see OPEN-22).
- **C-GATE-04 (POP ⊆ BIG; code corrected 11 Dec 2026, items 3+6(b)):** every member of `POP_TEAMS` is `bigTeam` true **and** every normalised `POP_K` key is in `BIG_N` — the invariant does not depend on the Arabic-name bridge in `bigTeam`. (At `54277a8c` four members were not bigTeam-true — `"MC Algiers"`, `"USM Algiers"`, `"Czech Republic"`, `"Czechia"`, dropped at the small-match gates that use `bigTeam` alone while `popular()`/lineups passed — and nine more keys were missing from `BIG_N`, passing only via the bridge. All 13 spellings were added to `BIG`.) A club added to `POP_TEAMS`/`TOP_TEAMS` must be added to `BIG` in the same commit. *Test:* remainder-static asserts zero non-big POP members; items36 pins all 13 spellings.
- **C-GATE-05 (league list ⊆ BIG):** every club in `BRA_BIG8` and `SAU_BIG4` is `bigTeam` true (L63 Botafogo rule, L62 Qadsiah rule). *Test:* iterate both lists and assert `bigTeam`.
- **C-GATE-06:** National teams are men only: a name that ends in `" W"` is never BIG (L9). *Test:* `bigTeam("<BIG name> W") === false`.

### 9.2 League lists

- **C-GATE-07:** `isAlgBig7(n)` and `isSauBig(n)` return true only for a non-empty normalised key that is not women, not youth, and is in `ALG_BIG7_K` / `SAU_BIG4_K` respectively (L14698, L14743). *Test:* a member returns true; the same member flagged as youth or women returns false; empty returns false.
- **C-GATE-08 (AMENDED 11 Dec 2026, items 3+6(b) — the test was wrong, the clubs were right):** `SAU_BIG4` holds **six** clubs despite its name (Hilal, Nassr, Ittihad, Ahli, Qadsiah, Neom; L17458 at `54277a8c`) in 18 spellings that normalise to **nine** distinct `teamKey` keys: `al hilal`, `al hilal saudi`, `al nassr`, `al ittihad`, `al ahli`, `al ahli jeddah`, `al qadsiah`, `al qadisiyah`, `neom`. The extra keys are feed spellings `isSauBig` must match; collapsing them would un-match real fixture names. *Test:* distinct normalised keys in `SAU_BIG4_K` is exactly that 9-key set (remainder-static + items36 tests).
- **C-GATE-09:** `ALG_BIG7` begins with `"MC Alger"`, `"MC Algiers"`, `"USM Alger"`, `"USM Algiers"`, `"CR Belouizdad"`. `SAU_BIG4` begins with `"Al-Hilal Saudi FC"`, `"Al Hilal"`, `"Al-Hilal"`, `"Al Hilal SFC"`. `BRA_BIG8` begins with `"Flamengo"`, `"Corinthians"`, `"Santos"`, `"Palmeiras"`. *Test (static):* these entries are present.
- **C-GATE-10:** EGY_BIG3 goals get a second verification from API-Football (Egypt PL league `233`) (L2803, L5967, L10989). *Test (behavioural):* an EGY_BIG3 goal triggers one second-verifier call; a non-EGY_BIG3 goal does not.

**OPEN-22:** *The evidence shows only BIG lines 57, 62, 63, 65 and 66. What are lines 58–61 and 64? What is the full `POP_TEAMS`, `ALG_BIG7`, `SAU_BIG4`, `BRA_BIG8` and `EGY_BIG3` content? What is the current value of `TEAMS["Newcastle United"]`, if any?*
**OPEN-23:** *L14671 says the 9 POP_TEAMS additions are "PROPOSED, needs Momo's approval". Are they live and approved at 8588ac77? If they are not approved, should they be frozen?*
**OPEN-24:** *Does the "league-list club must be in BIG" rule (C-GATE-05) also apply to `ALG_BIG7` and `EGY_BIG3`? What is the full Egypt "BOTH-BIG" owner rule at L5382 (the evidence is truncated)? What happens when the API-Football second verifier disagrees or is unavailable?*
**OPEN-25:** *What does L8447 describe: which fixtures "get detailed coverage (kickoff, goals, FT) even with no BIG-list team"?*

## 10. Caption and card laws

- **C-CARD-01:** `EMERALD_ON(env)` is true when `env` is falsy or `env.CARD_TEMPLATE !== "legacy"` (L3814). *Test:* `undefined` → true; `{}` → true; `{CARD_TEMPLATE:"legacy"}` → false; `{CARD_TEMPLATE:"x"}` → true.
- **C-CARD-02:** `EMERALD_EXPECTED_OK(env)` = `FLAG_ON(env.EMERALD_EXPECTED)` (L1129). *Test:* it follows `FLAG_ON` exactly for unset, "true" and "false".
- **C-CARD-03 (hedged law, L11865):** when a lineup post is hedged and `EMERALD_EXPECTED_OK(env)` is false, the image is removed (`luImage = ""`) and the post ships text-only. If an image had been set, `luFailWhy = "hedged_template"`. *Test (behavioural):* hedged with the flag off gives an empty image and `luFailWhy === "hedged_template"`, and send2 is still called (text-only). Hedged with the flag on keeps the image. Unhedged keeps the image.
- **C-CARD-04:** A caption that says «المتوقعة» is never paired with a card that says «الرسمية». *Test:* follows from C-CARD-03 while `EMERALD_EXPECTED` is unset.
- **C-CARD-05:** The palette constants are frozen: `EM_ACCENT = "kahwa_emerald_accent"`, `EM_PAL = { AC: "35E5A0", SUB: "AED0C1", WH: "F2FBF7", RED: "F23D53" }` (L3817–L3818). *Test (static).*
- **C-CARD-06:** The zone tables are frozen as evidenced: `"arg.1"` positions 1–8 `#35E5A0` «تأهل لثمن النهائي». `alg`: 1–2 `#35E5A0` «دوري أبطال إفريقيا»; 3–3 `#F2B705` «كأس الكونفدرالية»; 14–16 `#F23D53` «الهبوط» (L4042–L4043). *Test (static/behavioural):* exact start, end, colour and label per entry.

**OPEN-26:** *What do the `EMERALD_ON(env)` branches at L4135, L11832 and L12224 do, and what is the legacy path's behaviour? Which other zone tables exist besides `arg.1` and `alg`?*

## 11. Cross-cutting invariants

| ID | Invariant | Test |
|---|---|---|
| C-INV-01 | No double post: a single event (one HT and one FT per match, one goal per match+minute+score, one red per player+minute) publishes at most once across the feed, mustCover and failover paths. | Replay the evidenced incidents (Troyes FT, Nice–PSG HT, Ronaldo goal, Sabah–Barcelona HT) through both paths and assert exactly 1 publish each. |
| C-INV-02 | No dropped real goal: a verified goal is never permanently suppressed by a suspicion-only gate (P2-19). | After the score-suspect branch (L6835) fires for a fixture, mustCover still posts its verified goals and FT (no block is written — C-KO-03). |
| C-INV-03 | Event-day keys: every dedupe and hold key that includes a day uses the item's `indexedAt` UTC day (C-EVK-04, C-KEY-07, C-MIN-02). Only diagnostic counters (C-KEY-09) use the wall-clock day. | Midnight-crossing replay produces 1 publish. |
| C-INV-04 | Dry mode writes nothing: with `dry` true, no `koDropMark`, no `trustDec`, no minute-key claim and no publish. | Run a tick with `?dry=1` and stubs, then assert zero writes and zero publish calls. |
| C-INV-05 | Outage bound: on a DO+KV outage day, re-posting is bounded by the `ev:` claim plus `last:<actor>` (L7311). **OPEN-27:** *the L7311 sentence is truncated. State the bound exactly.* | Pending OPEN-27. |
| C-INV-06 | Logging never blocks publishing: a failing `guardLog` inside the flush is swallowed (C-DO-05). | Covered by the C-DO-05 test. |
| C-INV-07 (AMENDED 11 Dec 2026, items 3+6(b) — narrowed to the real invariant) | A post that has gone out is never edited or deleted. No edit/update endpoint is called anywhere. DELETE is issued **only** as cancel-before-publish against a not-yet-published post: Buffer only when not `PUBLISHED`/`FAILED` and only a 204 proves cancellation, else assumed published (L8008); Zernio v1/v2 cancel with re-read, 400 = already published = assumed out (L8162–L8186, L8641); WoopSocial/Hermoso still scheduled/publishing/handoff, unproven delete = assumed published (L9050/L9052/L9121); plus scheduled-2027 test posts created and deleted by the health probes (L8545/L8553/L17297/L17306/L17311). Any DELETE whose outcome is unproven counts the post as published, never as cancelled. | Static: `contract/test-contract-s14-items36-2026-12-11.mjs` enumerates every `method: "DELETE"` site (exactly the 12 above) and asserts no edit/update endpoint call exists. |

## 12. Amendment rules

1. A clause changes only through a PR that edits CONTRACT.md **and** the clause's test in the same commit, with the reason and the incident or owner decision cited. Only the owner merges it.
2. An OPEN item is closed by pasting the verbatim code (with line numbers at a named main SHA) into an evidence appendix, then converting it to one or more clauses in the same PR.
3. The main SHA in the header is bumped only after the full suite, including every C- test, is green on the new main.
4. Any fix whose diff touches an area governed by an OPEN item is blocked until that item is closed. (OPEN-14 closed 11 Dec 2026: KO-sealing diffs are no longer blocked, but must keep C-KO-08/C-KO-09 and their tests green in the same PR.)

## 13. OPEN register

| ID | Area | Blocks |
|---|---|---|
| OPEN-03 | Writers of 6 tables; `claims` mirror | D1 writes |
| OPEN-04 | Behaviour after manual:ft errors / lease lost | Tick-lock, manual FT |
| OPEN-05 | Store/TTL/shape of undescribed prefixes | Any change to those keys |
| OPEN-06 | Context of L874 `pushClaim` | Claim mirroring |
| OPEN-07 | `fo:` key format | Failover |
| OPEN-08 | `bumpOkDay` prefixes; `kcIncr` → `kc_incr` | Diagnostics |
| OPEN-12 | Store of the 7-day block | C-KO-03 test |
| OPEN-18 | Bellingham try/catch location | C-PUB-10 test |
| OPEN-19 | DO op request/response shapes | DO changes |
| OPEN-20 | DO class per op | DO changes |
| OPEN-21 | Semantics/exposure of kc_renew, kc_idxappend, seed, clear, wc | DO changes |
| OPEN-22 | Full BIG and league lists; `TEAMS["Newcastle United"]` | Gate changes |
| OPEN-23 | POP_TEAMS approval status | Gate changes |
| OPEN-24 | League-list ⊆ BIG scope; Egypt rule; verifier failure | Gate changes |
| OPEN-25 | L8447 coverage rule | Gate changes |
| OPEN-26 | Emerald branches; legacy path; other zone tables | Card changes |
| OPEN-27 | L7311 outage bound | C-INV-05 |

## 14. Next steps

| # | Action | Output | Done when |
|---|---|---|---|
| 1 | Re-run the extractor on kahwa-worker `785a5895` with the same sections | Evidence appendix B | OPEN-00 closed or split into new OPENs |
| 2 | Fix the extractor's "evKey" section (it captured `bumpOkDay`) and add `goalEvKey`, `evClaimTtl`, `claimMinKeys` and `koDropMark` bodies verbatim | Evidence appendix A | OPEN-09, 10, 11, 13 closed |
| 3 | ~~Extract the KO seal function(s) around L844 verbatim~~ DONE 11 Dec 2026 (items 3+6(b)): §5.2 = C-KO-08/09, appendix A §A.11 | Section 5.2 rewritten as clauses | OPEN-14 closed ✓ |
| 4 | Extract every `return "<outcome>"` site for the 10 outcomes, plus the bufferPost leg order | Section 6.3 rewritten as clauses | OPEN-15, 16, 17 closed |
| 5 | Dump `sqlite_master` from live D1 (read-only) | Section 2 schema table | OPEN-01, 02 closed |
| 6 | Agents write the C- tests (named per clause), with one `contract/` folder and the clause ID in each test header | Suite + C-META-01 coverage test | `run_suite.sh` green at 8588ac77 with every non-OPEN clause covered |
| 7 | Owner reviews and merges CONTRACT.md + tests as one PR on kahwa-goalbot | Merged contract v1 | Main SHA pinned in header |