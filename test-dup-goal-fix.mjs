// test-dup-goal-fix.mjs — duplicate Ronaldo goal, Al Ahli–Al Nassr, 20 Nov 2026.
//
// Incident (19:21 CET 20 Nov 2026): the goalbot posted Ronaldo's 14' goal
// TWICE. Post 1 (18:44 CET, object 122112914643518080) was correct (0-1, no
// crests). Post 2 (19:21 CET, object 122112922083518080) was the same goal
// with the CURRENT score (1-1, with crests). Galeno's true 45+1' equalizer
// (1-1) never got its own post. Full diagnosis:
// ~/workspace/kahwa-project/goalbot-duplicate-goal-2026-11-20/REPORT.md
//
// Proven mechanism (mustCoverTick, FotMob path):
//  1. Goals were keyed by array index mcgoal:<fmId>:<i>, but FotMob's
//     events.events is NEWEST-FIRST — when Galeno arrived, Ronaldo moved
//     from index 0 to 1, got a fresh key and re-posted.
//  2. The score was COUNTED up to index i in the newest-first array
//     (Ronaldo at i=1 counted Galeno first -> 1-1 instead of 0-1).
//  3. The stale guard was blind at HT: parseInt("HT") = NaN, so a
//     37-minute-old goal passed.
//  4. The 30-min v89 claim TTL had expired (18:14:47Z) before the
//     duplicate fired (18:21:50Z).
//  5. Galeno never posted: index collision in mustCoverTick + the feed
//     path's Galeno post blocked at 18:22:36Z by an orphaned identical
//     pub: claim (12h TTL, never released on the quota_skip path).
//
// Fix (this change):
//  1. mcGoalKey(fmId, g, home, away) — stable identity: minute + credited
//     team + scorer name; goals processed CHRONOLOGICALLY (sorted ascending).
//  2. mcGoalScore(g, evsAsc, idx) — score FROZEN at the goal minute from
//     the event's PRE-goal homeScore/awayScore + 1 on the credited side.
//  3. Stale guard uses fmClock(det) (falls back to the latest event
//     minute); a non-numeric liveTime ("HT") floors the clock at 45.
//  4. Goal ev:/minute claims use a 6h TTL (other kinds keep 30 min) in
//     run__0 AND mcPublish — the cross-path dedupe must survive past 30 min.
//  5. bufferPost pub: TTL 12h -> 1h; the claim is released in a
//     try/finally on EVERY non-publish path (quota_skip was the orphan).
//  6. scheduled(): the per-minute tick is serialized behind a 180 s
//     "tick:lock" claim; the loser logs tick_overlap and skips the chain.
//  7. (report point 7, Demiral-class) NOT implemented as code: S1
//     (absence + clock >= min+10 -> contradicted) was ALREADY live in the
//     feed path via verifyGoalDecide + the run__0 hook, with tests in
//     test-verify-goal.mjs. A Demiral-class case is proven below (D11).
//
// Run: node test-dup-goal-fix.mjs
import { mustCoverTick, run as runFeed, mcGoalKey, mcGoalScore, fmClock, verifyGoalDecide, parseScore, bufferPost, sha16, evKey, kvFlush, guardFlush, wrapState, goalEvKey } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const FM_ID = "5970153";
const SA = "saudi-pro-league.goalbot.dev";

// Mock env: same pattern as test-v99 (Map KV; KV_BUDGET "false" skips the
// KV-budget gate in claimOnce). put() also records [key, opts] so the TTL
// policy can be asserted.
function makeEnv(vars = {}) {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true" };

// ---------- mock Durable Object (healthy) + guard-log reader ----------
// KV BURN FIX (2026-11-23): the guard log is diagnostics persisted to the DO
// (live: kvFlush runs on a wrapped env). A raw env drops the batch now —
// guardFlush must never raw-put diagnostics (that was the 1,084 raw puts/day
// burn) — so guard:log can no longer be read off the raw store. This helper
// flushes the module-level guard buffer through a DO-backed wrapped env (the
// live path) and returns the recorded lines. Same mock shape as
// test-feed-split.mjs / test-kv-burn-2026-11-23.mjs.
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const seedMcDay = async (env, fmId) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fmId, fmId, lg: "sau.1" }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};

