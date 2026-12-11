// test-truth-feed-gate-2026-11-26.mjs — fixture-truth feed wiring (CRB–CSC radical fix, PR B, 2026-11-26).
//
// PR A built the truth foundation (fixtureTruth, blocklist, actor trust, mapping-health).
// PR B wires it into the feed loop (design §5 check order: blocklist -> kill-switch ->
// importance gates -> truth -> score confirmation -> dedupe -> publish):
//   * Top of loop: a blocked fixture DROPs (truth_blocked, mark advances); a kill-switched
//     actor (trust <= 0) HOLDs every item (actor_quarantined, blockedAny).
//   * Goal hook: fixtureTruth runs BEFORE verifyFeedGoal. A postponed/cancelled/suspended/
//     abandoned fixture DROPs the goal + blocklist + trust −25 (truth_<state>). Not-started/
//     absent/unknown HOLD. A total FotMob outage posts TEXT-ONLY (truth_outage, image="").
//     A contradicted goal costs trust −10 (truth_score_mismatch); a confirmed goal bumps.
//   * FT hook: same, plus the F4 race fix — an FT claimed while FotMob still says the match
//     is LIVE is HELD (truth_not_finished_yet), never P3-dropped.
//   * KO hook: a contradicted KO now also blocklists + trust −25; a score-suspect KO also
//     blocklists + trust −10 (truth_score_mismatch); a confirmed KO bumps.
//   * HT/red/VAR/pen: the truth gate runs AFTER gate #2 (ko_missing) and before the day-cap
//     — gate #2 must fire first (the E6 contract). An outage HOLDs these kinds (the outage
//     fail-open covers goals/FTs ONLY).
//
// This closes the residual risk the KO-gate test stated plainly: a phantom HT/goal with NO
// KO item in the feed at all (actor skipped the KO) has no drop marker and used to post on
// its own verification — the truth gate now drops it directly (F10).
//
// Same harness as test-ko-status-gate-2026-11-26.mjs (Map KV, mock DO, Buffer + Cloudinary
// stubs, Bluesky feed stub). Run: node test-truth-feed-gate-2026-11-26.mjs
import { fixtureTruth, fixtureTruthDecide, trustGet, trustDec, trustBump, isBlocked, truthBlockWrite, truthBlockKeyPair, teamKey, parseScore, run as runFeed, guardFlush, wrapState, TRUTH_DROP_STATES, TRUTH_HOLD_STATES } from "./worker.js";
import { readFileSync } from "node:fs";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };

const realFetch = globalThis.fetch;

// ---------- Canned FotMob matchDetails ----------
const det = (status, teams, events) => ({
  header: { status, teams },
  content: { matchFacts: { events: { events: events || [] } } },
});
const PHANTOM_DET = det(
  { cancelled: true, started: false, finished: false, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
); // the live 26 Nov shape, verbatim (match 5989893)
const LIVE_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
);
const LIVE_GOAL_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "32'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }],
  [{ type: "Goal", time: 32, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "A. Player" } }]
);
const LIVE_GOAL3_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "45'", long: "", maxTime: 90 } },
  [{ name: "USM Alger", score: 1 }, { name: "JS Kabylie", score: 0 }],
  [{ type: "Goal", time: 45, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "I. Player" } }]
); // USM Alger vs JS Kabylie, fm 5989901 — F11's fixture (2026-11-29: F6
// already claimed MC Alger–JS Kabylie's KO keys in-process, so F11 moved
// here — its own det, minute 45, scorer I. Player, so no evK collides
// with F2's 32' CRB goal or F6's 32' MCA goal in the same process)
const LIVE_GOAL2_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "45'", long: "", maxTime: 90 } },
  [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }],
  [{ type: "Goal", time: 45, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "E. Player" } }]
); // MC Alger vs JS Kabylie, fm 5989900 — F11's fixture (its own det: verifyGoalDecide matches the event to the claimed team by name, so the CRB det cannot stand in; minute 45, not 32, so the minute-keys do not collide with F6's 32' goal — evMinKey is scorer-independent)
const FINISHED_11_DET = det(
  { cancelled: false, started: true, finished: true },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  []
);
const FINISHED_JSK_DET = det(
  { cancelled: false, started: true, finished: true },
  [{ name: "JS Kabylie", score: 1 }, { name: "CR Belouizdad", score: 0 }],
  []
); // JS Kabylie vs CR Belouizdad, fm 5989903 — F4's fixture (2026-11-29: F2
// already claimed CRB–CSC's KO keys in-process and F6/F11 need MC Alger
// and USM Alger; ES Setif does not resolve in toArabic at all, so F4 moved
// here — its own finished det, 1-0)
const NOT_STARTED_DET = det(
  { cancelled: false, started: false, finished: false },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
);

