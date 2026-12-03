// Wave 6 P2 — G4: G4-02 manualFtTick not-started hold (FT only); G4-03 NBA
// dayCap throw; G4-04 unguarded STATE in cupDay/fixturesRun (+ cupRun__0,
// bracketRun__0, lineupRun__0 by the same guard pattern); G4-05 srcHbParse365
// statusGroup; G4-07 sweep overflow counters.
// Run against pristine main 6136a11c: the fix checks FAIL, pins PASS.
import * as W from "./worker.js";
const { manualFtTick, nbaSummaryTick, nbaGameTick, cupDay, fixturesRun, srcHbParse365, mustCoverTick, getGuardBuf, resetGuardBuf } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

function makeMapEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => {
      const v = store.has(k) ? store.get(k) : null;
      return t === "json" && v != null ? JSON.parse(v) : v;
    },
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const realFetch = globalThis.fetch;
const today = new Date().toISOString().slice(0, 10);

// ---------- G4-02: not-started holds FT only; a goal proceeds (STEP 7) ----------
{
  const env = makeMapEnv({ ENABLED: "true" });
  const entries = [
    { key: "g1", kind: "goal", round: "F", home: "Arsenal", away: "Chelsea", hs: 1, as: 0, player: "Saka", min: 23, team: "Arsenal", comp: "Premier League", date: today, fmId: "999" },
    { key: "f1", kind: "ft", round: "F", status: "FT", home: "Arsenal", away: "Chelsea", hs: 1, as: 0, comp: "Premier League", date: today, fmId: "999" },
  ];
  await env.STATE.put("manual:ft", JSON.stringify(entries));
  globalThis.fetch = async (url) => {
    if (String(url).includes("matchDetails")) {
      return { ok: true, json: async () => ({ header: { status: { started: false, finished: false, utcTime: "2026-12-04T20:00:00Z" }, teams: [{ name: "Arsenal", score: null }, { name: "Chelsea", score: null }] }, content: {} }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const out = await manualFtTick(env, true);
  globalThis.fetch = realFetch;
  const goal = out.find((o) => o.key === "g1");
  const ft = out.find((o) => o.key === "f1");
  check("G4-02 not-started goal proceeds (no truth_not_started)", goal && goal.skip !== "truth_not_started", JSON.stringify(goal));
  check("G4-02 pin: not-started FT still held", ft && ft.skip === "truth_not_started", JSON.stringify(ft));
}

// ---------- G4-03: dayCap throw must not kill the NBA tick ----------
const nbaGame = { id: "1", date: "2026-12-02T01:00:00Z", status: { type: { state: "post", name: "STATUS_FINAL", completed: true } }, competitions: [{ competitors: [
  { homeAway: "home", team: { displayName: "Boston Celtics", id: "2" }, score: "112", leaders: [{ name: "points", leaders: [{ athlete: { displayName: "Jayson Tatum" }, value: 32 }] }] },
  { homeAway: "away", team: { displayName: "Los Angeles Lakers", id: "13" }, score: "105", leaders: [{ name: "points", leaders: [{ athlete: { displayName: "LeBron James" }, value: 28 }] }] },
] }] };
function pdayThrowingEnv() {
  const env = makeMapEnv({ ENABLED: "true" });
  const rawGet = env.STATE.get;
  env.STATE.get = async (k, t) => {
    if (String(k).startsWith("pday:")) throw new Error("kv down");
    const v = await rawGet(k);
    return t === "json" && v != null ? JSON.parse(v) : v;
  };
  return env;
}
{
  const env = pdayThrowingEnv();
  globalThis.fetch = async (url) => {
    if (String(url).includes("basketball/nba/scoreboard")) return { ok: true, json: async () => ({ events: [nbaGame] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let out = null, err = null;
  try { out = await nbaSummaryTick(env, { day: "20261202" }); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G4-03 nbaSummaryTick survives a dayCap throw", err === null && Array.isArray(out), String(err && err.message));
  check("G4-03 nbaSummaryTick reports skip cap + releases the claim", Array.isArray(out) && out.some((o) => o.skip === "cap") && (await env.STATE.get("nba:summary:20261202")) === null, JSON.stringify(out));
}
{
  const env = pdayThrowingEnv();
  const game = JSON.parse(JSON.stringify(nbaGame)); game.date = "2026-12-04T01:00:00Z";
  globalThis.fetch = async (url) => {
    if (String(url).includes("basketball/nba/scoreboard")) return { ok: true, json: async () => ({ events: [game] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let out = null, err = null;
  try { out = await nbaGameTick(env, { day: "20261204" }); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G4-03 nbaGameTick survives a dayCap throw", err === null && Array.isArray(out), String(err && err.message));
  check("G4-03 nbaGameTick reports skip cap + releases the claim", Array.isArray(out) && out.some((o) => o.skip === "cap") && (await env.STATE.get("nba:ft:1")) === null, JSON.stringify(out));
}

// ---------- G4-04: unguarded STATE in cupDay / fixturesRun ----------
{
  const env = makeMapEnv({ ENABLED: "true", FIXTURES_CARD: "true" });
  env.STATE.put = async (k, v) => {
    if (String(k).startsWith("fx:")) throw new Error("kv down");
    env._store.set(k, String(v));
  };
  const fx = { id: "e1", date: today + "T19:00:00Z", status: { type: { state: "pre", name: "STATUS_SCHEDULED" } }, competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Arsenal" } },
    { homeAway: "away", team: { displayName: "Chelsea" } },
  ] }] };
  globalThis.fetch = async (url) => {
    if (String(url).includes("espn.com")) return { ok: true, json: async () => ({ events: [fx] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let out = null, err = null;
  resetGuardBuf();
  try { out = await fixturesRun(env, false); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G4-04 fixturesRun survives a failing fx: seal write", err === null && Array.isArray(out), String(err && err.message));
  // NOTE (2026-12-03): guardLog buffers in GUARD_BUF until kvFlush — it
  // never writes a "guard:" key to the store inside fixturesRun, so the
  // store-keys check this proof first carried is unsatisfiable. The correct
  // observable is the exported getGuardBuf() hook (as the G3/G5 proofs use).
  check("G4-04 fixturesRun guard-logs the seal failure (fx_seal_fail)", getGuardBuf().some((l) => l.what === "fx_seal_fail"), JSON.stringify(getGuardBuf().map((l) => l.what)));
}
{
  const env = makeMapEnv();
  env.STATE.put = async (k, v) => {
    if (String(k).startsWith("cup:")) throw new Error("kv down");
    env._store.set(k, String(v));
  };
  const ev = { id: "c1", date: today + "T19:00:00Z", status: { type: { state: "post", name: "STATUS_FINAL" } }, season: { slug: "final" }, competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Arsenal", id: "1" }, score: "2", winner: true },
    { homeAway: "away", team: { displayName: "Chelsea", id: "2" }, score: "1", winner: false },
  ], notes: [] }] };
  globalThis.fetch = async (url) => {
    if (String(url).includes("espn.com")) return { ok: true, json: async () => ({ events: [ev] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let out = null, err = null;
  try { out = await cupDay(env, "eng.1", today.replace(/-/g, "")); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G4-04 cupDay survives a failing cache write", err === null && Array.isArray(out) && out.length === 1, String(err && err.message) + " " + JSON.stringify(out));
}

// ---------- G4-05: 365Scores handball statusGroup enum ----------
{
  const mk = (sg) => ({ games: [{ id: 1, statusGroup: sg, statusText: sg === 2 ? "لم تبدأ" : sg === 3 ? "الشوط الثاني" : "انتهت", startTime: "2026-12-04T18:00:00Z", homeCompetitor: { name: "Paris", score: sg === 4 ? 30 : null }, awayCompetitor: { name: "Kiel", score: sg === 4 ? 28 : null }, competitionId: 1 }] });
  check("G4-05 sg 2 (not started) parses as pre", srcHbParse365(mk(2))[0].st === "pre", JSON.stringify(srcHbParse365(mk(2))[0]));
  check("G4-05 sg 3 parses as in (live)", srcHbParse365(mk(3))[0].st === "in", JSON.stringify(srcHbParse365(mk(3))[0]));
  check("G4-05 sg 4 parses as post", srcHbParse365(mk(4))[0].st === "post", JSON.stringify(srcHbParse365(mk(4))[0]));
  check("G4-05 sg 1 parses as pre", srcHbParse365(mk(1))[0].st === "pre", JSON.stringify(srcHbParse365(mk(1))[0]));
}

// ---------- G4-07: sweep overflow counters use claimHeld, not blind STATE.get ----------
{
  const env = makeMapEnv({ ENABLED: "true" });
  const dayKey = "mcday:" + today.replace(/-/g, "");
  await env.STATE.put(dayKey, JSON.stringify([{ espnId: "e999", fmId: "999", home: "Arsenal", away: "Chelsea", lg: "eng.1" }]));
  const rawGet = env.STATE.get;
  env.STATE.get = async (k, t) => {
    if (String(k).startsWith("mcgoal:") || String(k).startsWith("mcred:")) throw new Error("kv down");
    const v = await rawGet(k);
    return t === "json" && v != null ? JSON.parse(v) : v;
  };
  const det = {
    header: { status: { finished: true, started: true, utcTime: today + "T11:00:00Z" }, teams: [{ name: "Arsenal", score: 4 }, { name: "Chelsea", score: 3 }] },
    content: { matchFacts: { events: { events: [
      { type: "Goal", time: 10, isHome: true, player: { name: "Saka" } },
      { type: "Goal", time: 25, isHome: false, player: { name: "Palmer" } },
      { type: "Goal", time: 40, isHome: true, player: { name: "Rice" } },
      { type: "Goal", time: 70, isHome: false, player: { name: "Jackson" } },
    ] } } },
  };
  globalThis.fetch = async (url) => {
    if (String(url).includes("matchDetails")) return { ok: true, json: async () => det };
    return { ok: true, json: async () => ({}) };
  };
  let out = null, err = null;
  try { out = await mustCoverTick(env, true); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G4-07 mustCoverTick dry run completes", err === null && Array.isArray(out), String(err && err.message));
  const cap = Array.isArray(out) ? out.find((o) => o.skip === "sweep_cap" && o.kind === "goal") : null;
  check("G4-07 sweep overflow counts the capped 4th goal (dropped 1) despite unreadable markers", !!cap && cap.dropped === 1, JSON.stringify(cap || out));
}

console.log(`\nG4-P2: ${pass} pass / ${fail} fail`);
if (fail) process.exitCode = 1;
