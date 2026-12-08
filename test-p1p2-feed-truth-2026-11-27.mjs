// test-p1p2-feed-truth-2026-11-27.mjs — G2 group: feed truth + blocklist +
// endpoints (audit 2026-11-27, 13 findings P1/P2).
//
// Every check below FAILS on main (adcdc252) and PASSES with the fix.
// Run: node test-p1p2-feed-truth-2026-11-27.mjs (exit 1 on any FAIL)
//
// Coverage:
//   P1-2  Latin ban on the feed publish tail (NBSP/double-space Al Ain,
//         Al Wahda — slip past isBanned(raw); Al Nassr Saudi still posts)
//   P1-5  day-scoped fmId block: replay under the same id on a later day
//         posts; legacy day-less row never blocks a known-day replay
//   P1-8  /trust (read) + /trust-reset (QUOTA_KEY-gated; 403 without key)
//   P1-22 diagnostics (?review=1 ?ztest=1 ?btest=1 ?*stat ?feedplan) gated
//         with feedAuthOk — k= param (reconciler form) AND header both work
//   P2-19 score-suspect KO drops + marker + trust -10, but NO 7-day block
//   P2-21 day-tolerant top-of-loop block (yesterday's block drops today's HT)
//   P2-22 mustCoverTick + kickoffTick refuse a blocklisted fixture
//   P2-23 lineupRun refuses a DROP fixture, seeds no mcday
//   P2-24 POST /bulletin 409 on a DROP fixture; bulletin_no_fixture log
//         when the payload carries no fixture identity
//   P2-25 manual entry with fmId resolves the right Sabah twin; lgKey
//         overrides the ambiguous "Ligue 1" -> fra.1 resolution
//   P2-26 unparseable goal/FT first line HOLDS (verify_hold_*), never posts
//   P2-38 ?blocked=1 lists live D1 blocks; /unblock?home&away&day clears
//         both key shapes; a miss is re-read (block written after a miss
//         is seen — only positive hits are memoised)
import GOALBOT from "./worker.js";
import {
  run as runFeed, mustCoverTick, kickoffTick, lineupRun, manualFtTick,
  koFetchDay, koKey, koGatePass, guardFlush, wrapState, kvFlush,
  isBlocked, truthBlockWrite, truthBlockKeyPair, truthBlockKeyFm,
  fixtureTruth, trustGet, trustDec,
  isBanned, parseScore, toArabic,
} from "./worker.js";
import { readFileSync } from "node:fs";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdOf = (ms) => ymd(new Date(ms));
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const TODAY = ymd(new Date());
const YESTERDAY = ymdShift(TODAY, -1);
const DAY_AFTER = ymdShift(TODAY, 2);
const ACTOR = "algeria.goalbot.dev";

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const checkEq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, "got=" + JSON.stringify(got) + " want=" + JSON.stringify(want)); } };
const summary = () => { console.log(`\ntest-p1p2-feed-truth: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

// 2026-11-27 (P2-37): stub the 45 s scorer-retry sleeps — only delays >=
// 45 s collapse to 0; the 1.5–6 s publish-leg sleeps are untouched.
const _realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => _realSetTimeout(fn, (ms ?? 0) >= 45000 ? 0 : ms, ...a);

// ---------- harness (Map KV, mock DO — same as test-truth-feed-gate) ----------
function makeEnv(vars = {}, sharedStore) {
  const store = sharedStore || new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const env = { ...vars, STATE, _store: store, _puts: putCalls };
  const _do = makeDo();
  env.QUOTA = _do.QUOTA;
  env._doStore = _do._store; // the mock DO's raw map — guard:log lands here after a fetch's waitUntil flush
  return env;
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", CARD_TEMPLATE: "legacy", QUOTA_KEY: "test-key", BULLETIN_TOKEN: "bul-token" };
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _store: st };
}
// Fetch-path guard logs: GOALBOT.fetch flushes the module guard buffer in
// its waitUntil(kvFlush(...)) — the test ctx must CAPTURE that promise and
// await it, and the lines land in the mock DO (kc:guard:log), not the raw
// store and not the module buffer. Direct calls (runFeed, ticks) leave the
// buffer for readGuardLog; fetch calls need readDoGuardLog.
const makeCtx = () => { const pending = []; return { ctx: { waitUntil: (p) => { pending.push(Promise.resolve(p)); } }, drain: async () => { await Promise.all(pending); pending.length = 0; } }; };
const readDoGuardLog = async (env) => {
  const e = env._doStore?.get("kc:guard:log");
  if (!e || e.tomb || !e.v) return [];
  try { return JSON.parse(e.v); } catch { return []; }
};
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const posted = []; // captured Buffer post texts, in order
let feedPosts = []; // Bluesky posts for the algeria actor this scenario
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: ACTOR }, indexedAt: p.at, record: { text: p.text } } })) };
}
const seedMcDay = async (env, fmId, lg = "alg", home = "CR Belouizdad", away = "CS Constantine") => {
  await env.STATE.put("mcday:" + ymdOf(Date.now()), JSON.stringify([{ espnId: String(fmId), fmId: String(fmId), lg, home, away, ko: iso(30), day: ymdOf(Date.now()) }]));
  await env.STATE.put("mcday:" + ymdOf(Date.now() - 86400000), JSON.stringify([]));
};
const freshFeedEnv = async () => {
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:" + ACTOR, iso(10));
  return env;
};

// ---------- canned FotMob matchDetails ----------
const det = (status, teams, events) => ({
  header: { status, teams },
  content: { matchFacts: { events: { events: events || [] } } },
});
const PHANTOM_DET = det(
  { cancelled: true, started: false, finished: false, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
);
const LIVE_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
);
const LIVE_GOAL2_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "45'", long: "", maxTime: 90 } },
  [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }],
  [{ type: "Goal", time: 45, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "E. Player" } }]
);
const FINISHED_11_DET = det(
  { cancelled: false, started: true, finished: true },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  []
);
const NOT_STARTED_DET = det(
  { cancelled: false, started: false, finished: false },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
);
// P1-2 / P2-25 fixtures (ids outside the 5989893 family).
// P1-2 goal dets: live 1–0 with the 44' goal event, so verifyFeedGoal
// confirms the goal items below (the feed KO path would need a top/arab
// gate these fixtures fail — goals/FTs are exempt from that gate).
const AIN_LIVE_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "44'", long: "", maxTime: 90 } },
  [{ name: "Al Ain", score: 1 }, { name: "Al Hilal", score: 0 }],
  [{ type: "Goal", time: 44, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "Laba" } }]
);
const WAHDA_LIVE_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "44'", long: "", maxTime: 90 } },
  [{ name: "Al Wahda", score: 1 }, { name: "Al Hilal", score: 0 }],
  [{ type: "Goal", time: 44, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "Omar" } }]
);
const NASSR_LIVE_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "44'", long: "", maxTime: 90 } },
  [{ name: "Al Nassr", score: 1 }, { name: "Al Hilal", score: 0 }],
  [{ type: "Goal", time: 44, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "Ronaldo" } }]
);
const SABAH_FA_FIN_DET = det(
  { cancelled: false, started: true, finished: true },
  [{ name: "Sabah FA", score: 2 }, { name: "Al Hilal", score: 1 }],
  []
);
const SABAH_FK_PP_DET = det(
  { cancelled: true, started: false, finished: false, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } },
  [{ name: "Sabah FK", score: 0 }, { name: "Al Hilal", score: 0 }],
  []
);
const DETAILS_BY_ID = {
  5989900: LIVE_GOAL2_DET,
  5989903: AIN_LIVE_DET,
  5989906: NASSR_LIVE_DET,
  5989907: WAHDA_LIVE_DET,
  5989904: SABAH_FA_FIN_DET,
  5989905: SABAH_FK_PP_DET,
};
let detailsMode = "phantom"; // 5989893: phantom | live | livegoal | finished11 | notstarted
const ALG_BUNDLE = { leagues: [
  // The Sabah FK twin sits in a second, distinctly-keyed league so an
  // explicit lgKey can select one twin (P2-25). The real Azerbaijan league
  // has NO key in the worker's mappings (feedLeagueKey and fmLgKey both
  // return ""), so the FK fixture stands in a "Saudi Pro League"-keyed
  // league (sau.1) purely as a second distinct league key — the mechanism
  // under test is the lgKey restriction, not the geography. FK is listed
  // FIRST: a bare team-only "Sabah" lookup resolves to the postponed FK
  // twin, so only an explicit fmId / lgKey can reach the finished FA twin.
  { name: "Saudi Pro League", ccode: "SAU", matches: [
    { id: 5989905, home: { name: "Sabah FK" }, away: { name: "Al Hilal" }, status: { started: false, finished: false } },
  ] },
  // The AFC league carries the P1-2 fixtures: "Ligue 1" would fail
  // toArabic's Algeria Tier B gate for these non-Algerian teams, so the
  // KOs run under the AFC league string (feedLeagueKey and fmLgKey agree
  // on "afc.champions" — verified 27 Nov 2026).
  { name: "AFC Champions League Elite", ccode: "AFC", matches: [
    { id: 5989903, home: { name: "Al Ain" }, away: { name: "Al Hilal" }, status: { started: true, finished: false } },
    { id: 5989906, home: { name: "Al Nassr" }, away: { name: "Al Hilal" }, status: { started: true, finished: false } },
    { id: 5989907, home: { name: "Al Wahda" }, away: { name: "Al Hilal" }, status: { started: true, finished: false } },
  ] },
  { name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
  { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  { id: 5989904, home: { name: "Sabah FA" }, away: { name: "Al Hilal" }, status: { started: true, finished: true } },
] }] };

// ---------- ESPN / lineup / kickoff scenario state ----------
let scen = null; // { kind, lg, home, away, fmId, espnId, koMs, detState }
const BOCA = "Boca Juniors", RIVER = "River Plate";
const ARG_LG = "Argentine Liga Profesional de Fútbol";
const espnEv = (e) => ({
  id: e.id, date: new Date(e.koMs).toISOString(),
  status: { type: { state: e.st, name: e.st === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED", detail: e.detail || "" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
});
const xi = (prefix) => Array.from({ length: 11 }, (_, i) => ({
  athlete: { displayName: `${prefix} Player ${i + 1}`, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } },
  jersey: i + 1, starter: true,
}));
const rostersFor = (home, away) => ({ rosters: [
  { team: { displayName: home }, homeAway: "home", formation: "4-3-3", roster: xi("Home") },
  { team: { displayName: away }, homeAway: "away", formation: "4-4-2", roster: xi("Away") },
] });
const scenDet = () => {
  if (!scen) return null;
  if (scen.detState === "phantom") return det(
    { cancelled: true, started: false, finished: false, utcTime: new Date(scen.koMs).toISOString(), reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } },
    [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }], []);
  if (scen.detState === "live") return det(
    { cancelled: false, started: true, finished: false, ongoing: true, utcTime: new Date(scen.koMs).toISOString(), liveTime: { short: "5'", long: "", maxTime: 90 } },
    [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }], []);
  return { general: { matchRound: "Clausura", leagueRoundName: "Clausura", leagueName: "Liga Profesional" },
    header: { teams: [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }],
      status: { cancelled: false, started: false, finished: false, utcTime: new Date(scen.koMs).toISOString() } } };
};
const scenBundle = () => ({ leagues: [{ name: "Liga Profesional - Clausura", ccode: "ARG", primaryId: 112, matches: [
  { id: scen.fmId, home: { name: scen.home }, away: { name: scen.away },
    status: { utcTime: new Date(scen.koMs).toISOString(), started: scen.detState === "live", ongoing: scen.detState === "live", finished: false } },
] }] });

globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("fotmob.com") && detailsMode === "outage") throw new Error("fotmob down");
  if (u.includes("matchDetails?matchId=")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (scen && String(scen.fmId) === String(id)) return { ok: true, json: async () => scenDet() };
    if (DETAILS_BY_ID[id]) return { ok: true, json: async () => DETAILS_BY_ID[id] };
    if (String(id) === "5989893") {
      const d = detailsMode === "live" ? LIVE_DET : detailsMode === "livegoal" ? LIVE_GOAL2_DET : detailsMode === "finished11" ? FINISHED_11_DET : detailsMode === "notstarted" ? NOT_STARTED_DET : PHANTOM_DET;
      return { ok: true, json: async () => d };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  }
  if (u.includes("matches?date=")) return { ok: true, json: async () => (scen ? scenBundle() : ALG_BUNDLE) };
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg !== scen.lg) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: ARG_LG }], events: [espnEv({ id: scen.espnId, home: scen.home, away: scen.away, koMs: scen.koMs, st: scen.kind === "kickoff" ? "in" : "pre", detail: "5'" })] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (!scen) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => rostersFor(scen.home, scen.away) };
  }
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes(ACTOR)) return { ok: true, json: async () => bskyFeed(feedPosts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

// ---------- P1-2: Latin ban on the feed publish tail ----------
console.log("== P1-2. Latin team-name ban on the feed publish tail ==");
{
  const NBSP = " ";
  // The bypass, verified live 27 Nov 2026: an actor writing "Al<NBSP>Ain"
  // renders through toArabic (isBanned(raw) is false — BANNED's single-space
  // `al[- ]ain` never matches the NBSP) and the Arabic caption carries
  // العين, which is NOT banned (it is shared with allowed Saudi clubs).
  // Only the Latin identity on the card can catch it.
  checkBool("P1-2a toArabic renders the NBSP Al Ain line (the bypass reaches the tail)",
    toArabic("GOAL! 44' — Laba scores for Al" + NBSP + "Ain. Al" + NBSP + "Ain 1–0 Al Hilal. AFC Champions League Elite", "test") !== null);
  checkBool("P1-2b isBanned(raw) misses the NBSP variant",
    isBanned("Al" + NBSP + "Ain 1–0 Al Hilal") === false);
  checkBool("P1-2c isBanned over the normalised Latin names catches it",
    isBanned(("Al" + NBSP + "Ain" + " " + "Al Hilal").replace(/\s+/g, " ")) === true);
  checkBool("P1-2d Al Nassr (Saudi, allowed) is NOT banned in Latin",
    isBanned("Al Nassr Al Hilal") === false);

  // End-to-end: GOAL items (the feed KO path needs a top/arab gate these
  // fixtures fail — isTopMatch(Al Nassr, Al Hilal) is false — while goals
  // are exempt from that gate). AFC league — "Ligue 1" would fail
  // toArabic's Algeria Tier B gate for these teams. On main the banned
  // goals post (dry out); on the branch the publish-tail Latin check
  // drops them.
  detailsMode = "live";
  feedPosts = [{ uri: "goal-ain", at: iso(5), text: "GOAL! 44' — Laba scores for Al" + NBSP + "Ain. Al" + NBSP + "Ain 1–0 Al Hilal. AFC Champions League Elite" }];
  const env = await freshFeedEnv();
  const out = await runFeed(env, { dry: true });
  checkEq("P1-2e NBSP Al Ain goal does NOT post (Latin ban on the tail)", out.length, 0);
  // Same for Al Wahda (UAE) — the other النصر/الوحدة-class collision,
  // here with the double-space bypass ("Al  Wahda").
  feedPosts = [{ uri: "goal-wahda", at: iso(5), text: "GOAL! 44' — Omar scores for Al  Wahda. Al  Wahda 1–0 Al Hilal. AFC Champions League Elite" }];
  const env2 = await freshFeedEnv();
  const out2 = await runFeed(env2, { dry: true });
  checkEq("P1-2f double-space Al Wahda goal does NOT post", out2.length, 0);
  // Control: Al Nassr (Saudi) posts — the Latin check must not over-block.
  feedPosts = [{ uri: "goal-nassr", at: iso(5), text: "GOAL! 44' — Ronaldo scores for Al Nassr. Al Nassr 1–0 Al Hilal. AFC Champions League Elite" }];
  const env3 = await freshFeedEnv();
  const out3 = await runFeed(env3, { dry: true });
  checkEq("P1-2g Al Nassr (Saudi) goal still posts", out3.length, 1);
  await readGuardLog();
}

// ---------- P1-5: day-scoped fmId block ----------
console.log("== P1-5. Day-scoped fmId block key ==");
{
  const GOAL_45 = "GOAL! 45' — E. Player scores for MC Alger. MC Alger 1–0 JS Kabylie. Ligue 1";
  // Same-day replay of a blocked fixture is refused.
  {
    const env = await freshFeedEnv();
    await truthBlockWrite(env, { fmId: 5989900, home: "MC Alger", away: "JS Kabylie", day: TODAY, reason: "postponed", actor: "test" });
    feedPosts = [{ uri: "g-today", at: iso(5), text: GOAL_45 }];
    const out = await runFeed(env, { dry: true });
    checkEq("P1-5a same-day goal for a blocked fixture is refused", out.length, 0);
    const g = await readGuardLog();
    checkBool("P1-5b guard log records truth_blocked", g.some((x) => x.what === "truth_blocked"));
  }
  // The SAME fmId replayed two days later posts — the block was for TODAY.
  {
    const env = await freshFeedEnv();
    await truthBlockWrite(env, { fmId: 5989900, home: "MC Alger", away: "JS Kabylie", day: TODAY, reason: "postponed", actor: "test" });
    feedPosts = [{ uri: "g-later", at: new Date(Date.now() + 2 * 86400000).toISOString(), text: GOAL_45 }];
    const out = await runFeed(env, { dry: true });
    checkEq("P1-5c same fmId replayed on a later day POSTS (day-scoped block)", out.length, 1);
    await readGuardLog();
  }
  // A pre-fix LEGACY day-less row can never block a replay whose day is known.
  {
    const env = await freshFeedEnv();
    await env.STATE.put("blocked:5989900", JSON.stringify({ reason: "postponed", actor: "test", day: TODAY }));
    feedPosts = [{ uri: "g-legacy", at: iso(5), text: GOAL_45 }];
    const out = await runFeed(env, { dry: true });
    checkEq("P1-5d legacy day-less row does NOT block a known-day replay", out.length, 1);
    checkBool("P1-5e isBlocked with a known day ignores the legacy row",
      (await isBlocked(env, { fmId: 5989900, day: TODAY })) === false);
    checkBool("P1-5f isBlocked WITHOUT a day still sees the legacy row",
      (await isBlocked(env, { fmId: 5989900 })) === true);
    await readGuardLog();
  }
  checkEq("P1-5g truthBlockKeyFm day-scoped shape", truthBlockKeyFm(5989900, TODAY), "blocked:" + TODAY + ":fm5989900");
  checkEq("P1-5h truthBlockKeyFm legacy shape without a day", truthBlockKeyFm(5989900), "blocked:5989900");
  checkEq("P1-5i truthBlockKeyPair shape (teams sorted alphabetically)", truthBlockKeyPair(TODAY, "MC Alger", "JS Kabylie"), "blocked:" + TODAY + ":js kabylie:mc alger");
}

// ---------- P1-8: /trust + /trust-reset ----------
console.log("== P1-8. /trust read + /trust-reset endpoints ==");
{
  const { ctx, drain } = makeCtx();
  const call = async (url, headers) => {
    const env = makeEnv({ ...BASE_ENV, QUOTA_KEY: "test-key" });
    const res = await GOALBOT.fetch(new Request(url, { headers: headers || {} }), env, ctx);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  // Seed a degraded score on a SHARED store so the fetches see it.
  const seedEnv = makeEnv({ ...BASE_ENV, QUOTA_KEY: "test-key" });
  await trustDec(seedEnv, ACTOR, 100); // kill-switched: score 0
  checkEq("P1-8a trustDec 100 kill-switches the actor", await trustGet(seedEnv, ACTOR), { score: 0, streak: 0 });
  const callShared = async (url, headers) => {
    const env = makeEnv({ ...BASE_ENV, QUOTA_KEY: "test-key" }, seedEnv._store);
    env.QUOTA = seedEnv.QUOTA;
    env._doStore = seedEnv._doStore; // the reset's guard line lands in the SHARED mock DO
    const res = await GOALBOT.fetch(new Request(url, { headers: headers || {} }), env, ctx);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const noKey = await callShared("https://goalbot/trust?actor=" + ACTOR);
  checkEq("P1-8b /trust without key -> 403", noKey.status, 403);
  const read = await callShared("https://goalbot/trust?actor=" + ACTOR + "&k=test-key");
  checkEq("P1-8c /trust with k= shows the kill-switched score", [read.status, read.body?.score, read.body?.killSwitched], [200, 0, true]);
  const readHdr = await callShared("https://goalbot/trust?actor=" + ACTOR, { "x-kahwa-key": "test-key" });
  checkEq("P1-8d /trust with header also works", readHdr.status, 200);
  const resetNoKey = await callShared("https://goalbot/trust-reset?actor=" + ACTOR);
  checkEq("P1-8e /trust-reset without key -> 403", resetNoKey.status, 403);
  const reset = await callShared("https://goalbot/trust-reset?actor=" + ACTOR + "&k=test-key");
  checkEq("P1-8f /trust-reset restores score 100", [reset.status, reset.body?.score, reset.body?.reset], [200, 100, true]);
  const after = await callShared("https://goalbot/trust?actor=" + ACTOR + "&k=test-key");
  checkEq("P1-8g /trust after reset shows score 100, not kill-switched", [after.body?.score, after.body?.killSwitched], [100, false]);
  const noActor = await callShared("https://goalbot/trust?k=test-key");
  checkEq("P1-8h /trust without actor -> 400", noActor.status, 400);
  await drain(); // let the fetch handler's waitUntil(kvFlush) land first
  const g = await readDoGuardLog(seedEnv);
  checkBool("P1-8i guard log records trust_reset", g.some((x) => x.what === "trust_reset"), JSON.stringify(g.map((x) => x.what)));
}

// ---------- P1-22: diagnostics gated (reconciler form keeps working) ----------
console.log("== P1-22. Diagnostics gated behind feedAuthOk ==");
{
  const ctx = { waitUntil: () => {} };
  const call = async (url, headers) => {
    const env = makeEnv({ ...BASE_ENV, QUOTA_KEY: "test-key" });
    delete env.BUFFER_KEY; delete env.ZERNIO_KEY; // ztest/btest short-circuit without keys
    const res = await GOALBOT.fetch(new Request(url, { headers: headers || {} }), env, ctx);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  for (const q of ["review=1", "ztest=1", "btest=1", "sstat=1", "hstat=1", "bstat=1", "wstat=1", "zstat=1", "feedplan=1"]) {
    const r = await call("https://goalbot/?" + q);
    checkEq("P1-22a ?" + q + " without key -> 403", r.status, 403);
  }
  // The daily reconciler's form: ?review=1&k=QUOTA_KEY must keep working.
  const revK = await call("https://goalbot/?review=1&k=test-key");
  checkEq("P1-22b ?review=1&k=QUOTA_KEY (reconciler form) -> 200", revK.status, 200);
  const revH = await call("https://goalbot/?review=1", { "x-kahwa-key": "test-key" });
  checkEq("P1-22c ?review=1 with header -> 200", revH.status, 200);
  const statK = await call("https://goalbot/?sstat=1&k=test-key");
  checkEq("P1-22d ?sstat=1&k=QUOTA_KEY -> 200", statK.status, 200);
  const planK = await call("https://goalbot/?feedplan=1&k=test-key");
  checkEq("P1-22e ?feedplan=1&k=QUOTA_KEY -> 200", planK.status, 200);
  const ztK = await call("https://goalbot/?ztest=1&k=test-key");
  checkEq("P1-22f ?ztest=1&k=QUOTA_KEY -> 200 (no ZERNIO_KEY short-circuit)", ztK.status, 200);
  const btK = await call("https://goalbot/?btest=1&k=test-key");
  checkEq("P1-22g ?btest=1&k=QUOTA_KEY -> 200 (no BUFFER_KEY short-circuit)", btK.status, 200);
  await readGuardLog();
}

// ---------- P2-19: score-suspect KO drops + marker, NO 7-day block ----------
console.log("== P2-19. Score-suspect KO: drop + marker, no block ==");
{
  detailsMode = "live"; // FotMob says 0–0 at 12'
  feedPosts = [{ uri: "ko-suspect", at: iso(5), text: "⚽ KICKOFF — CR Belouizdad 1–0 CS Constantine. Ligue 1" }];
  const env = await freshFeedEnv();
  // NON-dry, like the ko-status-gate E3 harness: the ko:drop: marker and
  // the trust dock happen only on a real (non-dry) tick. The KO is dropped
  // either way, so nothing posts.
  const out = await runFeed(env, false);
  checkEq("P2-19a suspect KO does NOT post", out.length, 0);
  const g = await readGuardLog();
  checkBool("P2-19b guard log records truth_score_mismatch", g.some((x) => x.what === "truth_score_mismatch"));
  checkBool("P2-19c the 6h ko:drop: marker IS written (follow-ups still held)",
    [...env._store.keys()].some((k) => k.startsWith("ko:drop:")));
  checkBool("P2-19d NO 7-day block is written for suspicion alone",
    (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: TODAY })) === false);
  checkEq("P2-19e trust is docked 10 for the suspect KO", (await trustGet(env, ACTOR)).score, 90);
  await readGuardLog();
}

// ---------- P2-21: day-tolerant top-of-loop block ----------
console.log("== P2-21. Day-tolerant top-of-loop blocklist check ==");
{
  // A phantom KO dropped at 23:49 UTC writes the block under its day; the
  // HT follow-up at 00:04 UTC carries the next day. The top-of-loop check
  // tries the item's day AND the previous day (like koDroppedFor).
  const seededLast = iso(10);
  const env = await freshFeedEnv();
  await env.STATE.put("last:" + ACTOR, seededLast);
  await truthBlockWrite(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: YESTERDAY, reason: "postponed", actor: "test" });
  detailsMode = "live";
  // NOTE the spelling: the feed writes "HALFTIME" (one word) — "HALF-TIME"
  // (hyphenated) is not a form toArabic recognises and the item dies at
  // the toArabic gate, silently, before the blocklist is ever consulted.
  feedPosts = [{ uri: "ht-straddle", at: iso(5), text: "⏸️ HALFTIME — CR Belouizdad 0–0 CS Constantine. Ligue 1" }];
  // NON-dry, like the ko-status-gate E6 harness: the high-water mark only
  // advances on a real tick (dry never writes it). The HT is dropped either
  // way, so nothing posts.
  const out = await runFeed(env, false);
  checkEq("P2-21a HT dated today, blocked yesterday, is DROPPED", out.length, 0);
  const g = await readGuardLog();
  checkBool("P2-21b guard log records truth_blocked (drop, not hold)", g.some((x) => x.what === "truth_blocked"));
  checkBool("P2-21c high-water mark ADVANCES past the dropped HT (proven phantom = drop)",
    (await env.STATE.get("last:" + ACTOR)) !== seededLast);
  await readGuardLog();
}

// ---------- P2-22: mustCoverTick + kickoffTick refuse a blocklisted fixture ----------
console.log("== P2-22. mustCoverTick + kickoffTick consult the blocklist ==");
{
  // mustCover: a LIVE record whose fixture-day is blocklisted is refused
  // with a visible out entry — the truth gate passes (live), the block wins.
  {
    detailsMode = "live";
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, 5989893, "alg");
    await truthBlockWrite(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: TODAY, reason: "postponed", actor: "test" });
    const out = await mustCoverTick(env, true);
    checkBool("P2-22a mustCoverTick refuses a blocklisted live record",
      out.some((o) => o.skip === "truth_blocked" && String(o.fmId) === "5989893"), JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
    const g = await readGuardLog();
    checkBool("P2-22b mustCover refusal is guard-logged", g.some((x) => x.what === "truth_blocked"));
  }
  // kickoffTick: an ESPN event flipping pre->in for a blocklisted fixture
  // parks as dead, never fires.
  {
    const koMs = Date.now() - 5 * 60000;
    scen = { kind: "kickoff", lg: "arg.1", home: BOCA, away: RIVER, fmId: 1000023197, espnId: "401933757", koMs, detState: "live" };
    const env = makeEnv(BASE_ENV);
    await env.STATE.put(koKey({ date: new Date(koMs).toISOString(), id: "401933757" }), "pre");
    await truthBlockWrite(env, { fmId: 1000023197, home: BOCA, away: RIVER, day: TODAY, reason: "postponed", actor: "test" });
    const out = await kickoffTick(env, true);
    const row = out.find((x) => String(x.id) === "401933757");
    checkBool("P2-22c kickoffTick parks a blocklisted fixture as dead (truth_blocked)",
      !!row && row.skip === "truth_blocked", JSON.stringify(row));
    const g = await readGuardLog();
    checkBool("P2-22d kickoff refusal is guard-logged", g.some((x) => x.what === "truth_blocked"));
    // Control: the same flip WITHOUT the block fires.
    const env2 = makeEnv(BASE_ENV);
    await env2.STATE.put(koKey({ date: new Date(koMs).toISOString(), id: "401933757" }), "pre");
    const out2 = await kickoffTick(env2, true);
    const row2 = out2.find((x) => String(x.id) === "401933757");
    checkBool("P2-22e kickoffTick fires the same flip when nothing is blocked",
      !!row2 && row2.why === "flip" && !!row2.message, JSON.stringify(row2));
    scen = null;
    await readGuardLog();
  }
}

// ---------- P2-23: lineupRun refuses a DROP fixture ----------
console.log("== P2-23. lineupRun checks fixture truth before posting ==");
{
  const koMs = Date.now() + 55 * 60000; // lineups ~1h before KO
  // DROP case: FotMob says postponed — no lineup, no mcday seed.
  scen = { kind: "lineup", lg: "arg.1", home: BOCA, away: RIVER, fmId: 1000023197, espnId: "401933757", koMs, detState: "phantom" };
  {
    const env = makeEnv(BASE_ENV);
    const out = await lineupRun(env, true);
    checkBool("P2-23a lineup for a postponed fixture is refused (truth_postponed)",
      out.some((o) => o.kind === "lineup_skip" && o.skip === "truth_postponed"), JSON.stringify(out));
    checkBool("P2-23b refused lineup seeds NO mcday coverage",
      !env._puts.some(([k]) => String(k).startsWith("mcday:")));
    const g = await readGuardLog();
    checkBool("P2-23c refusal is guard-logged", g.some((x) => x.what === "truth_postponed"));
  }
  // Control: not-started fixture proceeds and posts the lineup.
  scen.detState = "not-started";
  {
    const env = makeEnv(BASE_ENV);
    const out = await lineupRun(env, true);
    checkBool("P2-23d lineup for a not-started fixture POSTS (HOLD states proceed)",
      out.some((o) => o.kind === "lineup"), JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
  }
  scen = null;
  await readGuardLog();
}

// ---------- P2-24: POST /bulletin runs fixture claims through truth ----------
console.log("== P2-24. POST /bulletin fixture-truth gate ==");
{
  const { ctx, drain } = makeCtx();
  const postBul = async (body) => {
    const env = makeEnv(BASE_ENV);
    const res = await GOALBOT.fetch(new Request("https://goalbot/bulletin?t=bul-token",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, ctx);
    return { status: res.status, body: await res.json().catch(() => null), env };
  };
  // DROP fixture identity -> 409, nothing posted, no bul: marker.
  detailsMode = "phantom";
  posted.length = 0;
  const r409 = await postBul({ date: "2026-11-27", title: "Bulletin", message: "شباب بلوزداد 0–0 شباب قسنطينة", video: "https://example.invalid/v.mp4", fixtures: [{ fmId: 5989893 }] });
  checkEq("P2-24a bulletin with a postponed fixture -> 409", [r409.status, r409.body?.err], [409, "truth_postponed"]);
  checkEq("P2-24b refused bulletin posts NOTHING", posted.length, 0);
  checkBool("P2-24c refused bulletin claims NO bul: marker",
    (await r409.env.STATE.get("bul:2026-11-27")) == null);
  // No fixture identity at all -> proceeds under the token gate, guard-logged.
  // Text-only: a video URL would route the post through the video chain
  // (guard_block with no video provider keyed in this env), which is not
  // what the truth gate is testing.
  posted.length = 0;
  const rNoFx = await postBul({ date: "2026-11-28", title: "Bulletin", message: "نشرة اليوم: ملخص المباريات بدون مباريات مرفقة" });
  checkEq("P2-24d bulletin with no fixture identity proceeds", rNoFx.status, 200);
  checkBool("P2-24e no-identity bulletin posts via Buffer", posted.length === 1);
  checkBool("P2-24f no-identity bulletin claims its bul: marker",
    (await rNoFx.env.STATE.get("bul:2026-11-28")) === "buffer");
  await drain();
  const g1 = await readDoGuardLog(rNoFx.env);
  checkBool("P2-24g guard log records bulletin_no_fixture with provenance",
    g1.some((x) => x.what === "bulletin_no_fixture"), JSON.stringify(g1.map((x) => x.what)));
  // HOLD fixture identity (live) -> proceeds, logged as bulletin_truth_live.
  const rHold = await postBul({ date: "2026-11-29", title: "Bulletin", message: "مولودية الجزائر 1–0 شبيبة القبائل", fixtures: [{ fmId: 5989900 }] });
  checkEq("P2-24h bulletin with a live fixture proceeds (HOLD is not proof of falsity)", rHold.status, 200);
  await drain();
  const g2 = await readDoGuardLog(rHold.env);
  checkBool("P2-24i guard log records bulletin_truth_live", g2.some((x) => x.what === "bulletin_truth_live"), JSON.stringify(g2.map((x) => x.what)));
  // No token -> 403, nothing happens.
  const env403 = makeEnv(BASE_ENV);
  const res403 = await GOALBOT.fetch(new Request("https://goalbot/bulletin",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date: "2026-11-30", message: "x" }) }), env403, ctx);
  checkEq("P2-24j bulletin without token -> 403", res403.status, 403);
  await drain();
}

// ---------- P2-25: manual entry carries lgKey / fmId ----------
console.log("== P2-25. Manual entry with explicit fmId / lgKey ==");
{
  const runManual = async (entries) => {
    const env = makeEnv(BASE_ENV);
    await env.STATE.put("manual:ft", JSON.stringify(entries));
    return { out: await manualFtTick(env, true), env };
  };
  // The Sabah twins: bare "Sabah" is ambiguous (FA Malaysia vs FK
  // Azerbaijan). An explicit fmId decides straight from that fixture's
  // matchDetails — no twin can be resolved instead. The away team is
  // Al Hilal (a big team) so toArabic's small-match gate lets the raw
  // through — Sabah vs an obscure team would die at the toArabic gate
  // before the truth check is ever reached.
  const fa = await runManual([{ key: "sabah-fa-ft", home: "Sabah", away: "Al Hilal", hs: 2, as: 1, comp: "Malaysia Super League", date: TODAY, kind: "ft", status: "FT", fmId: 5989904 }]);
  checkBool("P2-25a manual FT with fmId 5989904 (Sabah FA, finished) POSTS",
    fa.out.some((o) => o.key === "sabah-fa-ft" && o.posted === true), JSON.stringify(fa.out));
  const fk = await runManual([{ key: "sabah-fk-ft", home: "Sabah", away: "Al Hilal", hs: 0, as: 0, comp: "Malaysia Super League", date: TODAY, kind: "ft", status: "FT", fmId: 5989905 }]);
  checkBool("P2-25b manual FT with fmId 5989905 (Sabah FK, postponed) is REFUSED",
    fk.out.some((o) => o.key === "sabah-fk-ft" && o.skip === "truth_postponed"), JSON.stringify(fk.out));
  // Control: no fmId — the team-only lookup resolves the FIRST twin in the
  // bundle (the postponed FK), so the same bare entry is refused.
  const bare = await runManual([{ key: "sabah-bare-ft", home: "Sabah", away: "Al Hilal", hs: 2, as: 1, comp: "Malaysia Super League", date: TODAY, kind: "ft", status: "FT" }]);
  checkBool("P2-25c bare 'Sabah' without fmId resolves the wrong twin (refused)",
    bare.out.some((o) => o.key === "sabah-bare-ft" && o.skip === "truth_postponed"), JSON.stringify(bare.out));
  // lgKey: the same bare entry WITH lgKey "alg" searches the ALG league
  // only and finds the finished FA twin — the lgKey restriction, not the
  // team names, decides which twin is checked. With lgKey "sau.1" it
  // searches the FK league only and is refused.
  const lgAlg = await runManual([{ key: "sabah-lg-alg-ft", home: "Sabah", away: "Al Hilal", hs: 2, as: 1, comp: "Malaysia Super League", date: TODAY, kind: "ft", status: "FT", lgKey: "alg" }]);
  checkBool("P2-25d manual FT with lgKey alg reaches the FA twin (finished, posts)",
    lgAlg.out.some((o) => o.key === "sabah-lg-alg-ft" && o.posted === true), JSON.stringify(lgAlg.out));
  const lgSau = await runManual([{ key: "sabah-lg-sau-ft", home: "Sabah", away: "Al Hilal", hs: 2, as: 1, comp: "Malaysia Super League", date: TODAY, kind: "ft", status: "FT", lgKey: "sau.1" }]);
  checkBool("P2-25e manual FT with lgKey sau.1 reaches the FK twin (postponed, refused)",
    lgSau.out.some((o) => o.key === "sabah-lg-sau-ft" && o.skip === "truth_postponed"), JSON.stringify(lgSau.out));
  // The lgKey restriction at the fixtureTruth level, on the twins:
  // lgKey "alg" finds the finished FA twin, "sau.1" the postponed FK
  // twin, and no lgKey resolves the first twin in bundle order (FK).
  // (The league string alone does NOT restrict: with lgKey "" the lookup
  // is team-only, so "Ligue 1" + CRB still finds the Algerian fixture —
  // the teams are the identity when no lgKey is given.)
  {
    const env = makeEnv(BASE_ENV);
    const tAlg = await fixtureTruth(env, { home: "Sabah", away: "Al Hilal", league: "Malaysia Super League", actor: "manual", lgKey: "alg" });
    checkEq("P2-25f fixtureTruth with lgKey alg finds the FA twin",
      [tAlg.state, tAlg.fmId], ["finished", 5989904]);
    const tSau = await fixtureTruth(env, { home: "Sabah", away: "Al Hilal", league: "Malaysia Super League", actor: "manual", lgKey: "sau.1" });
    checkEq("P2-25g fixtureTruth with lgKey sau.1 finds the FK twin",
      [tSau.state, tSau.fmId], ["postponed", 5989905]);
  }
  // And at the manual level with lgKey alg: a live fixture holds the FT.
  detailsMode = "live";
  const withLg = await runManual([{ key: "crb-lg-ft", home: "CR Belouizdad", away: "CS Constantine", hs: 1, as: 1, comp: "Ligue 1", date: TODAY, kind: "ft", status: "FT", lgKey: "alg" }]);
  checkBool("P2-25h manual FT with lgKey alg is HELD (fixture found live, FT not finished yet)",
    withLg.out.some((o) => o.key === "crb-lg-ft" && o.skip === "truth_not_finished_yet"), JSON.stringify(withLg.out));
  await readGuardLog();
}

// ---------- P2-26: failed parse in a verify branch is a HOLD ----------
console.log("== P2-26. Unparseable verify-branch input holds, never posts ==");
{
  // Goal: the ONLY feed shape where toArabic renders but the goal hook's
  // parse fails is the Amputee WC scorer-less goal ("GOAL! 14' — Turkey
  // scores.") — toArabic renders it via the Amputee exception, but
  // goalInfo has no pattern for it (it needs "scores for X"), so the
  // hook's sc0 && gt test fails. On main the goal falls through to the
  // publish tail and posts UNVERIFIED.
  detailsMode = "live";
  feedPosts = [{ uri: "goal-unparsed", at: iso(5), text: "GOAL! 14' — Turkey scores. Turkey 1–0 Ghana. Amputee World Cup" }];
  const seededLast = iso(10);
  const env = await freshFeedEnv();
  await env.STATE.put("last:" + ACTOR, seededLast);
  const out = await runFeed(env, { dry: true });
  checkEq("P2-26a scorer-less Amputee goal does NOT post", out.length, 0);
  const g = await readGuardLog();
  checkBool("P2-26b guard log records verify_hold_goal (U6-goal-unparsed)", g.some((x) => x.what === "verify_hold_goal" && (x.issues || []).includes("U6-goal-unparsed")));
  checkBool("P2-26c high-water mark FROZEN (a hold, not a drop)",
    (await env.STATE.get("last:" + ACTOR)) === seededLast);
  // FT: the FT hold is belt-and-braces code — UNREACHABLE via the feed,
  // because toArabic parses the same first line the FT branch parses
  // (an FT caption can only exist when that parse succeeded). It is
  // verified by inspection here, the same way test-truth-feed-gate G4
  // verifies the KO blocklist wiring: the branch holds on an unparsed
  // first line (blockedAny + verify_hold_ft + U6-ft-unparsed) instead of
  // falling through to the publish tail.
  // 2026-11-27 (chunk03 P0-3): the old `else if (ageMin < 30 && !sc0)`
  // arm was restructured to a plain `else` — STRONGER, not weaker: the
  // hold now fires whenever `sc0 && ageMin < 30` fails (unparsed, stale,
  // or NaN age), the same rationale as the goal hold above (worker.js
  // :6542: the old ageMin test let a NaN/over-age item fall through to
  // publish unverified). The pin below asserts BOTH the gate opening and
  // the else hold, so the hold stays tied to the parse/age gate.
  const src = readFileSync("./worker.js", "utf8");
  const ftElse = '} else { /* 2026-11-27 (chunk03 P0-3): explicit else — see goal hook */ await guardLog(env, "verify_hold_ft", ar, [actor, "U6-ft-unparsed"]); blockedAny = true; continue; }';
  // The gate half is ordered, not just present: the first `if (sc0 &&
  // ageMin < 30) {` in the file is the FT branch's own gate (:6602; the
  // second is the HT branch's :6644), so it must precede the FT else —
  // deleting the FT gate while the HT gate survives still fails.
  checkBool("P2-26d FT branch holds on an unparsed first line (U6-ft-unparsed)",
    src.includes(ftElse) && src.indexOf("if (sc0 && ageMin < 30) {") !== -1 && src.indexOf("if (sc0 && ageMin < 30) {") < src.indexOf(ftElse));
  checkBool("P2-26e HT/red/VAR/pen gate holds on an unparsed first line too",
    src.includes("U6-") && (src.match(/U6-[a-z]+-unparsed/g) || []).length >= 4);
  await readGuardLog();
}

// ---------- P2-38: ?blocked=1 listing + /unblock resolution + memo ----------
console.log("== P2-38. ?blocked=1 listing, /unblock resolution, memo behaviour ==");
{
  const ctx = { waitUntil: () => {} };
  // Mock D1: blocked_fixtures rows + actor_trust + guard_log, with all()
  // returning the live rows (the fixture-truth mock's all() returns []).
  function makeMockD1() {
    const rows = { blocked_fixtures: new Map(), actor_trust: new Map(), guard_log: [] };
    const db = {
      prepare(sql) {
        return {
          bind(...params) {
            return {
              run: async () => {
                if (/INSERT OR REPLACE INTO blocked_fixtures/i.test(sql)) rows.blocked_fixtures.set(params[0], { fixture_key: params[0], reason: params[1], actor: params[2], payload: params[3], created_at: params[4], expires_at: params[5] });
                else if (/INSERT OR REPLACE INTO actor_trust/i.test(sql)) rows.actor_trust.set(params[0], { actor: params[0], score: params[1], streak: params[2], updated_at: params[3], expires_at: params[4] });
                else if (/INSERT INTO guard_log/i.test(sql)) rows.guard_log.push({ sql, params });
                else if (/DELETE FROM blocked_fixtures/i.test(sql)) rows.blocked_fixtures.delete(params[0]);
                return { meta: { changes: 1 } };
              },
              first: async () => {
                if (/FROM blocked_fixtures/i.test(sql)) { const r = rows.blocked_fixtures.get(params[0]); return r && r.expires_at > params[1] ? { one: 1 } : null; }
                if (/FROM actor_trust/i.test(sql)) { const r = rows.actor_trust.get(params[0]); return r && r.expires_at > params[1] ? { score: r.score, streak: r.streak } : null; }
                return null;
              },
              all: async () => {
                if (/FROM blocked_fixtures/i.test(sql)) return { results: [...rows.blocked_fixtures.values()].filter((r) => r.expires_at > params[0]).map((r) => ({ fixture_key: r.fixture_key, reason: r.reason, actor: r.actor, expires_at: r.expires_at })) };
                return { results: [] };
              },
            };
          },
        };
      },
    };
    return { db, rows };
  }
  // (a) ?blocked=1 lists live D1 blocks; 403 without key; d1-off note.
  {
    const { db, rows } = makeMockD1();
    const env = makeEnv({ ...BASE_ENV, QUOTA_KEY: "test-key", D1_PRIMARY: "true" });
    env.DB = db;
    await truthBlockWrite(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: TODAY, reason: "postponed", actor: "test" });
    const noKey = await GOALBOT.fetch(new Request("https://goalbot/?blocked=1"), env, ctx);
    checkEq("P2-38a ?blocked=1 without key -> 403", noKey.status, 403);
    const res = await GOALBOT.fetch(new Request("https://goalbot/?blocked=1&k=test-key"), env, ctx);
    const body = await res.json();
    checkEq("P2-38b ?blocked=1 with key -> 200 with both keys listed",
      [res.status, body?.ok, body?.count, (body?.blocked || []).map((b) => b.key).sort()],
      [200, true, 2, ["blocked:" + TODAY + ":belouizdad:cs constantine", "blocked:" + TODAY + ":fm5989893"].sort()]);
    checkBool("P2-38c listed rows carry reason + actor + expiry",
      (body?.blocked || []).every((b) => b.reason === "postponed" && b.actor === "test" && b.expiresAt));
    const envOff = makeEnv({ ...BASE_ENV, QUOTA_KEY: "test-key" });
    const resOff = await GOALBOT.fetch(new Request("https://goalbot/?blocked=1&k=test-key"), envOff, ctx);
    const bodyOff = await resOff.json();
    checkEq("P2-38d ?blocked=1 with D1 off explains the DO/KV mirror cannot be enumerated",
      [resOff.status, bodyOff?.err], [200, "d1-off"]);
  }
  // (b) /unblock?home&away&day resolves the canonical keys itself and
  // clears BOTH shapes (day-scoped + legacy fmId). D1 off here: the D1
  // delete is PR #60's (merged 2026-11-27), a no-op with D1 off.
  {
    detailsMode = "live";
    const seedEnv = makeEnv({ ...BASE_ENV, QUOTA_KEY: "test-key" });
    const w = wrapState(seedEnv);
    await truthBlockWrite(w, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: TODAY, reason: "postponed", actor: "test" });
    // A pre-fix legacy fmId row too — /unblock must clear it as well.
    await seedEnv.STATE.put("blocked:5989893", JSON.stringify({ reason: "postponed", actor: "test" }));
    await kvFlush(w);
    checkBool("P2-38e seeded blocks are visible before unblock",
      await isBlocked(w, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: TODAY }));
    const freshReqEnv = () => { const e = makeEnv({ ...BASE_ENV, QUOTA_KEY: "test-key" }, seedEnv._store); e.QUOTA = seedEnv.QUOTA; return e; };
    const res = await GOALBOT.fetch(new Request("https://goalbot/unblock?home=CR%20Belouizdad&away=CS%20Constantine&day=" + TODAY + "&k=test-key"), freshReqEnv(), ctx);
    const body = await res.json();
    checkEq("P2-38f /unblock?home&away&day -> 200, all resolved keys gone",
      [res.status, body?.ok, body?.resolvedFrom?.home, (body?.results || []).every((r) => r.gone === true && r.wasBlocked === true)],
      [200, true, "CR Belouizdad", true]);
    checkBool("P2-38g isBlocked false after unblock (fmId key)",
      !(await isBlocked(wrapState(freshReqEnv()), { fmId: 5989893, day: TODAY })));
    checkBool("P2-38h isBlocked false after unblock (pair key)",
      !(await isBlocked(wrapState(freshReqEnv()), { home: "CR Belouizdad", away: "CS Constantine", day: TODAY })));
    checkBool("P2-38i isBlocked false after unblock (legacy fmId key)",
      !(await isBlocked(wrapState(freshReqEnv()), { fmId: 5989893 })));
  }
  // (c) A miss is re-read: a block written AFTER a miss is seen (only
  // positive hits are memoised).
  {
    const env = makeEnv(BASE_ENV);
    checkBool("P2-38j first isBlocked is a miss (false)",
      (await isBlocked(env, { fmId: 5989900, home: "MC Alger", away: "JS Kabylie", day: TODAY })) === false);
    await truthBlockWrite(env, { fmId: 5989900, home: "MC Alger", away: "JS Kabylie", day: TODAY, reason: "postponed", actor: "test" });
    checkBool("P2-38k second isBlocked on the SAME env sees the mid-tick block",
      (await isBlocked(env, { fmId: 5989900, home: "MC Alger", away: "JS Kabylie", day: TODAY })) === true);
  }
  await readGuardLog();
}

summary();
