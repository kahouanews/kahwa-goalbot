// test-zernio-v2-goalbot-2026-12-10 — Zernio v2 goalbot migration, §14.1 Proof 1
// (202 handling) + Proof 2 (idempotency + 409). Mock fetch only — no test
// hits zernio.com. Timers are stubbed to immediate (the 5 s sleeps are
// wall-time only in production); sleep durations are recorded and asserted.
//
// Proof 1 (design §14.1): mock 202 + Location:/v2/jobs/... + bare Post (legs
// pending), job queued→running→succeeded{result.postId}. Assert: (a) never
// falls through on 202, (b) records the job verdict, (c) zday++ on 202 but
// zok/zokday only on `succeeded`, (d) job failed/partial → leg failure with
// per-leg error.message and the chain continues (returns false), (e)
// 202→still-running at budget exhaustion → DELETE-then-re-read (§3.4),
// (f) 201 on a publishNow body → draft-trap failure, (g) body construction:
// publishNow: true present, platformOptions (not platformSpecificData),
// Idempotency-Key header present.
// Proof 2 (design §14.1): same-key-in-flight → 409 idempotency_conflict →
// wait+retry same key, no fail-over; 409 duplicate_content → read
// existingPostId, fall back to zernioFind when absent; same-key/different-
// body → 422 idempotency_key_reused, never retried; B7 deterministic key.

const _setTimeout = globalThis.setTimeout;
const sleeps = [];
globalThis.setTimeout = (fn, ...a) => { sleeps.push(a[0]); return _setTimeout(fn, 0); };

const { zernioPost, zernioFind, wrapState, zernioTestCreate, kvCacheClear } = await import("./worker.js");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- mock Durable Object (g67 shape + kc_incr, so zday/zokday are observable) ----------
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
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
    if (b.op === "kc_incr") { const e = st.get(K(b.k)); const v = (parseInt(e && !e.tomb ? e.v : "0", 10) || 0) + 1; st.set(K(b.k), { v: String(v), e: now() + (b.ttl || 172800) * 1000 }); return { ok: true, v: String(v) }; }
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _doStore: st };
}

const V2_ALL = { ZERNIO_V2_POST: "true", ZERNIO_V2_FIND: "true", ZERNIO_V2_GET: "true", ZERNIO_V2_POLL: "true", ZERNIO_V2_DELETE: "true" };
function makeEnv(vars = {}) {
  kvCacheClear(); // the isolate-level KVRC caches zskip reads across envs in one process — a zskip set by one case must not gate the next (each case is a fresh isolate in production)
  const store = new Map();
  const STATE = {
    get: async (k, _t) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _doStore } = makeDo();
  const raw = { KV_BUDGET: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", ...vars, STATE, QUOTA, _store: store, _doStore };
  return wrapState(raw);
}

// ---------- scripted fetch ----------
const headersOf = (h = {}) => ({ get: (k) => { const v = h[String(k).toLowerCase()]; return v === undefined ? null : v; } });
const jsonResp = (j, status = 200, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: headersOf(headers), json: async () => j, text: async () => JSON.stringify(j) });
const BUDGET_ERR = new Error("Too many subrequests by single Worker invocation");
const TEXT = "goal test post v2";
const DAY = new Date().toISOString().slice(0, 10);
const fresh = () => new Date().toISOString();
const barePost = (id, legStatus, extra = {}) => ({ id, status: legStatus === "published" ? "published" : "publishing", content: TEXT, createdAt: fresh(), platforms: [{ id: "leg1", platform: "facebook", accountId: "6adfe7ed36dd6c3b8548414a", status: legStatus, publishedAt: legStatus === "published" ? fresh() : null, error: null, ...(extra.leg || {}) }], ...(extra.post || {}) });
const zdayOf = (env) => { const e = env._doStore.get("kc:zday:" + DAY); return e ? parseInt(e.v, 10) : 0; };
const zokdayOf = (env) => { const e = env._doStore.get("kc:zokday:" + DAY); return e ? parseInt(e.v, 10) : 0; };
const kvJson = async (env, k) => { try { return JSON.parse((await env.STATE.get(k)) || "null"); } catch { return null; } };
let calls = [];
let handler = null;
globalThis.fetch = async (url, opts) => { calls.push({ url: String(url), method: (opts && opts.method) || "GET", headers: (opts && opts.headers) || {}, body: (opts && opts.body) || null }); return handler(url, opts); };
const v1Posts = () => calls.filter((c) => c.url.startsWith("https://zernio.com/api/v1/posts"));
const v2Posts = () => calls.filter((c) => c.url.startsWith("https://api.zernio.com/v2/posts"));

