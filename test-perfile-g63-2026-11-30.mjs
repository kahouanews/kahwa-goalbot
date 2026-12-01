// test-perfile-g63-2026-11-30.mjs — per-file g63-resume regression test.
// F1 (P0, Opus qdelta P0-1): luh:/lucnt:/lgmiss: are diagnostics, not state.
// Under a DO outage they must live in isolate memory only (KVB_MEM) and never
// burn the durable KV-write budget that an ev: claim needs. The KVB_CRIT half
// of this fix already landed in H-3 (46813f2); this file pins the KVB_MEM half.
// F2: kvPut/kvDel set the KVRC isolate cache BEFORE the write/delete outcome,
// so a throttled, budget-denied or failed put/delete read back as if it had
// landed (phantom). The cache-set now runs only after the write/delete lands.
// Run: node test-perfile-g63-2026-11-30.mjs (exit 1 on any FAIL)
import { wrapState, kvbReset, kvCacheClear, resetKvLevel, getKvLvl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

function fakeEnv(seeds = {}, kvBehavior = {}) {
  const store = new Map(Object.entries(seeds));
  const puts = [], dels = [], gets = [];
  const STATE = {
    get: async (k) => { gets.push(k); return store.has(k) ? store.get(k) : null; },
    put: async (k, v, o) => {
      // kvbAllow's durable-counter reserve (kvbw:) must succeed or kvPut
      // returns before ever reaching kv.put (and kvErr); only the key under
      // test throws.
      if (kvBehavior.putThrow && !k.startsWith("kvbw:")) throw new Error(kvBehavior.putThrow);
      puts.push({ k, v: String(v), o }); store.set(k, String(v));
    },
    delete: async (k) => {
      if (kvBehavior.delThrow) throw new Error(kvBehavior.delThrow);
      dels.push(k); store.delete(k);
    },
    list: async () => ({ keys: [], list_complete: true }),
  };
  // DO down: every quotaDO fetch throws.
  const QUOTA = { idFromName: () => ({}), get: () => ({ fetch: async () => { throw new Error("do down"); } }) };
  return { STATE, QUOTA, store, puts, dels, gets };
}
const resetAll = () => { kvbReset(); kvCacheClear(); resetKvLevel(); };
const rawPutsFor = (env, prefix) => env.puts.filter((p) => p.k.startsWith(prefix));

// ---------- F1: diagnostics under DO-down are memory-only ----------
{
  resetAll();
  const env = fakeEnv();
  const w1 = wrapState(env);
  const rLuh = await w1.STATE.put("luh:fx1", JSON.stringify({ n: 1 }), { expirationTtl: 21600 });
  const rCnt = await w1.STATE.put("lucnt:2026-11-30:standard", "1", { expirationTtl: 172800 });
  const rMis = await w1.STATE.put("lgmiss:2026-11-30:uefa.europa", "1", { expirationTtl: 86400 });
  check("F1a. DO-down luh: put reaches NO raw KV", rawPutsFor(env, "luh:").length === 0, `raw luh puts=${rawPutsFor(env, "luh:").length}`);
  check("F1b. DO-down lucnt: put reaches NO raw KV", rawPutsFor(env, "lucnt:").length === 0, `raw lucnt puts=${rawPutsFor(env, "lucnt:").length}`);
  check("F1c. DO-down lgmiss: put reaches NO raw KV", rawPutsFor(env, "lgmiss:").length === 0, `raw lgmiss puts=${rawPutsFor(env, "lgmiss:").length}`);
  check("F1d. DO-down diagnostic puts report not-durable (false)", rLuh === false && rCnt === false && rMis === false, `returns=${rLuh}/${rCnt}/${rMis}`);
  // Same-isolate fresh wrapper still sees the value via DMEM (evidence, not state).
  const w2 = wrapState(env);
  const v = await w2.STATE.get("luh:fx1");
  check("F1e. fresh wrapper still reads luh: via DMEM", v === JSON.stringify({ n: 1 }), `got=${JSON.stringify(v)}`);
  // Control: a critical ev: claim still lands in raw KV under the same outage.
  const rEv = await w1.STATE.put("ev:fx1:goal", "1", { expirationTtl: 3600 });
  check("F1f. control: DO-down ev: put DOES reach raw KV", rawPutsFor(env, "ev:").length === 1 && rEv === true, `raw ev puts=${rawPutsFor(env, "ev:").length} ret=${rEv}`);
}

// ---------- F2a: failed kvPut (generic KV error) must not phantom ----------
{
  resetAll();
  const env = fakeEnv({ bskip: "old" }, { putThrow: "kv boom" });
  const w1 = wrapState(env);
  const r = await w1.STATE.put("bskip", "new");
  check("F2a-1. failed bskip put reports false", r === false, `ret=${r}`);
  const w2 = wrapState(env);
  const v = await w2.STATE.get("bskip");
  check("F2a-2. fresh wrapper reads OLD bskip (no phantom)", v === "old", `got=${JSON.stringify(v)}`);
}

// ---------- F2b: throttled kvPut at level 2 must not phantom ----------
// Force KV_LVL=2 via a sacrificial limit-error put on zskip (kvErr sets L2);
// the zskip KVRC entry is a separate key and cannot affect the bskip read.
{
  resetAll();
  const env = fakeEnv({ bskip: "old" }, { putThrow: "KV put() limit exceeded for the day." });
  const w0 = wrapState(env);
  await w0.STATE.put("zskip", "x"); // throws limit error -> KV_LVL=2
  check("F2b-0. premise: level forced to 2", getKvLvl() === 2, `lvl=${getKvLvl()}`);
  const r = await w0.STATE.put("bskip", "new2");
  check("F2b-1. level-2 bskip put reports false", r === false, `ret=${r}`);
  resetKvLevel(); // drop the level so the fresh read can reach raw KV (KVRC survives)
  const w2 = wrapState(env);
  const v = await w2.STATE.get("bskip");
  check("F2b-2. fresh wrapper reads OLD bskip after throttled put (no phantom)", v === "old", `got=${JSON.stringify(v)}`);
}

// ---------- F2c: failed kvDel must not phantom a deletion ----------
{
  resetAll();
  const env = fakeEnv({ bskip: "old" }, { delThrow: "kv boom" });
  const w1 = wrapState(env);
  await w1.STATE.delete("bskip"); // kvDel: delete throws -> must not cache null
  const w2 = wrapState(env);
  const v = await w2.STATE.get("bskip");
  check("F2c. fresh wrapper still reads bskip after failed delete (no phantom null)", v === "old", `got=${JSON.stringify(v)}`);
}

// ---------- F2d: level-2 delete (early return) must not phantom ----------
{
  resetAll();
  const env = fakeEnv({ bskip: "old" }, { putThrow: "KV put() limit exceeded for the day." });
  const w0 = wrapState(env);
  await w0.STATE.put("zskip", "x"); // force L2
  check("F2d-0. premise: level forced to 2", getKvLvl() === 2, `lvl=${getKvLvl()}`);
  await w0.STATE.delete("bskip"); // kvDel returns early at L2, delete never happens
  resetKvLevel();
  const w2 = wrapState(env);
  const v = await w2.STATE.get("bskip");
  check("F2d. fresh wrapper still reads bskip after level-2 delete (no phantom null)", v === "old", `got=${JSON.stringify(v)}`);
}

console.log(`\nperfile-g63-2026-11-30: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
