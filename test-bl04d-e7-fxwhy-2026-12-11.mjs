// test-bl04d-e7-fxwhy-2026-12-11.mjs — BL-04D E7 PR-3: terminal seal + fxWhy.
// When the PR-2 HT recovery window expires, the loss is terminal and
// answerable: fxWhy per-fixture record (first-write-wins) + htseal: seal
// consulted by the recovery gate and by fresh HT items. ht-already-posted
// writes fxWhy but no seal; dry writes nothing; the >=90-min fresh-filter
// expiry seals too.
// Run: node test-bl04d-e7-fxwhy-2026-12-11.mjs
import * as W from "./worker.js";
import { run as runFeed, kcHandle, fxWhyKey, htSealKey, fxWhyRecord, koSharedKey, koFmKey } from "./worker.js";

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

// ---------- A. pure keys/record ----------
console.log("== A. fxWhy keys/record ==");
check("A1 fxWhy fm key", fxWhyKey(5989893, "A", "B", "20261211") === "fxwhy:ht:fm5989893");
check("A2 seal fm key", htSealKey(5989893) === "htseal:fm5989893");
check("A3 pair keys order-independent", fxWhyKey(null, "CR Belouizdad", "CS Constantine", "20261211") === fxWhyKey(null, "CS Constantine", "CR Belouizdad", "20261211"));
{
  const r = fxWhyRecord({ sc: { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1", hs: "1", as: "1" }, why: "clock>75", ageMin: 55.4, clock: 80, fmId: 5989893, actor: "algeria.goalbot.dev", day: "20261211", at: "2026-12-11T20:00:00.000Z" });
  check("A4 record fields", r.kind === "ht" && r.fmId === "5989893" && r.score === "1-1" && r.why === "clock>75" && r.ageMin === 55 && r.clock === 80 && r.day === "20261211", JSON.stringify(r));
}

// ---------- harness (PR-2 pattern) ----------
const det = (status, teams, events) => ({ header: { status, teams }, content: { matchFacts: { events: { events: events || [] } } } });
const goalEv = (time, player, isHome) => ({ type: "Goal", time, overloadTime: 0, isHome, player: { name: player } });
const liveDet = (clock, hs, as, finished = false) => det(
  { cancelled: false, started: true, finished, ongoing: !finished, liveTime: { short: finished ? "" : clock + "'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: hs }, { name: "CS Constantine", score: as }],
  [goalEv(20, "A. Player", true), goalEv(40, "B. Player", false), goalEv(55, "C. Player", true)]
);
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
let currentDet = liveDet(80, 2, 1);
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
const FK = fxWhyKey(5989893), SK = htSealKey(5989893);
async function scenario({ ageMin, detNow, seed = async () => {}, dry = false, store = new Map() }) {
  const doReal = makeDoReal();
  const env = { ...BASE_ENV, STATE: makeMapKV(store), QUOTA: doReal.QUOTA, _store: store };
  await env.STATE.put("last:" + ACTOR, isoAt(T0 - 180 * 60000));
  for (const d of ["20261211", "20261210"]) {
    await env.STATE.put(koSharedKey("CR Belouizdad", "CS Constantine", d), "1");
    await env.STATE.put(koFmKey(d, 5989893), "1");
  }
  await env.STATE.put(W.goalEvKey("5989893", "1-0"), "feed:20");
  await env.STATE.put(W.goalEvKey("5989893", "1-1"), "feed:40");
  await seed(env, store);
  feedPosts = [{ uri: "x" + ageMin + "-" + Math.random(), at: isoAt(T0 - ageMin * 60000), text: HT11 }];
  currentDet = detNow;
  MOCK_NOW = T0;
  W.resetGuardBuf();
  const mark0 = posted.length;
  await runFeed(env, dry);
  const g = [...W.getGuardBuf()];
  MOCK_NOW = null;
  return { posted: posted.slice(mark0), g, store };
}

// ---------- B. window expiry seals + fxWhy ----------
console.log("== B. expiry seals ==");
const storeB = new Map();
{
  const r = await scenario({ ageMin: 55, detNow: liveDet(80, 2, 1), store: storeB });
  check("B1 no post past window", r.posted.length === 0);
  check("B2 seal written", typeof storeB.get(SK) === "string" && storeB.get(SK).startsWith("clock>75@"), storeB.get(SK));
  const rec = JSON.parse(storeB.get(FK) || "null");
  check("B3 fxWhy record why/clock/age/score", rec && rec.why === "clock>75" && rec.clock === 80 && rec.ageMin === 55 && rec.score === "1-1" && rec.fmId === "5989893", JSON.stringify(rec));
  check("B4 fx_why guard sealed+written", r.g.some((l) => l.what === "fx_why" && (l.issues || []).includes("sealed") && (l.issues || []).includes("fxwhy-written")), JSON.stringify(r.g.map((l) => l.what)));
}
// ---------- C. fresh HT cannot resurrect sealed fixture; fxWhy first wins ----------
console.log("== C. sealed fresh item ==");
{
  const before = storeB.get(FK);
  const r = await scenario({ ageMin: 5, detNow: liveDet(80, 2, 1), store: storeB });
  check("C1 fresh HT on sealed fixture does NOT post", r.posted.length === 0, JSON.stringify(r.g.map((l) => l.what)));
  check("C2 ht_sealed_drop guard", r.g.some((l) => l.what === "ht_sealed_drop"));
  check("C3 fxWhy first record kept", storeB.get(FK) === before);
}
// ---------- D. already-posted: fxWhy, no seal ----------
console.log("== D. already posted ==");
{
  const r = await scenario({ ageMin: 40, detNow: liveDet(62, 2, 1), seed: async (env) => { await env.STATE.put("ev:ht:fm5989893", "1"); } });
  const rec = JSON.parse(r.store.get(FK) || "null");
  check("D1 fxWhy ht-already-posted", rec && rec.why === "ht-already-posted", JSON.stringify(rec));
  check("D2 NO seal when HT posted", !r.store.has(SK));
  check("D3 fx_why no-seal-ht-posted", r.g.some((l) => l.what === "fx_why" && (l.issues || []).includes("no-seal-ht-posted")));
}
// ---------- E. dry writes nothing ----------
console.log("== E. dry ==");
{
  const r = await scenario({ ageMin: 55, detNow: liveDet(80, 2, 1), dry: true });
  check("E1 dry: no seal, no fxWhy", !r.store.has(SK) && !r.store.has(FK));
}
// ---------- F. fresh-filter ageout (>=90) seals ----------
console.log("== F. fresh-filter ageout ==");
{
  const r = await scenario({ ageMin: 95, detNow: liveDet(90, 2, 1, true) });
  const rec = JSON.parse(r.store.get(FK) || "null");
  check("F1 no post", r.posted.length === 0);
  check("F2 fxWhy fresh-filter-ageout + seal", rec && rec.why === "fresh-filter-ageout" && r.store.has(SK), JSON.stringify(rec));
}
// ---------- G. recovery still works unsealed (PR-2 intact) ----------
console.log("== G. recovery intact ==");
{
  const r = await scenario({ ageMin: 40, detNow: liveDet(62, 2, 1) });
  check("G1 aged HT clock 62 still recovers+posts, no seal/fxWhy", r.posted.length === 1 && !r.store.has(SK) && !r.store.has(FK), JSON.stringify(r.g.map((l) => l.what)));
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
