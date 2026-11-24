// KV burn diagnosis + regression test — 23 Nov 2026.
//
// Cloudflare GraphQL (account tffh, namespace STATE 1862b6ee…):
//   22 Nov: goalbot STATE wrote 1,084 PUTs (79% of the account's 1,378);
//           21 Nov it wrote only 49. 23 Nov pace: 48/hour, exactly 1 PUT
//           per minute on every minute EXCEPT minutes divisible by 5
//           (the per-minute tick; m5 minutes take the yt/lineup/cup branch).
//   The goalbot's own counter says w=0 — so the writes BYPASS wrapState.
//
// ROOT CAUSE (proven 23 Nov ~10:15 CET, three independent confirmations):
//   feedSplitTick (22 Nov 01:24 CET) runs the feed loop in ITS OWN
//   invocation on every non-m5 tick: scheduled -> feedCallSelf -> GET
//   /?job=feed -> feedJob() -> guardLog("feed_job_ok"). The split
//   invocation ALWAYS logs that one line. GOALBOT.fetch's finally calls
//   kvFlush(env0) with the UNWRAPPED env, and guardFlush falls back to
//   env.STATE.put when putBatched is missing — so every split invocation
//   writes guard:log DIRECTLY to raw KV. 1 put/tick x 48 non-m5 ticks
//   = 48/hour; the 22 Nov split deploy started the burn (21 Nov: 49
//   writes; 22 Nov: 1,084 = 48 x 22.6h, exact). Raw-KV reads confirm:
//   feed:lastrun + tick:lock + feed:wdlog are 404 in raw KV (DO-only),
//   while guard:log holds a FRESH feed_job_ok entry every minute.
// FIX (2026-11-23): (1) GOALBOT.fetch flushes the WRAPPED env, so the
//   guard batch routes to the DO via putBatched (diagnostics preserved);
//   (2) guardFlush FAIL-SAFE: with no putBatched (raw env) it KEEPS the
//   batch for a later wrapped flush instead of raw-putting diagnostics —
//   a dropped batch is diagnostics lost forever, not just delayed
//   (2026-11-24 guard-log restore: the 23 Nov code spliced first and
//   dropped, which is why review showed 14 Nov as newest).
//
// Run: node test-kv-burn-2026-11-23.mjs   (exit 1 on any FAIL)
import GOALBOT, {
  wrapState, run, kickoffTick, mustCoverTick, storyDrain, foEvaluate,
  ytRun, lineupRun, cupRun, kvbReset, kvFlush, getKvLvl, getDoLvl,
  claimOnce, guardLog, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra));
  cond ? pass++ : fail++;
};

// ---------- mock KV (raw namespace; records every PUT/DELETE/LIST) ----------
function makeKv() {
  const store = new Map();
  const puts = []; // {k, v}
  const dels = [];
  const lists = [];
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _o) => { puts.push({ k, v: String(v) }); store.set(k, String(v)); },
    delete: async (k) => { dels.push(k); store.delete(k); },
    list: async ({ prefix, limit } = {}) => {
      lists.push(prefix || "");
      const keys = [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)).slice(0, limit || 1000);
      return { keys: keys.map((name) => ({ name })), list_complete: true };
    },
  };
  kv.raw = kv;
  return { kv, store, puts, dels, lists };
}

