// test-perfile-g103-goal-throw-2026-11-30.mjs — per-file fix wave, goalbot part 103
// (mustCoverTick goals loop, live L10604–L10676 @ a0d04e03).
//
// G103-F1 (B, LIVE, node-proved on verbatim live bytes): the goal-iteration
// catch (live L10643) swallowed every throw silently — no guardLog, no out[]
// entry. A KV/DO read failure at the raw `env.STATE.get(key)` check (L10558,
// no try of its own) or a dayCap/capUndo throw inside mcPublish dropped a
// live goal with zero trace: logTickSkips only logs out entries, and the goal
// never got one. Same defect class the FT branch fixed 2026-11-26
// (mc_ft_throw, missing Brugge FT); the goal loop never got it.
// Fix (mirror of the FT fix): catch (e) -> mcHtPendingGoal = true (unchanged,
// fail-closed) + guardLog "mc_goal_throw" + out entry {kind:"goal",
// skip:"goal-throw"}; "goal-throw" added to TICK_SKIP_LOG so logTickSkips
// surfaces it, like "ft-throw". min/player are block-scoped inside the try,
// so the log/entry carry fmId + the error only, like ft-throw.
// Proof (pre-fix, proof-g103-f1.mjs): throw run -> out[] empty, 0 posts, 0
// guard rows; control run -> goal posts. Post-fix this file: throw run ->
// 1 goal-throw entry + 1 mc_goal_throw row, 0 posts; control -> posts.
//
// Harness copied from test-sadd-goal-fix-2026-11-24.mjs (same mock DO/fetch).
// Run: node test-perfile-g103-goal-throw-2026-11-30.mjs
import { mustCoverTick, guardFlush, wrapState } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv(vars = {}, throwOnMcgoal = false) {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => {
      if (throwOnMcgoal && String(k).startsWith("mcgoal:")) throw new Error("KV read boom");
      const v = store.has(k) ? store.get(k) : null;
      if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "", limit = 1000 } = {}) => [...store.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit),
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true" };
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const seedMcDay = async (env, fmId, lg) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fmId, fmId, lg }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};
function makeDo() {
  const st = new Map(); const K = (k) => "kc:" + k; const now = () => Date.now();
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

const DAW30 = { type: "Goal", time: 30, timeStr: "30", isHome: true, isGoal: true, player: { name: "Salem Al-Dawsari" }, homeScore: 0, awayScore: 0 };
const MAL13 = { type: "Goal", time: 13, timeStr: "13", isHome: true, isGoal: true, player: { name: "Malcom" }, homeScore: 0, awayScore: 0 };
const detFor = (events, clockShort, hs, as, home = "Al Hilal", away = "Al Ittihad") => ({
  header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: clockShort, long: clockShort } }, teams: [{ name: home, score: hs }, { name: away, score: as }] },
  content: { matchFacts: { events: { events } } },
});
const posted = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=6050200")) return { ok: true, json: async () => detFor([DAW30], "31'", 1, 0) };
  if (u.includes("matchDetails?matchId=6050108")) return { ok: true, json: async () => detFor([MAL13], "14'", 1, 0) };
  if (u.includes("matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) return { ok: true, json: async () => ({ feed: [] }) };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

// --- THROW RUN: STATE.get(mcgoal:*) throws (KV read failure at live L10558) ---
// Post-fix the goal must surface as {kind:"goal", skip:"goal-throw"} + a
// mc_goal_throw guard row, and still not post. (Pre-fix: no out entry, no row.)
console.log("== throw run (6050200, Dawsari 30', clock 31') ==");
{
  const env = makeEnv(BASE_ENV, true);
  await seedMcDay(env, "6050200", "sau.1");
  const mark0 = posted.length;
  const out = await mustCoverTick(env);
  const mine = out.filter((o) => String(o.fmId) === "6050200");
  check("T1 throw surfaces as one goal-throw out entry", mine.length === 1 && mine[0].kind === "goal" && mine[0].skip === "goal-throw", JSON.stringify(mine));
  check("T2 goal still does NOT post on a throw", posted.length - mark0 === 0);
  const log = await readGuardLog();
  check("T3 guard log carries the mc_goal_throw row", log.some((r) => JSON.stringify(r).includes("mc_goal_throw")), JSON.stringify(log.filter((r) => JSON.stringify(r).includes("throw"))).slice(0, 400));
}

// --- CONTROL RUN: same shape, healthy STATE — the goal posts, no throw entry ---
console.log("== control run (6050108, Malcom 13', clock 14') ==");
{
  const env = makeEnv(BASE_ENV, false);
  await seedMcDay(env, "6050108", "sau.1");
  const mark0 = posted.length;
  const out = await mustCoverTick(env);
  const mine = out.filter((o) => String(o.fmId) === "6050108");
  check("C1 healthy run posts the goal", posted.length - mark0 === 1 && mine.some((o) => o.kind === "goal" && o.posted === true), JSON.stringify(mine));
  check("C2 healthy run has no goal-throw entry", !mine.some((o) => o.skip === "goal-throw"), JSON.stringify(mine));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
