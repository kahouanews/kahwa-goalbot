// test-ko-status-gate-2026-11-26.mjs — KO fixture-status gate (CRB–CSC phantom KO, 2026-11-25/26).
//
// Incident: the Bluesky feed actor algeria.goalbot.dev emitted a complete phantom half
// for CR Belouizdad vs CS Constantine (Ligue 1 MD11) — KO already 1–0 at 15:42 CET,
// GOAL 32', HT 1–1 at 16:17 CET — for a match that was POSTPONED before kick-off and
// never started. The goalbot posted both the KO (122114355477518080) and the HT
// (122114361585518080) because the feed path posted KICKOFF items with NO fixture-status
// check. FotMob matchDetails 5989893 (fetched live 26 Nov) says: cancelled true,
// reason postponed, started false, finished false, events [].
// Full report: ~/workspace/kahwa-project/crb-csc-2026-11-26/REPORT.md
//
// The gate (worker.js, 2026-11-26):
//   1. verifyKoDecide / verifyFeedKo — FotMob status check before a feed KO. FAIL-CLOSED:
//      contradicted (postponed/cancelled/finished) DROPS the KO; unknown (FotMob down /
//      no match / not started yet) HOLDS it for the next tick; only confirmed (started)
//      posts. Consumes one shared `verified` slot (cap 8/tick), like FT/HT. A dropped KO
//      claims a `ko:drop:` marker (koDropMark) so its follow-ups can be held.
//   2. koDroppedFor — a goal/HT whose KO was DROPPED as phantom is held (ko_missing).
//      Deliberately NOT "no KO posted": the first design (require a KO marker) broke 22
//      checks across 7 existing test files, all on legitimate goals/HTs in envs where no
//      KO was ever posted — a goal/HT whose KO simply never posted (bot down, FotMob lag,
//      KO aged out on hold) still posts on its own verification (ht-canonical F1: "HT
//      posts even with no fixture resolution"). The marker design catches the phantom
//      follow-up and nothing else. Residual risk, stated plainly: a phantom HT/goal with
//      NO KO item in the feed at all (actor skipped the KO) has no marker and posts on
//      its own verification — the CRB–CSC phantom DID include the KO, so this does not
//      apply to the incident. Goals are additionally covered by the goal hook itself
//      (verifyFeedGoal holds a goal FotMob cannot confirm); the end-to-end proof below
//      is the HT, the kind that had no verification at all.
//   3. Score-suspect — a KO claiming non-0–0 with no goal the bot itself posted for
//      this fixture (postedGoalMinutes) is internally inconsistent: DROP (ko_score_suspect)
//      + drop marker, same as (1).
//
// Pure decision tests use canned FotMob matchDetails JSON (no live calls); the async
// tests stub global fetch (day bundle + details); the end-to-end tests drive run__0
// with the same harness as test-dup-goal-fix.mjs (Map KV, mock DO, Buffer + Cloudinary
// stubs, Bluesky feed stub). Run: node test-ko-status-gate-2026-11-26.mjs
import { verifyKoDecide, verifyFeedKo, koDropKey, koDropMark, koDroppedFor, parseScore, koSharedKey, koFmKey, postedGoalMinutes, teamKey, run as runFeed, guardFlush, wrapState } from "./worker.js";
import { readFileSync } from "node:fs";

// 2026-11-27 (P2-37): stub the 45 s scorer-retry sleeps — the worker waits a
// real 45 s when an FT/HT posts with no scorer list (feed scorers block +
// mustCover FT retries), which made this file take ~135 s. Only delays >=
// 45 s are collapsed to 0; the 1.5–6 s publish-leg sleeps are untouched, and
// the retry logic itself still runs (espnScorersFallback is called after the
// collapsed wait, exactly as after a real wait). The stub is installed here,
// after the static imports (the worker looks up the global setTimeout at call
// time, so a patch applied now still governs every runFeed call below).
const _realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => _realSetTimeout(fn, (ms ?? 0) >= 45000 ? 0 : ms, ...a);

