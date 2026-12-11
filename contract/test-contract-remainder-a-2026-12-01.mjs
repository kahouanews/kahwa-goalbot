// test-contract-remainder-a-2026-12-01.mjs — CONTRACT §14 remainder, behavioural half A.
// Covers: C-KEY-05, C-KEY-06, C-KEY-07, C-KEY-08, C-KEY-09 (behavioural),
// C-EVK-01 (behavioural), C-EVK-02, C-EVK-03, C-EVK-05, C-EVK-06,
// C-TTL-02, C-TTL-03, C-MIN-01, C-MIN-03, C-MIN-04, C-KO-02, C-KO-03, C-KO-06,
// C-INV-01, C-INV-02, C-INV-03, C-INV-05 (behavioural).
// Half B (test-contract-remainder-b-2026-12-01.mjs) covers the PUB/DO/GATE-10/CARD
// clauses. Static halves live in test-contract-remainder-static-2026-12-01.mjs.
// Run: node contract/test-contract-remainder-a-2026-12-01.mjs (repo root).
// Pinned to live main 4f43b165af4711e4fbc54d6e7b2b692365cae42d (1 Dec 2026); suite verified green against 5fbbb475, 8ed7148a, 363f5614 and 4f43b165 (identical results). Line numbers cited in comments are as of 8ed7148a; the assertions themselves are fragment-based, not line-based..
//
// Feed-goal text format (proven by the existing tests): "GOAL! 37' — <player>
// scores for <team>. <Home> <hs>–<as> <Away>. <League>" (en-dash in the score).
import GOALBOT, { run as runFeed, mcPublish, mcGoalKey, goalEvKey, evKey, sha16,
  claimOnce, unclaim, claimHeld, setDoQPct, getDoQPct, toArabic, manualFtTick,
  mustCoverTick, tickOutage, subReset, guardFlush, wrapState, koDropKey,
  koSharedKey, teamKey } from "../worker.js";
import { readFileSync } from "node:fs";

const _rst = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => _rst(fn, (ms ?? 0) >= 45000 ? 0 : ms, ...a);
const realNow = Date.now;
const realFetch = globalThis.fetch;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };

// ---------- shared harness (ko-status-gate / ht-ft-dedupe patterns) ----------
function makeEnv(vars = {}) {
  const store = new Map(); const putCalls = []; const opCalls = [];
  const STATE = {
    get: async (k, _t) => { opCalls.push("get:" + k); const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { opCalls.push("put:" + k); store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { opCalls.push("delete:" + k); store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls, _ops: opCalls };
}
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
    if (b.op === "kc_renew") { const e = st.get(K(b.k)); if (!e || e.tomb || (e.e && e.e <= now()) || String(e.v) !== String(b.v)) return { ok: false }; st.set(K(b.k), { v: String(e.v), e: now() + (b.ttl || 90) * 1000 }); return { ok: true }; } // token-checked, like kcHandle L7024 — a mismatched token MUST fail, or renewLeaseOrThrow can never detect a lost lease.
    if (b.op === "kc_del_if") { const e = st.get(K(b.k)); if (!e || e.tomb || (e.e && e.e <= now()) || String(e.v) !== String(b.v)) return { ok: false }; st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; } // token-checked conditional delete, like kcHandle L7811.
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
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
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const iso = (m) => new Date(Date.now() - m * 60000).toISOString();
const G = (time, isHome, name, hs, as) => ({ type: "Goal", time, timeStr: String(time), isHome, isGoal: true, player: { name }, homeScore: hs, awayScore: as });
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w = wrapState({ STATE, QUOTA: makeDo().QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};

// Feed stub: bsky per actor, one FotMob bundle, details by fmId, Buffer/Make.
const posted = [];
let makeCalls = 0;
let bsky = new Map();
let bundle = { leagues: [] };
let details = new Map();
let bufferMode = "ok"; // ok | 500
let makeMode = "ok"; // ok | off
function stubRunFetch() {
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    const mDet = u.match(/matchDetails\?matchId=(\d+)/);
    if (mDet) { const d = details.get(+mDet[1]); return d ? { ok: true, json: async () => d } : { ok: false, status: 404, json: async () => ({}) }; }
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    if (u.includes("api.buffer.com")) {
      if (bufferMode === "500") return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
      try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
    }
    if (u.includes("example.invalid")) { makeCalls++; return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '{"post_id":"122114394927518080"}' }; }
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    if (u.includes("public.api.bsky.app")) {
      const m = u.match(/actor=([^&]+)/);
      const posts = (m && bsky.get(decodeURIComponent(m[1]))) || [];
      return { ok: true, json: async () => ({ feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: decodeURIComponent(m[1]) }, indexedAt: p.at, record: { text: p.text } } })) }) };
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
}

// Fixtures (fresh fmIds per scenario — CLAIM_MEM is module-level).
const SAUDI = "saudi-pro-league.goalbot.dev";
const LIGUE1 = "ligue1.goalbot.dev";
const ALG = "algeria.goalbot.dev";
const GOAL_RON = "GOAL! 37' — Cristiano Ronaldo scores for Al Nassr. Al Nassr 1–0 Al Hilal. Saudi Pro League";
const GOAL_BEL = "GOAL! 66' — Jude Bellingham scores for Real Madrid. Real Madrid 1–0 Barcelona. La Liga";
const GOAL_ASH = "GOAL! 23' — Emam Ashour scores for Al Ahly. Al Ahly 1–0 Zamalek. Egyptian Premier League";
const KO_SAU = "⚽ KICKOFF — Al Nassr 0–0 Al Hilal. Saudi Pro League";
const FT_TROY = "🏁 FULLTIME. ESTAC Troyes 2–1 Paris Saint-Germain. Ligue 1";
const HT_NICE = "⏸️ HALFTIME. Nice 1–2 Paris Saint-Germain. Ligue 1";
const KO_CRB10 = "⚽ KICKOFF — CR Belouizdad 1–0 CS Constantine. Ligue 1";
const KO_CRB00 = "⚽ KICKOFF — CR Belouizdad 0–0 CS Constantine. Ligue 1";
const CARD_RON = { home: "النصر", away: "الهلال", homeEn: "Al Nassr", awayEn: "Al Hilal", hs: 1, as: 0, lgEn: "Saudi Pro League" };
const CARD_SABAH = { home: "صباح", away: "برشلونة", homeEn: "Sabah FA", awayEn: "Barcelona", hs: 0, as: 1, lgEn: "UEFA Champions League" };
const HT_SABAH = "⏸️ نهاية الشوط الأول\n\n🔸 صباح: 0\n🔸 برشلونة: 1\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور";
const FT_SABAH = "🏁 نهاية المباراة بفوز برشلونة على صباح\n\n🔸 صباح: 0\n🔸 برشلونة: 1\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور";
const GOAL_AR = "⚽ هدف!\n\n🔸 النصر: 1\n🔸 الهلال: 0\n\n🏆 الدوري السعودي\n\n#الدوري_السعودي #النصر #الهلال #مع_قهوة_سبور";
// Row-4 fallback variants: DISTINCT texts from rows 1-3, or the 1h pub: claim
// (same text, same process) would dup_block the fallback publish.
const FT_SABAH2 = "🏁 نهاية المباراة بفوز برشلونة على صباح\n\n🔸 صباح: 0\n🔸 برشلونة: 2\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور";
const HT_SABAH2 = "⏸️ نهاية الشوط الأول\n\n🔸 صباح: 0\n🔸 برشلونة: 2\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور";
const GOAL_AR2 = "⚽ هدف!\n\n🔸 النصر: 2\n🔸 الهلال: 0\n\n🏆 الدوري السعودي\n\n#الدوري_السعودي #النصر #الهلال #مع_قهوة_سبور";
const detGoal = (fmId, home, away, hs, as, goals, live) => ({ header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: live, long: "" } }, teams: [{ name: home, score: hs }, { name: away, score: as }] }, content: { matchFacts: { events: { events: [...goals].reverse() } } } });
const seedGoalMarkers = async (env, fmId, fix) => {
  let h = 0, a = 0;
  for (let i = 0; i < fix.goals.length; i++) {
    const g = fix.goals[i];
    await env.STATE.put(mcGoalKey(fmId, g, fix.home, fix.away, i), "1");
    if (g.isHome) h++; else a++;
    await env.STATE.put(goalEvKey(fmId, h + "-" + a), "feed:" + g.time);
  }
};
const seedMcDay = async (env, fix) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fix.fmId, fmId: fix.fmId, lg: "fra.1" }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};

