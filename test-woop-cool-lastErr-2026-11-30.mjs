// g66 (2026-11-30): Woop 429 cooldown + kvFlushInner lastErr preservation.
// F2 (B): woopPost never cooled on a persistent Woop 429 — every tick re-fetched
//   the media, re-uploaded it, and re-hit the throttle, while bufferPost0 cools
//   via coolMark on 429 and zernioPost sets zskip. Fix: woopPost's `call`
//   helper marks cool:woop (via coolMark, same helper bufferPost0 uses) when a
//   POST's final attempt still returns 429. GET/DELETE (status poll, cancel)
//   never cool: a throttled poll says nothing about the post.
// F3 (C): kvFlushInner's kc_stats merge-back overwrote a NEWER lastErr recorded
//   during the hung DO call with the older delta's lastErr, losing the freshest
//   error string (and the DO-side isLimitErr fast-path in kc_stats). Fix:
//   merge the old lastErr back only when nothing newer was recorded.
// Harness: repo test style — fake DO (makeDo, ok:true replies) + wrapState env,
// globalThis.fetch stubbed per case, real timers (429 retries cost 3x1.5 s,
// one poll cycle costs 6 s). PASS/FAIL lines, exit 1 on any FAIL.
import {
  woopPost, kvFlushInner,
  getKvStats, setKvStats, resetKvFlushAt, resetGuardBuf, wrapState,
} from "./worker.js";

let fails = 0;
function ok(name, cond, detail = "") {
  if (cond) console.log(`PASS — ${name}`);
  else { fails++; console.log(`FAIL — ${name} :: ${detail}`); }
}
const realFetch = globalThis.fetch;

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
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_incr") {
      const e = st.get(K(b.k));
      const cur = e && !e.tomb && e.v != null ? parseInt(e.v) || 0 : 0;
      const nv = cur + (b.by || 1);
      st.set(K(b.k), { v: String(nv), e: now() + (b.ttl || 172800) * 1000 });
      return { ok: true, v: nv };
    }
    if (b.op === "kc_stats") {
      return { ok: true, day: new Date().toISOString().slice(0, 10), lvl: 0, pct: { q: 0 }, tot: {}, reserve: {} };
    }
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _st: st };
}
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  const { QUOTA, _st } = makeDo();
  const raw = { KV_BUDGET: "false", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const jsonResp = (j, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: () => "application/json" },
  json: async () => j, text: async () => JSON.stringify(j),
});
const imgResp = () => ({
  ok: true, status: 200,
  headers: { get: (h) => (h.toLowerCase() === "content-type" ? "image/jpeg" : null) },
  arrayBuffer: async () => JPEG, json: async () => ({}),
});
const ACCT = "188444449943060480"; // default WOOP_ACCOUNT (worker.js L6864)
const publishedPost = (pid) => ({ id: pid, socialAccountPosts: [{ socialAccountId: ACCT, platform: "FACEBOOK", deliveryStatus: "PUBLISHED" }] });
const sendingPost = (pid) => ({ id: pid, socialAccountPosts: [{ socialAccountId: ACCT, platform: "FACEBOOK", deliveryStatus: "SENDING" }] });

// ---------- 1. Persistent POST 429 cools woop ----------
{
  const env = makeEnv({ WOOP_ON: "true", WOOP_KEY: "k-test" });
  let posts = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.woopsocial.com/v1/posts")) { posts++; return jsonResp({ error: "slow down" }, 429); }
    throw new Error("unexpected fetch " + url);
  };
  const r = await woopPost(env, "cool test, no media");
  ok("1. persistent POST 429 returns false (not budget, not assumed)",
    r === false, `r=${JSON.stringify(r)}`);
  ok("2. persistent POST 429 retried 4x (3 loop + final)",
    posts === 4, `posts=${posts}`);
  ok("3. persistent POST 429 sets cool:woop (F2 fix)",
    (await env.STATE.get("cool:woop")) !== null, `cool:woop=${await env.STATE.get("cool:woop")}`);
  ok("4. persistent POST 429 sets cooln:woop to 1 (first strike)",
    (await env.STATE.get("cooln:woop")) === "1", `cooln:woop=${await env.STATE.get("cooln:woop")}`);
  ok("5. persistent POST 429 records werr with the 429",
    (await env.STATE.get("werr") || "").includes("429"), `werr=${await env.STATE.get("werr")}`);
}

// ---------- 2. Transient 429 (retry succeeds) does NOT cool ----------
{
  const env = makeEnv({ WOOP_ON: "true", WOOP_KEY: "k-test" });
  let posts = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.woopsocial.com/v1/posts")) {
      posts++;
      return posts === 1 ? jsonResp({ error: "slow down" }, 429) : jsonResp(publishedPost("woop-p2"), 201);
    }
    throw new Error("unexpected fetch " + url);
  };
  const r = await woopPost(env, "transient 429 test");
  ok("6. transient 429 then success returns true",
    r === true, `r=${JSON.stringify(r)}`);
  ok("7. transient 429 does NOT set cool:woop",
    (await env.STATE.get("cool:woop")) === null, `cool:woop=${await env.STATE.get("cool:woop")}`);
  ok("8. transient 429 records wok (verified publish)",
    (await env.STATE.get("wok") || "").includes("woop-p2"), `wok=${await env.STATE.get("wok")}`);
}

