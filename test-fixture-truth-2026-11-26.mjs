// test-fixture-truth-2026-11-26.mjs — fixture-truth gate + blocklist + trust + mapping-health
// (CRB–CSC radical fix, PR A "truth-foundation", design §5 + §4.2).
//
// The bug: the goalbot published a KO + HT for CRB–CSC on 25 Nov 2026, a match
// POSTPONED before kick-off that never started, because the feed path posted
// events with NO fixture-status check. FotMob matchDetails 5989893 (fetched
// live 26 Nov) says: cancelled true, reason postponed, started false,
// finished false, events []. This file tests the gate that now stands in
// front of every publishable claim.
//
// Sections:
//   A. fixtureTruthDecide — pure state mapping (incl. score orientation, KO-passed->postponed)
//      + koVerdict table (the KO verdicts are covered end-to-end by
//      test-ko-status-gate-2026-11-26.mjs, merged in main as PR #46)
//   C. fixtureTruth — async wrapper (CRB postponed, live, absent, outage, details-down)
//   F. blocklist (KV mirror + D1 rows, 7-day TTL, per-invocation memo)
//   G. actor trust (100 start, -25 truth / -10 score, +1 per 100 confirmed, kill at 0, reset)
//   H. mapping-health (28 probes, live-bundle scan, LaLiga rename miss, Europa/Conference fix)
//   I. source-level (functions + exports + dispatcher + schema tables present)
//
// (B) verifyKoDecide, (D) verifyFeedKo and (E) the koDrop markers are covered by
// the merged test-ko-status-gate-2026-11-26.mjs (PR #46) — not duplicated here.
// PR A only changes that file's B5: a fetch-throwing FotMob is U1-fotmob-outage,
// not U1-no-match (design §5.3: an outage is not an absence).
//
// Pure decision tests use canned FotMob matchDetails JSON (no live calls); the async
// tests stub global fetch (day bundle + details). Run: node test-fixture-truth-2026-11-26.mjs
import { fixtureTruthDecide, fixtureTruth, koVerdict, mappingHealth, mappingHealthTick, COVERED_LG_PROBES, truthBlockKeyFm, truthBlockKeyPair, truthBlockWrite, isBlocked, trustGet, trustDec, trustBump, trustReset, fmLgKey, guardFlush, TRUTH_DROP_STATES, TRUTH_HOLD_STATES } from "./worker.js";
import { readFileSync } from "node:fs";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const checkEq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) { pass++; console.log("  PASS", name, "->", JSON.stringify(got)); } else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); } };

const realFetch = globalThis.fetch;

// ---------- Canned FotMob matchDetails (real shapes, verified live 26 Nov 2026) ----------
// header.teams is ORDERED [home, away] — there is NO isHome field (5989893 + 5897682).
const det = (status, teams) => ({
  header: {
    status,
    teams: teams || [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  },
  content: { matchFacts: { events: { events: [] } } },
});
const PHANTOM_DET = det({ utcTime: "2026-11-07T16:00:00.000Z", cancelled: true, started: false, finished: false, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } }); // 5989893, live shape verbatim
const CANCELLED_DET = det({ utcTime: "2026-11-26T16:00:00.000Z", cancelled: true, started: false, finished: false, reason: { short: "CAN", shortKey: "cancelled_short", long: "Cancelled", longKey: "cancelled" } });
const SUSPENDED_DET = det({ utcTime: "2026-11-26T16:00:00.000Z", cancelled: false, started: true, finished: false, reason: { short: "SUSP", shortKey: "suspended_short", long: "Suspended", longKey: "suspended" } });
const ABANDONED_DET = det({ utcTime: "2026-11-26T16:00:00.000Z", cancelled: false, started: true, finished: false, reason: { short: "ABD", shortKey: "abandoned_short", long: "Abandoned", longKey: "abandoned" } });
const LIVE_DET = det({ utcTime: "2026-11-26T14:00:00.000Z", cancelled: false, started: true, finished: false, ongoing: true, scoreStr: "1 - 1", liveTime: { short: "78\u200e\u2019\u200e", long: "77:49", maxTime: 90 } }, [{ name: "Ural", score: 1 }, { name: "Arsenal Tula", score: 1 }]); // liveTime.short is FotMob's real shape (LRM + U+2019 quote) — fmClock must parse it, not return 0
const FINISHED_DET = det({ utcTime: "2026-11-25T20:00:00.000Z", cancelled: false, started: true, finished: true }, [{ name: "Ural", score: 2 }, { name: "Arsenal Tula", score: 1 }]);
const NOT_STARTED_FUTURE_DET = det({ utcTime: new Date(Date.now() + 3600000).toISOString(), cancelled: false, started: false, finished: false });
const NOT_STARTED_PAST_DET = det({ utcTime: new Date(Date.now() - 30 * 60000).toISOString(), cancelled: false, started: false, finished: false }); // KO 30 min ago, never started
const NOT_STARTED_NO_TIME_DET = det({ cancelled: false, started: false, finished: false });

