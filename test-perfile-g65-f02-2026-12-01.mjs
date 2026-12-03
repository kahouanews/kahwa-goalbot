// test-perfile-g65-f02-2026-12-01.mjs — goalbot g65-F02 (round 3, slice g01).
// S.delete silently drops a durable delete at throttle level 2: when lvl()
// >= 2 (and the DO path already down/skipped), delete() returns normally
// having deleted NOTHING durable — no log, no re-queue, no return value.
// In-tick reads see the key deleted (memo null), but after the isolate's
// memo is gone the KV row resurrects. S.put reports durability as a boolean
// for exactly this class of hole; delete() returned undefined on every path.
// Fix (worker.js, wrapState S.delete + kvDel): mirror put()'s contract —
// return true only when the DO tombstone or the raw-KV delete lands, false
// otherwise (level-2 shed, budget refuse, KV throw, memory-only paths), and
// guardLog("delete_shed", k) on the level-2 shed path. Callers are all
// fire-and-forget (17 sites on main 2de6ea5e, none reads a return value),
// so the new boolean is purely additive.
// F02-A..E FAIL on pristine main 2de6ea5e (undefined / no guard line),
// PASS fixed. F02-F/G are pins.
// Run: node test-perfile-g65-f02-2026-12-01.mjs (exit 1 on any FAIL)
// No live network: QUOTA DO + raw KV are stubbed (pattern: g64 F1 test).
import * as W from "./worker.js";
const { wrapState, kvbReset, kvCacheClear, resetKvLevel, resetGuardBuf, getGuardBuf } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

function makeDo({ delThrows = false, lvl = 0, pctQ = 0 } = {}) {
  const st = new Map();
  const handle = async (b) => {
    if (b.op === "kc_mget") return { ok: true, m: {} };
    if (b.op === "kc_put") { st.set("kc:" + b.k, { v: String(b.v), e: 0 }); return { ok: true }; }
    if (b.op === "kc_del") { if (delThrows) throw new Error("do down"); st.set("kc:" + b.k, { tomb: 1, e: Date.now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: pctQ }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    return { ok: true };
  };
  const stub = { fetch: async (_u, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: () => "page", get: () => stub }, _st: st };
}
function makeEnv({ kvb = "false", kvDelThrows = false, doOpts = {} } = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { if (kvDelThrows) throw new Error("kv down"); store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo(doOpts);
  return { env: wrapState({ KV_BUDGET: kvb, STATE, QUOTA }), store, doStore: _st };
}
const reset = () => { kvbReset(); kvCacheClear(); resetKvLevel(); resetGuardBuf(); };
const shedLines = () => getGuardBuf().filter((l) => l.what === "delete_shed");

// F02-A — level-2 shed: DO down + lvl 2 -> false + delete_shed line, KV row survives.
{
  reset();
  const { env, store } = makeEnv({ kvb: "false", doOpts: { delThrows: true, lvl: 2 } });
  store.set("t2del:a", "V-A");
  await env.STATE.get("prime:key"); // lvl() refresh -> KV_LVL=2
  const r = await env.STATE.delete("t2del:a");
  check("F02-A shed reports failure (false)", r === false, "got " + JSON.stringify(r));
  check("F02-A shed is guard-logged", shedLines().length === 1 && shedLines()[0].text === "t2del:a", JSON.stringify(getGuardBuf()));
  check("F02-A KV row survives the shed (resurrects)", store.has("t2del:a"));
  // 2026-12-03 (Wave 6 G3-F3): supersedes the old pin ("in-tick re-read is
  // still null") — a failed durable delete must not leave a phantom memo
  // tombstone; the in-tick re-read re-reads the store and sees the value
  // the shed left behind.
  check("F02-A in-tick re-read sees the surviving value (no phantom null)", (await env.STATE.get("t2del:a")) === "V-A");
}
// F02-B — DO accepts the tombstone -> true.
{
  reset();
  const { env, doStore } = makeEnv({ kvb: "false", doOpts: { delThrows: false, lvl: 0 } });
  const r = await env.STATE.delete("t2del:b");
  check("F02-B DO delete reports success (true)", r === true, "got " + JSON.stringify(r));
  check("F02-B DO holds the tombstone", doStore.get("kc:t2del:b") && doStore.get("kc:t2del:b").tomb === 1, JSON.stringify(doStore.get("kc:t2del:b")));
  check("F02-B no shed line", shedLines().length === 0, JSON.stringify(getGuardBuf()));
}
// F02-C — DO down, lvl 0: raw-KV delete lands -> true.
{
  reset();
  const { env, store } = makeEnv({ kvb: "false", doOpts: { delThrows: true, lvl: 0 } });
  store.set("t2del:c", "V-C");
  const r = await env.STATE.delete("t2del:c");
  check("F02-C KV-fallback delete reports success (true)", r === true, "got " + JSON.stringify(r));
  check("F02-C KV row is gone", !store.has("t2del:c"));
  check("F02-C no shed line", shedLines().length === 0, JSON.stringify(getGuardBuf()));
}
// F02-D — KV_ONLY shed: bul: key at lvl 2 -> false + delete_shed line.
{
  reset();
  const { env, store } = makeEnv({ kvb: "false", doOpts: { delThrows: true, lvl: 2 } });
  store.set("bul:x", "V-D");
  await env.STATE.get("prime:key"); // lvl() refresh -> KV_LVL=2
  const r = await env.STATE.delete("bul:x");
  check("F02-D KV_ONLY shed reports failure (false)", r === false, "got " + JSON.stringify(r));
  check("F02-D KV_ONLY shed is guard-logged", shedLines().length === 1 && shedLines()[0].text === "bul:x", JSON.stringify(getGuardBuf()));
  check("F02-D KV row survives the shed", store.has("bul:x"));
}
// F02-E — KV_ONLY success: bul: key at lvl 0 -> true.
{
  reset();
  const { env, store } = makeEnv({ kvb: "false", doOpts: { delThrows: false, lvl: 0 } });
  store.set("bul:y", "V-E");
  const r = await env.STATE.delete("bul:y");
  check("F02-E KV_ONLY delete reports success (true)", r === true, "got " + JSON.stringify(r));
  check("F02-E KV row is gone", !store.has("bul:y"));
}
// F02-F — raw-KV delete throws (DO down, lvl 0) -> false, no shed line.
{
  reset();
  const { env, store } = makeEnv({ kvb: "false", kvDelThrows: true, doOpts: { delThrows: true, lvl: 0 } });
  store.set("t2del:f", "V-F");
  const r = await env.STATE.delete("t2del:f");
  check("F02-F KV-throw delete reports failure (false)", r === false, "got " + JSON.stringify(r));
  check("F02-F KV row survives the failed delete", store.has("t2del:f"));
  check("F02-F no shed line (not a level-2 shed)", shedLines().length === 0, JSON.stringify(getGuardBuf()));
}
// F02-G (pin) — kvb on, DO down, lvl 0: memory tombstone + KV delete lands -> true.
{
  reset();
  const { env, store } = makeEnv({ kvb: "true", doOpts: { delThrows: true, lvl: 0 } });
  store.set("t2del:g", "V-G");
  const r = await env.STATE.delete("t2del:g");
  check("F02-G kvb-on KV delete reports success (true)", r === true, "got " + JSON.stringify(r));
  check("F02-G KV row is gone", !store.has("t2del:g"));
}

console.log(`\ntest-perfile-g65-f02: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