// ---------- 3. A 429 on the status-poll GET does NOT cool ----------
{
  const env = makeEnv({ WOOP_ON: "true", WOOP_KEY: "k-test" });
  let polls = 0;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u === "https://api.woopsocial.com/v1/posts") return jsonResp(sendingPost("woop-p3"), 201);
    if (u.includes("api.woopsocial.com/v1/posts/woop-p3")) {
      polls++;
      return jsonResp(publishedPost("woop-p3"), 429); // throttled poll, body says PUBLISHED
    }
    throw new Error("unexpected fetch " + url);
  };
  const r = await woopPost(env, "poll 429 test");
  ok("9. poll GET 429 with PUBLISHED body still returns true",
    r === true, `r=${JSON.stringify(r)} polls=${polls}`);
  ok("10. poll GET 429 does NOT set cool:woop (POST-only cooling)",
    (await env.STATE.get("cool:woop")) === null, `cool:woop=${await env.STATE.get("cool:woop")}`);
}

// ---------- 4. Persistent media-upload POST 429 cools too ----------
{
  const env = makeEnv({ WOOP_ON: "true", WOOP_KEY: "k-test" });
  let uploads = 0;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("api.woopsocial.com/v1/media")) { uploads++; return jsonResp({ error: "slow down" }, 429); }
    if (u.startsWith("https://img.test/")) return imgResp();
    throw new Error("unexpected fetch " + url);
  };
  const r = await woopPost(env, "media 429 test", "https://img.test/card.jpg");
  ok("11. persistent media-upload 429 returns false",
    r === false, `r=${JSON.stringify(r)}`);
  ok("12. persistent media-upload 429 retried 4x",
    uploads === 4, `uploads=${uploads}`);
  ok("13. persistent media-upload 429 sets cool:woop",
    (await env.STATE.get("cool:woop")) !== null, `cool:woop=${await env.STATE.get("cool:woop")}`);
  ok("14. persistent media-upload 429 records werr mentioning the upload",
    (await env.STATE.get("werr") || "").includes("media upload 429"), `werr=${await env.STATE.get("werr")}`);
}

// ---------- 5. kvFlushInner merge-back keeps the NEWER lastErr (F3 fix) ----------
{
  resetGuardBuf(); resetKvFlushAt(); setKvStats({ err: 1, lastErr: "OLD limit err" });
  const throwingRaw = {
    get: async () => { throw new Error("NEW kv down"); },
    put: async () => {}, delete: async () => {},
    list: async () => ({ keys: [], list_complete: true }),
  };
  const { QUOTA } = makeDo();
  const wrapped = wrapState({ STATE: throwingRaw, QUOTA, KV_BUDGET: "false" });
  const q = {
    idFromName: () => "page",
    get: () => ({
      fetch: async () => {
        await wrapped.STATE.get("x"); // kvErr -> fresh KV_STATS.lastErr = "NEW kv down"
        throw new Error("DO hung then failed");
      },
    }),
  };
  const st = {
    get: async () => null, put: async () => {}, delete: async () => {},
    putBatched: async () => {}, flushBatched: async () => {},
  };
  await kvFlushInner({ STATE: st, QUOTA: q });
  const after = getKvStats();
  ok("15. merge-back keeps the counts (err 1 old + 1 new)",
    after.err === 2, `stats=${JSON.stringify(after)}`);
  ok("16. merge-back keeps the NEWER lastErr (F3 fix)",
    after.lastErr === "NEW kv down", `lastErr=${JSON.stringify(after.lastErr)}`);
}

// ---------- 6. Merge-back still restores the old lastErr when nothing newer exists ----------
{
  resetGuardBuf(); resetKvFlushAt(); setKvStats({ err: 1, lastErr: "OLD limit err" });
  const q = {
    idFromName: () => "page",
    get: () => ({ fetch: async () => { throw new Error("DO down"); } }),
  };
  const st = {
    get: async () => null, put: async () => {}, delete: async () => {},
    putBatched: async () => {}, flushBatched: async () => {},
  };
  await kvFlushInner({ STATE: st, QUOTA: q });
  const after = getKvStats();
  ok("17. merge-back with no newer error restores counts + old lastErr",
    after.err === 1 && after.lastErr === "OLD limit err", `stats=${JSON.stringify(after)}`);
}

globalThis.fetch = realFetch;
console.log(fails ? `${fails} CHECK(S) FAILED` : "ALL 17 CHECKS PASSED");
process.exit(fails ? 1 : 0);
