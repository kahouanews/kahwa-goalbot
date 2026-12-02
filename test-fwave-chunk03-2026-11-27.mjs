// test-fwave-chunk03-2026-11-27.mjs — F-WAVE chunk 03 (Opus chunk-3 findings) regression tests.
// Covers the 16 in-scope findings; each check states whether it FAILS on the
// unpatched baseline (discriminating) or passes on both (pin / control).
//
//   P0-1 evKey day-scoped -> event day (A: pure evKey; B: midnight re-fire e2e)
//   P0-3 NaN indexedAt -> stale_drop U7 log + guard (C: run-level, observable part)
//   P0-4 zernioPost lookup when the POST got a response (F)
//   P0-5 goal evKey embeds the scoreline (A)
//   P1-7 hold clock resets on store failure (D: run-level, origin + deadline)
//   P1-8 HT truth gate fabricates 0-0 (E: control only — see note below)
//   P1-11 flushBatched drops at tick end with no record (G, with P2-16)
//   P1-12 idxAppend treats DO rejection as DO-down (H)
//   P1-13 woopPost stale-why (I: pin only — see note below)
//   P2-16 putBatched memo phantom seal (G, with P1-11)
//   P2-18 daily counters read-modify-write -> kc_incr (J)
//   P2-19 CLAIM_CRIT dead flag deleted (K)
//   P2-20 t2lock/cxlock in NO_FALLBACK (L)
//   P2-21 kc_claims coerces falsy values to "1" (M)
//   P1-10 ALREADY FIXED (kvFlush merges counters back, Luna N-P2-7) — no test.
//   P1-14 VOID (truthOutage text-only forcing exists at the card step) — no test.
//   P0-6 pre-skipped (already fixed) — no test.
//
// Notes on what is NOT directly testable (documented, not faked):
// - P0-3's NaN guard + the else{hold} conversions are defense-in-depth: the
//   fresh filter drops NaN items before the hooks, so no run__0 input reaches
//   them. C tests the observable part (the stale_drop U7 line the filter now
//   emits); the guard itself is pinned by code inspection.
// - P1-8's 0-0 fabrication is unreachable via the feed path: CARD is only ever
//   assigned with hs/as from the same parseScore the branch runs (worker :3874),
//   so a non-null card always carries scores. The fix is defense-in-depth; E
//   is a control that HT posting still works with the gated fallback.
// - P1-13's stale-why path is unreachable in woopPost today: `why` is "" at
//   every throw point (the FAILED/timeout/assumed assignments have no await
//   after them). I is a pin that a subrequest throw on the POST still returns
//   "budget"; the fix guards any future await added after a why assignment.
// - P2-18's race itself (two isolates) cannot be reproduced in one process;
//   J1 proves the atomic op exists and counts 1,2,3; J2/J3 prove the callers
//   use it (op spy), with sequential behaviour pinned.
//
// Format: column-0 `PASS — name` / `FAIL — name` (run_suite.sh counts `^PASS `).
// Run: node test-fwave-chunk03-2026-11-27.mjs
import * as W from "./worker.js";
import { run as runFeed, evKey, wrapState, kcHandle, guardFlush, zernioPost, woopPost, bumpOkDay, kvbReset, koSharedKey, koFmKey } from "./worker.js";

// 2026-11-29 (Auxerre KO-order fix): seed the KO directly in raw KV — the
// production precondition (the detector posted the KO at kickoff). Written
// DIRECTLY to env.STATE (not via claimOnce): with D1 off, claimOnce writes
// the mock DO while claimHeld (the gate's probe) reads ONLY raw KV — a
// claimOnce seed is invisible to the gate in this harness.
const seedKo = async (env, home, away, fmId, days) => {
  for (const d of days) {
    await env.STATE.put(koSharedKey(home, away, d), "1", { expirationTtl: 6 * 3600 });
    if (fmId) await env.STATE.put(koFmKey(d, fmId), "1", { expirationTtl: 6 * 3600 });
  }
};

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name, extra); } };

