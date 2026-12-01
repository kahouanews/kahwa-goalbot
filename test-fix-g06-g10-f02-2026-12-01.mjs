// test-fix-g06-g10-f02-2026-12-01.mjs — kahwa-goalbot-g10-F02 (Q-DELTA P1-5):
// d1FbLock under contention burned up to 6 attempts x sleeps (25..150 ms,
// up to 7 DO subrequests per queued marker) before falling through to
// best-effort RMW. The fix caps it at 2 attempts, 25 ms apart, no sleep
// after the last attempt. The lock is an optimisation, not a correctness
// gate — a contended caller still queues its marker best-effort.
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g10-f02-2026-12-01.mjs
import { d1FbAdd, d1FbList, D1_FB_KEY } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };

function fakeQuota(seedLock = false) {
  const store = new Map(); // "kc:..." -> {v, e}
  if (seedLock) store.set("kc:d1fb:lock", { v: "1", e: Date.now() + 30e3 });
  const ops = { claim: 0 };
  const stub = {
    idFromName: () => "page",
    get: () => ({
      fetch: async (url, init) => {
        const b = JSON.parse(init.body), now = Date.now();
        const resp = (o) => ({ json: async () => o });
        if (b.op === "kc_claim") {
          ops.claim++;
          const e = store.get("kc:" + b.k);
          if (e && e.e > now) return resp({ ok: false, v: e.v });
          store.set("kc:" + b.k, { v: String(b.v ?? "1"), e: now + (b.ttl || 43200) * 1000 });
          return resp({ ok: true });
        }
        if (b.op === "kc_del") { store.delete("kc:" + b.k); return resp({ ok: true }); }
        return resp({ ok: false });
      },
    }),
  };
  return { stub, ops };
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

// THE fix pins (lock pre-held by another isolate: every claim fails)
{
  const { stub, ops } = fakeQuota(true), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s };
  const t0 = Date.now();
  await d1FbAdd(env, entry("M1"));
  const elapsed = Date.now() - t0;
  ok("F02: contended d1FbLock costs 2 kc_claim attempts (not 6)", ops.claim === 2, `claims=${ops.claim}`);
  ok("F02: contended path returns fast (one 25 ms sleep, not 525 ms)", elapsed < 300, `elapsed=${elapsed}ms`);
  ok("F02: marker still queued best-effort despite the failed lock", (await d1FbList(env)).some((e) => e.k === "M1"));
}
// Controls
{
  const { stub, ops } = fakeQuota(false), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s };
  await d1FbAdd(env, entry("M2"));
  ok("F02 control: uncontended lock still acquires in 1 attempt", ops.claim === 1, `claims=${ops.claim}`);
  ok("F02 control: uncontended marker queued", (await d1FbList(env)).some((e) => e.k === "M2"));
}
{
  // No QUOTA at all: no lock, plain RMW (unchanged).
  const { s } = fakeState();
  const env = { STATE: s };
  await d1FbAdd(env, entry("M3"));
  ok("F02 control: no QUOTA -> marker still queued, no lock needed", (await d1FbList(env)).some((e) => e.k === "M3"));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
