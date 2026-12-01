// test-port-wg46-auth-cal-2026-12-01.mjs — Port wg46 header-only auth + wg13 pday NaN guard
// (kahwa-worker #105 wg46-F01, #107 wg13-F01) to kahwa-goalbot.
//
// FIX (worker #105/#107, ported verbatim):
//   - /kvthr, /cal, /storyplan accept ONLY the `x-kahwa-key: QUOTA_KEY` header —
//     the `?k=` query alternative is dropped. /health `?k=` (watchdog) and
//     `?review=1&k=` (reconciler) are NOT in the fix and stay untouched.
//   - /cal count op: a corrupt stored pday: value ("NaN") counts as 0 — the
//     count op must not re-write "NaN".
//
// PROOFS in this file (each must FAIL on pristine main, PASS with the fix,
// except the guards marked KEEP which pass on both):
//   T1 /kvthr with ?k=QUOTA_KEY and NO header -> 403 (was 200 on pristine).
//   T2 /cal with ?k=QUOTA_KEY and NO header -> 403 (was 200 on pristine).
//   T3 /storyplan with ?k=QUOTA_KEY and NO header -> 403 (was 200 on pristine).
//   T4 same three WITH the header -> 200 (KEEP: header auth still works).
//   T5 /cal count op with stored pday: = "NaN" -> returns n: 1 and stores "1"
//       (pristine: n is NaN/null and "NaN" is re-written).
//   T6 /cal cap op with corrupt pday: -> n: 0 (pristine: n is NaN/null).
//   T7 KEEP: /health?k=QUOTA_KEY still 200 (watchdog path untouched).
//   T8 KEEP: /cal with NO key at all -> 403; /kvthr with a WRONG header -> 403.
//
// Harness: Map KV + mock DO (as in test-p0-1-default-auth-2026-11-27.mjs).
// Run: node test-port-wg46-auth-cal-2026-12-01.mjs
import GOALBOT from "./worker.js";

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const summary = () => { console.log(`\nport-wg46-auth-cal: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

// ---------- harness (Map KV, mock DO) ----------
function makeEnv(vars = {}, sharedStore) {
  const store = sharedStore || new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}

const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", QUOTA_KEY: "testkey" };
// Fresh env per call: wrapState routes pday: through the QuotaDO first (kc_put /
// kc_mget), so a SHARED mock DO would leak the count-op write from T5 into
// T6. Each env gets its own store AND its own mock DO.
const newEnv = (sharedStore) => { const e = makeEnv(BASE_ENV, sharedStore || new Map()); e.QUOTA = makeDo().QUOTA; return e; };
const ctx = { waitUntil: () => {} };
globalThis.fetch = async (_url, _opts) => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" });

const call = async (url, headers, method, env) => {
  const res = await GOALBOT.fetch(new Request(url, { method: method || "GET", headers: headers || {} }), env || newEnv(), ctx);
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body, text };
};
const HDR = { "x-kahwa-key": "testkey" };
const PDAY = "pday:" + new Date().toISOString().slice(0, 10);

console.log("== T1. /kvthr with ?k= and NO header -> 403 ==");
{
  const r = await call("https://goalbot.test/kvthr?k=testkey");
  checkBool("T1 /kvthr ?k= no header -> 403", r.status === 403, JSON.stringify(r.status) + " " + JSON.stringify(r.body)?.slice(0, 200));
}

console.log("== T2. /cal with ?k= and NO header -> 403 ==");
{
  const r = await call("https://goalbot.test/cal?k=testkey");
  checkBool("T2 /cal ?k= no header -> 403", r.status === 403, JSON.stringify(r.status) + " " + JSON.stringify(r.body)?.slice(0, 200));
}

console.log("== T3. /storyplan with ?k= and NO header -> 403 ==");
{
  const r = await call("https://goalbot.test/storyplan?k=testkey");
  checkBool("T3 /storyplan ?k= no header -> 403", r.status === 403, JSON.stringify(r.status) + " " + JSON.stringify(r.body)?.slice(0, 200));
}

console.log("== T4. KEEP: same three WITH the header -> 200 ==");
{
  const r1 = await call("https://goalbot.test/kvthr", HDR);
  checkBool("T4a /kvthr header -> 200", r1.status === 200, JSON.stringify(r1.status) + " " + JSON.stringify(r1.body)?.slice(0, 200));
  const r2 = await call("https://goalbot.test/cal", HDR);
  checkBool("T4b /cal header -> 200 with n: 0", r2.status === 200 && r2.body && r2.body.n === 0, JSON.stringify(r2.status) + " " + JSON.stringify(r2.body)?.slice(0, 200));
  const r3 = await call("https://goalbot.test/storyplan", HDR);
  checkBool("T4c /storyplan header -> 200", r3.status === 200, JSON.stringify(r3.status) + " " + JSON.stringify(r3.body)?.slice(0, 200));
}

console.log("== T5. /cal count op with stored pday: = \"NaN\" -> n: 1, stores \"1\" ==");
{
  // Same env for the count + the re-read: the count op's put is durable in
  // the DO (wrapState routes pday: there first), so the status re-read proves
  // the stored value is "1" through the real read path.
  const env = newEnv(new Map([[PDAY, "NaN"]]));
  const r = await call("https://goalbot.test/cal?op=count", HDR, "POST", env);
  checkBool("T5 count returns n: 1", r.status === 200 && r.body && r.body.n === 1, JSON.stringify(r.status) + " " + JSON.stringify(r.body)?.slice(0, 200));
  const reread = await call("https://goalbot.test/cal", HDR, "GET", env);
  checkBool("T5 status re-read shows n: 1 (stored \"1\", not \"NaN\")", reread.status === 200 && reread.body && reread.body.n === 1, JSON.stringify(reread.status) + " " + JSON.stringify(reread.body)?.slice(0, 200));
}

console.log("== T6. /cal cap op with corrupt pday: -> n: 0 ==");
{
  const env = newEnv(new Map([[PDAY, "NaN"]]));
  const r = await call("https://goalbot.test/cal?op=cap", HDR, "GET", env);
  checkBool("T6 cap returns n: 0", r.status === 200 && r.body && r.body.n === 0, JSON.stringify(r.status) + " " + JSON.stringify(r.body)?.slice(0, 200));
}

console.log("== T7. KEEP: /health?k= still 200 (watchdog path untouched) ==");
{
  const r = await call("https://goalbot.test/health?k=testkey");
  checkBool("T7 /health ?k= -> 200", r.status === 200, JSON.stringify(r.status) + " " + JSON.stringify(r.body)?.slice(0, 200));
}

console.log("== T8. KEEP: no key at all -> 403; wrong header -> 403 ==");
{
  const r1 = await call("https://goalbot.test/cal");
  checkBool("T8a /cal no key -> 403", r1.status === 403, JSON.stringify(r1.status));
  const r2 = await call("https://goalbot.test/kvthr", { "x-kahwa-key": "wrongkey" });
  checkBool("T8b /kvthr wrong header -> 403", r2.status === 403, JSON.stringify(r2.status));
  const r3 = await call("https://goalbot.test/storyplan", { "x-kahwa-key": "wrongkey" });
  checkBool("T8c /storyplan wrong header -> 403", r3.status === 403, JSON.stringify(r3.status));
}

summary();
