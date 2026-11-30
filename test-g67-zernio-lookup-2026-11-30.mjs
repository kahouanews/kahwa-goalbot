// test-g67-zernio-lookup-2026-11-30 — Zernio lookup / 409 / pending-delete fixes (g67, worker.js L6912-6986 live eb7ff1bd).
//
// Range: tail of woopPost + zernioFind + zernioPost. Every check below FAILS on
// pristine eb7ff1bd and PASSES on the patched branch (node-proved first in
// ../prove.mjs / prove5.mjs against verbatim live bytes).
//
// F1  zernioFind: a transient list failure is retried ONCE (6 s) before the
//     old immediate "assumed (no response, lookup failed)".
// F5  zernioFind: a pre-send budget error ("Too many subrequests") returns
//     {budget:true} instead of a phantom assumed-publish; zernioPost
//     propagates it as "budget" (chain stops, next tick retries). This is
//     the same rule the isPreSendErr header above woopPost states for every
//     leg ("Any leg that hits this returns the 'budget' sentinel instead of
//     false/assumed") — the lookup path was the one place it did not hold.
// F2  zernioPost 409: when the GET of the existing post comes back
//     unreadable (no status), fall back to the content lookup instead of
//     failing the leg with "409 dup undefined" and handing a post Zernio
//     says already exists to Woop (duplicate).
// F3  zernioPost pending-timeout: only a CONFIRMED 200/204 delete proves the
//     post was cancelled (safe for the next leg); any unproven delete
//     (network fail, 429, 5xx, 400/404 without "published") is assumed
//     published — the anti-duplicate rule this file states above sha16 and
//     woopPost already applies at its own delete.
// F4  zernioFind: the last attempt also walks page 2, so a post created in
//     a burst (>10 Zernio posts in 15 min) is found instead of reading as
//     "not created" (which handed it to Woop -> duplicate). Limit stays 10:
//     the Zernio docs say above-maximum limits 400 instead of clamping and
//     the maximum is unstated, so raising it could turn every lookup into a
//     400 -> phantom "assumed".
//
// Timers are stubbed to immediate: the 5 s / 6 s sleeps are wall-time only
// in production; the logic under test does not depend on real elapsed time.

const _setTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ..._a) => _setTimeout(fn, 0);

const { zernioPost, zernioFind, wrapState } = await import("./worker.js");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- mock Durable Object (same shape as test-subrequest-budget-2026-11-25.mjs) ----------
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const raw = { KV_BUDGET: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", ...vars, STATE, QUOTA, _store: store };
  return wrapState(raw);
}

// ---------- scripted fetch ----------
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const badJsonResp = (status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => { throw new Error("not json"); }, text: async () => "not-json" });
const textResp = (t, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => { throw new Error("not json"); }, text: async () => t });
const BUDGET_ERR = new Error("Too many subrequests by single Worker invocation");
const TEXT = "goal test post";
const fresh = () => new Date().toISOString();
const zpost = (id, content, st, createdAt = fresh()) => ({ _id: id, content, createdAt, status: st, platforms: [{ platform: "facebook", status: st }] });
let calls = [];
let handler = null;
globalThis.fetch = async (url, opts) => { calls.push(String(url) + " " + ((opts && opts.method) || "GET")); return handler(url, opts); };
const listCalls = () => calls.filter((c) => c.includes("zernio.com/api/v1/posts?limit="));

// ---------- regressions: fast + slow publish still work ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }, 201);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv();
  check("R1 zernioPost fast 201 published -> true", (await zernioPost(env, TEXT)) === true);
  check("R1 zok recorded", JSON.parse((await env.STATE.get("zok")) || "{}").pid === "z1");
}
{
  calls = [];
  let polls = 0;
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "pending" }] } }, 201);
    polls++;
    return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: polls < 2 ? "pending" : "published" }] } });
  };
  check("R2 zernioPost pending -> published on poll 2 -> true", (await zernioPost(makeEnv(), TEXT)) === true);
}

// ---------- F1: transient list failure retried once ----------
{
  calls = [];
  let n = 0;
  handler = async () => { n++; if (n === 1) throw new Error("fetch failed"); return jsonResp({ posts: [] }); };
  const r = await zernioFind("https://zernio.com/api/v1/posts", {}, TEXT, "boom");
  check("F1 transient list failure then empty -> not created (not assumed)", r.ok === false && /not created/.test(r.why), JSON.stringify(r));
  check("F1 list was retried (page 1 x2 + page 2 x1)", listCalls().length === 3, JSON.stringify(listCalls()));
}
{
  handler = async () => { throw new Error("fetch failed"); };
  const r = await zernioFind("https://zernio.com/api/v1/posts", {}, TEXT, "boom");
  check("F1b list fails twice -> still assumed (retry exhausted, anti-duplicate)", r.ok === true && /assumed/.test(r.why), JSON.stringify(r));
}