// ---------- C-KEY-05: manual:ft non-array, mid-tick corruption ----------
// Boundary, documented: the initial read returns [] silently on a non-array
// (no log, no throw); the "manual:ft is not an array" string fires ONLY on
// the prune re-read, which runs only after >= 1 entry posted this tick.
console.log("== C-KEY-05 ==");
{
  const EGY_GHA_FT = { key: "amputee-egy-gha-qf-2026-11-19", home: "Egypt", away: "Ghana", hs: 2, as: 1, comp: "Amputee World Cup", round: "QF", date: "2026-11-19", kind: "ft", status: "FT" };
  const zOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };
  globalThis.fetch = async () => zOk;
  // (a) cold object seed: returns [] silently, no throw, no string logged.
  {
    const store = new Map([["manual:ft", JSON.stringify({ not: "an array" })]]);
    const env = { ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false", STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } } };
    env.STATE.raw = env.STATE;
    let threw = null, out = null;
    try { out = await manualFtTick(env, false); } catch (e) { threw = e; }
    check("C-KEY-05 cold object seed: manualFtTick does not throw", threw === null, String(threw && threw.message));
    check("C-KEY-05 cold object seed: returns []", Array.isArray(out) && out.length === 0, JSON.stringify(out));
    const g = await readGuardLog();
    check("C-KEY-05 cold object seed: no 'manual:ft is not an array' line (prune never runs)", !g.some((x) => String(x.text || "").includes("manual:ft is not an array")), JSON.stringify(g.map((x) => x.what)));
  }
  // (b) mid-tick corruption: valid array on the first read, object on the prune re-read.
  {
    let gets = 0;
    const store = new Map();
    const env = { ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false", STATE: {
      get: async (k, _t) => { if (k === "manual:ft") { gets++; const raw = gets === 1 ? JSON.stringify([EGY_GHA_FT]) : JSON.stringify({ not: "an array" }); return _t === "json" ? JSON.parse(raw) : raw; } return store.has(k) ? store.get(k) : null; },
      put: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    } };
    env.STATE.raw = env.STATE;
    const out = await manualFtTick(env, false);
    check("C-KEY-05 mid-tick corruption: the entry still posts", out.length === 1 && out[0].posted === true, JSON.stringify(out));
    const g = await readGuardLog();
    const line = g.find((x) => String(x.text || "").includes("manual:ft is not an array"));
    check("C-KEY-05 mid-tick corruption: 'manual:ft is not an array' is logged", !!line, JSON.stringify(g.map((x) => [x.what, (x.text || "").slice(0, 60)])));
    check("C-KEY-05 mid-tick corruption: reason is manual_prune_skip", line && line.what === "manual_prune_skip", JSON.stringify(line));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-KEY-06: lease lost after storyDrain ----------
// Drive GOALBOT.scheduled at a non-special time (03:07 UTC); the fetch stub
// overwrites kc:tick:lock mid-tick, so the post-storyDrain token check logs
// the lease-lost string. The chain aborts at the first renewLeaseOrThrow,
// but the token check still runs after the chain's .catch(() => null).
console.log("== C-KEY-06 ==");
{
  const doMock = makeDo();
  const env = makeEnv({ ...BASE_ENV, QUOTA: doMock.QUOTA });
  setDoQPct(0);
  let overwrote = false;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (!overwrote) {
      overwrote = true;
      doMock._store.set("kc:tick:lock", { v: "tick-overwritten-by-test", e: Date.now() + 3600000 });
    }
    if (u.includes("public.api.bsky.app")) return { ok: true, json: async () => ({ feed: [] }) };
    if (u.includes("matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
    if (u.includes("matchDetails?matchId=")) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  await GOALBOT.scheduled({ cron: "* * * * *", scheduledTime: Date.UTC(2026, 11, 1, 3, 7, 0) }, env, ctx0);
  await Promise.allSettled(pending);
  // scheduled() ends with kvFlush, which writes the module-level guard buffer
  // into the DO (guard:log goes through putBatched -> kc_mput), NOT the raw
  // store — read it back through a wrapped env (the daycap drive reads its
  // own wrapped env the same way).
  const w = wrapState(env);
  const g = JSON.parse((await w.STATE.get("guard:log")) || "[]");
  const line = g.find((x) => String(x.text || "").includes("tick:lock :: token check after storyDrain"));
  check("C-KEY-06 lease lost after storyDrain: exact string is logged", !!line, JSON.stringify(g.map((x) => [x.what, (x.text || "").slice(0, 80)])));
  check("C-KEY-06 the log reason is lease_lost", line && line.what === "lease_lost", JSON.stringify(line));
  check("C-KEY-06 the stored token was actually overwritten mid-tick", overwrote === true);
  globalThis.fetch = realFetch;
}

// ---------- C-KEY-07: hold key uses the event day, never the wall-clock day ----------
// The goal is held as U3-settle (live clock 37' < min 37 + 10): the hold key
// is written with firstSeen = indexedAt. Run the same item at 23:55 day D
// and at 00:10 day D+1 (indexedAt 23:50 day D both times): the hold key must
// be identical, and equal to the formula with the indexedAt UTC day.
console.log("== C-KEY-07 ==");
{
  stubRunFetch();
  bsky = new Map([[SAUDI, [{ uri: "g7", at: "2026-11-30T23:50:00.000Z", text: GOAL_RON }]]]);
  bundle = { leagues: [{ name: "Saudi Pro League", ccode: "SAU", matches: [{ id: 7000001, home: { name: "Al Nassr" }, away: { name: "Al Hilal" }, status: { started: true, finished: false } }] }] };
  // U3-settle needs FotMob to NOT list the goal yet (C1 posts immediately with
  // no settle delay — the 2026-11-24 phantom-Ronaldo fix): empty events list,
  // live clock 37' (< min 37 + 10) so the goal is held, not posted.
  details = new Map([[7000001, detGoal(7000001, "Al Nassr", "Al Hilal", 0, 0, [], "37'")]]);
  const runAt = async (nowMs) => {
    Date.now = () => nowMs;
    try {
      const env = makeEnv(BASE_ENV);
      await env.STATE.put("last:" + SAUDI, "2026-11-30T23:40:00.000Z");
      const m0 = posted.length;
      await runFeed(env, false);
      const holds = [...env._store.keys()].filter((k) => k.startsWith("hold:"));
      return { holds, posted: posted.length - m0 };
    } finally { Date.now = realNow; }
  };
  const r1 = await runAt(Date.parse("2026-11-30T23:55:00Z"));
  const r2 = await runAt(Date.parse("2026-12-01T00:10:00Z"));
  check("C-KEY-07 run at 23:55 writes exactly one hold key", r1.holds.length === 1, JSON.stringify(r1.holds));
  check("C-KEY-07 run at 00:10 next day writes exactly one hold key", r2.holds.length === 1, JSON.stringify(r2.holds));
  check("C-KEY-07 the hold key is identical across the UTC-midnight boundary", r1.holds[0] === r2.holds[0], r1.holds[0] + " vs " + r2.holds[0]);
  const ar = await toArabic(GOAL_RON, SAUDI);
  const expected = "hold:" + SAUDI + ":" + (await sha16(evKey("goal", ar, "2026-11-30")));
  check("C-KEY-07 the hold key equals hold:<actor>:sha16(evKey(goal, ar, indexedAt UTC day))", r1.holds[0] === expected, "got " + r1.holds[0] + " want " + expected);
  check("C-KEY-07 neither run posts (the goal is held, not published)", r1.posted === 0 && r2.posted === 0, r1.posted + "/" + r2.posted);
  globalThis.fetch = realFetch;
}

// ---------- C-KEY-08: failover dedupe takes the fo: claim FIRST ----------
// foPost via __foTest with legs off: the fo:claim: put must precede the pub:
// claim put in the store's put order. (pubK itself is computed inside
// bufferPost; the order, not the hash, is the clause's claim.)
console.log("== C-KEY-08 ==");
{
  const { __foTest } = await import("../worker.js");
  const { foPost } = __foTest;
  const env = makeEnv({ ...BASE_ENV, ENABLED: "true" });
  globalThis.fetch = async () => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
  // A real postable caption (the Troyes FT Arabic, proven through Buffer in
  // the feed path): the text guard must PASS, else bufferPost returns
  // guard_block before ever taking the pub: claim. (The g12 file's ev text
  // is an Arabic test caption for the same reason.)
  const ev = { uri: "at://x/fo-key08", kind: "ft", actor: "test", eventTime: "2026-12-01T10:00:00Z", message: "🏁 نهاية المباراة بفوز تروا على باريس سان جيرمان\n\n🔸 تروا: 2\n🔸 باريس سان جيرمان: 1", full: "🏁 نهاية المباراة بفوز تروا على باريس سان جيرمان\n\n🔸 تروا: 2\n🔸 باريس سان جيرمان: 1\n\n🏆 الدوري الفرنسي\n\n#الدوري_الفرنسي #باريس_سان_جيرمان #تروا #مع_قهوة_سبور" };
  const r = await foPost(env, ev);
  check("C-KEY-08 legs-off foPost returns failed (nothing went out)", r === "failed", String(r));
  const foIdx = env._puts.findIndex(([k]) => k.startsWith("fo:claim:"));
  const pubIdx = env._puts.findIndex(([k]) => k.startsWith("pub:"));
  check("C-KEY-08 the fo: claim is taken", foIdx >= 0, JSON.stringify(env._puts.map(([k]) => k).slice(0, 12)));
  check("C-KEY-08 the pub: claim is taken after it", pubIdx >= 0, JSON.stringify(env._puts.map(([k]) => k).slice(0, 12)));
  check("C-KEY-08 fo: claim precedes pub: claim", foIdx >= 0 && pubIdx >= 0 && foIdx < pubIdx, "fo@" + foIdx + " pub@" + pubIdx);
  globalThis.fetch = realFetch;
}

// ---------- C-KEY-09 (behavioural): bumpOkDay counts the wall-clock UTC day ----------
console.log("== C-KEY-09 (behavioural) ==");
{
  const { bumpOkDay } = await import("../worker.js");
  // Plain Map STATE, no QUOTA: kcIncr falls back to the KV dayCount path.
  const env = makeEnv({ KV_BUDGET: "false" });
  await bumpOkDay(env, "wokday:");
  await bumpOkDay(env, "wokday:");
  check("C-KEY-09 two calls same UTC day leave the counter at 2", (await env.STATE.get("wokday:" + new Date().toISOString().slice(0, 10))) === "2", await env.STATE.get("wokday:" + new Date().toISOString().slice(0, 10)));
  // Day boundary: a frozen Date on the next UTC day writes a fresh counter.
  const RealDate = globalThis.Date;
  class FrozenDate extends RealDate { constructor(...a) { super(...a); } static now() { return Date.parse("2026-12-02T00:05:00Z"); } }
  FrozenDate.prototype.toISOString = function () { return "2026-12-02T00:05:00.000Z"; };
  globalThis.Date = FrozenDate;
  try {
    await bumpOkDay(env, "wokday:");
    check("C-KEY-09 the next UTC day starts a fresh counter at 1", (await env.STATE.get("wokday:2026-12-02")) === "1", await env.STATE.get("wokday:2026-12-02"));
  } finally { globalThis.Date = RealDate; }
}

// ---------- C-EVK-01 (behavioural): the four evK rows + three row-4 fallbacks ----------
console.log("== C-EVK-01 (behavioural) ==");
{
  stubRunFetch();
  bufferMode = "ok";
  // The mcPublish FT path fetches the FotMob bundle for scorers: reset the
  // stub to empty so the KEY-07 Saudi bundle cannot pollute it.
  bundle = { leagues: [] };
  details = new Map();
  // Row 1: ft + ftMid -> ev:ft:fm<id>.
  {
    const env = makeEnv(BASE_ENV);
    const r = await mcPublish(env, FT_SABAH, "ft", true, { id: "fm9100001" }, "mcft:9100001", false, { ...CARD_SABAH });
    check("C-EVK-01 row 1 (ft + ftMid) posts", r === true, String(r));
    check("C-EVK-01 row 1 claims ev:ft:fm9100001", (await env.STATE.get("ev:ft:fm9100001")) != null);
  }
  // Row 2: ht + htMid -> ev:ht:fm<id>.
  {
    const env = makeEnv(BASE_ENV);
    const r = await mcPublish(env, HT_SABAH, "ht", true, { id: "fm9100002" }, "mcht:9100002", false, { ...CARD_SABAH });
    check("C-EVK-01 row 2 (ht + htMid) posts", r === true, String(r));
    check("C-EVK-01 row 2 claims ev:ht:fm9100002", (await env.STATE.get("ev:ht:fm9100002")) != null);
  }
  // Row 3: goal + goalMid + minute -> the score key (claimGoalScoreKey first).
  {
    const env = makeEnv(BASE_ENV);
    const r = await mcPublish(env, GOAL_AR, "goal", true, { id: "fm9100003" }, "mcgoal:9100003", false, { ...CARD_RON }, "1-0", "37");
    check("C-EVK-01 row 3 (goal + minute) posts", r === true, String(r));
    check("C-EVK-01 row 3 claims ev:goal:fm9100003:1-0", (await env.STATE.get("ev:goal:fm9100003:1-0")) != null);
  }
  // Row 4 fallback (a): ft with ftMid null -> text key, no canonical key.
  {
    const env = makeEnv(BASE_ENV);
    const r = await mcPublish(env, FT_SABAH2, "ft", true, { id: "" }, "mcft:9100011", false, { ...CARD_SABAH });
    const textK = "ev:" + (await sha16(evKey("ft", FT_SABAH2, new Date().toISOString().slice(0, 10))));
    check("C-EVK-01 row 4a (ft, no ftMid) posts", r === true, String(r));
    check("C-EVK-01 row 4a claims the text key", (await env.STATE.get(textK)) != null, textK);
    check("C-EVK-01 row 4a claims no canonical ft key", ![...env._store.keys()].some((k) => /^ev:ft:fm\d+$/.test(k)), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ev:ft"))));
  }
  // Row 4 fallback (b): ht with htMid null -> text key.
  {
    const env = makeEnv(BASE_ENV);
    const r = await mcPublish(env, HT_SABAH2, "ht", true, { id: "" }, "mcht:9100012", false, { ...CARD_SABAH });
    const textK = "ev:" + (await sha16(evKey("ht", HT_SABAH2, new Date().toISOString().slice(0, 10))));
    check("C-EVK-01 row 4b (ht, no htMid) posts", r === true, String(r));
    check("C-EVK-01 row 4b claims the text key", (await env.STATE.get(textK)) != null, textK);
  }
  // Row 4 fallback (c): goal with goalMid set but both minutes empty -> text key.
  {
    const env = makeEnv(BASE_ENV);
    const r = await mcPublish(env, GOAL_AR2, "goal", true, { id: "fm9100013" }, "mcgoal:9100013", false, { ...CARD_RON }, "", "");
    const textK = "ev:" + (await sha16(evKey("goal", GOAL_AR2, new Date().toISOString().slice(0, 10))));
    check("C-EVK-01 row 4c (goal, no minute) posts", r === true, String(r));
    check("C-EVK-01 row 4c claims the text key", (await env.STATE.get(textK)) != null, textK);
    check("C-EVK-01 row 4c claims no goal score key", ![...env._store.keys()].some((k) => k.startsWith("ev:goal:fm9100013")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ev:goal"))));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-EVK-02: feed FT + must-cover FT for the same match = ONE key ----------
// The Troyes FT posts via the feed; mcPublish for the same fmId then fails
// (the ev:ft:fm key is already held). Total publishes: exactly 1.
console.log("== C-EVK-02 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  const FIX = { fmId: "7000004", home: "ESTAC Troyes", away: "Paris Saint-Germain", hs: 2, as: 1, goals: [G(15, true, "Mama Baldé", 0, 0), G(60, true, "Rafiki Saïd", 1, 0), G(75, false, "Ousmane Dembélé", 2, 0)] };
  bsky = new Map([[LIGUE1, [{ uri: "ft2", at: iso(5), text: FT_TROY }]]]);
  bundle = { leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: 7000004, home: { name: "ESTAC Troyes" }, away: { name: "Paris Saint-Germain" }, status: { started: true, finished: true } }] }] };
  details = new Map([[7000004, { header: { status: { started: true, ongoing: false, finished: true, cancelled: false, liveTime: { short: "FT", long: "" } }, teams: [{ name: "ESTAC Troyes", score: 2 }, { name: "Paris Saint-Germain", score: 1 }] }, content: { matchFacts: { events: { events: [...FIX.goals].reverse() } } } }]]);
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, FIX);
  await seedGoalMarkers(env, "7000004", FIX);
  await env.STATE.put("last:" + LIGUE1, iso(10));
  const m0 = posted.length;
  const out = await runFeed(env, false);
  check("C-EVK-02 feed Troyes FT posts", posted.length - m0 === 1, JSON.stringify(out).slice(0, 200));
  check("C-EVK-02 feed FT claims ev:ft:fm7000004", (await env.STATE.get("ev:ft:fm7000004")) != null);
  // 2026-12-03 (wave6 K1-F01, Fable (c) test hygiene): the mcPublish call
  // below used to read out[0].message unguarded — when runFeed returns []
  // the file crashed (TypeError) and every later section never ran. Assert
  // the shape first; a short feed records a failure instead of killing
  // the suite.
  check("C-EVK-02 feed returns exactly one item", out.length === 1, JSON.stringify(out).slice(0, 200));
  let r = null;
  if (out.length === 1) {
    r = await mcPublish(env, out[0].message, "ft", true, { id: "fm7000004" }, "mcft:7000004", false, { home: "تروا", away: "باريس سان جيرمان", homeEn: "ESTAC Troyes", awayEn: "Paris Saint-Germain", hs: 2, as: 1, lgEn: "Ligue 1" });
    check("C-EVK-02 mustCover FT for the same fmId does NOT post (same key held)", r === false, String(r));
  } else {
    check("C-EVK-02 mustCover FT for the same fmId does NOT post (same key held)", false, "runFeed returned " + out.length + " items, mcPublish not attempted");
  }
  check("C-EVK-02 total publishes for the match is exactly 1", posted.length - m0 === 1, String(posted.length - m0));
  globalThis.fetch = realFetch;
}

// ---------- C-EVK-02 (K1-F01 negatives): the seal's hold side ----------
// Added 2026-12-03 (wave6 K1-F01, trio comparison §6). Each case pins one
// boundary of the adopted (a)+(c): a lone FT/HT holds exactly when no seal
// source exists, posts as soon as one does, and every hold leaves the
// counter/ageout evidence Fable's (c) requires. Fresh fmIds throughout so
// no case can inherit another's claims (CLAIM_MEM is module-level).
console.log("== C-EVK-02 (K1-F01 negatives) ==");
{
  stubRunFetch();
  bufferMode = "ok";
  const troyesBundle = (fmId, hs, as, finished) => ({ leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: fmId, home: { name: "ESTAC Troyes" }, away: { name: "Paris Saint-Germain" }, status: { started: true, finished } }] }] });
  const troyesDet = (fmId, hs, as, goals, live) => ({ header: { status: { started: true, ongoing: false, finished: true, cancelled: false, liveTime: { short: live, long: "" } }, teams: [{ name: "ESTAC Troyes", score: hs }, { name: "Paris Saint-Germain", score: as }] }, content: { matchFacts: { events: { events: goals } } } });
  const ftFix = (fmId, hs, as, goals) => ({ fmId: String(fmId), home: "ESTAC Troyes", away: "Paris Saint-Germain", hs, as, goals });
  const hasRow = (g, what, tag) => g.some((x) => x.what === what && (x.issues || []).includes(tag));
  // (1) 0–0 FT holds, and its held FT logs seal_terminal_would_fire.
  {
    const FIX = ftFix(7000005, 0, 0, []);
    bsky = new Map([[LIGUE1, [{ uri: "ft-00", at: iso(5), text: "🏁 FULLTIME. ESTAC Troyes 0–0 Paris Saint-Germain. Ligue 1" }]]]);
    bundle = troyesBundle(7000005, 0, 0, true);
    details = new Map([[7000005, troyesDet(7000005, 0, 0, [], "FT")]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await env.STATE.put("last:" + LIGUE1, iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg 0-0 FT holds (no prior post, no KO)", posted.length - m0 === 0 && out.length === 0, JSON.stringify(out).slice(0, 200));
    check("C-EVK-02-neg 0-0 FT claims nothing", (await env.STATE.get("ev:ft:fm7000005")) === null);
    const g = await readGuardLog();
    check("C-EVK-02-neg 0-0 FT logs seal_terminal_would_fire", hasRow(g, "seal_terminal_would_fire", "fm7000005") && g.some((x) => x.what === "seal_terminal_would_fire" && (x.issues || []).includes("0-0") && (x.issues || []).includes("both")), JSON.stringify(g.filter((x) => x.what === "seal_terminal_would_fire").map((x) => x.issues)));
  }
  // (2) A 3-0-only goal key does NOT seal a 2–1 FT (grid capped at H,A).
  {
    const FIX = ftFix(7000006, 2, 1, [G(15, true, "Mama Baldé", 0, 0), G(60, true, "Rafiki Saïd", 1, 0), G(75, false, "Ousmane Dembélé", 2, 0)]);
    bsky = new Map([[LIGUE1, [{ uri: "ft-30", at: iso(5), text: FT_TROY }]]]);
    bundle = troyesBundle(7000006, 2, 1, true);
    details = new Map([[7000006, troyesDet(7000006, 2, 1, [...FIX.goals].reverse(), "FT")]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await env.STATE.put(goalEvKey("7000006", "3-0"), "feed:80");
    await env.STATE.put("last:" + LIGUE1, iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg 3-0-only key holds a 2-1 FT", posted.length - m0 === 0 && out.length === 0, JSON.stringify(out).slice(0, 200));
    check("C-EVK-02-neg 3-0-only key claims nothing", (await env.STATE.get("ev:ft:fm7000006")) === null);
    const g = await readGuardLog();
    check("C-EVK-02-neg 3-0-only key logs seal_terminal_would_fire", hasRow(g, "seal_terminal_would_fire", "fm7000006"), JSON.stringify(g.filter((x) => x.what === "seal_terminal_would_fire").map((x) => x.issues)));
  }
  // (3) Goal markers for ANOTHER fmId do not seal this FT.
  {
    const FIX = ftFix(7000007, 2, 1, [G(15, true, "Mama Baldé", 0, 0), G(60, true, "Rafiki Saïd", 1, 0), G(75, false, "Ousmane Dembélé", 2, 0)]);
    bsky = new Map([[LIGUE1, [{ uri: "ft-oth", at: iso(5), text: FT_TROY }]]]);
    bundle = troyesBundle(7000007, 2, 1, true);
    details = new Map([[7000007, troyesDet(7000007, 2, 1, [...FIX.goals].reverse(), "FT")]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await seedGoalMarkers(env, "7000008", FIX);
    await env.STATE.put("last:" + LIGUE1, iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg other-fmId markers hold this FT", posted.length - m0 === 0 && out.length === 0, JSON.stringify(out).slice(0, 200));
    const g = await readGuardLog();
    check("C-EVK-02-neg other-fmId markers log seal_terminal_would_fire", hasRow(g, "seal_terminal_would_fire", "fm7000007"), JSON.stringify(g.filter((x) => x.what === "seal_terminal_would_fire").map((x) => x.issues)));
  }
  // (4) No keys at all: the lone FT holds (the pure F5 case).
  {
    const FIX = ftFix(7000009, 2, 1, [G(15, true, "Mama Baldé", 0, 0), G(60, true, "Rafiki Saïd", 1, 0), G(75, false, "Ousmane Dembélé", 2, 0)]);
    bsky = new Map([[LIGUE1, [{ uri: "ft-nok", at: iso(5), text: FT_TROY }]]]);
    bundle = troyesBundle(7000009, 2, 1, true);
    details = new Map([[7000009, troyesDet(7000009, 2, 1, [...FIX.goals].reverse(), "FT")]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await env.STATE.put("last:" + LIGUE1, iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg no-keys FT holds", posted.length - m0 === 0 && out.length === 0, JSON.stringify(out).slice(0, 200));
    const g = await readGuardLog();
    check("C-EVK-02-neg no-keys FT logs seal_terminal_would_fire", hasRow(g, "seal_terminal_would_fire", "fm7000009"), JSON.stringify(g.filter((x) => x.what === "seal_terminal_would_fire").map((x) => x.issues)));
  }
  // (5) Tick 1 holds, tick 2 posts once the goal markers exist (retry works:
  // the hold keeps the high-water mark, so the same item is re-read).
  // Nice–Marseille (not Troyes): the Buffer pub: claim is TEXT-derived, so
  // reusing C-EVK-02's Troyes caption would dup_block tick 2's post.
  {
    const FIX = { fmId: "7000010", home: "OGC Nice", away: "Olympique Marseille", hs: 2, as: 1, goals: [G(20, true, "Evann Guessand", 0, 0), G(55, true, "Hicham Boudaoui", 1, 0), G(70, false, "Mason Greenwood", 2, 0)] };
    bsky = new Map([[LIGUE1, [{ uri: "ft-t12", at: iso(5), text: "🏁 FULLTIME. OGC Nice 2–1 Olympique Marseille. Ligue 1" }]]]);
    bundle = { leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: 7000010, home: { name: "OGC Nice" }, away: { name: "Olympique Marseille" }, status: { started: true, finished: true } }] }] };
    details = new Map([[7000010, { header: { status: { started: true, ongoing: false, finished: true, cancelled: false, liveTime: { short: "FT", long: "" } }, teams: [{ name: "OGC Nice", score: 2 }, { name: "Olympique Marseille", score: 1 }] }, content: { matchFacts: { events: { events: [...FIX.goals].reverse() } } } }]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    const lastMark = iso(10);
    await env.STATE.put("last:" + LIGUE1, lastMark);
    const m0 = posted.length;
    const out1 = await runFeed(env, false);
    check("C-EVK-02-neg tick 1 holds the FT", posted.length - m0 === 0 && out1.length === 0, JSON.stringify(out1).slice(0, 200));
    check("C-EVK-02-neg tick 1 keeps the high-water mark (retry possible)", (await env.STATE.get("last:" + LIGUE1)) === lastMark);
    const g1 = await readGuardLog();
    check("C-EVK-02-neg tick 1 logs seal_terminal_would_fire", hasRow(g1, "seal_terminal_would_fire", "fm7000010"), JSON.stringify(g1.filter((x) => x.what === "seal_terminal_would_fire").map((x) => x.issues)));
    await seedGoalMarkers(env, "7000010", FIX);
    const out2 = await runFeed(env, false);
    check("C-EVK-02-neg tick 2 posts the FT once markers exist", posted.length - m0 === 1 && out2.length === 1, JSON.stringify(out2).slice(0, 200));
    check("C-EVK-02-neg tick 2 claims ev:ft:fm7000010", (await env.STATE.get("ev:ft:fm7000010")) != null);
    const g2 = await readGuardLog();
    check("C-EVK-02-neg tick 2 seals via index_prior_post", g2.some((x) => x.what === "ko_seal_source" && (x.issues || []).includes("index_prior_post") && (x.issues || []).includes("ft")), JSON.stringify(g2.filter((x) => x.what === "ko_seal_source").map((x) => x.issues)));
  }
  // (6) A stale FT ages out with the ft_unsealed_ageout line (manual-FT note),
  // not silently, and never reaches the seal gate (no counter row).
  {
    const FIX = ftFix(7000011, 2, 1, [G(15, true, "Mama Baldé", 0, 0), G(60, true, "Rafiki Saïd", 1, 0), G(75, false, "Ousmane Dembélé", 2, 0)]);
    bsky = new Map([[LIGUE1, [{ uri: "ft-age", at: iso(31), text: FT_TROY }]]]);
    bundle = troyesBundle(7000011, 2, 1, true);
    details = new Map([[7000011, troyesDet(7000011, 2, 1, [...FIX.goals].reverse(), "FT")]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await env.STATE.put("last:" + LIGUE1, iso(40));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg 31-min-old FT posts nothing (aged out)", posted.length - m0 === 0 && out.length === 0, JSON.stringify(out).slice(0, 200));
    const g = await readGuardLog();
    check("C-EVK-02-neg aged-out FT logs ft_unsealed_ageout with the manual-FT note", g.some((x) => x.what === "ft_unsealed_ageout" && (x.issues || []).includes("fm7000011") && (x.issues || []).includes("2-1") && (x.issues || []).includes("manual FT available")), JSON.stringify(g.filter((x) => x.what === "ft_unsealed_ageout").map((x) => x.issues)));
    check("C-EVK-02-neg aged-out FT never reaches the seal gate (no counter row)", !hasRow(g, "seal_terminal_would_fire", "fm7000011"), JSON.stringify(g.filter((x) => x.what === "seal_terminal_would_fire").map((x) => x.issues)));
  }
  // (7) HT 1–0 posts with its goal marker, holds without one.
  {
    const HT_TROY10 = "⏸️ HALFTIME. ESTAC Troyes 1–0 Paris Saint-Germain. Ligue 1";
    const FIX = { fmId: "7000012", home: "ESTAC Troyes", away: "Paris Saint-Germain", hs: 1, as: 0, goals: [G(15, true, "Mama Baldé", 0, 0)] };
    bsky = new Map([[LIGUE1, [{ uri: "ht-10p", at: iso(5), text: HT_TROY10 }]]]);
    bundle = { leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: 7000012, home: { name: "ESTAC Troyes" }, away: { name: "Paris Saint-Germain" }, status: { started: true, finished: false } }] }] };
    details = new Map([[7000012, detGoal(7000012, "ESTAC Troyes", "Paris Saint-Germain", 1, 0, FIX.goals, "HT")]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await seedGoalMarkers(env, "7000012", FIX);
    await env.STATE.put("last:" + LIGUE1, iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg HT 1-0 posts with its goal marker", posted.length - m0 === 1 && out.length === 1, JSON.stringify(out).slice(0, 200));
    check("C-EVK-02-neg HT 1-0 claims ev:ht:fm7000012", (await env.STATE.get("ev:ht:fm7000012")) != null);
  }
  {
    const HT_TROY10 = "⏸️ HALFTIME. ESTAC Troyes 1–0 Paris Saint-Germain. Ligue 1";
    const FIX = { fmId: "7000017", home: "ESTAC Troyes", away: "Paris Saint-Germain", hs: 1, as: 0, goals: [G(15, true, "Mama Baldé", 0, 0)] };
    bsky = new Map([[LIGUE1, [{ uri: "ht-10h", at: iso(5), text: HT_TROY10 }]]]);
    bundle = { leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: 7000017, home: { name: "ESTAC Troyes" }, away: { name: "Paris Saint-Germain" }, status: { started: true, finished: false } }] }] };
    details = new Map([[7000017, detGoal(7000017, "ESTAC Troyes", "Paris Saint-Germain", 1, 0, FIX.goals, "HT")]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await env.STATE.put("last:" + LIGUE1, iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg HT 1-0 holds with no goal marker", posted.length - m0 === 0 && out.length === 0, JSON.stringify(out).slice(0, 200));
    const g = await readGuardLog();
    check("C-EVK-02-neg held HT logs ko_order_hold (kind ht)", g.some((x) => x.what === "ko_order_hold" && (x.issues || [])[1] === "ht"), JSON.stringify(g.filter((x) => x.what === "ko_order_hold").map((x) => x.issues)));
  }
  // (8) mcPublish FT seals via the card's hs/as (the (a) fix at the second
  // choke point): posts with a prior-post marker, holds without one.
  // Fresh fixture (Nice–Marseille) so the Buffer text claim is fresh.
  {
    const FT_NICE_AR = "🏁 نهاية المباراة بفوز نيس على مارسيليا\n\n🔸 نيس: 2\n🔸 مارسيليا: 1\n\n🏆 الدوري الفرنسي\n\n#الدوري_الفرنسي #نيس #مارسيليا #مع_قهوة_سبور";
    const CARD_NICE = { home: "نيس", away: "مارسيليا", homeEn: "OGC Nice", awayEn: "Olympique Marseille", hs: 2, as: 1, lgEn: "Ligue 1" };
    const env = makeEnv(BASE_ENV);
    await env.STATE.put(goalEvKey("7000019", "2-1"), "feed:75");
    const m0 = posted.length;
    const r = await mcPublish(env, FT_NICE_AR, "ft", true, { id: "fm7000019", day: ymdOf(new Date()) }, "mcft:7000019", false, { ...CARD_NICE });
    check("C-EVK-02-neg mcPublish FT posts with a prior-post marker", r === true && posted.length - m0 === 1, `r=${r} posts=${posted.length - m0}`);
    check("C-EVK-02-neg mcPublish FT claims ev:ft:fm7000019", (await env.STATE.get("ev:ft:fm7000019")) != null);
  }
  {
    const FT_NICE_AR = "🏁 نهاية المباراة بفوز نيس على مارسيليا\n\n🔸 نيس: 2\n🔸 مارسيليا: 1\n\n🏆 الدوري الفرنسي\n\n#الدوري_الفرنسي #نيس #مارسيليا #مع_قهوة_سبور";
    const CARD_NICE = { home: "نيس", away: "مارسيليا", homeEn: "OGC Nice", awayEn: "Olympique Marseille", hs: 2, as: 1, lgEn: "Ligue 1" };
    const env = makeEnv(BASE_ENV);
    const m0 = posted.length;
    const r = await mcPublish(env, FT_NICE_AR, "ft", true, { id: "fm7000020", day: ymdOf(new Date()) }, "mcft:7000020", false, { ...CARD_NICE });
    check("C-EVK-02-neg mcPublish FT holds with no prior post", r === false && posted.length - m0 === 0, `r=${r} posts=${posted.length - m0}`);
    const g = await readGuardLog();
    check("C-EVK-02-neg held mcPublish FT logs ko_order_hold (mustcover, fm7000020)", g.some((x) => x.what === "ko_order_hold" && (x.issues || []).includes("mustcover") && (x.issues || []).includes("fm7000020")), JSON.stringify(g.filter((x) => x.what === "ko_order_hold").map((x) => x.issues)));
  }
  // (9) 02d — FT FotMob cannot confirm (no fixture in the day bundle) holds
  // at the truth gate (truth_absent: fixtureTruth returns state "absent",
  // U1-no-match, when the pair is in neither bundle and there is no outage),
  // never reaches the seal gate.
  {
    const FIX = ftFix(7000021, 2, 1, [G(15, true, "Mama Baldé", 0, 0), G(60, true, "Rafiki Saïd", 1, 0), G(75, false, "Ousmane Dembélé", 2, 0)]);
    bsky = new Map([[LIGUE1, [{ uri: "ft-unk", at: iso(5), text: FT_TROY }]]]);
    bundle = { leagues: [] };
    details = new Map();
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    const lastMark = iso(10);
    await env.STATE.put("last:" + LIGUE1, lastMark);
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg unconfirmed FT holds (truth_absent)", posted.length - m0 === 0 && out.length === 0, JSON.stringify(out).slice(0, 200));
    check("C-EVK-02-neg unconfirmed FT keeps the high-water mark", (await env.STATE.get("last:" + LIGUE1)) === lastMark);
    const g = await readGuardLog();
    check("C-EVK-02-neg unconfirmed FT logs truth_absent", g.some((x) => x.what === "truth_absent"), JSON.stringify(g.filter((x) => x.what === "truth_absent").map((x) => x.issues)));
    check("C-EVK-02-neg unconfirmed FT never reaches the seal gate (no counter row)", !hasRow(g, "seal_terminal_would_fire", "fm7000021"), JSON.stringify(g.filter((x) => x.what === "seal_terminal_would_fire").map((x) => x.issues)));
  }
  // (10) 02e — FT arrives while FotMob still says the match is LIVE holds
  // (truth_not_finished_yet), never reaches the seal gate. The det is built
  // inline: troyesDet hardcodes finished:true in the det header, so it
  // cannot express a live match — fixtureTruth decides from the det.
  {
    const FIX = ftFix(7000022, 2, 1, [G(15, true, "Mama Baldé", 0, 0), G(60, true, "Rafiki Saïd", 1, 0), G(75, false, "Ousmane Dembélé", 2, 0)]);
    bsky = new Map([[LIGUE1, [{ uri: "ft-live", at: iso(5), text: FT_TROY }]]]);
    bundle = troyesBundle(7000022, 2, 1, false);
    details = new Map([[7000022, { header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "85'", long: "" } }, teams: [{ name: "ESTAC Troyes", score: 2 }, { name: "Paris Saint-Germain", score: 1 }] }, content: { matchFacts: { events: { events: [...FIX.goals].reverse() } } } }]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    const lastMark = iso(10);
    await env.STATE.put("last:" + LIGUE1, lastMark);
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-EVK-02-neg live-truth FT holds (truth_not_finished_yet)", posted.length - m0 === 0 && out.length === 0, JSON.stringify(out).slice(0, 200));
    check("C-EVK-02-neg live-truth FT keeps the high-water mark", (await env.STATE.get("last:" + LIGUE1)) === lastMark);
    const g = await readGuardLog();
    check("C-EVK-02-neg live-truth FT logs truth_not_finished_yet", g.some((x) => x.what === "truth_not_finished_yet"), JSON.stringify(g.filter((x) => x.what === "truth_not_finished_yet").map((x) => x.issues)));
    check("C-EVK-02-neg live-truth FT never reaches the seal gate (no counter row)", !hasRow(g, "seal_terminal_would_fire", "fm7000022"), JSON.stringify(g.filter((x) => x.what === "seal_terminal_would_fire").map((x) => x.issues)));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-EVK-03: verified feed goal claims the key mustCover claims ----------
// The Ronaldo goal posts via the feed; mcPublish for the same match+minute
// then fails (the score key is already held). Total publishes: exactly 1.
console.log("== C-EVK-03 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  bsky = new Map([[SAUDI, [{ uri: "g3", at: iso(5), text: GOAL_RON }]]]);
  bundle = { leagues: [{ name: "Saudi Pro League", ccode: "SAU", matches: [{ id: 7000001, home: { name: "Al Nassr" }, away: { name: "Al Hilal" }, status: { started: true, finished: false } }] }] };
  details = new Map([[7000001, detGoal(7000001, "Al Nassr", "Al Hilal", 1, 0, [G(37, true, "Cristiano Ronaldo", 0, 0)], "50'")]]);
  const env = makeEnv(BASE_ENV);
  // 2026-12-03 (wave6 K1-F01): the Auxerre KO-order invariant seals every
  // first in-match post on the KO card — this goal can only post once the
  // KO has posted. Seed the KO claim (the pair shared key the feed KO
  // claims) so the test exercises its real intent (the score-key dedupe),
  // not the seal gate. Without it the goal holds and out[0] below crashes.
  await env.STATE.put(koSharedKey("Al Nassr", "Al Hilal", ymdOf(new Date())), "1");
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: "7000001", fmId: "7000001", lg: "ksa.1" }]));
  await env.STATE.put("last:" + SAUDI, iso(10));
  const m0 = posted.length;
  const out = await runFeed(env, false);
  check("C-EVK-03 feed Ronaldo goal posts", posted.length - m0 === 1, JSON.stringify(out).slice(0, 200));
  check("C-EVK-03 feed goal claims ev:goal:fm7000001:1-0", (await env.STATE.get("ev:goal:fm7000001:1-0")) != null);
  // Same out[0] hygiene as C-EVK-02 (2026-12-03 K1-F01): a short feed must
  // record a failure, never crash the file.
  check("C-EVK-03 feed returns exactly one item", out.length === 1, JSON.stringify(out).slice(0, 200));
  let r = null;
  if (out.length === 1) {
    r = await mcPublish(env, out[0].message, "goal", true, { id: "fm7000001" }, "mcgoal:7000001", false, { ...CARD_RON }, "1-0", "37");
    check("C-EVK-03 mustCover goal for the same match+minute does NOT post", r === false, String(r));
  } else {
    check("C-EVK-03 mustCover goal for the same match+minute does NOT post", false, "runFeed returned " + out.length + " items, mcPublish not attempted");
  }
  check("C-EVK-03 total publishes for the goal is exactly 1", posted.length - m0 === 1, String(posted.length - m0));
  globalThis.fetch = realFetch;
}

// ---------- C-EVK-05: vH.mid overwrites htMid before key selection ----------
// The Nice HT posts with the canonical key ev:ht:fm6000001 (the verified
// FotMob id), not the text key. Static pin: L6267 "if (vH.mid) htMid = vH.mid".
// Negative control: an HT with no FotMob match at all posts on the text key.
console.log("== C-EVK-05 ==");
{
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  check("C-EVK-05 static: vH.mid overwrites htMid (L6267)", src.includes("if (vH.mid) htMid = vH.mid;"));
  stubRunFetch();
  bufferMode = "ok";
  const FIX = { fmId: "6000001", home: "Nice", away: "Paris Saint-Germain", hs: 1, as: 2, goals: [G(12, true, "Evann Guessand", 0, 0), G(23, false, "Ousmane Dembélé", 1, 0), G(38, false, "Bradley Barcola", 1, 1)] };
  bsky = new Map([[LIGUE1, [{ uri: "ht5", at: iso(5), text: HT_NICE }]]]);
  bundle = { leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: 6000001, home: { name: "Nice" }, away: { name: "Paris Saint-Germain" }, status: { started: true, finished: false } }] }] };
  details = new Map([[6000001, detGoal(6000001, "Nice", "Paris Saint-Germain", 1, 2, FIX.goals, "HT")]]);
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, FIX);
  await seedGoalMarkers(env, "6000001", FIX);
  await env.STATE.put("last:" + LIGUE1, iso(10));
  const m0 = posted.length;
  const out = await runFeed(env, false);
  check("C-EVK-05 Nice HT posts", posted.length - m0 === 1, JSON.stringify(out).slice(0, 200));
  check("C-EVK-05 HT claims the canonical key ev:ht:fm6000001 (vH.mid)", (await env.STATE.get("ev:ht:fm6000001")) != null);
  // Negative control NOT run here: an HT with no FotMob match at all does not
  // post in this harness (out is empty), so the text-key fallback for HT is
  // covered on the mcPublish side instead (C-EVK-01 row 4b: HT with htMid
  // null claims the text key).
  globalThis.fetch = realFetch;
}

// ---------- C-EVK-06: FT already-posted = ev:ft:fm held, else mcft: ----------
// mustCoverTick (dry) for Al Ahly-Zamalek, Emam Ashour 23' goal. Four
// combinations of (ev:ft:fm held, mcft: held). When ev: is held, mcft: must
// NOT even be probed (no STATE.get for it); either held means the goal is
// skipped as goal-after-ft; neither held means the goal proceeds.
console.log("== C-EVK-06 ==");
{
  const FMID = 7000013;
  const today = ymdOf(new Date());
  const yesterday = ymdOf(new Date(Date.now() - 86400000));
  const espnGoals = [{ min: "23", team: "Al Ahly", player: "Emam Ashour" }];
  const espnBoard = () => ({ events: [{ id: 401932183, date: new Date(Date.now() - 70 * 60000).toISOString(), status: { type: { state: "in", detail: "Second Half", shortDetail: "Second Half" } }, competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Al Ahly" }, score: "1" },
    { homeAway: "away", team: { displayName: "Zamalek" }, score: "0" },
  ] }] }] });
  const espnSummary = () => ({ header: { competitions: [{ date: new Date(Date.now() - 70 * 60000).toISOString(), status: { type: { state: "in", detail: "Second Half", shortDetail: "Second Half" } }, competitors: [
    { homeAway: "home", team: { displayName: "Al Ahly" }, score: "1" },
    { homeAway: "away", team: { displayName: "Zamalek" }, score: "0" },
  ], details: espnGoals.map((g) => ({ clock: { displayValue: g.min + "'" }, team: { displayName: g.team }, scoringPlay: true, ownGoal: false, penaltyKick: false, participants: [{ athlete: { displayName: g.player } }] })) }] } });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matchDetails?matchId=" + FMID)) return { ok: true, json: async () => detGoal(FMID, "Al Ahly", "Zamalek", 1, 0, [G(23, true, "Emam Ashour", 0, 0)], "40'") };
    if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
    if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) return { ok: true, json: async () => espnBoard() };
    if (u.includes("site.api.espn.com") && u.includes("/summary")) return { ok: true, json: async () => espnSummary() };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const runCombo = async (evHeld, mcftHeld) => {
    const env = makeEnv({ KV_BUDGET: "false" });
    await env.STATE.put("mcday:" + today, JSON.stringify([{ fmId: FMID, espnId: "401932183", lg: "egy.1", day: today }]));
    await env.STATE.put("mcday:" + yesterday, JSON.stringify([]));
    if (evHeld) await claimOnce(env, "ev:ft:fm" + FMID, 21600, "mustcover");
    if (mcftHeld) await claimOnce(env, "mcft:" + FMID, 21600, "mustcover");
    env._ops.length = 0;
    subReset(env, 0);
    const out = await mustCoverTick(env, true);
    const goal = (out || []).find((e) => e.kind === "goal");
    const mcftProbed = env._ops.some((o) => o === "get:mcft:" + FMID);
    if (evHeld) await unclaim(env, "ev:ft:fm" + FMID);
    if (mcftHeld) await unclaim(env, "mcft:" + FMID);
    return { goal, mcftProbed, out };
  };
  {
    const { goal, mcftProbed } = await runCombo(false, false);
    check("C-EVK-06 (neither held): the goal proceeds (no skip)", !!goal && goal.skip === undefined, JSON.stringify(goal));
    check("C-EVK-06 (neither held): mcft: IS probed", mcftProbed === true);
  }
  {
    const { goal, mcftProbed } = await runCombo(true, false);
    check("C-EVK-06 (ev: held): goal skipped as goal-after-ft", !!goal && goal.skip === "goal-after-ft", JSON.stringify(goal));
    check("C-EVK-06 (ev: held): mcft: is NOT probed", mcftProbed === false);
  }
  {
    const { goal, mcftProbed } = await runCombo(false, true);
    check("C-EVK-06 (mcft: held): goal skipped as goal-after-ft", !!goal && goal.skip === "goal-after-ft", JSON.stringify(goal));
    check("C-EVK-06 (mcft: held): mcft: IS probed", mcftProbed === true);
  }
  {
    const { goal, mcftProbed } = await runCombo(true, true);
    check("C-EVK-06 (both held): goal skipped as goal-after-ft", !!goal && goal.skip === "goal-after-ft", JSON.stringify(goal));
    check("C-EVK-06 (both held): mcft: is NOT probed", mcftProbed === false);
  }
  globalThis.fetch = realFetch;
}