// ---------- Proof 1: 202 → job → succeeded → published ----------
{
  calls = []; sleeps.length = 0;
  let polls = 0;
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("p202", "pending"), 202, { location: "/v2/jobs/job_post_p202" });
    if (String(url).includes("/v2/jobs/job_post_p202")) { polls++; return jsonResp(polls < 3 ? { id: "job_post_p202", status: polls === 1 ? "queued" : "running" } : { id: "job_post_p202", status: "succeeded", result: { postId: "p202" } }); }
    if (String(url).endsWith("/v2/posts/p202")) return jsonResp(barePost("p202", "published"));
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1 202→job succeeded→published returns true", r === true, JSON.stringify(r));
  check("P1 zday incremented on the 202 attempt", zdayOf(env) === 1, "zday=" + zdayOf(env));
  check("P1 zok recorded with the job post id", (await kvJson(env, "zok"))?.pid === "p202", JSON.stringify(await kvJson(env, "zok")));
  check("P1 zokday incremented only on succeeded", zokdayOf(env) === 1, "zokday=" + zokdayOf(env));
  check("P1 no v1 call was made", v1Posts().length === 0, JSON.stringify(v1Posts()));
  check("P1 job was polled at 5 s (3 sleeps of 5000)", sleeps.filter((s) => s === 5000).length === 3 && polls === 3, "sleeps=" + JSON.stringify(sleeps) + " polls=" + polls);
  const create = v2Posts().find((c) => c.method === "POST");
  check("P1 create body has publishNow:true and no platformOptions on a plain post", (() => { const b = JSON.parse(create.body); return b.publishNow === true && b.platforms[0].platformOptions === undefined; })(), create.body);
  check("P1 create body sends no platformSpecificData key", !create.body.includes("platformSpecificData"), create.body);
  check("P1 create carries an Idempotency-Key header", typeof create.headers["Idempotency-Key"] === "string" && create.headers["Idempotency-Key"].length >= 8, JSON.stringify(create.headers));
}
// story body: platformOptions contentType, album mediaItems
{
  calls = [];
  let seenBody = null;
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") { seenBody = JSON.parse(opts.body); return jsonResp(barePost("pS", "pending"), 202, { location: "/v2/jobs/job_post_pS" }); }
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pS", status: "succeeded", result: { postId: "pS" } });
    if (String(url).endsWith("/v2/posts/pS")) return jsonResp(barePost("pS", "published"));
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(V2_ALL), TEXT, ["https://example.com/a.jpg", "https://example.com/b.jpg"], "", "story");
  check("P1b story album posts + returns true", r === true, JSON.stringify(r));
  check("P1b story body uses platformOptions {contentType:story}", seenBody.platforms[0].platformOptions?.contentType === "story", JSON.stringify(seenBody));
  check("P1b album sends both images as mediaItems", Array.isArray(seenBody.mediaItems) && seenBody.mediaItems.length === 2 && seenBody.mediaItems.every((m) => m.type === "image"), JSON.stringify(seenBody));
}
// ---------- Proof 1: job failed / partial → leg failure, chain continues ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pF", "pending"), 202, { location: "/v2/jobs/job_post_pF" });
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pF", status: "failed", errors: [{ legId: "leg1", platform: "facebook", message: "Graph (#200) Permissions error" }] });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1c job failed returns false (leg failure, chain continues)", r === false, JSON.stringify(r));
  check("P1c job failed names the per-leg error.message", String((await kvJson(env, "zerr"))?.why || "").includes("Permissions error"), JSON.stringify(await kvJson(env, "zerr")));
  check("P1c job failed writes NO zok", (await kvJson(env, "zok")) === null, JSON.stringify(await kvJson(env, "zok")));
  check("P1c job failed still counts the attempt (zday 1)", zdayOf(env) === 1, "zday=" + zdayOf(env));
  check("P1c job failed writes NO zokday", zokdayOf(env) === 0, "zokday=" + zokdayOf(env));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pP", "pending"), 202, { location: "/v2/jobs/job_post_pP" });
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pP", status: "partial", errors: [{ legId: "leg1", platform: "facebook", message: "leg failed" }] });
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(V2_ALL), TEXT);
  check("P1d job partial returns false (partial = failure)", r === false, JSON.stringify(r));
}
// job succeeded but the read-back leg is failed / gone → false, no zok
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pG", "pending"), 202, { location: "/v2/jobs/job_post_pG" });
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pG", status: "succeeded", result: { postId: "pG" } });
    if (String(url).endsWith("/v2/posts/pG")) return jsonResp({ ...barePost("pG", "failed"), platforms: [{ platform: "facebook", status: "failed", error: { message: "Graph (#200) Permissions error", category: "platform", source: "facebook" } }] });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1e job succeeded but leg failed returns false", r === false, JSON.stringify(r));
  check("P1e leg-failed read names the leg error object message", String((await kvJson(env, "zerr"))?.why || "").includes("Permissions error"), JSON.stringify(await kvJson(env, "zerr")));
  check("P1e no zok on a failed leg", (await kvJson(env, "zok")) === null);
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pH", "pending"), 202, { location: "/v2/jobs/job_post_pH" });
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pH", status: "succeeded", result: { postId: "pH" } });
    if (String(url).endsWith("/v2/posts/pH")) return jsonResp({ error: { code: "post_not_found", type: "not_found", message: "Post not found", retryable: false, requestId: "r1" } }, 404);
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(V2_ALL), TEXT);
  check("P1f job succeeded but post gone (404) returns false", r === false, JSON.stringify(r));
}
// ---------- Proof 1: poll-budget exhaustion → DELETE then re-read ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pX", "pending"), 202, { location: "/v2/jobs/job_post_pX" });
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pX", status: "running" });
    if (opts && opts.method === "DELETE") return jsonResp({ id: "pX", deleted: true }, 200);
    if (String(url).endsWith("/v2/posts/pX")) return jsonResp({ error: { code: "post_not_found", type: "not_found", message: "Post not found", retryable: false, requestId: "r2" } }, 404);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1g budget exhaustion + delete confirmed (gone) returns false — next leg may try", r === false, JSON.stringify(r));
  check("P1g DELETE was called on the post id", calls.some((c) => c.method === "DELETE" && c.url.endsWith("/v2/posts/pX")), JSON.stringify(calls.map((c) => c.method + " " + c.url)));
  check("P1g post was re-read after the delete", calls.filter((c) => c.method === "GET" && c.url.endsWith("/v2/posts/pX")).length === 1, JSON.stringify(calls.map((c) => c.method + " " + c.url)));
  check("P1g no zok on a cancelled post", (await kvJson(env, "zok")) === null);
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pY", "pending"), 202, { location: "/v2/jobs/job_post_pY" });
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pY", status: "running" });
    if (opts && opts.method === "DELETE") return jsonResp({ id: "pY", deleted: true }, 200);
    if (String(url).endsWith("/v2/posts/pY")) return jsonResp(barePost("pY", "pending"));
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1h budget exhaustion + still publishing after delete → true (race accepted, no next leg)", r === true, JSON.stringify(r));
  check("P1h race accepted writes NO zok", (await kvJson(env, "zok")) === null);
  check("P1h race accepted is logged", (await kvJson(env, "zernio_race_accepted"))?.pid === "pY", JSON.stringify(await kvJson(env, "zernio_race_accepted")));
}
{
  // exhaustion + re-read shows published anyway → true + zok
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pZ", "pending"), 202, { location: "/v2/jobs/job_post_pZ" });
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pZ", status: "running" });
    if (opts && opts.method === "DELETE") return jsonResp({ error: { code: "invalid_resource_state", type: "bad_request", message: "Cannot delete a published post", retryable: false } }, 400);
    if (String(url).endsWith("/v2/posts/pZ")) return jsonResp(barePost("pZ", "published"));
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1i exhaustion + delete 400 + re-read published → true + zok", r === true && (await kvJson(env, "zok"))?.pid === "pZ", JSON.stringify(r) + " " + JSON.stringify(await kvJson(env, "zok")));
}
// ---------- Proof 1: 201 draft-trap + sync 200/207 ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pD", "scheduled"), 201, { location: "/v2/posts/pD" });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1j 201 on publishNow → draft-trap failure (false)", r === false, JSON.stringify(r));
  check("P1j draft-trap names the expected-202 failure", String((await kvJson(env, "zerr"))?.why || "").includes("expected 202 for publishNow, got 201"), JSON.stringify(await kvJson(env, "zerr")));
  check("P1j draft-trap writes NO zok", (await kvJson(env, "zok")) === null);
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pS2", "published"), 200);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1k sync 200 all-published → true + zok", r === true && (await kvJson(env, "zok"))?.pid === "pS2", JSON.stringify(r));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pS3", "failed"), 207);
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(V2_ALL), TEXT);
  check("P1l sync 207 leg failed → false (partial = failure)", r === false, JSON.stringify(r));
}
// ---------- Proof 1: 202 with unreadable job id → lookup ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pJ", "pending"), 202);
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [{ ...barePost("pJ", "published"), content: TEXT }], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1m 202 job-id unreadable + lookup finds published → true + zok", r === true && (await kvJson(env, "zok"))?.pid === "pJ", JSON.stringify(r) + " " + JSON.stringify(await kvJson(env, "zok")));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pJ2", "pending"), 202);
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1n 202 job-id unreadable + lookup finds nothing → true (assumed publishing, no re-post)", r === true, JSON.stringify(r));
  check("P1n assumed-publishing writes NO zok", (await kvJson(env, "zok")) === null);
  check("P1n no v1 re-POST after a 202", v1Posts().length === 0, JSON.stringify(v1Posts()));
}
// ---------- Proof 1: 5xx / timeout reconcile-first, never blind fall-through ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "internal_error", type: "server", message: "boom", retryable: true, requestId: "r5" } }, 500);
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [{ ...barePost("p5", "published"), content: TEXT }], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1o 5xx + reconcile finds published → true + zok", r === true && (await kvJson(env, "zok"))?.pid === "p5", JSON.stringify(r));
  check("P1o 5xx reconcile never re-POSTs via v1", v1Posts().length === 0, JSON.stringify(v1Posts()));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "internal_error", type: "server", message: "boom", retryable: true, requestId: "r5" } }, 500);
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1p 5xx + reconcile finds nothing → false (next leg may try)", r === false, JSON.stringify(r));
  check("P1p 5xx reconcile-not-found never re-POSTs via v1 either (the create was sent)", v1Posts().length === 0, JSON.stringify(v1Posts()));
}
{
  // create throws after nothing was sent + lookup finds nothing → v1 fallback runs
  calls = [];
  let v1n = 0;
  handler = async (url, opts) => {
    if (String(url).startsWith("https://api.zernio.com/v2/posts") && opts && opts.method === "POST") throw new Error("network down");
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [], pagination: { nextCursor: null, hasMore: false } });
    if (String(url).startsWith("https://zernio.com/api/v1/posts") && opts && opts.method === "POST") { v1n++; return jsonResp({ post: { _id: "v1ok", platforms: [{ platform: "facebook", status: "published" }] } }, 201); }
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1q create throws + lookup finds nothing → falls back to v1 create", r === true && v1n === 1, JSON.stringify(r) + " v1n=" + v1n);
}
{
  // create throws after nothing was sent + lookup FINDS it → no v1 re-POST
  calls = [];
  handler = async (url, opts) => {
    if (String(url).startsWith("https://api.zernio.com/v2/posts") && opts && opts.method === "POST") throw new Error("network down");
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [{ ...barePost("pT", "published"), content: TEXT }], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1r create throws + lookup finds published → true, no v1 re-POST", r === true && v1Posts().length === 0, JSON.stringify(r) + " " + JSON.stringify(v1Posts()));
}
{
  // pre-send budget error on the create → "budget", no cap burn, no v1 call
  calls = [];
  handler = async () => { throw BUDGET_ERR; };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1s pre-send budget error on create → 'budget'", r === "budget", JSON.stringify(r));
  check("P1s budget never burns the daily cap", zdayOf(env) === 0, "zday=" + zdayOf(env));
  check("P1s budget makes no v1 call", v1Posts().length === 0, JSON.stringify(v1Posts()));
}
// ---------- Proof 1: 429 / 402 / 400 ----------
{
  calls = [];
  let posts = 0;
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") { posts++; if (posts === 1) return jsonResp({ error: { code: "rate_limited", type: "rate_limit", message: "slow down", retryable: true } }, 429); return jsonResp(barePost("pR", "pending"), 202, { location: "/v2/jobs/job_post_pR" }); }
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pR", status: "succeeded", result: { postId: "pR" } });
    if (String(url).endsWith("/v2/posts/pR")) return jsonResp(barePost("pR", "published"));
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  const keys = v2Posts().filter((c) => c.method === "POST").map((c) => c.headers["Idempotency-Key"]);
  check("P1t 429 without Retry-After → retry once, SAME key, then true", r === true && posts === 2 && keys.length === 2 && keys[0] === keys[1], JSON.stringify(r) + " posts=" + posts + " keys=" + JSON.stringify(keys));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "rate_limited", type: "rate_limit", message: "slow down", retryable: true } }, 429, { "retry-after": "120" });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1u 429 with Retry-After → false + zskip set (no in-worker minute sleep)", r === false && (await env.STATE.get("zskip")) === "429", JSON.stringify(r) + " zskip=" + (await env.STATE.get("zskip")));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "workspace_billing_required", type: "billing", message: "free workspace blocks writes", retryable: false, requestId: "r402" } }, 402);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P1v 402 workspace_billing_required → false, names the code, no zok", r === false && String((await kvJson(env, "zerr"))?.why || "").includes("workspace_billing_required") && (await kvJson(env, "zok")) === null, JSON.stringify(r) + " " + JSON.stringify(await kvJson(env, "zerr")));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "unknown_field", type: "validation", message: "Unknown field: platformSpecificData. Use 'platformOptions'.", param: "platformSpecificData", issues: [{ path: "platforms.0.platformSpecificData", code: "unknown_field", message: "Use 'platformOptions'" }], retryable: false, requestId: "r400" } }, 400);
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(V2_ALL), TEXT);
  check("P1w 400 unknown_field → false (caller bug, no fall-through)", r === false, JSON.stringify(r));
  check("P1w unknown_field never re-POSTs via v1", v1Posts().length === 0, JSON.stringify(v1Posts()));
}
// ---------- Proof 1: flags OFF → v1 path untouched ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }, 201);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(); // no V2 flags
  const r = await zernioPost(env, TEXT);
  check("P1x flags OFF → v1 create runs (201 published → true)", r === true && v1Posts().length === 1 && v2Posts().length === 0, JSON.stringify(r) + " v1=" + v1Posts().length + " v2=" + v2Posts().length);
}
// ---------- Proof 1: job poll with POLL flag OFF reads the post via v1 ----------
{
  calls = [];
  let polls = 0;
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp(barePost("pV1", "pending"), 202, { location: "/v2/jobs/job_post_pV1" });
    if (String(url).startsWith("https://zernio.com/api/v1/posts/pV1")) { polls++; return jsonResp({ post: { _id: "pV1", platforms: [{ platform: "facebook", status: polls < 2 ? "pending" : "published" }] } }); }
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_POST: "true", ZERNIO_V2_FIND: "true", ZERNIO_V2_GET: "true", ZERNIO_V2_DELETE: "true" }); // POLL off
  const r = await zernioPost(env, TEXT);
  check("P1y POLL flag OFF → job poll reads the post via v1 GET → true", r === true && polls === 2, JSON.stringify(r) + " polls=" + polls);
}
// ---------- Proof 2: 409 idempotency_conflict → same-key retry ----------
{
  calls = [];
  let posts = 0;
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") { posts++; if (posts === 1) return jsonResp({ error: { code: "idempotency_conflict", type: "conflict", message: "same key in flight", retryable: true } }, 409, { "retry-after": "2" }); return jsonResp(barePost("pI", "pending"), 202, { location: "/v2/jobs/job_post_pI" }); }
    if (String(url).includes("/v2/jobs/")) return jsonResp({ id: "job_post_pI", status: "succeeded", result: { postId: "pI" } });
    if (String(url).endsWith("/v2/posts/pI")) return jsonResp(barePost("pI", "published"));
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  const keys = v2Posts().filter((c) => c.method === "POST").map((c) => c.headers["Idempotency-Key"]);
  check("P2a 409 idempotency_conflict → wait + retry SAME key → true", r === true && posts === 2 && keys[0] === keys[1], JSON.stringify(r) + " posts=" + posts + " keys=" + JSON.stringify(keys));
  check("P2a no fall-through to the next leg on idempotency_conflict", (await kvJson(env, "zok"))?.pid === "pI", JSON.stringify(await kvJson(env, "zok")));
}
// ---------- Proof 2: 409 duplicate_content ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "duplicate_content", type: "conflict", message: "same content already sent", details: { existingPostId: "dup1" }, retryable: false } }, 409);
    if (String(url).endsWith("/v2/posts/dup1")) return jsonResp(barePost("dup1", "published"));
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P2b 409 duplicate_content + GET published → true + zok on the dup id", r === true && (await kvJson(env, "zok"))?.pid === "dup1", JSON.stringify(r) + " " + JSON.stringify(await kvJson(env, "zok")));
  check("P2b duplicate never re-posts", v2Posts().filter((c) => c.method === "POST").length === 1, JSON.stringify(v2Posts()));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "duplicate_content", type: "conflict", message: "same content already sent", details: { existingPostId: "dup2" }, retryable: false } }, 409);
    if (String(url).endsWith("/v2/posts/dup2")) return jsonResp(barePost("dup2", "failed"));
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(V2_ALL), TEXT);
  check("P2c 409 duplicate_content + GET failed → false (leg fails, next leg may try)", r === false, JSON.stringify(r));
}
{
  // GET unreadable → zernioFind fallback (g67 F2, v2 form)
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "duplicate_content", type: "conflict", message: "same content already sent", details: { existingPostId: "dup3" }, retryable: false } }, 409);
    if (String(url).endsWith("/v2/posts/dup3")) return jsonResp({ error: { code: "internal_error", type: "server", message: "boom", retryable: true } }, 500);
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [{ ...barePost("dup3", "published"), content: TEXT }], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv(V2_ALL);
  const r = await zernioPost(env, TEXT);
  check("P2d 409 + unreadable GET + find finds published → true + zok", r === true && (await kvJson(env, "zok"))?.pid === "dup3", JSON.stringify(r) + " " + JSON.stringify(await kvJson(env, "zok")));
}
{
  // 409 without existingPostId → zernioFind fallback
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "duplicate_content", type: "conflict", message: "same content already sent", retryable: false } }, 409);
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(V2_ALL), TEXT);
  check("P2e 409 duplicate_content without existingPostId + find finds nothing → false", r === false, JSON.stringify(r));
}
// ---------- Proof 2: 422 idempotency_key_reused → never retried ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ error: { code: "idempotency_key_reused", type: "conflict", message: "same key, different body", retryable: false } }, 422);
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(V2_ALL), TEXT);
  check("P2f 422 idempotency_key_reused → false, exactly one POST (never retried)", r === false && v2Posts().filter((c) => c.method === "POST").length === 1, JSON.stringify(r) + " posts=" + v2Posts().filter((c) => c.method === "POST").length);
}
// ---------- Proof 2: B7 deterministic key + full flow ----------
{
  calls = [];
  let keys = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") { keys.push(opts.headers["Idempotency-Key"]); return jsonResp({ ...barePost("t7", "pending"), status: "scheduled", scheduledFor: "2027-06-01T10:00:00.000Z" }, 201, { location: "/v2/posts/t7" }); }
    if (String(url).endsWith("/v2/posts/t7") && (!opts || !opts.method || opts.method === "GET")) return jsonResp({ ...barePost("t7", "pending"), status: "scheduled", scheduledFor: "2027-06-01T10:00:00.000Z" });
    if (opts && opts.method === "DELETE") return jsonResp({ id: "t7", deleted: true }, 200);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_ZTEST2: "true" });
  const r1 = await zernioTestCreate(env);
  const r2 = await zernioTestCreate(env);
  check("P2g B7 v2 create returns 201 + id + delete 200 + read-back", r1.create === 201 && r1.id === "t7" && r1.delete === 200 && r1.deleted === true && r1.read === 200, JSON.stringify(r1));
  check("P2g B7 read-back surfaces the leg status (pending — the U5 vocabulary)", Array.isArray(r1.legs) && r1.legs[0]?.status === "pending", JSON.stringify(r1.legs));
  check("P2g B7 deterministic key: same key on repeated probes", keys.length === 2 && keys[0] === keys[1] && /^[0-9a-f]{64}$/.test(keys[0] || ""), JSON.stringify(keys));
  check("P2g B7 second probe replays the same identity (same id back)", r2.id === "t7" && r2.create === 201, JSON.stringify(r2));
}
{
  // B7 flags OFF → v1 path, old shape, no Idempotency-Key, no read-back
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ post: { _id: "v1t", status: "scheduled" } }, 201);
    if (opts && opts.method === "DELETE") return jsonResp({}, 200);
    throw new Error("unexpected " + url);
  };
  const r = await zernioTestCreate(makeEnv());
  check("P2h B7 flags OFF → v1 shape {create,status,id,delete}, no read/legs fields", r.create === 201 && r.id === "v1t" && r.delete === 200 && r.read === undefined && r.legs === undefined, JSON.stringify(r));
  check("P2h B7 v1 path sends NO Idempotency-Key", !calls.some((c) => c.headers && c.headers["Idempotency-Key"]), JSON.stringify(calls.map((c) => c.headers)));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
