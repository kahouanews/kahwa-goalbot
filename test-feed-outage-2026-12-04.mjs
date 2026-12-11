// test-feed-outage-2026-12-04.mjs — 3 Dec 2026 22:15-22:37Z feed stall:
// D1 no timeout on the Bluesky actor fetches (a hung upstream stalled the feed
// silently until the platform killed the invocation); D2 the split retry re-called
// the identical transport, then skipped forever.
//
// What is proven here (unit level, before ANY deploy):
//  T1. A hung actor fetch fails fast (FEED_ACTOR_TIMEOUT_MS via __feedTest):
//      bounded elapsed, feed_actor_err per actor, feedJob ok:false, NO lastrun.
//  T2. A split whose FEED_SELF binding fails retries via the URL transport
//      ("split-recovered", via=url in the guard rows) — not the identical call.
//  T2c. feedCallVia selection: default binding-first, preferVia "url" / "binding"
//      pick the other transport, null when no transport exists.
//  T3. Source pins: both Bluesky fetches carry AbortSignal.timeout(...), the
//      split retry passes the alternate via, the timeout constant exists.
//
// Run: node test-feed-outage-2026-12-04.mjs   (exit 1 on any FAIL)
// FAILS on main (no timeout, identical retry, no hook) — PASSES on the branch.
import * as W from "./worker.js";
import { readFileSync } from "node:fs";
const { feedJob, feedSplitTick, feedCallSelf, feedCallVia, guardFlush, wrapState } = W;
const __feedTest = W.__feedTest;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;

// ---------- mock Durable Object + wrapped env (same shape as test-feed-split.mjs) ----------
function makeDo() {
  const st = new Map();
  const ops = {};
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    ops[b.op] = (ops[b.op] || 0) + 1;
    if (b.op === "kc_mget") {
      const m = {};
      for (const k of (b.keys || []).slice(0, 128)) {
        const e = st.get(K(k));
        if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v };
      }
      return { ok: true, m };
    }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") {
      for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); }
      return { ok: true, n: (b.items || []).length };
    }
    if (b.op === "kc_claim") {
      const e = st.get(K(b.k));
      if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v };
      st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 });
      return { ok: true };
    }
    if (b.op === "kc_claims") {
      const results = [];
      for (const it of (b.items || []).slice(0, 128)) {
        const e = st.get(K(it.k));
        if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v });
        else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); }
      }
      return { ok: true, results };
    }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") {
      return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _ops: ops, _st: st };
}
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _ops, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ...vars, STATE, QUOTA, _store: store, _doStore: _st, _doOps: _ops };
  return wrapState(raw);
}
const guardRows = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]"); };
const guardWhats = async (env) => (await guardRows(env)).map((l) => l.what);

// ---------- T1: hung actor fails fast ----------
{
  const hookOk = __feedTest && typeof __feedTest.setActorTimeoutMs === "function";
  check("T1 hook __feedTest.setActorTimeoutMs exists", hookOk);
  if (hookOk) {
    // A fetch that never resolves but honours the abort signal (like real fetch).
    globalThis.fetch = (url, opts = {}) => {
      const u = String(url);
      if (u.includes("public.api.bsky.app")) {
        return new Promise((_resolve, reject) => {
          const sig = opts && opts.signal;
          if (!sig) return; // no signal on main: never settles
          if (sig.aborted) { reject(sig.reason); return; }
          sig.addEventListener("abort", () => reject(sig.reason), { once: true });
        });
      }
      throw new Error("unexpected fetch: " + u.slice(0, 120));
    };
    __feedTest.setActorTimeoutMs(50);
    const env = makeEnv();
    const t0 = Date.now();
    let result = null, timedOut = false, threw = null;
    try {
      result = await Promise.race([
        feedJob(env, {}),
        new Promise((_res, rej) => setTimeout(() => rej(new Error("TEST-TIMEOUT")), 5000)),
      ]);
    } catch (e) { if (e && e.message === "TEST-TIMEOUT") timedOut = true; else threw = e; }
    const elapsed = Date.now() - t0;
    check("T1 hung actor fails fast: job settles (<1000 ms, 15 x 50 ms timeouts)", !timedOut && elapsed < 1000, "timedOut=" + timedOut + " elapsed=" + elapsed + "ms threw=" + (threw ? String(threw) : ""));
    check("T1 hung actor fails fast: feedJob reports ok:false", result !== null && result.ok === false, JSON.stringify(result));
    const rows = await guardRows(env);
    const actorErrs = rows.filter((l) => l.what === "feed_actor_err");
    check("T1 hung actor fails fast: one feed_actor_err per actor (15)", actorErrs.length === 15, "got " + actorErrs.length);
    check("T1 hung actor fails fast: feed_job_err logged", rows.some((l) => l.what === "feed_job_err"));
    check("T1 hung actor fails fast: NO feed:lastrun written (never claims success)", (await env.STATE.get("feed:lastrun")) === null);
    __feedTest.setActorTimeoutMs(10000);
    globalThis.fetch = realFetch;
  } else {
    check("T1 hung actor fails fast: job settles (<1000 ms)", false, "__feedTest hook missing (main)");
    check("T1 hung actor fails fast: feedJob reports ok:false", false, "__feedTest hook missing (main)");
    check("T1 hung actor fails fast: one feed_actor_err per actor (15)", false, "__feedTest hook missing (main)");
    check("T1 hung actor fails fast: feed_job_err logged", false, "__feedTest hook missing (main)");
    check("T1 hung actor fails fast: NO feed:lastrun written", false, "__feedTest hook missing (main)");
  }
}

