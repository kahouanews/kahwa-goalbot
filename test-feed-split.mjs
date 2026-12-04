// test-feed-split — the 2026-11-22 structural cure: feed loop in its own
// invocation (fresh 50-fetch budget) via QUOTA_KEY-gated /?job=feed, with an
// inline fallback and a feed:lastrun watchdog.
//
// What is proven here (unit level, before ANY deploy):
//  1. feedSelfUrl returns THIS worker's URL only — never LIVE_URL (the monobb
//     copy); null when SELF_URL is unset -> inline, never another worker.
//  2. feedWatchdogStale thresholds (null = bootstrap, fresh = ok, stale = broken).
//  3. feedAuthOk gate (header / k= / wrong / missing / no key configured).
//  4. feedJob dry: read-only (no posts, no HWM writes, no lastrun).
//  5. feedJob live: writes feed:lastrun on success, never on failure.
//  6. feedJob probe=self: transport proof — callee shape distinguishes THIS
//     worker's feed job ({ok,dry}) from an old build (run() ARRAY).
//  7. feedSplitTick: split path (no inline run); on fetch throw, on callee
//     ok:false, and on a stale lastrun the tick is SKIPPED — no inline run
//     (2026-11-25 subrequest-budget fix: the inline run inside the loaded
//     scheduled invocation is the proven budget bomb — 2026-11-25 05:53Z
//     feed_inline_err "Too many subrequests", 2026-11-24 23:06Z same). A
//     stale lastrun still ATTEMPTS the split; SELF_URL unset -> inline
//     without any fetch (the only inline path left).
//  8. A failed feed never claims success (no lastrun on throw).
//  9. Service binding to self (Stage 1.5): feedCallSelf prefers the
//     FEED_SELF binding (internal host, key header, no global fetch) and
//     falls back to the URL fetch; throws when neither transport exists;
//     probe=self reports via:"binding"; feedSplitTick splits via the
//     binding and falls back inline when the binding throws.
// 10. Stage 2 wiring pin: the per-minute scheduled chain calls
//     feedSplitTick, not run() directly (source-level pin; scheduled()
//     itself cannot run in a unit test).
// Dedupe itself (no double-post from two feed runs) rests on claimOnce/evK,
// already covered by test-dup-goal-fix (49/0); the split calls the SAME run(),
// never a copy — that identity is what these tests pin down.
import { feedJob, feedSplitTick, feedSelfUrl, feedCallSelf, feedHasTransport, feedWatchdogStale, feedAuthOk, FEED_SPLIT_STALE_MS, guardFlush, wrapState, kvbReset } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;

// ---------- mock Durable Object (healthy): kc_*/sp_*/quota ops in memory ----------
// KV BURN FIX (2026-11-23): the test envs must be WRAPPED (like live — fetchMain
// and scheduled() both wrap env0), so state lands in the DO and guardFlush routes
// via putBatched. The old raw envs made guardWhats depend on guardFlush's raw-KV
// fallback — the very bug that burned 1,084 raw puts/day. This mock is the same
// shape as test-kv-burn-2026-11-23.mjs's makeDo.
function makeDo() {
  const st = new Map(); // "kc:<key>" -> {v, e} | {tomb, e}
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
  return wrapState(raw); // live path: fetchMain/scheduled wrap env0 — the test must too
}
const mockReq = (url, keyHeader = null, kParam = null) => {
  const u = new URL(url + (kParam ? (url.includes("?") ? "&" : "?") + "k=" + kParam : ""));
  return { url: u.toString(), headers: { get: (h) => h.toLowerCase() === "x-kahwa-key" ? keyHeader : null } };
};
const drainGuard = async () => { await guardFlush(makeEnv()); }; // flush any leftover buffered lines into a throwaway env
const guardWhats = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]").map((l) => l.what); };
// DO-backed keys (the wrapped env writes state to the DO, not the raw store)
const doKeys = (env, prefix) => [...env._doStore.keys()].filter((k) => k.startsWith("kc:" + prefix)).map((k) => k.slice(3));