// ---------- F5: budget error in the lookup is "budget", not assumed ----------
{
  handler = async () => { throw BUDGET_ERR; };
  const r = await zernioFind("https://zernio.com/api/v1/posts", {}, TEXT, "boom");
  check("F5 lookup budget error -> {ok:false, budget:true}", r.ok === false && r.budget === true, JSON.stringify(r));
}
{
  // 409 -> GET of the existing post throws budget -> lookup also budget -> zernioPost returns "budget"
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ details: { existingPostId: "abc" } }, 409);
    if (String(url).endsWith("/abc")) throw BUDGET_ERR;
    throw BUDGET_ERR;
  };
  const r = await zernioPost(makeEnv(), TEXT);
  check("F5b zernioPost 409 + budget on GET + lookup -> 'budget'", r === "budget", JSON.stringify(r));
}

// ---------- F2: 409 with unreadable GET falls back to the content lookup ----------
{
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ details: { existingPostId: "abc" } }, 409);
    if (String(url).endsWith("/abc")) return badJsonResp(200);
    if (String(url).includes("?limit=")) return jsonResp({ posts: [zpost("abc", TEXT, "published")] });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv();
  const r = await zernioPost(env, TEXT);
  check("F2 409 + unparseable GET + dup published in list -> true", r === true, JSON.stringify(r));
  check("F2 zok recorded with the dup pid", JSON.parse((await env.STATE.get("zok")) || "{}").pid === "abc");
}
{
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ details: { existingPostId: "abc" } }, 409);
    if (String(url).endsWith("/abc")) return badJsonResp(200);
    if (String(url).includes("?limit=")) return jsonResp({ posts: [zpost("abc", TEXT, "failed")] });
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(), TEXT);
  check("F2b 409 + unparseable GET + dup failed in list -> false (next leg may try)", r === false, JSON.stringify(r));
}
{
  handler = async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ details: { existingPostId: "abc" } }, 409);
    if (String(url).endsWith("/abc")) return jsonResp({ post: { _id: "abc", platforms: [{ platform: "facebook", status: "published" }] } });
    throw new Error("unexpected " + url);
  };
  const r = await zernioPost(makeEnv(), TEXT);
  check("F2c 409 + GET published -> true (unchanged path)", r === true, JSON.stringify(r));
}

// ---------- F3: pending-timeout delete ----------
function pendingHandler(deleteImpl) {
  return async (url, opts) => {
    if (opts && opts.method === "POST") return jsonResp({ post: { _id: "p1", platforms: [{ platform: "facebook", status: "publishing" }] } }, 201);
    if (opts && opts.method === "DELETE") return deleteImpl();
    if (String(url).endsWith("/p1")) return jsonResp({ post: { _id: "p1", platforms: [{ platform: "facebook", status: "publishing" }] } });
    throw new Error("unexpected " + url);
  };
}
{
  handler = pendingHandler(() => jsonResp({ error: "boom" }, 500));
  check("F3 pending + DELETE 500 -> assumed true", (await zernioPost(makeEnv(), TEXT)) === true);
}
{
  handler = pendingHandler(() => { throw new Error("network down"); });
  check("F3b pending + DELETE network fail -> assumed true", (await zernioPost(makeEnv(), TEXT)) === true);
}
{
  handler = pendingHandler(() => ({ status: 204, ok: true, headers: { get: () => null }, json: async () => ({}), text: async () => "" }));
  check("F3c pending + DELETE 204 -> false (confirmed cancelled, unchanged)", (await zernioPost(makeEnv(), TEXT)) === false);
}
{
  handler = pendingHandler(() => textResp("cannot delete: already published", 400));
  check("F3d pending + DELETE 400 'published' -> true (unchanged)", (await zernioPost(makeEnv(), TEXT)) === true);
}

// ---------- F4: page 2 walk ----------
{
  const others = Array.from({ length: 10 }, (_, i) => zpost("o" + i, "other post " + i, "published"));
  const target = zpost("tgt", TEXT, "published");
  calls = [];
  handler = async (url) => {
    if (String(url).includes("page=2")) return jsonResp({ posts: [target] });
    return jsonResp({ posts: others });
  };
  const r = await zernioFind("https://zernio.com/api/v1/posts", {}, TEXT, "boom");
  check("F4 11th post on page 2 -> found", r.ok === true && r.pid === "tgt", JSON.stringify(r));
  check("F4 page 2 was fetched", listCalls().some((c) => c.includes("page=2")), JSON.stringify(listCalls()));
}
{
  calls = [];
  handler = async () => jsonResp({ posts: [] });
  const r = await zernioFind("https://zernio.com/api/v1/posts", {}, TEXT, "boom");
  check("F4b empty list on both pages -> not created", r.ok === false && /not created/.test(r.why), JSON.stringify(r));
}
{
  calls = [];
  const target = zpost("tgt", TEXT, "published");
  handler = async () => jsonResp({ posts: [target] });
  const r = await zernioFind("https://zernio.com/api/v1/posts", {}, TEXT, "boom");
  check("F4c target on page 1 -> found on first call (no page 2 needed)", r.ok === true && r.pid === "tgt" && listCalls().length === 1, JSON.stringify(listCalls()));
}
{
  const hit = zpost("x1", TEXT, "failed");
  handler = async () => jsonResp({ posts: [hit] });
  const r = await zernioFind("https://zernio.com/api/v1/posts", {}, TEXT, "boom");
  check("R3 found failed -> false (unchanged)", r.ok === false && /found failed/.test(r.why), JSON.stringify(r));
}

console.log(`\ng67-zernio-lookup-2026-11-30: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
