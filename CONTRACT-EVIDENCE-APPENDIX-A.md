# CONTRACT-EVIDENCE — Appendix A (kahwa-goalbot)

Verbatim extracts from `worker.js` at live main `e22932802f2997c252fcf7c14f1cf94e1dae3770`.
Built by slicing the file — no line retyped. Closes the evidence
gaps behind CONTRACT.md OPEN-09, OPEN-10, OPEN-11, OPEN-13 and
OPEN-14 (SS14 steps 2–3). It does NOT amend CONTRACT.md: per
SS12 rule 2, promoting these extracts to clauses is a separate
contract PR for the owner/trio.

## A.1 evKey (verbatim, strips +) — OPEN-09

worker.js L7434–L7448 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

The extractor misfire is corrected: CONTRACT-EVIDENCE.md's "evKey" section held `bumpOkDay` instead. "Strips +" is the L7405 minute handling: a stoppage minute reaches `first` as ONE merged digit-run ("90+4" -> "904") and is written back as runs.join("p") ("90p4"). Formats: `kind|day|first`; goals with >=2 scorers `goal|day|teams|first`; ko `ko|day|team1|team2` (sorted).

```js
function evKey(kind, ar, day = new Date().toISOString().slice(0, 10)) { // same match event -> same key, whatever bot/wording ("هدددف" vs "هدف! X يسجل")
  const L = String(ar || "").split("\n");
  let first = (L[0] || "").replace(/[^\p{L}\p{N}:\s]/gu, "").replace(/\s+/g, " ").trim();
  if (kind === "goal") { // 2026-11-27 (chunk03 P0-5): the fallback below keyed on `first`, and a first line carrying an inline scoreline ("⚽ 85' Mahious. JSK 1-1 MCA" normalises to "... JSK 11 MCA") made a corrected re-post a different event. A goal's identity is its minute + team + scorer (scorersBlock settled this for the same reason) — the scoreline is NOT part of it. Drop every digit-run from `first` except the minute's own runs (Arabic "في الدقيقة 90+4" or "85'"), so a corrected score cannot change the key while the minute, scorer and teams still distinguish different goals. Applies to the >=2 branch too (it also appends `first`). When no minute parses, `first` stands as before.
    const gm = (L[0] || "").match(/في الدقيقة\s*([\d+]+)/) || (L[0] || "").match(/(\d+(?:\+\d+)?)'/);
    if (gm) { const runs = gm[1].split("+").filter(Boolean); const merged = runs.join(""), canon = runs.join("p"); let ki = 0; first = first.replace(/\d+/g, (d) => (ki === 0 && d === merged ? ((ki = runs.length), canon) : ki < runs.length && d === runs[ki] ? (ki++, d) : "")).replace(/\s+/g, " ").trim(); } // 2026-11-30 (H-5, A #110): L7122 strips "+", so a stoppage minute reaches `first` as ONE merged digit-run ("90+4" -> "904") that equals neither "90" nor "4" — the old per-run match therefore deleted the minute entirely, and "90+4" / "45+2" by the same scorer in one match produced the IDENTICAL key (second goal dropped as dup_event). Match the merged run first and write it back as runs.join("p") ("90p4"): the separator is a letter, so it survives this very sanitiser on any later recompute, and it is not a digit, so it can never be confused with a plain minute. Plain minutes are byte-identical: runs.length === 1 => merged === canon === runs[0], ki jumps 0 -> 1 exactly as ki++ did, and every later run (the scoreline) is still dropped. Key FORMAT unchanged; canonical goalEvKey/claimGoalScoreKey untouched.
  }
  const sc = L.filter((l) => l.trim().startsWith("🔸")).map((l) => l.replace(/🔸/g, "").replace(/\s+/g, " ").trim()).sort();
  if (kind === "ko") { const m = first.match(/انطلاق المباراة:?\s*(.+?)\s+ضد\s+(.+)$/); return "ko|" + day + "|" + (m ? [m[1].trim(), m[2].trim()].sort().join("|") : first); }
  if (kind === "goal" && sc.length >= 2) { // 2026-11-16: goal dedupe must be SCORE-INDEPENDENT — the same goal is re-reported as the score changes (Ferguson OG: 1-0, 2-0, 3-0 = 4 posts). Headline (scorer + minute) + team names (no scores) identify the event.
    const teams = sc.map((l) => l.replace(/:\s*\d+\s*$/, "").trim()).sort();
    return kind + "|" + day + "|" + teams.join("|") + "|" + first; }
  if ((kind === "ft" || kind === "ht" || kind === "var") && sc.length >= 2) return kind + "|" + day + "|" + sc.join("|");
  return kind + "|" + day + "|" + first;
}
```

## A.2 goalEvKey / goalEvKeyOld — OPEN-09

worker.js L8557–L8558 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

Canonical goal key is FotMob id + post-goal score `ev:goal:fm<fmId>:<H>-<A>`, never the minute. The old minute key is migration READ only.

```js
const goalEvKey = (fmId, score) => `ev:goal:fm${fmId}:${String(score || "").trim()}`; // 2026-11-29 (audit Pass A, E2): the CANONICAL goal key both paths share — FotMob id + POST-GOAL SCORE "H-A", never the minute. Every goal changes the score by exactly 1, so braces, two goals in the same minute and own goals always get different keys, and a ±1 minute correction (Gomes 27'->26') can never re-post the goal: the re-fire claims the same key. The minute rides as the claim's VALUE (see claimGoalScoreKey) so the VAR collision rule can tell a correction from a disallowed-then-real goal. Callers pass the FotMob-verified post-goal score (feed: verifyFeedGoal's score; mustCover: mcGoalScore's frozen score); a goal with no verified score falls back to the text key (as before). The old minute form lives on as goalEvKeyOld, read-only, for the 6h migration window.
const goalEvKeyOld = (fmId, min) => `ev:goal:fm${fmId}:${goalMin(min)}`; // 2026-11-29 (audit Pass A, E2): PRE-DEPLOY minute key — migration READ only (never written). A goal posted before this deploy claimed this key; a post-deploy re-fire probes it before claiming the score key, so the deploy boundary cannot double-post.
```

## A.3 claimGoalScoreKey — OPEN-09 (VAR collision rule)

worker.js L8560–L8595 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

Claim VALUE is `"actor:minute"`; a store error on the value read is "held, minute unknown" (fail-closed).

```js
async function claimGoalScoreKey(env, fmId, score, min, actor) { // 2026-11-29 (audit Pass A, E2): claim the score key for one goal, with the trio's VAR collision rule (Opus) + the 6h migration read. Returns {ok:true, key} when the key (or the :b key) was claimed, {ok:false, why, key} otherwise. The claim VALUE is "actor:minute" so a later fire can read the stored minute back (d1ClaimGetAny). Never throws: a store error on the value read is "held, minute unknown" (fail-closed — a missed post is recoverable via the FT sweep, a duplicate is not).
  const key = goalEvKey(fmId, score);
  const val = String(actor || "goal") + ":" + String(min ?? "");
  // Migration read (Opus): a pre-deploy post claimed the minute key — a
  // re-fire inside the 6h window must see it. Fail-open on unreadable.
  try {
    if (min !== "" && min != null) {
      const old = await claimHeld(env, goalEvKeyOld(fmId, min));
      if (old.held) { try { await guardLog(env, "dup_goal_migrated", `fm${fmId} ${score} min=${min} — pre-deploy minute key held`, [String(actor || "goal")]); } catch {} return { ok: false, why: "dup_migrated", key }; }
    }
  } catch {}
  let ok = false;
  try { ok = await claimOnce(env, key, evClaimTtl("goal"), val); } catch { ok = false; }
  if (ok) return { ok: true, key };
  // Held: read the stored minute. |stored-new| <= 3 is the SAME goal
  // re-reported a minute off (Gomes 27'->26'): suppress, never re-post.
  // A bigger gap is a VAR-disallowed goal followed by a real one at the
  // same score: claim the :b key so the real goal posts.
  const newMin = minTrue(min);
  if (!Number.isFinite(newMin)) return { ok: false, why: "dup", key }; // no minute to compare: suppress, never guess a :b
  let stored = null;
  try { stored = await d1ClaimGetAny(env, key); } catch { stored = null; }
  const oldMin = stored != null ? minTrue(String(stored).split(":").pop()) : NaN;
  if (Number.isFinite(oldMin)) {
    if (Math.abs(oldMin - newMin) <= 3) {
      try { await guardLog(env, "dup_goal_corrected", `fm${fmId} ${score} old=${oldMin} new=${newMin}`, [String(actor || "goal")]); } catch {}
      return { ok: false, why: "dup_goal_corrected", oldMin, key };
    }
    const keyB = key + ":b";
    let okB = false;
    try { okB = await claimOnce(env, keyB, evClaimTtl("goal"), val); } catch { okB = false; }
    if (okB) return { ok: true, key: keyB, disallowed: true };
    return { ok: false, why: "dup", key: keyB };
  }
  return { ok: false, why: "dup", key };
}
```

## A.4 evClaimTtl — OPEN-10 / OPEN-11

worker.js L7284–L7287 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

Returns SECONDS: goal 48*3600, ht/ft/red/var/pen 6*3600, everything else 30*60. The L6327 comment saying "GOALS keep 6h" is historical; the body is 48h since 2026-11-29 audit Pass A. `ko:shared:` TTL is 6h via `KO_SHARED_TTL = 6 * 3600` (L8511).

```js
function evClaimTtl(kind) { // 2026-11-25 (duplicate Sabah-Barcelona HT, 41 min after the original): HT/FT/RED dedupe claims use 6h (goals 48h since 2026-11-29 audit Pass A) — the feed keeps re-firing the same actor item while it stays in the actor window, so a 30-min TTL expired (~19:02Z) and the next re-attempt (19:13Z) re-posted. KO keeps 30 min here: it is already covered by the 6h ko:shared: key. The v89 orphan rationale does not re-open: publish happens in the same tick as the claim, and the Bellingham try/catch releases every claim on any throw between claim and publish — a held claim can only block a retry of the same single-instance event (one HT and one FT per match; reds are per-player/minute keys), never a different legitimate post.
  if (kind === "goal") return 48 * 3600; // 2026-11-29 (audit Pass A, E2 — GPT-6.2, trio divergence pick): the successful goal seal lives 48h, not 6h — a goal re-fire a day later (Gomes: first post 19:10 CET, re-fire 01:01 CET) must still collide. The Bellingham try/catch still releases the claim on any publish failure, so the orphan window only grows for a tick killed between claim and publish (Worker hard timeout); that is the accepted trade-off, flagged in the PR body. ht/ft/red/var/pen stay 6h.
  return (kind === "ht" || kind === "ft" || kind === "red" || kind === "var" || kind === "pen") ? 6 * 3600 : 30 * 60; // 2026-11-27 (P2-28): var/pen join the 6h set — same single-instance-per-match rationale as reds (same-tick publish + Bellingham try/catch release)
}
```

```js
const KO_SHARED_TTL = 6 * 3600; // 2026-11-27 (P1-20): the manual-KO shared/fm claims live 6h — match identity, like the detector's ko:shared: key (the v89 "no unconditional 6h TTL" rule explicitly allows the KO shared key 6h). A named constant, not a literal, so the v89 regex (which counts claimOnce(..., 6 * 3600) literals) is not tripped by this allowed 6h.
```

## A.5 claimMinKeys — OPEN-09 (minute-key backstop)

worker.js L7483–L7531 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

Returns the claimed keys, or null on dup (releasing any keys claimed in the call first).