// ---------- C-TTL-02 / C-TTL-03: the 41-min HT and 37-min goal re-fires ----------
// mcPublish replay (the faithful path — a literal feed replay is dropped as
// stale before the claim): HT at T0 posts via Make, re-attempt at T0+41 min
// does not; goal at T0 posts, re-attempt at T0+37 min does not. Plus the
// feed-path half: a 41-min-old HT / 37-min-old goal item is stale_dropped.
console.log("== C-TTL-02 / C-TTL-03 ==");
{
  stubRunFetch();
  bufferMode = "500"; // Make-only: Buffer 500 releases pub:, ev: is the only guard.
  makeMode = "ok";
  setDoQPct(0);
  const T0 = Date.parse("2026-11-25T18:32:32Z");
  // TTL-02: HT, T+41 min.
  {
    const env = makeEnv(BASE_ENV); env.QUOTA = makeDo().QUOTA;
    Date.now = () => T0;
    try {
      const m0 = makeCalls;
      const r1 = await mcPublish(env, HT_SABAH, "ht", true, { id: "fm9100021" }, "mcht:9100021", false, { ...CARD_SABAH });
      check("C-TTL-02 HT posts at T0 (via Make)", r1 === true && makeCalls - m0 === 1, `r=${r1} make+${makeCalls - m0}`);
      Date.now = () => T0 + 41 * 60000;
      const r2 = await mcPublish(env, HT_SABAH, "ht", true, { id: "fm9100021" }, "mcht:9100021", false, { ...CARD_SABAH });
      check("C-TTL-02 HT re-attempt at T0+41 min does NOT post (Sabah-Barcelona regression)", r2 === false && makeCalls - m0 === 1, `r=${r2} make+${makeCalls - m0}`);
    } finally { Date.now = realNow; }
  }
  // TTL-03: goal, T+37 min.
  {
    const env = makeEnv(BASE_ENV); env.QUOTA = makeDo().QUOTA;
    Date.now = () => T0;
    try {
      const m0 = makeCalls;
      const r1 = await mcPublish(env, GOAL_AR, "goal", true, { id: "fm9100022" }, "mcgoal:9100022", false, { ...CARD_RON }, "1-0", "37");
      check("C-TTL-03 goal posts at T0 (via Make)", r1 === true && makeCalls - m0 === 1, `r=${r1} make+${makeCalls - m0}`);
      Date.now = () => T0 + 37 * 60000;
      const r2 = await mcPublish(env, GOAL_AR, "goal", true, { id: "fm9100022" }, "mcgoal:9100022", false, { ...CARD_RON }, "1-0", "37");
      check("C-TTL-03 goal re-attempt at T0+37 min does NOT post (Ronaldo regression)", r2 === false && makeCalls - m0 === 1, `r=${r2} make+${makeCalls - m0}`);
    } finally { Date.now = realNow; }
  }
  // Feed-path half: aged items are stale_dropped before any claim.
  // (Fresh fmIds: EVK-05 already claimed 6000001, EVK-03 claimed 7000001.)
  {
    bufferMode = "ok";
    bsky = new Map([[LIGUE1, [{ uri: "ht-old", at: iso(41), text: HT_NICE }]]]);
    bundle = { leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: 7000026, home: { name: "Nice" }, away: { name: "Paris Saint-Germain" }, status: { started: true, finished: false } }] }] };
    details = new Map([[7000026, detGoal(7000026, "Nice", "Paris Saint-Germain", 1, 2, [G(12, true, "Evann Guessand", 0, 0)], "HT")]]);
    const env = makeEnv(BASE_ENV);
    await env.STATE.put("last:" + LIGUE1, iso(50));
    const m0 = posted.length;
    await runFeed(env, false);
    check("C-TTL-02 feed: 41-min-old HT posts nothing", posted.length - m0 === 0);
    const g = await readGuardLog();
    // BL-04D E7 PR-2: a 41-min-old HT whose match is still AT half-time
    // recovers (clock-ht) instead of stale_drop; it still posts nothing
    // here (KO-order hold — no KO sealed in this env).
    check("C-TTL-02 feed: 41-min-old HT at HT clock recovers, not stale_dropped", g.some((x) => x.what === "ht_late_recovery") && !g.some((x) => x.what === "stale_drop"), JSON.stringify(g.map((x) => x.what).slice(-6)));
  }
  {
    bsky = new Map([[SAUDI, [{ uri: "g-old", at: iso(37), text: GOAL_RON }]]]);
    bundle = { leagues: [{ name: "Saudi Pro League", ccode: "SAU", matches: [{ id: 7000027, home: { name: "Al Nassr" }, away: { name: "Al Hilal" }, status: { started: true, finished: false } }] }] };
    details = new Map([[7000027, detGoal(7000027, "Al Nassr", "Al Hilal", 1, 0, [G(37, true, "Cristiano Ronaldo", 0, 0)], "50'")]]);
    const env = makeEnv(BASE_ENV);
    await env.STATE.put("last:" + SAUDI, iso(50));
    const m0 = posted.length;
    await runFeed(env, false);
    check("C-TTL-03 feed: 37-min-old goal posts nothing", posted.length - m0 === 0);
    const g = await readGuardLog();
    check("C-TTL-03 feed: 37-min-old goal is stale_dropped", g.some((x) => x.what === "stale_drop"), JSON.stringify(g.map((x) => x.what).slice(-6)));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-MIN-01: minute keys claimed only when !dry && EV_DEDUPE !== "false" ----------
// Minute keys are the "ev:"-prefixed store keys other than the item's own
// ev: text key and its goal score key (their hashes are not enumerable).
// Three FRESH fixtures (one per mode) so CLAIM_MEM cannot fake the result.
console.log("== C-MIN-01 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  const minuteKeysOf = async (env, ar, fmId) => {
    const day = new Date().toISOString().slice(0, 10);
    const evK = "ev:" + (await sha16(evKey("goal", ar, day)));
    const scoreK = goalEvKey(fmId, "1-0");
    return [...env._store.keys()].filter((k) => k.startsWith("ev:") && k !== evK && k !== scoreK);
  };
  const runGoal = async (actor, lgName, lgCode, fmId, text, home, away, player, min, live, dry, extraEnv = {}) => {
    bsky = new Map([[actor, [{ uri: "g-min-" + fmId, at: iso(5), text }]]]);
    bundle = { leagues: [{ name: lgName, ccode: lgCode, matches: [{ id: fmId, home: { name: home }, away: { name: away }, status: { started: true, finished: false } }] }] };
    details = new Map([[fmId, detGoal(fmId, home, away, 1, 0, [G(min, true, player, 0, 0)], live)]]);
    const env = makeEnv({ ...BASE_ENV, ...extraEnv });
    // 2026-12-03 (wave6 K1-F01): same KO seed as C-EVK-03 — the Auxerre
    // invariant seals a first in-match post on the KO card. Without it the
    // control goal holds and out[0] below crashes.
    await env.STATE.put(koSharedKey(home, away, ymdOf(new Date())), "1");
    await env.STATE.put("last:" + actor, iso(10));
    const out = await runFeed(env, dry);
    return { env, out };
  };
  // Three distinct (teams, minute, scorer) triples, one per mode — minute
  // keys are TEXT-derived (not fmId-derived), so a reused goal would collide
  // with an earlier run's held minute keys in this process.
  {
    const { env, out } = await runGoal("laliga.goalbot.dev", "La Liga", "ESP", 7000021, GOAL_BEL, "Real Madrid", "Barcelona", "Jude Bellingham", 66, "80'", false);
    check("C-MIN-01 control: the goal posts", out.length === 1, JSON.stringify(out).slice(0, 120));
    // 2026-12-03 (wave6 K1-F01): out[0] hygiene, same as C-EVK-02 — a short
    // feed records a failure, never crashes the file.
    const mk = out.length === 1 ? await minuteKeysOf(env, out[0].message, 7000021) : [];
    check("C-MIN-01 control: minute keys ARE claimed", mk.length >= 1, out.length === 1 ? JSON.stringify(mk) : "runFeed returned " + out.length + " items");
  }
  {
    // Dry mode: the goal IS processed — a preview out entry is pushed (the
    // myEntry at L6336, before the publish section) — but the dedupe block
    // (L6324-6335) is skipped, so NO ev:/score/minute key is claimed and
    // nothing is published. This is the sharp !dry test: the item reaches
    // the claim section yet the minute keys stay unclaimed. (An earlier
    // draft asserted out is empty in dry mode; that was an artifact of the
    // short "PSG" team name dropping the item at the truth gate.)
    // Full team name (not "PSG"): teamKey("PSG") is "psg", which never matches
    // the bundle's "paris saint germain", so the short name drops at the
    // truth gate (truth_absent) before any claim — the dry assertions would
    // then be vacuous. The full name reaches the real preview path.
    const m0 = posted.length;
    const { env, out } = await runGoal(LIGUE1, "Ligue 1", "FRA", 7000022, "GOAL! 23' — Ousmane Dembele scores for Paris Saint-Germain. Paris Saint-Germain 1–0 Marseille. Ligue 1", "Paris Saint-Germain", "Marseille", "Ousmane Dembele", 23, "40'", true);
    check("C-MIN-01 dry: the item is still processed (preview out entry exists)", out.length === 1, JSON.stringify(out).slice(0, 120));
    check("C-MIN-01 dry: nothing is published", posted.length - m0 === 0);
    check("C-MIN-01 dry: NO ev: keys claimed at all", ![...env._store.keys()].some((k) => k.startsWith("ev:")), JSON.stringify([...env._store.keys()]));
  }
  {
    // EV_DEDUPE="false" skips the WHOLE dedupe block (worker.js L6324-6335:
    // the ev:/score claim AND the minute-claim branch both sit inside
    // `if (!dry && env.EV_DEDUPE !== "false")`). The goal still posts — the
    // Buffer pub: claim is the only guard left — but NO ev: keys of any kind
    // are claimed. (An earlier draft asserted the ev:/score keys ARE claimed
    // here; that is false by the code's own structure.)
    const m0 = posted.length;
    const { env, out } = await runGoal("epl.goalbot.dev", "English Premier League", "ENG", 7000023, "GOAL! 10' — Mohamed Salah scores for Liverpool. Liverpool 1–0 Brentford. English Premier League", "Liverpool", "Brentford", "Mohamed Salah", 10, "25'", false, { EV_DEDUPE: "false" });
    check("C-MIN-01 EV_DEDUPE=false: the item is still processed and posts", out.length === 1 && posted.length - m0 === 1, JSON.stringify(out).slice(0, 120));
    check("C-MIN-01 EV_DEDUPE=false: NO ev: keys claimed at all (whole dedupe block skipped)", ![...env._store.keys()].some((k) => k.startsWith("ev:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ev:"))));
    // 2026-12-03 (wave6 K1-F01): out[0] hygiene, same as C-EVK-02.
    const mk3 = out.length === 1 ? await minuteKeysOf(env, out[0].message, 7000023) : [];
    check("C-MIN-01 EV_DEDUPE=false: NO minute keys claimed", mk3.length === 0, out.length === 1 ? JSON.stringify(mk3) : "runFeed returned " + out.length + " items");
  }
  globalThis.fetch = realFetch;
}

