// test-u3-do-side-count-2026-12-06.mjs — U-3 (audit item, 6 Dec 2026): DO-side request counting.
// The worker-side self-count (KV_STATS.q, flushed at most once per 5 min per isolate) under-reads
// true Durable Objects usage by ~1/3 (live 6 Dec: self-count 25,338 vs GraphQL 37,519 = 67.5%)
// because isolate eviction kills the unflushed delta — so the 70% watchdog alert would fire only
// when true usage is already ~106%. Fix: QuotaDO.fetch counts every request it serves, by op,
// in instance memory + persisted to DO storage (doq:<UTC date>) every 50 requests (countStore/wc:
// pattern); kc_stats returns qDo / pct.qDo / ops; doLvl() prefers pct.qDo (fallback pct.q).
// Format: column-0 `PASS — name` / `FAIL — name` (run_suite2.sh counts them).
// Run: node test-u3-do-side-count-2026-12-06.mjs
import {
  QuotaDO, KV_LIMITS, kvFlushInner, getDoQPct, setKvStats,
  resetKvFlushAt, resetKvLevel,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name, extra); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const today = () => new Date().toISOString().slice(0, 10);

// Fake DO storage: Map-backed, exposes the map so the test can read persisted rows.
// Values are JSON-cloned on put/get, like real DO storage (which serializes) — without this,
// the persisted doq row would alias the live ops object and later increments would rewrite it.
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const memStore = (seed = []) => {
  const m = new Map(seed.map(([k, v]) => [k, clone(v)]));
  return {
    m,
    get: async (k) => Array.isArray(k) // batch get (real DO storage returns a Map of found keys)
      ? new Map(k.filter((key) => m.has(key)).map((key) => [key, clone(m.get(key))]))
      : (m.has(k) ? clone(m.get(k)) : null),
    put: async (k, v) => { m.set(k, clone(v)); },
    delete: async (k) => { m.delete(k); },
    list: async () => [],
  };
};
const doCall = async (q, body) => (await q.fetch(new Request("https://quota/", { method: "POST", body: JSON.stringify(body) }))).json();

// ---------- A. kc_stats carries the exact DO-side totals; legacy fields intact ----------
{
  const st = memStore(), q = new QuotaDO({ storage: st });
  await doCall(q, { op: "kc_put", k: "a", v: "1" });
  await doCall(q, { op: "kc_put", k: "b", v: "2" });
  await doCall(q, { op: "kc_mget", keys: ["a"] });
  const s = await doCall(q, { op: "kc_stats" });
  check("A1 qDo counts every request served (3 + the stats call itself)", s.qDo === 4, JSON.stringify(s.qDo));
  check("A2 pct.qDo is qDo as % of the 100k cap", s.pct && s.pct.qDo === Math.round(100 * 4 / KV_LIMITS.q), JSON.stringify(s.pct));
  check("A3 ops breaks down by op and sums to qDo", eq(s.ops, { kc_put: 2, kc_mget: 1, kc_stats: 1 }) && Object.values(s.ops).reduce((a, x) => a + x, 0) === s.qDo, JSON.stringify(s.ops));
  check("A4 legacy fields untouched (pct.q still a number, tot/lvl present)", typeof s.pct.q === "number" && s.tot && typeof s.lvl === "number", JSON.stringify({ q: s.pct.q, lvl: s.lvl }));
}

// ---------- B. Mixed ops (quota / wc / story-plan / kc) all counted ----------
{
  const st = memStore(), q = new QuotaDO({ storage: st });
  await doCall(q, { op: "status", kind: "story", prefix: "q24:" });
  await doCall(q, { op: "wc" });
  await doCall(q, { op: "sp_status" });
  await doCall(q, { op: "kc_mget", keys: [] });
  const s = await doCall(q, { op: "kc_stats" });
  check("B1 every op family counted by name", eq(s.ops, { status: 1, wc: 1, sp_status: 1, kc_mget: 1, kc_stats: 1 }), JSON.stringify(s.ops));
  check("B2 qDo is the total across families", s.qDo === 5, JSON.stringify(s.qDo));
}

