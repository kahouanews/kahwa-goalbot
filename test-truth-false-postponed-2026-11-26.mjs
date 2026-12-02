// test-truth-false-postponed-2026-11-26.mjs — the fixtureTruth FALSE-"postponed" bug (26 Nov 2026).
//
// REWRITTEN 2026-11-29 (Auxerre KO-order fix) + RE-PINNED 2026-12-02 (merge
// onto main 215312b1): main's Dec-1 decision KEEPS the inferred
// "postponed-late" state (Batch F Q2 + mustCover): a stale pre-KO snapshot
// (started=false, KO passed >15 min) is "postponed-late" (P5), which HOLDS
// everywhere, never DROPs, and can never write a block. Only FotMob's OWN
// reason field may mark a fixture postponed. The merged design asserts:
//   (1) truth_postponed-late (pure + feed + mustCover) — the hold names;
//   (2) truth_postponed-late-espn — a stale snapshot overridden by ESPN final;
//   (3) re-sweep cap N=3 (mcunk) — a record holding on truth stops
//       spending fetches after 3 holds.
// The CRB phantom protection is intact: a reason-postponed goal still drops
// + blocklists + trust -25, exactly as before.
//
// PROOFS in this file:
//   (A) pure: a live match with a stale started=false snapshot is NEVER
//       marked postponed; reason-based postponed still drops; koVerdict maps
//       postponed-late to unknown; truthBlockWrite refuses it.
//   (B) feed end-to-end (run__0): the CRB phantom protection still drops a
//       reason-postponed goal (+ block + trust -25); a stale-snapshot goal
//       HOLDS (truth_postponed-late, no block, trust untouched, mark does NOT
//       advance); the Cambiaso/Ekhator three-tick scenario posts via the
//       feed path once the KO card lands (tick 2 carries the KO, which posts
//       while the goals hold newest-first; tick 3 posts both goals via the
//       KO claim); a stale FT and a stale KO hold the same way.
//   (C) mustCoverTick: a postponed-late record holds visibly (guard log + out
//       entry), never blocks; a reason-postponed record still blocks.
//   (D) /unblock admin route (unchanged).
//   (E) new design: (E1) a stale snapshot with bundle-finished + ESPN final
//       logs truth_postponed-late-espn and the FT posts; (E2) a stale-snapshot record
//       re-sweeps at most 3 times, then caps (mc_resweep_cap, mcunk == 3).
//
// Same harness as test-truth-feed-gate-2026-11-26.mjs (Map KV, mock DO,
// Buffer + Cloudinary stubs, Bluesky feed stub) + the mustCover seed from
// test-truth-paths-2026-11-26.mjs. setTimeout is patched to resolve at once
// (the 45 s scorer-retry sleep in the FT branch must not stall the run).
// Run: node test-truth-false-postponed-2026-11-26.mjs
import { fixtureTruthDecide, verifyKoDecide, koVerdict, trustGet, isBlocked, truthBlockWrite, truthBlockKeyFm, truthBlockKeyPair, run as runFeed, mustCoverTick, guardFlush, wrapState, kvFlush, TRUTH_DROP_STATES, TRUTH_HOLD_STATES } from "./worker.js";
import GOALBOT from "./worker.js";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdOf = (ms) => ymd(new Date(ms));
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();