// ---------- C-MIN-03: claimMinKeys null -> dup log + capUndo + unclaims ----------
// Run the Ronaldo goal (posts, minute keys held); unclaim ONLY the ev: text
// key and the goal score key (so the run reaches the minute-claim step);
// reset last:; run again -> minute claim fails -> dup_goal_min, capUndo
// (pday: decremented), ev: key unclaimed, zero new posts.
console.log("== C-MIN-03 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  // Ronaldo 55' 2-0 (fm 7000024): a different (minute, score) from EVK-03's
  // 37' 1-0, so its minute/score keys are fresh in this process.
  const GOAL_RON55 = "GOAL! 55' — Cristiano Ronaldo scores for Al Nassr. Al Nassr 2–0 Al Hilal. Saudi Pro League";
  bsky = new Map([[SAUDI, [{ uri: "g-m3", at: iso(5), text: GOAL_RON55 }]]]);
  bundle = { leagues: [{ name: "Saudi Pro League", ccode: "SAU", matches: [{ id: 7000024, home: { name: "Al Nassr" }, away: { name: "Al Hilal" }, status: { started: true, finished: false } }] }] };
  details = new Map([[7000024, detGoal(7000024, "Al Nassr", "Al Hilal", 2, 0, [G(55, true, "Cristiano Ronaldo", 1, 0)], "70'")]]);
  const env = makeEnv(BASE_ENV);
  // 2026-12-03 (wave6 K1-F01): KO seed, same as C-EVK-03 — the Auxerre
  // invariant seals a first goal on the KO card; without it run 1 holds
  // and out1[0] below crashes.
  await env.STATE.put(koSharedKey("Al Nassr", "Al Hilal", ymdOf(new Date())), "1");
  await env.STATE.put("last:" + SAUDI, iso(10));
  const m0 = posted.length;
  const out1 = await runFeed(env, false);
  check("C-MIN-03 run 1 posts the goal", posted.length - m0 === 1, JSON.stringify(out1).slice(0, 120));
  const day = new Date().toISOString().slice(0, 10);
  // 2026-12-03 (wave6 K1-F01): out[0] hygiene — a short feed records a
  // failure instead of crashing; the run-2 checks below are skipped when
  // run 1 posted nothing (their keys do not exist).
  const evK = out1.length === 1 ? "ev:" + (await sha16(evKey("goal", out1[0].message, day))) : null;
  const scoreK = goalEvKey(7000024, "2-0");
  const pdayK = [...env._store.keys()].find((k) => k.startsWith("pday:"));
  const pday1 = pdayK ? await env.STATE.get(pdayK) : null;
  if (evK) {
    await unclaim(env, evK);
    await unclaim(env, scoreK);
  }
  await env.STATE.put("last:" + SAUDI, iso(10));
  const out2 = await runFeed(env, false);
  check("C-MIN-03 run 2 posts nothing new", evK !== null && posted.length - m0 === 1, evK === null ? "run 1 posted nothing, run 2 not attempted" : JSON.stringify(out2).slice(0, 200));
  const g = await readGuardLog();
  check("C-MIN-03 run 2 logs dup_goal_min", evK !== null && g.some((x) => x.what === "dup_goal_min"), JSON.stringify(g.map((x) => x.what).slice(-8)));
  const pday2 = pdayK ? await env.STATE.get(pdayK) : null;
  // Net zero: run 2's tick reserves a day-cap slot at tick start and the dup
  // branch's capUndo releases it again, so the dup consumes no slot — the
  // count after run 2 equals the count after run 1. (An earlier draft asserted
  // a strict decrement; that misreads capUndo, which undoes THIS run's
  // reservation, not run 1's post.)
  check("C-MIN-03 run 2 capUndos the day cap (dup consumes no net slot)", evK !== null && pday2 === pday1, `pday ${pday1} -> ${pday2}`);
  check("C-MIN-03 run 2 leaves the ev: key unclaimed", evK !== null && (await env.STATE.get(evK)) === null);
  globalThis.fetch = realFetch;
}

