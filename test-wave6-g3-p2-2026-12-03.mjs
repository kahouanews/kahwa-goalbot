// Wave 6 P2 — G3: F-G3-02 dead espn_post seal; F-G3-03 S.delete phantom memo;
// F-G3-04 monthly-counter refund clobber (partial: refund half — see header);
// F-G3-05 storyPublish budget keeps key; F-G3-06 htGoalGate grid prefetch.
// Run against pristine main 6136a11c: the fix checks FAIL, pins PASS.
//
// F-G3-04 NOTE: the finding prescribes kcIncr, but count:/apcount: are KV_ONLY
// keys (worker.js KV_ONLY regex) whose store of record is raw KV — the QuotaDO
// takes only `state` (no KV binding), so a kcIncr would write a DO-side shadow
// invisible to STATE.get, the cap gate and the ?stat page. The atomic-increment
// half is therefore NOT fixable without a counter-store migration (flagged in
// PROGRESS.md). The refund half IS fixed: a Make refusal re-reads the counter
// and decrements once instead of writing back the stale pre-increment value.
import GOALBOT, * as W from "./worker.js";
const { koSealSource, htGoalGate, hasInMatchPost, wrapState, kvbReset, kvCacheClear, postStory, koPublish } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

function makeMapEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}

// DO stub that counts every stub.fetch call (each = one DO round-trip).
function makeDoEnv({ delThrows = false, putThrows = true } = {}) {
  let calls = 0;
  const handle = async (b) => {
    if (b.op === "kc_mget") return { ok: true, m: {} };
    if (b.op === "kc_put") { if (putThrows) throw new Error("do down"); return { ok: true }; }
    if (b.op === "kc_del") { if (delThrows) throw new Error("do down"); return { ok: true }; }
    if (b.op === "kc_mput") { if (putThrows) throw new Error("do down"); return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    return { ok: true };
  };
  const stub = { fetch: async (_u, opts) => { calls++; return { json: async () => handle(JSON.parse(opts.body)) }; } };
  const QUOTA = { idFromName: () => "page", get: () => stub };
  return { QUOTA, calls: () => calls };
}

// ---------- F-G3-02: dead espn_post branch ----------
{
  const env = makeMapEnv();
  const fx = { fmId: "123", day: "20261203", home: "Arsenal", away: "Chelsea", hs: 1, as: 0 };
  const r = await koSealSource(env, fx, {}, { espnPost: true });
  check("G3-02 bare ctx.espnPost never seals", r !== "espn_post", JSON.stringify(r));
  const r2 = await koSealSource(env, { fmId: "124", day: "20261203", home: "Arsenal", away: "Chelsea", hs: 1, as: 0 }, { why: "C3-espn-final" }, {});
  check("G3-02 pin: C3-espn-final still seals as espn_final", r2 === "espn_final", JSON.stringify(r2));
}

// ---------- F-G3-03: S.delete must not leave a phantom memo null ----------
{
  kvbReset(); kvCacheClear();
  const store = new Map();
  const rawKV = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { throw new Error("kv down"); },
  };
  rawKV.raw = rawKV;
  const { QUOTA } = makeDoEnv({ delThrows: true, putThrows: true });
  const env = wrapState({ KV_BUDGET: "false", STATE: rawKV, QUOTA });
  store.set("t2day:ucl", "SEAL");
  const ok = await env.STATE.delete("t2day:ucl");
  check("G3-03 failed delete reports false", ok === false, String(ok));
  check("G3-03 re-read after failed delete returns the stored value (no phantom null)", (await env.STATE.get("t2day:ucl")) === "SEAL", JSON.stringify(await env.STATE.get("t2day:ucl")));
}
{
  kvbReset(); kvCacheClear();
  const store = new Map();
  const rawKV = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  rawKV.raw = rawKV;
  const { QUOTA } = makeDoEnv({ delThrows: false, putThrows: false });
  const env = wrapState({ KV_BUDGET: "false", STATE: rawKV, QUOTA });
  store.set("t2day:ucl", "SEAL");
  const ok = await env.STATE.delete("t2day:ucl");
  check("G3-03 pin: successful delete still reads null", ok === true && (await env.STATE.get("t2day:ucl")) === null, String(ok) + " / " + JSON.stringify(await env.STATE.get("t2day:ucl")));
}