// --- Canned FotMob matchDetails for Al Ahli vs Al Nassr FC (match 5970153),
// as fetched live 20 Nov 2026. Events carry PRE-goal homeScore/awayScore
// (Ronaldo 14' pre [0,0] -> post [0,1]; Galeno 45+1' pre [0,1] -> post [1,1]).
// There is NO newScore field. ---
const RONALDO = { type: "Goal", time: 14, timeStr: "14", isHome: false, isGoal: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 };
const GALENO = { type: "Goal", time: 45, timeStr: "45+1", isHome: true, isGoal: true, player: { name: "Galeno" }, homeScore: 0, awayScore: 1 };
const detFor = (events, clockShort, hs, as, home = "Al Ahli", away = "Al Nassr FC") => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: clockShort, long: clockShort } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
const DET1 = detFor([RONALDO], "14'", 0, 1); // phase 1: only Ronaldo, clock 14'
const DET2 = detFor([GALENO, RONALDO], "HT", 1, 1); // phase 2: NEWEST-FIRST, clock HT
// Section B uses DIFFERENT teams (Al Hilal–Al Ittihad, 2026-11-21 HT dedupe
// fix): the HT ev: key is score-lines based with no fixture id, so the same
// teams+score as section A would collide in the module-level CLAIM_MEM and
// block section B's HT. The stale-guard behaviour is minute-based, so the
// fixture identity does not change it.
const BENZEMA14 = { type: "Goal", time: 14, timeStr: "14", isHome: false, isGoal: true, player: { name: "Karim Benzema" }, homeScore: 0, awayScore: 0 };
const DAWSARI40 = { type: "Goal", time: 40, timeStr: "40", isHome: true, isGoal: true, player: { name: "Salem Al-Dawsari" }, homeScore: 0, awayScore: 1 };
const DET_B = detFor([DAWSARI40, BENZEMA14], "HT", 1, 1, "Al Hilal", "Al Ittihad");
const SAUDI_BUNDLE = { leagues: [{ name: "Saudi Pro League", ccode: "KSA", matches: [{ id: 5970153, home: { name: "Al Ahli" }, away: { name: "Al Nassr FC" }, status: { started: true, finished: false } }] }] };