// ---------- (1) feedSelfUrl ----------
check("feedSelfUrl returns SELF_URL", feedSelfUrl(makeEnv()) === "https://kahwa-goalbot.tffhjhfxdguu.workers.dev");
check("feedSelfUrl strips trailing slashes", feedSelfUrl(makeEnv({ SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev///" })) === "https://kahwa-goalbot.tffhjhfxdguu.workers.dev");
check("feedSelfUrl null when SELF_URL unset", feedSelfUrl(makeEnv({ SELF_URL: "" })) === null);
check("feedSelfUrl NEVER falls back to LIVE_URL (monobb copy)", feedSelfUrl(makeEnv({ SELF_URL: "", LIVE_URL: "https://kahwa-goalbot.monobb558.workers.dev" })) === null);
check("feedSelfUrl null when env has neither", feedSelfUrl({ STATE: {} }) === null);

// ---------- (2) feedWatchdogStale ----------
{
  const now = Date.now();
  check("watchdog: null lastrun = bootstrap, NOT stale", feedWatchdogStale(null, now) === false);
  check("watchdog: fresh 60s = not stale", feedWatchdogStale(new Date(now - 60000).toISOString(), now) === false);
  check("watchdog: just under threshold = not stale", feedWatchdogStale(new Date(now - FEED_SPLIT_STALE_MS + 1000).toISOString(), now) === false);
  check("watchdog: just over threshold = stale", feedWatchdogStale(new Date(now - FEED_SPLIT_STALE_MS - 1000).toISOString(), now) === true);
  check("watchdog: 10 min old = stale", feedWatchdogStale(new Date(now - 600000).toISOString(), now) === true);
  check("watchdog: garbage lastrun = not stale (fail-open)", feedWatchdogStale("not-a-date", now) === false);
}

// ---------- (3) feedAuthOk ----------
{
  const env = makeEnv();
  check("auth: correct header passes", feedAuthOk(mockReq("https://x/?job=feed", "test-quota-key"), env) === true);
  check("auth: correct k= param passes", feedAuthOk(mockReq("https://x/?job=feed", null, "test-quota-key"), env) === true);
  check("auth: wrong key fails", feedAuthOk(mockReq("https://x/?job=feed", "wrong"), env) === false);
  check("auth: missing key fails", feedAuthOk(mockReq("https://x/?job=feed"), env) === false);
  check("auth: no QUOTA_KEY configured fails", feedAuthOk(mockReq("https://x/?job=feed", "test-quota-key"), makeEnv({ QUOTA_KEY: "" })) === false);
}

// ---------- fetch stub ----------
// jobCalls records every self-fetch (job URL); bskyMode controls the feed fetch.
let jobCalls = [];
let bskyMode = "empty"; // "empty" | "throw"
let bskyCalls = 0;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("bsky.app")) {
    bskyCalls++;
    if (bskyMode === "throw") throw new Error("bsky down");
    return { ok: true, status: 200, json: async () => ({ feed: [] }) };
  }
  if (u.includes("/?job=feed")) {
    jobCalls.push({ url: u, key: opts && opts.headers ? opts.headers["x-kahwa-key"] : null });
    return jobBehavior(u);
  }
  throw new Error("unexpected fetch: " + u);
};
let jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: true, posted: 0 }) });

// ---------- (4) feedJob dry: read-only ----------
{
  await drainGuard();
  const env = makeEnv();
  jobCalls = []; bskyMode = "empty";
  const r = await feedJob(env, { dry: true });
  check("feedJob dry returns ok:true dry:true posted:0", r.ok === true && r.dry === true && r.posted === 0, JSON.stringify(r));
  check("feedJob dry writes NO feed:lastrun", (await env.STATE.get("feed:lastrun")) === null);
  check("feedJob dry writes NO last:* marks (raw store or DO)", [...env._store.keys()].filter((k) => k.startsWith("last:")).length === 0 && doKeys(env, "last:").length === 0);
  check("feedJob dry makes no self-fetch", jobCalls.length === 0);
}

// ---------- (5) feedJob live: lastrun on success, never on failure ----------
{
  await drainGuard();
  const env = makeEnv();
  jobCalls = []; bskyMode = "empty";
  const r = await feedJob(env, {});
  check("feedJob live returns ok:true posted:0", r.ok === true && r.posted === 0, JSON.stringify(r));
  const lr = await env.STATE.get("feed:lastrun");
  check("feedJob live writes feed:lastrun (parseable ISO)", !!lr && !isNaN(Date.parse(lr)), String(lr));
  check("feedJob live logs feed_job_ok", (await guardWhats(env)).includes("feed_job_ok"));
}
{
  await drainGuard();
  const env = makeEnv();
  jobCalls = []; bskyMode = "throw";
  const r = await feedJob(env, {});
  check("feedJob live with dying feed returns ok:false", r.ok === false, JSON.stringify(r));
  check("feedJob live with dying feed writes NO lastrun (never claims success)", (await env.STATE.get("feed:lastrun")) === null);
  check("feedJob live with dying feed logs feed_job_err", (await guardWhats(env)).includes("feed_job_err"));
  bskyMode = "empty";
}