// ---------- F-G3-04 (refund half): Make refusal must not clobber a concurrent increment ----------
{
  const env = makeMapEnv({ MAKE_WEBHOOK: "https://example.com/make", ENABLED: "true" });
  const mon = "count:" + new Date().toISOString().slice(0, 7);
  await env.STATE.put(mon, "10");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("example.com/make")) {
      await env.STATE.put(mon, "12"); // a concurrent tick increments twice mid-flight
      return { ok: false, status: 500, json: async () => ({}) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const r = await koPublish(env, "🔔 انطلاق المباراة: أرسنال ضد تشيلسي", "", false, { id: "espn:1", home: "Arsenal", away: "Chelsea", date: new Date().toISOString() }, "ko", "detector");
  check("G3-04 koPublish Make refusal returns make_failed", r.via === "make_failed", JSON.stringify(r));
  check("G3-04 refund decrements the CURRENT value once (12 -> 11, not stale 10)", (await env.STATE.get(mon)) === "11", await env.STATE.get(mon));
  globalThis.fetch = realFetch;
}

// ---------- F-G3-05: storyPublish "budget" releases the story key ----------
{
  const env = makeMapEnv({ BUFFER_ON: "true", BUFFER_KEY: "dummy", STORY_PLAN: "true" });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Too many subrequests by single Worker invocation"); };
  const res = await postStory(env, { kind: "goal", key: "cG3F5KEY", big: false }, "هدف عربي", "", "https://res.cloudinary.com/x/image/upload/story.jpg");
  globalThis.fetch = realFetch;
  const spKey = [...env._store.keys()].find((k) => k.startsWith("spfb:"));
  const st = spKey ? JSON.parse(env._store.get(spKey) || "{}") : {};
  check("G3-05 budget story returns res=budget (not published)", res && res.res === "budget", JSON.stringify(res));
  check("G3-05 budget releases the story key (not marked for 72h)", !(st.keys && st.keys["cG3F5KEY"]), JSON.stringify(st.keys));
}

// ---------- F-G3-06: grid probes are prefetched (one kc_mget), not one DO call per cell ----------
{
  kvbReset(); kvCacheClear();
  const store = new Map();
  const rawKV = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  rawKV.raw = rawKV;
  const doEnv = makeDoEnv({ delThrows: false, putThrows: false });
  const env = wrapState({ KV_BUDGET: "false", STATE: rawKV, QUOTA: doEnv.QUOTA });
  const before = doEnv.calls();
  const r = await htGoalGate(env, "123", "4-3", 0, true);
  const used = doEnv.calls() - before;
  // W7-G3-NEW-01 (trio 3/3 (c)): the mcgoalidx warm is DROPPED (warmOnly is
  // empty by design), so the fallback index read in postedGoalMinutes is now
  // an un-warmed memo miss costing ONE extra kc_mget on the hold path. The
  // pin's intent still holds — the 19-cell grid costs ONE kc_mget, not one DO
  // call per cell — and the total is 3 = prefetch(1) + kc_stats(1) + the
  // fallback index read(1). The +1 is the accepted cost of the drop
  // (comparison §3); restoring it is a one-line warmOnly push, never a count.
  check("G3-06 htGoalGate 4-3 grid costs <= 3 DO calls (prefetch, not 19)", used <= 3, "DO calls=" + used + " result=" + JSON.stringify(r));
}
{
  kvbReset(); kvCacheClear();
  const store = new Map();
  const rawKV = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  rawKV.raw = rawKV;
  const doEnv = makeDoEnv({ delThrows: false, putThrows: false });
  const env = wrapState({ KV_BUDGET: "false", STATE: rawKV, QUOTA: doEnv.QUOTA });
  const before = doEnv.calls();
  const r = await hasInMatchPost(env, "123", "4", "3");
  const used = doEnv.calls() - before;
  // 2026-12-08 (Q-071): same accepted +1 as the htGoalGate pin above
  // (W7-G3-NEW-01 mcgoalidx warm dropped): prefetch(1) + kc_stats(1) +
  // the fallback index read(1) = 3. The old <= 2 pin predates the drop.
  check("G3-06 hasInMatchPost 4-3 grid costs <= 3 DO calls (prefetch, not 19)", used <= 3, "DO calls=" + used + " result=" + JSON.stringify(r));
}

console.log(`\nG3-P2: ${pass} pass / ${fail} fail`);
if (fail) process.exitCode = 1;