// Fetch router: FotMob details (phase-dependent) + day bundle (mode-
// dependent) + Buffer (captures the posted text) + Cloudinary (image OK)
// + Bluesky (the actor's Ronaldo post, Saudi actor only; empty otherwise).
// Everything else fails closed.
let phase = 1, bundleMode = "empty";
const posted = []; // captured Buffer post texts, in order
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: SA }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=5970154")) return { ok: true, json: async () => DET_B };
  if (u.includes("matchDetails?matchId=")) return { ok: true, json: async () => (phase === 1 ? DET1 : DET2) };
  if (u.includes("matches?date=")) return { ok: true, json: async () => (bundleMode === "saudi" ? SAUDI_BUNDLE : { leagues: [] }) };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("saudi-pro-league")) return { ok: true, json: async () => bskyFeed([{ uri: "ron1", at: iso(5), text: "GOAL! 14' — Cristiano Ronaldo scores for Al Nassr. Al Ahli 0–1 Al Nassr FC. Saudi Pro League" }]) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

// ---------- (A) Exact incident replay: [Ronaldo] then [Galeno, Ronaldo] ----------
console.log("== A. incident replay (mustCoverTick, FotMob path) ==");
{
  phase = 1; bundleMode = "empty";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, FM_ID);
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env);
  check("A1 phase-1 posts exactly 1 (Ronaldo)", posted.length - mark0 === 1, JSON.stringify(out1));
  const t1 = posted[mark0] || "";
  check("A2 phase-1 text is Ronaldo, frozen score 0-1", t1.includes("رونالدو") && t1.includes("🔸 الأهلي: 0") && t1.includes("🔸 النصر: 1"), t1.slice(0, 120));
  check("A3 phase-1 text is NOT 1-1", !t1.includes("🔸 الأهلي: 1"), t1.slice(0, 120));
  // The cross-path dedupe: the feed path's ev: key + minute keys for this
  // goal must be claimed in STATE with the 48h TTL (they are what blocks a
  // feed-path replay of the same goal — see section C). 2026-11-27 (P1-18):
  // the shared ev: key is the CANONICAL goalEvKey(fmId, score) now, not the
  // minute key — Ronaldo 14' made it 0-1 (2026-11-29 audit Pass A, E2).
  const evK = goalEvKey(FM_ID, "0-1");
  check("A4 feed ev: key claimed in STATE after phase 1", (await env.STATE.get(evK)) != null, evK);
  const goalPuts = env._puts.filter(([k, o]) => o && o.expirationTtl === 172800 && (k.startsWith("ev:") || k.startsWith("goalmin|")));
  check("A5 goal ev:/minute claims written with 48h TTL (172800, Pass A)", goalPuts.length >= 2, JSON.stringify(goalPuts.map(([k]) => k).slice(0, 6)));
  const mcKeys1 = [...env._store.keys()].filter((k) => k.startsWith("mcgoal:5970153:"));
  check("A6 exactly 1 stable mcgoal marker after phase 1", mcKeys1.length === 1, JSON.stringify(mcKeys1));

  phase = 2; // Galeno arrives; FotMob list is now [Galeno, Ronaldo], clock HT
  // 2026-11-21 (HT dedupe fix): fmDetails caches per-env (fresh per tick in
  // production) — the test reuses one env across both phases, so clear the
  // per-invocation cache to model the next tick's fresh env (STATE survives).
  // Phase 2 now also posts the HT summary (the HT branch is new 2026-11-21):
  // posts are [Ronaldo, Galeno, HT] — goals post BEFORE the HT branch since
  // 2026-11-29 (audit Pass A, E6), so the HT caption names Ronaldo as a
  // first-half scorer, and A9 checks goal posts only.
  delete env.__fmDetails;
  const out2 = await mustCoverTick(env);
  check("A7 phase-2 posts exactly 2 more (Galeno + HT)", posted.length - mark0 === 3, JSON.stringify(out2.map((o) => [o.kind || o.player, o.posted, o.skip])));
  const t2 = posted[mark0 + 1] || ""; // 2026-11-29 (audit Pass A, E6): phase-2 posts are [Galeno, HT] now — the Galeno post is at mark0+1, the HT at mark0+2 (was [HT, Galeno]).
  check("A8 phase-2 text is Galeno, score 1-1", t2.includes("غالينو") && t2.includes("🔸 الأهلي: 1") && t2.includes("🔸 النصر: 1"), t2.slice(0, 120));
  check("A9 NO second Ronaldo goal post", !posted.slice(mark0 + 1).some((t) => t.startsWith("⚽") && t.includes("رونالدو")), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 40))));
  check("A10 phase-2 out is [Galeno posted, HT posted], no Ronaldo entry (goals before HT — Pass A E6)", out2.length === 2 && out2[0].player === "Galeno" && out2[0].posted === true && out2[1].kind === "ht" && out2[1].posted === true, JSON.stringify(out2));
  const mcKeys2 = [...env._store.keys()].filter((k) => k.startsWith("mcgoal:5970153:"));
  check("A11 exactly 2 stable mcgoal markers after phase 2", mcKeys2.length === 2, JSON.stringify(mcKeys2));
  check("A12 markers are stable keys, not index keys (:0/:1)", mcKeys2.every((k) => !/:(0|1):/.test(k) && !/:0$/.test(k) && !/:1$/.test(k)), JSON.stringify(mcKeys2));
  // Keep this env for section C (feed+FotMob collision on the same STATE).
  globalThis.__envA = env;
}

