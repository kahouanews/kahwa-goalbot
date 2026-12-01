// test-perfile-g65-f03-2026-12-01.mjs — goalbot g65-F03 (round 3, slice g01).
// kc_mput counts skipped (null) items as stored: `KC_PUTS += items.length`
// and `return { ok: true, n: items.length }` use the post-slice count
// INCLUDING items skipped at `if (k == null || v == null) continue`, so the
// returned n over-reports stored items and the prune-cadence counter
// advances for writes that never happened.
// Fix (worker.js, kcHandle kc_mput): count stored items only
// (let n = 0; ... n++; ... KC_PUTS += n; return { ok: true, n }).
// F03-A/B/C FAIL on pristine main 2de6ea5e, PASS fixed. F03-D/E are pins.
// Run: node test-perfile-g65-f03-2026-12-01.mjs (exit 1 on any FAIL)
// No live network: kcHandle is driven directly with a fake DO storage.
import * as W from "./worker.js";
const { kcHandle } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

function makeStore(rows = {}) {
  const m = new Map(Object.entries(rows));
  return {
    get: async (k) => (m.has(k) ? m.get(k) : undefined),
    put: async (k, v) => { m.set(k, v); },
    delete: async (k) => { m.delete(k); },
    list: async () => new Map(m),
    _m: m,
  };
}

// F03-A — 2 stored + 2 skipped: n must be 2, not 4.
{
  const st = makeStore({});
  const r = await kcHandle(st, { op: "kc_mput", items: [
    { k: "a", v: "1" }, { k: null, v: "2" }, { k: "c", v: null }, { k: "d", v: "4" },
  ] });
  check("F03-A n counts stored items only (2, not 4)", r && r.ok === true && r.n === 2, JSON.stringify(r));
  check("F03-A only a and d stored", st._m.has("kc:a") && st._m.has("kc:d") && !st._m.has("kc:c") && st._m.size === 2, [...st._m.keys()].join(","));
}
// F03-B — every item skipped: n must be 0, not 2.
{
  const st = makeStore({});
  const r = await kcHandle(st, { op: "kc_mput", items: [{ k: null, v: "1" }, { k: "b", v: null }] });
  check("F03-B all-skipped batch reports n:0 (not 2)", r && r.ok === true && r.n === 0, JSON.stringify(r));
  check("F03-B nothing stored", st._m.size === 0, [...st._m.keys()].join(","));
}
// F03-C — array-form items with a null key: n must be 1, not 2.
{
  const st = makeStore({});
  const r = await kcHandle(st, { op: "kc_mput", items: [["e", "5"], [null, "6"]] });
  check("F03-C array-form batch counts stored only (1, not 2)", r && r.ok === true && r.n === 1, JSON.stringify(r));
  check("F03-C only e stored", st._m.has("kc:e") && st._m.size === 1, [...st._m.keys()].join(","));
}
// F03-D (pin) — all valid: n is items.length, all stored.
{
  const st = makeStore({});
  const r = await kcHandle(st, { op: "kc_mput", items: [{ k: "a", v: "1" }, { k: "b", v: "2" }, { k: "c", v: "3" }] });
  check("F03-D all-valid batch reports n:3", r && r.ok === true && r.n === 3, JSON.stringify(r));
  check("F03-D all three stored", st._m.size === 3, [...st._m.keys()].join(","));
}
// F03-E (pin) — empty batch: n:0.
{
  const st = makeStore({});
  const r = await kcHandle(st, { op: "kc_mput", items: [] });
  check("F03-E empty batch reports n:0", r && r.ok === true && r.n === 0, JSON.stringify(r));
}

console.log(`\ntest-perfile-g65-f03: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