const SC_CRB = { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1" };
const SC_URAL = { home: "Ural", away: "Arsenal Tula", league: "First League" };
const SC_URAL_SWAPPED = { home: "Arsenal Tula", away: "Ural", league: "First League" };

// ---------- (A) fixtureTruthDecide — pure ----------
console.log("== A. fixtureTruthDecide (pure) ==");
checkEq("A1 CRB phantom (cancelled + reason postponed) -> postponed", fixtureTruthDecide(PHANTOM_DET, SC_CRB).state, "postponed");
checkEq("A1b CRB phantom why", fixtureTruthDecide(PHANTOM_DET, SC_CRB).why, "P5-postponed");
checkEq("A2 cancelled, no postponement -> cancelled", fixtureTruthDecide(CANCELLED_DET, SC_CRB).state, "cancelled");
checkEq("A3 suspended (reason first, before started) -> suspended", fixtureTruthDecide(SUSPENDED_DET, SC_CRB).state, "suspended");
checkEq("A4 abandoned -> abandoned", fixtureTruthDecide(ABANDONED_DET, SC_CRB).state, "abandoned");
checkEq("A5 finished -> finished, score oriented to sc", fixtureTruthDecide(FINISHED_DET, SC_URAL), { state: "finished", score: { hs: 2, as: 1 }, clock: null, why: "C3-finished" });
checkEq("A5b finished, sc swapped -> score swapped", fixtureTruthDecide(FINISHED_DET, SC_URAL_SWAPPED).score, { hs: 1, as: 2 });
checkEq("A6 live -> live, score 1-1", fixtureTruthDecide(LIVE_DET, SC_URAL).score, { hs: 1, as: 1 });
checkEq("A6b live -> clock is the true minute (78, a number — fmClock parses FotMob's real marks)", fixtureTruthDecide(LIVE_DET, SC_URAL).clock, 78);
checkEq("A7 not started, KO in the future -> not-started", fixtureTruthDecide(NOT_STARTED_FUTURE_DET, SC_CRB).state, "not-started");
checkEq("A8 not started, KO 30 min ago -> postponed-late (INFERRED, never 'postponed': a stale snapshot looks identical to a never-started fixture — 2026-11-26 fix for Torreense–Celtic / Juventus–Omonia, which were LIVE when this rule marked them postponed)", fixtureTruthDecide(NOT_STARTED_PAST_DET, SC_CRB).state, "postponed-late");
checkEq("A8b postponed-late why", fixtureTruthDecide(NOT_STARTED_PAST_DET, SC_CRB).why, "P5-postponed-late");
checkEq("A8c postponed-late is a HOLD state, never a DROP state", TRUTH_HOLD_STATES.includes("postponed-late") && !TRUTH_DROP_STATES.includes("postponed-late"), true);
checkEq("A8d koVerdict(postponed-late) -> unknown U5-postponed-late (a KO claim against it is unverifiable, never contradicted)", koVerdict("postponed-late"), { v: "unknown", why: "U5-postponed-late" });
checkEq("A9 not started, no utcTime -> not-started (cannot tell KO passed)", fixtureTruthDecide(NOT_STARTED_NO_TIME_DET, SC_CRB).state, "not-started");
checkEq("A10 null details -> unknown", fixtureTruthDecide(null, SC_CRB).state, "unknown");
checkEq("A11 malformed details ({}) -> not-started (fail closed, never live)", fixtureTruthDecide({}, SC_CRB).state, "not-started");
checkEq("A12 koVerdict table: live->confirmed, postponed->contradicted, not-started->unknown, unknown->unknown", [koVerdict("live"), koVerdict("postponed"), koVerdict("not-started"), koVerdict("unknown")], [{ v: "confirmed", why: "C5-started" }, { v: "contradicted", why: "P5-postponed" }, { v: "unknown", why: "U5-not-started" }, { v: "unknown", why: "U1-fotmob-down" }]);

// ---------- (C) fixtureTruth — async, stubbed FotMob ----------
console.log("== C. fixtureTruth (stubbed fetch) ==");
const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
  { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
] }] };
const URAL_BUNDLE = { leagues: [{ name: "First League", ccode: "RUS", matches: [
  { id: 5897682, home: { name: "Ural" }, away: { name: "Arsenal Tula" }, status: { started: true, finished: false } },
] }] };
const EMPTY_BUNDLE = { leagues: [] };
function stubFotmob({ bundle = ALG_BUNDLE, details = PHANTOM_DET, detailsOk = true, bundleOk = true } = {}) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matchDetails?matchId=5989893")) return { ok: detailsOk, json: async () => details };
    if (u.includes("matchDetails?matchId=5897682")) return { ok: detailsOk, json: async () => LIVE_DET };
    if (u.includes("matchDetails?matchId=")) return { ok: detailsOk, json: async () => details };
    if (u.includes("matches?date=")) return { ok: bundleOk, json: async () => bundle };
    return { ok: false, status: 404, json: async () => ({}) };
  };
}
{
  stubFotmob({ details: PHANTOM_DET });
  const t = await fixtureTruth({}, { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1", actor: "algeria.goalbot.dev" });
  checkEq("C1 CRB–CSC -> postponed, fmId 5989893", { state: t.state, fmId: t.fmId, why: t.why, source: t.source }, { state: "postponed", fmId: 5989893, why: "P5-postponed", source: "fotmob" });
}
{
  stubFotmob({ bundle: URAL_BUNDLE });
  const t = await fixtureTruth({}, { home: "Ural", away: "Arsenal Tula", league: "First League", actor: "" });
  checkEq("C2 live match -> live, score 1-1", { state: t.state, fmId: t.fmId, score: t.score }, { state: "live", fmId: 5897682, score: { hs: 1, as: 1 } });
}
{
  stubFotmob({ bundle: EMPTY_BUNDLE });
  const t = await fixtureTruth({}, { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1", actor: "algeria.goalbot.dev" });
  checkEq("C3 fixture absent from FotMob (bundles load) -> absent, U1-no-match", { state: t.state, fmId: t.fmId, why: t.why }, { state: "absent", fmId: null, why: "U1-no-match" });
}
{
  globalThis.fetch = async () => { throw new Error("network down"); };
  const t = await fixtureTruth({}, { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1", actor: "algeria.goalbot.dev" });
  checkEq("C4 total FotMob outage (both bundles fail) -> unknown + outage:true", { state: t.state, why: t.why, outage: t.outage }, { state: "unknown", why: "U1-fotmob-outage", outage: true });
}
{
  stubFotmob({ detailsOk: false });
  const t = await fixtureTruth({}, { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1", actor: "algeria.goalbot.dev" });
  checkEq("C5 details fetch !ok -> unknown U1-fotmob-down (NOT outage: the bundles loaded)", { state: t.state, why: t.why, outage: !!t.outage }, { state: "unknown", why: "U1-fotmob-down", outage: false });
}
globalThis.fetch = realFetch;

// ---------- (F) blocklist ----------
console.log("== F. blocklist ==");
function makeEnvNoD1() {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); }, // guardFlush writes guard:log via putBatched
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { STATE, _store: store };
}
function makeMockD1() {
  const rows = { blocked_fixtures: new Map(), actor_trust: new Map(), guard_log: [] };
  const calls = [];
  const db = {
    prepare(sql) {
      return {
        bind(...params) {
          calls.push({ sql, params });
          return {
            run: async () => {
              if (/INSERT OR REPLACE INTO blocked_fixtures/i.test(sql)) rows.blocked_fixtures.set(params[0], { fixture_key: params[0], reason: params[1], actor: params[2], payload: params[3], created_at: params[4], expires_at: params[5] });
              else if (/INSERT OR REPLACE INTO actor_trust/i.test(sql)) rows.actor_trust.set(params[0], { actor: params[0], score: params[1], streak: params[2], updated_at: params[3], expires_at: params[4] });
              else if (/INSERT INTO guard_log/i.test(sql)) rows.guard_log.push({ sql, params });
              return { meta: { changes: 1 } };
            },
            first: async () => {
              if (/FROM blocked_fixtures/i.test(sql)) { const r = rows.blocked_fixtures.get(params[0]); return r && r.expires_at > params[1] ? { one: 1 } : null; }
              if (/FROM actor_trust/i.test(sql)) { const r = rows.actor_trust.get(params[0]); return r && r.expires_at > params[1] ? { score: r.score, streak: r.streak } : null; }
              return null;
            },
            all: async () => ({ results: [] }),
          };
        },
      };
    },
  };
  return { db, rows, calls };
}
{
  const env = makeEnvNoD1();
  checkBool("F1 unblocked fixture -> false", (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: "20261125" })) === false);
  const key = await truthBlockWrite(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: "20261125", reason: "postponed", actor: "algeria.goalbot.dev" });
  checkEq("F2 block key is blocked:<day>:fm<fmId> (day-scoped since P1-5, 2026-11-27 — a rescheduled fixture replays under the same id)", key, "blocked:20261125:fm5989893");
  checkBool("F3 blocked by fmId -> true", (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: "20261125" })) === true);
  checkBool("F4 fmId+pair write covers BOTH keys (both-keys write, PR B — the top-of-loop pair gate must see a block written by a hook that knew the fmId; the old 'fmId does NOT cover the pair' premise is superseded)", (await isBlocked(env, { home: "CR Belouizdad", away: "CS Constantine", day: "20261125" })) === true);
  const envB = makeEnvNoD1();
  await truthBlockWrite(envB, { fmId: 5989893, reason: "postponed", actor: "algeria.goalbot.dev" }); // fmId ONLY, no pair given
  checkBool("F4b fmId-only write does NOT cover the pair key (no pair was given to write)", (await isBlocked(envB, { home: "CR Belouizdad", away: "CS Constantine", day: "20261125" })) === false);
  // P1-5 (2026-11-27): the fmId key is day-scoped, and truthBlockWrite
  // defaults a missing day to TODAY — so the row it wrote is
  // blocked:<today>:fm5989893. A day-less isBlocked call checks BOTH the
  // today-scoped key (worker.js:9108, chunk04 P1-8: blockDay(day) defaults
  // a missing day to today) and the legacy blocked:<fmId> row — so a
  // day-less read DOES see the today-scoped row the fmId-only write wrote.
  // 2026-12-08 (Q-071 fix round): F4c2 now expects true.
  checkBool("F4c fmId-only write DOES cover the fmId key (with its day)", (await isBlocked(envB, { fmId: 5989893, day: ymd(new Date()) })) === true);
  checkBool("F4c2 fmId-only write DOES cover a day-less isBlocked call (today-scoped key, P1-8)", (await isBlocked(envB, { fmId: 5989893 })) === true);
  const pairKey = await truthBlockWrite(env, { home: "CR Belouizdad", away: "CS Constantine", day: "20261125", reason: "postponed", actor: "algeria.goalbot.dev" });
  checkBool("F5 pair block key is day + sorted teamKeys", pairKey.startsWith("blocked:20261125:") && pairKey === truthBlockKeyPair("20261125", "CS Constantine", "CR Belouizdad"), pairKey);
  checkBool("F6 blocked by pair after pair write -> true", (await isBlocked(env, { home: "CS Constantine", away: "CR Belouizdad", day: "20261125" })) === true);
  checkBool("F7 a different fixture is not blocked", (await isBlocked(env, { fmId: 5989900, home: "MC Alger", away: "JS Kabylie", day: "20261125" })) === false);
  // memo: delete the KV entries — the memo (write-through) still says blocked
  await env.STATE.delete("blocked:20261125:fm5989893");
  checkBool("F8 memo: a block written mid-tick stays visible after the KV row is gone", (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: "20261125" })) === true);
  checkEq("F9 truthBlockKeyFm shape (day-scoped)", truthBlockKeyFm(5989893, "20261125"), "blocked:20261125:fm5989893");
  checkEq("F9b truthBlockKeyFm without a day keeps the legacy day-less shape", truthBlockKeyFm(5989893), "blocked:5989893");
}
{
  const env = makeEnvNoD1();
  const { db, rows, calls } = makeMockD1();
  env.DB = db; env.D1_PRIMARY = "true";
  const before = Date.now();
  await truthBlockWrite(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: "20261125", reason: "postponed", actor: "algeria.goalbot.dev" });
  const after = Date.now();
  const row = rows.blocked_fixtures.get("blocked:20261125:fm5989893");
  checkBool("F10 D1 row written (blocked_fixtures)", !!row, JSON.stringify([...rows.blocked_fixtures.keys()]));
  checkBool("F11 D1 row expires_at is created_at + 7 days (TTL)", !!row && row.expires_at - row.created_at === 7 * 86400 * 1000, row ? String(row.expires_at - row.created_at) : "no row");
  checkBool("F12 D1 row reason + actor stored", !!row && row.reason === "postponed" && row.actor === "algeria.goalbot.dev", JSON.stringify(row));
  checkBool("F13 isBlocked reads the D1 row (not just the KV mirror)", (await isBlocked(env, { fmId: 5989893, day: "20261125" })) === true);
  checkBool("F14 D1 write used INSERT OR REPLACE (idempotent re-block)", calls.some((c) => /INSERT OR REPLACE INTO blocked_fixtures/.test(c.sql)), JSON.stringify(calls.map((c) => c.sql).slice(0, 3)));
  void before; void after;
}