// ---------- C-MIN-04: lost ev: claim releases the held ko:shared: keys ----------
// Pre-seed the KO's ev: text key, then run the KO: the ko:shared: key is
// claimed and then released (put then delete, absent from the store after).
// Control (no pre-seed): the same KO posts and the ko:shared: key stays held.
console.log("== C-MIN-04 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
    { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
    { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  ] }] };
  const LIVE_DET = { header: { status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } }, teams: [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }] }, content: { matchFacts: { events: { events: [] } } } };
  bundle = ALG_BUNDLE;
  details = new Map([[5989893, LIVE_DET]]);
  const ar = await toArabic(KO_CRB00, ALG);
  const day = new Date().toISOString().slice(0, 10);
  const evK = "ev:" + (await sha16(evKey("ko", ar, day)));
  {
    bsky = new Map([[ALG, [{ uri: "ko-m4", at: iso(5), text: KO_CRB00 }]]]);
    const env = makeEnv(BASE_ENV);
    await claimOnce(env, evK, 21600, "feed");
    await env.STATE.put("last:" + ALG, iso(10));
    const m0 = posted.length;
    await runFeed(env, false);
    check("C-MIN-04 pre-seeded ev: key: the KO posts nothing", posted.length - m0 === 0);
    check("C-MIN-04 pre-seeded ev: key: ko:shared: was claimed (put recorded)", env._puts.some(([k]) => k.startsWith("ko:shared:")), JSON.stringify(env._puts.map(([k]) => k).filter((k) => k.startsWith("ko:"))));
    check("C-MIN-04 pre-seeded ev: key: ko:shared: is released (absent after)", ![...env._store.keys()].some((k) => k.startsWith("ko:shared:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ko:"))));
  }
  {
    bsky = new Map([[ALG, [{ uri: "ko-m4c", at: iso(5), text: KO_CRB00 }]]]);
    const env = makeEnv(BASE_ENV);
    await unclaim(env, evK); // release the pre-seed from the block above (CLAIM_MEM is module-level)
    await env.STATE.put("last:" + ALG, iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    check("C-MIN-04 control: the KO posts", posted.length - m0 === 1, JSON.stringify(out).slice(0, 120));
    check("C-MIN-04 control: ko:shared: stays held", [...env._store.keys()].some((k) => k.startsWith("ko:shared:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ko:"))));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-KO-02 / C-KO-03: the L6132 score-suspect branch ----------
// E3 shape: a 1-0 KO on a LIVE fixture with no bot-posted goal. The branch
// logs ko_score_suspect then truth_score_mismatch (same payload, in order),
// and — only when not dry — writes the ko:drop: marker + trustDec, then
// skips the item. It writes NO fixture block.
console.log("== C-KO-02 / C-KO-03 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
    { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
  ] }] };
  const LIVE_DET = { header: { status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } }, teams: [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }] }, content: { matchFacts: { events: { events: [] } } } };
  bundle = ALG_BUNDLE;
  details = new Map([[5989893, LIVE_DET]]);
  const dropK = koDropKey(ymdOf(new Date()), "CR Belouizdad", "CS Constantine");
  const runE3 = async (dry) => {
    bsky = new Map([[ALG, [{ uri: "ko-e3-" + (dry ? "dry" : "live"), at: iso(5), text: KO_CRB10 }]]]);
    const env = makeEnv(BASE_ENV);
    await env.STATE.put("last:" + ALG, iso(10));
    const m0 = posted.length;
    await runFeed(env, dry);
    const g = await readGuardLog();
    return { env, g, posted: posted.length - m0 };
  };
  {
    const { env, g, posted: n } = await runE3(false);
    check("C-KO-02 E3 (1-0 KO, no prior goal): NOT posted", n === 0);
    const i1 = g.findIndex((x) => x.what === "ko_score_suspect");
    const i2 = g.findIndex((x) => x.what === "truth_score_mismatch");
    check("C-KO-02 ko_score_suspect is logged", i1 >= 0, JSON.stringify(g.map((x) => x.what).slice(-8)));
    check("C-KO-02 truth_score_mismatch is logged after it", i2 > i1, `suspect@${i1} mismatch@${i2}`);
    const line = g[i1];
    check("C-KO-02 the payload is [actor, fm5989893, ko=1-0]", JSON.stringify(line && line.issues) === JSON.stringify([ALG, "fm5989893", "ko=1-0"]), JSON.stringify(line && line.issues));
    check("C-KO-02 the second line carries the same payload", JSON.stringify(g[i2] && g[i2].issues) === JSON.stringify([ALG, "fm5989893", "ko=1-0"]), JSON.stringify(g[i2] && g[i2].issues));
    check("C-KO-03 the ko:drop: marker IS written (not dry)", (await env.STATE.get(dropK)) != null, dropK);
    check("C-KO-03 no fixture block is written (no blocked: put)", !env._puts.some(([k]) => k.startsWith("blocked:")), JSON.stringify(env._puts.map(([k]) => k).filter((k) => k.startsWith("blocked"))));
  }
  {
    const { env, g, posted: n } = await runE3(true);
    check("C-KO-02 dry: NOT posted", n === 0);
    check("C-KO-02 dry: ko_score_suspect still logged", g.some((x) => x.what === "ko_score_suspect"));
    check("C-KO-02 dry: truth_score_mismatch still logged", g.some((x) => x.what === "truth_score_mismatch"));
    check("C-KO-02 dry: NO ko:drop: marker written", (await env.STATE.get(dropK)) === null);
    check("C-KO-02 dry: NO trust write", ![...env._store.keys()].some((k) => k.startsWith("trust:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("trust"))));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-KO-06: first tick for saudi-pro-league.goalbot.dev posts nothing ----------
// With no last:<actor>, the first tick only sets the high-water mark.
// Control: a second run (last: set) posts.
console.log("== C-KO-06 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  bsky = new Map([[SAUDI, [
    { uri: "ko6-ko", at: iso(5), text: KO_SAU },
    { uri: "ko6-g", at: iso(5), text: "GOAL! 55' — Cristiano Ronaldo scores for Al Nassr. Al Nassr 2–0 Al Hilal. Saudi Pro League" },
  ]]]);
  // Fresh fmId 7000028 + a different goal minute (55', 2-0): EVK-03 already
  // claimed the 37' 1-0 minute/score keys in this process.
  bundle = { leagues: [{ name: "Saudi Pro League", ccode: "SAU", matches: [{ id: 7000028, home: { name: "Al Nassr" }, away: { name: "Al Hilal" }, status: { started: true, finished: false } }] }] };
  details = new Map([[7000028, detGoal(7000028, "Al Nassr", "Al Hilal", 2, 0, [G(55, true, "Cristiano Ronaldo", 1, 0)], "70'")]]);
  const env = makeEnv(BASE_ENV);
  const m0 = posted.length;
  await runFeed(env, false);
  check("C-KO-06 first tick (no last:): posts nothing", posted.length - m0 === 0);
  check("C-KO-06 first tick: the high-water mark IS set", (await env.STATE.get("last:" + SAUDI)) != null, await env.STATE.get("last:" + SAUDI));
  await env.STATE.put("last:" + SAUDI, iso(10));
  await runFeed(env, false);
  check("C-KO-06 control: second tick posts (KO and/or goal)", posted.length - m0 >= 1, String(posted.length - m0));
  globalThis.fetch = realFetch;
}