// ---------- (B) Stale guard at HT — CONTRACT CHANGE 2026-11-24 (Al-Sadd Waad
// 22'): a stale goal neither path posted now posts live (late recovery),
// it is no longer skipped as "stale". Only a stale goal ALREADY posted (ev:
// claim held) skips ("stale-posted"). Fresh env, different fixture id so the
// module-level CLAIM_MEM from section A cannot collide — the guard runs
// BEFORE any claim, so the fixture id does not change it. Benzema 14' was
// never posted anywhere (fresh env), so at HT it posts via late recovery;
// Al-Dawsari 40' posts as before. In production Al-Dawsari already posted at
// 40' and its mcgoal marker skips the replay, so a live HT tick posts only
// the HT + any genuinely-missed goal. ----------
console.log("== B. stale guard at HT (late recovery) ==");
{
  phase = 2; bundleMode = "empty";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "5970154");
  const mark0 = posted.length;
  const outB = await mustCoverTick(env);
  check("B1 Benzema (14') posts at HT via late recovery (never posted before)", outB.some((o) => o.player === "Karim Benzema" && o.posted === true), JSON.stringify(outB.map((o) => [o.player, o.posted, o.skip])));
  check("B2 Al-Dawsari (40') still posts at HT", outB.some((o) => o.player === "Salem Al-Dawsari" && o.posted === true), JSON.stringify(outB.map((o) => [o.player, o.posted, o.skip])));
  check("B3 fresh-env HT tick posts 3 (Benzema recovery + Al-Dawsari goal + HT summary, goals before HT — Pass A E6)", posted.length - mark0 === 3 && posted[mark0].startsWith("⚽") && posted[mark0 + 1].startsWith("⚽") && posted[mark0 + 2].includes("نهاية الشوط الأول"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
}

// ---------- (C) Feed + FotMob same-goal collision (one post, not two) ----------
// mustCover already posted Ronaldo in section A (same env/STATE). The feed
// path now replays the actor's identical Ronaldo post: the shared ev: key
// (claimed by mcPublish in A) must block it at dup_event — no second post.
console.log("== C. feed + FotMob collision ==");
{
  phase = 1; bundleMode = "saudi"; // the verify hook needs the bundle to find the match
  const env = globalThis.__envA;
  await env.STATE.put("last:" + SA, iso(10));
  const mark0 = posted.length;
  const outC = await runFeed(env, false);
  check("C1 feed replay posts nothing new", posted.length === mark0, JSON.stringify(outC.map((o) => (o.message || o.skip || "").slice(0, 60))));
  check("C2 feed run reports no post", outC.length === 0, JSON.stringify(outC));
  const guard = await readGuardLog();
  check("C3 guard log records truth_absent (CHANGED in the radical fix, PR B: the feed replay's fixture is not resolvable from the cached empty bundle — section A cached it — so the fixture-truth gate holds it BEFORE the dedupe claim runs. The outcome is the same as dup_event: nothing posts. dup_event remains the mechanism when the fixture IS resolvable — the truth gate passes a live fixture and the dedupe claim then fires; see test-truth-feed-gate F11)", guard.map((g) => g.what).includes("truth_absent"), JSON.stringify(guard.map((g) => g.what).slice(-8)));
}

// ---------- (D) Unit tests: stable key, frozen score, clock, S1 ----------
console.log("== D. units ==");
{
  const gR = { time: 14, timeStr: "14", isHome: false, player: { name: "Cristiano Ronaldo" } };
  const gR2 = { time: 14, timeStr: "14'", isHome: false, player: { name: "Cristiano Ronaldo" } };
  const gG = { time: 45, timeStr: "45+1", isHome: true, player: { name: "Galeno" } };
  const gG2 = { time: 45, timeStr: "45 + 1'", isHome: true, player: { name: "Galeno" } };
  check("D1 mcGoalKey: same goal at any position -> same key", mcGoalKey(FM_ID, gR, "Al Ahli", "Al Nassr FC") === mcGoalKey(FM_ID, gR, "Al Ahli", "Al Nassr FC"));
  check("D2 mcGoalKey: timeStr 14 vs 14' -> same key", mcGoalKey(FM_ID, gR, "Al Ahli", "Al Nassr FC") === mcGoalKey(FM_ID, gR2, "Al Ahli", "Al Nassr FC"));
  check("D3 mcGoalKey: different goals -> different keys", mcGoalKey(FM_ID, gR, "Al Ahli", "Al Nassr FC") !== mcGoalKey(FM_ID, gG, "Al Ahli", "Al Nassr FC"));
  check("D4 mcGoalKey: 45+1 vs '45 + 1'' -> same key", mcGoalKey(FM_ID, gG, "Al Ahli", "Al Nassr FC") === mcGoalKey(FM_ID, gG2, "Al Ahli", "Al Nassr FC"));
  check("D5 mcGoalScore: Ronaldo pre [0,0] away -> [0,1]", JSON.stringify(mcGoalScore(RONALDO, [RONALDO, GALENO], 0)) === "[0,1]", JSON.stringify(mcGoalScore(RONALDO, [RONALDO, GALENO], 0)));
  check("D6 mcGoalScore: Galeno pre [0,1] home -> [1,1]", JSON.stringify(mcGoalScore(GALENO, [RONALDO, GALENO], 1)) === "[1,1]", JSON.stringify(mcGoalScore(GALENO, [RONALDO, GALENO], 1)));
  check("D7 mcGoalScore: no pre-scores -> chronological-count fallback", JSON.stringify(mcGoalScore({ type: "Goal", time: 30, isHome: true, player: { name: "X" } }, [{ type: "Goal", time: 14, isHome: false }, { type: "Goal", time: 30, isHome: true }], 1)) === "[1,1]");
  // 2026-11-30 (per-file g102, F1): the fallback used to count `e.isGoal` — a field
  // no live FotMob event carries (verified live on match 5989885: Goal events carry
  // type/time/timeStr/homeScore/awayScore/isHome/player, never isGoal; the only
  // isGoal:true values in the repo were test fixtures, which masked the bug).
  // With no pre-goal scores the fallback returned [0,0] for every goal, so two
  // scoreless goals in one match shared the canonical key ev:goal:fm<id>:0-0 and
  // the second was dropped as a duplicate (mcPublish claim + FT-sweep probe).
  // Live-shaped events (type:"Goal", no isGoal) now count chronologically.
  const LS0 = { type: "Goal", time: 14, timeStr: "14", isHome: false, player: { name: "Cristiano Ronaldo" } };
  const LS1 = { type: "Goal", time: 30, timeStr: "30", isHome: true, player: { name: "Galeno" } };
  check("D7b mcGoalScore: live-shaped no pre-scores, goal 1 -> [0,1]", JSON.stringify(mcGoalScore(LS0, [LS0, LS1], 0)) === "[0,1]", JSON.stringify(mcGoalScore(LS0, [LS0, LS1], 0)));
  check("D7c mcGoalScore: live-shaped no pre-scores, goal 2 -> [1,1]", JSON.stringify(mcGoalScore(LS1, [LS0, LS1], 1)) === "[1,1]", JSON.stringify(mcGoalScore(LS1, [LS0, LS1], 1)));
  const NS0 = { ...LS0, homeScore: null, awayScore: null }, NS1 = { ...LS1, homeScore: null, awayScore: null };
  check("D7d mcGoalScore: live-shaped null pre-scores -> chronological count", JSON.stringify(mcGoalScore(NS1, [NS0, NS1], 1)) === "[1,1]", JSON.stringify(mcGoalScore(NS1, [NS0, NS1], 1)));
  check("D8 fmClock: HT + events to 45 -> 45", fmClock(DET2) === 45, String(fmClock(DET2)));
  check("D9 fmClock: 45+2' -> 47 (true minute, 2026-11-21 class-14 fix)", fmClock(detFor([RONALDO], "45+2'", 0, 1)) === 47, String(fmClock(detFor([RONALDO], "45+2'", 0, 1))));
  check("D10 fmClock: 78' -> 78", fmClock(detFor([RONALDO], "78'", 0, 1)) === 78, String(fmClock(detFor([RONALDO], "78'", 0, 1))));
  // Demiral-class (report point 7): claimed 32' Al Ahli goal, FotMob has
  // Ronaldo 14' + Galeno 45+1', clock 55'. Galeno's PRE-goal score [0,1]
  // at 45' proves Al Ahli had 0 goals before 45', so the 32' goal is
  // impossible -> contradicted via P1-arithmetic (the rule was already
  // live in the feed path; this proves it covers the Demiral case too).
  const scDemiral = parseScore("GOAL! 32' — M. Demiral scores for Al Ahli. Al Ahli 1–1 Al Nassr FC. Saudi Pro League");
  const det55 = detFor([GALENO, RONALDO], "55'", 1, 1);
  const d11 = verifyGoalDecide(det55, scDemiral, 32, "Al Ahli");
  check("D11 Demiral-class: claimed 32' goal, Galeno pre-score disproves it -> contradicted P1", d11.v === "contradicted" && d11.why === "P1-arithmetic", JSON.stringify(d11));
  // S1 itself, DEFERRED not dropped (2026-11-24, Al-Sadd Waad 22'): a claimed
  // 50' Al Ahli goal, FotMob has no goal at 49-51', clock 60' (>= 50+10) ->
  // unknown U4-late-unconfirmed. Absence alone never contradicts any more;
  // only P1/P2 (positive arithmetic proof, D11 above) drop a goal. run__0
  // holds the item and retries it while fresh; a false goal ages out unposted.
  const scLate = parseScore("GOAL! 50' — M. Demiral scores for Al Ahli. Al Ahli 1–1 Al Nassr FC. Saudi Pro League");
  const det60 = detFor([GALENO, RONALDO], "60'", 1, 1);
  const d12 = verifyGoalDecide(det60, scLate, 50, "Al Ahli");
  check("D12 S1 deferred: claimed 50' goal, none in FotMob, clock 60' -> unknown U4", d12.v === "unknown" && d12.why === "U4-late-unconfirmed", JSON.stringify(d12));
}

// ---------- (E) bufferPost pub: claim released on early returns ----------
// No creds anywhere, so the chain fails and bufferPost returns false.
// The second identical call must NOT return "dup_block" (proving the pub:
// claim was released), and no pub: key may remain in STATE.
console.log("== E. pub: claim hygiene ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  const text = "⚽ هدف! كريستيانو رونالدو يسجل للنصر في الدقيقة 14 — الأهلي: 0 / النصر: 1";
  const r1 = await bufferPost(env, text);
  check("E1 first bufferPost with no creds returns false (not dup_block)", r1 === false, JSON.stringify(r1));
  const r2 = await bufferPost(env, text);
  check("E2 second identical bufferPost returns false (pub: released, not dup_block)", r2 === false, JSON.stringify(r2));
  check("E3 no pub: key remains in STATE", ![...env._store.keys()].some((k) => k.startsWith("pub:")), JSON.stringify([...env._store.keys()]));
}

// ---------- (F) Source-level: the new code is present, the old code gone ----------
console.log("== F. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("F1 no index-based mcgoal key remains", !src.includes("mcgoal:${rec.fmId}:${i}"), "old key still present");
  check("F2 prefetch uses mcGoalKey with chronological index", src.includes("mcGoalKey(rec.fmId, g, home, away, i)"));
  check("F3 stale guard uses fmClock(det)", src.includes("let curMin = fmClock(det)"));
  check("F4 HT floor at 45 present", src.includes("Math.max(curMin, 45)"));
  check("F5 pub: TTL is 3600 (1h) for the text-derived key", src.includes("claimOnce(env, pubK, dedupKey ? 12 * 3600 : 3600)")); // G4-01 (2026-12-03): the 1h text-derived key is UNCHANGED (else branch) — the 12h applies ONLY when a caller passes an explicit dedupKey (the NBA canonical cid). The 2026-11-20 lesson (orphaned pub: claim blocks a true post for 12h) still holds for the caption-hash key.
  check("F6 no 12h pub: TTL remains for the text key", !src.includes("claimOnce(env, pubK, 43200)") && src.includes("dedupKey ? 12 * 3600 : 3600")); // the 12h TTL exists only as the dedupKey branch, never as the default
  check("F7 tick lock claimed (tick:lock, 90s, token)", src.includes('claimOnce(env, "tick:lock", 90, tickToken)')); // 2026-11-28 (tick_overlap PR 1): TTL 600->90s — the 600s pin is superseded (P1-14's 180->600s history stays in git)
  check("F8 tick_overlap logged", src.includes('"tick_overlap"'));
  check("F9 tick lock released in finally (token-gated)", src.includes('unclaimIf(env, "tick:lock", tickToken)')); // 2026-11-27 (P1-14): release is now token-gated via unclaimIf — a foreign/stale lock is never deleted by this tick
  check("F10 claimMinKeys takes a ttl param", src.includes("async function claimMinKeys(env, kind, ar, actor, ttl = 30 * 60, score = \"\", eventDay = \"\")")); // 2026-11-27 (audit E1): + optional score param (score-aware scorer keys); 2026-11-29 (audit Pass A, E2): + optional event day (day-scoped minute keys)
  check("F11 run__0 goal ev: uses 6h TTL via evClaimTtl", src.includes('claimOnce(env, evK, evClaimTtl(kind)'));
  check("F12 mcPublish goal evK2 uses 6h TTL via evClaimTtl", src.includes('claimOnce(env, evK2, evClaimTtl(kind)'));
  check("F13 mcPublish releases claimKey when evK2 fails", src.includes('if (!(await claimOnce(env, evK2, evClaimTtl(kind), "mustcover"))) { await capUndo(env, capRes && capRes.dayKey); await unclaim(env, claimKey); return false; }')); // 2026-11-29 (Batch F Q8): the undo carries the explicit day key now
  check("F14 mcPublish releases claimKey when minute keys fail", src.includes('if (mk2 === null) { await capUndo(env, capRes && capRes.dayKey); await unclaim(env, claimKey); if (evK2) await unclaim(env, evK2); if (evK3) await unclaim(env, evK3); return false; }')); // 2026-11-21 (HT canonical key): the minute-key failure path also releases evK3 (the HT text key) — same release discipline as evK2
  check("F15 goals sorted chronologically in mustCoverTick", src.includes("fmEventTime(a) - fmEventTime(b)") && src.includes("const fmEventTime = (g) => (+g.time || 0) + (+g.overloadTime || 0);")); // 2026-11-25 (Leipzig fix): the old inline comparator ((+a.time) || (+a.overloadTime)) mis-ordered stoppage goals (90+4 sorts as 90, before 93'); fmEventTime is the true minute (time + overloadTime) — same ascending order with the stoppage bug fixed
  check("F16 score frozen via mcGoalScore", src.includes("const [h, a] = mcGoalScore(g, evs, i)"));
}

globalThis.fetch = realFetch;
console.log(`\ndup-goal-fix: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