// ---------- Clock mock: Date.now AND new Date() both follow MOCK_NOW ----------
// Needed for the midnight tests: evKey's default day comes from `new Date()`,
// which a Date.now-only mock does not move.
const RealDate = globalThis.Date;
let MOCK_NOW = null;
class MockDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [MOCK_NOW ?? RealDate.now()])); }
  static now() { return MOCK_NOW ?? RealDate.now(); }
}
globalThis.Date = MockDate;
const T0 = Date.parse("2026-11-27T23:55:00Z"); // 23:55 UTC, day D
const isoAt = (ms) => new Date(ms).toISOString();

// ---------- Canned FotMob matchDetails (copied from test-p0-345-...) ----------
const det = (status, teams, events, lineup) => ({
  header: { status, teams },
  content: { matchFacts: { events: { events: events || [] } }, ...(lineup ? { lineup } : {}) },
});
const goalEv = (time, player, isHome, extra = {}) => ({ type: "Goal", time, overloadTime: 0, isHome, homeScore: 0, awayScore: 0, player: { name: player }, ...extra });
const HT00_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "HT", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], []
); // scoreless first half at HT, FotMob blind (no events)
const FT11_DET = det(
  { cancelled: false, started: true, finished: true },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  [goalEv(20, "A. Player", true), goalEv(40, "B. Player", false)]
); // finished 1-1; first-half goals 20' + 40' -> HT score was 1-1
const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: true, finished: false } },
  { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
] }] };