// ---------- setTimeout patch: record delays, resolve at once ----------
const realSetTimeout = globalThis.setTimeout;
let sleepDelays = [];
globalThis.setTimeout = (fn, ms, ...args) => { sleepDelays.push(ms); return realSetTimeout(() => fn(...args), 0); };

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const checkEq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, "got=" + JSON.stringify(got) + " want=" + JSON.stringify(want)); } };
const summary = () => { console.log(`\ntruth-false-postponed: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

// ---------- harness (Map KV, mock DO) ----------
// makeEnv(vars, sharedStore): a fresh env per tick, with an OPTIONALLY shared
// KV store. Production gives every tick a fresh env (fresh per-invocation
// caches: env.__fmDetails, env.__truthBlocked) over the SAME persistent KV —
// so a two-tick scenario must share the store but NOT the env, or tick 2
// re-reads tick 1's cached stale FotMob details and proves nothing.
function makeEnv(vars = {}, sharedStore) {
  const store = sharedStore || new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };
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
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const posted = []; // captured Buffer post texts, in order
let feedPosts = []; // Bluesky posts for the algeria actor this scenario
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
const seedMcDay = async (env, fmId, lg = "alg", home = "CR Belouizdad", away = "CS Constantine") => {
  await env.STATE.put("mcday:" + ymdOf(Date.now()), JSON.stringify([{ espnId: String(fmId), fmId: String(fmId), lg, home, away, ko: iso(30), day: ymdOf(Date.now()) }]));
  await env.STATE.put("mcday:" + ymdOf(Date.now() - 86400000), JSON.stringify([]));
};

// ---------- canned FotMob matchDetails ----------
// det(status, teams, events) — the live 26 Nov shape.
const det = (status, teams, events) => ({
  header: { status, teams },
  content: { matchFacts: { events: { events: events || [] } } },
});
const SC_CRB = { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1" };
const SC_JUVE = { home: "Juventus", away: "Omonia Nicosia", league: "Europa League" };
const SC_CELTIC = { home: "Torreense", away: "Celtic", league: "Europa League" };
const PHANTOM_DET = det(
  { cancelled: true, started: false, finished: false, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
); // the live 26 Nov CRB shape, verbatim (match 5989893)
const STALE_CRB_DET = det(
  { cancelled: false, started: false, finished: false, utcTime: iso(30) },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
); // KO 30 min ago, FotMob still says started=false — the stale snapshot
const STALE_CRB_OLD_DET = det(
  { cancelled: false, started: false, finished: false, utcTime: iso(105) },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
); // KO 105 min ago, FotMob still says started=false — stale AND past the 90-min KO rescue window (E1: the FT proceeds via ko_order_release)
const STALE_JUVE_DET = det(
  { cancelled: false, started: false, finished: false, utcTime: iso(37) },
  [{ name: "Juventus", score: 0 }, { name: "Omonia Nicosia", score: 0 }],
  []
); // Juventus–Omonia, fm 6112252: KO 37 min ago, started=false — the 26 Nov incident shape
const STALE_CELTIC_DET = det(
  { cancelled: false, started: false, finished: false, utcTime: iso(35) },
  [{ name: "Torreense", score: 0 }, { name: "Celtic", score: 0 }],
  []
); // Torreense–Celtic, fm 6112359: KO 35 min ago, started=false — the second incident fixture
const LIVE_JUVE_GOAL_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "43'", long: "", maxTime: 90 } },
  [{ name: "Juventus", score: 2 }, { name: "Omonia Nicosia", score: 1 }],
  [
    { type: "Goal", time: 37, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 1, player: { name: "Cambiaso" } },
    { type: "Goal", time: 43, overloadTime: 0, isHome: true, homeScore: 1, awayScore: 1, player: { name: "Ekhator" } },
  ]
); // the fresh snapshot: Satka 16' (0-1), Cambiaso 37' (1-1), Ekhator 43' (2-1)
const LIVE_GOAL_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "32'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }],
  [{ type: "Goal", time: 32, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "A. Player" } }]
);
const FINISHED_11_DET = det(
  { cancelled: false, started: true, finished: true },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  []
);
const bundleFinishedIds = new Set(); // fmIds the day bundle lists finished (E1: bundle finished, det stale)
const bundle = () => ({ leagues: [
  { name: "Ligue 1", ccode: "ALG", matches: [
    { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: bundleFinishedIds.has(5989893) } },
    { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  ] },
  { name: "Europa League", ccode: "INT", matches: [
    { id: 6112252, home: { name: "Juventus" }, away: { name: "Omonia Nicosia" }, status: { started: false, finished: false } },
  ] },
  { name: "Europa League", ccode: "INT", matches: [
    { id: 6112359, home: { name: "Torreense" }, away: { name: "Celtic" }, status: { started: false, finished: false } },
  ] },
] });
let detailsMode = "phantom"; // phantom | staleCrb | staleCrbOld | staleJuve | livegoalJuve | livegoal | finished11
const detFor = (fmId) => {
  if (fmId === 6112252) return detailsMode === "staleJuve" ? STALE_JUVE_DET : detailsMode === "livegoalJuve" ? LIVE_JUVE_GOAL_DET : STALE_JUVE_DET;
  if (fmId === 6112359) return STALE_CELTIC_DET;
  return detailsMode === "phantom" ? PHANTOM_DET : detailsMode === "staleCrb" ? STALE_CRB_DET : detailsMode === "staleCrbOld" ? STALE_CRB_OLD_DET : detailsMode === "livegoal" ? LIVE_GOAL_DET : detailsMode === "finished11" ? FINISHED_11_DET : PHANTOM_DET;
};
let espnStub = null; // ESPN scoreboard events for the E1 override (null = ESPN down/404)
let detFetches = 0; // matchDetails fetches (E2: the capped tick spends none)
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    if (u.includes("/scoreboard")) {
      if (!espnStub) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ events: espnStub }) };
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
  }
  if (u.includes("matchDetails?matchId=")) {
    detFetches++;
    const m = u.match(/matchId=(\d+)/);
    return { ok: true, json: async () => detFor(m ? +m[1] : 0) };
  }
  if (u.includes("matches?date=")) return { ok: true, json: async () => bundle() };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("algeria.goalbot.dev")) return { ok: true, json: async () => bskyFeed(feedPosts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const TODAY = ymd(new Date());
const GOAL10 = "GOAL! 32' — A. Player scores for CR Belouizdad. CR Belouizdad 1–0 CS Constantine. Ligue 1";
const FT11 = "🏁 FULLTIME — CR Belouizdad 1–1 CS Constantine. Ligue 1";
const KO00 = "⚽ KICKOFF — CR Belouizdad 0–0 CS Constantine. Ligue 1";
const KO_JUVE = "⚽ KICKOFF — Juventus 0–0 Omonia Nicosia. Europa League";
const GOAL_CAMBIASO = "GOAL! 37' — Cambiaso scores for Juventus. Juventus 1–1 Omonia Nicosia. Europa League";
const GOAL_EKHATOR = "GOAL! 43' — Ekhator scores for Juventus. Juventus 2–1 Omonia Nicosia. Europa League";

// ---------- (A) pure: the verdict itself ----------
console.log("== A. fixtureTruthDecide / koVerdict (pure) ==");
checkEq("A1 stale snapshot (Juventus, KO 37 min ago, started=false) -> postponed-late, NEVER postponed", fixtureTruthDecide(STALE_JUVE_DET, SC_JUVE).state, "postponed-late");
checkEq("A1b stale snapshot why stays P5-postponed-late", fixtureTruthDecide(STALE_JUVE_DET, SC_JUVE).why, "P5-postponed-late");
checkEq("A2 stale snapshot (Torreense–Celtic, KO 35 min ago) -> postponed-late", fixtureTruthDecide(STALE_CELTIC_DET, SC_CELTIC).state, "postponed-late");
checkEq("A3 reason-based postponed (CRB phantom) STILL -> postponed", fixtureTruthDecide(PHANTOM_DET, SC_CRB).state, "postponed");
checkEq("A3b reason-based postponed why stays P5-postponed", fixtureTruthDecide(PHANTOM_DET, SC_CRB).why, "P5-postponed");
checkEq("A4 postponed-late is a HOLD state, never a DROP state", TRUTH_HOLD_STATES.includes("postponed-late") && !TRUTH_DROP_STATES.includes("postponed-late"), true);
checkEq("A4b unknown IS a HOLD state, never a DROP state", TRUTH_HOLD_STATES.includes("unknown") && !TRUTH_DROP_STATES.includes("unknown"), true);
checkEq("A5 koVerdict(postponed-late) -> unknown U5-postponed-late (unverifiable, never contradicted)", koVerdict("postponed-late"), { v: "unknown", why: "U5-postponed-late" });
checkEq("A6 koVerdict(postponed) STILL -> contradicted P5-postponed", koVerdict("postponed"), { v: "contradicted", why: "P5-postponed" });
checkEq("A7 verifyKoDecide(stale) -> unknown U5-postponed-late (the KO holds, never drops)", verifyKoDecide(STALE_JUVE_DET, SC_JUVE), { v: "unknown", why: "U5-postponed-late" });
checkEq("A8 verifyKoDecide(phantom) STILL -> contradicted P5-postponed (the CRB KO still drops)", verifyKoDecide(PHANTOM_DET, SC_CRB), { v: "contradicted", why: "P5-postponed" });
{
  // A9: the write layer itself refuses an inferred verdict, at any call site.
  const env = makeEnv(BASE_ENV);
  const key = await truthBlockWrite(env, { fmId: 6112252, home: "Juventus", away: "Omonia Nicosia", day: TODAY, reason: "postponed-late", actor: "test" });
  checkBool("A9 truthBlockWrite(reason=postponed-late) returns null and writes nothing", key === null && !(await isBlocked(env, { fmId: 6112252, home: "Juventus", away: "Omonia Nicosia", day: TODAY })));
  // A10: control — a real reason still writes (the guard does not break real blocks).
  await truthBlockWrite(env, { fmId: 6112252, home: "Juventus", away: "Omonia Nicosia", day: TODAY, reason: "postponed", actor: "test" });
  checkBool("A10 truthBlockWrite(reason=postponed) still writes the block", await isBlocked(env, { fmId: 6112252, home: "Juventus", away: "Omonia Nicosia", day: TODAY }));
}

// ---------- (B) feed end-to-end ----------
console.log("== B. run__0 end-to-end (feed path) ==");
{
  // B1: REGRESSION GUARD — the CRB phantom protection is intact: a goal for a
  // reason-postponed fixture drops + blocklists + trust -25, exactly as before.
  detailsMode = "phantom";
  feedPosts = [{ uri: "b1g", at: iso(5), text: GOAL10 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("B1 phantom goal (reason-postponed): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  checkBool("B1b guard log records truth_postponed", g.some((x) => x.what === "truth_postponed"), JSON.stringify(g.map((x) => x.what).slice(-6)));
  checkBool("B1c the fixture is blocklisted after the drop", await isBlocked(env, { home: "CR Belouizdad", away: "CS Constantine", day: TODAY }));
  checkBool("B1d the actor lost 25 trust (100 -> 75)", (await trustGet(env, "algeria.goalbot.dev")).score === 75, JSON.stringify(await trustGet(env, "algeria.goalbot.dev")));
}
{
  // B2: a goal for a STALE snapshot (CRB, KO 30 min ago, started=false) HOLDS:
  // truth_postponed-late, NO block, trust untouched, mark does NOT advance.
  detailsMode = "staleCrb";
  feedPosts = [{ uri: "b2g", at: iso(5), text: GOAL10 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("B2 stale-snapshot goal: NOT posted (held for the next tick)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  checkBool("B2b guard log records truth_postponed-late (not truth_postponed)", g.some((x) => x.what === "truth_postponed-late") && !g.some((x) => x.what === "truth_postponed"), JSON.stringify(g.map((x) => x.what).slice(-6)));
  checkBool("B2c NO block written (fmId key)", !(await isBlocked(env, { fmId: 5989893 })));
  checkBool("B2d NO block written (pair key)", !(await isBlocked(env, { home: "CR Belouizdad", away: "CS Constantine", day: TODAY })));
  checkBool("B2e trust untouched (still 100)", (await trustGet(env, "algeria.goalbot.dev")).score === 100, JSON.stringify(await trustGet(env, "algeria.goalbot.dev")));
  checkBool("B2f high-water mark did NOT advance (held item retries next tick)", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // B3: THE CAMBIASO/EKHATOR SCENARIO, three ticks.
  // Tick 1 (stale snapshot): both goals held, nothing posted, no block.
  // Tick 2 (fresh snapshot + the KO card in the feed): the KO posts, the
  // two goals hold (the loop is newest-first, so they are evaluated before
  // the KO posts in the same tick) — the KO claim it writes seals tick 3.
  // Tick 3 (same feed): the KO is now a duplicate and the two goals post
  // via the KO claim. The ticks share the KV store but NOT the env
  // (production: a fresh env per tick over persistent KV — see the makeEnv
  // note above).
  detailsMode = "staleJuve";
  feedPosts = [{ uri: "b3c", at: iso(5), text: GOAL_CAMBIASO }, { uri: "b3e", at: iso(5), text: GOAL_EKHATOR }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("B3 tick 1 (stale): NOTHING posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g1 = await readGuardLog();
  checkBool("B3b tick 1 guard log records truth_postponed-late", g1.some((x) => x.what === "truth_postponed-late"), JSON.stringify(g1.map((x) => x.what).slice(-6)));
  checkBool("B3c tick 1 NO block written for Juventus–Omonia", !(await isBlocked(env, { fmId: 6112252, home: "Juventus", away: "Omonia Nicosia", day: TODAY })));
  checkBool("B3d tick 1 mark did NOT advance", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")));
  // Tick 2: FotMob's snapshot is fresh now AND the KO card is in the feed —
  // the KO posts, but the two goals HOLD: the loop processes newest-first,
  // so the goals (iso 5) are evaluated BEFORE the KO (iso 8) posts in the
  // same tick. The KO is indexed at iso(8): NEWER than the tick-1
  // high-water mark iso(10) (an item older than the mark is already
  // consumed and never reaches the loop — an iso(20) KO would be silently
  // skipped), and older than the goals at iso(5) so it is the oldest item
  // in the fetch. The KO claim it writes is what seals tick 3.
  detailsMode = "livegoalJuve";
  feedPosts = [{ uri: "b3k", at: iso(8), text: KO_JUVE }, { uri: "b3c", at: iso(5), text: GOAL_CAMBIASO }, { uri: "b3e", at: iso(5), text: GOAL_EKHATOR }];
  const env2 = makeEnv(BASE_ENV, env._store);
  await runFeed(env2, false);
  checkBool("B3e tick 2 (live + KO): the KO posts", posted.length - mark0 === 1 && (posted[mark0] || "").startsWith("🔔"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g2 = await readGuardLog();
  checkBool("B3e2 tick 2 the two goals still hold (ko_order_hold — evaluated before the KO posts)", g2.filter((x) => x.what === "ko_order_hold").length === 2, JSON.stringify(g2.map((x) => x.what)));
  checkBool("B3f tick 2 mark did NOT advance (held goals retry next tick)", (await env2.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env2.STATE.get("last:algeria.goalbot.dev")));
  // Tick 3: the same feed — the KO item is now a duplicate (already
  // claimed in tick 2) and the two goals post via the KO claim the tick-2
  // KO wrote (ko_posted, the Auxerre invariant itself).
  const env3 = makeEnv(BASE_ENV, env._store);
  await runFeed(env3, false);
  checkBool("B3g tick 3: BOTH goals post via the KO claim (ko_posted)", posted.length - mark0 === 3, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  checkBool("B3g2 tick 3 first post is the kickoff (tick 2), then the goals newest-first (Ekhator 43' before Cambiaso 37')", (posted[mark0] || "").startsWith("🔔") && (posted[mark0 + 1] || "").includes("إخاتور") && (posted[mark0 + 2] || "").includes("كامبياسو"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 40))));
  checkBool("B3h tick 3 mark advanced (all items consumed)", (await env3.STATE.get("last:algeria.goalbot.dev")) !== seededLast, "mark=" + JSON.stringify(await env3.STATE.get("last:algeria.goalbot.dev")));
}
{
  // B4: an FT for a stale snapshot HOLDS the same way (truth_postponed-late, no block).
  detailsMode = "staleCrb";
  feedPosts = [{ uri: "b4f", at: iso(5), text: FT11 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("B4 stale-snapshot FT: NOT posted (held)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  checkBool("B4b guard log records truth_postponed-late", g.some((x) => x.what === "truth_postponed-late"), JSON.stringify(g.map((x) => x.what).slice(-6)));
  checkBool("B4c NO block written", !(await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: TODAY })));
}
{
  // B5: a KO for a stale snapshot HOLDS (ko_status_fail, U5-postponed-late) —
  // never ko_status_drop, never a koDropMark, never a block.
  detailsMode = "staleCrb";
  feedPosts = [{ uri: "b5k", at: iso(5), text: KO00 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("B5 stale-snapshot KO: NOT posted (held)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  checkBool("B5b guard log records ko_status_fail with U5-postponed-late (not ko_status_drop)", g.some((x) => x.what === "ko_status_fail" && String(x.issues || []).includes("U5-postponed-late")) && !g.some((x) => x.what === "ko_status_drop"), JSON.stringify(g.map((x) => [x.what, x.issues]).slice(-6)));
  checkBool("B5c NO block written", !(await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: TODAY })));
  checkBool("B5d high-water mark did NOT advance", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")));
}

// ---------- (C) mustCoverTick ----------
console.log("== C. mustCoverTick (step 6) ==");
{
  // C1: a postponed-late mustCover record holds VISIBLY (guard log + out entry),
  // posts nothing, and writes no block. The record is re-swept next tick.
  detailsMode = "staleCrb";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 5989893, "alg");
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("C1 postponed-late mustCover record: NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
  checkBool("C1b out entry carries skip truth_postponed-late", out.some((o) => o.skip === "truth_postponed-late"), JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
  checkBool("C1c NO block written", !(await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: ymdOf(Date.now()) })));
  const g = await readGuardLog();
  checkBool("C1d guard log records truth_postponed-late", g.some((x) => x.what === "truth_postponed-late"), JSON.stringify(g.map((x) => x.what).slice(-6)));
}
{
  // C2: REGRESSION GUARD — a reason-postponed record still blocks (truth_postponed).
  detailsMode = "phantom";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 5989893, "alg");
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("C2 postponed mustCover record: NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
  checkBool("C2b fixture blocklisted", (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: ymdOf(Date.now()) })) === true);
  const g = await readGuardLog();
  checkBool("C2c guard log records truth_postponed", g.some((x) => x.what === "truth_postponed"), JSON.stringify(g.map((x) => x.what).slice(-6)));
}

// ---------- (D) /unblock admin route ----------
// The 26 Nov false blocks live in the Durable Object (putBatched flushes to
// the DO; the live D1 has no blocked_fixtures table and raw KV never sees
// them), and no route could delete them. /unblock is the manual-clear tool
// the radical-fix design §5.6 requires: QUOTA_KEY auth, "blocked:" prefix
// only, releases via unclaim (DO + KV + D1) and verifies the DO entry gone.
// NOTE: every GOALBOT.fetch call below gets a FRESH raw env object sharing
// the same KV store + mock DO — exactly like production (one fresh env per
// HTTP request). Reusing one env object across calls would share the
// wrapper's memo and _fetchMain's env0.STATE write, and prove nothing.
console.log("== D. /unblock route (manual block clearing) ==");
{
  const seedEnv = makeEnv({ ...BASE_ENV, QUOTA_KEY: "testkey" });
  seedEnv.QUOTA = makeDo().QUOTA;
  const freshReqEnv = () => { const e = makeEnv({ ...BASE_ENV, QUOTA_KEY: "testkey" }, seedEnv._store); e.QUOTA = seedEnv.QUOTA; return e; };
  const w = wrapState(seedEnv);
  // Seed the two Juventus block keys exactly as truthBlockWrite writes them.
  await truthBlockWrite(w, { fmId: 6112252, home: "Juventus", away: "Omonia Nicosia", day: TODAY, reason: "postponed", actor: "test" });
  await kvFlush(w); // flush the putBatched queue into the mock DO
  checkBool("D0 seeded block is visible via isBlocked (DO)", await isBlocked(w, { fmId: 6112252, home: "Juventus", away: "Omonia Nicosia", day: TODAY }));
  const ctx = { waitUntil: () => {} };
  const call = async (url, headers) => {
    const res = await GOALBOT.fetch(new Request(url, { headers: headers || {} }), freshReqEnv(), ctx);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  // D1: no auth -> 403, nothing deleted.
  const noAuth = await call("https://goalbot/unblock?key=blocked:6112252");
  checkBool("D1 no QUOTA_KEY -> 403", noAuth.status === 403, JSON.stringify(noAuth));
  checkBool("D1b block still present after refused call", await isBlocked(wrapState(freshReqEnv()), { fmId: 6112252, day: TODAY }));
  // D2: wrong key -> 403, nothing deleted.
  const wrongKey = await call("https://goalbot/unblock?k=wrong&key=blocked:6112252");
  checkBool("D2 wrong QUOTA_KEY -> 403", wrongKey.status === 403, JSON.stringify(wrongKey));
  // D3: a non-blocked: key is refused (ok:false + per-key error) and NOT deleted.
  const badPrefix = await call("https://goalbot/unblock?k=testkey&key=guard:log");
  checkBool("D3 non-blocked: key -> refused (ok:false, per-key error)", badPrefix.status === 200 && badPrefix.body && badPrefix.body.ok === false && badPrefix.body.results && badPrefix.body.results[0].err === "key must start with blocked:", JSON.stringify(badPrefix.body));
  checkBool("D3b block still present after refused call", await isBlocked(wrapState(freshReqEnv()), { fmId: 6112252, day: TODAY }));
  // D4: the two Juventus keys are cleared in one call; the DO entries are gone.
  // 2026-11-27 (P2-37): the pair key is DERIVED from truthBlockKeyPair(TODAY, …),
  // never hardcoded — the old hardcoded 20261126 never matched the seeded
  // TODAY key, so D4/D4c failed on any day but 26 Nov. The fmId key is
  // derived the same way (day-scoped since P1-5: blocked:<day>:fm<id>).
  const cleared = await call("https://goalbot/unblock?k=testkey&key=" + encodeURIComponent(truthBlockKeyFm(6112252, TODAY)) + "&key=" + encodeURIComponent(truthBlockKeyPair(TODAY, "Juventus", "Omonia Nicosia")));
  checkBool("D4 both keys cleared (ok + gone)", cleared.status === 200 && cleared.body && cleared.body.ok === true && cleared.body.results && cleared.body.results.length === 2 && cleared.body.results.every((r) => r.gone === true && r.wasBlocked === true), JSON.stringify(cleared.body));
  checkBool("D4b isBlocked false after unblock (fmId key)", !(await isBlocked(wrapState(freshReqEnv()), { fmId: 6112252, day: TODAY })));
  checkBool("D4c isBlocked false after unblock (pair key)", !(await isBlocked(wrapState(freshReqEnv()), { home: "Juventus", away: "Omonia Nicosia", day: TODAY })));
  // D5: clearing an already-absent key reports wasBlocked=false, gone=true (idempotent).
  const again = await call("https://goalbot/unblock?k=testkey&key=blocked:6112252");
  checkBool("D5 re-clear is idempotent (wasBlocked=false, gone=true)", again.status === 200 && again.body && again.body.ok === true && again.body.results[0].wasBlocked === false && again.body.results[0].gone === true, JSON.stringify(again.body));
}

// ---------- (E) new design: ESPN override + re-sweep cap ----------
console.log("== E. truth_postponed-late-espn override + re-sweep cap N=3 ==");
{
  // E1: stale snapshot, bundle finished, ESPN final (post, score == det
  // header 0-0) -> the stale status is disproven: truth_postponed-late-espn is
  // logged, truth becomes finished, and the FT posts (the KO is 105 min
  // old, past the 90-min rescue window, so it proceeds via
  // ko_order_release). The record is seeded under lg "fra.1" (French Ligue
  // 1) so ESPN_FALLBACK_LG resolves — "Algerian Ligue 1" has no ESPN slug
  // by design.
  detailsMode = "staleCrbOld";
  bundleFinishedIds.add(5989893);
  espnStub = [{ id: "espn-crb", date: new Date().toISOString(), status: { type: { state: "post", name: "STATUS_FINAL", detail: "Full Time" } }, competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "CR Belouizdad" }, score: 0 },
    { homeAway: "away", team: { displayName: "CS Constantine" }, score: 0 },
  ] }] }];
  sleepDelays = [];
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 5989893, "fra.1");
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  const ft = out.find((o) => o.kind === "ft" && String(o.fmId) === "5989893");
  checkBool("E1 stale + bundle-finished + ESPN final -> FT posts", ft && ft.posted === true, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("E1b exactly 1 post went out (the FT)", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 80))));
  checkBool("E1c FT text names the fixture (Arabic caption)", posted.some((t) => t.includes("شباب بلوزداد") && t.includes("نهاية المباراة")), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 80))));
  checkBool("E1d mcft: marker set (no re-post next tick)", (await env.STATE.get("mcft:5989893")) === "1");
  const g = await readGuardLog();
  checkBool("E1e guard log records truth_postponed-late-espn (the override is visible)", g.filter((x) => x.what === "truth_postponed-late-espn").length === 1, JSON.stringify(g.map((x) => x.what)));
  checkBool("E1f guard log never records truth_unknown-espn (the override name is truth_postponed-late-espn for a stale snapshot)", !g.some((x) => x.what === "truth_unknown-espn"), JSON.stringify(g.map((x) => x.what)));
  bundleFinishedIds.clear();
  espnStub = null;
}
{
  // E2: a stale-snapshot record re-sweeps at most 3 times, then caps — the
  // mcunk counter stops at 3 and tick 4 spends no details fetch (same
  // shape as test-auxerre-ko-order §3, on this file's harness).
  detailsMode = "staleCrb";
  espnStub = null;
  const store = new Map();
  const seedEnv = makeEnv(BASE_ENV);
  await seedMcDay(seedEnv, 5989893, "alg");
  for (const [k, v] of seedEnv._store) store.set(k, v);
  let capped = false;
  for (let tick = 1; tick <= 4; tick++) {
    const env = makeEnv(BASE_ENV);
    env._store.clear();
    for (const [k, v] of store) env._store.set(k, v);
    const beforeDet = detFetches;
    const out = await mustCoverTick(env, false);
    const dDet = detFetches - beforeDet;
    const skips = out.map((x) => x && x.skip).filter(Boolean);
    if (tick <= 3) checkBool(`E2 tick ${tick}: postponed-late hold (truth_postponed-late), details fetch spent`, skips.includes("truth_postponed-late") && dDet >= 1, JSON.stringify({ skips, dDet }));
    else {
      checkBool("E2 tick 4: re-sweep capped (mc_resweep_cap), NO details fetch", skips.includes("mc_resweep_cap") && dDet === 0, JSON.stringify({ skips, dDet }));
      capped = skips.includes("mc_resweep_cap");
    }
    for (const [k, v] of env._store) store.set(k, v);
  }
  checkBool("E2 re-sweep counter stopped at the N=3 cap", (store.get("mcunk:5989893") || "0") === "3", `mcunk=${store.get("mcunk:5989893")}`);
  checkBool("E2b the cap fired (tick 4 capped)", capped === true);
}

summary();
