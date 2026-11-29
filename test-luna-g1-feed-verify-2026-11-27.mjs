// test-luna-g1-feed-verify-2026-11-27.mjs — Luna re-audit G1 (N-P0-1/2/3), 27 Nov 2026.
// N-P0-1: verifyGoalDecide C1 confirmed on minute/team alone — the claimed
//   score must now agree with the matched event's post-goal count for the
//   SCORING team (the other team's count may legitimately differ: the feed
//   can miss an earlier goal — test-verify-goal #11 pins that); missing
//   score fields -> unknown, never confirmed.
// N-P0-2: the feed goal scorer is now passed to verifyGoalDecide /
//   verifyEspnGoal / verifyFeedGoal — confirm only when the matched event
//   names the same player (alias-tolerant fmPlayerMatch); hold on mismatch.
//   #67 (PR #67, sports-audit E2) already returns mscorer + rewrites the
//   caption — this file does NOT re-test that; it tests the NEW hold, and
//   anchors that a call WITHOUT a scorer keeps #67's correction-only
//   behaviour (E2 test #5, "name-mismatch-never-drops").
// N-P0-3: the KO non-zero-score guard no longer passes ANY score once one
//   bot goal exists — the KO score must match the FotMob-verified fixture
//   score OR the sum of the bot's own verified posted goals (per side);
//   hold (ko_score_mismatch) on a score matching neither.
// Pure tests use canned FotMob details; e2e tests stub fetch (bundle +
// details + Bluesky + Buffer + Cloudinary), same harness as
// test-ko-status-gate-2026-11-26.mjs. Run: node test-luna-g1-feed-verify-2026-11-27.mjs
import { verifyGoalDecide, verifyEspnGoal, verifyFeedGoal, verifyFeedKo, postedGoalMinutes, teamKey, parseScore, run as runFeed, guardFlush, wrapState } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };

// 2026-11-27 (P2-37): stub the 45 s scorer-retry sleeps (copied from
// test-ko-status-gate-2026-11-26.mjs) so a slow tick cannot stretch this file.
const _realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => _realSetTimeout(fn, (ms ?? 0) >= 45000 ? 0 : ms, ...a);

// ---------- Canned FotMob details ----------
const goalEv = (time, isHome, player, hs, as, extra = {}) => ({
  time, timeStr: time, type: "Goal", isHome, player: { id: 1, name: player },
  homeScore: hs, awayScore: as, ...extra,
});
const det = (clockShort, events, home = "Olympiacos", away = "AC Milan", finished = false) => ({
  header: {
    status: { finished, started: true, ongoing: !finished, liveTime: { short: clockShort, long: "", maxTime: 90 } },
    teams: [{ name: home, score: events.filter((g) => g.isHome).length },
             { name: away, score: events.filter((g) => !g.isHome).length }],
  },
  content: { matchFacts: { events: { events } } },
});
const OLY = { home: "Olympiacos", away: "AC Milan", hs: "1", as: "0", league: "UEFA Europa League" };

