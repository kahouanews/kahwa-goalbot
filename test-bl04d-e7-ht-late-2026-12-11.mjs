// test-bl04d-e7-ht-late-2026-12-11.mjs — BL-04D E7 PR-2: HT late recovery.
// A held HT used to die at the P1-16 30-min stale_drop gate even at clock
// ~60' with its score still provable from first-half events. Now: aged HT
// recovers while match clock <=75' (guard ht_late_recovery + why), drops
// past 75'/finished/already-posted (ht_late_drop + stale_drop ht:<why>),
// and an unproven clock passes only as hold-for-proof (downstream holds
// unknown — nothing posts blind). Non-HT aged items keep stale_drop.
// Run: node test-bl04d-e7-ht-late-2026-12-11.mjs
import * as W from "./worker.js";
import { run as runFeed, wrapState, kcHandle, guardFlush, htLateDecide, HT_LATE_CLOCK_MAX, HT_RESUME_LINE, koSharedKey, koFmKey } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name, extra); } };

const RealDate = globalThis.Date;
let MOCK_NOW = null;
class MockDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [MOCK_NOW ?? RealDate.now()])); }
  static now() { return MOCK_NOW ?? RealDate.now(); }
}
globalThis.Date = MockDate;
const T0 = Date.parse("2026-12-11T20:00:00Z");
const isoAt = (ms) => new Date(ms).toISOString();

// ---------- A. pure htLateDecide ----------
console.log("== A. htLateDecide ==");
check("A1 clock max is 75", HT_LATE_CLOCK_MAX === 75);
check("A2 clock 62 recovers", htLateDecide({ ageMin: 40, clock: 62, finished: false, lt: "62'" }).recover === true);
check("A3 clock 75 recovers (boundary)", htLateDecide({ ageMin: 45, clock: 75, finished: false, lt: "75'" }).recover === true);
check("A4 clock 76 drops clock>75", (() => { const d = htLateDecide({ ageMin: 46, clock: 76, finished: false, lt: "76'" }); return !d.recover && d.why === "clock>75"; })());
check("A5 still HT recovers clock-ht", (() => { const d = htLateDecide({ ageMin: 35, clock: 47, finished: false, lt: "HT" }); return d.recover && d.why === "clock-ht"; })());
check("A6 finished drops", htLateDecide({ ageMin: 40, clock: 62, finished: true, lt: "" }).why === "finished");
check("A7 ht already posted drops first", htLateDecide({ ageMin: 40, clock: 62, finished: false, lt: "62'", htPosted: true }).why === "ht-already-posted");
check("A8 ft already posted drops", htLateDecide({ ageMin: 40, clock: 62, finished: false, lt: "62'", ftPosted: true }).why === "ft-already-posted");
check("A9 unknown clock age 40 hold-for-proof", (() => { const d = htLateDecide({ ageMin: 40, clock: null, finished: false, lt: "" }); return d.recover && d.why === "clock-unknown-hold-for-proof"; })());
check("A10 unknown clock age 80 drops ageout", htLateDecide({ ageMin: 80, clock: 0, finished: false, lt: "" }).why === "clock-unknown-ageout");

// ---------- harness (chunk03 pattern) ----------
const det = (status, teams, events) => ({ header: { status, teams }, content: { matchFacts: { events: { events: events || [] } } } });
const goalEv = (time, player, isHome) => ({ type: "Goal", time, overloadTime: 0, isHome, player: { name: player } });
const liveDet = (clock, hs, as, finished = false) => det(
  { cancelled: false, started: true, finished, ongoing: !finished, liveTime: { short: finished ? "" : clock + "'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: hs }, { name: "CS Constantine", score: as }],
  [goalEv(20, "A. Player", true), goalEv(40, "B. Player", false), goalEv(55, "C. Player", true)]
); // HT was 1-1; current score 2-1 after 55'
const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: true, finished: false } },
] }] };
function makeMapKV(store) {
  const kv = { get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  kv.raw = kv; return kv;
}
function mkSt() {
  const m = new Map();
  return { _m: m, get: async (k) => { if (Array.isArray(k)) { const o = new Map(); for (const x of k) if (m.has(x)) o.set(x, m.get(x)); return o; } return m.has(k) ? m.get(k) : undefined; },
    put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); },
    list: async ({ prefix = "kc:", limit = 500 } = {}) => { const o = []; for (const [k, v] of m) { if (k.startsWith(prefix)) o.push([k, v]); if (o.length >= limit) break; } return o; } };
}
function makeDoReal() {
  const st = mkSt();
  const stub = { fetch: async (_u, o) => ({ json: async () => kcHandle(st, JSON.parse(o.body)) }) };
  return { QUOTA: { idFromName: () => "page", get: () => stub } };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };
let currentDet = liveDet(62, 2, 1);
let feedPosts = [];
const posted = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) return { ok: true, json: async () => currentDet };
  if (u.includes("matches?date=")) return { ok: true, json: async () => ALG_BUNDLE };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("algeria.goalbot.dev")) return { ok: true, json: async () => ({ feed: feedPosts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) }) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const ACTOR = "algeria.goalbot.dev";
const HT11 = "⏸️ HALFTIME — CR Belouizdad 1–1 CS Constantine. Ligue 1";
async function scenario({ ageMin, detNow, seed = async () => {}, text = HT11 }) {
  const store = new Map(); const doReal = makeDoReal();
  const env = { ...BASE_ENV, STATE: makeMapKV(store), QUOTA: doReal.QUOTA, _store: store };
  await env.STATE.put("last:" + ACTOR, isoAt(T0 - 90 * 60000));
  for (const d of ["20261211", "20261210"]) {
    await env.STATE.put(koSharedKey("CR Belouizdad", "CS Constantine", d), "1");
    await env.STATE.put(koFmKey(d, 5989893), "1");
  }
  await env.STATE.put(W.goalEvKey("5989893", "1-0"), "feed:20");
  await env.STATE.put(W.goalEvKey("5989893", "1-1"), "feed:40");
  await seed(env, store);
  feedPosts = [{ uri: "x1", at: isoAt(T0 - ageMin * 60000), text }];
  currentDet = detNow;
  MOCK_NOW = T0;
  W.resetGuardBuf();
  const mark0 = posted.length;
  await runFeed(env, false);
  const g = [...W.getGuardBuf()];
  MOCK_NOW = null;
  return { posted: posted.slice(mark0), g, store };
}

// ---------- B. aged HT clock 62 recovers and posts ----------
console.log("== B. late recovery posts ==");
{
  const r = await scenario({ ageMin: 40, detNow: liveDet(62, 2, 1) });
  check("B1 aged HT (40m, clock 62) POSTS (baseline: stale_drop)", r.posted.length === 1, JSON.stringify(r.g.map((l) => l.what)));
  check("B2 ht_late_recovery guard with why+clock+fm", r.g.some((l) => l.what === "ht_late_recovery" && (l.issues || []).includes("clock<=75") && (l.issues || []).includes("clock=62") && (l.issues || []).includes("fm5989893")), JSON.stringify(r.g.filter((l) => l.what.startsWith("ht_"))));
  check("B3 caption has no false resume line", r.posted.length === 1 && !r.posted[0].includes(HT_RESUME_LINE), r.posted[0] || "");
  check("B4 no stale_drop for recovered HT", !r.g.some((l) => l.what === "stale_drop"));
}
// ---------- C. clock 80 drops with why ----------
console.log("== C. past window drops ==");
{
  const r = await scenario({ ageMin: 55, detNow: liveDet(80, 2, 1) });
  check("C1 aged HT clock 80 does NOT post", r.posted.length === 0);
  check("C2 ht_late_drop clock>75", r.g.some((l) => l.what === "ht_late_drop" && (l.issues || []).includes("clock>75")), JSON.stringify(r.g.map((l) => l.what + ":" + (l.issues || []).join(","))));
  check("C3 stale_drop carries ht:clock>75", r.g.some((l) => l.what === "stale_drop" && (l.issues || []).includes("ht:clock>75")));
}
// ---------- D. already-posted HT drops, no double ----------
console.log("== D. already posted ==");
{
  const r = await scenario({ ageMin: 40, detNow: liveDet(62, 2, 1), seed: async (env) => { await env.STATE.put("ev:ht:fm5989893", "1"); } });
  check("D1 no double HT post", r.posted.length === 0);
  check("D2 ht_late_drop ht-already-posted", r.g.some((l) => l.what === "ht_late_drop" && (l.issues || []).includes("ht-already-posted")));
}
// ---------- E. finished drops ----------
console.log("== E. finished ==");
{
  const r = await scenario({ ageMin: 40, detNow: liveDet(90, 2, 1, true) });
  check("E1 finished match HT does NOT post late", r.posted.length === 0);
  check("E2 ht_late_drop finished", r.g.some((l) => l.what === "ht_late_drop" && (l.issues || []).includes("finished")));
}
// ---------- F. aged goal unchanged (stale_drop) ----------
console.log("== F. non-HT unchanged ==");
{
  const r = await scenario({ ageMin: 40, detNow: liveDet(62, 2, 1), text: "GOAL! 40' — B. Player scores for CS Constantine. CR Belouizdad 1–1 CS Constantine. Ligue 1" });
  check("F1 aged goal still stale-dropped, not posted", r.posted.length === 0 && r.g.some((l) => l.what === "stale_drop"));
  check("F2 no ht_late lines for a goal", !r.g.some((l) => l.what.startsWith("ht_late")));
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
