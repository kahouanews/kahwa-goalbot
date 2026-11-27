// test-p0-1-default-auth-2026-11-27.mjs — P0-1: unauthenticated live publish trigger.
//
// BUG (main, worker.js:9640): the fetch handler's default path ran the LIVE
// feed loop with no auth check at all — `return Response.json(await run(env,
// dry))`. Anyone reaching the public workers.dev URL fired a live feed run
// out of schedule (forcing posts, burning day/month caps, quota and
// subrequests). Every 5-min UptimeRobot health probe did exactly that.
//
// FIX: bare GET / (and every unmatched pathname) now returns a READ-ONLY
// status — HTTP 200 + {"ok":true, ...} so both UptimeRobot monitors stay
// green (plain: needs 200; keyword 804696801: needs "ok" in the body). The
// ONLY live-feed route is ?job=feed (already QUOTA_KEY-gated). The scheduled
// chain never used this path (scheduled() -> feedSplitTick -> ?job=feed) and
// cron-job.org calls only /ranking. The /?dry=1 preview survives ONLY behind
// the same key (read-only); without the key it returns the status.
//
// PROOFS in this file (each must FAIL on main, PASS with the fix, except the
// guards marked KEEP which pass on both):
//   T1 bare / with no key -> 200 status JSON, ZERO upstream fetches, nothing posted.
//   T2 bare / WITH the key -> same status (no live run even authenticated: one route).
//   T3 /?dry=1 with NO key -> status, not the preview (unauthenticated preview ran upstream fetches on main).
//   T4 /does-not-exist (unmatched path) with no key -> status, zero fetches (the hole was wider than "/").
//   T5 KEEP: ?job=feed with no key -> 403 (the gated route stays gated).
//   T6 KEEP: ?job=feed&dry=1 with the key -> {ok:true, dry:true} (the live route still works).
//   T7 KEEP: /?dry=1 WITH the key -> the dry preview object (read-only operator tool preserved).
//
// Harness: Map KV + mock DO (as in test-truth-false-postponed) + a recording
// global fetch stub. The Bluesky stub returns EMPTY feeds, so a live run on
// main still has to fetch the actors (the fetch log is the proof) but posts
// nothing. Run: node test-p0-1-default-auth-2026-11-27.mjs
import GOALBOT from "./worker.js";

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const summary = () => { console.log(`\np0-1-default-auth: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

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
const seedEnv = makeEnv(BASE_ENV);
seedEnv.QUOTA = makeDo().QUOTA;
const freshReqEnv = () => { const e = makeEnv(BASE_ENV, seedEnv._store); e.QUOTA = seedEnv.QUOTA; return e; };
const ctx = { waitUntil: () => {} };

// Recording fetch stub: Bluesky returns EMPTY feeds (a live run still has to
// fetch the actors — the log is the proof — but posts nothing); Buffer
// captures any post attempt; everything else 404s.
const fetchedUrls = [];
const posted = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  fetchedUrls.push(u);
  if (u.includes("public.api.bsky.app")) return { ok: true, json: async () => ({ feed: [] }) };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const call = async (url, headers) => {
  const res = await GOALBOT.fetch(new Request(url, { headers: headers || {} }), freshReqEnv(), ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
};
const noUpstream = (mark) => !fetchedUrls.slice(mark).some((u) => u.includes("bsky.app") || u.includes("buffer.com"));

console.log("== T1. bare / with NO key ==");
{
  const markFetch = fetchedUrls.length, markPost = posted.length;
  const r = await call("https://goalbot.test/");
  checkBool("T1 status is 200", r.status === 200, JSON.stringify(r.status));
  checkBool("T1 body is a status object (not the run() array)", r.body && typeof r.body === "object" && !Array.isArray(r.body), JSON.stringify(r.body)?.slice(0, 200));
  checkBool("T1 body has ok:true (UptimeRobot keyword monitor)", r.body && r.body.ok === true, JSON.stringify(r.body)?.slice(0, 200));
  checkBool("T1 body names the worker", r.body && r.body.worker === "kahwa-goalbot", JSON.stringify(r.body)?.slice(0, 200));
  checkBool("T1 body points at the gated live route", typeof r.body?.run === "string" && r.body.run.includes("?job=feed"), JSON.stringify(r.body)?.slice(0, 200));
  checkBool("T1 ZERO upstream fetches (no Bluesky/Buffer calls at all)", noUpstream(markFetch), JSON.stringify(fetchedUrls.slice(markFetch)));
  checkBool("T1 nothing posted", posted.length === markPost, JSON.stringify(posted.slice(markPost)));
}

console.log("== T2. bare / WITH the key (one live route only) ==");
{
  const markFetch = fetchedUrls.length, markPost = posted.length;
  const r = await call("https://goalbot.test/", { "x-kahwa-key": "testkey" });
  checkBool("T2 status is 200", r.status === 200, JSON.stringify(r.status));
  checkBool("T2 body is the status object, not a feed run", r.body && typeof r.body === "object" && !Array.isArray(r.body) && r.body.ok === true, JSON.stringify(r.body)?.slice(0, 200));
  checkBool("T2 ZERO upstream fetches even authenticated", noUpstream(markFetch), JSON.stringify(fetchedUrls.slice(markFetch)));
  checkBool("T2 nothing posted", posted.length === markPost, JSON.stringify(posted.slice(markPost)));
}

console.log("== T3. /?dry=1 with NO key (preview needs the key now) ==");
{
  const markFetch = fetchedUrls.length;
  const r = await call("https://goalbot.test/?dry=1");
  checkBool("T3 status is 200", r.status === 200, JSON.stringify(r.status));
  checkBool("T3 body is the status object, not the dry preview", r.body && typeof r.body === "object" && !Array.isArray(r.body) && r.body.ok === true && !("kickoff" in r.body), JSON.stringify(r.body)?.slice(0, 200));
  checkBool("T3 ZERO upstream fetches", noUpstream(markFetch), JSON.stringify(fetchedUrls.slice(markFetch)));
}

console.log("== T4. unmatched path /does-not-exist with NO key ==");
{
  // NOTE: /img/(goal|ft|ko|var|pen).jpg is its OWN route (KV image bytes,
  // 404 when absent) — not the fall-through; a truly unmatched path is used.
  const markFetch = fetchedUrls.length, markPost = posted.length;
  const r = await call("https://goalbot.test/does-not-exist");
  checkBool("T4 status is 200", r.status === 200, JSON.stringify(r.status));
  checkBool("T4 body is the status object (fall-through can no longer run the feed)", r.body && typeof r.body === "object" && !Array.isArray(r.body) && r.body.ok === true, JSON.stringify(r.body)?.slice(0, 200));
  checkBool("T4 ZERO upstream fetches", noUpstream(markFetch), JSON.stringify(fetchedUrls.slice(markFetch)));
  checkBool("T4 nothing posted", posted.length === markPost, JSON.stringify(posted.slice(markPost)));
}

console.log("== T5. KEEP: ?job=feed with NO key -> 403 ==");
{
  const r = await call("https://goalbot.test/?job=feed");
  checkBool("T5 no key -> 403", r.status === 403, JSON.stringify(r));
}

console.log("== T6. KEEP: ?job=feed&dry=1 WITH the key -> dry feed job ==");
{
  const r = await call("https://goalbot.test/?job=feed&dry=1", { "x-kahwa-key": "testkey" });
  checkBool("T6 gated dry feed job still works", r.status === 200 && r.body && r.body.ok === true && r.body.dry === true, JSON.stringify(r.body)?.slice(0, 200));
}

console.log("== T7. KEEP: /?dry=1 WITH the key -> dry preview object ==");
{
  const r = await call("https://goalbot.test/?dry=1", { "x-kahwa-key": "testkey" });
  checkBool("T7 authenticated dry preview preserved", r.status === 200 && r.body && typeof r.body === "object" && !Array.isArray(r.body) && "out" in r.body && "kickoff" in r.body && "mustcover" in r.body && "manual" in r.body && "failover" in r.body, JSON.stringify(r.body)?.slice(0, 300));
  checkBool("T7 dry preview posted nothing", posted.length === 0, JSON.stringify(posted));
}

summary();