console.log("== N-P0-1: C1 requires the scoring-team post-goal count ==");
{
  // L1a Luna verbatim: feed claims a home goal at 60' and 3-0; FotMob has
  // a home goal at 60' whose pre-goal score is 1-0 (post 2-0), no later
  // goal, match still live. OLD: confirmed on minute/team alone. NEW: hold.
  // 2026-11-29 (Deportivo T7 re-pin): the det lists the earlier home goal
  // too, so the header (2-0) is the true score — a real FotMob det lists
  // all goals; the 60' event's pre [1,0] already implied the earlier one.
  const d = det("65'", [goalEv(20, true, "Earlier Scorer", 0, 0), goalEv(60, true, "Some Player", 1, 0)]);
  const v = verifyGoalDecide(d, { ...OLY, hs: "3", as: "0" }, 60, "Olympiacos");
  check("L1a luna-verbatim 60' claimed 3-0 vs FotMob post 2-0 -> unknown U6-score-mismatch", v.v === "unknown" && v.why === "U6-score-mismatch", JSON.stringify(v));
}
{
  // L1b control: the same event, claimed 2-0 -> confirmed, score 2-0.
  // 2026-11-29 (Deportivo T7 re-pin): same complete event list as L1a —
  // the header (2-0) is the true score, so T7 does not hold a real goal.
  const d = det("65'", [goalEv(20, true, "Earlier Scorer", 0, 0), goalEv(60, true, "Some Player", 1, 0)]);
  const v = verifyGoalDecide(d, { ...OLY, hs: "2", as: "0" }, 60, "Olympiacos");
  check("L1b control 60' claimed 2-0 vs FotMob post 2-0 -> confirmed C1, score 2-0", v.v === "confirmed" && v.why === "C1-minute-team" && v.score === "2-0", JSON.stringify(v));
}
{
  // L1c stale-scoreline anchor (test-verify-goal #11): the feed missed an
  // earlier AWAY goal, so its scoreline understates the away count — but the
  // scoring team's count matches, so the real goal still confirms.
  const d = det("54'", [
    goalEv(5, false, "Mohammed Belkhadem", 0, 0),
    goalEv(9, true, "Merouane Zerrouki", 0, 1),
  ], "ES Setif", "US Biskra");
  const v = verifyGoalDecide(d, { home: "ES Setif", away: "US Biskra", hs: "1", as: "0" }, 9, "ES Setif");
  check("L1c stale scoreline (other-team count differs) -> still confirmed C1", v.v === "confirmed" && v.why === "C1-minute-team", JSON.stringify(v));
}
{
  // L1d score fields unavailable: the event carries no homeScore/awayScore
  // -> arithmetic cannot be checked -> unknown, never confirmed.
  const noScore = { time: 32, timeStr: 32, type: "Goal", isHome: false, player: { id: 1, name: "Mohammed Belkhadem" } };
  const d = det("54'", [noScore], "ES Setif", "US Biskra");
  const v = verifyGoalDecide(d, { home: "ES Setif", away: "US Biskra", hs: "0", as: "1" }, 32, "US Biskra");
  check("L1d no score fields on the event -> unknown U6-score-unavailable", v.v === "unknown" && v.why === "U6-score-unavailable", JSON.stringify(v));
}
{
  // L1e away team, both directions: post 0-2 confirms a 0-2 claim, holds a 0-3 claim.
  // 2026-11-29 (Deportivo T7 re-pin): the earlier away goal is listed too,
  // so the header (0-2) is the true score (the 60' event's pre [0,1]
  // already implied it).
  const d = det("65'", [goalEv(20, false, "Earlier Away", 0, 0), goalEv(60, false, "Away Scorer", 0, 1)]);
  const ok = verifyGoalDecide(d, { ...OLY, hs: "0", as: "2" }, 60, "AC Milan");
  check("L1e away 60' claimed 0-2 vs FotMob post 0-2 -> confirmed C1", ok.v === "confirmed" && ok.why === "C1-minute-team" && ok.score === "0-2", JSON.stringify(ok));
  const bad = verifyGoalDecide(d, { ...OLY, hs: "0", as: "3" }, 60, "AC Milan");
  check("L1e2 away 60' claimed 0-3 vs FotMob post 0-2 -> unknown U6-score-mismatch", bad.v === "unknown" && bad.why === "U6-score-mismatch", JSON.stringify(bad));
}
{
  // L1f brace disambiguation (E1 shape): 44' post 3-0 + 46' post 4-0; a 45'
  // claim of 3-0 confirms the 44' goal (mmin 44, score 3-0), not the 46'.
  // 2026-11-29 (Deportivo T7 re-pin): the two earlier home goals are
  // listed too, so the header (4-0) is the true score — KAB44's pre [2,0]
  // already implied them.
  const KAB44 = { type: "Goal", time: 44, timeStr: "44", isHome: true, isGoal: true, player: { name: "Kristof Kabongo" }, homeScore: 2, awayScore: 0 };
  const KAB46 = { type: "Goal", time: 46, timeStr: "46", isHome: true, isGoal: true, player: { name: "Kristof Kabongo" }, homeScore: 3, awayScore: 0 };
  const d = det("47'", [goalEv(10, true, "Earlier One", 0, 0), goalEv(25, true, "Earlier Two", 1, 0), KAB46, KAB44], "Viktoria Plzen", "Benfica");
  const v = verifyGoalDecide(d, { home: "Viktoria Plzen", away: "Benfica", hs: "3", as: "0" }, 45, "Viktoria Plzen");
  check("L1f brace 45' claim 3-0 -> confirmed, mmin 44, score 3-0", v.v === "confirmed" && v.mmin === "44" && v.score === "3-0", JSON.stringify(v));
}