// ---------- (G) actor trust ----------
console.log("== G. actor trust ==");
const readGuardLog = async (env) => {
  await guardFlush(env);
  return JSON.parse((await env.STATE.get("guard:log")) || "[]");
};
{
  const env = makeEnvNoD1();
  const actor = "algeria.goalbot.dev";
  checkEq("G1 fresh actor -> 100/0", await trustGet(env, actor), { score: 100, streak: 0 });
  checkEq("G2 -25 (truth contradiction) -> 75, streak 0", await trustDec(env, actor, 25, "truth_postponed"), { score: 75, streak: 0 });
  checkEq("G3 -10 (score contradiction) -> 65", await trustDec(env, actor, 10, "truth_score_mismatch"), { score: 65, streak: 0 });
  checkEq("G4 +1 confirmed -> streak 1, score unchanged", await trustBump(env, actor), { score: 65, streak: 1 });
  for (let i = 0; i < 99; i++) await trustBump(env, actor);
  checkEq("G5 100 consecutive confirmed -> score 66, streak reset", await trustGet(env, actor), { score: 66, streak: 0 });
  checkEq("G6 bump on a fresh actor at 100 stays at the cap", await trustBump(env, "fresh.actor"), { score: 100, streak: 0 });
  await trustDec(env, actor, 25, "truth_postponed");
  await trustDec(env, actor, 25, "truth_postponed");
  const killed = await trustDec(env, actor, 25, "truth_postponed");
  checkEq("G7 three more truth contradictions (66-25-25-25) -> 0, kill-switch engaged", killed, { score: 0, streak: 0 });
  const g = await readGuardLog(env);
  checkBool("G8 trust_kill guard line written once", g.filter((x) => x.what === "trust_kill").length === 1, JSON.stringify(g.map((x) => x.what)));
  checkEq("G9 a further decrement stays at 0 (floor)", await trustDec(env, actor, 25, "truth_postponed"), { score: 0, streak: 0 });
  const g2 = await readGuardLog(env);
  checkBool("G10 no second trust_kill line (kill logged once — the guard log is cumulative, still exactly 1)", g2.filter((x) => x.what === "trust_kill").length === 1, JSON.stringify(g2.map((x) => x.what)));
  checkEq("G11 human reset -> 100/0", await trustReset(env, actor), { score: 100, streak: 0 });
  const g3 = await readGuardLog(env);
  checkBool("G12 trust_reset guard line written", g3.some((x) => x.what === "trust_reset"), JSON.stringify(g3.map((x) => x.what)));
  checkEq("G13 no actor -> fresh (never throws)", await trustGet(env, ""), { score: 100, streak: 0 });
}
{
  const env = makeEnvNoD1();
  const { db, rows } = makeMockD1();
  env.DB = db; env.D1_PRIMARY = "true";
  await trustDec(env, "algeria.goalbot.dev", 25, "truth_postponed");
  const row = rows.actor_trust.get("algeria.goalbot.dev");
  checkBool("G14 D1 row written (actor_trust), score 75", !!row && row.score === 75 && row.streak === 0, JSON.stringify(row));
  checkBool("G15 D1 row expires_at is updated_at + 90 days", !!row && row.expires_at - row.updated_at === 90 * 86400 * 1000, row ? String(row.expires_at - row.updated_at) : "no row");
  checkEq("G16 trustGet reads the D1 row", await trustGet(env, "algeria.goalbot.dev"), { score: 75, streak: 0 });
}

