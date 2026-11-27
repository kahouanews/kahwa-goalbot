// test-guard-log-restore-2026-11-24.mjs — guard:log transport restore (spec 02 §7).
//
// Spec: ~/workspace/kahwa-project/sadd-goal-fix-2026-11-24/radical/02-guard-logging.md
// The fix under test (already in worker.js): guardFlush checks putBatched BEFORE
// splicing + re-queues on failure (Fix 1), flushBatched re-queues failed chunks
// once (Fix 1b), feedJob flushes INLINE awaited before returning (Fix 2),
// scheduled awaits the per-minute chain inline + flushes inline (Fix 3), kvFlush
// serialized per isolate via KV_FLUSH_CHAIN (Fix 4).
//
// Harness (copied from test-kv-burn-2026-11-23.mjs, 9/9 passing): mock DO
// (healthy, in-memory kc_*/sp_* ops) + mock raw KV recording every put, wrapped-env
// construction, case-G/G2 pattern. The child invocation is a SEPARATE module
// instance (import "./worker.js?child=1" — worker.js has no imports, so the
// query-suffixed import is a distinct module with its own GUARD_BUF; verified
// in a /tmp probe: parent guardFlush cannot see a line logged by the child).
//
// KNOWN NODE LIMITATION — case 1 (verified empirically, /tmp/guard-test):
// a no-op child waitUntil does NOT drop the child's flush in Node. The child's
// GOALBOT.fetch finally evaluates kvFlush(...) eagerly and the promise's
// microtasks run even though nobody awaits it. Proof: with feedJob's inline
// kvFlush REMOVED from a /tmp copy of worker.js (real worker.js untouched),
// case 1 STILL passes ([feed_split_ok, feed_job_ok] in the DO) — the child's
// waitUntil flush rescues the lines in Node. In production Cloudflare the
// callee's waitUntil is explicitly NOT guaranteed once the caller ends, so the
// case cannot fail pre-fix in Node the way it would live. What case 1 DOES pin
// in Node: the production topology (separate module instances / separate
// GUARD_BUFs), the inline-flush path (feed_job_ok durable before the parent
// sees the response), the parent chain-end flush (feed_split_ok), and zero
// raw-KV puts. The production guarantee itself rests on feedJob's inline
// awaited flush, which this case exercises.
//
// FIXED 2026-11-24 (follow-up PR): the two worker defects this file first
// exposed are now fixed in worker.js — the assertions below pin the FIXED
// behaviour, 20/20 green:
//  - Case 3b/3c: flushBatched's kvPut fallback no longer consumes a failed
//    batch into raw KV — KVB_MEM/NO_FALLBACK keys (guard:log) fail into the
//    re-queue instead (per-item tracking, not per-chunk okAny), and a
//    re-queued item clears the latched doDown so the retry actually attempts
//    kc_mput. See worker.js flushBatched.
//  - Case 5 goal_retracted: mcPublish + feedGoalMark now dual-write the
//    mcgoal: marker to raw KV via rawMark (the DO copy stays the truth;
//    the raw copy is only an enumeration index for raw.list()), so
//    mcRetractCheck finds posted goals under the wrapped scheduled env.
//    The AF-drop marker stays DO-only on purpose (never posted).
//
// Run: node test-guard-log-restore-2026-11-24.mjs   (exit 1 on any FAIL)
import GOALBOT, {
  wrapState, kvFlush, guardLog, guardFlush, kvbReset,
} from "./worker.js";
const childMod = await import("./worker.js?child=1"); // separate module instance = separate GUARD_BUF / KV_FLUSH_CHAIN / CLAIM_MEM
const childGOALBOT = childMod.default;
const childWrapState = childMod.wrapState, childKvFlush = childMod.kvFlush;
const childGuardLog = childMod.guardLog, childGuardFlush = childMod.guardFlush;
const childKvbReset = childMod.kvbReset;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra));
  cond ? pass++ : fail++;
};