console.log("== N-P0-2: the claimed scorer must match the matched event ==");
const ev31 = [goalEv(31, true, "Mike Maignan", 0, 0, { ownGoal: true, suffix: "OG" })];
const ev3149 = [...ev31, goalEv(49, true, "Jota Silva", 1, 0)];
{
  // L2a Luna verbatim (Pirola/Maignan, E2): claim "Pirola 31'" 1-0, FotMob
  // has Maignan OG 31' -> the wrong scorer must HOLD, not post (even
  // though #67 would rewrite the caption — the hold is the new behaviour).
  const v = verifyGoalDecide(det("35'", ev31), OLY, 31, "Olympiacos", "Lorenzo Pirola");
  check("L2a pirola claim vs Maignan OG -> unknown U6-scorer-mismatch, mscorer Maignan", v.v === "unknown" && v.why === "U6-scorer-mismatch" && v.mscorer === "Mike Maignan", JSON.stringify(v));
}
{
  // L2b control: the right name confirms, with mscorer + og attached.
  const v = verifyGoalDecide(det("35'", ev31), OLY, 31, "Olympiacos", "Mike Maignan");
  check("L2b maignan claim vs Maignan OG -> confirmed + mscorer + og", v.v === "confirmed" && v.mscorer === "Mike Maignan" && v.og === true, JSON.stringify(v));
}
{
  // L2c alias-tolerant: initial+surname and surname-only claims match the
  // full FotMob name (fmPlayerMatch surname fallback).
  const d = det("54'", [goalEv(32, false, "Mohammed Belkhadem", 0, 0)], "ES Setif", "US Biskra");
  const sc = { home: "ES Setif", away: "US Biskra", hs: "0", as: "1" };
  const a = verifyGoalDecide(d, sc, 32, "US Biskra", "M. Belkhadem");
  check("L2c initials+surname 'M. Belkhadem' matches 'Mohammed Belkhadem' -> confirmed", a.v === "confirmed", JSON.stringify(a));
  const b = verifyGoalDecide(d, sc, 32, "US Biskra", "Belkhadem");
  check("L2c2 surname-only 'Belkhadem' matches -> confirmed", b.v === "confirmed", JSON.stringify(b));
}
{
  // L2d wrong name, different player (Diogo/Jota Silva shape): hold.
  const v = verifyGoalDecide(det("52'", ev3149), { ...OLY, hs: "2", as: "0" }, 49, "Olympiacos", "Lorenzo Pirola");
  check("L2d pirola claim vs Jota Silva 49' -> unknown U6-scorer-mismatch, mscorer Jota", v.v === "unknown" && v.why === "U6-scorer-mismatch" && v.mscorer === "Jota Silva", JSON.stringify(v));
}
{
  // L2d2 documents the tolerance boundary (same as L2h4): "Diogo Silva"
  // shares Jota Silva's surname, so fmPlayerMatch still matches — the
  // verified name is what posts (#67 rewrite), never the claimed first name.
  const v = verifyGoalDecide(det("52'", ev3149), { ...OLY, hs: "2", as: "0" }, 49, "Olympiacos", "Diogo Silva");
  check("L2d2 same-surname 'Diogo Silva' vs Jota Silva -> confirmed by design (surname tolerance), mscorer Jota", v.v === "confirmed" && v.mscorer === "Jota Silva", JSON.stringify(v));
}
{
  // L2e NO scorer passed (E2 #5 anchor): #67's correction-only behaviour
  // stands — a name mismatch never drops a real goal when no scorer was
  // supplied to compare against.
  const v = verifyGoalDecide(det("35'", ev31), OLY, 31, "Olympiacos");
  check("L2e no scorer passed -> confirmed (E2 correction-only preserved)", v.v === "confirmed" && v.why === "C1-minute-team" && v.mscorer === "Mike Maignan", JSON.stringify(v));
}
{
  // L2f stoppage alias + scorer: Nusa 90+4' confirms a "Nusa 90'" claim;
  // a 90+1' alias (overload 1, so P1 cannot fire on it) with the WRONG
  // scorer holds as U6-scorer-mismatch.
  const nusa = det("90'", [goalEv(90, true, "Antonio Nusa", 0, 0, { overloadTime: 4 })], "RB Leipzig", "Real Madrid");
  const sc90 = { home: "RB Leipzig", away: "Real Madrid", hs: "1", as: "0" };
  const ok = verifyGoalDecide(nusa, sc90, 90, "RB Leipzig", "Antonio Nusa");
  check("L2f alias + right scorer -> confirmed C1-stoppage-alias + mscorer", ok.v === "confirmed" && ok.why === "C1-stoppage-alias" && ok.mscorer === "Antonio Nusa", JSON.stringify(ok));
  const nusa1 = det("90'", [goalEv(90, true, "Antonio Nusa", 0, 0, { overloadTime: 1 })], "RB Leipzig", "Real Madrid");
  const bad = verifyGoalDecide(nusa1, sc90, 90, "RB Leipzig", "David Raum");
  check("L2f2 alias + wrong scorer (90+1') -> unknown U6-scorer-mismatch", bad.v === "unknown" && bad.why === "U6-scorer-mismatch" && bad.mscorer === "Antonio Nusa", JSON.stringify(bad));
}
{
  // L2f3 alias + wrong scorer on a 90+4' alias: P1 fires on the alias
  // event itself (its pre-score [0,0] disproves any 90' goal but Nusa's),
  // so the verdict is a contradiction — never an alias confirm. This pins
  // the P1-before-U6 order for the alias path.
  const nusa4 = det("90'", [goalEv(90, true, "Antonio Nusa", 0, 0, { overloadTime: 4 })], "RB Leipzig", "Real Madrid");
  const bad = verifyGoalDecide(nusa4, { home: "RB Leipzig", away: "Real Madrid", hs: "1", as: "0" }, 90, "RB Leipzig", "David Raum");
  check("L2f3 alias + wrong scorer (90+4') -> contradicted P1-arithmetic, never alias-confirmed", bad.v === "contradicted" && bad.why === "P1-arithmetic", JSON.stringify(bad));
}
{
  // L2g OG scorer: the right OG name confirms with the og flag.
  const vazDet = det("70'", [goalEv(65, false, "Lucas Vázquez", 0, 0, { ownGoal: true, suffix: "OG" })], "Real Madrid", "Barcelona");
  const v = verifyGoalDecide(vazDet, { home: "Real Madrid", away: "Barcelona", hs: "0", as: "1" }, 65, "Barcelona", "Lucas Vázquez");
  check("L2g vazquez OG claim vs Vazquez OG -> confirmed + mscorer + og", v.v === "confirmed" && v.mscorer === "Lucas Vázquez" && v.og === true, JSON.stringify(v));
}

