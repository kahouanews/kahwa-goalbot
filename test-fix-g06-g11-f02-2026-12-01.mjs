// test-fix-g06-g11-f02-2026-12-01.mjs — kahwa-goalbot-g11-F02:
// d1MirrorReconcile read the mirror list once, retried each entry, then
// wrote `keep` back with a single raw.put WITHOUT re-reading — a
// d1MirrorAdd landing during the retry loop was erased by that write-back.
// Fix: the read + retry loop + write-back are serialised through d1fb:lock
// (acquired before reading the list; best-effort if unavailable).
// The QUOTA stub routes to the REAL kcHandle, so the lock is observed
// directly in the DO store. A full end-to-end interleaving test with the
// real (locked) d1MirrorAdd lives in the g10-F01+g11-F02 composition check
// (see the PR body), because d1MirrorAdd is only locked by the sibling
// g10-F01 PR — on this workdir (main + g11-F02 only) it is still unlocked.
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g11-f02-2026-12-01.mjs
import { kcHandle, d1MirrorReconcile, d1MirrorList, D1_MIRROR_KEY } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms = 5000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error("waitFor timeout"); await sleep(5); } };

function fakeDOStore() {
  const m = new Map();
  return {
    _m: m,
    get: async (k) => { if (Array.isArray(k)) { const r = new Map(); for (const kk of k) { const e = m.get(kk); if (e !== undefined) r.set(kk, e); } return r; } return m.has(k) ? m.get(k) : null; },
    put: async (k, v) => { m.set(k, v); },
    list: async ({ prefix, limit } = {}) => { const r = new Map(); for (const [k, v] of m) if (!prefix || k.startsWith(prefix)) r.set(k, v); return r; },
  };
}
// QUOTA stub routing to the REAL kcHandle, except kc_claim for "m:A" is
// gated on a deferred the test controls (so the retry loop can be held
// open mid-flight while the lock is observed).
function gatedQuota(st) {
  let gateResolve = null, gated = false;
  const stub = {
    idFromName: () => "page",
    get: () => ({
      fetch: async (_url, opts) => {
        const b = JSON.parse(opts.body);
        if (b.op === "kc_claim" && b.k === "m:A" && !gated) {
          gated = true;
          await new Promise((res) => { gateResolve = res; });
        }
        return { json: async () => kcHandle(st, b) };
      },
    }),
  };
  return { stub, resolveGate: () => { if (gateResolve) gateResolve(); } };
}
function fakeState() {
  const m = new Map();
  const s = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
  s.raw = s; return { s, m };
}
const entry = (k) => ({ k, v: "1", exp: Date.now() + 3600e3 });
const lockLive = (st) => { const e = st._m.get("kc:d1fb:lock"); return !!(e && !e.tomb && (!e.e || e.e > Date.now())); };

// THE fix pins: the reconcile holds d1fb:lock across the retry loop.
{
  const st = fakeDOStore(), { stub, resolveGate } = gatedQuota(st), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s };
  await s.put(D1_MIRROR_KEY, JSON.stringify([entry("m:A")]));
  const p = d1MirrorReconcile(env);
  // Bounded wait for the lock (pristine never takes it — fail cleanly,
  // don't throw out of the test file).
  let locked = false;
  for (let i = 0; i < 100 && !(locked = lockLive(st)); i++) await sleep(50);
  const probe = await kcHandle(st, { op: "kc_claim", k: "d1fb:lock", ttl: 30, v: "probe" });
  ok("F02: reconcile holds d1fb:lock during the retry loop (probe claim fails)", locked && probe.ok === false, `locked=${locked} probe=${JSON.stringify(probe)}`);
  resolveGate();
  const n = await p;
  ok("F02: gated entry resolves after the gate opens", n === 1, String(n));
  ok("F02: lock released after reconcile finishes", !lockLive(st), JSON.stringify(st._m.get("kc:d1fb:lock")));
  const probe2 = await kcHandle(st, { op: "kc_claim", k: "d1fb:lock", ttl: 30, v: "probe2" });
  ok("F02: lock claimable again after reconcile finishes", probe2.ok === true, JSON.stringify(probe2));
  ok("F02: resolved mirror removed from the list", (await d1MirrorList(env)).length === 0);
}
// Controls (must not change vs pristine)
{
  // Empty list: returns 0 without touching the lock (early return).
  const st = fakeDOStore(), { stub } = gatedQuota(st), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s };
  const n = await d1MirrorReconcile(env);
  ok("F02 control: empty list -> 0", n === 0, String(n));
  ok("F02 control: empty list -> no lock row left behind", !lockLive(st));
}
{
  // No QUOTA at all: reconcile still works (best-effort, no lock).
  const { s } = fakeState();
  const env = { STATE: s };
  await s.put(D1_MIRROR_KEY, JSON.stringify([entry("m:B")]));
  const n = await d1MirrorReconcile(env);
  ok("F02 control: no QUOTA -> entry still retried (kc_claim has no DO, so it is kept, not resolved)", n === 0 && (await d1MirrorList(env)).length === 1, `n=${n} len=${(await d1MirrorList(env)).length}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