// ---------- mock KV (raw namespace; records every PUT) ----------
function makeKv() {
  const store = new Map();
  const puts = []; // {k, v}
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _o) => { puts.push({ k, v: String(v) }); store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix, limit } = {}) => {
      const keys = [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)).slice(0, limit || 1000);
      return { keys: keys.map((name) => ({ name })), list_complete: true };
    },
  };
  kv.raw = kv;
  return { kv, store, puts };
}

// ---------- mock Durable Object (healthy unless the outage flag is set) ----------
// outage mode "writes": kc_mput + kc_put throw (the DO's write path is down);
// kc_mget / kc_stats stay healthy, so guardFlush's read + queue succeed and
// the test exercises flushBatched's re-queue path (Fix 1b), not guardFlush's.
function makeDo() {
  const st = new Map(); // "kc:<key>" -> {v, e}
  const ops = {}; // op -> count
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  let outage = false;
  async function handle(b) {
    ops[b.op] = (ops[b.op] || 0) + 1;
    if (outage && (b.op === "kc_mput" || b.op === "kc_put")) throw new Error("do write down");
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
    if (b.op === "kc_idxappend") { // KV LIST FIX (2026-11-26): mirror of worker.js kcHandle kc_idxappend (mock DOs must model the op, or appends silently vanish)
      const k = K(b.k), e = st.get(k); let arr = [];
      try { const p = e && !e.tomb && e.v ? JSON.parse(e.v) : []; if (Array.isArray(p)) arr = p; } catch {}
      const rec = b.rec || {};
      if (typeof rec.m !== "string" || typeof rec.t !== "string" || typeof rec.p !== "string") return { ok: false };
      const key = rec.m + "|" + rec.t + "|" + rec.p;
      if (!arr.some((r) => Array.isArray(r) && r.length >= 3 && (r[0] + "|" + r[1] + "|" + r[2]) === key)) arr.push([rec.m, rec.t, rec.p]);
      st.set(k, { v: JSON.stringify(arr), e: now() + (b.ttl || 86400) * 1000 });
      return { ok: true, n: arr.length };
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _ops: ops, _st: st, setOutage: (v) => { outage = !!v; } };
}

// ---------- fetch stubs ----------
const _realFetch = globalThis.fetch;
// Quiet night (cases 1, 4, 7): every feed/endpoint returns empty.
function installQuietFetch() {
  globalThis.fetch = async (url, _opts) => {
    const u = String(url);
    if (u.includes("bsky.app")) return { ok: true, status: 200, json: async () => ({ feed: [] }), text: async () => "{}" };
    return { ok: true, status: 200, json: async () => ({}), text: async () => "{}" };
  };
}
installQuietFetch();

// ---------- helpers ----------
// Read the DO's guard:log directly (never via readGuardLog — that DRAINS the
// module buffer into a throwaway DO and would steal the lines under test).
const doGuardWhats = (st) => {
  const e = st.get("kc:guard:log");
  return e ? JSON.parse(e.v).map((x) => x.what) : [];
};
const doGuardLines = (st) => {
  const e = st.get("kc:guard:log");
  return e ? JSON.parse(e.v) : [];
};
// Drain a module's GUARD_BUF into a throwaway DO (nothing persists anywhere);
// a section that doesn't drain leaves lines for the next section.
async function drainParentBuffer() {
  const { QUOTA } = makeDo();
  const { kv } = makeKv();
  await guardFlush(wrapState({ STATE: kv, QUOTA }));
}
async function drainChildBuffer() {
  const { QUOTA } = makeDo();
  const { kv } = makeKv();
  await childGuardFlush(childWrapState({ STATE: kv, QUOTA }));
}
function resetBudgets() { kvbReset(); childKvbReset(); }
// A non-m5 minute today (UTC) for the scheduled event.
const tickTime = (minute) => { const t = new Date(); t.setUTCMinutes(minute, 0, 0); return t.getTime(); };
// Drive the REAL GOALBOT.scheduled non-m5 tick. Parent ctx0.waitUntil is
// recorded + awaited (scheduled waitUntil is honoured in production); the
// child's ctx0.waitUntil is the no-op under test (never run).
async function driveTick(env, minute) {
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  await GOALBOT.scheduled({ cron: "* * * * *", scheduledTime: tickTime(minute) }, env, ctx0);
  await Promise.allSettled(pending);
}
// Build a parent env + a child env0 sharing one raw KV + one mock DO, with
// FEED_SELF wired to the separate child module instance.
function makeTickEnv(vars = {}) {
  const { kv, store, puts } = makeKv();
  const { QUOTA, _ops, _st, setOutage } = makeDo();
  const childCtx0 = { waitUntil: (_p) => { /* NO-OP, never run: models the service-binding lifecycle gap (spec §2.1) */ } };
  // Fresh child env0 on EVERY call: production gives the callee a fresh env
  // per invocation, so _fetchMain's `env0.STATE = env.STATE` mutation (which
  // pins that invocation's wrapper + memo onto env0) never survives into the
  // next call. Reusing one childEnv0 object across ticks is a HARNESS
  // ARTIFACT with a real consequence: the child's guardFlush then reads its
  // stale memo base and its kc_mput overwrites the parent's lines (proven
  // in /tmp/guard-test/probe-case5d.mjs — tick :14's child flush wiped tick
  // :13's late_goal_recovery/goal_late_post, tick :16's wiped tick :14's).
  // The same hazard would bite production only if the runtime ever reused
  // an env object across invocations; the memo has no freshness check for
  // guard:log, so that reuse would silently corrupt the log. Noted here as
  // a latent robustness caveat, not a failing assertion.
  const freshChildEnv0 = () => ({ ...vars, STATE: kv, QUOTA, QUOTA_KEY: "test-key" });
  const childEnv0 = freshChildEnv0();
  const env = {
    ...vars, STATE: kv, QUOTA, QUOTA_KEY: "test-key",
    FEED_SELF: { fetch: (req) => childGOALBOT.fetch(req, freshChildEnv0(), childCtx0) },
  };
  return { env, childEnv0, kv, store, puts, QUOTA, _ops, _st, setOutage };
}
const TICK_VARS = { TABLE_V2: "true", TABLE_V2_CRON: "slot", CUPS_X: "true" };

// ---------- Case 1: scheduled non-m5 tick (binding child, dropped child waitUntil) ----------
// The case that FAILS on pre-fix code and PASSES with the fix — in production.
// In Node it passes on the fixed code AND would pass with feedJob's inline
// flush removed (proven with a /tmp copy: the child's waitUntil flush still
// runs via microtasks). See the header note: the Node value is the topology
// pin (separate modules/buffers) + the inline-flush path + zero raw puts.
let case1 = null;
{
  console.log("== 1. scheduled non-m5 tick, binding child, dropped child waitUntil ==");
  resetBudgets();
  await drainParentBuffer();
  await drainChildBuffer();
  const t = makeTickEnv(TICK_VARS);
  case1 = t;
  // Sanity FIRST (fresh DO/KV): a line logged in the CHILD module must NOT be
  // visible to a flush from the PARENT module — the two instances do not
  // share GUARD_BUF. Without this, the parent's flush could rescue the
  // child's lines and the case would pass trivially (spec §2.4).
  {
    const s = makeTickEnv(TICK_VARS);
    await childGuardLog(s.childEnv0, "sanity_probe", "child-only line", []);
    const w = wrapState(s.env);
    await guardFlush(w);
    await kvFlush(w).catch(() => null);
    check("1-sanity: parent flush cannot see the child's GUARD_BUF (separate module instances)", !s._st.has("kc:guard:log"), JSON.stringify(doGuardWhats(s._st)));
    await drainChildBuffer(); // the probe line must never leak into a later tick's DO
  }
  await driveTick(t.env, 7);
  const whats = doGuardWhats(t._st);
  const rawGuardPuts = t.puts.filter((p) => p.k === "guard:log").length;
  console.log("1: DO guard whats:", JSON.stringify(whats), "| raw-KV puts:", JSON.stringify(t.puts.map((p) => p.k)), "| DO ops:", JSON.stringify(t._ops));
  check("1a: DO kc:guard:log exists after one scheduled tick", t._st.has("kc:guard:log"), JSON.stringify(whats));
  check("1b: DO guard log contains feed_job_ok (child) AND feed_split_ok (parent)", whats.includes("feed_job_ok") && whats.includes("feed_split_ok"), JSON.stringify(whats));
  check("1c: raw-KV puts for guard:log == 0 (no burn)", rawGuardPuts === 0, "raw guard:log puts=" + rawGuardPuts);
}

// ---------- Case 2: guardFlush on a raw env keeps the batch (mirrors kv-burn G/G2) ----------
{
  console.log("== 2. guardFlush on a raw env keeps the batch ==");
  resetBudgets();
  await drainParentBuffer();
  const { kv, puts } = makeKv();
  const { QUOTA, _st } = makeDo();
  const env = { STATE: kv, QUOTA }; // env.STATE is the RAW mock KV (no putBatched)
  await guardLog(env, "test_line", "diagnostics must never cost a KV write", []);
  await guardFlush(env); // raw env: must NOT splice, must NOT write
  console.log("2: raw-KV puts after guardFlush on a RAW env:", JSON.stringify(puts.map((p) => p.k)), "| total:", puts.length);
  check("2a: guardFlush on a raw env writes zero raw-KV puts", puts.length === 0, JSON.stringify(puts.map((p) => p.k)));
  const w = wrapState(env);
  await guardFlush(w); // wrapped env: the kept batch must now deliver
  await kvFlush(w).catch(() => null); // flush the batched put into the DO
  const whats = doGuardWhats(_st);
  console.log("2: DO guard:log after wrapped flush:", JSON.stringify(whats));
  check("2b: guardFlush on a raw env KEEPS the batch (a subsequent wrapped flush delivers the line)", whats.includes("test_line"), JSON.stringify(whats));
}

// ---------- Case 3: failed flush re-queues (DO outage then healthy) ----------
// EXPECTED FAILURE on the current worker (see below) — assertions kept as
// specified; do NOT weaken them to fit the bug.
//   Outage shape: the DO's WRITE ops (kc_mput + kc_put) throw on flush 1.
//   kc_mput-only would NOT be a failed flush (the per-key kc_put fallback
//   lands the line on flush 1 — verified in a /tmp probe), and Fix 1b's
//   re-queue only engages when kc_mput AND every per-key fallback failed.
//   Worker defect (flushBatched, worker.js L3131-3148, inside wrapState):
//   the per-key fallback chain ends in kvPut (legacy KV), which (a) WRITES
//   guard:log to RAW KV — re-introducing the exact raw-KV write the 23 Nov
//   burn fix removed — and (b) never throws (it swallows its own errors),
//   so okAny is set true and the chunk is NEVER added to `failed` and NEVER
//   re-queued into putBatch. Fix 1b's re-queue is therefore unreachable for
//   guard:log under a DO outage: the line is stranded in raw KV (review
//   reads the DO) and flush 2 has nothing left to deliver. The direct-put
//   path (S.put, L3119) has the KVB_MEM guard — diagnostics stay in memory
//   when the DO is down — but flushBatched calls kvPut directly and bypasses
//   it. Probes (/tmp/guard-test/probe-case3.mjs): mput-only -> line lands
//   via kc_put on flush 1 (3a fails); writes-outage -> 1 raw guard:log put
//   on flush 1, DO empty after flush 2 (3b + 3c fail); full outage -> same.
{
  console.log("== 3. failed flush re-queues (DO write outage, then healthy) ==");
  resetBudgets();
  await drainParentBuffer();
  const { kv, puts } = makeKv();
  const { QUOTA, _st, setOutage } = makeDo();
  const env = { STATE: kv, QUOTA };
  const w = wrapState(env);
  setOutage(true);
  await guardLog(env, "outage_line", "must survive a DO outage", []);
  await kvFlush(w).catch(() => null); // flush 1: DO writes down
  const after1 = doGuardWhats(_st);
  const after1RawGuard = puts.filter((p) => p.k === "guard:log").length;
  console.log("3: after flush 1 (outage): DO guard whats:", JSON.stringify(after1), "| raw puts:", JSON.stringify(puts.map((p) => p.k)));
  check("3a: after flush 1, DO has no guard:log (the flush actually failed)", after1.length === 0, JSON.stringify(after1));
  setOutage(false);
  await kvFlush(w).catch(() => null); // flush 2: DO healthy
  const after2 = doGuardWhats(_st);
  const rawGuardPuts = puts.filter((p) => p.k === "guard:log").length;
  console.log("3: after flush 2 (healthy): DO guard whats:", JSON.stringify(after2), "| raw guard:log puts total:", rawGuardPuts);
  check("3b: after flush 2, DO kc:guard:log contains the line (re-queued, not lost)", after2.includes("outage_line"), JSON.stringify(after2));
  check("3c: raw-KV puts for guard:log == 0 across both flushes", rawGuardPuts === 0, "raw guard:log puts=" + rawGuardPuts + " (" + JSON.stringify(puts.map((p) => p.k)) + ")");
}

// ---------- Case 4: one scheduled tick writes ZERO raw-KV puts (burn guard) ----------
{
  console.log("== 4. one scheduled tick writes ZERO raw-KV puts ==");
  resetBudgets();
  await drainParentBuffer();
  await drainChildBuffer();
  const t = makeTickEnv(TICK_VARS);
  await driveTick(t.env, 11);
  const byKey = {};
  for (const p of t.puts) byKey[p.k] = (byKey[p.k] || 0) + 1;
  console.log("4: raw-KV puts after one full scheduled tick:", JSON.stringify(byKey), "| total:", t.puts.length, "| DO guard whats:", JSON.stringify(doGuardWhats(t._st)));
  check("4a: one scheduled tick writes ZERO raw-KV puts in total (parent + child)", t.puts.length === 0, JSON.stringify(byKey));
  check("4b: DO kc:guard:log is present after the tick (burn guard must not silence the log)", t._st.has("kc:guard:log"), JSON.stringify(doGuardWhats(t._st)));
}

// ---------- Case 5: PR #20 traces land via the scheduled tick ----------
// Minimal Waad-hold + late-recovery + retraction scenarios from
// test-sadd-goal-fix-2026-11-24.mjs (sections A, C, D), driven through the
// REAL GOALBOT.scheduled (case-1 harness) instead of direct mustCoverTick /
// run calls. Distinct fixtures per scenario (the CLAIM_MEM note from
// test-felix-lateness: ev:/minute keys are caption-derived, so two sections
// posting the SAME goals in one process collide even with different fixture
// ids): A = Nassr–Sadd 6050103 (recovery), C = Nassr–Sadd 6050103 feed hold
// (child module — no CLAIM_MEM overlap with the parent's mustCover posts),
// D = Hilal–Ittihad 6050107 (retraction).
// EXPECTED FAILURE was here (worker defect, fixed 2026-11-24 — see the file
// header): mcRetractCheck (worker.js L5007) enumerates posted goals via
// env.STATE.raw.list({prefix: "mcgoal:<fmId>:"}) — the RAW KV — but through
// scheduled the env is WRAPPED, and mcPublish wrote the mcgoal: marker via
// putBatched (worker.js L5099) into the DO ONLY (kc_mput). raw.list() therefore
// returned [] and the retraction never fired, however many phases ran. The
// sadd test proved the retraction only with a RAW env (direct mustCoverTick
// call, no wrapper), where the marker and the list live in the same store.
// FIX (KV LIST FIX 2026-11-26): mcPublish + feedGoalMark append the goal to
// the per-match index mcgoalidx:<fmId> via the DO (kc_idxappend, atomic),
// and mcRetractCheck/postedGoalMinutes read it with one GET — the
// raw.list() enumeration is gone. The DO copy of the marker stays the
// truth (exactly-once is DO-guarded by kc_claim).
const AFC = "afc.goalbot.dev";
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const seedMcDay = async (kv, fmId, lg) => {
  await kv.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fmId, fmId, lg }]));
  await kv.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};
