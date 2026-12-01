// test-perfile-g64-f02-2026-12-01.mjs — goalbot g64-F02 (round 3, slice g01).
// fill(): a mid-loop kc_mget failure discards earlier chunks' results — the
// catch sets `got = null`, throwing away every chunk that already succeeded,
// so all doKeys fall through to the legacy-KV read (whose copies may be stale
// or absent: DO-era seals were never written to legacy KV).
// Fix (worker.js, wrapState fill): keep the partial `got`, track which keys
// each completed chunk fetched, and evaluate the DO-is-truth branches
// per-key (gk): a key the DO answered keeps its DO value; a key never
// fetched behaves exactly as if the DO were down for that key only.
// F02-A/B FAIL on pristine main 2de6ea5e, PASS fixed. F02-C..F are pins.
// Run: node test-perfile-g64-f02-2026-12-01.mjs (exit 1 on any FAIL)
// No live network: QUOTA DO + raw KV are stubbed (pattern: g64 F1 test).
import * as W from "./worker.js";
const { wrapState, kvbReset, kvCacheClear, resetKvLevel, resetGuardBuf } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const KEYS = Array.from({ length: 256 }, (_, i) => "fill:k" + i);

// DO stub: kc_mget succeeds for chunk 1 (first 128 keys), then throws if
// failFromCall is reached. kc_stats answers lvl 0.
function makeDo({ failFromCall = 0 } = {}) {
  const st = new Map();
  for (let i = 0; i < 128; i++) st.set("kc:fill:k" + i, { v: "DO-" + i, e: 0 });
  let mgetCalls = 0;
  const handle = async (b) => {
    if (b.op === "kc_mget") {
      mgetCalls++;
      if (failFromCall && mgetCalls >= failFromCall) throw new Error("do chunk down");
      const m = {};
      for (const k of (b.keys || [])) if (st.has("kc:" + k)) m[k] = st.get("kc:" + k);
      return { ok: true, m };
    }
    if (b.op === "kc_put") { st.set("kc:" + b.k, { v: String(b.v), e: 0 }); return { ok: true }; }
    if (b.op === "kc_del") { st.set("kc:" + b.k, { tomb: 1, e: Date.now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    return { ok: true };
  };
  const stub = { fetch: async (_u, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: () => "page", get: () => stub }, _st: st, mgetCalls: () => mgetCalls };
}
function makeEnv({ failFromCall = 0 } = {}) {
  const store = new Map();
  for (let i = 128; i < 256; i++) store.set("fill:k" + i, "LEG-" + i); // legacy KV holds ONLY the second half
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st, mgetCalls } = makeDo({ failFromCall });
  return { env: wrapState({ KV_BUDGET: "false", STATE, QUOTA }), store, doStore: _st, mgetCalls };
}
const reset = () => { kvbReset(); kvCacheClear(); resetKvLevel(); resetGuardBuf(); };

// F02-A — chunk 2 throws: chunk-1 DO values survive.
{
  reset();
  const { env, mgetCalls } = makeEnv({ failFromCall: 2 });
  await env.STATE.prefetch(KEYS);
  check("F02-A kc_mget was called twice (chunk 1 ok, chunk 2 threw)", mgetCalls() === 2, "calls=" + mgetCalls());
  check("F02-A chunk-1 DO value survives (k0 = DO-0)", (await env.STATE.get("fill:k0")) === "DO-0", "got " + JSON.stringify(await env.STATE.get("fill:k0")));
  check("F02-A chunk-1 DO value survives (k127 = DO-127)", (await env.STATE.get("fill:k127")) === "DO-127", "got " + JSON.stringify(await env.STATE.get("fill:k127")));
}
// F02-B — chunk 2 throws: unfetched keys still fall through to legacy KV.
{
  reset();
  const { env } = makeEnv({ failFromCall: 2 });
  await env.STATE.prefetch(KEYS);
  check("F02-B unfetched key reads legacy (k128 = LEG-128)", (await env.STATE.get("fill:k128")) === "LEG-128", "got " + JSON.stringify(await env.STATE.get("fill:k128")));
  check("F02-B unfetched key reads legacy (k200 = LEG-200)", (await env.STATE.get("fill:k200")) === "LEG-200", "got " + JSON.stringify(await env.STATE.get("fill:k200")));
  check("F02-B unfetched key reads legacy (k255 = LEG-255)", (await env.STATE.get("fill:k255")) === "LEG-255", "got " + JSON.stringify(await env.STATE.get("fill:k255")));
}
// F02-C (pin) — no failure: every key resolves (DO first half, legacy second).
{
  reset();
  const { env } = makeEnv({ failFromCall: 0 });
  await env.STATE.prefetch(KEYS);
  check("F02-C happy path: k0 = DO-0", (await env.STATE.get("fill:k0")) === "DO-0");
  check("F02-C happy path: k127 = DO-127", (await env.STATE.get("fill:k127")) === "DO-127");
  check("F02-C happy path: k200 = LEG-200", (await env.STATE.get("fill:k200")) === "LEG-200");
}
// F02-D (pin) — the doDown latch still engages after the mid-loop failure.
{
  reset();
  const { env } = makeEnv({ failFromCall: 2 });
  await env.STATE.prefetch(KEYS);
  check("F02-D doDown is latched after the failure", env.STATE.doDown === true, "doDown=" + env.STATE.doDown);
}
// F02-E (pin) — chunk 1 throws: nothing was fetched, all keys legacy-read.
{
  reset();
  const { env } = makeEnv({ failFromCall: 1 });
  await env.STATE.prefetch(KEYS);
  check("F02-E first-chunk failure: k0 has no legacy copy (null)", (await env.STATE.get("fill:k0")) === null, "got " + JSON.stringify(await env.STATE.get("fill:k0")));
  check("F02-E first-chunk failure: k200 still legacy (LEG-200)", (await env.STATE.get("fill:k200")) === "LEG-200", "got " + JSON.stringify(await env.STATE.get("fill:k200")));
}

console.log(`\ntest-perfile-g64-f02: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