// ---------- (6) feedJob probe=self: transport proof ----------
{
  await drainGuard();
  const env = makeEnv();
  jobCalls = [];
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: true, posted: 0 }) });
  const r = await feedJob(env, { probe: "self" });
  check("probe=self OK when callee is this worker's feed job", r.ok === true && r.calleeShapeOk === true, JSON.stringify(r));
  check("probe=self calls the dry job URL with the key header", jobCalls.length === 1 && jobCalls[0].url.includes("/?job=feed&dry=1") && jobCalls[0].key === "test-quota-key", JSON.stringify(jobCalls));
}
{
  await drainGuard();
  const env = makeEnv();
  jobCalls = [];
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => [1, 2] }); // old build: /?job=feed falls through to run() -> ARRAY
  const r = await feedJob(env, { probe: "self" });
  check("probe=self FAILS on old-build array response (not this worker)", r.ok === false && r.callee === "array (old build)", JSON.stringify(r));
}
{
  await drainGuard();
  const env = makeEnv();
  jobCalls = [];
  jobBehavior = async () => { throw new Error("self-fetch blocked"); };
  const r = await feedJob(env, { probe: "self" });
  check("probe=self FAILS when the self-fetch throws", r.ok === false, JSON.stringify(r));
}
{
  await drainGuard();
  const env = makeEnv({ SELF_URL: "" });
  jobCalls = [];
  const r = await feedJob(env, { probe: "self" });
  check("probe=self FAILS with SELF_URL unset (no fetch attempted)", r.ok === false && jobCalls.length === 0, JSON.stringify(r));
}