// ---------- C. Persist cadence: no row before 50, exact row at 50 ----------
{
  const st = memStore(), q = new QuotaDO({ storage: st });
  for (let i = 0; i < 49; i++) await doCall(q, { op: "kc_stats" });
  check("C1 no doq row persisted before 50 requests", st.m.get("doq:" + today()) === undefined, JSON.stringify([...st.m.keys()]));
  const s50 = await doCall(q, { op: "kc_stats" });
  const row = st.m.get("doq:" + today());
  check("C2 doq row persisted at exactly 50 requests", s50.qDo === 50 && row && row.n === 50 && row.ops && row.ops.kc_stats === 50, JSON.stringify(row));
}

// ---------- D. THE eviction proof: count survives a dropped DO instance ----------
// Old path failure mode: KV_STATS lived in isolate memory; eviction killed the unflushed delta
// (live: self-count 25,338 vs true 37,519). New path: the DO-side counter persists every 50,
// so a dropped instance loses at most the <50 unflushed tail.
{
  const st = memStore(), qA = new QuotaDO({ storage: st });
  for (let i = 0; i < 120; i++) await doCall(qA, { op: "kc_stats" });
  const rowBefore = st.m.get("doq:" + today());
  check("D1 120 requests persist the last 50-boundary (n=100)", rowBefore && rowBefore.n === 100, JSON.stringify(rowBefore));
  // Simulate isolate eviction: drop instance A, fresh instance B on the SAME storage.
  const qB = new QuotaDO({ storage: st });
  for (let i = 0; i < 5; i++) await doCall(qB, { op: "kc_stats" });
  const s = await doCall(qB, { op: "kc_stats" });
  check("D2 count survives eviction: persisted 100 + 6 new = 106 (loss 20 < 50 bound)", s.qDo === 106, JSON.stringify(s.qDo));
  check("D3 ops breakdown survives eviction too", s.ops && s.ops.kc_stats === 106, JSON.stringify(s.ops));
  check("D4 legacy self-count still reports 0 here (the old signal would have said 0)", s.pct.q === 0, JSON.stringify(s.pct.q));
}

// ---------- E. A row from another UTC day is ignored (day rollover) ----------
{
  const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const st = memStore([[("doq:" + y), { n: 9999, ops: { kc_stats: 9999 } }]]);
  const q = new QuotaDO({ storage: st });
  const s = await doCall(q, { op: "kc_stats" });
  check("E1 yesterday's row does not leak into today's count", s.qDo === 1, JSON.stringify(s.qDo));
  check("E2 yesterday's row left untouched", st.m.get("doq:" + y).n === 9999, JSON.stringify(st.m.get("doq:" + y)));
}

// ---------- F. Worker side prefers pct.qDo, falls back to pct.q ----------
// Fake STATE + QUOTA stub (pattern from test-guardflush-write-then-splice-h4.mjs).
{
  const fakeState = () => {
    const m = new Map();
    return {
      get: async (k) => (m.has(k) ? m.get(k) : null),
      put: async (k, v) => { m.set(k, String(v)); },
      delete: async (k) => { m.delete(k); },
      putBatched: async (k, v) => { m.set(k, String(v)); },
      flushBatched: async () => {},
    };
  };
  const fakeQuota = (reply) => ({
    idFromName: () => "page",
    get: () => ({ fetch: async () => ({ json: async () => reply }) }),
  });
  const noD1 = (st, q) => ({ STATE: st, QUOTA: q });
  const resetAll = () => { resetKvFlushAt(); setKvStats({}); resetKvLevel(); };

  resetAll();
  setKvStats({ q: 5 }); // non-empty delta so kvFlushInner reaches the kc_stats call
  await kvFlushInner(noD1(fakeState(), fakeQuota({ ok: true, lvl: 0, day: "", pct: { q: 10, qDo: 80 } })));
  check("F1 doLvl signal prefers exact pct.qDo (80) over self-counted pct.q (10)", getDoQPct() === 80, String(getDoQPct()));

  resetAll();
  setKvStats({ q: 5 });
  await kvFlushInner(noD1(fakeState(), fakeQuota({ ok: true, lvl: 0, day: "", pct: { q: 42 } })));
  check("F2 fallback: reply without qDo still uses pct.q (42)", getDoQPct() === 42, String(getDoQPct()));
  resetAll();
}

console.log(`u3-do-side-count: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