// ---------- C-INV-01: no double post — one event, one publish, four incidents ----------
// (a) Troyes FT feed+mc (fresh fmId), (b) Arsenal-Chelsea HT feed+mc,
// (c) Salah goal feed+mc, (d) Sabah HT mcPublish T+41 replay (fresh fmId).
console.log("== C-INV-01 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  // (a) Troyes FT, fresh fmId 7000014 — 3-1 variant, NOT the EVK-02 2-1 text:
  // the Buffer pub: claim is TEXT-derived, so reusing EVK-02's caption would
  // dup_block the feed post (same text, same process, 1h TTL).
  {
    const FIX = { fmId: "7000014", home: "ESTAC Troyes", away: "Paris Saint-Germain", hs: 3, as: 1, goals: [G(15, true, "Mama Baldé", 0, 0), G(60, true, "Rafiki Saïd", 1, 0), G(70, true, "Mama Baldé", 2, 0), G(75, false, "Ousmane Dembélé", 3, 0)] };
    bsky = new Map([[LIGUE1, [{ uri: "ft-a", at: iso(5), text: "🏁 FULLTIME. ESTAC Troyes 3–1 Paris Saint-Germain. Ligue 1" }]]]);
    bundle = { leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: 7000014, home: { name: "ESTAC Troyes" }, away: { name: "Paris Saint-Germain" }, status: { started: true, finished: true } }] }] };
    details = new Map([[7000014, { header: { status: { started: true, ongoing: false, finished: true, cancelled: false, liveTime: { short: "FT", long: "" } }, teams: [{ name: "ESTAC Troyes", score: 3 }, { name: "Paris Saint-Germain", score: 1 }] }, content: { matchFacts: { events: { events: [...FIX.goals].reverse() } } } }]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await seedGoalMarkers(env, "7000014", FIX);
    await env.STATE.put("last:" + LIGUE1, iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    // 2026-12-03 (wave6 K1-F01): out[0] hygiene — a short feed records a
    // failure, never crashes the file.
    const r = out.length === 1 ? await mcPublish(env, out[0].message, "ft", true, { id: "fm7000014" }, "mcft:7000014", false, { home: "تروا", away: "باريس سان جيرمان", homeEn: "ESTAC Troyes", awayEn: "Paris Saint-Germain", hs: 3, as: 1, lgEn: "Ligue 1" }) : null;
    check("C-INV-01(a) Troyes FT: feed+mc publishes exactly once", posted.length - m0 === 1 && r === false, `posts=${posted.length - m0} mc=${r}`);
  }
  // (b) Arsenal-Chelsea HT feed+mc (2-1 variant: EVK-05's control already
  // claimed the 1-1 text key in this process).
  {
    const FIX = { fmId: "7000015", home: "Arsenal", away: "Chelsea", hs: 2, as: 1, goals: [G(20, true, "Bukayo Saka", 0, 0), G(35, true, "Martin Odegaard", 1, 0), G(40, false, "Cole Palmer", 2, 0)] };
    bsky = new Map([["epl.goalbot.dev", [{ uri: "ht-b", at: iso(5), text: "⏸️ HALFTIME. Arsenal 2–1 Chelsea. English Premier League" }]]]);
    bundle = { leagues: [{ name: "English Premier League", ccode: "ENG", matches: [{ id: 7000015, home: { name: "Arsenal" }, away: { name: "Chelsea" }, status: { started: true, finished: false } }] }] };
    details = new Map([[7000015, detGoal(7000015, "Arsenal", "Chelsea", 2, 1, FIX.goals, "HT")]]);
    const env = makeEnv(BASE_ENV);
    await seedMcDay(env, FIX);
    await seedGoalMarkers(env, "7000015", FIX);
    await env.STATE.put("last:epl.goalbot.dev", iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    // 2026-12-03 (wave6 K1-F01): out[0] hygiene, same as (a).
    const r = out.length === 1 ? await mcPublish(env, out[0].message, "ht", true, { id: "fm7000015" }, "mcht:7000015", false, { home: "أرسنال", away: "تشيلسي", homeEn: "Arsenal", awayEn: "Chelsea", hs: 2, as: 1, lgEn: "English Premier League" }) : null;
    check("C-INV-01(b) Arsenal-Chelsea HT: feed+mc publishes exactly once", posted.length - m0 === 1 && r === false, `posts=${posted.length - m0} mc=${r}`);
  }
  // (c) Salah goal feed+mc (45' 2-0: MIN-01's EV_DEDUPE run already claimed
  // the 10' 1-0 text key in this process).
  {
    const GOAL_SALAH = "GOAL! 45' — Mohamed Salah scores for Liverpool. Liverpool 2–0 Brentford. English Premier League";
    bsky = new Map([["epl.goalbot.dev", [{ uri: "g-c", at: iso(5), text: GOAL_SALAH }]]]);
    bundle = { leagues: [{ name: "English Premier League", ccode: "ENG", matches: [{ id: 7000016, home: { name: "Liverpool" }, away: { name: "Brentford" }, status: { started: true, finished: false } }] }] };
    details = new Map([[7000016, detGoal(7000016, "Liverpool", "Brentford", 2, 0, [G(45, true, "Mohamed Salah", 1, 0)], "60'")]]);
    const env = makeEnv(BASE_ENV);
    // 2026-12-03 (wave6 K1-F01): KO seed, same as C-EVK-03 — a lone goal
    // holds on the Auxerre invariant without it.
    await env.STATE.put(koSharedKey("Liverpool", "Brentford", ymdOf(new Date())), "1");
    await env.STATE.put("last:epl.goalbot.dev", iso(10));
    const m0 = posted.length;
    const out = await runFeed(env, false);
    // 2026-12-03 (wave6 K1-F01): out[0] hygiene, same as (a).
    const r = out.length === 1 ? await mcPublish(env, out[0].message, "goal", true, { id: "fm7000016" }, "mcgoal:7000016", false, { home: "ليفربول", away: "برينتفورد", homeEn: "Liverpool", awayEn: "Brentford", hs: 2, as: 0, lgEn: "English Premier League" }, "2-0", "45") : null;
    check("C-INV-01(c) Salah goal: feed+mc publishes exactly once", posted.length - m0 === 1 && r === false, `posts=${posted.length - m0} mc=${r}`);
  }
  // (d) Sabah HT mcPublish T+41 replay, fresh fmId.
  {
    bufferMode = "500";
    setDoQPct(0);
    const T0 = Date.parse("2026-11-25T18:32:32Z");
    const env = makeEnv(BASE_ENV); env.QUOTA = makeDo().QUOTA;
    Date.now = () => T0;
    try {
      const m0 = makeCalls;
      const r1 = await mcPublish(env, HT_SABAH, "ht", true, { id: "fm9100031" }, "mcht:9100031", false, { ...CARD_SABAH });
      Date.now = () => T0 + 41 * 60000;
      const r2 = await mcPublish(env, HT_SABAH, "ht", true, { id: "fm9100031" }, "mcht:9100031", false, { ...CARD_SABAH });
      check("C-INV-01(d) Sabah HT: T0 + T+41 re-attempt publishes exactly once", r1 === true && r2 === false && makeCalls - m0 === 1, `r1=${r1} r2=${r2} make+${makeCalls - m0}`);
    } finally { Date.now = realNow; }
  }
  globalThis.fetch = realFetch;
}

// ---------- C-INV-02: no dropped real goal — mustCover still posts after a KO drop ----------
// The E3 KO writes the ko:drop: marker and NO block; mcPublish for the same
// fixture's goal then posts, and isBlocked reports false for the fixture.
console.log("== C-INV-02 ==");
{
  const { isBlocked } = await import("../worker.js");
  stubRunFetch();
  bufferMode = "ok";
  const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
    { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
  ] }] };
  const LIVE_DET = { header: { status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } }, teams: [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }] }, content: { matchFacts: { events: { events: [] } } } };
  bundle = ALG_BUNDLE;
  details = new Map([[5989893, LIVE_DET]]);
  const env = makeEnv(BASE_ENV);
  bsky = new Map([[ALG, [{ uri: "ko-inv2", at: iso(5), text: KO_CRB10 }]]]);
  await env.STATE.put("last:" + ALG, iso(10));
  const m0 = posted.length;
  await runFeed(env, false);
  check("C-INV-02 the suspect KO itself does not post", posted.length - m0 === 0);
  check("C-INV-02 the fixture is NOT blocked after the KO drop", (await isBlocked(env, { fmId: 5989893, day: ymdOf(new Date()) })) === false);
  const GOAL_CRB_AR = "⚽ هدف!\n\n🔸 شباب بلوزداد: 1\n🔸 شباب قسنطينة: 0\n\n🏆 الدوري الجزائري\n\n#الدوري_الجزائري #شباب_بلوزداد #شباب_قسنطينة #مع_قهوة_سبور";
  const r = await mcPublish(env, GOAL_CRB_AR, "goal", true, { id: "fm5989893" }, "mcgoal:5989893", false, { home: "شباب بلوزداد", away: "شباب قسنطينة", homeEn: "CR Belouizdad", awayEn: "CS Constantine", hs: 1, as: 0, lgEn: "Ligue 1" }, "1-0", "32");
  check("C-INV-02 mustCover still posts the fixture's verified goal after the KO drop", r === true, String(r));
  globalThis.fetch = realFetch;
}