console.log("== N-P0-2: ESPN second source honours the scorer too ==");
{
  const realFetch = globalThis.fetch;
  const espnStub = (detail) => async (url) => {
    const u = String(url);
    if (u.includes("uefa.europa/scoreboard")) return { ok: true, json: async () => ({ events: [{ id: "704234", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Olympiacos" } }, { homeAway: "away", team: { displayName: "AC Milan" } }] }] }] }) };
    if (u.includes("uefa.europa/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details: [detail] }] } }) };
    return { ok: false, json: async () => null };
  };
  const jota49 = { scoringPlay: true, clock: { displayValue: "49'" }, team: { displayName: "Olympiacos" }, participants: [{ athlete: { displayName: "Jota Silva" } }], ownGoal: false };
  globalThis.fetch = espnStub(jota49);
  const sc20 = { ...OLY, hs: "2", as: "0" };
  const ok = await verifyEspnGoal({}, sc20, 49, "Olympiacos", "Jota Silva");
  check("L2h espn C4 + right scorer -> confirmed + mscorer Jota", ok.v === "confirmed" && ok.why === "C4-espn-minute-team" && ok.mscorer === "Jota Silva", JSON.stringify(ok));
  const bad = await verifyEspnGoal({}, sc20, 49, "Olympiacos", "Lorenzo Pirola");
  check("L2h2 espn C4 + wrong scorer -> unknown U6-scorer-mismatch, mscorer Jota", bad.v === "unknown" && bad.why === "U6-scorer-mismatch" && bad.mscorer === "Jota Silva", JSON.stringify(bad));
  const noSc = await verifyEspnGoal({}, sc20, 49, "Olympiacos");
  check("L2h3 espn C4, no scorer passed -> confirmed (unchanged)", noSc.v === "confirmed" && noSc.mscorer === "Jota Silva", JSON.stringify(noSc));
  // L2h4 documents the tolerance boundary: "Diogo Silva" shares Jota
  // Silva's SURNAME, so fmPlayerMatch (full key, else surname — the
  // codebase's alias tolerance) still matches. The wrong first name never
  // reaches the page: #67's rewrite posts the verified mscorer (Jota Silva).
  const sur = await verifyEspnGoal({}, sc20, 49, "Olympiacos", "Diogo Silva");
  check("L2h4 espn C4, same-surname 'Diogo Silva' -> confirmed by design (surname tolerance), mscorer Jota", sur.v === "confirmed" && sur.mscorer === "Jota Silva", JSON.stringify(sur));
  globalThis.fetch = realFetch;
}

console.log("== N-P0-2: verifyFeedGoal carries the scorer end to end ==");
{
  const realFetch = globalThis.fetch;
  const bundle = { leagues: [{ name: "UEFA Europa League", ccode: "EUR", matches: [
    { id: 6112266, home: { name: "Olympiacos" }, away: { name: "AC Milan" }, status: { started: true, finished: false } },
  ] }] };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    if (u.includes("matchDetails?matchId=6112266")) return { ok: true, json: async () => det("35'", ev31) };
    return { ok: false, json: async () => null };
  };
  const bad = await verifyFeedGoal({}, OLY, 31, "Olympiacos", "test.actor", "Lorenzo Pirola");
  check("L2i feed pirola claim -> unknown U6-scorer-mismatch (held, not posted)", bad.v === "unknown" && bad.why === "U6-scorer-mismatch" && bad.mscorer === "Mike Maignan", JSON.stringify(bad));
  const ok = await verifyFeedGoal({}, OLY, 31, "Olympiacos", "test.actor", "Mike Maignan");
  check("L2i2 feed maignan claim -> confirmed + mscorer + og", ok.v === "confirmed" && ok.mscorer === "Mike Maignan" && ok.og === true && ok.mid === 6112266, JSON.stringify(ok));
  globalThis.fetch = realFetch;
}

console.log("== N-P0-3: verifyFeedKo returns the verified fixture score ==");
{
  const realFetch = globalThis.fetch;
  const bundle = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
    { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: true, finished: false } },
  ] }] };
  const live10 = {
    header: { status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } }, teams: [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }] },
    content: { matchFacts: { events: { events: [] } } },
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matchDetails?matchId=")) return { ok: true, json: async () => live10 };
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    return { ok: false, json: async () => null };
  };
  const v = await verifyFeedKo({}, parseScore("⚽ KICKOFF — CR Belouizdad 1–0 CS Constantine. Ligue 1"), "algeria.goalbot.dev");
  check("L3a live 1-0 fixture -> confirmed C5-started + score {hs:1, as:0}", v.v === "confirmed" && v.why === "C5-started" && v.score && v.score.hs === 1 && v.score.as === 0, JSON.stringify(v));
  globalThis.fetch = realFetch;
}