```js
async function claimMinKeys(env, kind, ar, actor, ttl = 30 * 60, score = "", eventDay = "") { // 2026-11-17 v81: claim the minute keys for the event — scorer keys min-1/min, nameless min-1/min/min+1 — so two renderings of ONE event whose minutes differ by one (Saudi 50' vs 51') still collide. Returns the claimed ["ev:..."] keys (empty array when the caption carries no minute — nothing to claim), or null when a key was already claimed (dup) — any keys claimed in this call are released first. The caller releases the returned keys on post failure (v78 pattern). 2026-11-20 (duplicate Ronaldo goal): GOALS use a 48h TTL (2026-11-29 audit Pass A: the feed/mustCover cross-path dedupe must survive past midnight — a 23:xx goal re-fired after 00:00 must still collide on the score key); other kinds keep 30 min. 2026-11-25 (duplicate Sabah-Barcelona HT): HT/FT/RED use 6h too, via evClaimTtl — the feed keeps re-firing the same actor item past the 30-min window and the duplicate fired 41 min after the original. 2026-11-27 (sports audit E1): score is the optional FotMob-verified post-goal scoreline "H-A" (feed path: verifyFeedGoal; sweep/live mustCover path: mcGoalScore) — "" keeps today's keys. 2026-11-29 (audit Pass A, E2): eventDay is the optional FIXTURE day ("YYYY-MM-DD") — the minute keys are day-scoped, and a wall-clock day splits a goal re-fired after midnight (Gomes 27'->26'). Callers that know the fixture day pass it (mustCover: the sweep day; feed: the item's indexedAt day); callers that do not keep the wall-clock default, so the 6-arg call sites and their tests are untouched. The score key (ev:goal:fm<id>:<h>-<a>) is the binding dedupe — the minute keys are the backstop.
  const base = evMinKey(kind, ar, eventDay || undefined); // 2026-11-29 (audit Pass A, E2): the 7th param is OPTIONAL with the wall-clock default — the 2026-11-27 chunk03 P0-1 revert (a required 7th param broke 7 pins) does not re-open. Feed residual: the feed's event day is the item's indexedAt day, so a re-fire indexed after midnight still splits the minute keys — the score key blocks that dup, not the minute keys.
  if (!base) return [];
  const m = base.match(/\|([\d+]+)$/);
  if (!m) return [];
  const raw = m[1];
  const gm = goalMin(raw);
  const sk = minScorerKey(kind, ar);
  const basePrefix = base.slice(0, base.lastIndexOf("|") + 1); // "goalmin|day|teamA|teamB|"
  // 2026-11-21 (One Gate leftovers, code-trace class 12): the ±1 tolerance dropped REAL adjacent-minute goals (44' + 45' in one match
  // collide: each claims min-1/min/min+1 with a teams-only key). The minute key now carries the event's scorer (surname, Arabic-normalised)
  // when the caption names one, so two DIFFERENT scorers a minute apart no longer collide — while the SAME event re-reported a minute
  // off (v74/v81: 37' Abdueli vs 38' Abduweli) still collides via the scorer keys. A named event ALSO claims its exact-minute scorer-less
  // key, so it still collides with a NAMELESS rendering of the same event (Saudi red 50' nameless vs 51' Lajami). Nameless events keep
  // today's scorer-less ±1. Minutes are TRUE minutes (goalMin: "90+4" -> 94; the old parseInt neighbours 89/91 never matched anything).
  // Residual: the same scorer twice in adjacent minutes (a brace at 44' + 45') still collides on the scorer keys — the FT post carries
  // both scorers, as before. 2026-11-27 (sports audit E1, Kabongo 44' + 46' with the first mis-minuted 45'): that residual is FIXED when
  // the caller supplies the verified post-goal score — scorer keys become sk|gm|score, sk|gm-1|score. Distinct goals always change the
  // scoreline (monotonic), so a 1'-apart brace never collides; a re-report of the same goal carries the same post-goal score and still
  // collides. Callers that cannot supply a score keep today's behaviour (fail-open). 2026-11-26 (sports audit, Fernandes 48' pen + 50'): the scorer-key window was {gm-1, gm, gm+1} and a brace
  // 2' apart collided on the shared gm+1 key (48' claimed 47/48/49, 50' claimed 49/50/51) — the 50' goal was dropped as a duplicate and
  // never posted. The window is now {gm, gm-1} for named events: 1'-off re-reports still collide (a 48' goal re-reported at 49' claims
  // 49/48; at 47' claims 47/46), a 2'-apart brace does not. Nameless events keep {gm-1, gm, gm+1} (no scorer to separate them).
  const sc = /^\d+-\d+$/.test(String(score || "").trim()) ? String(score).trim() : ""; // 2026-11-27 (sports audit E1): the verified post-goal scoreline "H-A" — a malformed/absent score fails open to today's keys
  // 2026-11-27 (N-P2-1): a named event ALSO claims its exact-minute scorer-less key, so it still collides with a NAMELESS rendering of the same event (Saudi red 50' nameless vs 51' Lajami) — but two DIFFERENT scorers in the same minute collided on that one alias key and the second goal was suppressed. The alias is therefore claimed LAST, on its own, carrying the scorer as its owner value ("scorer:<sk>"); if it is already held, the holder's value decides: a different "scorer:" holder is a different scorer's goal (proceed WITHOUT the alias — the scorer keys are the dedupe for this event, and a nameless re-render of it is still suppressed by the other event's alias, which is correct: this event already posted); the same scorer is our own event's other form (dup); any other holder is a nameless rendering (ambiguous — fail closed, as before); an unreadable holder (store outage) fails OPEN, per the claims-must-never-kill-a-post rule.
  const want = [];
  if (sk) {
    for (const r of [...new Set([String(gm), String(gm - 1)])]) want.push(basePrefix + sk + "|" + r + (sc ? "|" + sc : ""));
    want.push(basePrefix + String(gm)); // exact-minute scorer-less key: stays score-less, so it still collides with a nameless rendering of the same event
  } else {
    for (const r of [...new Set([String(gm), String(gm - 1), String(gm + 1)])]) want.push(basePrefix + r);
  }
  // 2026-11-27 (N-P2-1): for a named event the alias is the LAST element of want — it is claimed separately below (owner "scorer:<sk>"), not in the batch, so two different scorers in the same minute no longer collide on it.
  const scorerWant = sk ? want.slice(0, -1) : want, aliasWant = sk ? want[want.length - 1] : "";
  const keys = [];
  for (const w of scorerWant) keys.push("ev:" + (await sha16(w)));
  const oks = await claimMany(env, keys.map((k) => ({ k, ttl, v: actor }))); // DO RADICAL (2026-11-19): one kc_claims DO call (was 3 kc_claim calls); falls back to per-key claimOnce on DO failure
  if (!oks.every(Boolean)) { for (let i = 0; i < keys.length; i++) if (oks[i]) await unclaim(env, keys[i]); return null; } // release the ones we just claimed (dup path)
  if (!aliasWant) return keys;
  const aliasKey = "ev:" + (await sha16(aliasWant));
  const aliasOk = (await claimMany(env, [{ k: aliasKey, ttl, v: "scorer:" + sk }]))[0];
  if (aliasOk) return [...keys, aliasKey];
  let holder = null;
  try { holder = await d1ClaimGetAny(env, aliasKey); } catch { holder = null; } // D1 value, else DO/KV value, else null; never throws
  if (holder == null) return keys; // unreadable (store outage): fail open — claims must never be the reason a post dies
  if (String(holder).startsWith("scorer:") && String(holder) !== "scorer:" + sk) return keys; // a different scorer's named event holds the alias: distinct goal, proceed without it
  for (const k of keys) await unclaim(env, k); // same scorer, or a nameless rendering: dup / ambiguous — release and fail closed
  return null;
}
```

## A.6 koDropKey / koDropMark / koDroppedFor — OPEN-13

worker.js L2547–L2561 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

`koDropMark` writes `ko:drop:<day>:<sorted pair>` with TTL 21600 s (6h) via `env.STATE.put`. "Gate #2" is the `ko_missing` hold in `run__0` (L6186–L6187, see A.7): a follow-up for a dropped fixture is held when `koDroppedFor` is true.

```js
function koDropKey(day, home, away) { // marker claimed when a KO is DROPPED as phantom (contradicted status or score-suspect): its follow-up goal/HT is held by gate #2. Sorted pair, day-scoped, 6h TTL like the KO claims.
  const a = teamKey(home).k, b = teamKey(away).k;
  return "ko:drop:" + day + ":" + [a, b].sort().join(":");
}
async function koDropMark(env, home, away, day) { // record a dropped-phantom KO; best-effort, never throws
  try { await env.STATE.put(koDropKey(day, home, away), "1", { expirationTtl: 21600 }); } catch {}
}
async function koDroppedFor(env, sc, day) { // true when a KO for this fixture was dropped as phantom today or yesterday (UTC-midnight boundary). Never throws; a STATE failure reads as "not dropped" (fail open — a store outage must not swallow a live goal/HT; the KO gate itself already stopped the phantom KO).
  try {
    for (const d of [day, ymdShift(day, -1)]) {
      if (await env.STATE.get(koDropKey(d, sc.home, sc.away))) return true;
    }
    return false;
  } catch { return false; }
}
```

## A.7 Gate #2 (ko_missing hold) — OPEN-13

worker.js L6181–L6204 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

CONTEXT WINDOW (mid-function slice of `run__0`, not a standalone function — shown for the gate call site). Enclosing function: `run__0` (L5703). The hold fires only when the blocklist misses (L6195 comment) — see also the L5825 comment block.

```js
      // exist — dry previews keep today's behaviour).
      if (!dry && (kind === "goal" || kind === "ht") && (top || arab || sauBothBig || isFinalPost) && card && card.homeEn && card.awayEn) {
        const koDay = ymd(new Date(p.indexedAt));
        let koBad = false;
        try { koBad = await koDroppedFor(env, { home: card.homeEn, away: card.awayEn, league: card.lgEn || "" }, koDay); } catch {}
        if (koBad) { await guardLog(env, "ko_missing", ar, [actor, kind, "ko-dropped-phantom"]); blockedAny = true; continue; }
      }
      // owner 2026-11-14: kickoff posts EVEN when the lineup card is already out (KO_MERGE suppression removed — the lineup and the kickoff are different posts)
      if (kind === "ht" || kind === "red" || kind === "var" || kind === "pen") {
      // 2026-11-26 (CRB–CSC radical fix, PR B): HT/red/VAR/pen have no
      // verify hook of their own, so the fixture-truth gate runs HERE,
      // after gate #2 (ko_missing) and before the day-cap. Settled E6
      // contract (2026-11-27, P2-21): the top-of-loop blocklist fires
      // FIRST and DROPS a proven phantom's follow-up (truth_blocked, mark
      // advances); gate #2 holds only when the blocklist misses (marker
      // present, block absent — E8). A postponed/cancelled/suspended/
      // abandoned fixture DROPs the item + blocklist + trust −25.
      // Not-started/absent/unknown HOLD (blockedAny); an outage HOLDS
      // these kinds too — the outage fail-open covers goals/FTs ONLY,
      // never a red/VAR/pen.
      // Live/finished PASS to the item's own verification below (P0-4/P0-5,
      // 2026-11-27): the HT score and the red/VAR/pen event are now checked
      // against FotMob's matchDetails — the truth gate alone only proves the
      // fixture is live, never the score or the event.
```

## A.8 "d1: no binding" call sites — OPEN-01 (call-site half)

worker.js L618–L622 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

FINDING: the four D1 helpers THROW `Error("d1: no binding")` when `d1db(env)` is falsy — they do not return/log the string. This is in tension with CONTRACT.md C-D1-06 ("does not throw"); that clause needs a trio/owner correction, NOT a code change here. The D1 schema half of OPEN-01 is still blocked (see the SS14 report: guard-token D1 query 403s, code 7403).

```js
const d1db = (env) => { const db = env && env.DB; if (!db) return null; try { return typeof db.withSession === "function" ? db.withSession("first-primary") : db; } catch { return db; } };
async function d1Run(env, sql, params) { const db = d1db(env); if (!db) throw new Error("d1: no binding"); return db.prepare(sql).bind(...(params || [])).run(); }
async function d1All(env, sql, params) { const db = d1db(env); if (!db) throw new Error("d1: no binding"); return db.prepare(sql).bind(...(params || [])).all(); }
async function d1First(env, sql, params) { const db = d1db(env); if (!db) throw new Error("d1: no binding"); return db.prepare(sql).bind(...(params || [])).first(); }
async function d1Batch(env, stmts) { const db = d1db(env); if (!db) throw new Error("d1: no binding"); return db.batch(stmts.map(([sql, params]) => db.prepare(sql).bind(...(params || [])))); }
```

## A.9 posted_fixtures insert verb — OPEN-02

worker.js L2632–L2643 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