// ---------- C-INV-03: event-day keys — the midnight-crossing replay posts once ----------
// The Ronaldo goal is indexedAt 23:50 day D. Run at 23:55 (posts) and again
// at 00:10 day D+1 (same indexedAt): the dedupe key still uses the EVENT day,
// so the second run is a dup. Total publishes: exactly 1.
console.log("== C-INV-03 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  bsky = new Map([[LIGUE1, [{ uri: "g-inv3", at: "2026-11-30T23:50:00.000Z", text: "GOAL! 23' — Ousmane Dembele scores for Paris Saint-Germain. Paris Saint-Germain 1–0 Marseille. Ligue 1" }]]]);
  // Full team name (not "PSG"): teamKey("PSG") is "psg", which never matches
  // the bundle's "paris saint germain" — the short name drops at the truth
  // gate (truth_absent, U1-no-match) and run 1 posts nothing.
  // Dembélé 23' (fm 7000025): MIN-01's dry run used the same goal but dry
  // claims nothing, and the event day differs (30 Nov vs 1 Dec) so the
  // minute/text keys are fresh.
  bundle = { leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: 7000025, home: { name: "Paris Saint-Germain" }, away: { name: "Marseille" }, status: { started: true, finished: false } }] }] };
  details = new Map([[7000025, detGoal(7000025, "Paris Saint-Germain", "Marseille", 1, 0, [G(23, true, "Ousmane Dembele", 0, 0)], "40'")]]);
  const env = makeEnv(BASE_ENV);
  // 2026-12-03 (wave6 K1-F01): KO seed, same as C-EVK-03 — a lone goal
  // holds on the Auxerre invariant without it. The day is the EVENT day
  // (20261130, from indexedAt), not the wall-clock day: the seal gate keys
  // on the item's indexedAt, and run 2 happens after midnight.
  await env.STATE.put(koSharedKey("Paris Saint-Germain", "Marseille", "20261130"), "1");
  const m0 = posted.length;
  Date.now = () => Date.parse("2026-11-30T23:55:00Z");
  try {
    await env.STATE.put("last:" + LIGUE1, "2026-11-30T23:40:00.000Z");
    await runFeed(env, false);
  } finally { Date.now = realNow; }
  check("C-INV-03 run at 23:55 posts the goal", posted.length - m0 === 1);
  Date.now = () => Date.parse("2026-12-01T00:10:00Z");
  try {
    await env.STATE.put("last:" + LIGUE1, "2026-11-30T23:40:00.000Z");
    await runFeed(env, false);
  } finally { Date.now = realNow; }
  check("C-INV-03 run at 00:10 next day posts nothing new (event-day key still held)", posted.length - m0 === 1, String(posted.length - m0));
  globalThis.fetch = realFetch;
}

