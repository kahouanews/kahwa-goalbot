// test-t2day-state-guard-2026-11-30.mjs — g123: t2Day must never throw on a
// STATE read/write error (live L12376/L12395 at a0d04e03).
//
// Proven on verbatim live bytes (proof in the g123 work dir): with a throwing
// STATE, t2Day REJECTED instead of returning null / the fetched events. Every
// caller treats null as "re-fetch / skip this league" (`if (!evT) { skip;
// continue; }`), but a throw aborts the whole table2Tick — its outer block
// is try/finally with NO catch (live L12677/L12762) — so one bad cache read
// kills the standings tick for EVERY league that tick, and the tick's out[]
// is discarded (cron logs table2_throw only).
//
// The two concrete throw paths:
//  1. Wrapped (production) env, corrupt cached t2sb value: wrapState.get
//     runs parse() = JSON.parse on the cached string (live L6600), which
//     THROWS SyntaxError. Only t2Day writes t2sb keys, but a truncated /
//     hand-written value reaches the same line.
//  2. Unwrapped env (raw KV STATE — tests, STORE_DO=false, no QUOTA):
//     kv.get / kv.put throw directly on a KV error.
//
// Fix (same guard as fmCupLeg's put, 10 lines above the range): the cache
// read treats an error as a MISS, the cache write is best-effort.
//
// Run: node test-t2day-state-guard-2026-11-30.mjs  (exit 1 on any FAIL)
// Offline: FotMob is stubbed; no live network.
import { t2Day, wrapState } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

// ---------- stubbed FotMob day bundle (one finished Arsenal-Chelsea) ----------
const BUNDLE = { leagues: [{ ccode: "ENG", name: "Premier League", matches: [{ id: 1234567,
  status: { utcTime: "2026-11-30T19:00:00Z", finished: true, started: true },
  home: { id: 11, name: "Arsenal", score: 2 }, away: { id: 22, name: "Chelsea", score: 1 } }] }] };
let fetchN = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  fetchN++;
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches?date=20261130")) return new Response(JSON.stringify(BUNDLE), { status: 200 });
  if (u.includes("fotmob.com/api/data/matches?date=20261129")) return new Response(JSON.stringify({ leagues: [] }), { status: 200 });
  return new Response("{}", { status: 404 });
};

// ---------- mock Durable Object (B1 harness shape, minimal ops) ----------
// doStore: shared Map, keys already "kc:..." shaped — lets two wrapped envs
// share one DO, like two ticks hitting the same store.
function makeWrappedEnv(doStore = new Map()) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const handle = async (b) => {
    if (b.op === "kc_mget") {
      const m = {};
      for (const k of (b.keys || []).slice(0, 128)) { const e = doStore.get("kc:" + k); if (e && (!e.e || e.e > Date.now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; }
      return { ok: true, m };
    }
    if (b.op === "kc_put") { doStore.set("kc:" + b.k, { v: String(b.v), e: b.ttl ? Date.now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) doStore.set("kc:" + it.k, { v: String(it.v), e: it.ttl ? Date.now() + it.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_del") { doStore.set("kc:" + b.k, { tomb: 1, e: Date.now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), lvl: 0, pct: { q: 0 } };
    return { ok: true };
  };
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  const QUOTA = { idFromName: (_n) => "page", get: (_id) => stub };
  return wrapState({ QUOTA_KEY: "test", KV_BUDGET: "false", ENABLED: "true", STATE, QUOTA });
}

async function run() {
  // Case 1 — corrupt cached t2sb value in the DO (real production path):
  // wrapState.get throws SyntaxError inside; t2Day must re-fetch, not throw.
  {
    const doStore = new Map([["kc:t2sb:eng.1:20261130", { v: "{corrupt", e: 0 }]]);
    const env = makeWrappedEnv(doStore);
    fetchN = 0;
    let ev, threw = null;
    try { ev = await t2Day(env, "eng.1", "20261130", 900); } catch (e) { threw = e; }
    check("corrupt DO cache: t2Day does not throw", !threw, threw && threw.message);
    check("corrupt DO cache: returns the fresh FotMob events", Array.isArray(ev) && ev.length === 1 && ev[0].home === "Arsenal" && ev[0].done === true, JSON.stringify(ev));
    check("corrupt DO cache: re-fetched FotMob (miss, not stale hit)", fetchN > 0, "fetchN=" + fetchN);
    // Cache healed: a fresh wrapped env on the same DO serves from cache.
    const env2 = makeWrappedEnv(doStore);
    fetchN = 0;
    let ev2, threw2 = null;
    try { ev2 = await t2Day(env2, "eng.1", "20261130", 900); } catch (e) { threw2 = e; }
    check("corrupt DO cache: healed value served from cache (no re-fetch)", !threw2 && Array.isArray(ev2) && ev2.length === 1 && fetchN === 0, (threw2 && threw2.message) || "fetchN=" + fetchN);
  }

  // Case 2 — unwrapped env, STATE.get throws: must fall through to FotMob.
  {
    const env = { STATE: { get: async () => { throw new Error("KV down (test)"); }, put: async () => {} } };
    let ev, threw = null;
    try { ev = await t2Day(env, "eng.1", "20261130", 900); } catch (e) { threw = e; }
    check("throwing STATE.get: t2Day does not throw", !threw, threw && threw.message);
    check("throwing STATE.get: returns the FotMob events", Array.isArray(ev) && ev.length === 1 && ev[0].away === "Chelsea", JSON.stringify(ev));
  }

  // Case 3 — unwrapped env, STATE.put throws: fetched events must still return.
  {
    const env = { STATE: { get: async () => null, put: async () => { throw new Error("KV put down (test)"); } } };
    let ev, threw = null;
    try { ev = await t2Day(env, "eng.1", "20261130", 900); } catch (e) { threw = e; }
    check("throwing STATE.put: t2Day does not throw", !threw, threw && threw.message);
    check("throwing STATE.put: returns the fetched events", Array.isArray(ev) && ev.length === 1 && ev[0].done === true, JSON.stringify(ev));
  }

  // Case 4 — control: healthy wrapped env returns events and caches them.
  {
    const env = makeWrappedEnv();
    fetchN = 0;
    const ev = await t2Day(env, "eng.1", "20261130", 900);
    check("control: returns the FotMob events", Array.isArray(ev) && ev.length === 1, JSON.stringify(ev));
    const cached = await env.STATE.get("t2sb:eng.1:20261130", "json");
    check("control: done day cached", Array.isArray(cached) && cached.length === 1, JSON.stringify(cached));
  }

  globalThis.fetch = realFetch;
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}
run();