// ---------- mock Durable Object (healthy): kc_*/sp_*/quota ops in memory ----------
function makeDo() {
  const st = new Map(); // "kc:<key>" -> {v, e} | {tomb, e}
  const ops = {}; // op -> count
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

// ---------- mock fetch: quiet night — every feed/endpoint returns empty ----------
const _realFetch = globalThis.fetch;
globalThis.fetch = async (url, _opts) => {
  const u = String(url);
  if (u.includes("bsky.app")) return { ok: true, status: 200, json: async () => ({ feed: [] }), text: async () => "{}" };
  return { ok: true, status: 200, json: async () => ({}), text: async () => "{}" };
};

function makeEnv() {
  const { kv, store, puts, dels, lists } = makeKv();
  const { QUOTA, _ops, _st } = makeDo();
  const env = {
    TABLE_V2: "true", TABLE_V2_CRON: "slot", CUPS_X: "true",
    STATE: kv, QUOTA,
    _kv: { kv, store, puts, dels, lists }, _do: { ops: _ops, st: _st },
  };
  return env;
}

const putSummary = (puts) => {
  const byKey = {};
  for (const p of puts) byKey[p.k] = (byKey[p.k] || 0) + 1;
  return byKey;
};

// ---------- (A) one quiet non-m5 tick, healthy DO ----------
{
  kvbReset();
  const env = makeEnv();
  const w = wrapState(env);
  await foEvaluate(w).catch(() => null);
  await kickoffTick(w).catch(() => null);
  await mustCoverTick(w).catch(() => null);
  await storyDrain(w).catch(() => null);
  await run(w, true).catch(() => null); // dry feed pass (no posts)
  await kvFlush(w).catch(() => null);
  console.log("A: raw-KV puts after ONE quiet non-m5 tick:", JSON.stringify(putSummary(env._kv.puts)), "| total:", env._kv.puts.length, "| DO ops:", JSON.stringify(env._do.ops), "| KV lvl:", getKvLvl(), "DO lvl:", getDoLvl());
  check("A: quiet non-m5 tick writes ZERO raw-KV puts (the 48/hour burn)", env._kv.puts.length === 0, JSON.stringify(putSummary(env._kv.puts)));
}

// ---------- (B) 12 consecutive quiet non-m5 ticks ----------
{
  kvbReset();
  const env = makeEnv();
  const w = wrapState(env);
  for (let i = 0; i < 12; i++) {
    await foEvaluate(w).catch(() => null);
    await kickoffTick(w).catch(() => null);
    await mustCoverTick(w).catch(() => null);
    await storyDrain(w).catch(() => null);
    await kvFlush(w).catch(() => null);
  }
  console.log("B: raw-KV puts after 12 quiet ticks:", JSON.stringify(putSummary(env._kv.puts)), "| total:", env._kv.puts.length);
  check("B: 12 quiet ticks write ZERO raw-KV puts", env._kv.puts.length === 0, JSON.stringify(putSummary(env._kv.puts)));
}

// ---------- (C) one m5 tick (yt/lineup/cup branch) ----------
{
  kvbReset();
  const env = makeEnv();
  const w = wrapState(env);
  await ytRun(w).catch(() => null);
  await lineupRun(w).catch(() => null);
  await cupRun(w).catch(() => null);
  await kvFlush(w).catch(() => null);
  console.log("C: raw-KV puts after ONE m5 tick:", JSON.stringify(putSummary(env._kv.puts)), "| total:", env._kv.puts.length);
  check("C: m5 tick writes ZERO raw-KV puts", env._kv.puts.length === 0, JSON.stringify(putSummary(env._kv.puts)));
}

// ---------- (D) claimOnce with a healthy DO writes ZERO raw-KV puts ----------
{
  kvbReset();
  const env = makeEnv();
  const w = wrapState(env);
  const first = await claimOnce(w, "tick:lock", 180, "tick");
  const second = await claimOnce(w, "tick:lock", 180, "tick");
  console.log("D: claimOnce tick:lock first:", first, "second:", second, "| raw puts:", JSON.stringify(putSummary(env._kv.puts)));
  check("D: claimOnce (healthy DO) claims in the DO, zero raw-KV puts", env._kv.puts.length === 0 && first === true && second === false, JSON.stringify(putSummary(env._kv.puts)));
}

// ---------- (E) the SPLIT feed invocation through the REAL fetch path ----------
// This is the burn: scheduled -> feedCallSelf -> GET /?job=feed -> feedJob()
// logs feed_job_ok -> GOALBOT.fetch finally kvFlush(env0). Pre-fix this
// writes guard:log DIRECTLY to raw KV (1 put per split invocation = 48/hour).
{
  kvbReset();
  const env = makeEnv();
  env.QUOTA_KEY = "test-key";
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  const res = await GOALBOT.fetch(new Request("https://goalbot.test/?job=feed&k=test-key"), env, ctx0);
  const j = await res.json().catch(() => null);
  await Promise.allSettled(pending);
  console.log("E: /?job=feed ->", JSON.stringify(j), "| raw-KV puts:", JSON.stringify(putSummary(env._kv.puts)), "| total:", env._kv.puts.length, "| DO has guard:log:", env._do.st.has("kc:guard:log"));
  check("E: one split feed invocation writes ZERO raw-KV puts (the 48/hour burn)", env._kv.puts.length === 0, JSON.stringify(putSummary(env._kv.puts)));
  check("E2: the guard batch still lands in the DO (diagnostics preserved)", env._do.st.has("kc:guard:log"), "kc:guard:log missing from DO");
}

// ---------- (F) 12 split feed invocations in a row (one hour's non-m5 pace) ----------
{
  kvbReset();
  const env = makeEnv();
  env.QUOTA_KEY = "test-key";
  for (let i = 0; i < 12; i++) {
    const pending = [];
    const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
    await GOALBOT.fetch(new Request("https://goalbot.test/?job=feed&k=test-key"), env, ctx0);
    await Promise.allSettled(pending);
  }
  console.log("F: raw-KV puts after 12 split feed invocations:", JSON.stringify(putSummary(env._kv.puts)), "| total:", env._kv.puts.length);
  check("F: 12 split feed invocations write ZERO raw-KV puts", env._kv.puts.length === 0, JSON.stringify(putSummary(env._kv.puts)));
}

// ---------- (G) guardFlush fail-safe: a raw env NEVER gets a diagnostics put, and the batch is KEPT ----------
// 2026-11-24 (guard-log restore): the 23 Nov code spliced the batch and then dropped it on a raw env.
// The batch must be KEPT, so a later flush with a wrapped env delivers the line.
{
  kvbReset();
  const env = makeEnv(); // env.STATE is the RAW mock KV (no putBatched)
  await guardLog(env, "test_line", "diagnostics must never cost a KV write", []);
  await guardFlush(env); // raw env: must NOT splice, must NOT write
  console.log("G: raw-KV puts after guardFlush on a RAW env:", JSON.stringify(putSummary(env._kv.puts)), "| total:", env._kv.puts.length);
  check("G: guardFlush on a raw env writes zero raw-KV puts", env._kv.puts.length === 0, JSON.stringify(putSummary(env._kv.puts)));
  const w = wrapState(env);
  await guardFlush(w); // wrapped env: the kept batch must now deliver
  await kvFlush(w).catch(() => null); // flush the batched put into the DO
  const landed = env._do.st.get("kc:guard:log");
  const whats = landed ? JSON.parse(landed.v).map((e) => e.what) : [];
  console.log("G: DO guard:log after wrapped flush:", JSON.stringify(whats));
  check("G2: guardFlush on a raw env KEEPS the batch (a subsequent wrapped flush delivers the line)", whats.includes("test_line"), JSON.stringify(whats));
}

globalThis.fetch = _realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