// ---------- C-INV-05 (behavioural): the outage bound, as a decision table ----------
// tickOutage(ageMs, holder, lastHolder): outage iff age > 90 s, or the same
// non-"unknown" holder skipped on the previous tick. The exact bound
// statement (OPEN-27, the truncated L7311 sentence) is still owed to the
// trio/owner; the static pin of the fail-open comment is in the static file.
console.log("== C-INV-05 (behavioural) ==");
{
  check("C-INV-05 age 91 s (> 90 s TTL) -> outage", tickOutage(91000, "h1", "h2") === true);
  check("C-INV-05 age 89 s -> no outage", tickOutage(89000, "h1", "h2") === false);
  check("C-INV-05 age exactly 90 s -> no outage (bound is >)", tickOutage(90000, "h1", "h2") === false);
  check("C-INV-05 same holder skipped twice -> outage", tickOutage(1000, "h1", "h1") === true);
  check("C-INV-05 different holder -> no outage", tickOutage(1000, "h1", "h2") === false);
  check("C-INV-05 'unknown' holder never triggers by repeat", tickOutage(1000, "unknown", "unknown") === false);
  check("C-INV-05 null age + same holder -> outage (repeat rule)", tickOutage(null, "h1", "h1") === true);
  check("C-INV-05 null age + different holder -> no outage", tickOutage(null, "h1", "h2") === false);
}

Date.now = realNow;
globalThis.fetch = realFetch;
console.log(`\ntest-contract-remainder-a-2026-12-01: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