// ---------- (7) feedSplitTick ----------
{
  // split path: fresh lastrun, callee ok -> "split", no inline run, no extra lastrun write by caller
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  const before = await env.STATE.get("feed:lastrun");
  jobCalls = []; bskyMode = "empty";
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: false, posted: 0, ms: 5 }) });
  const r = await feedSplitTick(env);
  check("feedSplitTick split: returns 'split'", r === "split", String(r));
  check("feedSplitTick split: exactly one self-fetch, live (no dry)", jobCalls.length === 1 && jobCalls[0].url.includes("/?job=feed") && !jobCalls[0].url.includes("dry=1"), JSON.stringify(jobCalls));
  check("feedSplitTick split: caller does NOT rewrite lastrun (callee owns it)", (await env.STATE.get("feed:lastrun")) === before);
  check("feedSplitTick split: logs feed_split_ok", (await guardWhats(env)).includes("feed_split_ok"));
}
{
  // 2026-11-25 (subrequest-budget fix): fetch throw -> SKIPPED, never inline; the HWM does not advance, the next tick retries the split
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  const before = await env.STATE.get("feed:lastrun");
  jobCalls = []; bskyCalls = 0; bskyMode = "empty";
  jobBehavior = async () => { throw new Error("self-fetch blocked"); };
  const r = await feedSplitTick(env);
  check("feedSplitTick fetch-throw: returns 'skipped' (never inline)", r === "skipped", String(r));
  check("feedSplitTick fetch-throw: 2 split attempts (initial + one D3 retry), 0 feed fetches", jobCalls.length === 2 && bskyCalls === 0, JSON.stringify({ jobCalls, bskyCalls })); // 2026-11-29 (Auxerre fix, trio D3): one auto-recovery retry of the split call — exactly 2 attempts, never a 3rd. (Trio Q6 note: the "N=3 cap" does NOT govern this retry — mcunk caps mustCover re-sweeps, not feed splits; the live code does exactly one retry, verified. The 4th-re-sweep assertion lives in test-auxerre-ko-order §3 + the replay.)
  check("feedSplitTick fetch-throw: lastrun UNCHANGED (HWM held)", (await env.STATE.get("feed:lastrun")) === before);
  const whats = await guardWhats(env);
  check("feedSplitTick fetch-throw: logs feed_split_fail + feed_split_skip, NO feed_inline_fallback", whats.includes("feed_split_fail") && whats.includes("feed_split_skip") && !whats.includes("feed_inline_fallback"), JSON.stringify(whats));
}
{
  // 2026-11-25 (subrequest-budget fix): callee ok:false -> SKIPPED, never inline
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  jobCalls = []; bskyCalls = 0;
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, err: "boom" }) });
  const r = await feedSplitTick(env);
  check("feedSplitTick callee ok:false: returns 'skipped'", r === "skipped", String(r));
  check("feedSplitTick callee ok:false: 0 feed fetches", bskyCalls === 0, String(bskyCalls));
  const whats = await guardWhats(env);
  check("feedSplitTick callee ok:false: logs feed_split_fail + feed_split_skip", whats.includes("feed_split_fail") && whats.includes("feed_split_skip"), JSON.stringify(whats));
}
{
  // 2026-11-25 (subrequest-budget fix): stale lastrun + healthy split -> the split IS attempted (a stale lastrun means the callee has not completed recently, not that it cannot run now)
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 600000).toISOString());
  jobCalls = []; bskyCalls = 0; bskyMode = "empty";
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: false, posted: 0, ms: 5 }) });
  const r = await feedSplitTick(env);
  check("feedSplitTick stale + healthy split: returns 'split'", r === "split", String(r));
  check("feedSplitTick stale + healthy split: exactly 1 self-fetch, 0 feed fetches", jobCalls.length === 1 && bskyCalls === 0, JSON.stringify({ jobCalls, bskyCalls }));
  const whats = await guardWhats(env);
  check("feedSplitTick stale + healthy split: logs feed_watchdog_stale + feed_split_ok", whats.includes("feed_watchdog_stale") && whats.includes("feed_split_ok"), JSON.stringify(whats));
}
{
  // 2026-11-25 (subrequest-budget fix): stale lastrun + broken split -> SKIPPED, never inline; lastrun stays stale so the next tick retries the split
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 600000).toISOString());
  const before = await env.STATE.get("feed:lastrun");
  jobCalls = []; bskyCalls = 0; bskyMode = "empty";
  jobBehavior = async () => { throw new Error("self-fetch blocked"); };
  const r = await feedSplitTick(env);
  check("feedSplitTick stale + split throws: returns 'skipped'", r === "skipped", String(r));
  check("feedSplitTick stale + split throws: 2 split attempts (initial + one D3 retry), 0 feed fetches", jobCalls.length === 2 && bskyCalls === 0, JSON.stringify({ jobCalls, bskyCalls })); // 2026-11-29 (Auxerre fix, trio D3): as above — exactly 2 attempts, never a 3rd
  check("feedSplitTick stale + split throws: lastrun UNCHANGED", (await env.STATE.get("feed:lastrun")) === before);
  const whats = await guardWhats(env);
  check("feedSplitTick stale + split throws: logs feed_watchdog_stale + feed_split_fail + feed_split_skip, NO feed_inline_fallback", whats.includes("feed_watchdog_stale") && whats.includes("feed_split_fail") && whats.includes("feed_split_skip") && !whats.includes("feed_inline_fallback"), JSON.stringify(whats));
}
{
  // SELF_URL unset -> inline without any fetch
  await drainGuard();
  const env = makeEnv({ SELF_URL: "" });
  jobCalls = []; bskyMode = "empty";
  jobBehavior = async () => { throw new Error("must not be called"); };
  const r = await feedSplitTick(env);
  check("feedSplitTick no SELF_URL: returns 'inline-nouserlf'", r === "inline-nouserlf", String(r));
  check("feedSplitTick no SELF_URL: NO fetch attempted", jobCalls.length === 0);
  check("feedSplitTick no SELF_URL: lastrun written by inline run", !isNaN(Date.parse(await env.STATE.get("feed:lastrun") || "")));
}

// ---------- (8) two sequential live feed jobs: idempotent on an empty feed ----------
{
  await drainGuard();
  const env = makeEnv();
  bskyMode = "empty";
  const r1 = await feedJob(env, {});
  const r2 = await feedJob(env, {});
  check("two sequential live feedJobs both ok, lastrun present", r1.ok === true && r2.ok === true && !isNaN(Date.parse(await env.STATE.get("feed:lastrun") || "")), JSON.stringify([r1, r2]));
}