// ymd / ymdShift are internal to worker.js (not exported) — mirrored here exactly:
// ymd: L4429; ymdShift: L6421 (UTC date arithmetic).
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got.v === want.v && (want.why === undefined || got.why === want.why);
  if (ok) { pass++; console.log("  PASS", name, "->", got.v, got.why); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };

const realFetch = globalThis.fetch;

// ---------- Canned FotMob matchDetails (CR Belouizdad vs CS Constantine, match 5989893) ----------
const det = (status) => ({
  header: {
    status,
    teams: [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  },
  content: { matchFacts: { events: { events: [] } } },
});
const PHANTOM_DET = det({ cancelled: true, started: false, finished: false, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } }); // the live 26 Nov shape, verbatim
const LIVE_DET = det({ cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } });
const LIVE_HT_DET = { // 2026-11-27 (P0-4): E7's HT is now SCORE-verified, so the canned det must model a real half-time — FotMob at HT, header 1-1 for USM Alger vs JS Kabylie (E7's fixture). The old LIVE_DET (12', 0-0, CRB/CSC) cannot verify any HT claim: an HT at 12' is premature by definition, so it correctly HOLDS.
  header: {
    status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "HT", long: "", maxTime: 90 } },
    teams: [{ name: "USM Alger", score: 1 }, { name: "JS Kabylie", score: 1 }],
  },
  content: { matchFacts: { events: { events: [] } } },
};
const LIVE_HT_DET2 = { // 2026-11-29 (Pass A regressions, E7c/E7d): a second HT det for a FRESH fixture (ES Sétif vs MC Oran, fm 5989902) — E7 claimed the USM Alger/JS Kabylie pair keys in this same process (CLAIM_MEM is module-level), so E7c/E7d must not reuse it. Same shape as LIVE_HT_DET: FotMob at HT, header 1-1, no goal events.
  header: {
    status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "HT", long: "", maxTime: 90 } },
    teams: [{ name: "ES Sétif", score: 1 }, { name: "MC Oran", score: 1 }],
  },
  content: { matchFacts: { events: { events: [] } } },
};
const NOT_STARTED_DET = det({ cancelled: false, started: false, finished: false });
const FINISHED_DET = det({ cancelled: false, started: true, finished: true });
const CANCELLED_DET = det({ cancelled: true, started: false, finished: false, reason: { short: "CAN", shortKey: "cancelled_short", long: "Cancelled", longKey: "cancelled" } });

const scKo10 = parseScore("⚽ KICKOFF — CR Belouizdad 1–0 CS Constantine. Ligue 1");
const scKo00 = parseScore("⚽ KICKOFF — CR Belouizdad 0–0 CS Constantine. Ligue 1");

// ---------- (A) verifyKoDecide — pure ----------
console.log("== A. verifyKoDecide (pure) ==");
check("A1 phantom (cancelled/postponed) -> contradicted P5-postponed", verifyKoDecide(PHANTOM_DET, scKo10), { v: "contradicted", why: "P5-postponed" });
check("A2 cancelled (no postponement) -> contradicted P5-cancelled", verifyKoDecide(CANCELLED_DET, scKo10), { v: "contradicted", why: "P5-cancelled" });
check("A3 finished match, KO claimed late -> contradicted P5-finished", verifyKoDecide(FINISHED_DET, scKo10), { v: "contradicted", why: "P5-finished" });
check("A4 not started yet -> unknown U5-not-started (HOLD, never drop)", verifyKoDecide(NOT_STARTED_DET, scKo10), { v: "unknown", why: "U5-not-started" });
check("A5 started, live -> confirmed C5-started", verifyKoDecide(LIVE_DET, scKo10), { v: "confirmed", why: "C5-started" });
check("A6 FotMob down (null details) -> unknown U1-fotmob-down", verifyKoDecide(null, scKo10), { v: "unknown", why: "U1-fotmob-down" });
check("A7 malformed details (no header) -> unknown U5-not-started (fail closed)", verifyKoDecide({}, scKo10), { v: "unknown", why: "U5-not-started" });
checkBool("A8 parse sanity: phantom KO line parses to CRB 1-0 CSC, Ligue 1", scKo10.home === "CR Belouizdad" && scKo10.hs === "1" && scKo10.as === "0" && scKo10.away === "CS Constantine" && scKo10.league === "Ligue 1", JSON.stringify(scKo10));