// ---------- T2: split retry uses the OTHER transport ----------
const makeBinding = (behavior) => {
  const calls = [];
  return { calls, fetch: async (req) => { calls.push({ url: req.url, key: req.headers.get("x-kahwa-key") }); return behavior(req); } };
};
{
  const binding = makeBinding(async () => { throw new Error("binding down"); });
  const env = makeEnv({ FEED_SELF: binding });
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  let jobCalls = [];
  let bskyCalls = 0;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("public.api.bsky.app")) { bskyCalls++; return { ok: true, status: 200, json: async () => ({ feed: [] }) }; }
    if (u.includes("/?job=feed")) {
      jobCalls.push(u);
      return { ok: true, status: 200, json: async () => ({ ok: true, dry: false, posted: 0, ms: 5 }) };
    }
    throw new Error("unexpected fetch: " + u.slice(0, 120));
  };
  const r = await feedSplitTick(env);
  check("T2 binding-down retry: returns 'split-recovered'", r === "split-recovered", String(r));
  check("T2 binding-down retry: binding called ONCE (initial only, never retried)", binding.calls.length === 1, "got " + binding.calls.length);
  check("T2 binding-down retry: exactly one URL self-fetch (the retry)", jobCalls.length === 1, JSON.stringify(jobCalls));
  check("T2 binding-down retry: 0 feed fetches (no inline run)", bskyCalls === 0, String(bskyCalls));
  const rows = await guardRows(env);
  const whats = rows.map((l) => l.what);
  check("T2 binding-down retry: logs feed_split_fail + feed_split_ok + feed_watchdog_recover", whats.includes("feed_split_fail") && whats.includes("feed_split_ok") && whats.includes("feed_watchdog_recover"), JSON.stringify(whats));
  const okRow = rows.find((l) => l.what === "feed_split_ok");
  const okTags = (okRow && (okRow.issues || okRow.tags)) || [];
  check("T2 binding-down retry: feed_split_ok carries via=url", Array.isArray(okTags) && okTags.includes("via=url"), JSON.stringify(okTags));
  globalThis.fetch = realFetch;
}

// ---------- T2c: feedCallVia selection ----------
{
  const viaOk = typeof feedCallVia === "function";
  check("T2c feedCallVia is exported", viaOk);
  if (viaOk) {
    const bindingEnv = makeEnv({ FEED_SELF: makeBinding(async () => ({})) });
    const urlEnv = makeEnv();
    const noneEnv = makeEnv({ SELF_URL: "" });
    check("T2c default: binding-first when a binding exists", feedCallVia(bindingEnv) === "binding");
    check("T2c default: url when no binding exists", feedCallVia(urlEnv) === "url");
    check("T2c default: null when no transport exists", feedCallVia(noneEnv) === null);
    check("T2c preferVia=url: url when SELF_URL exists", feedCallVia(bindingEnv, "url") === "url");
    check("T2c preferVia=url: binding when no SELF_URL (graceful fallback)", feedCallVia(makeEnv({ SELF_URL: "", FEED_SELF: makeBinding(async () => ({})) }), "url") === "binding");
    check("T2c preferVia=binding: binding when it exists", feedCallVia(bindingEnv, "binding") === "binding");
    check("T2c preferVia=binding: url when no binding (graceful fallback)", feedCallVia(urlEnv, "binding") === "url");
  } else {
    for (const n of ["default: binding-first", "default: url", "default: null", "preferVia=url: url", "preferVia=url: binding fallback", "preferVia=binding: binding", "preferVia=binding: url fallback"]) check("T2c " + n, false, "feedCallVia missing (main)");
  }
}

// ---------- T3: source pins ----------
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf-8");
  const bskyLines = src.split("\n").filter((l) => l.includes("public.api.bsky.app"));
  // BL-04D E10 PR-A: the actor fetch moved into feedFetchActor (pageUrl
  // builder + first-page and paging fetches); the scorer-history fetch is
  // the other Bluesky line. Pin: 2 domain lines, and ALL THREE fetch sites
  // (first page, paging, scorer history) carry the actor timeout.
  check("T3 Bluesky domain lines exist (2: pageUrl builder + scorer history)", bskyLines.length === 2, "got " + bskyLines.length);
  const actorFetchLines = src.split("\n").filter((l) => l.includes("fetch(pageUrl("));
  check("T3 all Bluesky fetches carry AbortSignal.timeout(FEED_ACTOR_TIMEOUT_MS)", actorFetchLines.length === 2 && actorFetchLines.every((l) => l.includes("AbortSignal.timeout(FEED_ACTOR_TIMEOUT_MS)")) && bskyLines.some((l) => l.includes("AbortSignal.timeout(FEED_ACTOR_TIMEOUT_MS)")));
  check("T3 timeout constant exists (let, 10000 ms)", src.includes("let FEED_ACTOR_TIMEOUT_MS = 10000;"));
  check("T3 test hook __feedTest exists", src.includes("export const __feedTest = { setActorTimeoutMs"));
  check("T3 split retry passes the alternate via (preferVia)", src.includes("feedCallSelf(env, \"/?job=feed\", FEED_SPLIT_TIMEOUT_MS, retryVia)"));
  check("T3 split retry computes the other transport via feedCallVia", src.includes("feedCallVia(env)") && src.includes("firstVia === \"binding\" ? \"url\" : \"binding\""));
  check("T3 feed_split_skip logs the retry via", src.includes("\"via=\" + actualRetryVia"));
}

globalThis.fetch = realFetch;
console.log(`\nfeed-outage: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