// ---------- (9) service binding to self (Stage 1.5): URL self-fetch is DEAD (HTTP 404 live), the FEED_SELF binding is the primary transport ----------
// Binding mock: records the Request (internal host, key header) and answers like a live feed job.
const makeBinding = (behavior) => {
  const calls = [];
  return { calls, fetch: async (req) => { calls.push({ url: req.url, key: req.headers.get("x-kahwa-key") }); return behavior(req); } };
};
const okJob = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: true, posted: 0 }) });
{
  await drainGuard();
  const binding = makeBinding(okJob);
  const env = makeEnv({ FEED_SELF: binding });
  jobCalls = [];
  const { res, via } = await feedCallSelf(env, "/?job=feed&dry=1", 30000);
  const j = await res.json();
  check("feedCallSelf binding: uses FEED_SELF.fetch, via=binding", via === "binding" && binding.calls.length === 1, via);
  check("feedCallSelf binding: internal host, dry path, key header", binding.calls[0].url === "https://feed-self/?job=feed&dry=1" && binding.calls[0].key === "test-quota-key", JSON.stringify(binding.calls));
  check("feedCallSelf binding: callee body is the feed job", j.ok === true && j.dry === true, JSON.stringify(j));
  check("feedCallSelf binding: NO global fetch (URL transport untouched)", jobCalls.length === 0);
}
{
  await drainGuard();
  const env = makeEnv(); // no binding -> URL fallback
  jobCalls = [];
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: true, posted: 0 }) });
  const { res, via } = await feedCallSelf(env, "/?job=feed&dry=1", 30000);
  check("feedCallSelf no binding: falls back to URL, via=url", via === "url" && jobCalls.length === 1, via + " " + JSON.stringify(jobCalls));
  check("feedCallSelf no binding: callee body is the feed job", (await res.json()).ok === true);
}
{
  const env = makeEnv({ SELF_URL: "" }); // no binding, no URL -> throws (never fetches another worker)
  let threw = false;
  try { await feedCallSelf(env, "/?job=feed&dry=1", 30000); } catch (e) { threw = /no feed transport/.test(String(e && e.message)); }
  check("feedCallSelf no transport: throws 'no feed transport'", threw);
  check("feedHasTransport: binding=true, url=true, neither=false", feedHasTransport(makeEnv({ FEED_SELF: makeBinding(okJob) })) === true && feedHasTransport(makeEnv()) === true && feedHasTransport(makeEnv({ SELF_URL: "" })) === false);
}
{
  // probe=self via binding even with SELF_URL unset — the binding replaces the URL dependency entirely
  await drainGuard();
  const env = makeEnv({ SELF_URL: "", FEED_SELF: makeBinding(okJob) });
  jobCalls = [];
  const r = await feedJob(env, { probe: "self" });
  check("probe=self via binding: ok:true via=binding with SELF_URL unset", r.ok === true && r.via === "binding" && r.calleeShapeOk === true, JSON.stringify(r));
  check("probe=self via binding: NO global fetch", jobCalls.length === 0);
}
{
  // feedSplitTick via binding -> "split", no global fetch, feed_split_ok logged
  await drainGuard();
  const binding = makeBinding(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: false, posted: 0, ms: 5 }) }));
  const env = makeEnv({ FEED_SELF: binding });
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  jobCalls = []; bskyMode = "empty";
  const r = await feedSplitTick(env);
  check("feedSplitTick via binding: returns 'split'", r === "split", String(r));
  check("feedSplitTick via binding: binding called once, live path (no dry)", binding.calls.length === 1 && binding.calls[0].url === "https://feed-self/?job=feed", JSON.stringify(binding.calls));
  check("feedSplitTick via binding: NO global fetch", jobCalls.length === 0);
  check("feedSplitTick via binding: logs feed_split_ok", (await guardWhats(env)).includes("feed_split_ok"));
}
{
  // 2026-12-04 (feed-outage fix F2): feedSplitTick binding throw -> the retry
  // uses the OTHER transport (URL self-fetch) instead of re-calling the dead
  // binding — the split RECOVERS when the URL transport works. Never inline:
  // the feed still runs in its own invocation (fresh budget), 0 feed fetches.
  // (Before F2 the retry re-called the binding and the tick SKIPPED.)
  await drainGuard();
  const binding = makeBinding(async () => { throw new Error("binding down"); });
  const env = makeEnv({ FEED_SELF: binding });
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  jobCalls = []; bskyCalls = 0; bskyMode = "empty";
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: false, posted: 0, ms: 5 }) });
  const r = await feedSplitTick(env);
  check("feedSplitTick binding-throw: returns 'split-recovered' (retry via URL)", r === "split-recovered", String(r));
  check("feedSplitTick binding-throw: binding called ONCE, exactly one URL self-fetch (the retry)", binding.calls.length === 1 && jobCalls.length === 1, JSON.stringify({ binding: binding.calls.length, jobCalls }));
  check("feedSplitTick binding-throw: 0 feed fetches (never inline)", bskyCalls === 0, String(bskyCalls));
  const whats = await guardWhats(env);
  check("feedSplitTick binding-throw: logs feed_split_fail + feed_split_ok + feed_watchdog_recover, NO feed_split_skip, NO feed_inline_fallback", whats.includes("feed_split_fail") && whats.includes("feed_split_ok") && whats.includes("feed_watchdog_recover") && !whats.includes("feed_split_skip") && !whats.includes("feed_inline_fallback"), JSON.stringify(whats));
}
{
  // 2026-12-04 (feed-outage fix F2): binding down AND URL down -> SKIPPED
  // (both transports tried once each); never inline; HWM held.
  await drainGuard();
  const binding = makeBinding(async () => { throw new Error("binding down"); });
  const env = makeEnv({ FEED_SELF: binding });
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  const before = await env.STATE.get("feed:lastrun");
  jobCalls = []; bskyCalls = 0; bskyMode = "empty";
  jobBehavior = async () => { throw new Error("self-fetch blocked"); };
  const r = await feedSplitTick(env);
  check("feedSplitTick both-transports-down: returns 'skipped'", r === "skipped", String(r));
  check("feedSplitTick both-transports-down: binding called ONCE + one URL retry (2 attempts, 0 feed fetches)", binding.calls.length === 1 && jobCalls.length === 1 && bskyCalls === 0, JSON.stringify({ binding: binding.calls.length, jobCalls, bskyCalls }));
  check("feedSplitTick both-transports-down: lastrun UNCHANGED (HWM held)", (await env.STATE.get("feed:lastrun")) === before);
  const whats = await guardWhats(env);
  check("feedSplitTick both-transports-down: logs feed_split_fail + feed_split_skip, NO feed_inline_fallback", whats.includes("feed_split_fail") && whats.includes("feed_split_skip") && !whats.includes("feed_inline_fallback"), JSON.stringify(whats));
}