const RON13 = { type: "Goal", time: 13, timeStr: "13", isHome: true, isGoal: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 };
const WAAD22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, isGoal: true, player: { name: "Mohammed Waad" }, homeScore: 1, awayScore: 0 };
const NEV12 = { type: "Goal", time: 12, timeStr: "12", isHome: true, isGoal: true, player: { name: "Ruben Neves" }, homeScore: 0, awayScore: 0 };
const NEV35 = { type: "Goal", time: 35, timeStr: "35", isHome: true, isGoal: true, player: { name: "Ruben Neves" }, homeScore: 1, awayScore: 1 };
const BEN22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, isGoal: true, player: { name: "Karim Benzema" }, homeScore: 1, awayScore: 0 };
const detFor = (events, clockShort, hs, as, home = "Al Nassr FC", away = "Al-Sadd") => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: clockShort, long: clockShort } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
const SADD_BUNDLE = { leagues: [{ name: "AFC Champions League Elite West", ccode: "INT", matches: [{ id: 6050103, home: { name: "Al Nassr FC" }, away: { name: "Al-Sadd" }, status: { started: true, finished: false } }] }] };
let detSadd = detFor([RON13], "38'", 1, 0);
let detRetract = detFor([NEV12, NEV35], "36'", 2, 1, "Al Hilal", "Al Ittihad");
let bundleMode = "empty"; // "empty" | "sadd"
let bskyMode = "empty"; // "empty" | "phantom"
const posted5 = []; // Buffer captures (diagnostics only; assertions are on the guard log)
function installCase5Fetch() {
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("matchDetails?matchId=6050103")) return { ok: true, status: 200, json: async () => detSadd };
    if (u.includes("matchDetails?matchId=6050107")) return { ok: true, status: 200, json: async () => detRetract };
    if (u.includes("matches?date=")) return { ok: true, status: 200, json: async () => (bundleMode === "sadd" ? SADD_BUNDLE : { leagues: [] }) };
    if (u.includes("api.buffer.com")) {
      try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted5.push(t); } catch {}
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
    }
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
    if (u.includes("public.api.bsky.app")) {
      if (u.includes(AFC) && bskyMode === "phantom") return { ok: true, status: 200, json: async () => ({ feed: [{ post: { uri: "at://x/ph1", author: { handle: AFC }, indexedAt: iso(5), record: { text: "GOAL! 35' — Cristiano Ronaldo scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite" } } }] }) };
      return { ok: true, status: 200, json: async () => ({ feed: [] }) };
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
}
const CASE5_VARS = { ...TICK_VARS, KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make" };
{
  console.log("== 5. PR #20 traces land via the scheduled tick ==");
  installCase5Fetch();
  // --- 5A: late recovery (Waad 22') via two scheduled ticks ---
  // Phase 1 (clock 38'): FotMob lists only Ronaldo 13' -> posts (late).
  // Phase 2 (clock 49'): FotMob lists Waad 22' too -> late recovery post.
  {
    resetBudgets();
    await drainParentBuffer();
    await drainChildBuffer();
    bundleMode = "empty"; bskyMode = "empty";
    const t = makeTickEnv(CASE5_VARS);
    await seedMcDay(t.kv, "6050103", "afc.champions");
    detSadd = detFor([RON13], "38'", 1, 0);
    const mark0 = posted5.length;
    await driveTick(t.env, 7);
    detSadd = detFor([RON13, WAAD22], "49'", 1, 1);
    await driveTick(t.env, 8);
    const whats = doGuardWhats(t._st);
    console.log("5A: posted this scenario:", posted5.length - mark0, "| DO guard whats:", JSON.stringify(whats));
    check("5a: late_goal_recovery lands via the scheduled tick (Waad 22' recovery)", whats.includes("late_goal_recovery"), JSON.stringify(whats));
  }
  // --- 5C: held goal (phantom Ronaldo 35') via the feed path in the child ---
  // The actor posts 35' (2-1); FotMob at clock 49' lists only 13' + 22' ->
  // U4-late-unconfirmed hold + verify_hold_goal, HWM held, nothing posted.
  {
    resetBudgets();
    await drainParentBuffer();
    await drainChildBuffer();
    bundleMode = "sadd"; bskyMode = "phantom";
    const t = makeTickEnv(CASE5_VARS);
    const lastVal = iso(60);
    await t.kv.put("last:" + AFC, lastVal);
    detSadd = detFor([RON13, WAAD22], "49'", 1, 1);
    const mark0 = posted5.length;
    await driveTick(t.env, 11);
    const whats = doGuardWhats(t._st);
    console.log("5C: posted this scenario:", posted5.length - mark0, "| HWM held:", (await t.kv.get("last:" + AFC)) === lastVal, "| DO guard whats:", JSON.stringify(whats));
    check("5b: verify_hold_goal lands via the scheduled tick (phantom 35' held in the child feed)", whats.includes("verify_hold_goal"), JSON.stringify(whats));
    check("5c: held goal posts nothing and the high-water mark stays held", posted5.length === mark0 && (await t.kv.get("last:" + AFC)) === lastVal, "posted=" + (posted5.length - mark0));
    bskyMode = "empty";
  }
  // --- 5D: retraction (posted 35' goal corrected when FotMob removes it) ---
  // Phase 1 (clock 36'): FotMob lists Neves 12' + 35' -> both post.
  // Phase 2 (clock 51'): FotMob lists 12' + Benzema 22' (1-1) -> Benzema
  // recovers AND the false 35' goal is corrected with a VARX post.
  // Phase 3: nothing new (correction is once-only via mccorr:).
  {
    resetBudgets();
    await drainParentBuffer();
    await drainChildBuffer();
    bundleMode = "empty"; bskyMode = "empty";
    const t = makeTickEnv(CASE5_VARS);
    await seedMcDay(t.kv, "6050107", "sau.1");
    detRetract = detFor([NEV12, NEV35], "36'", 2, 1, "Al Hilal", "Al Ittihad");
    const mark0 = posted5.length;
    await driveTick(t.env, 13);
    detRetract = detFor([NEV12, BEN22], "51'", 1, 1, "Al Hilal", "Al Ittihad");
    await driveTick(t.env, 14);
    await driveTick(t.env, 16);
    const whats = doGuardWhats(t._st);
    const lines = doGuardLines(t._st);
    console.log("5D: posted this scenario:", posted5.length - mark0, "| DO guard whats:", JSON.stringify(whats), "| DO index:", JSON.stringify([...t._st.keys()].filter((k) => k.startsWith("kc:mcgoalidx:"))));
    check("5d: late_goal_recovery lands via the scheduled tick (Benzema 22' recovery)", whats.includes("late_goal_recovery"), JSON.stringify(whats));
    check("5e: goal_retracted lands via the scheduled tick (35' correction)", whats.includes("goal_retracted"), JSON.stringify(whats) + " | retracted lines: " + JSON.stringify(lines.filter((e) => e.what === "goal_retracted")));
  }
  installQuietFetch(); // cases 6-7 use the quiet stub again
}

// ---------- Case 6: concurrent flushes do not drop a batch (20 iterations) ----------
// Two kvFlush calls in flight with DISTINCT batches on the same wrapped env.
// The microtask yield between firing flush 1 and buffering line B is what
// gives flush 1 its own batch: without it, flush 1 splices both lines and
// the race is never exercised (the production shape is two flushes with
// distinct batches — child waitUntil flush vs parent chain-end flush, §2.3).
// Without Fix 4's KV_FLUSH_CHAIN serialization the two flushes interleave at
// their awaits: both read the same base list, the second putBatched
// overwrites the first in the shared putBatch map, and the first flush's
// lines vanish when the last kc_mput wins. With the fix the second flush
// chains behind the first and merges onto the first flush's memo.
{
  console.log("== 6. concurrent flushes do not drop a batch (20 iterations) ==");
  resetBudgets();
  await drainParentBuffer();
  let lost = 0;
  for (let i = 0; i < 20; i++) {
    const { kv, puts } = makeKv();
    const { QUOTA, _st } = makeDo();
    const w = wrapState({ STATE: kv, QUOTA });
    await guardLog(w, "race-a-" + i, "first batch", []);
    const p1 = kvFlush(w);
    await Promise.resolve(); // let flush 1's inner run and splice [A] (microtask boundary)
    await guardLog(w, "race-b-" + i, "second batch", []);
    const p2 = kvFlush(w);
    await Promise.all([p1, p2]);
    const whats = doGuardWhats(_st);
    const aCount = whats.filter((x) => x === "race-a-" + i).length;
    const bCount = whats.filter((x) => x === "race-b-" + i).length;
    if (aCount !== 1 || bCount !== 1) {
      lost++;
      console.log(`6: iteration ${i} LOST a batch: race-a count=${aCount}, race-b count=${bCount}, whats=${JSON.stringify(whats)}, raw puts=${JSON.stringify(puts.map((p) => p.k))}`);
    }
  }
  check("6: all 20 iterations land both lines exactly once (concurrent kvFlush)", lost === 0, "iterations with a lost/duplicated batch: " + lost + "/20");
}

// ---------- Case 7: /?review=1 returns the DO guard lines ----------
// After case 1: drive the worker's fetch handler with ?review=1 on case 1's
// env (same raw KV + DO) and assert the guard lines appear in the response.
// The buffer is drained first (throwaway DO) so no leftover lines can leak
// into case 1's DO via this fetch's finally flush.
{
  console.log("== 7. /?review=1 returns the DO guard lines ==");
  await drainParentBuffer();
  await drainChildBuffer();
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  // 2026-11-27 (P1-22): ?review=1 is QUOTA_KEY-gated now — the case env
  // carries QUOTA_KEY "test-key", so the key goes on the request.
  const res = await GOALBOT.fetch(new Request("https://goalbot.test/?review=1", { headers: { "x-kahwa-key": "test-key" } }), case1.env, ctx0);
  await Promise.allSettled(pending);
  const j = await res.json().catch(() => null);
  const guard = (j && j.guard) || [];
  const whats = guard.map((e) => e.what);
  console.log("7: review guard whats:", JSON.stringify(whats));
  check("7a: /?review=1 returns the DO guard lines (feed_job_ok + feed_split_ok)", whats.includes("feed_job_ok") && whats.includes("feed_split_ok"), JSON.stringify(whats));
  check("7b: guard lines are newest first (feed_split_ok before feed_job_ok)", whats.indexOf("feed_split_ok") !== -1 && whats.indexOf("feed_split_ok") < whats.indexOf("feed_job_ok"), JSON.stringify(whats));
  check("7c: every guard entry carries an ISO timestamp t", guard.length > 0 && guard.every((e) => typeof e.t === "string" && !Number.isNaN(Date.parse(e.t))), JSON.stringify(guard.slice(0, 2)));
}

globalThis.fetch = _realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