// ---------- Env / DO / KV harness ----------
function makeMapKV(store, opts = {}) {
  const puts = [];
  const kv = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, o) => { if (opts.failPut) throw new Error("kv down"); store.set(k, String(v)); puts.push(k); },
    delete: async (k) => { store.delete(k); },
  };
  kv.raw = kv; kv._puts = puts;
  return kv;
}
function makeEnv(vars = {}, store = new Map(), quota = null) {
  const STATE = makeMapKV(store);
  return { ...vars, STATE, _store: store, _puts: STATE._puts, ...(quota ? { QUOTA: quota } : {}) };
}
function mkSt() {
  const m = new Map();
  return { _m: m,
    get: async (k) => { if (Array.isArray(k)) { const out = new Map(); for (const x of k) if (m.has(x)) out.set(x, m.get(x)); return out; } return m.has(k) ? m.get(k) : undefined; },
    put: async (k, v) => { m.set(k, v); },
    delete: async (k) => { m.delete(k); },
    list: async ({ prefix = "kc:", limit = 500 } = {}) => { const out = []; for (const [k, v] of m) { if (k.startsWith(prefix)) out.push([k, v]); if (out.length >= limit) break; } return out; } };
}
// Mock DO backed by the REAL kcHandle (most faithful mock possible).
function makeDoReal(opts = {}) {
  const st = mkSt(); const ops = [];
  const handle = async (b) => { ops.push(b.op); if (opts.failAll) throw new Error("do down"); if (opts.rejectIdx && b.op === "kc_idxappend") return { ok: false }; if (opts.throwIdx && b.op === "kc_idxappend") throw new Error("do down"); return kcHandle(st, b); };
  const stub = { fetch: async (_url, o) => ({ json: async () => handle(JSON.parse(o.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _st: st, _ops: ops };
}
const makeDoDown = () => ({ QUOTA: { idFromName: () => "page", get: () => ({ fetch: async () => { throw new Error("do down"); } }) } });
const readGuardLog = async () => {
  const store = new Map();
  const STATE = makeMapKV(store);
  const w = wrapState({ STATE, QUOTA: makeDoReal().QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };

// ---------- Bluesky / Buffer / FotMob fetch router ----------
let FM_MODE = "ok"; // "ok" | "outage" (FotMob day bundles fail to load)
let currentDet = HT00_DET;
let feedPosts = [];
const posted = [];
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
const bskyRouter = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) { if (FM_MODE === "outage") throw new Error("fotmob down"); return { ok: true, json: async () => currentDet }; }
  if (u.includes("matches?date=")) { if (FM_MODE === "outage") return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" }; return { ok: true, json: async () => ALG_BUNDLE }; }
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
globalThis.fetch = bskyRouter;
const realFetch = globalThis.fetch;

const GOAL44 = "GOAL! 44' — A. Player scores for CR Belouizdad. CR Belouizdad 1–0 CS Constantine. Ligue 1";
const GOAL44_MAHIOUS = "GOAL! 44' — Mahious scores for CR Belouizdad. CR Belouizdad 1–0 CS Constantine. Ligue 1";
const GOAL44_MAHIOUS_11 = "GOAL! 44' — Mahious scores for CR Belouizdad. CR Belouizdad 1–1 CS Constantine. Ligue 1"; // corrected re-post of the same goal (Ferguson shape)
const HT11 = "⏸️ HALFTIME — CR Belouizdad 1–1 CS Constantine. Ligue 1";
const ACTOR = "algeria.goalbot.dev";

// ---------- A. P0-5: goal evKey must not embed the scoreline ----------
console.log("== A. P0-5 evKey goal score-strip ==");
{
  // Single-line inline-score captions (the <2 🔸-line fallback path).
  const en11 = "⚽ 85' Mahious. JSK 1-1 MCA";
  const en12 = "⚽ 85' Mahious. JSK 1-2 MCA";
  check("A1 EN inline-score goal 1-1 vs 1-2 -> SAME key (patched; baseline: differ)", evKey("goal", en11) === evKey("goal", en12), evKey("goal", en11) + " vs " + evKey("goal", en12));
  const ar11 = "⚽ 85' محيوص. شبيبة القبائل 1-1 مولودية الجزائر";
  const ar12 = "⚽ 85' محيوص. شبيبة القبائل 1-2 مولودية الجزائر";
  check("A2 AR inline-score goal 1-1 vs 1-2 -> SAME key (patched; baseline: differ)", evKey("goal", ar11) === evKey("goal", ar12));
  const arMinD = "⚽ في الدقيقة 85 — محيوص. شبيبة القبائل 1-1 مولودية الجزائر";
  const arMinD2 = "⚽ في الدقيقة 85 — محيوص. شبيبة القبائل 1-2 مولودية الجزائر";
  check("A2b AR 'في الدقيقة 85' form 1-1 vs 1-2 -> SAME key", evKey("goal", arMinD) === evKey("goal", arMinD2));
  check("A3 different minute 85' vs 86' -> DIFFERENT key (no over-collapse)", evKey("goal", en11) !== evKey("goal", "⚽ 86' Mahious. JSK 1-1 MCA"));
  check("A4 different scorer -> DIFFERENT key", evKey("goal", en11) !== evKey("goal", "⚽ 85' Boulbina. JSK 1-1 MCA"));
  check("A5 stoppage 90+4' vs 90' -> DIFFERENT key (minute kept)", evKey("goal", "⚽ 90+4' Mahious. JSK 1-1 MCA") !== evKey("goal", "⚽ 90' Mahious. JSK 1-1 MCA"));
  // Two 🔸 score-lines (the Ferguson branch): already score-independent.
  const two11 = "⚽ هدف!\n🔸 شباب بلوزداد: 1\n🔸 شباب قسنطينة: 1";
  const two12 = "⚽ هدف!\n🔸 شباب بلوزداد: 1\n🔸 شباب قسنطينة: 2";
  check("A6 two-score-line branch 1-1 vs 1-2 -> SAME key (Ferguson pin, both)", evKey("goal", two11) === evKey("goal", two12));
  // Non-goal kinds KEEP the score in the key (scope: goals only).
  check("A7 ft kind keeps score sensitivity (both)", evKey("ft", en11) !== evKey("ft", en12));
  // Explicit day param is honoured (the P0-1 threading surface). Days are
  // ISO-with-dashes, evKey's native format — NOT ymd (a ymd day would have
  // changed the key format, not just its day source).
  check("A8 evKey honours an explicit day param", evKey("goal", en11, "2026-11-27") !== evKey("goal", en11, "2026-11-28") && evKey("goal", en11, "2026-11-27") === evKey("goal", en11, "2026-11-27"));
  const todayDash = new Date().toISOString().slice(0, 10);
  check("A9 explicit dashes day == default when it is the same date (format pin)", evKey("goal", en11, todayDash) === evKey("goal", en11));
}

// ---------- B. P0-1: midnight re-fire of an outage goal (run-level) ----------
console.log("== B. P0-1 midnight re-fire (outage goal, text key) ==");
{
  // Total FotMob outage: both day bundles fail -> fixtureTruth unknown+outage,
  // fmId null -> the goal posts on the TEXT ev: key (no canonical goalEvKey).
  FM_MODE = "outage";
  const store = new Map(); const doReal = makeDoReal();
  const env1 = makeEnv(BASE_ENV, store, doReal.QUOTA);
  const seededLast = isoAt(T0 - 10 * 60000);
  await env1.STATE.put("last:" + ACTOR, seededLast);
  // Auxerre KO-order fix: seed the CRB–CSC KO (fm 5989893, event day 2026-11-27
  // + day before) — env2 shares this store, so the 00:05 re-fire sees it too.
  await seedKo(env1, "CR Belouizdad", "CS Constantine", 5989893, ["20261127", "20261126"]);
  feedPosts = [{ uri: "b1", at: isoAt(T0 - 5 * 60000), text: GOAL44_MAHIOUS }];
  MOCK_NOW = T0; // 23:55 UTC 27 Nov
  const mark0 = posted.length;
  await runFeed(env1, false);
  check("B1 outage goal posts at 23:55 (control, both)", posted.length === mark0 + 1, "posted=" + (posted.length - mark0));
  // The same goal re-reported after midnight with a CORRECTED scoreline (the
  // Ferguson shape). An exact-text re-fire would NOT discriminate: the publish
  // chain's identical-text claim (dup_publish, 1h TTL) blocks it on baseline
  // too. The corrected text defeats dup_publish, so only the ev: claim (event
  // day on patched, wall-clock day on baseline) decides.
  const env2 = makeEnv(BASE_ENV, store, doReal.QUOTA);
  await env2.STATE.put("last:" + ACTOR, seededLast);
  feedPosts = [{ uri: "b2", at: isoAt(T0 - 5 * 60000), text: GOAL44_MAHIOUS_11 }];
  MOCK_NOW = T0 + 10 * 60000; // 00:05 UTC 28 Nov
  await runFeed(env2, false);
  check("B2 corrected re-post at 00:05 -> NOT posted again (patched; baseline: dup)", posted.length === mark0 + 1, "posted=" + (posted.length - mark0));
  const g = await readGuardLog();
  check("B3 re-fire is logged dup_event (patched; baseline: no such line)", g.some((l) => l.what === "dup_event"), JSON.stringify(g.map((l) => l.what)));
  MOCK_NOW = null; FM_MODE = "ok";
}

// ---------- C. P0-3: unparseable indexedAt -> stale_drop U7 line, no post ----------
console.log("== C. P0-3 NaN indexedAt ==");
{
  const store = new Map(); const doReal = makeDoReal();
  const env = makeEnv(BASE_ENV, store, doReal.QUOTA);
  const seededLast = isoAt(T0 - 10 * 60000);
  await env.STATE.put("last:" + ACTOR, seededLast);
  feedPosts = [{ uri: "c1", at: "not-a-date", text: GOAL44 }];
  currentDet = HT00_DET;
  MOCK_NOW = T0;
  const mark0 = posted.length;
  await runFeed(env, false);
  check("C1 NaN-indexedAt item is NOT posted (both — filter is fail-closed)", posted.length === mark0, "posted=" + (posted.length - mark0));
  const g = await readGuardLog();
  check("C2 stale_drop U7-no-indexedAt line present (patched; baseline: none)", g.some((l) => l.what === "stale_drop" && (l.issues || []).includes("U7-no-indexedAt")), JSON.stringify(g.map((l) => l.what + ":" + (l.issues || []).join(","))));
  MOCK_NOW = null;
}

// ---------- D. P1-7: hold clock origin + 25-min deadline (run-level) ----------
console.log("== D. P1-7 hold clock ==");
{
  const store = new Map(); const doReal = makeDoReal();
  const env1 = makeEnv(BASE_ENV, store, doReal.QUOTA);
  const seededLast = isoAt(T0 - 10 * 60000);
  await env1.STATE.put("last:" + ACTOR, seededLast);
  feedPosts = [{ uri: "d1", at: isoAt(T0 - 5 * 60000), text: GOAL44 }];
  currentDet = HT00_DET; // blind clock -> U2-clock-unknown -> hold branch
  MOCK_NOW = T0; // tick 1: goal is 5 min old
  const mark0 = posted.length;
  await runFeed(env1, false);
  check("D1 blind-clock goal HOLDS at tick 1 (both)", posted.length === mark0, "posted=" + (posted.length - mark0));
  const holdKeys = [...store.keys()].filter((k) => k.startsWith("hold:" + ACTOR + ":"));
  check("D2 hold key written at tick 1 (both)", holdKeys.length === 1, JSON.stringify(holdKeys));
  const holdVal = holdKeys.length ? store.get(holdKeys[0]) : null;
  check("D3 hold origin is the item indexedAt, not now (patched; baseline: tick-1 now)", holdVal === String(T0 - 5 * 60000), "holdVal=" + holdVal + " want=" + (T0 - 5 * 60000));
  // Tick 2, 21 min later: goal is 26 min old. Patched: heldMin = 26 >= 25 ->
  // explicit drop. Baseline: firstSeen was tick-1 now -> heldMin = 21 -> holds.
  const env2 = makeEnv(BASE_ENV, store, doReal.QUOTA);
  await env2.STATE.put("last:" + ACTOR, seededLast);
  MOCK_NOW = T0 + 21 * 60000;
  await runFeed(env2, false);
  check("D4 goal still NOT posted at tick 2 (both)", posted.length === mark0, "posted=" + (posted.length - mark0));
  const g = await readGuardLog();
  check("D5 verify_drop_unconfirmed at tick 2 (patched; baseline: holds again)", g.some((l) => l.what === "verify_drop_unconfirmed"), JSON.stringify(g.map((l) => l.what)));
  MOCK_NOW = null;
}

// ---------- E. P1-8: HT with card scores still verifies (control) ----------
// The fabrication path (card without hs/as) is unreachable via the feed path:
// CARD is only assigned with hs/as from the same parseScore the branch runs,
// so the gated fallback is defense-in-depth. This control proves the gate
// did not break the working path: a 1-1 HT with a parseable score line and a
// card carrying the same score still verifies (events prove 1-1 at HT) and posts.
console.log("== E. P1-8 HT control ==");
{
  const store = new Map(); const doReal = makeDoReal();
  const env = makeEnv(BASE_ENV, store, doReal.QUOTA);
  const seededLast = isoAt(T0 - 10 * 60000);
  await env.STATE.put("last:" + ACTOR, seededLast);
  feedPosts = [{ uri: "e1", at: isoAt(T0 - 5 * 60000), text: HT11 }];
  currentDet = FT11_DET;
  MOCK_NOW = T0;
  // Production state at HT (2026-11-29 audit Pass A, E2/E6): the two
  // first-half goals already posted — their score keys are held, so the HT
  // gate releases (without them the HT would hold up to 8 min).
  await env.STATE.put(W.goalEvKey("5989893", "1-0"), "feed:20");
  await env.STATE.put(W.goalEvKey("5989893", "1-1"), "feed:40");
  // Auxerre KO-order fix: seed the CRB–CSC KO (fm 5989893, event day 2026-11-27
  // + day before) — the HT control models the production precondition.
  await seedKo(env, "CR Belouizdad", "CS Constantine", 5989893, ["20261127", "20261126"]);
  const mark0 = posted.length;
  await runFeed(env, false);
  check("E1 HT 1-1 (events prove it) still posts (both — control)", posted.length === mark0 + 1, "posted=" + (posted.length - mark0));
  MOCK_NOW = null;
}

// ---------- F. P0-4: zernioPost lookup when the POST got a response ----------
// The one post-zResp throw that reaches the outer catch is the 409 branch's
// confirm GET (the poll loop swallows its errors, the DELETE swallows its).
console.log("== F. P0-4 zernioPost recovery lookup ==");
{
  const ZTEXT = "test zernio recovery post";
  const zernioStub = async (url, opts) => {
    const u = String(url);
    if (u === "https://zernio.com/api/v1/posts" && opts?.method === "POST") {
      // 409 duplicate: the post exists at Zernio; the confirm GET then throws.
      return { ok: false, status: 409, headers: { get: () => null }, json: async () => ({ details: { existingPostId: "zp1" } }) };
    }
    if (u === "https://zernio.com/api/v1/posts/zp1") throw new Error("Too many subrequests"); // 409 confirm GET throws
    if (u === "https://zernio.com/api/v1/posts?limit=10") {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ posts: [{ content: ZTEXT, createdAt: new Date().toISOString(), platforms: [{ platform: "facebook", status: "published", postId: "fb1" }] }] }) };
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
  const zEnv = () => ({ STATE: makeMapKV(new Map()), QUOTA: makeDoReal().QUOTA, ZERNIO_ON: "true", ZERNIO_KEY: "test", ZERNIO_DAILY: "95" });
  globalThis.fetch = zernioStub;
  try {
    const r1 = await zernioPost(zEnv(), ZTEXT);
    check("F1 POST 409 + confirm GET throws -> lookup finds it, ok=true (patched; baseline: false)", r1 === true, "r1=" + JSON.stringify(r1));
  } finally { globalThis.fetch = bskyRouter; }
  // F2 control: a pre-send error on the CREATE itself -> budget, no lookup.
  const zernioStub2 = async (url, opts) => {
    if (String(url) === "https://zernio.com/api/v1/posts" && opts?.method === "POST") throw new Error("Too many subrequests");
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
  globalThis.fetch = zernioStub2;
  try {
    const r2 = await zernioPost(zEnv(), ZTEXT);
    check("F2 pre-send error on CREATE -> 'budget' (both — pin)", r2 === "budget", "r2=" + JSON.stringify(r2));
  } finally { globalThis.fetch = bskyRouter; }
}

// ---------- G. P1-11 + P2-16: flushBatched drop -> batch_lost + memo delete ----------
console.log("== G. P1-11/P2-16 flushBatched drop ==");
{
  const store = new Map();
  const kvOpts = { failPut: true }; // raw KV down too
  const STATE = makeMapKV(store, kvOpts);
  const doOpts = { failAll: true }; // DO down for both flushes
  const doReal = makeDoReal(doOpts);
  const w = wrapState({ STATE, QUOTA: doReal.QUOTA, KV_BUDGET: "false" });
  await w.STATE.putBatched("ko:test", "1");
  await w.STATE.flushBatched(); // flush 1: DO fails -> re-queued (rq=true)
  await w.STATE.flushBatched(); // flush 2: DO fails again -> dropped
  // Re-enable the stores, then flush the guard log out.
  doOpts.failAll = false; kvOpts.failPut = false;
  await guardFlush(w);
  const g = JSON.parse((await w.STATE.get("guard:log")) || "[]");
  check("G1 batch_lost guard line for the dropped key (patched; baseline: none)", g.some((l) => l.what === "batch_lost" && String(l.text || "").includes("ko:test")), JSON.stringify(g.map((l) => l.what + ":" + l.text)));
  const v = await w.STATE.get("ko:test");
  check("G2 dropped key reads null afterwards — no phantom seal (patched; baseline: '1')", v === null, "v=" + JSON.stringify(v));
}

// ---------- H. P1-12: idxAppend validation + {ok:false} vs throw ----------
console.log("== H. P1-12 idxAppend ==");
{
  // H1: worker-side validation rejects a non-string field before any DO call.
  {
    const store = new Map(); const doReal = makeDoReal();
    const w = wrapState({ STATE: makeMapKV(store), QUOTA: doReal.QUOTA, KV_BUDGET: "false" });
    const opsBefore = doReal._ops.length;
    const r = await w.STATE.idxAppend("idx:test", { m: "10", t: 5, p: "" }, 86400);
    check("H1 non-string t -> false, DO never called (patched; baseline: true)", r === false && doReal._ops.length === opsBefore, "r=" + r + " ops=" + (doReal._ops.length - opsBefore));
  }
  // H2: DO {ok:false} is a rejection, not an outage -> false, no KV fallback.
  {
    const store = new Map(); const doReal = makeDoReal({ rejectIdx: true });
    const kv = makeMapKV(store);
    const w = wrapState({ STATE: kv, QUOTA: doReal.QUOTA, KV_BUDGET: "false" });
    const r = await w.STATE.idxAppend("idx:test", { m: "10", t: "crb", p: "a-player" }, 86400);
    check("H2 DO {ok:false} -> false, no raw-KV write (patched; baseline: true)", r === false && !kv._puts.includes("idx:test"), "r=" + r + " puts=" + JSON.stringify(kv._puts));
  }
  // H3: DO throw is still an outage -> raw-KV fallback works (both).
  {
    const store = new Map(); const doReal = makeDoReal({ throwIdx: true });
    const kv = makeMapKV(store);
    const w = wrapState({ STATE: kv, QUOTA: doReal.QUOTA, KV_BUDGET: "false" });
    const r = await w.STATE.idxAppend("idx:test", { m: "10", t: "crb", p: "a-player" }, 86400);
    check("H3 DO throw -> fallback writes, true (both — pin)", r === true && kv._puts.includes("idx:test"), "r=" + r + " puts=" + JSON.stringify(kv._puts));
  }
}

// ---------- I. P1-13: woopPost subrequest throw -> "budget" (pin) ----------
console.log("== I. P1-13 woopPost ==");
{
  const woopStub = async (url, opts) => { throw new Error("Too many subrequests"); };
  globalThis.fetch = woopStub;
  try {
    const wenv = { STATE: makeMapKV(new Map()), WOOP_ON: "true", WOOP_KEY: "test" };
    const r = await woopPost(wenv, "test woop post");
    check("I1 POST throws subrequests -> 'budget' (both — pin; stale-why path unreachable today)", r === "budget", "r=" + JSON.stringify(r));
  } finally { globalThis.fetch = bskyRouter; }
}

// ---------- J. P2-18: atomic daily counters via kc_incr ----------
console.log("== J. P2-18 kc_incr ==");
{
  // J1: the op itself, against the REAL kcHandle.
  const st = mkSt();
  const r1 = await kcHandle(st, { op: "kc_incr", k: "cnt", ttl: 86400 });
  const r2 = await kcHandle(st, { op: "kc_incr", k: "cnt", ttl: 86400 });
  check("J1 kc_incr counts 1 then 2 (patched; baseline: undefined)", r1 && r1.ok === true && r1.v === 1 && r2 && r2.v === 2, JSON.stringify([r1, r2]));
  const r3 = await kcHandle(st, { op: "kc_incr", k: "cnt", by: 5 });
  check("J1b kc_incr by:5 -> 7 (patched)", r3 && r3.v === 7, JSON.stringify(r3));
  // J2: bumpOkDay uses the op (op spy discriminates; the value is 2 on both).
  {
    const doReal = makeDoReal();
    const w = wrapState({ STATE: makeMapKV(new Map()), QUOTA: doReal.QUOTA, KV_BUDGET: "false" });
    await bumpOkDay(w, "zokday:");
    await bumpOkDay(w, "zokday:");
    check("J2 bumpOkDay calls kc_incr on the DO (patched; baseline: never)", doReal._ops.includes("kc_incr"), "ops=" + JSON.stringify(doReal._ops));
    const today = new Date().toISOString().slice(0, 10);
    const ent = doReal._st._m.get("kc:zokday:" + today);
    check("J2b bumpOkDay counter is 2 in the DO (both — pin; the value lands either way, the op differs)", ent && ent.v === "2", JSON.stringify(ent));
  }
  // J3: zernioPost's daily-attempt counter goes through kc_incr (fast success:
  // POST 200 published -> no poll sleeps).
  {
    const store = new Map(); const doReal = makeDoReal();
    const zEnv = { STATE: makeMapKV(store), QUOTA: doReal.QUOTA, ZERNIO_ON: "true", ZERNIO_KEY: "test", ZERNIO_DAILY: "95" };
    globalThis.fetch = async (url, opts) => {
      if (String(url) === "https://zernio.com/api/v1/posts" && opts?.method === "POST") {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "zp9", platforms: [{ platform: "facebook", status: "published", postId: "fb9" }] } }) };
      }
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    };
    try {
      const r = await zernioPost(zEnv, "test zernio ok post");
      const today = new Date().toISOString().slice(0, 10);
      const ent = doReal._st._m.get("kc:zday:" + today);
      check("J3 zernioPost success -> ok=true and zday in the DO via kc_incr (patched; baseline: zday in raw KV)", r === true && ent && ent.v === "1", "r=" + JSON.stringify(r) + " ent=" + JSON.stringify(ent) + " storeHas=" + store.has("zday:" + today));
    } finally { globalThis.fetch = bskyRouter; }
  }
}

// ---------- K. P2-19: CLAIM_CRIT deleted ----------
console.log("== K. P2-19 CLAIM_CRIT gone ==");
{
  check("K1 setClaimCrit is no longer exported (patched; baseline: function)", !("setClaimCrit" in W), "setClaimCrit" in W ? "still exported" : "");
}

// ---------- L. P2-20: locks fall back to KV, caches do not ----------
console.log("== L. P2-20 NO_FALLBACK split ==");
{
  kvbReset(); // clear DMEM + the kvb slice so the put test reserves cleanly
  // L1: lock read with the DO down -> KV value (patched) / null (baseline).
  {
    const store = new Map([["t2lock", "1"]]);
    const w = wrapState({ STATE: makeMapKV(store), QUOTA: makeDoDown().QUOTA }); // KV_BUDGET unset -> kvb=true
    const v = await w.STATE.get("t2lock");
    check("L1 t2lock read with DO down -> KV value '1' (patched; baseline: null)", v === "1", "v=" + JSON.stringify(v));
  }
  // L2: lock write with the DO down -> reaches raw KV (patched) / memory-only (baseline).
  {
    kvbReset();
    const store = new Map();
    const kv = makeMapKV(store);
    const w = wrapState({ STATE: kv, QUOTA: makeDoDown().QUOTA }); // kvb=true
    await w.STATE.put("cxlock", "1");
    check("L2 cxlock write with DO down -> raw KV written (patched; baseline: not)", kv._puts.includes("cxlock"), "puts=" + JSON.stringify(kv._puts));
  }
  // L3: a pure cache stays non-fallback on both (pin).
  {
    const store = new Map([["sb:x", "v"]]);
    const w = wrapState({ STATE: makeMapKV(store), QUOTA: makeDoDown().QUOTA });
    const v = await w.STATE.get("sb:x");
    check("L3 cache sb:x with DO down -> null (both — pin)", v === null, "v=" + JSON.stringify(v));
  }
}

// ---------- M. P2-21: kc_claims / kc_claim keep falsy values ----------
console.log("== M. P2-21 falsy claim values ==");
{
  const st = mkSt();
  const r = await kcHandle(st, { op: "kc_claims", items: [{ k: "a", v: 0 }, { k: "b", v: "" }, { k: "c", v: false }, { k: "d" }] });
  const got = (k) => { const e = st._m.get("kc:" + k); return e ? e.v : undefined; };
  check("M1 kc_claims stores 0/''/false faithfully, undefined->'1' (patched; baseline: all '1')", got("a") === "0" && got("b") === "" && got("c") === "false" && got("d") === "1", JSON.stringify({ a: got("a"), b: got("b"), c: got("c"), d: got("d"), r }));
  const st2 = mkSt();
  await kcHandle(st2, { op: "kc_claim", k: "z", v: 0 });
  const z = st2._m.get("kc:z");
  check("M2 kc_claim v:0 stores '0' (patched; baseline: '1')", z && z.v === "0", JSON.stringify(z));
}

globalThis.fetch = realFetch;
globalThis.Date = RealDate;
console.log(`\nfwave-chunk03: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