// ---------- (B) verifyFeedKo — async, stubbed FotMob ----------
console.log("== B. verifyFeedKo (stubbed fetch) ==");
const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
  { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } }, // second fixture for E4 (a fresh pair/fm key — claimOnce's module-level CLAIM_MEM would collide with E2's CRB/CSC keys in the same process)
  { id: 5989901, home: { name: "USM Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } }, // third fixture for E7 (fresh pair/fm key — E4 claimed MCA/JSK)
  { id: 5989902, home: { name: "ES Sétif" }, away: { name: "MC Oran" }, status: { started: true, finished: false } }, // fourth fixture for E7c/E7d (fresh pair/fm key — E7 claimed USM Alger/JSK)
] }] };
const EMPTY_BUNDLE = { leagues: [] };
function stubFotmob({ bundle = ALG_BUNDLE, details = PHANTOM_DET, detailsOk = true, bundleOk = true } = {}) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matchDetails?matchId=")) return { ok: detailsOk, json: async () => details };
    if (u.includes("matches?date=")) return { ok: bundleOk, json: async () => bundle };
    return { ok: false, status: 404, json: async () => ({}) };
  };
}
{
  stubFotmob({ details: PHANTOM_DET });
  const r = await verifyFeedKo({}, scKo10, "algeria.goalbot.dev");
  check("B1 phantom KO -> contradicted P5-postponed, mid 5989893", r, { v: "contradicted", why: "P5-postponed" });
  checkBool("B1b mid is the FotMob id", r.mid === 5989893, JSON.stringify(r));
}
{
  stubFotmob({ details: LIVE_DET });
  check("B2 real KO (started) -> confirmed C5-started", await verifyFeedKo({}, scKo00, "algeria.goalbot.dev"), { v: "confirmed", why: "C5-started" });
}
{
  stubFotmob({ details: NOT_STARTED_DET });
  check("B3 not started -> unknown U5-not-started", await verifyFeedKo({}, scKo10, "algeria.goalbot.dev"), { v: "unknown", why: "U5-not-started" });
}
{
  stubFotmob({ bundle: EMPTY_BUNDLE });
  check("B4 fixture absent from FotMob -> unknown U1-no-match (HOLD)", await verifyFeedKo({}, scKo10, "algeria.goalbot.dev"), { v: "unknown", why: "U1-no-match" });
}
{
  globalThis.fetch = async () => { throw new Error("network down"); };
  check("B5 FotMob down (fetch throws) -> unknown U1-fotmob-outage (CHANGED in the radical fix, PR A: an outage is not an absence — design §5.3; the KO is still HELD, never posted blind)", await verifyFeedKo({}, scKo10, "algeria.goalbot.dev"), { v: "unknown", why: "U1-fotmob-outage" });
}
{
  stubFotmob({ detailsOk: false });
  check("B6 details fetch !ok -> unknown U1-fotmob-down (HOLD)", await verifyFeedKo({}, scKo10, "algeria.goalbot.dev"), { v: "unknown", why: "U1-fotmob-down" });
}
globalThis.fetch = realFetch;