ANSWERED from code: `INSERT OR REPLACE INTO posted_fixtures` (L2639, `postFixtureRecord`). A duplicate row is an OVERWRITE, not an error and not a no-op.

```js
async function postFixtureRecord(env, rec) {
  try {
    if (!d1On(env)) return false;
    const { fmId, home, away, day, league, kind, score, postId, actor, via } = rec || {};
    if (!home || !away || !kind) return false;
    const id = fmId ? String(fmId) : ("pair:" + (teamKey(home).k || home) + "|" + (teamKey(away).k || away));
    const d = day || ymd(new Date());
    await d1Run(env, "INSERT OR REPLACE INTO posted_fixtures (fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, d, kind, postId || "", score || "", home, away, league || "", actor || "", via || "", Date.now()]);
    return true;
  } catch { return false; }
}
```

## A.10 KO seal-source order — OPEN-14

CORRECTION TO THE PREMISE: the only reference CONTRACT.md cites,
L844 (now L1019), is NOT about KO sealing. It is a comment inside
`d1Backfill` about legacy `st:<comp>:<day>` keys: "the runtime seal
check for them stays as-is" — "them" = the legacy standings keys,
"seal check" = the standings round-seal check. There is NO KO
seal-source order in the evidence because L844 never described one.
CORRECTION (11 Dec 2026, items 3+6(b)): that premise was wrong — the
extractor missed the Auxerre choke point `koSealSource`/`koSealedFor`/
`hasInMatchPost`; see §A.11, which supersedes this section. What the code
DOES have is a KO DECISION chain (below): the detector
(`kickoffTick`, ESPN + FotMob + 365Scores) and the feed verifier
(`verifyFeedKo` → `fixtureTruth` → FotMob matchDetails), gated by
`koDecide` (pre→in flip), `koGatePass` (league/both-big gates) and
the `ko:claim:` / `ko:shared:` / `ko:fm:` claims. No function named
"seal" seals a KO; "seal" in this file means the standings-round
seal (`standingsRun` seals the round key), the cup seal and the
marker/seal writes in the publish tail. Whether the KO decision
chain below IS the answer to OPEN-14, or OPEN-14 needs a trio
verdict on what "seal" should mean for KO, is banked TRIO-OWNED.

## A.10.1 L1019 context (the "seal check for them" antecedent)

worker.js L1012–L1021 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