// ---------- (H) mapping-health ----------
console.log("== H. mapping-health ==");
checkEq("H1 28 covered probes listed", COVERED_LG_PROBES.length, 28); // 2026-12-07 (Wave 7 Q-003 G1-F4): probe 28 is ["fifa.world", "FIFA World Cup", "INT"] (locks the new fmLgKey finals branch)
for (const [want, name, ccode] of COVERED_LG_PROBES) {
  checkBool(`H2 probe ${want} (${name}/${ccode}) maps`, fmLgKey(name, ccode) === want, "got: " + JSON.stringify(fmLgKey(name, ccode)));
}
checkEq("H3 Europa League (bare, INT) -> uefa.europa (live bundle name)", fmLgKey("Europa League", "INT"), "uefa.europa");
checkEq("H4 Conference League (bare, INT) -> uefa.europa.conf (live bundle name)", fmLgKey("Conference League", "INT"), "uefa.europa.conf");
checkEq("H5 UEFA Europa Conference League (INT) -> uefa.europa.conf", fmLgKey("UEFA Europa Conference League", "INT"), "uefa.europa.conf");
checkEq("H6 Champions League (bare, INT) -> uefa.champions (UCL regression)", fmLgKey("Champions League", "INT"), "uefa.champions");
checkEq("H7 Premier League (EGY) -> egy.1 (unchanged)", fmLgKey("Premier League", "EGY"), "egy.1");
checkEq("H8 Serie A - Championship Round (ECU) stays unmapped (not a covered league)", fmLgKey("Serie A - Championship Round", "ECU"), "");
{
  // live bundle as FotMob serves it today (26 Nov 2026): Europa + Conference bare,
  // Saudi Pro League, Série A, Liga Profesional, plus the variants that must NOT flag
  const bundle = { leagues: [
    { name: "Europa League", ccode: "INT", matches: [] },
    { name: "Conference League", ccode: "INT", matches: [] },
    { name: "Saudi Pro League", ccode: "KSA", matches: [] },
    { name: "Série A", ccode: "BRA", matches: [] },
    { name: "Liga Profesional - Clausura - 8th Finals", ccode: "ARG", matches: [] },
    { name: "AFC Champions League Two - G", ccode: "INT", matches: [] },
    { name: "World Cup U17 - G", ccode: "INT", matches: [] },
    { name: "Premier League 2", ccode: "ENG", matches: [] },
    { name: "League One", ccode: "ENG", matches: [] },
  ] };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const env = makeEnvNoD1();
  const h = await mappingHealth(env);
  checkEq("H9 today's bundle shape -> 0 misses", h.misses, []);
  checkEq("H9b checked = 28 probes", h.checked, 28); // 2026-12-07 (Wave 7 Q-003 G1-F4): was 27, +1 World Cup finals probe
  const t = await mappingHealthTick(env);
  checkEq("H10 mappingHealthTick returns the same (silent on zero misses)", t.misses, []);
  const g = await readGuardLog(env);
  checkBool("H10b zero misses = zero guard lines", g.length === 0, JSON.stringify(g.map((x) => x.what)));
}
{
  // a FotMob rename: "LaLiga" becomes "LaLiga EA Sports" — the live scan must catch it
  const bundle = { leagues: [{ name: "LaLiga EA Sports", ccode: "ESP", matches: [] }] };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const env = makeEnvNoD1();
  const h = await mappingHealth(env);
  checkEq("H11 renamed league (LaLiga EA Sports) -> 1 live-bundle miss", h.misses.length, 1);
  checkEq("H11b miss names the bundle league", h.misses[0]?.name, "LaLiga EA Sports");
  await mappingHealthTick(env);
  const g = await readGuardLog(env);
  checkBool("H12 lg_unmapped guard line written for the miss", g.some((x) => x.what === "lg_unmapped" && String(x.text || "").includes("LaLiga EA Sports")), JSON.stringify(g.map((x) => [x.what, x.text]).slice(-4)));
  checkBool("H12b summary line written", g.some((x) => x.what === "lg_unmapped_summary"), JSON.stringify(g.map((x) => x.what)));
}
globalThis.fetch = realFetch;