const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
  { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  { id: 5989901, home: { name: "USM Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  { id: 5989902, home: { name: "ES Setif" }, away: { name: "US Biskra" }, status: { started: true, finished: false } },
  { id: 5989903, home: { name: "JS Kabylie" }, away: { name: "CR Belouizdad" }, status: { started: true, finished: false } },
] }] };

// ---------- (F) End-to-end: run__0 with the truth gate ----------
// Same harness as test-ko-status-gate-2026-11-26.mjs: Map KV, mock DO, Buffer + Cloudinary stubs.
console.log("== F. run__0 end-to-end (truth gate) ==");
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
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const posted = []; // captured Buffer post texts, in order
let feedPosts = []; // Bluesky posts for the algeria actor this scenario
let detailsMode = "phantom"; // phantom | live | livegoal | livegoal2 | livegoal3 | finished11 | finishedJsk | notstarted | outage
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("fotmob.com") && detailsMode === "outage") throw new Error("fotmob down");
  if (u.includes("matchDetails?matchId=")) {
    const d = detailsMode === "live" ? LIVE_DET : detailsMode === "livegoal" ? LIVE_GOAL_DET : detailsMode === "livegoal2" ? LIVE_GOAL2_DET : detailsMode === "livegoal3" ? LIVE_GOAL3_DET : detailsMode === "finished11" ? FINISHED_11_DET : detailsMode === "finishedJsk" ? FINISHED_JSK_DET : detailsMode === "notstarted" ? NOT_STARTED_DET : PHANTOM_DET;
    return { ok: true, json: async () => d };
  }
  if (u.includes("matches?date=")) return { ok: true, json: async () => ALG_BUNDLE };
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
const HT11 = "⏸️ HALFTIME — CR Belouizdad 1–1 CS Constantine. Ligue 1";
const RED50 = "🟥 Red Card 50' — A. Player (CR Belouizdad). CR Belouizdad 1–0 CS Constantine. Ligue 1";
const KO00 = "⚽ KICKOFF — CR Belouizdad 0–0 CS Constantine. Ligue 1";
const KO_MCA = "⚽ KICKOFF — MC Alger 0–0 JS Kabylie. Ligue 1";
// postKoFirst(env store, koText, mode): the KO-first seed tick the Auxerre
// KO-order gate requires — a goal/FT posts only once the KO is sealed
// (ko_posted). The seed tick posts the KO; the main tick posts the event.
// Two ticks share the KV store but NOT the env (production: a fresh env per
// tick over persistent KV). The KO is indexed at iso(20), NEWER than the
// seed high-water mark iso(30) (an item older than the mark never reaches
// the loop) and older than the event at iso(5).
const postKoFirst = async (store, koText, mode) => {
  detailsMode = mode;
  feedPosts = [{ uri: "seed-ko", at: iso(20), text: koText }];
  const env = makeEnv(BASE_ENV, store);
  await env.STATE.put("last:algeria.goalbot.dev", iso(30));
  const mark0 = posted.length;
  await runFeed(env, false);
  return { env, koPosted: posted.length - mark0 === 1 && (posted[mark0] || "").startsWith("🔔") };
};
{
  // F1: a goal for the POSTPONED fixture — the truth gate drops it BEFORE verifyFeedGoal
  // (no U3/U4 25-min hold, no silent age-out). The fixture is blocklisted + trust −25.
  detailsMode = "phantom";
  feedPosts = [{ uri: "g1", at: iso(5), text: GOAL10 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F1 phantom goal (postponed): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g1 = await readGuardLog();
  checkBool("F1b guard log records truth_postponed", g1.some((x) => x.what === "truth_postponed"), JSON.stringify(g1.map((x) => x.what).slice(-6)));
  checkBool("F1c the fixture is blocklisted after the drop", await isBlocked(env, { home: "CR Belouizdad", away: "CS Constantine", day: TODAY }));
  checkBool("F1d the actor lost 25 trust (100 -> 75)", (await trustGet(env, "algeria.goalbot.dev")).score === 75, JSON.stringify(await trustGet(env, "algeria.goalbot.dev")));
}
{
  // F2: a REAL goal (live fixture, FotMob lists the goal at 32') — posts with a card.
  // Positive control: the truth gate does not block real goals. 2026-11-29
  // (Auxerre KO-order gate): the goal posts only once the KO is sealed, so
  // the KO goes out on a seed tick first (postKoFirst) and the goal on the
  // main tick — the production shape (the KO card lands before the goal).
  const store = new Map();
  const seed = await postKoFirst(store, KO00, "livegoal");
  checkBool("F2 seed tick: the KO posts first", seed.koPosted, JSON.stringify(posted.slice(-1).map((t) => t.slice(0, 60))));
  detailsMode = "livegoal";
  feedPosts = [{ uri: "g2", at: iso(5), text: GOAL10 }];
  const env = makeEnv(BASE_ENV, store);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F2 real goal (live, C1-confirmed): posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  checkBool("F2b real goal text is the goal (⚽)", (posted[mark0] || "").startsWith("⚽"), (posted[mark0] || "").slice(0, 60));
}
{
  // F3: an FT for the POSTPONED fixture — the truth gate drops it + blocklist + trust −25.
  detailsMode = "phantom";
  feedPosts = [{ uri: "f3", at: iso(5), text: FT11 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F3 phantom FT (postponed): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g3 = await readGuardLog();
  checkBool("F3b guard log records truth_postponed", g3.some((x) => x.what === "truth_postponed"), JSON.stringify(g3.map((x) => x.what).slice(-6)));
  checkBool("F3c the fixture is blocklisted after the drop", await isBlocked(env, { home: "CR Belouizdad", away: "CS Constantine", day: TODAY }));
}
{
  // F4: a REAL FT (finished 1–0, FotMob agrees) — posts. Positive control for the FT hook.
  // 2026-11-29 (Auxerre KO-order gate): the KO is seeded while the match is
  // still live (a KO for a finished fixture would contradict — the match is
  // over), then the FT posts on the main tick via the KO claim. Fixture JS
  // Kabylie vs CR Belouizdad (fm 5989903): F2 already claimed CRB–CSC's KO
  // keys in-process, and F6/F11 need MC Alger and USM Alger.
  const FT_JSK = "🏁 FULLTIME — JS Kabylie 1–0 CR Belouizdad. Ligue 1";
  const KO_JSK = "⚽ KICKOFF — JS Kabylie 0–0 CR Belouizdad. Ligue 1";
  const store = new Map();
  const seed = await postKoFirst(store, KO_JSK, "livegoal");
  checkBool("F4 seed tick: the KO posts first (while live)", seed.koPosted, JSON.stringify(posted.slice(-1).map((t) => t.slice(0, 60))));
  detailsMode = "finishedJsk";
  feedPosts = [{ uri: "f4", at: iso(5), text: FT_JSK }];
  const env = makeEnv(BASE_ENV, store);
  const mark0 = posted.length;
  await runFeed(env, false); // BL-04D E10 Q3: scorer_defer first tick (no scorers in det)
  await runFeed(env, false); // next tick posts
  checkBool("F4 real FT (finished, C3-confirmed): posted (after one scorer_defer tick)", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  checkBool("F4b real FT text is the FT (🏁)", (posted[mark0] || "").startsWith("🏁"), (posted[mark0] || "").slice(0, 60));
}
{
  // F5: the F4 RACE — an FT claimed while FotMob still says the match is LIVE is HELD
  // (truth_not_finished_yet), never P3-dropped. The high-water mark does NOT advance.
  detailsMode = "live";
  feedPosts = [{ uri: "f5", at: iso(5), text: FT11 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F5 FT while live (race): NOT posted (held for the next tick)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g5 = await readGuardLog();
  checkBool("F5b guard log records truth_not_finished_yet (not verify_drop_ft P3)", g5.some((x) => x.what === "truth_not_finished_yet") && !g5.some((x) => x.what === "verify_drop_ft" && String(x.issues || []).includes("P3-not-finished")), JSON.stringify(g5.map((x) => [x.what, x.issues]).slice(-6)));
  checkBool("F5c high-water mark did NOT advance (held item retries next tick)", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // F6: the OUTAGE fail-open — FotMob is entirely down, a goal still posts, TEXT-ONLY
  // (image="" forced at the card step, truth_outage logged for the PR D audit).
  // A DIFFERENT fixture from F2 (MC Alger vs JS Kabylie, fm 5989900, BOTH Algerian
  // big-7 so the both-big gate passes): claimOnce's module-level CLAIM_MEM would
  // collide on F2's CRB/CSC goal evK in the same process (the KO test's E4/E7 do
  // the same for the same reason).
  // 2026-11-29 (Auxerre KO-order gate): the KO for MC Alger–JS Kabylie goes
  // out on a seed tick first (livegoal mode — the det is live), then the goal
  // posts on the outage tick via the KO claim + the outage fail-open.
  const store = new Map();
  const seed = await postKoFirst(store, KO_MCA, "livegoal");
  checkBool("F6 seed tick: the KO posts first (while live)", seed.koPosted, JSON.stringify(posted.slice(-1).map((t) => t.slice(0, 60))));
  detailsMode = "outage";
  feedPosts = [{ uri: "g6", at: iso(5), text: "GOAL! 32' — B. Player scores for MC Alger. MC Alger 1–0 JS Kabylie. Ligue 1" }];
  const env = makeEnv(BASE_ENV, store);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F6 outage goal: posted (the design's one fail-open)", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g6 = await readGuardLog();
  checkBool("F6b guard log records truth_outage (text-only, audit-queued)", g6.some((x) => x.what === "truth_outage"), JSON.stringify(g6.map((x) => x.what).slice(-6)));
}
{
  // F7: the KILL-SWITCH — an actor at trust 0 holds EVERY item (actor_quarantined, once
  // per actor per day). Nothing posts; the high-water mark does NOT advance.
  detailsMode = "live";
  feedPosts = [{ uri: "k7", at: iso(5), text: KO00 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  await env.STATE.put("trust:algeria.goalbot.dev", JSON.stringify({ score: 0, streak: 0 }));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F7 kill-switched actor: NOTHING posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g7 = await readGuardLog();
  checkBool("F7b guard log records actor_quarantined", g7.some((x) => x.what === "actor_quarantined"), JSON.stringify(g7.map((x) => x.what).slice(-6)));
  checkBool("F7c high-water mark did NOT advance", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // F8: the BLOCKLIST at the top of the loop — a blocked pair drops a REAL goal (live,
  // C1-confirmable) before any verification runs. A DROP, so the mark ADVANCES.
  detailsMode = "livegoal";
  feedPosts = [{ uri: "g8", at: iso(5), text: GOAL10 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  await truthBlockWrite(env, { home: "CR Belouizdad", away: "CS Constantine", day: TODAY, reason: "test-seed", actor: "algeria.goalbot.dev" });
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F8 blocklisted pair, real goal: NOT posted (top-of-loop drop)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g8 = await readGuardLog();
  checkBool("F8b guard log records truth_blocked", g8.some((x) => x.what === "truth_blocked"), JSON.stringify(g8.map((x) => x.what).slice(-6)));
  checkBool("F8c high-water mark ADVANCED past the dropped item (a drop, not a hold)", (await env.STATE.get("last:algeria.goalbot.dev")) !== seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // F9: a RED CARD for the POSTPONED fixture — the HT/red truth gate (after gate #2)
  // drops it + blocklist + trust −25. Reds have no verify hook of their own, so without
  // this gate a phantom red would post.
  detailsMode = "phantom";
  feedPosts = [{ uri: "r9", at: iso(5), text: RED50 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F9 phantom red (postponed): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g9 = await readGuardLog();
  checkBool("F9b guard log records truth_postponed", g9.some((x) => x.what === "truth_postponed"), JSON.stringify(g9.map((x) => x.what).slice(-6)));
}
{
  // F10: a phantom HT with NO KO item in the feed at all — no drop marker exists, so
  // gate #2 cannot catch it. The truth gate drops it directly (this closes the residual
  // risk the KO-gate test stated plainly).
  detailsMode = "phantom";
  feedPosts = [{ uri: "h10", at: iso(5), text: HT11 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F10 phantom HT, no KO in feed: NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g10 = await readGuardLog();
  checkBool("F10b guard log records truth_postponed (not ko_missing — no marker existed)", g10.some((x) => x.what === "truth_postponed") && !g10.some((x) => x.what === "ko_missing"), JSON.stringify(g10.map((x) => x.what).slice(-6)));
}

{
  // F11: a RESOLVABLE duplicate goal — the truth gate passes a live fixture, and
  // the DEDUPE (dup_event) catches the replay. Post the real goal once, then replay
  // the identical goal item with the high-water mark re-seeded older: 0 new posts,
  // guard log has dup_event (not truth_*). This is the dup-goal-fix C3 mechanism
  // when the fixture IS resolvable (C3's fixture is not, so the truth gate holds it).
  // A DIFFERENT fixture+scorer from F2 (CRB/CSC, A. Player) and F6 (MC/JSK,
  // B. Player): USM Alger vs JS Kabylie, I. Player — claimOnce's module-level
  // CLAIM_MEM would collide on either of those evKs in the same process.
  // 2026-11-29 (Auxerre KO-order gate): the KO for USM Alger–JS Kabylie goes
  // out on a seed tick first (livegoal3 mode — the det is live, teams match),
  // then the goal posts on the main tick via the KO claim; the replay tick
  // asserts the dedupe. (USM Alger, not MC Alger: F6 already claimed
  // MC Alger–JS Kabylie's KO keys in-process, and claimHeld reads the store
  // only — a fresh store would not see F6's claim, so the seed KO would dup
  // on CLAIM_MEM and the goal would hold.)
  detailsMode = "livegoal3";
  const GOAL11 = "GOAL! 45' — I. Player scores for USM Alger. USM Alger 1–0 JS Kabylie. Ligue 1";
  const KO_USMA = "⚽ KICKOFF — USM Alger 0–0 JS Kabylie. Ligue 1";
  const store = new Map();
  const seed = await postKoFirst(store, KO_USMA, "livegoal3");
  checkBool("F11 seed tick: the KO posts first", seed.koPosted, JSON.stringify(posted.slice(-1).map((t) => t.slice(0, 60))));
  feedPosts = [{ uri: "g11", at: iso(5), text: GOAL11 }];
  const env = makeEnv(BASE_ENV, store);
  const mark0 = posted.length;
  await runFeed(env, false);
  checkBool("F11a first post of the real goal posts", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  await env.STATE.put("last:algeria.goalbot.dev", iso(10)); // re-seed the mark so the replay is fresh again
  feedPosts = [{ uri: "g11", at: iso(5), text: GOAL11 }];
  const mark1 = posted.length;
  await runFeed(env, false);
  checkBool("F11b replay of the same goal posts nothing (dup_event)", posted.length === mark1, JSON.stringify(posted.slice(mark1).map((t) => t.slice(0, 60))));
  const g11 = await readGuardLog();
  checkBool("F11c guard log records dup_event (dedupe, not truth)", g11.some((x) => x.what === "dup_event"), JSON.stringify(g11.map((x) => x.what).slice(-6)));
}

// ---------- (G) Source-level: the wiring is present ----------
console.log("== G. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  checkBool("G1 TRUTH_DROP_STATES / TRUTH_HOLD_STATES defined + exported (postponed-late is STILL in HOLD — worker.js:2917; fixtureTruthDecide:2630 still returns it for a KO >15 min old on a stale pre-KO snapshot; suspended/abandoned HOLD, they are not proven-dead)", src.includes('const TRUTH_DROP_STATES = ["postponed", "cancelled"]') && src.includes('const TRUTH_HOLD_STATES = ["not-started", "absent", "unknown", "postponed-late", "suspended", "abandoned"]') && !TRUTH_DROP_STATES.includes("postponed-late") && TRUTH_HOLD_STATES.includes("postponed-late") && TRUTH_HOLD_STATES.includes("unknown") && src.includes("TRUTH_DROP_STATES, TRUTH_HOLD_STATES"));
  checkBool("G2 goal hook calls fixtureTruth before verifyFeedGoal", src.includes("const tG = await fixtureTruth(env, { home: sc0.home, away: sc0.away, league: sc0.league, actor })") && src.includes("truthOutage ? { v: \"confirmed\", why: \"outage-text-only\", mid: tG.fmId }"));
  checkBool("G3 FT hook calls fixtureTruth before verifyFeedFt + F4 hold", src.includes("const tF = await fixtureTruth(env, { home: sc0.home, away: sc0.away, league: sc0.league, actor })") && src.includes('"truth_not_finished_yet"'));
  checkBool("G4 KO hook blocklists + trustDec on contradicted (score-suspect drops WITHOUT a 7-day block since P2-19, 2026-11-27 — suspicion alone never blocklists; the contradicted branch above is the only KO block writer; day is the fixture's scheduled day v.day with the indexedAt fallback, g53-F03 1 Dec)", src.includes('await truthBlockWrite(env, { fmId: v.mid, home: sc0.home, away: sc0.away, day: v.day || ymd(new Date(p.indexedAt)), reason: v.why, actor })') && src.includes('"truth_score_mismatch"'));
  checkBool("G5 HT/red truth gate runs after gate #2 (ko_missing precedes it in the loop)", src.indexOf('"ko_missing"') < src.indexOf('const tH = await fixtureTruth'));
  checkBool("G6 outage text-only at the card step (truthOutage forces image=\"\")", src.includes('if (truthOutage) { image = "";') && src.includes('"truth_outage"'));
  checkBool("G7 top-of-loop blocklist + kill-switch present", src.includes('"truth_blocked"') && src.includes('"actor_quarantined"') && src.includes("TRUTH_QUAR_SEEN"));
  checkBool("G8 trustDec on contradicted goal/FT (score −10)", src.includes('await trustDec(env, actor, TRUTH_TRUST_DEC_SCORE, "truth_score_mismatch")'));
}

globalThis.fetch = realFetch;
console.log(`\ntruth-feed-gate: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
