// test-perfile-g65-f01-2026-12-01.mjs — goalbot g65-F01 (round 3, slice g01).
// kc_incr ignores entry expiry: an expired kc: row not yet swept by kcPrune
// is incremented from its old value instead of resetting. Every sibling
// honours expiry (kc_mget, kc_claim, kc_claims, kc_renew); kc_incr did not.
// Fix (worker.js, kcHandle kc_incr): mirror the siblings —
//   const live = e && !e.tomb && (!e.e || e.e > now);
//   const cur = live && e.v != null ? parseInt(e.v) || 0 : 0;
// F01-A/B FAIL on pristine main 2de6ea5e, PASS fixed. F01-C..G are pins.
// Run: node test-perfile-g65-f01-2026-12-01.mjs (exit 1 on any FAIL)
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
const now = Date.now();

// F01-A — expired row resets: 5 + 1 must be 1, not 6.
{
  const st = makeStore({ "kc:cnt": { v: "5", e: now - 1000 } });
  const r = await kcHandle(st, { op: "kc_incr", k: "cnt" });
  check("F01-A expired row resets to 1 (not 6)", r && r.ok === true && r.v === 1, JSON.stringify(r));
  check("F01-A stored value is 1", st._m.get("kc:cnt") && st._m.get("kc:cnt").v === "1", JSON.stringify(st._m.get("kc:cnt")));
}
// F01-B — expired row with by:3 resets to 3, not 8.
{
  const st = makeStore({ "kc:cnt": { v: "5", e: now - 1000 } });
  const r = await kcHandle(st, { op: "kc_incr", k: "cnt", by: 3 });
  check("F01-B expired row with by:3 resets to 3 (not 8)", r && r.v === 3, JSON.stringify(r));
}
// F01-C (pin) — live row still increments 5 -> 6.
{
  const st = makeStore({ "kc:cnt": { v: "5", e: now + 60000 } });
  const r = await kcHandle(st, { op: "kc_incr", k: "cnt" });
  check("F01-C live row increments 5 -> 6", r && r.v === 6, JSON.stringify(r));
}
// F01-D (pin) — tombstoned row resets to 1.
{
  const st = makeStore({ "kc:cnt": { tomb: 1, v: "5", e: now + 60000 } });
  const r = await kcHandle(st, { op: "kc_incr", k: "cnt" });
  check("F01-D tombstoned row resets to 1", r && r.v === 1, JSON.stringify(r));
}
// F01-E (pin) — missing key starts at 1.
{
  const st = makeStore({});
  const r = await kcHandle(st, { op: "kc_incr", k: "cnt" });
  check("F01-E missing key starts at 1", r && r.v === 1, JSON.stringify(r));
}
// F01-F (pin) — no-expiry row (e:0) still increments 5 -> 6.
{
  const st = makeStore({ "kc:cnt": { v: "5", e: 0 } });
  const r = await kcHandle(st, { op: "kc_incr", k: "cnt" });
  check("F01-F no-expiry row increments 5 -> 6", r && r.v === 6, JSON.stringify(r));
}
// F01-G (pin) — row without an e field still increments 5 -> 6.
{
  const st = makeStore({ "kc:cnt": { v: "5" } });
  const r = await kcHandle(st, { op: "kc_incr", k: "cnt" });
  check("F01-G row without e increments 5 -> 6", r && r.v === 6, JSON.stringify(r));
}

console.log(`\ntest-perfile-g65-f01: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