// ---------- (I) source-level ----------
console.log("== I. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  checkBool("I1 fixtureTruthDecide defined (pure)", src.includes("function fixtureTruthDecide(det, sc, nowMs)"));
  checkBool("I2 fixtureTruth defined (async wrapper)", src.includes("async function fixtureTruth(env, opts)"));
  checkBool("I3 verifyKoDecide / verifyFeedKo defined", src.includes("function verifyKoDecide(det, sc)") && src.includes("async function verifyFeedKo(env, sc, actor, lgKey)")); // 2026-11-28 (Yanga–MCA follow-up, Opus Fix 6): verifyFeedKo takes a 4th lgKey param, forwarded to fixtureTruth
  checkBool("I4 koDropKey / koDropMark / koDroppedFor KEPT as merged in PR #46 (pair-keyed, 6h, today+yesterday)", src.includes("function koDropKey(day, home, away)") && src.includes("async function koDropMark(env, home, away, day)") && src.includes("async function koDroppedFor(env, sc, day)"));
  checkBool("I5 blocklist + trust helpers defined", src.includes("async function truthBlockWrite(env, { fmId, home, away, day, reason, actor })") && src.includes("async function isBlocked(env, { fmId, home, away, day })") && src.includes("async function trustDec(env, actor, n, reason)") && src.includes("async function trustBump(env, actor)") && src.includes("async function trustReset(env, actor)"));
  checkBool("I6 mappingHealth / mappingHealthTick defined", src.includes("async function mappingHealth(env)") && src.includes("async function mappingHealthTick(env)"));
  checkBool("I7 fmLgKey Europa/Conference bare branches present", src.includes('if (/^Europa League$/i.test(n) && ccode === "INT") return "uefa.europa";') && src.includes('if (/Conference League/i.test(n) && ccode === "INT") return "uefa.europa.conf";'));
  checkBool("I8 dispatcher chains mappingHealthTick after fixturesRun at 06:00", (() => { const seg = src.slice(src.indexOf('if (c === "0 6 * * *"'), src.indexOf('if (c === "0 6 * * *"') + 1500); return seg.indexOf("fixturesRun(env)") !== -1 && seg.indexOf("fixturesRun(env)") < seg.indexOf("mappingHealthTick(env)") && seg.indexOf("mappingHealthTick(env)") < seg.indexOf("phantomAudit(env)"); })()); // 2026-11-27 (P2-3): each 06:00 step is now in its own try/catch (audit order) — the bare chained string is gone, but the order fixtures -> mapping -> phantom is preserved, and each step still runs even if the previous throws
  checkBool("I9 new functions exported", src.includes("fixtureTruthDecide, fixtureTruth, liveTruthFor, koVerdict, mappingHealth, mappingHealthTick") && src.includes("truthBlockKeyFm, truthBlockKeyPair, truthBlockWrite, isBlocked, trustGet, trustDec, trustBump, trustReset")); // 2026-11-29 (Deportivo live-truth fix): liveTruthFor joins the exports — the pin tracks the intentional addition, not a stale list
  const schema = readFileSync(new URL("./d1-schema.sql", import.meta.url), "utf8");
  checkBool("I10 schema has blocked_fixtures + actor_trust + posted_fixtures + phantom_flags", schema.includes("CREATE TABLE IF NOT EXISTS blocked_fixtures") && schema.includes("CREATE TABLE IF NOT EXISTS actor_trust") && schema.includes("CREATE TABLE IF NOT EXISTS posted_fixtures") && schema.includes("CREATE TABLE IF NOT EXISTS phantom_flags"));
  checkBool("I11 posted_fixtures PK is (fm_id, day, kind)", schema.includes("PRIMARY KEY (fm_id, day, kind)"));
}

globalThis.fetch = realFetch;
console.log(`\nfixture-truth: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
