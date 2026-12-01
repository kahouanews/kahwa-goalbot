// test-fix-g06-g10-f01-2026-12-01.mjs — kahwa-goalbot-g10-F01 (Q-DELTA P1-4):
// d1FbRemove / d1MirrorAdd / d1MirrorRemove must serialise through d1fb:lock
// like d1FbAdd/d1FbAddMany/d1FbClear. The old unlocked read-modify-write let
// a locked d1FbAdd write back a stale array AFTER a release, resurrecting the
// marker so the next reconcile replayed a released claim (missed post).
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g10-f01-2026-12-01.mjs
import { d1FbAdd, d1FbList, d1FbRemove, d1MirrorAdd, d1MirrorList, d1MirrorRemove, D1_FB_KEY, D1_MIRROR_KEY } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms = 5000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error("waitFor timeout"); await sleep(5); } };

// ---------- Fake DO (QuotaDO stub) with op counting ----------
function fakeQuota() {
  const store = new Map(); // "kc:..." -> {v, e}
  const ops = { claim: 0, del: 0, other: 0 };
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
        if (b.op === "kc_del") { ops.del++; store.delete("kc:" + b.k); return resp({ ok: true }); }
        ops.other++;
        return resp({ ok: false });
      },
    }),
  };
  return { stub, store, ops };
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

// ---------- Lock-acquisition pins (patched: lock ops observed; pristine: none) ----------
{
  const { stub, ops } = fakeQuota(), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s };
  await s.put(D1_FB_KEY, JSON.stringify([entry("X"), entry("Y")]));
  await d1FbRemove(env, "X");
  ok("F01: d1FbRemove acquires d1fb:lock (kc_claim observed)", ops.claim >= 1, `claims=${ops.claim}`);
  ok("F01: d1FbRemove releases the lock (kc_del observed)", ops.del >= 1, `dels=${ops.del}`);
  ok("F01: d1FbRemove removes the marker", JSON.stringify(await d1FbList(env)) === JSON.stringify([entry("Y")].map((e) => ({ ...e, exp: e.exp }))) || (await d1FbList(env)).map((e) => e.k).join(",") === "Y", JSON.stringify(await d1FbList(env)));
}
{
  const { stub, ops } = fakeQuota(), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s };
  await d1MirrorAdd(env, "K1", "1", 3600);
  ok("F01: d1MirrorAdd acquires d1fb:lock (kc_claim observed)", ops.claim >= 1, `claims=${ops.claim}`);
  ok("F01: d1MirrorAdd releases the lock (kc_del observed)", ops.del >= 1, `dels=${ops.del}`);
  ok("F01: d1MirrorAdd queues the mirror", (await d1MirrorList(env)).some((e) => e.k === "K1"));
}
{
  const { stub, ops } = fakeQuota(), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s };
  await s.put(D1_MIRROR_KEY, JSON.stringify([entry("K1")]));
  await d1MirrorRemove(env, "K1");
  ok("F01: d1MirrorRemove acquires d1fb:lock (kc_claim observed)", ops.claim >= 1, `claims=${ops.claim}`);
  ok("F01: d1MirrorRemove releases the lock (kc_del observed)", ops.del >= 1, `dels=${ops.del}`);
  ok("F01: d1MirrorRemove removes the mirror", (await d1MirrorList(env)).length === 0);
}

// ---------- Deterministic race: locked add vs release (Q-DELTA P1-4 scenario) ----------
// Scripted KV: the FIRST get() call returns a deferred resolving to the
// snapshot at call time (stale read); later gets read live.
function scriptedKv() {
  const m = new Map();
  let getCount = 0, deferred = null;
  const s = {
    get: async (k) => {
      getCount++;
      if (getCount === 1) {
        const snap = m.has(k) ? m.get(k) : null;
        deferred = {};
        deferred.promise = new Promise((res) => { deferred.resolve = () => res(snap); });
        return deferred.promise;
      }
      return m.has(k) ? m.get(k) : null;
    },
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
    getCount: () => getCount,
  };
  s.raw = s;
  return { s, m, resolveFirstGet: () => { if (deferred) deferred.resolve(); } };
}
{
  const { stub } = fakeQuota();
  const kv = scriptedKv();
  const env = { QUOTA: stub, STATE: kv.s };
  await kv.s.put(D1_FB_KEY, JSON.stringify([entry("X")]));
  // A: locked d1FbAdd("Y") — reads the list, then writes [X, Y].
  const pA = d1FbAdd(env, entry("Y"));
  await waitFor(() => kv.s.getCount() >= 1); // A reached its list read (now pending)
  // B: release X while A's read is in flight.
  const pB = d1FbRemove(env, "X");
  await sleep(100); // pristine B completes here (unlocked RMW); patched B spins on the lock
  kv.resolveFirstGet(); // A's stale snapshot ([X]) lands; A writes [X, Y] and unlocks
  await Promise.all([pA, pB]);
  const final = await d1FbList(env);
  ok("F01 race: released marker X stays released (not resurrected by the stale add)", !final.some((e) => e.k === "X") && final.some((e) => e.k === "Y"), JSON.stringify(final.map((e) => e.k)));
}
{
  // Control: sequential add-then-remove gives [Y] on both pristine and patched.
  const { stub } = fakeQuota(), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s };
  await s.put(D1_FB_KEY, JSON.stringify([entry("X")]));
  await d1FbAdd(env, entry("Y"));
  await d1FbRemove(env, "X");
  const final = await d1FbList(env);
  ok("F01 control: sequential add(Y) then remove(X) -> [Y]", final.map((e) => e.k).join(",") === "Y", JSON.stringify(final.map((e) => e.k)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
