// test-truth-paths-2026-11-26.mjs — fixture-truth wiring into the OTHER publishing paths
// (CRB–CSC radical fix, PR C, 2026-11-26). PR B wired truth into the feed loop (run__0);
// PR C wires it into the detector, mustCover, manual, and the lineup watchdog
// (design §8 steps 5–7 + §5.6):
//   * Step 5 — kickoffTick (detector): truth-first. Fires only when FotMob says "live".
//     A postponed/cancelled/suspended/abandoned fixture parks as "dead" (terminal) +
//     blocklist; a not-started/absent/unknown fixture is held (no state claim, retry
//     next tick) UNLESS ESPN says "in" — the Auxerre live promotion (ko_truth_override,
//     trio-designed, pre-Q6: ESPN live beats a FotMob soft hold, the KO fires); a
//     finished fixture is stale (skip). "dead" parking stays as a second
//     signal. System paths write the blocklist but do NOT decrement actor trust —
//     trust quarantines feed actors, not the system's own recovery paths.
//   * Step 6 — mustCoverTick: the FT/HT/live status reads go through fixtureTruthDecide
//     (the same decide function the feed path uses), not three ad-hoc status reads.
//     A drop state blocklists + skips. The finished-records sweep (fmFinishedRecs) is
//     the DESIGNATED FT publisher (§5.8): a finished match with NO lineup still gets
//     its FT from FotMob (the Brugge proof).
//   * Step 7 — manualFtTick: a manual FT/KO/goal is checked against truth before
//     mcPublish. A blocklisted fixture is refused (truth_blocked — a human must clear
//     the block explicitly). A drop state is refused (truth_<state>). A live/not-started
//     fixture is HELD for an FT (truth_not_finished_yet / truth_not_started); a finished
//     fixture refuses a stale KO. An absent/unknown fixture proceeds — the human is the
//     verifier when FotMob cannot adjudicate (e.g. Amputee WC). The POST /manual handler
//     is intentionally NOT gated (entries are written ahead of the match).
//   * §5.6 — lineupKoWatch: when the no-KO alert fires, fixture truth is checked; a
//     postponed/cancelled fixture writes the blocklist + logs lineup_no_ko_postponed
//     (the lineup post itself stays — it was true when posted).
//
// Run: node test-truth-paths-2026-11-26.mjs (exit 1 on any FAIL)
import { kickoffTick, koKey, mustCoverTick, manualFtTick, lineupKoWatch, fixtureTruthDecide, isBlocked, truthBlockKeyPair, guardFlush, wrapState, TRUTH_DROP_STATES, run as runFeed } from "./worker.js";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdOf = (ms) => ymd(new Date(ms));
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const summary = () => { console.log(`\ntruth-paths: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

// ---------- harness (Map KV, mock DO, Buffer + Cloudinary + ESPN + FotMob stubs) ----------
function makeEnv(vars = {}, sharedStore = null) {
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

// ---------- canned FotMob matchDetails ----------
// det(status, teams, events, extra) — the live 26 Nov shape.
const det = (status, teams, events, extra = {}) => ({
  general: { matchTimeUTCDate: extra.utcTime || new Date(Date.now() - 3600000).toISOString(), ...(extra.general || {}) },
  header: { status, teams },
  content: { matchFacts: { events: { events: events || [] } } },
});
const POSTPONED_DET = det(
  { cancelled: true, started: false, finished: false, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" }, utcTime: new Date(Date.now() - 3600000).toISOString() },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
);
const LIVE_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } },
  [{ name: "Arsenal", score: 0 }, { name: "Chelsea", score: 0 }],
  []
);
const LIVE_GOAL_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "32'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }],
  [{ type: "Goal", time: 32, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "A. Player" } }]
);
const LIVE_GOAL3_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "45'", long: "", maxTime: 90 }, utcTime: new Date(Date.now() - 3000000).toISOString() },
  [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }],
  [{ type: "Goal", time: 45, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "E. Player" } }]
); // MC Alger vs JS Kabylie, fm 5989900 — B3's fixture (its own det + minute 45, so its keys do not collide with B2's sweep of the CRB/CSC 32'/65' goals in the same process). 2026-11-29: utcTime added — the mustCover KO gate reads det.header.status.utcTime; without it the age is NaN and the gate is SKIPPED entirely (no seal check, no release) — the det was incomplete (real FotMob matchDetails always carries utcTime). KO 50 min ago = inside the 90-min rescue window, so the gate checks the seal.
const FINISHED_DET = det(
  { cancelled: false, started: true, finished: true, utcTime: new Date(Date.now() - 7200000).toISOString() },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  [
    { type: "Goal", time: 32, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "A. Player" } },
    { type: "Goal", time: 65, overloadTime: 0, isHome: false, homeScore: 1, awayScore: 0, player: { name: "B. Player" } },
  ]
); // 2026-11-29: utcTime added (KO 2h ago, past the 90-min rescue window -> ko_order_release + memoised "released") — the gate reads det.header.status.utcTime; without it the age is NaN and the gate is SKIPPED (real FotMob matchDetails always carries utcTime).
const NOT_STARTED_DET = det(
  { cancelled: false, started: false, finished: false, utcTime: new Date(Date.now() + 3600000).toISOString() },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
);
const FINISHED_UCL_DET = det(
  { cancelled: false, started: true, finished: true, utcTime: new Date(Date.now() - 7200000).toISOString() },
  [{ name: "Club Brugge", score: 0 }, { name: "Liverpool", score: 3 }],
  [
    { type: "Goal", time: 23, overloadTime: 0, isHome: false, homeScore: 0, awayScore: 0, player: { name: "M. Salah" } },
    { type: "Goal", time: 55, overloadTime: 0, isHome: false, homeScore: 0, awayScore: 1, player: { name: "H. Elliott" } },
    { type: "Goal", time: 78, overloadTime: 0, isHome: false, homeScore: 0, awayScore: 2, player: { name: "C. Gakpo" } },
  ],
  { utcTime: new Date(Date.now() - 7200000).toISOString() }
);

// ---------- FotMob day bundle (live-shaped) ----------
const ENG_BUNDLE = { leagues: [
  { name: "Premier League", ccode: "ENG", matches: [
    { id: 6000001, home: { name: "Arsenal" }, away: { name: "Chelsea" }, status: { started: true, finished: false } },
    { id: 6000005, home: { name: "Tottenham Hotspur" }, away: { name: "Newcastle United" }, status: { started: false, finished: false } },
  ] },
] }; // 2026-11-29: 6000005 added for A3 — A2 already claimed Arsenal–Chelsea's
// shared KO key in-process, so A3 needs DIFFERENT teams to pin the override.
const ALG_BUNDLE = { leagues: [
  { name: "Ligue 1", ccode: "ALG", matches: [
    { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
    { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  ] },
] };
const UCL_BUNDLE = { leagues: [
  { name: "Champions League", ccode: "INT", matches: [
    { id: 6000002, home: { name: "Club Brugge" }, away: { name: "Liverpool" }, status: { started: true, finished: true, utcTime: new Date(Date.now() - 7200000).toISOString() } },
  ] },
] };
let bundleMode = "eng"; // eng | alg | ucl
let detailsMode = "live"; // postponed | live | livegoal | livegoal3 | finished | notstarted | finishedUcl
const bundleFor = () => bundleMode === "eng" ? ENG_BUNDLE : bundleMode === "alg" ? ALG_BUNDLE : UCL_BUNDLE;
const detFor = () => detailsMode === "postponed" ? POSTPONED_DET : detailsMode === "livegoal" ? LIVE_GOAL_DET : detailsMode === "livegoal3" ? LIVE_GOAL3_DET : detailsMode === "finished" ? FINISHED_DET : detailsMode === "notstarted" ? NOT_STARTED_DET : detailsMode === "finishedUcl" ? FINISHED_UCL_DET : LIVE_DET;

// ---------- ESPN scoreboard stub (kickoffTick) ----------
let espnEngEvents = []; // set per scenario: [{id, home, away, koMs, st, detail}]
const espnEv = (e) => ({
  id: e.id, date: new Date(e.koMs).toISOString(),
  status: { type: { state: e.st, name: e.st === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED", detail: e.detail || "" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
});
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/scoreboard/);
    const lg = m ? m[1] : "";
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: lg === "eng.1" ? "English Premier League" : lg }], events: lg === "eng.1" ? espnEngEvents.map(espnEv) : [] }) };
  }
  if (u.includes("matchDetails?matchId=")) return { ok: true, json: async () => detFor() };
  if (u.includes("matches?date=")) return { ok: true, json: async () => bundleFor() };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) return { ok: true, json: async () => bskyFeed(u) };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const KO_MCA = "⚽ KICKOFF — MC Alger 0–0 JS Kabylie. Ligue 1"; // B3's seal (feed KO, real source)
let feedPosts = []; // feed items for the algeria actor (B3's KO seed); every other actor sees an empty feed
const bskyFeed = (url) => {
  const m = String(url).match(/actor=([^&]+)/);
  const actor = m ? decodeURIComponent(m[1]) : "";
  const feed = actor === "algeria.goalbot.dev" ? feedPosts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) : [];
  return { feed };
};
// postKoFirst (2026-11-29): seed a KO through the REAL feed path (runFeed) into
// a shared store — the withKoSealed route for B3. NEVER by writing the seal
// record directly (trio Q6: the seal must come from a real source).
const postKoFirst = async (store, koText) => {
  bundleMode = "alg"; detailsMode = "livegoal3";
  await Promise.resolve(store).then((s) => s.set("last:algeria.goalbot.dev", iso(30)));
  feedPosts = [{ uri: "seed-ko", at: iso(20), text: koText }];
  const env = makeEnv(BASE_ENV, store);
  const mark0 = posted.length;
  const out = await runFeed(env, false);
  feedPosts = [];
  return { koPosted: posted.length - mark0 === 1 };
};
const seedMcDay = async (env, fmId, lg = "alg", espnId = null) => {
  await env.STATE.put("mcday:" + ymdOf(Date.now()), JSON.stringify([{ espnId: espnId || String(fmId), fmId: String(fmId), lg, home: "CR Belouizdad", away: "CS Constantine", ko: iso(30), day: ymdOf(Date.now()) }]));
  await env.STATE.put("mcday:" + ymdOf(Date.now() - 86400000), JSON.stringify([]));
};
const koStateKey = (id, koMs) => koKey({ date: new Date(koMs).toISOString(), id });

// ---------- (A) Step 5: kickoffTick truth-first ----------
console.log("== A. kickoffTick truth-first (step 5) ==");
{
  // A1: ESPN says "in" (pre->in flip), FotMob says POSTPONED -> no KO, parked "dead", blocklisted.
  bundleMode = "eng"; detailsMode = "postponed";
  const koMs = Date.now() - 5 * 60000;
  espnEngEvents = [{ id: "7000001", home: "Arsenal", away: "Chelsea", koMs, st: "in" }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put(koStateKey("7000001", koMs), "pre");
  const mark0 = posted.length;
  const out = await kickoffTick(env, false);
  const row = out.find((o) => o.id === "7000001");
  checkBool("A1 postponed detector KO: NOT posted, skip truth_postponed", row && row.skip === "truth_postponed" && posted.length === mark0, JSON.stringify(out.map((o) => [o.id, o.skip || o.posted])));
  checkBool("A1b state parked as dead (terminal, never re-fires)", (await env.STATE.get(koStateKey("7000001", koMs))) === "dead", JSON.stringify(await env.STATE.get(koStateKey("7000001", koMs))));
  checkBool("A1c fixture blocklisted (fmId from the bundle twin)", (await isBlocked(env, { fmId: 6000001, home: "Arsenal", away: "Chelsea", day: ymdOf(Date.now()) })) === true);
  const g1 = await readGuardLog();
  checkBool("A1d guard log records truth_postponed", g1.some((x) => x.what === "truth_postponed"), JSON.stringify(g1.map((x) => x.what).slice(-6)));
}
{
  // A2: ESPN "in", FotMob LIVE -> the KO fires (truth passes). The publish goes via the stubbed Buffer.
  bundleMode = "eng"; detailsMode = "live";
  const koMs = Date.now() - 5 * 60000;
  espnEngEvents = [{ id: "7000002", home: "Arsenal", away: "Chelsea", koMs, st: "in" }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put(koStateKey("7000002", koMs), "pre");
  const mark0 = posted.length;
  const out = await kickoffTick(env, false);
  const row = out.find((o) => o.id === "7000002");
  checkBool("A2 live detector KO: posted (truth passes)", row && row.posted === true && posted.length - mark0 === 1, JSON.stringify(out.map((o) => [o.id, o.skip || o.posted, (o.message || "").slice(0, 40)])));
  checkBool("A2b state claimed as in", (await env.STATE.get(koStateKey("7000002", koMs))) === "in");
}
{
  // A3: ESPN "in", FotMob NOT-STARTED (KO time in the future per FotMob) -> the KO
  // FIRES: the trio-designed ESPN live promotion (ko_truth_override) — ESPN "in"
  // beats a soft hold (not-started/absent/unknown). RE-PINNED 2026-11-29: the old
  // "held, skip truth_not-started" expectation was a pre-Q6 premise — the override
  // was already in the base commit (verified: git show 07457d1e has 7
  // ko_truth_override refs). A2 already claimed Arsenal–Chelsea's shared KO key
  // in-process, so A3 uses DIFFERENT teams (Tottenham–Newcastle, fm 6000005).
  bundleMode = "eng"; detailsMode = "notstarted";
  // 2026-12-02 rebase: KO 9 min ago (was 5) — main's soft-hold override
  // (Batch F Q2, trio 3/3) requires ESPN "in" for 8+ min past FotMob's lag;
  // a 5-min KO holds under main's rule (ko_truth_hold), so the override pin
  // needs the KO past the 8-min line. Intent unchanged: ESPN in beats a
  // FotMob not-started soft hold via ko_truth_override.
  const koMs = Date.now() - 9 * 60000;
  espnEngEvents = [{ id: "7000003", home: "Tottenham Hotspur", away: "Newcastle United", koMs, st: "in" }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put(koStateKey("7000003", koMs), "pre");
  const mark0 = posted.length;
  const out = await kickoffTick(env, false);
  const row = out.find((o) => o.id === "7000003");
  checkBool("A3 not-started detector KO, ESPN in: POSTED via ko_truth_override (live beats FotMob not-started)", row && row.posted === true && posted.length - mark0 === 1, JSON.stringify(out.map((o) => [o.id, o.skip || o.posted])));
  checkBool("A3b state claimed as in", (await env.STATE.get(koStateKey("7000003", koMs))) === "in");
  const gA3 = await readGuardLog();
  checkBool("A3c guard log records ko_truth_override", gA3.some((x) => x.what === "ko_truth_override"), JSON.stringify(gA3.map((x) => x.what).slice(-6)));
}
{
  // A4: ESPN "in", FotMob FINISHED -> stale KO, skipped (truth_finished).
  bundleMode = "eng"; detailsMode = "finished";
  const koMs = Date.now() - 5 * 60000;
  espnEngEvents = [{ id: "7000004", home: "Arsenal", away: "Chelsea", koMs, st: "in" }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put(koStateKey("7000004", koMs), "pre");
  const mark0 = posted.length;
  const out = await kickoffTick(env, false);
  const row = out.find((o) => o.id === "7000004");
  checkBool("A4 finished detector KO: NOT posted, skip truth_finished", row && row.skip === "truth_finished" && posted.length === mark0, JSON.stringify(out.map((o) => [o.id, o.skip || o.posted])));
}

// ---------- (B) Step 6: mustCoverTick re-expression ----------
console.log("== B. mustCoverTick re-expression (step 6) ==");
{
  // B1: a postponed mcDay record -> blocklisted + skipped (truth_postponed), no FT/goal posts.
  bundleMode = "alg"; detailsMode = "postponed";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 5989893, "alg");
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("B1 postponed mustCover record: NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
  checkBool("B1b fixture blocklisted", (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: ymdOf(Date.now()) })) === true);
  const g1 = await readGuardLog();
  checkBool("B1c guard log records truth_postponed", g1.some((x) => x.what === "truth_postponed"), JSON.stringify(g1.map((x) => x.what).slice(-6)));
}
{
  // B2: a FINISHED record -> the FT posts (re-expression preserves the FT branch; the sweep is the designated FT publisher).
  bundleMode = "alg"; detailsMode = "finished";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 5989893, "alg");
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  const ft = out.find((o) => o.kind === "ft");
  checkBool("B2 finished mustCover record: FT posts", ft && ft.posted === true && posted.length - mark0 >= 1, JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
}
{
  // B3: a LIVE record with a goal -> the goal posts (re-expression preserves the live loop).
  // A DIFFERENT fixture+minute from B2 (MC Alger vs JS Kabylie, 45', fm 5989900): B2's FT sweep
  // already claimed the CRB/CSC 32'/65' goal keys in the module-level CLAIM_MEM.
  // 2026-11-29 (Auxerre KO-order gate): a live goal with an UNSEALED KO must HOLD —
  // the KO is sealed FIRST through a REAL source (withKoSealed: the feed KO, posted
  // via runFeed into the shared store — never by writing the seal record directly).
  // The detector cannot seal this one (Algerian Ligue 1 has no ESPN slug by design),
  // so the feed path is the real source here.
  bundleMode = "alg"; detailsMode = "livegoal3";
  const store = new Map();
  const seed = await postKoFirst(store, KO_MCA);
  checkBool("B3 seed: the KO posts first (while live) via the feed", seed.koPosted, JSON.stringify(posted.slice(-1).map((t) => t.slice(0, 60))));
  const env = makeEnv(BASE_ENV, store);
  await seedMcDay(env, 5989900, "alg");
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  const goal = out.find((o) => o.kind === "goal");
  checkBool("B3 live mustCover record: goal posts", goal && goal.posted === true && posted.length - mark0 >= 1, JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted, o.min || ""])));
}
{
  // B4: a FINISHED UCL match with NO lineup seed -> the FT posts via the finished-records sweep (the Brugge proof, §5.8). No mcDay entry at all.
  bundleMode = "ucl"; detailsMode = "finishedUcl";
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("mcday:" + ymdOf(Date.now()), JSON.stringify([]));
  await env.STATE.put("mcday:" + ymdOf(Date.now() - 86400000), JSON.stringify([]));
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  const ft = out.find((o) => o.kind === "ft" && String(o.fmId) === "6000002" && o.posted === true);
  checkBool("B4 finished UCL match, NO lineup: FT posts via the sweep", ft && ft.posted === true, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted]))); // 2026-11-29: find the POSTED row — the sweep processes both days; the yesterday iteration holds (the release memo is keyed by the EVENT day, which is today — a mock artifact: the date-agnostic bundle returns the same match for yesterday, while in production a match that finished today never appears in yesterday's finished records) and the today iteration posts.
}

// ---------- (C) Step 7: manualFtTick truth ----------
console.log("== C. manualFtTick truth (step 7) ==");
const seedManual = async (env, entries) => {
  await env.STATE.put("manual:ft", JSON.stringify(entries), { expirationTtl: 86400 * 5 });
};
const FT_ENTRY = (key, home = "CR Belouizdad", away = "CS Constantine", hs = 1, as = 1) => ({ key, home, away, hs, as, comp: "Ligue 1", round: "F", date: ymdOf(Date.now()), kind: "ft", status: "FT" });
{
  // C1: a manual FT for a POSTPONED fixture -> refused (truth_postponed).
  bundleMode = "alg"; detailsMode = "postponed";
  const env = makeEnv(BASE_ENV);
  await seedManual(env, [FT_ENTRY("m1")]);
  const mark0 = posted.length;
  const out = await manualFtTick(env, false);
  const row = out.find((o) => o.key === "m1");
  checkBool("C1 manual FT, postponed fixture: REFUSED (truth_postponed)", row && row.skip === "truth_postponed" && posted.length === mark0, JSON.stringify(out.map((o) => [o.key, o.skip || o.posted])));
}
{
  // C2: a manual FT for a FINISHED fixture -> posts.
  // A DIFFERENT fixture from B2 (MC Alger vs JS Kabylie, 1-0): B2's FT post already claimed
  // the CRB/CSC 1-1 FT evK in the module-level CLAIM_MEM. The truth check is state-only
  // (finished -> proceed), so the det's CRB/CSC teams do not matter here.
  bundleMode = "alg"; detailsMode = "finished";
  const env = makeEnv(BASE_ENV);
  await seedManual(env, [FT_ENTRY("m2", "MC Alger", "JS Kabylie", 1, 0)]);
  const mark0 = posted.length;
  const out = await manualFtTick(env, false);
  const row = out.find((o) => o.key === "m2");
  checkBool("C2 manual FT, finished fixture: posts", row && row.posted === true && posted.length - mark0 >= 1, JSON.stringify(out.map((o) => [o.key, o.skip || o.posted])));
}
{
  // C3: a manual FT for a LIVE fixture -> held (truth_not_finished_yet), entry stays for the next tick.
  bundleMode = "alg"; detailsMode = "livegoal";
  const env = makeEnv(BASE_ENV);
  await seedManual(env, [FT_ENTRY("m3")]);
  const mark0 = posted.length;
  const out = await manualFtTick(env, false);
  const row = out.find((o) => o.key === "m3");
  checkBool("C3 manual FT, live fixture: HELD (truth_not_finished_yet)", row && row.skip === "truth_not_finished_yet" && posted.length === mark0, JSON.stringify(out.map((o) => [o.key, o.skip || o.posted])));
}
{
  // C4: a manual FT for an ABSENT fixture (Amputee WC — FotMob does not cover it) -> posts (the human is the verifier).
  bundleMode = "alg"; detailsMode = "postponed"; // the det is irrelevant: the fixture is not in any bundle
  const env = makeEnv(BASE_ENV);
  const amputee = { key: "m4", home: "Morocco", away: "England", hs: 2, as: 1, comp: "Amputee World Cup", round: "F", date: ymdOf(Date.now()), kind: "ft", status: "FT" };
  await seedManual(env, [amputee]);
  const mark0 = posted.length;
  const out = await manualFtTick(env, false);
  const row = out.find((o) => o.key === "m4");
  checkBool("C4 manual FT, absent fixture (Amputee WC): posts (human is the verifier)", row && row.posted === true && posted.length - mark0 >= 1, JSON.stringify(out.map((o) => [o.key, o.skip || o.posted])));
}
{
  // C5: a manual FT for a BLOCKLISTED fixture -> refused (truth_blocked).
  bundleMode = "alg"; detailsMode = "finished";
  const env = makeEnv(BASE_ENV);
  await seedManual(env, [FT_ENTRY("m5")]);
  // Seed the PAIR key (the manual path has no fmId — isBlocked is called with home/away/day only, so it checks the pair key, not the fmId key).
  await env.STATE.put(truthBlockKeyPair(ymdOf(Date.now()), "CR Belouizdad", "CS Constantine"), JSON.stringify({ reason: "postponed", actor: "test", firstSeen: new Date().toISOString() }));
  const mark0 = posted.length;
  const out = await manualFtTick(env, false);
  const row = out.find((o) => o.key === "m5");
  checkBool("C5 manual FT, blocklisted fixture: REFUSED (truth_blocked)", row && row.skip === "truth_blocked" && posted.length === mark0, JSON.stringify(out.map((o) => [o.key, o.skip || o.posted])));
}

// ---------- (D) §5.6: lineupKoWatch truth ----------
console.log("== D. lineupKoWatch truth (§5.6) ==");
{
  // D1: lineup posted, no KO 20 min after kickoff, fixture POSTPONED -> blocklist + lineup_no_ko_postponed.
  bundleMode = "alg"; detailsMode = "postponed";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 5989893, "alg", "espn-5989893");
  const out = await lineupKoWatch(env, false);
  const row = out.find((o) => String(o.fmId) === "5989893");
  checkBool("D1 lineup no-KO, postponed fixture: alert fires", row && row.watch === "alert", JSON.stringify(out.map((o) => [o.fmId, o.watch])));
  checkBool("D1b fixture blocklisted", (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: ymdOf(Date.now()) })) === true);
  const g1 = await readGuardLog();
  checkBool("D1c guard log records lineup_no_ko_postponed", g1.some((x) => x.what === "lineup_no_ko_postponed"), JSON.stringify(g1.map((x) => x.what).slice(-6)));
}
{
  // D2: lineup posted, no KO, fixture LIVE -> alert only, NO blocklist.
  bundleMode = "alg"; detailsMode = "livegoal";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 5989893, "alg", "espn-5989893");
  const out = await lineupKoWatch(env, false);
  const row = out.find((o) => String(o.fmId) === "5989893");
  checkBool("D2 lineup no-KO, live fixture: alert fires", row && row.watch === "alert", JSON.stringify(out.map((o) => [o.fmId, o.watch])));
  checkBool("D2b fixture NOT blocklisted", (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: ymdOf(Date.now()) })) === false);
}

// ---------- (E) Source-level: the wiring is present ----------
console.log("== E. source-level ==");
import { readFileSync } from "node:fs";
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  checkBool("E1 kickoffTick calls fixtureTruth before the state claim", src.includes("fixtureTruth(env, { home: e.home, away: e.away, league: e.lgName || L.k"));
  checkBool("E2 mustCoverTick uses fixtureTruthDecide for the FT/HT/live reads", src.includes("fixtureTruthDecide(det, { home, away, league: lgEn }"));
  checkBool("E3 manualFtTick calls fixtureTruth before mcPublish", src.includes("fixtureTruth(env, { home: e.home, away: e.away, league: lgEn, actor: \"manual\""));
  checkBool("E4 lineupKoWatch calls fixtureTruth on the alert", src.includes("fixtureTruth(env, { home: rec.home, away: rec.away, league: lgName, actor: \"watch\""));
  checkBool("E5 mustCoverTick FT branch is truth.state === finished", src.includes("if (truth.state === \"finished\")"));
  checkBool("E6 the POST /manual handler is NOT truth-gated (entries are written ahead of the match)", !src.includes("fixtureTruth(env, { home: b.list"));
}

summary();
