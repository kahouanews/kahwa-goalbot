// test-fix-g06-g10-f03-2026-12-01.mjs — kahwa-goalbot-g10-F03:
// d1fb:lock had no owner token: d1FbUnlock deleted ANY holder's lock with a
// bare kc_del. A stale owner whose 30 s lease expired and was reclaimed by a
// successor could release the successor's lock mid-write, letting two
// writers interleave (the exact lost-update g10-F01/g11-F02 close).
// Fix: d1FbLock claims with a random owner token and returns it; d1FbUnlock
// deletes only when the stored value still matches (new additive kc_del_if
// op, same DO-side atomic pattern as kc_renew). No token -> no-op.
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g10-f03-2026-12-01.mjs
import { kcHandle, d1FbLock, d1FbUnlock, d1FbAdd, d1FbList, D1_FB_KEY } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };

// Minimal Map-backed DO store driving the REAL exported kcHandle.
function fakeDOStore() {
  const m = new Map();
  return {
    _m: m,
    get: async (k) => { if (Array.isArray(k)) { const r = new Map(); for (const kk of k) { const e = m.get(kk); if (e !== undefined) r.set(kk, e); } return r; } return m.has(k) ? m.get(k) : null; },
    put: async (k, v) => { m.set(k, v); },
    list: async ({ prefix, limit } = {}) => { const r = new Map(); for (const [k, v] of m) if (!prefix || k.startsWith(prefix)) r.set(k, v); return r; },
  };
}
const quotaVia = (st) => ({ idFromName: (_n) => "page", get: (_id) => ({ fetch: async (_url, opts) => ({ json: async () => kcHandle(st, JSON.parse(opts.body)) }) }) });
function fakeState() {
  const m = new Map();
  const s = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
  s.raw = s; return { s, m };
}

// ---------- kc_del_if against the REAL kcHandle ----------
{
  const st = fakeDOStore();
  const c1 = await kcHandle(st, { op: "kc_claim", k: "lock:x", ttl: 60, v: "tok-A" });
  ok("F03 kc_del_if: setup claim won with owner token", c1.ok === true, JSON.stringify(c1));
  const wrong = await kcHandle(st, { op: "kc_del_if", k: "lock:x", v: "tok-B" });
  ok("F03 kc_del_if: wrong token -> {ok:false}, lock NOT deleted", wrong.ok === false, JSON.stringify(wrong));
  const stillHeld = await kcHandle(st, { op: "kc_claim", k: "lock:x", ttl: 60, v: "tok-C" });
  ok("F03 kc_del_if: lock still held after the wrong-token delete", stillHeld.ok === false && stillHeld.v === "tok-A", JSON.stringify(stillHeld));
  const right = await kcHandle(st, { op: "kc_del_if", k: "lock:x", v: "tok-A" });
  ok("F03 kc_del_if: matching token -> {ok:true}", right.ok === true, JSON.stringify(right));
  const won = await kcHandle(st, { op: "kc_claim", k: "lock:x", ttl: 60, v: "tok-D" });
  ok("F03 kc_del_if: lock claimable again after the matching delete", won.ok === true, JSON.stringify(won));
}
{
  const st = fakeDOStore();
  const absent = await kcHandle(st, { op: "kc_del_if", k: "lock:nope", v: "tok-A" });
  ok("F03 kc_del_if: absent key -> {ok:false}", absent.ok === false, JSON.stringify(absent));
  st._m.set("kc:lock:exp", { v: "tok-A", e: Date.now() - 1000 });
  const expired = await kcHandle(st, { op: "kc_del_if", k: "lock:exp", v: "tok-A" });
  ok("F03 kc_del_if: expired row -> {ok:false}", expired.ok === false, JSON.stringify(expired));
  await kcHandle(st, { op: "kc_claim", k: "lock:tomb", ttl: 60, v: "tok-A" });
  await kcHandle(st, { op: "kc_del", k: "lock:tomb" });
  const tomb = await kcHandle(st, { op: "kc_del_if", k: "lock:tomb", v: "tok-A" });
  ok("F03 kc_del_if: tombstoned row -> {ok:false}", tomb.ok === false, JSON.stringify(tomb));
}

// ---------- End-to-end stale-unlock scenario (the defect) ----------
// A holds the lock; its 30 s lease expires; B claims it; A's unlock must NOT
// delete B's lock. Then B's unlock releases it, and a no-token unlock is a no-op.
{
  const st = fakeDOStore(), { s } = fakeState();
  const env = { QUOTA: quotaVia(st), STATE: s };
  const tokA = await d1FbLock(env);
  ok("F03 e2e: d1FbLock returns a string owner token (truthy)", typeof tokA === "string" && tokA.length > 5 && tokA.startsWith("d1fb-"), String(tokA));
  // A's lease expires (stored directly with a past expiry, as the real DO
  // would after 30 s without renewal).
  st._m.set("kc:d1fb:lock", { v: tokA, e: Date.now() - 1000 });
  const tokB = await d1FbLock(env);
  ok("F03 e2e: B claims the expired lock with a DIFFERENT token", typeof tokB === "string" && tokB !== tokA, String(tokB));
  await d1FbUnlock(env, tokA); // stale owner releases — must be a no-op now
  const stillB = await d1FbLock(env);
  ok("F03 e2e: stale A's unlock did NOT delete B's lock (third lock fails)", stillB === false, String(stillB));
  await d1FbUnlock(env); // no token at all -> no-op
  const stillB2 = await d1FbLock(env);
  ok("F03 e2e: no-token unlock is a no-op (B's lock intact)", stillB2 === false, String(stillB2));
  await d1FbUnlock(env, tokB); // the real owner releases
  const tokC = await d1FbLock(env);
  ok("F03 e2e: B's unlock releases the lock (third party can claim)", typeof tokC === "string" && tokC !== tokB, String(tokC));
  await d1FbUnlock(env, tokC);
}
// ---------- Existing call sites still work with the token return ----------
{
  const st = fakeDOStore(), { s } = fakeState();
  const env = { QUOTA: quotaVia(st), STATE: s };
  await d1FbAdd(env, { k: "M1", v: "1", exp: Date.now() + 3600e3 });
  ok("F03 control: d1FbAdd (token call site) still queues + releases", (await d1FbList(env)).some((e) => e.k === "M1") && !(st._m.get("kc:d1fb:lock") && !st._m.get("kc:d1fb:lock").tomb), JSON.stringify(await d1FbList(env)));
}
{
  // No QUOTA: d1FbLock returns false, d1FbUnlock is a no-op (unchanged).
  const { s } = fakeState();
  const env = { STATE: s };
  const tok = await d1FbLock(env);
  ok("F03 control: no QUOTA -> d1FbLock returns false", tok === false, String(tok));
  await d1FbUnlock(env, "d1fb-whatever"); // must not throw
  ok("F03 control: no QUOTA -> d1FbUnlock(token) does not throw", true);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