// ---------- (C) koDroppedFor — drop-marker lookup ----------
console.log("== C. koDroppedFor ==");
const fakeStateEnv = (keys = {}, throwing = false) => ({
  STATE: {
    get: async (k) => { if (throwing) throw new Error("store down"); return k in keys ? keys[k] : null; },
    put: async (k, v) => { keys[k] = String(v); },
    delete: async (k) => { delete keys[k]; },
  },
});
const TODAY = ymd(new Date());
const YDAY = ymdShift(TODAY, -1);
const SC = { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1" };
{
  const env = fakeStateEnv({ [koDropKey(TODAY, "CR Belouizdad", "CS Constantine")]: "1" });
  checkBool("C1 drop marker claimed today -> true", (await koDroppedFor(env, SC, TODAY)) === true);
}
{
  const env = fakeStateEnv({ [koDropKey(YDAY, "CR Belouizdad", "CS Constantine")]: "1" });
  checkBool("C2 drop marker claimed yesterday only (UTC-midnight boundary) -> true", (await koDroppedFor(env, SC, TODAY)) === true);
}
{
  const env = fakeStateEnv({});
  checkBool("C3 no marker -> false (goal/HT posts on its own verification)", (await koDroppedFor(env, SC, TODAY)) === false);
}
{
  const env = fakeStateEnv({}, true);
  checkBool("C4 STATE failure -> false (fail open: a store outage never swallows a live goal/HT)", (await koDroppedFor(env, SC, TODAY)) === false);
}
{
  const env = fakeStateEnv({});
  await koDropMark(env, "CR Belouizdad", "CS Constantine", TODAY);
  checkBool("C5 koDropMark writes a marker koDroppedFor sees", (await koDroppedFor(env, SC, TODAY)) === true);
}
{
  checkBool("C6 drop key is pair-sorted (either team order gives the same key)", koDropKey(TODAY, "CR Belouizdad", "CS Constantine") === koDropKey(TODAY, "CS Constantine", "CR Belouizdad"));
}

// ---------- (D) Score-suspect premise: postedGoalMinutes for the phantom fixture ----------
console.log("== D. postedGoalMinutes premise ==");
{
  const env = fakeStateEnv({}); // no D1, no index: the bot posted no goal for 5989893
  const pm = await postedGoalMinutes(env, 5989893);
  checkBool("D1 phantom fixture: bot posted 0 goal minutes (a 1–0 KO has no goal behind it)", pm instanceof Map && pm.size === 0, JSON.stringify([...(pm || new Map()).keys()]));
  const env2 = fakeStateEnv({ ["mcgoalidx:5989893"]: JSON.stringify([["32", teamKey("CR Belouizdad").k, "someplayer"]]) });
  const pm2 = await postedGoalMinutes(env2, 5989893);
  const n2 = [...(pm2 || new Map()).values()].reduce((n, ms) => n + (ms || []).length, 0);
  checkBool("D2 seeded index: 1 posted minute is seen (a real 1–0 KO would pass the suspect check)", n2 === 1, String(n2));
}

// ---------- (E) End-to-end: run__0 with the phantom feed ----------
// Same harness as test-dup-goal-fix.mjs: Map KV, mock DO, Buffer + Cloudinary stubs.
console.log("== E. run__0 end-to-end (phantom feed) ==");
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
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" }; // MAKE_WEBHOOK must be set or run__0 skips the publish block entirely (out is pushed but bufferPost never runs); the Buffer stub answers first, so the webhook URL is never fetched.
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
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const posted = []; // captured Buffer post texts, in order
let feedPosts = []; // Bluesky posts for the algeria actor this scenario
let detailsMode = "phantom"; // phantom | live | liveHT | notstarted
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) {
    const d = detailsMode === "live" ? LIVE_DET : detailsMode === "liveHT" ? LIVE_HT_DET : detailsMode === "liveHT2" ? LIVE_HT_DET2 : detailsMode === "notstarted" ? NOT_STARTED_DET : PHANTOM_DET;
    return { ok: true, json: async () => d };
  }
  if (u.includes("matches?date=")) return { ok: true, json: async () => ALG_BUNDLE };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("algeria.goalbot.dev")) return { ok: true, json: async () => bskyFeed(feedPosts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const seedLast = async (env) => { await env.STATE.put("last:algeria.goalbot.dev", iso(10)); };
const KO10 = "⚽ KICKOFF — CR Belouizdad 1–0 CS Constantine. Ligue 1";
const KO00 = "⚽ KICKOFF — CR Belouizdad 0–0 CS Constantine. Ligue 1";
const HT11 = "⏸️ HALFTIME — CR Belouizdad 1–1 CS Constantine. Ligue 1";
{
  // E1: the phantom KO verbatim (1–0, FotMob postponed) — must NOT post, guard ko_status_drop.
  detailsMode = "phantom";
  feedPosts = [{ uri: "ko1", at: iso(5), text: KO10 }];
  const env = makeEnv(BASE_ENV);
  await seedLast(env);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("E1 phantom KO (1–0, postponed): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g1 = await readGuardLog();
  checkBool("E1b guard log records ko_status_drop P5-postponed", g1.some((x) => x.what === "ko_status_drop" && String(x.issues || []).includes("P5-postponed")), JSON.stringify(g1.map((x) => [x.what, x.issues]).slice(-6)));
}
{
  // E2: the same KO line, but the fixture really started and the score is 0–0 — MUST post (positive control).
  detailsMode = "live";
  feedPosts = [{ uri: "ko2", at: iso(5), text: KO00 }];
  const env = makeEnv(BASE_ENV);
  await seedLast(env);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("E2 real KO (0–0, started): posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  checkBool("E2b real KO text is the kickoff (🔔)", (posted[mark0] || "").startsWith("🔔"), (posted[mark0] || "").slice(0, 60));
}
{
  // E3: a 1–0 KO on a LIVE fixture with no prior goal — score-suspect, must NOT post.
  detailsMode = "live";
  feedPosts = [{ uri: "ko3", at: iso(5), text: KO10 }];
  const env = makeEnv(BASE_ENV);
  await seedLast(env);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("E3 live 1–0 KO, no prior goal: NOT posted (ko_score_suspect)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g3 = await readGuardLog();
  checkBool("E3b guard log records ko_score_suspect", g3.some((x) => x.what === "ko_score_suspect"), JSON.stringify(g3.map((x) => x.what).slice(-6)));
}
{
  // E4: a 1–0 KO on a LIVE fixture, but the bot DID post the 32' goal first — the KO passes the suspect check and posts.
  // Different fixture from E2 (MC Alger vs JS Kabylie, fm 5989900): claimOnce's module-level CLAIM_MEM would collide on E2's CRB/CSC pair/fm keys in the same process.
  detailsMode = "live";
  feedPosts = [{ uri: "ko4", at: iso(5), text: "⚽ KICKOFF — MC Alger 1–0 JS Kabylie. Ligue 1" }];
  const env = makeEnv(BASE_ENV);
  await seedLast(env);
  await env.STATE.put("mcgoalidx:5989900", JSON.stringify([["32", teamKey("MC Alger").k, "someplayer"]]));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("E4 live 1–0 KO, goal already posted: posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
}
{
  // E5: FotMob says not started yet — the KO is HELD (ko_status_fail), not posted, not dropped.
  detailsMode = "notstarted";
  feedPosts = [{ uri: "ko5", at: iso(5), text: KO00 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("E5 not-started KO: NOT posted (held for the next tick)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g5 = await readGuardLog();
  checkBool("E5b guard log records ko_status_fail U5-not-started", g5.some((x) => x.what === "ko_status_fail" && String(x.issues || []).includes("U5-not-started")), JSON.stringify(g5.map((x) => [x.what, x.issues]).slice(-6)));
  checkBool("E5c high-water mark did NOT advance (held item retries next tick)", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // E6: the phantom half verbatim — KO then HT in ONE tick, oldest first. The KO is
  // dropped (ko_status_drop + drop marker + blocklist), the HT is dropped by the
  // top-of-loop BLOCKLIST (truth_blocked) — the KO's drop proved the fixture a
  // phantom, so the follow-up is a DROP (mark advances), not a gate-#2 hold.
  // CHANGED in the radical fix, PR B: the KO hook now blocklists the fixture on a
  // contradicted KO, and the design's check order (blocklist FIRST, §5.6) means the
  // HT never reaches gate #2. The old E6 (ko_missing hold, mark frozen) is
  // superseded — a proven phantom is dropped, not held. Gate #2 (ko_missing) is
  // still covered by E8 below (marker present, block absent).
  // NOTE: the stub feed must be NEWEST FIRST, like the real Bluesky API — run__0
  // reverses it to oldest-first internally.
  detailsMode = "phantom";
  feedPosts = [
    { uri: "ht6", at: iso(5), text: HT11 },
    { uri: "ko6", at: iso(20), text: KO10 },
  ];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(30);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("E6 phantom half (KO+HT, postponed): NOTHING posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g6 = await readGuardLog();
  checkBool("E6b guard log records ko_status_drop P5-postponed", g6.some((x) => x.what === "ko_status_drop" && String(x.issues || []).includes("P5-postponed")), JSON.stringify(g6.map((x) => [x.what, x.issues]).slice(-6)));
  checkBool("E6c guard log records truth_blocked (the KO's drop blocklisted the fixture; the HT is dropped, not held)", g6.some((x) => x.what === "truth_blocked"), JSON.stringify(g6.map((x) => [x.what, x.issues]).slice(-6)));
  checkBool("E6d high-water mark ADVANCED past the dropped HT (a proven phantom is dropped, not held)", (await env.STATE.get("last:algeria.goalbot.dev")) !== seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // E8: gate #2 (ko_missing) still holds a follow-up when the drop marker exists
  // but the BLOCKLIST does not — e.g. a KO dropped before PR B, or a block whose
  // 7-day TTL expired while the 6h ko:drop marker is still live. Seed ONLY the
  // marker (koDropMark, no truthBlockWrite), then send the HT: it must be HELD
  // (ko_missing), never posted, and the mark must NOT advance.
  detailsMode = "live";
  feedPosts = [{ uri: "ht8", at: iso(5), text: HT11 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(30);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  await koDropMark(env, "CR Belouizdad", "CS Constantine", ymd(new Date()));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("E8 marker-only HT (no block): NOT posted (ko_missing hold)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g8 = await readGuardLog();
  checkBool("E8b guard log records ko_missing (drop-marker hold on the HT)", g8.some((x) => x.what === "ko_missing" && String(x.issues || []).includes("ko-dropped-phantom")), JSON.stringify(g8.map((x) => [x.what, x.issues]).slice(-6)));
  checkBool("E8c high-water mark did NOT advance past the held HT", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // E7: a REAL half — live 0–0 KO then live HT, same tick. The KO posts, the HT passes
  // gate #2 (no drop marker — the KO posted, not dropped) and posts. This is the
  // positive control proving the drop-marker design does not block real HTs.
  // Different fixture from E2/E6 (CRB/CSC) AND E4 (MCA/JSK): claimOnce's
  // module-level CLAIM_MEM would collide on either pair key in the same process,
  // and the KO at iso(20) needs a high-water mark older than itself.
  // 2026-11-27 (P0-4): detailsMode "liveHT" — the HT score is now verified, so
  // FotMob must actually be AT half-time with the claimed 1-1 header.
  detailsMode = "liveHT";
  feedPosts = [
    { uri: "ht7", at: iso(5), text: "⏸️ HALFTIME — USM Alger 1–1 JS Kabylie. Ligue 1" },
    { uri: "ko7", at: iso(20), text: "⚽ KICKOFF — USM Alger 0–0 JS Kabylie. Ligue 1" },
  ];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(30));
  const mark0 = posted.length;
  await runFeed(env, false); // KO posts; HT scorer_defer (BL-04D E10 Q3, no HT scorers in det)
  await runFeed(env, false); // HT posts next tick
  checkBool("E7 real half (KO+HT, started): BOTH posted (HT after one scorer_defer tick)", posted.length - mark0 === 2, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  checkBool("E7b first post is the kickoff (🔔), second the HT (⏸️)", (posted[mark0] || "").startsWith("🔔") && (posted[mark0 + 1] || "").startsWith("⏸️"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 30))));
}
{
  // E7c: the ordering case — same tick, newest first: HT 1-1, a first-half goal
  // FotMob cannot confirm (LIVE_HT_DET2 carries no goal events, so verifyFeedGoal
  // holds it unknown), then the KO. The goal is unresolved, so the HT MUST be
  // HELD (the E6 ordering guarantee); the KO still posts; the high-water mark
  // must NOT advance past the held HT. 2026-11-29 (Pass A regressions, Fable):
  // this is the test Opus's n-count rule would fail (n = 0 posted goals) and
  // the pending-based ordering gate passes.
  detailsMode = "liveHT2";
  feedPosts = [
    { uri: "ht7c", at: iso(5), text: "⏸️ HALFTIME — ES Sétif 1–1 MC Oran. Ligue 1" },
    { uri: "g7c", at: iso(10), text: "GOAL! 23' — Karim Aribi scores for ES Sétif. ES Sétif 1–0 MC Oran. Ligue 1" },
    { uri: "ko7c", at: iso(20), text: "⚽ KICKOFF — ES Sétif 0–0 MC Oran. Ligue 1" },
  ];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(30);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("E7c goal held (unknown) => HT held, KO posted (1 post)", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  checkBool("E7c the one post is the kickoff (🔔)", (posted[mark0] || "").startsWith("🔔"), (posted[mark0] || "").slice(0, 60));
  const g7c = await readGuardLog();
  checkBool("E7c guard log records verify_hold_ht goal_pending", g7c.some((x) => x.what === "verify_hold_ht" && String(x.issues || []).includes("goal_pending")), JSON.stringify(g7c.map((x) => [x.what, x.issues]).slice(-6)));
  checkBool("E7c high-water mark did NOT advance past the held HT", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // E7d: only the OLD minute index is seeded (mcgoalidx:5989902 with 2 entries —
  // both first-half goals posted before this deploy, holding minute keys only,
  // no score keys), followed by HT 1-1. The HT MUST post: the goals are
  // accounted for, and no goal is pending. 2026-11-29 (Pass A regressions,
  // Fable): the old-minute-index release condition.
  detailsMode = "liveHT2";
  feedPosts = [
    { uri: "ht7d", at: iso(5), text: "⏸️ HALFTIME — ES Sétif 1–1 MC Oran. Ligue 1" },
  ];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(30));
  await env.STATE.put("mcgoalidx:5989902", JSON.stringify([["23", teamKey("ES Sétif").k, "karibi"], ["38", teamKey("MC Oran").k, "bplayer"]]));
  const mark0 = posted.length;
  await runFeed(env, false); // scorer_defer first tick (BL-04D E10 Q3)
  await runFeed(env, false);
  checkBool("E7d old minute index (2 entries) => HT posts (after one scorer_defer tick)", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  checkBool("E7d the post is the HT (⏸️)", (posted[mark0] || "").startsWith("⏸️"), (posted[mark0] || "").slice(0, 60));
}

// ---------- (F) Source-level: the gate is present, the old hole is gone ----------
console.log("== F. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  checkBool("F1 verifyKoDecide defined", src.includes("function verifyKoDecide(det, sc)"));
  checkBool("F2 verifyFeedKo defined (mirrors verifyFeedFt)", src.includes("async function verifyFeedKo(env, sc, actor, lgKey)")); // 2026-11-28 (Yanga–MCA follow-up, Opus Fix 6): 4th lgKey param, forwarded to fixtureTruth
  checkBool("F3 koDropKey / koDropMark / koDroppedFor defined", src.includes("function koDropKey(day, home, away)") && src.includes("async function koDropMark(env, home, away, day)") && src.includes("async function koDroppedFor(env, sc, day)"));
  checkBool("F4 KO hook calls verifyFeedKo and drops contradicted", src.includes('await verifyFeedKo(env, sc0, actor, feedLeagueKey(sc0.league, actor))') && src.includes('"ko_status_drop"')); // 2026-11-28 (Opus Fix 6): call site passes lgKey explicitly — the caller owns the resolver
  checkBool("F5 KO hook holds unknown (ko_status_fail + blockedAny)", src.includes('"ko_status_fail"'));
  checkBool("F6 score-suspect drop present (ko_score_suspect)", src.includes('"ko_score_suspect"'));
  checkBool("F7 gate #2 present (ko_missing on the drop marker)", src.includes('"ko_missing"') && src.includes("koDroppedFor"));
  checkBool("F8 cap-hold else-branch for KO present (verify_cap_hold, ko)", src.includes('"ko", "verified=" + verified'));
  checkBool("F9 old KO identity-only comment gone (the HT hook's identity lookup is intentionally untouched)", !src.includes("a kickoff must not wait a tick for")); // the old KO comment's distinctive line; L3064's "Identity lookup ONLY" belongs to the HT hook, which this PR does not change
  checkBool("F10 new functions exported", src.includes("verifyFeedKo, verifyKoDecide, koDropKey, koDropMark, koDroppedFor"));
}

globalThis.fetch = realFetch;
console.log(`\nko-status-gate: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