CONTEXT WINDOW (mid-function slice of `d1Backfill`, not a standalone function — shown for the comment's antecedent).

```js
 try { await guardLog(env, "d1_cleanup_fail", String((e && e.message) || e).slice(0, 80), ["d1"]); } catch {} }
}
// Backfill: enumerate the DO's kc: rows (kc_list op, paginated) and INSERT OR IGNORE
// them into D1. Idempotent — safe to re-run. Runs via GET /?d1backfill=1&t=<BULLETIN_TOKEN>,
// one page per request (cursor = last DO key); returns {done, next, inserted, tables}.
// Source of truth is the DO (truth since 27 Oct); KV is not enumerated.
// Legacy st:<comp>:<day> keys are SKIPPED (no round number in the key — the runtime
// seal check for them stays as-is). tick:lock and ko: state-machine keys stay in DO.
// Skips kc_del tombstones (N-P0-7) and expired rows (N-P1-12); a default 24h TTL
// applies only to live legacy entries with no expiry, and a missing value never
```

## A.10.2 fixtureTruthDecide (pure FotMob-details → state)

worker.js L2399–L2435 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

```js
function fixtureTruthDecide(det, sc, nowMs) {
  if (!det) return { state: "unknown", score: null, clock: null, why: "U1-fotmob-down" }; // no details at all (fetch failed) is unknown, not not-started
  const st = det?.header?.status || {};
  const reasonKey = String(st.reason?.longKey || st.reason?.long || "").toLowerCase();
  const reasonShort = String(st.reason?.short || "").toUpperCase();
  const scoreOf = () => { // orient the header score to sc (home/away), or null.
    // FotMob header.teams is ORDERED [home, away] — there is NO isHome field
    // (verified live 26 Nov 2026 on 5989893 + 5897682); the teamKey check
    // guards a swap, and an unrecognised name trusts the order.
    try {
      const ts = det?.header?.teams || [];
      if (ts.length < 2 || !sc) return null;
      const hs = +ts[0].score, as = +ts[1].score;
      if (Number.isNaN(hs) || Number.isNaN(as)) return null;
      const firstIsHome = teamKey(ts[0].name || "").k === teamKey(sc.home || "").k;
      const firstIsAway = teamKey(ts[0].name || "").k === teamKey(sc.away || "").k;
      if (firstIsHome) return { hs, as };
      if (firstIsAway) return { hs: as, as: hs };
      return { hs, as };
    } catch { return null; }
  };
  if (reasonKey.includes("postpon") || reasonShort === "PP") return { state: "postponed", score: null, clock: null, why: "P5-postponed" };
  if (reasonKey.includes("suspend")) return { state: "suspended", score: null, clock: null, why: "P5-suspended" };
  if (reasonKey.includes("abandon")) return { state: "abandoned", score: null, clock: null, why: "P5-abandoned" };
  if (reasonKey.includes("cancel") || st.cancelled) return { state: "cancelled", score: null, clock: null, why: "P5-cancelled" };
  if (st.finished) return { state: "finished", score: scoreOf(), clock: null, why: "C3-finished" };
  if (st.started) return { state: "live", score: scoreOf(), clock: fmClock(det), why: "C5-live" };
  const koMs = Date.parse(st.utcTime || "");
  if (!Number.isNaN(koMs) && (nowMs || Date.now()) - koMs > 15 * 60000) return { state: "postponed-late", score: null, clock: null, why: "P5-postponed-late" };
  // 2026-11-29 (Batch F Q2, trio 3/3): reason codes on not-started — only a
  // genuinely future KO is phantom evidence. A KO within 15 min on a stale
  // pre-KO snapshot (stale_prekick) or a missing/unparseable utcTime (no_ko)
  // is the same inference class as postponed-late: never flag it.
  if (Number.isNaN(koMs)) return { state: "not-started", score: null, clock: null, why: "U5-not-started:no_ko" };
  if (koMs > (nowMs || Date.now())) return { state: "not-started", score: null, clock: null, why: "U5-not-started:ko_future" };
  return { state: "not-started", score: null, clock: null, why: "U5-not-started:stale_prekick" };
}
```

## A.10.3 fixtureTruth (resolve + outage classification)

worker.js L2436–L2487 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

```js
async function fixtureTruth(env, opts) { // {state, fmId, score, clock, source, why, outage} — never throws. Resolves the fixture via fmFindMatch (today+yesterday bundles, league-filtered); a null match is "absent" UNLESS both day bundles failed to load, which is a total FotMob outage ("unknown" + outage:true).
  try {
    const { home, away, league, actor, lgKey } = opts || {};
    const sc = { home: home || "", away: away || "", league: league || "" };
    const wantKey = (lgKey !== undefined && lgKey !== null) ? lgKey : feedLeagueKey(league, actor); // an explicitly-passed "" is a team-only lookup (the manual path: the league string is ambiguous) — it must NOT fall back to feedLeagueKey (|| treats "" as falsy)
    const mid = await fmFindMatch(env, sc, wantKey);
    if (!mid) {
      let outage = false;
      try {
        const today = ymd(new Date());
        const b0 = await fmBundleCached(env, today);
        const b1 = await fmBundleCached(env, ymdShift(today, -1));
        outage = !b0 && !b1; // fmBundleCached reuses fmFindMatch's cached promises — no extra fetches
      } catch {}
      if (outage) return { state: "unknown", fmId: null, score: null, clock: null, source: "fotmob", why: "U1-fotmob-outage", outage: true };
      return { state: "absent", fmId: null, score: null, clock: null, source: "fotmob", why: "U1-no-match" };
    }
    const det = await fmDetails(env, mid); // cached per invocation — the decide below costs no extra fetch
    const d = fixtureTruthDecide(det, sc);
    // 2026-11-27 (P1-5): the fixture's SCHEDULED day (FotMob utcTime) rides
    // along so blocklist callers can check the day-scoped fmId key — a
    // replayed fixture's utcTime is its new day, so a block written for the
    // original day no longer matches. Null when FotMob carries no utcTime.
    let fday = null;
    try { const utc = det?.header?.status?.utcTime; if (utc && !Number.isNaN(Date.parse(utc))) fday = ymd(new Date(utc)); } catch {}
    // 2026-11-28 (cards radical fix #3): central ESPN-live corroboration — the
    // detector's ko_truth_override lived ONLY in the kickoff path, so every other
    // consumer (feed hooks, lineup/manual paths, the watchdog) re-derived the same
    // stale hold every tick. A soft-hold state (TRUTH_SOFT_HOLD: not-started /
    // postponed-late / absent / unknown — inferred or silence, never a proven
    // death) becomes "live" when ESPN says the fixture is "in" AND the scheduled
    // KO is 8+ min old (past FotMob's normal lag; postponed-late already implies
    // >15 min). Reason-based states are NOT in TRUTH_SOFT_HOLD and are never
    // overridden. The KO time comes from the det's utcTime; with no det
    // (absent/unknown) there is no KO time to check, so the override stays with
    // the detector-local branches (which have the event date). Never throws — an
    // ESPN failure leaves the FotMob verdict untouched.
    if (TRUTH_SOFT_HOLD.includes(d.state)) {
      try {
        const koMs = Date.parse(det?.header?.status?.utcTime || "");
        if (!Number.isNaN(koMs) && Date.now() - koMs >= 8 * 60000 && await espnLiveCheck(env, sc, fday || ymd(new Date()))) {
          // the override moved here from the detector (PR #3) — the forensic
          // line moves with it, so every consumer sees the override, not
          // just the kickoff path (the A2 pin in test-yanga-mca-truth-hold).
          try { await guardLog(env, "ko_truth_override", `${sc.home} vs ${sc.away} — ${sc.league} :: ESPN live 8+ min beats FotMob ${d.state} (${d.why || "?"})`, ["espn", "fm" + (mid || "?")]); } catch {}
          return { ...d, state: "live", fmId: mid, source: "espn-live", day: fday, why: "ko_truth_override" };
        }
      } catch {}
    }
    return { ...d, fmId: mid, source: "fotmob", day: fday };
  } catch { return { state: "unknown", fmId: null, score: null, clock: null, source: "fotmob", why: "U1-error" }; }
}
```

## A.10.4 koVerdict (state → confirmed/contradicted/unknown)

worker.js L2496–L2506 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

```js
function koVerdict(state) {
  if (state === "live") return { v: "confirmed", why: "C5-started" };
  if (state === "finished") return { v: "contradicted", why: "P5-finished" };
  if (state === "postponed") return { v: "contradicted", why: "P5-postponed" };
  if (state === "cancelled") return { v: "contradicted", why: "P5-cancelled" };
  if (state === "suspended") return { v: "unknown", why: "U5-suspended" };
  if (state === "abandoned") return { v: "unknown", why: "U5-abandoned" };
  if (state === "postponed-late") return { v: "unknown", why: "U5-postponed-late" };
  if (state === "not-started") return { v: "unknown", why: "U5-not-started" };
  return { v: "unknown", why: "U1-fotmob-down" };
}
```

## A.10.5 verifyKoDecide + verifyFeedKo (feed-path KO verifier)

worker.js L2531–L2546 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

```js
function verifyKoDecide(det, sc) { // PURE KO decision on fetched details (null = FotMob down): {v: "confirmed"|"contradicted"|"unknown", why}. Routed through fixtureTruthDecide (radical fix, PR A) so the KO verdict and the fixture-truth state can never disagree: the reason is checked FIRST (a reason-postponed fixture is contradicted even when cancelled is false), and a started=false fixture whose KO passed >15 min ago is postponed-late (unknown — an inferred state, never contradicted), not merely "not started".
  if (!det) return { v: "unknown", why: "U1-fotmob-down" };
  return koVerdict(fixtureTruthDecide(det, sc).state);
}
async function verifyFeedKo(env, sc, actor, lgKey) { // {v, why, mid, outage?} — mirrors verifyFeedFt; FAIL-CLOSED on unknown. Routed through fixtureTruth (radical fix, PR A): a total FotMob outage is now U1-fotmob-outage + outage:true, distinct from an absent fixture (U1-no-match) — the caller holds the KO either way, but the outage is visible to the audit (design §5.3). lgKey (2026-11-28, Yanga–MCA follow-up, Opus Fix 6): an explicitly-passed canonical league key is forwarded to fixtureTruth — the feed path used to resolve team-only for leagues feedLeagueKey cannot map (CAF, UCL), while the detector resolves league-scoped; one resolver, one fixture. Undefined keeps today's feedLeagueKey fallback.
  try {
    const t = await fixtureTruth(env, { home: sc.home, away: sc.away, league: sc.league, actor, lgKey });
    if (t.state === "absent") return { v: "unknown", why: "U1-no-match", mid: null };
    if (t.state === "unknown") return { v: "unknown", why: t.why || "U1-fotmob-down", mid: null, outage: !!t.outage };
    // 2026-11-27 (Luna N-P0-3): the FotMob-verified fixture score rides
    // along (null when the fixture has no header score) so run__0 can
    // compare a non-0–0 KO claim against it; the caller falls back to the
    // posted-goals sum when it is null.
    return { ...koVerdict(t.state), mid: t.fmId, day: t.day || null, score: t.score || null };
  } catch { return { v: "unknown", why: "U1-error", mid: null }; }
}
```

## A.10.6 KO key constructors

worker.js L8546–L8556 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

Includes `koKey` (L8501), `koSharedKey` / `koFmKey` (L8509–8510) and `KO_SHARED_TTL` (L8511).

```js
const koKey = (e) => `ko:${ymd(new Date(e.date))}:${e.id}`;
// 2026-11-16 (radical, Somalia-Ghana double KO): ONE kickoff post per match, whichever
// path detects it first. The feed path (run) and the ESPN detector (kickoffTick) are
// independent and their existing dedupes do NOT coincide: run claims ev:+sha16(evKey("ko",ar))
// (caption-based), kickoffTick claims ko:fire:+espnId, and bufferPost's pub: claim hashes
// [text,image] which differ when crests/tagify vary. So both posted the same KO 59 s apart
// (detector 15:03:44Z, feed 15:04:43Z). This shared key is match-identity only
// (sorted normalised teamKeys + day) — claimed by BOTH paths before any publish.
const koSharedKey = (home, away, day) => { const ks = [teamCanon(home), teamCanon(away)].sort(); return `ko:shared:${day}:${ks[0]}:${ks[1]}`; }; // 2026-11-27 (P2-29): teamCanon (Arabic) — "FSV Mainz 05" vs "Mainz" no longer split the shared KO key
const koFmKey = (day, fmId) => `ko:shared:${day}:fm${fmId}`; // 2026-11-25 (Sabah FA/FK double KO): canonical KO identity — the FotMob match id, identical whatever spelling the feed/ESPN/FotMob use for the teams. Claimed by BOTH KO paths (feed run__0 + detector kickoffTick) alongside the pair key above; either key coinciding stops the duplicate. The pair key is spelling-derived and can split again on the next unseen suffix; this one cannot — fmFindMatch's prefix fallback resolves even a split spelling to the same id when the pair is unique that day (Sabah FA vs Sabah FK both resolve to 6106421).
const KO_SHARED_TTL = 6 * 3600; // 2026-11-27 (P1-20): the manual-KO shared/fm claims live 6h — match identity, like the detector's ko:shared: key (the v89 "no unconditional 6h TTL" rule explicitly allows the KO shared key 6h). A named constant, not a literal, so the v89 regex (which counts claimOnce(..., 6 * 3600) literals) is not tripped by this allowed 6h.
```

## A.10.7 koClaimKey / koHeldKey / koPostedKey + claim fns

worker.js L8630–L8635 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

```js
const koPostedKey = (day, id) => `ko:posted:${day}:${id}`; // 2026-11-27 (P2-1, goalbot deep audit): the separate "posted?" marker — written only on a VERIFIED post (kickoffTick posted:true), never on make_accepted/ap_accepted (handed-off stays covered by the held claims). The rescue window reads this instead of the ko: state value, so "seen" and "posted" stop being the same thing.
const koHeldKey = (day, id) => `ko:held:${day}:${id}`; // 2026-11-28 (Yanga–MCA, Fix 1): persistent "this KO was truth-held" marker — a module-level Set would NOT survive Worker isolate restarts, and the hold branch writes NO state (next=prev), so the extension would die with the isolate. Day+id scoped, KO_STATE_TTL (2d); deleted when the KO posts.
const koClaimKey = (day, id) => `ko:claim:${day}:${id}`; // 2026-11-28 (tick_overlap PR 3): per-KO atomic claim — DISTINCT from the ko: state key (koKey above holds the state value; this key is the flip-path guard). Claimed FIRST in kickoffTick's claim order, before koSharedKey; held through make_accepted/ap_accepted like the other claims; released on any publish failure; overwritten with a 24 h "posted" dedupe after a verified post.
async function koClaimTake(env, day, id) { return claimOnce(env, koClaimKey(day, id), 90, "espn"); } // 2026-11-28 (tick_overlap PR 3): TTL 90 s, value "espn" like the other KO claims
async function koClaimRelease(env, day, id) { await unclaim(env, koClaimKey(day, id)); } // 2026-11-28 (tick_overlap PR 3): the publish-failure release
async function koClaimMarkPosted(env, day, id) { const k = koClaimKey(day, id); try { if (env.STATE.putBatched) await env.STATE.putBatched(k, "posted", { expirationTtl: 86400 }); else await env.STATE.put(k, "posted", { expirationTtl: 86400 }); } catch {} } // 2026-11-28 (tick_overlap PR 3): 24 h "posted" dedupe overwrite (Fable's detail) — direct put, not claimOnce: this tick already holds the key, so the put extends it. A lost batch is acceptable (the ko:posted: marker + the "in" state are the primary dedupe).
```

## A.10.8 koPublish (KO publish tail)

worker.js L9073–L9104 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

```js
async function koPublish(env, ar, image, top, ev, kind = "ko", via = "detector") { // run__0's publish tail for a ko event: chain, then Make (AP overflow when the Make month is spent); returns {via, postId} — guard_block / dup_block / quota_skip / make_cap mean nothing went out. kind/via (DESIGN §7.1): the posted-fixture record's kind and path — kickoffTick passes ("ko","detector"), mcPublish passes its kind + ("manual"|"mustcover").
  if (env.ENABLED === "false") return { via: "disabled" }; // 2026-11-27 (N-P1-14): master switch — the detector/mustCover/manual tail never publishes while off. Only an EXPLICIT "false" disables: production always sets ENABLED, and the de facto contract is unset = allowed (test-audit-2026-11-24 drives mcPublish live with ENABLED unset). Callers release their claims on "disabled" exactly like any other publish failure; the publish step is gated, not the detection work above it.
  const rec = async (postId, handed) => { // P1-6 (audit 2026-11-27): every delivered post gets a posted-fixture row — chain posts (postId "" — bufferPost returns no id) AND Make/AP hand-offs (best-effort post id from makeAccept). koPublish is the shared tail for detector KOs and for mustCover/manual (via mcPublish), so one recorder here covers all three.
    try { const psc = kind === "ko" ? null : parseScore(ar); await postFixtureRecord(env, { fmId: (ev && (ev.detFm || ev.fmId)) || (ev && String(ev.id || "").startsWith("fm") ? String(ev.id).slice(2) : null), home: ev?.home || "", away: ev?.away || "", day: (ev && ev.koDay && /^\d{8}$/.test(ev.koDay)) ? ev.koDay : (ev?.date ? ymd(new Date(ev.date)) : ymd(new Date())), league: ev?.lgName || "", kind, score: psc ? psc.hs + "-" + psc.as : "", postId: postId || "", actor: via, via: handed ? via + ":" + handed : via }); } catch {} // F-WAVE P0-2 (2026-11-27): a manual KO's ev carries koDay, not date — the row must land on the event day like the claim does (kickoffTick evs have no koDay, so their date path is untouched) // (chunk04 P1-16) fmId from the already-resolved detFm (kickoffTick resolves it before calling); a KO caption has no score, so parseScore is skipped entirely for kind "ko"
  };
  const okb = await bufferPost(env, ar, image, "", "post", { imgDegradedWhat: kind + "_img_degraded" }); // 2026-11-28 (Yanga–MCA, Fix 5): the kind rides through so a degraded card logs <kind>_img_degraded (ko / goal / ft / ...)
  if (okb === true) { await rec("", ""); if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} } return { via: "chain:" + (LAST_VIA || "?"), postId: null }; }
  if (okb) return { via: String(okb) }; // guard_block / dup_block / quota_skip: nothing went out, no Make fallback
  const mon = "count:" + new Date().toISOString().slice(0, 7);
  const n = parseInt((await env.STATE.get(mon)) || "0") || 0; // (perfile g86, 2026-11-30) a corrupt stored count used to read NaN: the cap check below never tripped and the increment wrote "NaN" back, so the cap stayed bypassed all month — NaN is falsy, normalize to 0 once and the counter self-heals
  const apk = "apcount:" + new Date().toISOString().slice(0, 7);
  const useAP = env.AP_WEBHOOK && ((await env.STATE.get("aptest")) || (env.AP_OVERFLOW === "true" && (n >= (parseInt(env.MONTHLY_CAP || "480") || 480) || await zernioCapped(env)) && parseInt((await env.STATE.get(apk)) || "0") < 900)); // v91: AP fires on the Zernio DAILY cap too, not only the monthly cap
  if (useAP) {
    await env.STATE.delete("aptest");
    await env.STATE.put(apk, String(parseInt((await env.STATE.get(apk)) || "0") + 1), { expirationTtl: 3456000 });
    await env.STATE.put("aplast", JSON.stringify({ t: new Date().toISOString(), message: ar.slice(0, 120) }), { expirationTtl: 604800 });
    let apRes = { accepted: false, postId: null }; try { apRes = await makeAccept(env, env.AP_WEBHOOK, { target_page: "Kahwa sports", text: ar, image_url: image }); } catch { apRes = { accepted: false, postId: null }; }
    if (!apRes.accepted) { await env.STATE.put(apk, String(Math.max(0, parseInt((await env.STATE.get(apk)) || "0") - 1)), { expirationTtl: 3456000 }); return { via: "ap_failed" }; } // webhook refused: refund the AP count, do NOT claim a post (perfile p85, 2026-11-30 — mirrors the Make refund below; the old code burned one of the 900 monthly AP slots per refused webhook, so a sustained AP outage exhausted the cap and forced premature Make fallback)
    await guardLog(env, "ko_ap_accepted", ar, ["ko"]); // ActivePieces took the payload (webhook 2xx only) — Facebook delivery NOT verified; the KO is recorded as handed off, not posted
    await rec(apRes.postId, "ap_accepted");
    if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} } // 2026-11-30 (followup-d, g59 F2 mirror): the AP-accepted leg is a confirmed publish like Make — it was the only leg that posted no story (chain + Make both do)
    return { via: "ap_accepted", postId: apRes.postId || null };
  }
  if (n >= (parseInt(env.MONTHLY_CAP || "480") || 480)) return { via: "make_cap" }; // Make free = 1000 ops/month, 2 ops per post (perfile g86, 2026-11-30: a non-numeric MONTHLY_CAP used to parse to NaN and bypass the cap the same way as a corrupt count — fall back to the 480 default)
  await env.STATE.put(mon, String(n + 1), { expirationTtl: 3456000 });
  let mkRes = { accepted: false, postId: null }; try { mkRes = await makeAccept(env, env.MAKE_WEBHOOK, { message: ar, image, source: "espn:" + ev.id }); } catch { mkRes = { accepted: false, postId: null }; }
  if (!mkRes.accepted) { await env.STATE.put(mon, String(n), { expirationTtl: 3456000 }); return { via: "make_failed" }; } // webhook refused: refund the monthly count, do NOT claim a post
  await guardLog(env, "ko_make_accepted", ar, ["ko"]); // Make took the payload (webhook 2xx only) — Facebook delivery NOT verified; the KO is recorded as handed off, not posted
  await rec(mkRes.postId, "make_accepted");
  if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} }
  return { via: "make_accepted", postId: mkRes.postId || null };
}
```

## A.10.9 koDecide (pre→in flip state machine)

worker.js L8865–L8876 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

```js
function koDecide(prev, ev, now = Date.now()) {
  if (!ev || !ev.home || !ev.away) return { fire: false, next: prev, why: "no_teams" };
  if (prev === "post" || prev === "dead") return { fire: false, next: prev, why: "terminal" }; // terminal states never leave
  const stTxt = `${ev.stName || ""} ${ev.stDetail || ""}`;
  if (/suspend|abandon/i.test(stTxt)) return { fire: false, next: prev, why: /suspend/i.test(stTxt) ? "suspended" : "abandoned" }; // (chunk04 P0-1) a suspended/abandoned match may resume — hold, re-check next tick
  const dead = /postpon|cancel/i.test(stTxt); // (chunk04 P0-1) only postponement/cancellation is terminal-dead (KO_DEAD_RE also matches suspend/abandon, held above)
  if (ev.st === "post" || ev.st === "dead" || dead) return { fire: false, next: (ev.st === "dead" || dead) ? "dead" : "post", why: (ev.st === "dead" || dead) ? "dead" : "post" }; // F-WAVE chunk05 P1-14: fotmobDay's cancelled state ("dead") is terminal here too
  if (ev.st === "pre") return { fire: false, next: "pre", why: "pre" };
  if (ev.st !== "in") return { fire: false, next: prev, why: "unknown_state" };
  if (prev !== "pre") return { fire: false, next: "in", why: prev ? "already_in" : "first_seen_in" };
  return { fire: true, next: "in", why: "flip" };
}
```

## A.10.10 koGatePass (league / both-big gates)

worker.js L8882–L8921 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

```js
function koGatePass(ev, leagueName, isFinal) { // isFinal: STEP 2 — a new-league cup final's kickoff always passes
  const home = ev.home || "", away = ev.away || "", lg = leagueName || ev.lgName || "";
  if (isBanned(`${home} ${away} ${lg}`)) return "banned";
  if (DIV2_RE.test(lg)) return "div2";
  // STEP 2 (Momo 2026-11-20 "الجداد فقط"): a cup-final kickoff passes, whatever
  // the teams — new leagues' cups only. NOTE: kickoffTick iterates ESPN_LG,
  // which carries NO cup keys, so no cup KO reaches here today; cup KOs come
  // via the feed path (run__0 re-run). This bypass is ready for the day a cup
  // league is added to ESPN_LG — until then it is exercised by tests only.
  if (isFinal && isNewLeagueCup(lg, "")) return "";
  // owner rule 2026-11-20 (Momo: Brazil — only high-viewership matches): kickoffs
  // need BOTH teams big too (lg here is the ESPN display name, "Brazilian Serie A").
  if (/^Brazilian Serie A$/i.test(lg) && !(isBraBig(home) && isBraBig(away))) return "brazil";
  // owner rule 2026-11-20 (Momo: Argentina — only high-viewership matches): kickoffs
  // need BOTH teams big too (lg here is the ESPN display name).
  if (/^Argentine Liga Profesional de Fútbol$/i.test(lg) && !(isArgBig(home) && isArgBig(away))) {
    // 2026-11-26 (Momo: Boca–Rivadavia): a league PLAYOFF (knockout) tie passes
    // on ONE big team. The signal rides on the ev object (ev.isPlayoff from the
    // caller's det, or ev.stage = FotMob tournamentStage). Regular season keeps both-big.
    if ((ev.isPlayoff || isArgPlayoffRound(ev.stage)) && (isArgBig(home) || isArgBig(away))) return "";
    return "argentina";
  }
  // owner rule 2026-11-21 (Momo: Egypt — only high-viewership matches): kickoffs
  // need BOTH teams big too (lg here is the LG_EN display name, "Egyptian Premier League").
  // Reached by the FotMob-KO loop in kickoffTick (Egypt has no ESPN scoreboard).
  if (/^Egyptian Premier League$/i.test(lg) && !(isEgyBig(home) && isEgyBig(away))) return "egypt";
  // owner rule 2026-11-20 (Momo: Saudi Pro League — only high-viewership matches):
  // kickoffs need BOTH teams big too (lg here is the LG_EN display name, "Saudi Pro League").
  // Reached by the FotMob-KO loop in kickoffTick (Saudi has no ESPN scoreboard) — without
  // this branch a one-big Saudi KO would post via kickoffTick while the feed blocks it.
  if (/^Saudi Pro League$/i.test(lg) && !(isSauBig(home) && isSauBig(away))) return "saudi";
  // owner rule 2026-11-20 (Tier B): Algerian Ligue 1 kickoffs need BOTH teams big too. 2026-11-28 (Algeria KO loop wiring): REACHABLE now — kickoffTick feeds Algeria fixtures from the 365Scores leg (srcFootballAlgDay), so this is the live both-big rule, not a latent one. The gate itself is unchanged.
  if ((lg === "alg" || /^Algerian Ligue/i.test(lg)) && !(isAlgBig7(home) && isAlgBig7(away))) return "algeria";
  const big = bigTeam(home) || bigTeam(away);
  const concacafImp = CONCACAF_RE.test(lg) && concacafImportantNow(); // owner 2026-11-16: remaining CONCACAF matches are all important until 2027-04-01 (lifts both the "concacaf" and the "small" blocks — a no-big-team CONCACAF match would otherwise still be "small")
  if (CONCACAF_RE.test(lg) && !big && !concacafImp) return "concacaf";
  const arab = CX_ARAB_NT.test(home) || CX_ARAB_NT.test(away);
  if (!big && !arab && !concacafImp) return "small";
  return "";
}
```

## A.10.11 kickoffTick (detector: ESPN + FotMob + 365Scores)

worker.js L9116–L9309 at `e22932802f2997c252fcf7c14f1cf94e1dae3770`.

Source order inside: ESPN scoreboard per league (`koFetchDay`), FotMob fast path (`fmStartedSet`) and the FotMob-KO / 365Scores loops, then `koDecide` + `koGatePass`, then the claim order (`koClaimTake` FIRST — L9279, per the L8632 comment "Claimed FIRST in kickoffTick's claim order, before koSharedKey" — then `koSharedKey`/`koFmKey`), then `koPublish`. A FotMob contradiction drops via the `ko_status_drop` branch (L6057, with the 7-day block via `truthBlockWrite`); a score-suspect KO drops via L6094 with marker only, no block (P2-19).

```js
async function kickoffTick(env, dry = false, token = null) { // poll today's popular matches, fire ONE kickoff post per match on the pre -> in flip; returns [{lg, id, home, away, ko, prev, state, why, ...}] // 2026-11-28 (tick_overlap PR 1): optional 3rd param token — the scheduled() tick's owner token; renewal (a) below extends the 90 s lease after the fetch loops. No renew when token is null (tests/dry callers unaffected).
  const out = [];
  if (env.KO_DETECT === "false") return out;
  const now = Date.now();
  runReset(env); // 2026-11-28 (tick_overlap PR2): the subrequest budget belongs to THIS kickoff run — reset it here, not just in scheduled()/_fetchMain. Production entry points already reset per invocation and kickoffTick is the first step of the scheduled chain, so this is a no-op there; but per-env state otherwise accumulates across direct kickoffTick calls with one env (tests, manual runs), and a later call would starve on an earlier call's burst — the pre-existing run__0 reset (P2-35) exists for exactly this reason. Without it the new reserve stop below trips on the 2nd kickoffTick call in one process (3 test files).
  const burstStart = Date.now(); // 2026-11-28 (tick_overlap PR2): burst budget — abort the league burst after 45 s elapsed or when the subrequest reserve is reached (SUB_LIM - MC_BUDGET_RESERVE = 35, leaving 10 for must-cover verify/publish + the ESPN rescue + renew/unclaimIf/kvFlush). Remaining leagues are simply unseen this tick and retried next tick; never throws, never marks stale.
  const burstBudgetLeft = () => Date.now() - burstStart <= 45000 && runCtx(env).subN <= SUB_LIM - MC_BUDGET_RESERVE; // 2026-12-01 (must-cover outage fix): the reserve is now MC_BUDGET_RESERVE (10, not 5) — the burst stops at 35, leaving the must-cover verify/publish legs + the ESPN rescue room even on a cold tick (cold burst is 30 scoreboards + 2 bundles = 32). Remaining leagues are simply unseen this tick and retried next tick; never throws, never marks stale.
  const days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  const seen = new Set();
  const fmStarted = await fmStartedSet(env, days); // v86: FotMob fast KO detection — ESPN's status flip lags ~3-5 min behind the whistle (Niger-Morocco KO 21:06, 6 min late); FotMob's status.started flips with the live clock (~1 min). An ESPN-"pre" match whose FotMob twin is started counts as "in" below, so koDecide fires the flip on the first tick after the whistle.
  // DO-quota batching (2026-11-19): collect every event first, then prefetch ALL match-state keys in ~2 kc_mget calls (chunked ≤128 inside fill) instead of one DO call per match. The scoreboard caches (kosb:) are prefetched the same way, so koFetchDay reads from the memo.
  if (env.STATE.prefetch) await env.STATE.prefetch(ESPN_LG.filter((x) => !x.src).flatMap((L) => days.map((d) => `kosb:${L.k}:${d}`)));
  const _byLeague = []; // [{L, items:[{e, key}]}] in the original league/day/event order
  let burstStopped = false; // 2026-11-28 (tick_overlap PR2): set when the burst budget (above) is spent mid-burst — the remaining leagues stay unseen this tick
  for (const L of ESPN_LG.filter((x) => !x.src)) {
    if (burstStopped) break;
    let evs = [];
    for (const d of days) { if (!burstBudgetLeft()) { burstStopped = true; break; } evs.push(...(await koFetchDay(env, L.k, d))); }
    const items = [];
    for (const e of evs) { let key; try { key = koKey(e); } catch { out.push({ lg: L.k, id: e?.id, home: e?.home, away: e?.away, ko: e?.date, prev: null, state: e?.st, why: "ko_bad_date", skip: "ko_bad_date" }); try { await guardLog(env, "ko_bad_date", `${e?.home || "?"} vs ${e?.away || "?"} — ${L.k} espn:${e?.id} date=${String(e?.date)}`, [String(e?.id || "")]); } catch {} continue; } if (seen.has(key)) continue; seen.add(key); items.push({ e, key }); } // 2026-11-30 (per-file g86-followup): a poison ESPN date (malformed/missing `date`) made koKey throw RangeError and aborted the whole kickoffTick before ANY KO was processed — silent, every tick, and 500s the ?dry=1 endpoint. Isolate the bad event: visible skip row + guard line, the tick continues with the rest.
    _byLeague.push({ L, items });
  }
  // 2026-11-21 (Egypt wiring): FotMob-only leagues (src:"fotmob" — Saudi + Egypt)
  // have no ESPN scoreboard, so the loop above never sees them. fotmobDay
  // returns the same pre/in/post shape; map each event to the kickoffTick
  // shape and feed it through the SAME koDecide / koGatePass / koCaption /
  // koPublish flow below. One fotmobDay call per league for today's Algiers
  // day (it already covers yesterday's late matches internally, and the KO
  // window is 30 min — MAX_AGE_MS). Saudi joins as a RESCUE path: the feed
  // actor remains first, the shared-KO claim keeps exactly-once, and the new
  // koGatePass Saudi branch keeps the both-big rule. Cup keys are NOT in
  // ESPN_LG, so no cup KO reaches here (same as today — cup KOs stay feed-only).
  for (const L of ESPN_LG.filter((x) => x.src === "fotmob")) {
    if (burstStopped) break;
    if (!burstBudgetLeft()) { burstStopped = true; break; } // 2026-11-28 (tick_overlap PR2): same burst budget as the ESPN loop above (perfile g86, 2026-11-30: set the flag too, so the TSDB loop below also stops — the old bare break left burstStopped false)
    let evs = [];
    try { evs = await fotmobDay(env, L.k, t2ymdDZ(now)); } catch { evs = []; }
    if (!evs) evs = [];
    const items = [];
    for (const e of evs) { const m = fmKoEvent(L, e); if (!m) continue; const key = koKey(m); if (seen.has(key)) continue; seen.add(key); items.push({ e: m, key }); }
    _byLeague.push({ L, items });
  }
  // 2026-11-28 (Algeria KO loop wiring): TheSportsDB-only leagues (src:"tsdb" —
  // today only Algeria, "alg") have no ESPN scoreboard and no FotMob day loop,
  // so the two loops above never see them — the KO loop was blind to Algeria
  // entirely (the koGatePass Algeria branch below was latent). srcFootballAlgDay
  // returns the same pre/in/post shape from the 365Scores leg (comp 560,
  // proven live; FotMob then TheSportsDB as failover inside it); map each game
  // to the kickoffTick shape and feed it through the SAME koDecide /
  // koGatePass / koCaption / koPublish flow below. Two Algiers days (yesterday
  // + today): a late-evening KO can sit on the previous Algiers date while
  // still inside the 30-min window — the ESPN branch above does the same with
  // UTC days, and koKey (day from e.date) dedupes the same fixture via `seen`.
  // Lineups are NOT touched: lineupRun never sees these events (no new lineup
  // posts for Algeria — KO/goal/FT only, per the L10506 note).
  for (const L of ESPN_LG.filter((x) => x.src === "tsdb")) {
    if (burstStopped) break; // (perfile g86, 2026-11-30) the TSDB loop used to ignore the burst budget entirely — after budget exhaustion it still ran srcFootballAlgDay twice per league, eating the 5-subrequest reserve meant for lease renewal / unclaimIf / kvFlush and delaying renewal (a)
    if (!burstBudgetLeft()) { burstStopped = true; break; }
    let games = [];
    try {
      const dz = t2ymdDZ(now), dzPrev = t2ymdDZ(now - 86400000);
      const [t, y] = await Promise.all([srcFootballAlgDay(env, dz), srcFootballAlgDay(env, dzPrev)]);
      games = [...(t?.games || []), ...(y?.games || [])];
    } catch { games = []; }
    const items = [];
    for (const g of games) { const m = srcFbKoEvent(L, g); if (!m) continue; const key = koKey(m); if (seen.has(key)) continue; seen.add(key); items.push({ e: m, key }); }
    _byLeague.push({ L, items });
  }
  if (env.STATE.prefetch) await env.STATE.prefetch(_byLeague.flatMap((x) => x.items.map((i) => i.key)));
  if (token) { try { await renewLease(env, "tick:lock", token); } catch {} } // 2026-11-28 (tick_overlap PR 1): renewal (a) — the 28-league fetch burst is done; extend the 90 s lease before the per-event loop posts. Best-effort: a lost lease only shortens the window (the 90 s TTL still bounds it) — the post guards still hold, so the result is ignored.
  for (const { L, items } of _byLeague) {
    for (const { e, key } of items) {
      if (e.st === "pre" && fmStarted.has(teamKey(e.home || "").k + "|" + teamKey(e.away || "").k)) e.st = "in"; // v86: FotMob says live — override ESPN's lagging "pre" so the KO fires now, not 5 min late
      let prev = null; try { prev = await env.STATE.get(key); } catch {}
      let d = koDecide(prev, e, now);
      if (!d.fire && d.why === "first_seen_in") { // lineup->coverage: the pre->in flip was missed (first seen already "in") but the lineup promised coverage — fire the kickoff anyway (applies in dry mode too, so dry-run previews live behaviour; the state claim and publish stay gated on !dry)
        try { const mc = await mcGet(env, ymd(new Date(e.date)), String(e.id)); if (mc) d = { fire: true, next: "in", why: "mustcover_first_seen_in" }; } catch {}
      }
      if (!d.fire && d.why === "already_in") { // 2026-11-17 (radical, v76): a started match with NO kickoff post — the feed swallowed it (or the cap ate it) — rescue it while it is still fresh. Exactly-once is kept by the shared-KO claim below: if the feed already posted it, the claim fails and this is a no-op. Applies in dry mode too, so dry-run previews live behaviour.
        // 2026-11-27 (P2-1, goalbot deep audit): the rescue reads the ko:posted: marker, not the ko: state — a state of "in" only proves the match was SEEN started, never that the KO went out. Marker present => the KO already posted (this tick's write below, or a previous tick's) => no re-fire; the rescue below is skipped via the d.why guard. A marker is written only on a VERIFIED post (posted:true below), never on make_accepted/ap_accepted (handed-off stays covered by the held claims). This does NOT extend recovery past the 30-min staleness policy (MAX_AGE_MS); it separates "posted" from "seen" so the rescue decision is explicit.
        try { if (await env.STATE.get(koPostedKey(ymd(new Date(e.date)), String(e.id)))) d = { fire: false, next: "in", why: "already_posted" }; } catch {}
        const koMs0 = Date.parse(e.date);
        // 2026-11-26 (Boca–Rivadavia): a PLAYOFF tie gets the 90-min rescue window (PLAYOFF_KO_MAX_AGE_MS) so a deploy landing after the 30-min MAX_AGE still recovers the KO by itself. The lookup runs only when the age is already past 30 min (a fresh rescue pays no fetch); regular ties keep 30 min.
        let ageCap = MAX_AGE_MS;
        if (!Number.isNaN(koMs0) && now - koMs0 > MAX_AGE_MS && now - koMs0 <= PLAYOFF_KO_MAX_AGE_MS && await koArgPlayoff(env, e)) ageCap = PLAYOFF_KO_MAX_AGE_MS;
        if (ageCap === MAX_AGE_MS && !Number.isNaN(koMs0) && now - koMs0 > MAX_AGE_MS && now - koMs0 <= KO_TRUTH_RESCUE_MS) { try { if (await env.STATE.get(koHeldKey(ymd(new Date(e.date)), String(e.id)))) ageCap = KO_TRUTH_RESCUE_MS; } catch {} } // 2026-11-28 (Yanga–MCA, Fix 1): a truth-held KO rescued from already_in keeps the 90-min ceiling too — the marker read pays only when the age is already past 30 min
        if (d.why !== "already_posted" && !Number.isNaN(koMs0) && now - koMs0 <= ageCap) d = { fire: true, next: "in", why: "rescue_no_ko" };
      }
      if (d.fire) { // STEP 5 (radical fix, design §8 step 5): truth-first — the detector fires only when FotMob says the fixture is live. A postponed/cancelled fixture parks as "dead" (terminal, never re-fires) + blocklist; a suspended/abandoned fixture is HELD (no state claim, retry next tick — it may resume); a not-started/absent/unknown fixture is held the same way; a finished fixture is stale (skip, bounded by MAX_AGE). "dead" parking stays as a second signal. System paths (detector/mustCover) write the blocklist but do NOT decrement actor trust — trust quarantines feed actors, not the system's own recovery paths.
        let tKo = null;
        try { tKo = await fixtureTruth(env, { home: e.home, away: e.away, league: e.lgName || L.k, actor: "espn", lgKey: L.k }); } catch { tKo = null; }
        if (tKo && TRUTH_DROP_STATES.includes(tKo.state)) {
          if (!dry) { try { await truthBlockWrite(env, { fmId: tKo.fmId, home: e.home, away: e.away, day: ymd(new Date(e.date)), reason: tKo.state, actor: "espn" }); } catch {} }
          try { await guardLog(env, "truth_" + tKo.state, `${e.home} vs ${e.away} — ${e.lgName || L.k} :: detector KO refused, fixture ${tKo.state}`, ["espn", "fm" + (tKo.fmId || "?")]); } catch {}
          d = { fire: false, next: "dead", why: "truth_" + tKo.state };
        } else if (tKo && TRUTH_HOLD_STATES.includes(tKo.state)) {
          // 2026-11-28 (Yanga–MCA, Fix 4): the hold was DOUBLY silent — no
          // guardLog here (unlike the DROP branch above) AND "truth_*" reasons
          // are not in TICK_SKIP_LOG, so logTickSkips dropped the skip entry
          // too. Every hold now emits one throttled ko_truth_hold line, and
          // the held marker (ko:held:, Fix 1) is written so the 90-min
          // ceiling survives isolate restarts. Corroboration override:
          // "postponed-late" is INFERRED (no reason field — a stale pre-KO
          // snapshot, never contradicted); reaching this check already means
          // a live source said the match started (koDecide only fires on
          // st "in" — ESPN "in", or the fmStarted FotMob-live override), so
          // that corroboration beats the inference and the KO proceeds, with
          // a ko_truth_override line for forensics. Reason-based
          // postponed/cancelled still DROP above (CRB–CSC phantom protection
          // untouched); the other hold states still hold.
          if (tKo.state === "postponed-late" && e.st === "in") {
            try { await guardLog(env, "ko_truth_override", `${e.home} vs ${e.away} — ${e.lgName || L.k} :: detector KO proceeds, live signal beats inferred postponed-late (${tKo.why || "U5-postponed-late"})`, ["espn", "fm" + (tKo.fmId || "?")]); } catch {}
          } else if (tKo.state !== "postponed-late" && TRUTH_SOFT_HOLD.includes(tKo.state) && e.st === "in" && !/suspend|abandon|postpon|cancel/i.test(`${e.stName || ""} ${e.stDetail || ""}`) && !Number.isNaN(Date.parse(e.date)) && (now - Date.parse(e.date)) >= 8 * 60000) {
            // 2026-11-28 (Yanga–MCA follow-up, Opus Fix 2): the soft-hold override — FotMob's snapshot is stale/pre-KO (not-started/absent/unknown), but ESPN has said "in" for 8+ min, past FotMob's normal lag, so the live signal wins and the KO proceeds. suspended/abandoned never reach here (not in TRUTH_SOFT_HOLD); reason-based postponed/cancelled dropped above. This is the gap PR #95 left: it overrode postponed-late only, so a stale pre-KO snapshot held the KO with no override at all for the first 15 min.
            try { await guardLog(env, "ko_truth_override", `${e.home} vs ${e.away} — ${e.lgName || L.k} :: detector KO proceeds, ESPN live 8+ min beats FotMob ${tKo.state} (${tKo.why || "?"})`, ["espn", "fm" + (tKo.fmId || "?")]); } catch {}
          } else {
            d = { fire: false, next: prev, why: "truth_" + tKo.state };
            const hkDay = ymd(new Date(e.date));
            const hk = hkDay + ":" + (e.home || "") + "|" + (e.away || "") + ":" + tKo.state;
            if (!KO_TRUTH_HOLD_SEEN.has(hk)) { KO_TRUTH_HOLD_SEEN.add(hk); if (KO_TRUTH_HOLD_SEEN.size > 400) KO_TRUTH_HOLD_SEEN.clear(); try { await guardLog(env, "ko_truth_hold", `${e.home} vs ${e.away} — ${e.lgName || L.k} :: detector KO held, fixture ${tKo.state} (${tKo.why || "?"})`, ["espn", "fm" + (tKo.fmId || "?")]); } catch {} }
            if (!dry) { try { const heldK = koHeldKey(hkDay, String(e.id)); if (env.STATE.putBatched) await env.STATE.putBatched(heldK, "1", { expirationTtl: KO_STATE_TTL }); else await env.STATE.put(heldK, "1", { expirationTtl: KO_STATE_TTL }); } catch {} }
          }
        } else if (tKo && tKo.state === "finished") {
          d = { fire: false, next: prev, why: "truth_finished" };
        } else if (tKo && (await isBlocked(env, { fmId: tKo.fmId || undefined, home: e.home, away: e.away, day: tKo.day || ymd(new Date(e.date)) }))) { // 2026-11-27 (P2-22): the blocklist is consulted before firing, not only by the feed path (design §5.6). Truth said live but a block for THIS fixture-day stands (audit flag, another path's drop) — park as dead + visible log, never fire. Day-scoped fmId key (P1-5), so a replay under the same id is not refused for the original day's block. Memoised per tick by isBlocked (positive hits only, P2-38).
          try { await guardLog(env, "truth_blocked", `${e.home} vs ${e.away} — ${e.lgName || L.k} :: detector KO refused, fixture blocklisted`, ["espn", "fm" + (tKo.fmId || "?")]); } catch {}
          d = { fire: false, next: "dead", why: "truth_blocked" };
        }
      }
      if (!dry && d.next !== prev && !(d.fire && d.next === "in")) { try { if (env.STATE.putBatched) await env.STATE.putBatched(key, d.next, { expirationTtl: KO_STATE_TTL }); else await env.STATE.put(key, d.next, { expirationTtl: KO_STATE_TTL }); } catch {} } // claim the new state first: exactly-once across ticks (a capped/refused KO is dropped, like a late feed event — never queued); batched via kc_mput, flushed by kvFlush — the shared-KO kc_claim below is the real exactly-once guard. 2026-11-28 (tick_overlap PR 3): "in" is NOT written here when a post is about to be attempted (d.fire) — it is written ONLY after a verified post, next to the ko:posted: marker below; a KO that dies between claim and post leaves prev "pre" so the next tick re-fires via the flip. Non-fire transitions keep the immediate write exactly as before.
      const base = { lg: L.k, id: e.id, home: e.home, away: e.away, ko: e.date, prev: prev || null, state: e.st, why: d.why };
      if (!d.fire) { out.push({ ...base, skip: d.why }); continue; }
      // 2026-11-26 (Boca–Rivadavia): attach the playoff signal BEFORE the freshness + gate checks — the flip / mustcover_first_seen_in paths never pass the rescue block above, so without this the gate below still sees no signal. Memoised on the event: a rescued tie resolved it already, no second fetch; non-Argentine ties resolve to false without a fetch.
      if (e.isPlayoff === undefined) { try { await koArgPlayoff(env, e); } catch {} } // (chunk04 P1-15) leave undefined on failure — the next tick retries; a cached false forfeited the rescue window
      const koMs = Date.parse(e.date); // the flip: pre -> in. Freshness first (MAX_AGE, like run__0's feed events).
      let ageCap = e.isPlayoff ? PLAYOFF_KO_MAX_AGE_MS : MAX_AGE_MS; // playoff KO: 90 min (a late deploy still recovers it); regular: 30 min, unchanged
      if (ageCap < KO_TRUTH_RESCUE_MS && !Number.isNaN(koMs) && now - koMs > MAX_AGE_MS) { try { if (await env.STATE.get(koHeldKey(ymd(new Date(e.date)), String(e.id)))) ageCap = KO_TRUTH_RESCUE_MS; } catch {} } // 2026-11-28 (Yanga–MCA, Fix 1): MAX_AGE is enforced at DECISION time (Betis proof: a tick starting inside the window published 40 s past it), so the extension must widen the DECISION cap, not just the publish path. The marker read pays only when the age is already past 30 min.
      if (Number.isNaN(koMs) || now - koMs > ageCap) { out.push({ ...base, skip: "stale" }); continue; }
      if (koMs - now > 5 * 60000) { out.push({ ...base, skip: "future" }); continue; }
      const gate = koGatePass(e, e.lgName);
      if (gate) { out.push({ ...base, skip: gate }); continue; }
      // 2026-11-27 (N-P1-14): the v76 removal of the ENABLED gate is REVERSED — but only at the PUBLISH step, not the whole detector run. v76 removed it because it killed the reliable ESPN kickoff route while ENABLED='false' (Togo-Algeria KO lost 17:00); the removal then let the detector publish with the master switch off (chain + Make). Everything above (state claim, truth checks, freshness, koGatePass) still runs, so the detector keeps its bookkeeping and the rescue re-fires the KO on re-enable inside MAX_AGE; only the cap/claims/publish below are skipped. Nothing is claimed while gated, so no claim blocks the retry.
      if (!dry && env.ENABLED === "false") { out.push({ ...base, skip: "disabled" }); continue; }
      const top = isTopMatch(e.home, e.away), arab = CX_ARAB_NT.test(e.home) || CX_ARAB_NT.test(e.away);
      CAP_TIER = top ? "B" : "C"; // TOP kickoff = tier B, like run__0 (FB_CAP-2); others tier C (DAILY_CAP)
      let capRes = null, capErr = null; if (!dry && !(capRes = await dayCap(env, top).catch((e) => { capErr = e; return false; }))) { CAP_TIER = ""; if (capErr) { try { await guardLog(env, "cap_throw", "kickoff :: " + capDayKey() + " :: " + String(capErr && capErr.message || capErr).slice(0, 80), []); } catch {} } out.push({ ...base, skip: "cap" }); continue; } // 2026-11-30 (g88 F1, H-2 pattern): dayCap THROWS when the pday: read/put fails (strict capReadN) — the unguarded call used to escape kickoffTick and kill the whole tick's remaining KOs (no out array, no skips). .catch turns the throw falsy so the existing false branch handles both; no claim is held yet at this site, so nothing to release (unlike ranking/POTW/TOTW); no slot was taken (the throw precedes the increment), so no capUndo. Skip stays "cap" (already in TICK_SKIP_LOG, so logTickSkips surfaces it); the cap_throw row carries the distinguishable cause.
      CAP_TIER = "";
      let ar = koCaption(e, L.ar);
      if (!ar) { await capUndo(env, capRes && capRes.dayKey); out.push({ ...base, skip: "bad_name" }); continue; } // safety net: mangled team name — drop, do not publish
      try { ar = tagify(await resolve(ar, env)); } catch { await capUndo(env, capRes && capRes.dayKey); out.push({ ...base, skip: "resolve_fail" }); continue; }
      if (isBanned(ar)) { await capUndo(env, capRes && capRes.dayKey); out.push({ ...base, skip: "banned" }); continue; }
      let image = `${env.SELF_URL || "https://kahwa-goalbot.monobb558.workers.dev"}/img/ko.jpg`;
      const card = { home: tr(e.home), away: tr(e.away), hs: "0", as: "0", sub: L.ar, lg: L.ar, dt: koDtLine(), homeEn: e.home, awayEn: e.away, lgEn: e.lgName || L.k, caf: CAF_NAME_KEY[String(e.lgName || "").trim()] || false };
      try {
        for (const k of ["home", "away", "sub"]) if (card[k]) card[k] = (await resolve(card[k], env)).replace(/^#/, "");
        if (!dry || env.CREST_DRY === "true") await cardCrests(env, card, "espn");
        image = await cardImageFor(env, "ko", card, "espn", dry, null, ar); // 2026-11-24 emerald swap (cardImageFor owns the flip + loud-fail)
        if (!image && !dry) { try { await guardLog(env, "post_text_only", ar, ["espn", "ko"]); } catch {} } // 2026-11-25: a post going out text-only must be loud in the guard log, never silent
      } catch (e) { image = ""; try { await guardLog(env, "card_build_throw", ar, ["espn", "ko", String(e && e.message || e).slice(0, 80)]); } catch {} } // 2026-11-25: never keep the corrupt /img/ko.jpg fallback — text-only + loud log instead
      if (dry) { out.push({ ...base, dry: true, message: ar, image }); continue; }
      // 2026-11-27 (N-P1-1): ONE canonical claim order for the feed and the detector — ko:claim: -> koSharedKey -> koFmKey -> ev: -> ko:fire: (2026-11-28, tick_overlap PR 3: the per-KO claim goes first). The detector used to claim ev: FIRST and koSharedKey second (the feed claims them the other way round), and NEITHER chain released its first key when the second claim failed: feed holding koSharedKey + detector holding ev: stalled the KO until the 6h shared-key TTL expired. Every failure below now releases the keys this attempt already holds, so the loser retries clean on the next tick.
      const skDet = koSharedKey(e.home, e.away, ymd(new Date(e.date))), evDet = "ev:" + (await sha16(evKey("ko", ar, new Date(e.date).toISOString().slice(0, 10)))), fireDet = "ko:fire:" + ymd(new Date(e.date)) + ":" + e.id; // 2026-11-27 (chunk03 P0-1): evDet takes the EVENT day (the item's e.date) — a wall-clock day restarted the ev: claim at midnight; computed here, above the first claim, so a bad e.date throws before anything is claimed
      let claimed = false;
      try { claimed = await koClaimTake(env, ymd(new Date(e.date)), String(e.id)); } catch { claimed = false; } // 2026-11-28 (tick_overlap PR 3): the per-KO atomic claim goes FIRST — the flip-path guard. The loser has claimed nothing else yet, so it releases nothing and skips as dup_ko_claim.
      if (!claimed) { await capUndo(env, capRes && capRes.dayKey); out.push({ ...base, skip: "dup_ko_claim" }); continue; }
      try { claimed = await claimOnce(env, skDet, 6 * 3600, "espn"); } catch { claimed = false; } // 2026-11-16 (radical): shared KO dedupe — the feed may already have posted this match (Somalia-Ghana 2x). Match-identity key.
      if (!claimed) { await capUndo(env, capRes && capRes.dayKey); out.push({ ...base, skip: "dup_shared" }); continue; }
      let detFm = null; // 2026-11-25 (Sabah FA/FK split): canonical FotMob-id KO key — the feed claims the same key (run__0). Team-only lookup (wantKey ""): FotMob's UCL league is bare "Champions League" — before the 2026-11-26 fmLgKey fix it mapped to "", so a league filter would never resolve it; the pair key above already carries the same league-blind risk, and both paths resolve the same id for the same pair. The day bundle is cached per tick (fmStartedSet fetched it), so this is one in-memory scan, zero extra fetches.
      try { detFm = await fmFindMatch(env, { home: e.home, away: e.away }, ""); } catch {}
      if (detFm) {
        try { claimed = await claimOnce(env, koFmKey(ymd(new Date(e.date)), detFm), 6 * 3600, "espn"); } catch { claimed = false; }
        if (!claimed) { await capUndo(env, capRes && capRes.dayKey); await unclaim(env, skDet); try { await guardLog(env, "dup_ko_shared", ar, ["espn", "fm" + detFm]); } catch {} out.push({ ...base, skip: "dup_shared" }); continue; } // the feed already posted this match (its fm claim) — the pair key is released now (the old code held it, stalling the retry for 6h)
      }
      try { claimed = await claimOnce(env, evDet, 30 * 60, "espn"); } catch { claimed = false; } // 2026-11-25 (Sabah FA/FK split): the caption key is a THIRD coincident guard — the feed claims ev: for its KO (run__0) and the detector never did, so a split shared key left nothing in common. koCaption + resolve + tagify produce the same first line the feed claims ("🔔 انطلاق المباراة: صباح ضد برشلونة"), so the same ev: key coincides. 30 min TTL, like the feed's non-goal ev: claim.
      if (!claimed) { await capUndo(env, capRes && capRes.dayKey); await unclaim(env, skDet); if (detFm) await unclaim(env, koFmKey(ymd(new Date(e.date)), detFm)); try { await guardLog(env, "dup_event", ar, ["espn", "fm" + (detFm || "?")]); } catch {} out.push({ ...base, skip: "dup_event" }); continue; } // 2026-11-28 (Yanga–MCA follow-up, Opus Fix 6): + the resolved FotMob id.
      try { claimed = await claimOnce(env, fireDet, 6 * 3600, "espn"); } catch { claimed = false; }
      if (!claimed) { await capUndo(env, capRes && capRes.dayKey); await unclaim(env, evDet); await unclaim(env, skDet); if (detFm) await unclaim(env, koFmKey(ymd(new Date(e.date)), detFm)); out.push({ ...base, skip: "dup" }); continue; } // two isolates racing the same flip: the atomic DO claim lets exactly one through — the loser releases everything instead of holding the shared keys hostage
      let res = null;
      if (detFm) e.detFm = detFm; // (chunk04 P1-16) hand the resolved FotMob id to koPublish so the posted-fixture row carries it (the ESPN id is a bare numeric id, never "fm"-prefixed)
      try { res = await koPublish(env, ar, image, top, e, "ko", "detector"); } catch { res = null; }
      // 2026-11-27 P0-9: "budget" (subrequest budget exhausted — nothing went out) is a publish FAILURE, not a post. The old list omitted it, so a budget-exhausted KO was recorded posted:true with all four KO claims held and no retry possible. Release the five claims (same pattern as the feed path :3892 / mcPublish :6983); the ko:<date>:<id> state stays "pre" (PR 3 defers the "in" write), so the next tick re-fires via the flip (or rescue_no_ko). 2026-11-27 (P1-19, goalbot deep audit): EVERY failure via now releases the five claims (the P0-9 fix released them only on "budget") — a make_failed/ap_failed/guard_block/dup_block/quota_skip/make_cap failure used to leave ev:/ko:shared:/ko:fm:/ko:fire: held, so the next tick could never re-fire (dup_shared/dup_event) and the KO was lost, not retried. make_accepted/ap_accepted (below) still HOLD the claims: handed-off, delivery unverified, no re-fire.
      if (!res || res.via === "guard_block" || res.via === "dup_block" || res.via === "quota_skip" || res.via === "make_cap" || res.via === "make_failed" || res.via === "ap_failed" || res.via === "budget" || res.via === "disabled") { await capUndo(env, capRes && capRes.dayKey); await unclaim(env, evDet); await unclaim(env, skDet); if (detFm) await unclaim(env, koFmKey(ymd(new Date(e.date)), detFm)); await unclaim(env, fireDet); await koClaimRelease(env, ymd(new Date(e.date)), String(e.id)); out.push({ ...base, skip: res ? res.via : "publish_fail" }); continue; }
      if (res.via === "make_accepted" || res.via === "ap_accepted") { out.push({ ...base, posted: false, via: res.via, message: ar, image }); continue; } // webhook accepted (2xx only), Facebook delivery NOT verified — honest record, not posted; no foRecord (the failover must not re-post a handed-off KO); the KO claims stay held so it cannot re-fire
      if (!dry) await foRecord(env, { uri: "espn:" + e.id, actor: "espn", kind: "ko", eventTime: e.date, message: ar.split("\n")[0], full: ar, image, seenAt: new Date().toISOString() }); // failover: same record run__0 keeps for feed KOs
      if (!dry) { try { const pk = koPostedKey(ymd(new Date(e.date)), String(e.id)); if (env.STATE.putBatched) await env.STATE.putBatched(pk, "1", { expirationTtl: KO_STATE_TTL }); else await env.STATE.put(pk, "1", { expirationTtl: KO_STATE_TTL }); } catch {} } // 2026-11-27 (P2-1): the ko:posted: marker — the rescue window's "posted?" answer. Written ONLY here (posted:true), never on make_accepted/ap_accepted.
      if (!dry) { try { if (env.STATE.putBatched) await env.STATE.putBatched(key, "in", { expirationTtl: KO_STATE_TTL }); else await env.STATE.put(key, "in", { expirationTtl: KO_STATE_TTL }); } catch {} } // 2026-11-28 (tick_overlap PR 3): the deferred "in" write — state becomes "in" ONLY here, on a VERIFIED post (the pre-publish write above skips fire=true). A KO that dies between claim and post leaves prev "pre", so the next tick re-fires via the flip.
      if (!dry) await koClaimMarkPosted(env, ymd(new Date(e.date)), String(e.id)); // 2026-11-28 (tick_overlap PR 3): 24 h "posted" dedupe overwrite on the already-held claim key, next to the ko:posted: marker.
      try { await guardLog(env, "ko_posted", ar, ["espn", "detector", "fm" + (detFm || "?"), "why=" + d.why, "via=" + res.via, "age_min=" + Math.round((now - koMs) / 60000)]); } catch {} // 2026-11-28 (Yanga–MCA, Fix 2): the posted KO was invisible — logTickSkips logs skips only, so zero guard entries for a posted KO was "expected". Every posted detector KO now carries its decision why, publish via and age, so rescue-vs-flip is answerable from the guard log (foRecord stores kind/via/message, NOT d.why). (2026-11-28 follow-up, Opus Fix 6): + the resolved FotMob id.
      if (!dry) { try { await env.STATE.delete(koHeldKey(ymd(new Date(e.date)), String(e.id))); } catch {} } // 2026-11-28 (Yanga–MCA, Fix 1): the KO went out — the held marker must not extend a later replay's window
      out.push({ ...base, posted: true, via: res.via, message: ar, image });
    }
  }
  return out;
}
```


## A.11 KO seal-source order — OPEN-14 CLOSED (supersedes A.10's premise)

worker.js at `54277a8c2c06017224ed7e49ba34ea01cc8d7f5f`, extracted 11 Dec 2026
(items 3+6(b)). A.10 was extracted from an older head and missed the Auxerre
KO-order choke point (2026-11-29): `koSealSource` IS the KO seal-source order.
Call sites: feed gate L7049, mustCover gate L12775, mcPublish layer L13284.
Clauses: CONTRACT.md C-KO-08 (order) + C-KO-09 (absence/fail-closed).

### koSealedFor — L10057–L10069

```js
async function koSealedFor(env, o) { // 2026-11-29 (Auxerre KO-order fix, trio 3/3): the ordering invariant — true when this fixture's KO card is already posted/sealed. Checks the canonical fm key AND the team-pair shared key (both are claimed by the detector KO and the feed KO), on the event day AND the previous day (a 23:xx KO posted after midnight seals under yesterday's day). claimHeld is fail-closed: an unreadable store reads as "unknown", never "not sealed" — callers hold on unknown, never post blind. Never throws. Returns true | false | "unknown".
  try {
    const { fmId, day, home, away } = o || {};
    const days = [];
    if (day && /^\d{8}$/.test(day)) { days.push(day); days.push(ymdShift(day, -1)); }
    else days.push(ymd(new Date()));
    for (const d of days) {
      if (fmId) { const p = await claimHeld(env, koFmKey(d, fmId)); if (p && p.held) return true; if (p && p.unknown) return "unknown"; }
      if (home && away) { const p = await claimHeld(env, koSharedKey(home, away, d)); if (p && p.held) return true; if (p && p.unknown) return "unknown"; }
    }
    return false;
  } catch { return "unknown"; }
}
```

### hasInMatchPost — L10070–L10088

```js
async function hasInMatchPost(env, fmId, hs, as) { // 2026-11-29 (Auxerre KO-order fix, trio Q6: Fable's index_prior_post, Opus's order): did this fixture already have an in-match post? Three probes, any one seals — (1) the posted-goals index (d1PostedTriplesAll: D1 posted_goals UNION the KV mcgoalidx) — the OLD minute-format triples a pre-deploy post holds ([min, teamKey, pk]); (2) the score-key grid (goalEvKey fm<id>:<h>-<a> for h<=H, a<=A, the htGoalGate pattern) — the NEW s<h>-<a> keys a post-deploy goal claims; (3) the ev:ht / ev:ft claim probes — an HT or FT already posted claims those keys but never touches the goal index. A fixture with no fmId never seals here. Never throws: any store error reads as "no prior post" — the caller holds (fail-closed on ordering, same as koSealedFor's "unknown").
  try {
    if (!fmId) return false;
    if (!fmId) return false;
    const H = parseInt(hs, 10), A = parseInt(as, 10);
    const scoreGrid = [];
    if (!Number.isNaN(H) && !Number.isNaN(A) && H + A > 0) {
      for (let h = 0; h <= H; h++) for (let a = 0; a <= A; a++) {
        if (h === 0 && a === 0) continue;
        scoreGrid.push(goalEvKey(fmId, h + "-" + a));
      }
    }
    if (env.STATE && typeof env.STATE.prefetch === "function") { try { await env.STATE.prefetch(["mcgoalidx:" + fmId]); } catch {} } // 2026-12-03 (Wave 6 G3-F6): one kc_mget for the mcgoalidx the triples probe reads below. The score grid + ev:ht/ev:ft keys are prefetched inside claimHeldMany (one kc_mget for its own set) — warming them here as well would be a second fill of the same keys.
    try { const triples = await d1PostedTriplesAll(env, String(fmId)); if (triples && triples.length) return true; } catch { return false; }
    const probed = await claimHeldMany(env, [...scoreGrid, "ev:ht:fm" + fmId, "ev:ft:fm" + fmId]); // W7-G3-NEW-02 (Q-005): ONE batched D1 read for the whole probe set (was one d1ClaimGet SELECT per grid cell + 2 more for ev:ht/ev:ft); the D1 rows htGoalGate already probed this tick are reused from the per-tick memo, so a second probe of the same grid costs no extra D1 SELECT. Any held key seals — same verdicts as the per-cell probes; any store error still reads as "no prior post" (unknown is not held, the caller holds).
    for (const p of probed.values()) if (p && p.held) return true;
    return false;
  } catch { return false; }
}
```

### koSealSource — L10089–L10112

```js
async function koSealSource(env, fx, truth, ctx) { // 2026-11-29 (Auxerre KO-order fix, trio Q6: Fable's list, Opus's order — ONE choke point replacing every inline seal check): the seal SOURCE for this fixture, "released", or null (hold). Order: (0) ko_posted — the KO card actually posted (koSealedFor claim seal, the Auxerre invariant itself, kept first — Opus: "already in the design"); (1) manual_ft — a manual FT record exists (ctx.manualFt, set by manualFtTick — Fable's ctx.manualFt, live as env.__manualFt since mcPublish takes no ctx); (2) espn_in — the caller's truth was ALREADY established as ESPN-live (truth.source "espn-live" via fixtureTruth, or truth.why "ko_truth_override" via mustCover STEP 6): fresh ESPN "in" + running clock, proven this invocation; (3) espn_final — the caller's truth was established as ESPN-final (truth.why "C3-espn-final", mustCover STEP 6: ESPN "post" + score match). A bare ESPN "post" without the score confirmation is NOT a reason here: the live codebase has no bare-post signal (espnFinalCheck is post + score), and the score check is the FT branch's own safety rule — a post with mismatched scores holds fail-closed at the branch, so sealing the gate on it would only move the hold. (4) live_fotmob — the caller's truth was established by the Deportivo liveTruthFor rescue (truth.source "live": the durable lookup missed and the live bundle proved the fixture in play) or by the T6 live-beats-postponed override. A rescue IS live evidence, so it seals — the trio's Deportivo design ("KO seal from the same live evidence"). (5) index_prior_post — hasInMatchPost (a prior in-match post for this fixture). This function NEVER fetches ESPN itself: a fresh fetch here would seal a FotMob-live fixture whose KO the detector has not posted yet, re-opening the Auxerre overtake (test 5 pins that — ESPN "in" + FotMob live + KO unsealed still holds). FotMob-only and stale records NEVER seal: no FotMob field is consulted here at all — the ONLY FotMob-derived seal is (4), and it fires solely on a truth the caller already established via the liveTruthFor rescue, never on an ordinary FotMob-live decide (which carries no source). Positive seals memoise on env.__koSealMemo (fmId:day -> source | "released"; nulls are never memoised, so a seal appearing mid-batch is honoured). Never throws: any store error reads as "no seal" — the caller holds.
  try {
    const o = fx || {};
    const memoK = (o.fmId ? String(o.fmId) : ((o.home || "") + "|" + (o.away || ""))) + ":" + (o.day || "");
    if (!env.__koSealMemo) env.__koSealMemo = new Map();
    if (env.__koSealMemo.has(memoK)) return env.__koSealMemo.get(memoK);
    let src = null;
    try {
      const s = await koSealedFor(env, { fmId: o.fmId ? String(o.fmId) : null, day: o.day || "", home: o.home || "", away: o.away || "" });
      if (s === true) src = "ko_posted";
      else if (s === "unknown") return null; // unreadable store: hold, never post blind (koSealedFor's contract)
    } catch { return null; }
    if (!src && ctx && ctx.manualFt) src = "manual_ft";
    if (!src) {
      const t = truth || {};
      if (t.source === "espn-live" || t.why === "ko_truth_override") src = "espn_in";
      else if (t.why === "C3-espn-final") src = "espn_final";
      else if (t.source === "live") src = "live_fotmob";
    } // 2026-12-03 (Wave 6 G3-F2): the old `ctx.espnPost -> "espn_post"` branch was dead — zero setters of ctx.espnPost exist anywhere in the file, so it could never fire, and its own trio-agreed header comment (Q6) never listed it. Deleted; a bare ESPN post is NOT a seal (see (3) above).
    if (!src && await hasInMatchPost(env, o.fmId ? String(o.fmId) : null, o.hs, o.as)) src = "index_prior_post";
    if (src) env.__koSealMemo.set(memoK, src);
    return src;
  } catch { return null; }
}
```