// ---------- (10) Stage 2 wiring pin: the per-minute scheduled chain splits the feed, not run() directly ----------
// scheduled() itself cannot run in a unit test (needs a cron event + full env), so pin the wiring in source: the feed self-call must be ISSUED FIRST (feedSplitStart, before kickoffTick, while the subrequest budget is empty) and AWAITED at the chain end (feedSplitFinish) — 2026-11-28 (cards radical fix #6): the 16:15:42Z feed_split_fail fired because the call was issued last, after the chain had burned the budget. If a later edit reverts it to run(env) or moves the issue after kickoffTick, this fails loudly instead of silently re-coupling the budgets. feedSplitTick stays as the thin wrapper (start + finish back-to-back) for other callers.
import { readFileSync } from "node:fs";
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf-8");
  const chainLine = src.split("\n").find((l) => l.includes("kickoffTick(env, false, tickToken)") && l.includes("mustCoverTick(env, false, tickToken)") && l.includes("storyDrain(env)")); // 2026-11-28 (tick_overlap PR 1): chain now passes the owner token to kickoffTick for renewal (a). 2026-11-28 (tick TTL renewal-gap fix, branch (b)): the chain now passes the owner token to mustCoverTick too (renewal before each 45 s sleep).
  check("stage2: per-minute chain line exists", typeof chainLine === "string" && chainLine.length > 0);
  check("stage2: chain issues the feed split FIRST via feedSplitStart before kickoffTick", typeof chainLine === "string" && chainLine.includes("feedSplitStart(env)") && chainLine.indexOf("feedSplitStart(env)") < chainLine.indexOf("kickoffTick(env, false, tickToken)"), chainLine ? chainLine.slice(0, 200) : "no chain line");
  check("stage2: chain awaits the feed step via feedSplitFinish at the chain end", typeof chainLine === "string" && chainLine.includes(".then(() => feedSplitFinish(env, feedStarted)"), chainLine ? chainLine.slice(0, 200) : "no chain line");
  check("stage2: chain does NOT call run(env) directly as the feed step", typeof chainLine === "string" && !chainLine.includes(".then(() => run(env)"), chainLine ? chainLine.slice(0, 200) : "no chain line");
  check("stage2: feedSplitTick is exported", typeof feedSplitTick === "function");
}

globalThis.fetch = realFetch;
console.log(`\nfeed-split: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
