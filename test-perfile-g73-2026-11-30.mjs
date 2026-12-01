// test-perfile-g73-2026-11-30.mjs — per-file fix wave, goalbot part 73
// (pubHealth L7485-7519, bufferPost0 L7528-7580 live fad82874).
//
// Every F-check below FAILS on pristine fad82874 and PASSES on the patched
// branch (node-proved first in ../prove-g73.mjs against verbatim live bytes).
//
// F01 (A): bufferPost0 lookup failure = immediate phantom publish. ANY failure
//     inside the single lookup attempt (fetch throw, unguarded r2.json() on a
//     non-JSON error body, "no list") landed in a bare catch that set ok=true
//     AND recorded it as a VERIFIED success (bok + bokday). Fix: ONE retry
//     (6 s sleep, mirroring zernioFind) before assuming; r2.json() guarded;
//     a final lookup failure still returns true (never risk a duplicate) but
//     sets `assumed`, writes `bassumed`, and does NOT write bok / bumpOkDay.
// F02 (B): pubHealth Hermoso probe ran TWO sequential fetches each with its
//     own fresh T(2500) -> hP worst case ~5 s, contradicting the range's own
//     comment ("2.5 s fits (2.5+8+2.5=13)") and overflowing the watchdog's
//     15 s publishers budget (5+8+5=18). Fix: both fetches share ONE 2.5 s
//     deadline (hT0 at hP start; second fetch gets the remaining time).
// F03 (C): bday daily-cap NaN poisoning. A non-numeric stored bday value (or
//     BUFFER_DAILY) parsed as NaN; `n >= NaN` is always false so the 230/day
//     cap never tripped, and String(NaN+1)="NaN" was re-stored, poisoning the
//     counter until its 48 h TTL expired. Fix: finite guards on both parses
//     (n defaults to 0, cap defaults to 230). NOTE: the g73 report's sketched
//     regression ("garbage value with 230 prior attempts -> false") is
//     incoherent with this design — a garbage value carries no attempt count,
//     so it is treated as 0 and the counter is REPAIRED, not fail-closed;
//     the cap is enforced via the BUFFER_DAILY guard instead (F03-2).
//
// Timers are stubbed to immediate except the F02 section, which uses REAL
// timers because the defect IS the timeout budget (restored before §F02).
// Run: node test-perfile-g73-2026-11-30.mjs

const _setTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ..._a) => _setTimeout(fn, 0);

const { bufferPost0, pubHealth, wrapState } = await import("./worker.js");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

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
    if (b.op === "kc_incr") return { ok: false }; // force the STATE read-modify-write fallback so bokday: is observable in STATE
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}

function makeEnv(vars = {}, seed = {}) {
  const store = new Map(Object.entries(seed));
  const STATE = {
    get: async (k, _t) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const raw = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "k-test", BUFFER_CHANNEL: "chan1", ...vars, STATE, QUOTA, _store: store };
  const env = wrapState(raw);
  env._store = store;
  return env;
}

const TODAY = new Date().toISOString().slice(0, 10);
const BDAY = "bday:" + TODAY;
const BOKDAY = "bokday:" + TODAY;
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const TEXT = "goal test post g73";
let handler = null;
globalThis.fetch = async (url, opts) => handler(url, opts);
const createOk = () => jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } });
const lookupHit = () => jsonResp({ data: { posts: { edges: [{ node: { id: "p1", status: "sent", text: TEXT, createdAt: new Date().toISOString() } }] } } });
const lookupMiss = () => jsonResp({ data: { posts: { edges: [] } } });
const isCreate = (opts) => { try { return JSON.parse(opts.body).query.includes("createPost"); } catch { return false; } };

// ---------- regressions: fast paths still work ----------
{
  handler = async () => createOk();
  const env = makeEnv();
  check("R1 fast createPost sent -> true, bok + bokday recorded", (await bufferPost0(env, TEXT)) === true && (await env.STATE.get("bok")) !== null && (await env.STATE.get(BOKDAY)) === "1");
  check("R1 bday attempt counter = 1", (await env.STATE.get(BDAY)) === "1");
}
{
  handler = async () => jsonResp({ data: { createPost: null }, errors: [{ message: "bad channel" }] }, 400);
  const env = makeEnv();
  check("R2 createPost 400 -> false, berr written, no bok", (await bufferPost0(env, TEXT)) === false && (await env.STATE.get("bok")) === null && (await env.STATE.get("berr")) !== null);
}