// ---------- (E) End-to-end KO guard: run__0 with a stubbed feed ----------
// Same harness as test-ko-status-gate-2026-11-26.mjs: Map KV, mock DO,
// Buffer + Cloudinary stubs. Fresh fixtures per scenario (module-level
// CLAIM_MEM persists across scenarios in this process).
console.log("== N-P0-3: run__0 end-to-end (KO score guard) ==");
function makeEnv(vars = {}) {
  const store = new Map(); const putCalls = [];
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
const posted = [];
let feedPosts = [];
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
// One live details payload per fixture id; header score is the FotMob-verified score.
const liveDet = (home, away, hs, as) => ({
  header: { status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } }, teams: [{ name: home, score: hs }, { name: away, score: as }] },
  content: { matchFacts: { events: { events: [] } } },
});
const detById = {
  5989885: liveDet("ES Setif", "CS Constantine", 0, 0),   // L3b: Luna case — header 0-0
  5989910: liveDet("MC Alger", "MC Oran", 1, 0),         // L3c: fixture matches the 1-0 KO
  5989901: liveDet("USM Alger", "JS Kabylie", 0, 0),     // L3d: header lags the bot's posted goal
  5989893: liveDet("CR Belouizdad", "CS Constantine", 0, 0), // L3e: no posted goal at all
};
const KO_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989885, home: { name: "ES Setif" }, away: { name: "CS Constantine" }, status: { started: true, finished: false } },
  { id: 5989910, home: { name: "MC Alger" }, away: { name: "MC Oran" }, status: { started: true, finished: false } },
  { id: 5989901, home: { name: "USM Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: true, finished: false } },
] }] };
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) { const id = Number(u.split("matchId=")[1]); return { ok: true, json: async () => detById[id] || liveDet("X", "Y", 0, 0) }; }
  if (u.includes("matches?date=")) return { ok: true, json: async () => KO_BUNDLE };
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
{
  // L3b Luna verbatim: KO claims 2-0, FotMob live 0-0, ONE bot goal posted
  // (1-0). OLD: the nPosted>=1 guard passed ANY score and the phantom 2-0
  // KO posted. NEW: 2-0 matches neither the verified 0-0 nor the posted
  // 1-0 -> held (ko_score_mismatch), high-water mark frozen.
  // (ES Setif vs CS Constantine: both ALG Big7, so the toArabic importance
  // gate passes — a Biskra/Saoura pair would gate_drop before the KO branch.)
  feedPosts = [{ uri: "ko-l3b", at: iso(5), text: "⚽ KICKOFF — ES Setif 2–0 CS Constantine. Ligue 1" }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  await env.STATE.put("mcgoalidx:5989885", JSON.stringify([["32", teamKey("ES Setif").k, "someplayer"]]));
  const seededLast = await env.STATE.get("last:algeria.goalbot.dev");
  const mark0 = posted.length;
  await runFeed(env, false);
  check("L3b luna KO 2-0 (verified 0-0, posted 1-0): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  check("L3b2 guard log records ko_score_mismatch", g.some((x) => x.what === "ko_score_mismatch"), JSON.stringify(g.map((x) => x.what).slice(-6)));
  check("L3b3 high-water mark did NOT advance (held item retries next tick)", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")));
}
{
  // L3c control — fixture leg: KO claims 1-0 and FotMob live header is 1-0
  // (bot also posted the goal) -> posts.
  feedPosts = [{ uri: "ko-l3c", at: iso(5), text: "⚽ KICKOFF — MC Alger 1–0 MC Oran. Ligue 1" }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  await env.STATE.put("mcgoalidx:5989910", JSON.stringify([["32", teamKey("MC Alger").k, "someplayer"]]));
  const mark0 = posted.length;
  await runFeed(env, false);
  check("L3c KO 1-0, verified fixture 1-0: posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
}
{
  // L3d control — posted-sum leg: KO claims 1-0, FotMob header still 0-0
  // (lagging), but the bot DID post the 32' goal -> the posted sum 1-0
  // explains the KO -> posts (the E4 shape from test-ko-status-gate).
  feedPosts = [{ uri: "ko-l3d", at: iso(5), text: "⚽ KICKOFF — USM Alger 1–0 JS Kabylie. Ligue 1" }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  await env.STATE.put("mcgoalidx:5989901", JSON.stringify([["32", teamKey("USM Alger").k, "someplayer"]]));
  const mark0 = posted.length;
  await runFeed(env, false);
  check("L3d KO 1-0, verified 0-0 (lag) but posted sum 1-0: posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
}
{
  // L3e anchor — no posted goal at all: the old ko_score_suspect drop is
  // unchanged (a non-0–0 KO with no bot-posted goal is still dropped).
  feedPosts = [{ uri: "ko-l3e", at: iso(5), text: "⚽ KICKOFF — CR Belouizdad 1–0 CS Constantine. Ligue 1" }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  check("L3e KO 1-0, no prior goal: NOT posted (ko_score_suspect, unchanged)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  check("L3e2 guard log records ko_score_suspect", g.some((x) => x.what === "ko_score_suspect"), JSON.stringify(g.map((x) => x.what).slice(-6)));
}

console.log("== Source-level wiring ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("S1 verifyGoalDecide takes the claimed scorer", src.includes("function verifyGoalDecide(det, sc, min, team, scorer)"));
  check("S2 verifyFeedGoal threads the scorer", src.includes("verifyGoalDecide(det, sc, min, team, scorer)") && src.includes("verifyEspnGoal(env, sc, min, team, scorer)"));
  check("S3 run__0 passes gt.p to verifyFeedGoal", /verifyFeedGoal\(env, sc0, [^\n]*?, gt\.team, actor, gt\.p\)/.test(src)); // 2026-11-29 (Pass A regressions, Fable): minute-agnostic pin — Pass A changed the 3rd arg from goalMin(gt.min) to the RAW gt.min (the HT-confirm rule needs the "45+N" form); the scorer arg was never dropped. S3 is the ONLY guard on the run__0 -> verifyFeedGoal wiring, so the pin stays, in tolerant form.
  check("S4 run__0 holds the new U6 goal verdicts", src.includes('v.why === "U6-score-mismatch"') && src.includes('v.why === "U6-scorer-mismatch"'));
  check("S5 verifyFeedKo returns the verified score", src.includes("score: t.score || null"));
  check("S6 KO guard logs ko_score_mismatch", src.includes('"ko_score_mismatch"'));
}

console.log(`\nluna-g1-feed-verify: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