// ---------- F01: lookup retry + assumed recorded distinctly ----------
{
  let lookups = 0;
  handler = async (url, opts) => {
    if (isCreate(opts)) throw new Error("fetch failed");
    lookups++;
    throw new Error("socket hangup");
  };
  const env = makeEnv();
  const ret = await bufferPost0(env, TEXT);
  check("F01-1 lookup throws twice -> still true (never risk a duplicate)", ret === true, "ret=" + JSON.stringify(ret));
  check("F01-1 lookup was RETRIED once (2 attempts, not 1)", lookups === 2, "lookups=" + lookups);
  check("F01-1 assumed is NOT a verified success: no bok", (await env.STATE.get("bok")) === null);
  check("F01-1 assumed does NOT pollute the verified counter: no bokday", (await env.STATE.get(BOKDAY)) === null);
  const ba = JSON.parse((await env.STATE.get("bassumed")) || "null");
  check("F01-1 bassumed written with the why", !!ba && /assumed/.test(ba.why || ""), "bassumed=" + JSON.stringify(await env.STATE.get("bassumed")));
}
{
  let lookups = 0;
  handler = async (url, opts) => {
    if (isCreate(opts)) throw new Error("fetch failed");
    lookups++;
    if (lookups === 1) throw new Error("socket hangup");
    return lookupHit();
  };
  const env = makeEnv();
  const ret = await bufferPost0(env, TEXT);
  check("F01-2 lookup fails once then finds the post -> true, retried", ret === true && lookups === 2, "ret=" + JSON.stringify(ret) + " lookups=" + lookups);
  check("F01-2 found-after-timeout IS verified: bok + bokday recorded, no bassumed", (await env.STATE.get("bok")) !== null && (await env.STATE.get(BOKDAY)) === "1" && (await env.STATE.get("bassumed")) === null);
}
{
  let lookups = 0;
  handler = async (url, opts) => {
    if (isCreate(opts)) throw new Error("fetch failed");
    lookups++;
    return { ok: false, status: 500, headers: { get: () => "text/html" }, json: async () => { throw new Error("Unexpected token <"); }, text: async () => "<html>error</html>" };
  };
  const env = makeEnv();
  const ret = await bufferPost0(env, TEXT);
  check("F01-3 lookup HTML error body (json throws) -> true, retried, assumed not verified", ret === true && lookups === 2 && (await env.STATE.get("bok")) === null && (await env.STATE.get("bassumed")) !== null, "ret=" + JSON.stringify(ret) + " lookups=" + lookups);
}
{
  let lookups = 0;
  handler = async (url, opts) => {
    if (isCreate(opts)) throw new Error("fetch failed");
    lookups++;
    return lookupMiss();
  };
  const env = makeEnv();
  const ret = await bufferPost0(env, TEXT);
  check("F01-4 control: lookup answers with no hit -> false, no bok, no bassumed", ret === false && lookups === 1 && (await env.STATE.get("bok")) === null && (await env.STATE.get("bassumed")) === null, "ret=" + JSON.stringify(ret));
}

// ---------- F03: NaN poisoning guards ----------
{
  let fetchCalls = 0;
  handler = async (...a) => { fetchCalls++; return createOk(); };
  const env = makeEnv({}, { [BDAY]: "garbage" });
  const ret = await bufferPost0(env, TEXT);
  check("F03-1 garbage bday value: treated as 0 attempts, createPost called", ret === true && fetchCalls === 1, "ret=" + JSON.stringify(ret));
  check("F03-1 counter REPAIRED to '1', never re-stored as 'NaN'", (await env.STATE.get(BDAY)) === "1", "bday=" + JSON.stringify(await env.STATE.get(BDAY)));
}
{
  let fetchCalls = 0;
  handler = async (...a) => { fetchCalls++; return createOk(); };
  const env = makeEnv({ BUFFER_DAILY: "garbage" }, { [BDAY]: "230" });
  const ret = await bufferPost0(env, TEXT);
  check("F03-2 BUFFER_DAILY='garbage' with 230 attempts: cap defaults to 230 -> false, no fetch", ret === false && fetchCalls === 0, "ret=" + JSON.stringify(ret) + " calls=" + fetchCalls);
}
{
  let fetchCalls = 0;
  handler = async (...a) => { fetchCalls++; return createOk(); };
  const env = makeEnv({}, { [BDAY]: "230" });
  const ret = await bufferPost0(env, TEXT);
  check("F03-3 control: bday 230 at default cap 230 -> false, no fetch", ret === false && fetchCalls === 0, "ret=" + JSON.stringify(ret));
}
{
  let fetchCalls = 0;
  handler = async (...a) => { fetchCalls++; return createOk(); };
  const env = makeEnv({}, { [BDAY]: "NaN" });
  const ret = await bufferPost0(env, TEXT);
  check("F03-4 stored 'NaN' literal: treated as 0, repaired to '1'", ret === true && fetchCalls === 1 && (await env.STATE.get(BDAY)) === "1", "ret=" + JSON.stringify(ret) + " bday=" + JSON.stringify(await env.STATE.get(BDAY)));
}

// ---------- F02: shared Hermoso deadline (REAL timers) ----------
console.log("--- F02 (real timers) ---");
globalThis.setTimeout = _setTimeout;
{
  const delayAbortable = (ms, signal) => new Promise((res, rej) => {
    const t = _setTimeout(res, ms);
    if (signal) signal.addEventListener("abort", () => { clearTimeout(t); rej(new Error("aborted")); }, { once: true });
  });
  handler = async (url, opts) => {
    if (String(url).includes("/v1/channels")) {
      await delayAbortable(2400, opts && opts.signal);
      return jsonResp({ data: [{ id: "facebook", connected: true, needs_reconnect: false, account: "a" }] });
    }
    if (String(url).includes("list_meta_pages")) {
      await delayAbortable(10000, opts && opts.signal);
      return jsonResp({ data: { pages: [{ id: "1376897938841799" }] } });
    }
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ HERMOSO_KEY: "h-test" });
  const t0 = Date.now();
  await pubHealth(env);
  const elapsed = Date.now() - t0;
  console.log("F02-1 elapsed ms: " + elapsed + " (pristine was 4906)");
  check("F02-1 slow channels (2.4 s) + hanging pages -> pubHealth resolves <3.5 s (shared 2.5 s deadline)", elapsed < 3500, "elapsed=" + elapsed);
}
{
  handler = async (url) => {
    if (String(url).includes("/v1/channels")) return jsonResp({ data: [{ id: "facebook", connected: true, needs_reconnect: false, account: "a" }] });
    if (String(url).includes("list_meta_pages")) return jsonResp({ data: { pages: [{ id: "1376897938841799" }] } });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ HERMOSO_KEY: "h-test" });
  const out = await pubHealth(env);
  check("F02-2 fast path: channels + pages answer immediately -> page.found true", out.hermoso && out.hermoso.page && out.hermoso.page.found === true, "hermoso=" + JSON.stringify(out.hermoso));
}

console.log(`\ntest-perfile-g73: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
