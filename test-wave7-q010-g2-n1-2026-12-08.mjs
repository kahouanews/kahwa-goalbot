// test-wave7-q010-g2-n1-2026-12-08.mjs — Wave 7 Q-010 (G2-N1): f1Tick fallback "23" goes stale at season end.
// Fix: the round is DERIVED from the live Jolpica season schedule (day-cached, like the standings leg);
// the hardcoded "23" is a last resort only (schedule unavailable). Season-over = the final round of the
// season whose results are ingested (or the KV sentinel "done"/"season-over"); the summary carries
// seasonOver and the guard-log line carries " season_over".
// Run: node test-wave7-q010-g2-n1-2026-12-08.mjs (exit 1 on any FAIL)
import {
  f1Tick, srcF1Schedule, srcF1ParseJolpicaSchedule, srcF1DeriveRound, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- inline payloads (live Jolpica shapes, trimmed) ----------
// Live 2026-12-07: schedule total 23, last round 23 Abu Dhabi 2026-12-06; 2026/23/results.json total 22.
const SCHEDULE_2026 = { MRData: { total: "23", RaceTable: { season: "2026", Races: [
  { round: "1", raceName: "Australian Grand Prix", date: "2026-03-08" },
  { round: "21", raceName: "Las Vegas Grand Prix", date: "2026-11-22" },
  { round: "22", raceName: "Qatar Grand Prix", date: "2026-11-29" },
  { round: "23", raceName: "Abu Dhabi Grand Prix", date: "2026-12-06" },
] } } };
const SCHEDULE_2027_EMPTY = { MRData: { total: "0", RaceTable: { season: "2027", Races: [] } } };
const resultsRows = (n, winner = "Max Verstappen") => Array.from({ length: n }, (_, i) => ({
  position: String(i + 1), points: i === 0 ? "25" : "0",
  Driver: { givenName: i === 0 ? winner.split(" ")[0] : "D" + (i + 1), familyName: i === 0 ? winner.split(" ")[1] : "Driver" + (i + 1) },
  Constructor: { name: "Team" }, status: "Finished", Time: { time: i === 0 ? "1:30:00.000" : "+" + (i + 1) + ".000" },
}));
const JOLPICA_RESULTS_22 = { MRData: { RaceTable: { season: "2026", round: "22", Races: [{ raceName: "Qatar Grand Prix", date: "2026-11-29", Results: resultsRows(22, "Andrea Kimi Antonelli") }] } } };
const JOLPICA_RESULTS_23 = { MRData: { RaceTable: { season: "2026", round: "23", Races: [{ raceName: "Abu Dhabi Grand Prix", date: "2026-12-06", Results: resultsRows(22, "Max Verstappen") }] } } };
const JOLPICA_RESULTS_21 = { MRData: { RaceTable: { season: "2026", round: "21", Races: [{ raceName: "Las Vegas Grand Prix", date: "2026-11-22", Results: resultsRows(4, "Max Verstappen") }] } } };
const JOLPICA_STANDINGS = { MRData: { StandingsTable: { season: "2026", round: "23", StandingsLists: [{ DriverStandings: [
  { position: "1", points: "402", wins: "9", Driver: { givenName: "Andrea Kimi", familyName: "Antonelli" } },
  { position: "2", points: "304", wins: "4", Driver: { givenName: "Max", familyName: "Verstappen" } },
] }] } } };

// ---------- mocked network ----------
const mock = { schedule: "ok", jolpicaResults: "ok", jolpicaStandings: "ok", calls: [] };
const resp = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });
globalThis.fetch = async (url) => {
  const u = String(url);
  mock.calls.push(u);
  const schedMatch = u.match(/\/f1\/(20\d\d)\.json$/);
  if (schedMatch) {
    if (mock.schedule === "404") return resp(404, {});
    if (mock.schedule === "429") return resp(429, {});
    if (mock.schedule === "throw") throw new Error("boom");
    if (schedMatch[1] === "2027") return resp(200, SCHEDULE_2027_EMPTY);
    return resp(200, SCHEDULE_2026);
  }
  if (u.includes("driverStandings.json")) {
    if (mock.jolpicaStandings === "500") return resp(500, {});
    if (mock.jolpicaStandings === "throw") throw new Error("boom");
    return resp(200, JOLPICA_STANDINGS);
  }
  if (u.includes("/results.json")) {
    if (mock.jolpicaResults === "empty") return resp(200, { MRData: { RaceTable: { Races: [] } } });
    if (mock.jolpicaResults === "404") return resp(404, {});
    if (mock.jolpicaResults === "throw") throw new Error("boom");
    if (u.includes("/23/results.json")) return resp(200, JOLPICA_RESULTS_23);
    if (u.includes("/22/results.json")) return resp(200, JOLPICA_RESULTS_22);
    if (u.includes("/21/results.json")) return resp(200, JOLPICA_RESULTS_21);
    return resp(200, { MRData: { RaceTable: { Races: [] } } });
  }
  if (u.includes("racing/f1/scoreboard")) return resp(200, { events: [] });
  return resp(404, {});
};

// ---------- mock env (test-f1-src shape) ----------
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const captured = [];
  return {
    captured, _store: store, SRC_F1: "1",
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
async function allGuardLines(env) {
  await guardFlush(env);
  return env.captured.filter(([k]) => k === "guard:log").flatMap(([, v]) => { try { return JSON.parse(v); } catch { return []; } });
}
const resetMock = () => { mock.schedule = "ok"; mock.jolpicaResults = "ok"; mock.jolpicaStandings = "ok"; mock.calls = []; };
const schedCalls = () => mock.calls.filter((u) => /\/f1\/20\d\d\.json$/.test(u));
const D = (iso) => Date.parse(iso + "T12:00:00Z");

// ---------- (1) schedule parser ----------
{
  const p = srcF1ParseJolpicaSchedule(SCHEDULE_2026);
  ok("S1 parser: total 23, 4 rounds, sorted, dates kept", p.total === 23 && p.rounds.length === 4 && p.rounds[0].round === 1 && p.rounds[3].round === 23 && p.rounds[3].date === "2026-12-06" && p.rounds[3].name === "Abu Dhabi Grand Prix", JSON.stringify(p));
  ok("S2 parser never throws on garbage", srcF1ParseJolpicaSchedule(null).total === 0 && srcF1ParseJolpicaSchedule({}).rounds.length === 0 && srcF1ParseJolpicaSchedule("x").total === 0 && srcF1ParseJolpicaSchedule(SCHEDULE_2027_EMPTY).total === 0);
  ok("S3 parser drops rounds without a number", srcF1ParseJolpicaSchedule({ MRData: { total: "2", RaceTable: { Races: [{ raceName: "X" }, { round: "2", raceName: "Y", date: "2026-05-01" }] } } }).rounds.length === 1);
}

// ---------- (2) derivation ----------
{
  const sched = srcF1ParseJolpicaSchedule(SCHEDULE_2026);
  ok("D1 derive 2026-11-30 -> r22 Qatar (latest started)", srcF1DeriveRound(sched, D("2026-11-30")).round === 22, JSON.stringify(srcF1DeriveRound(sched, D("2026-11-30"))));
  ok("D2 derive 2026-12-08 -> r23 Abu Dhabi", srcF1DeriveRound(sched, D("2026-12-08")).round === 23);
  ok("D3 derive 2026-02-01 (pre-season) -> r1", srcF1DeriveRound(sched, D("2026-02-01")).round === 1);
  ok("D4 derive race day itself counts as started (2026-12-06 -> r23)", srcF1DeriveRound(sched, D("2026-12-06")).round === 23);
  ok("D5 derive null on empty schedule", srcF1DeriveRound({ total: 0, rounds: [] }, D("2026-12-08")) === null && srcF1DeriveRound(null, D("2026-12-08")) === null);
}

// ---------- (3) mid-season: derived round, NOT season-over ----------
{
  resetMock();
  const env = fakeEnv();
  const s = await f1Tick(env, { now: D("2026-11-30") });
  ok("M1 mid-season 2026-11-30: derived round 22, results 22, seasonOver false", s.season === "2026" && s.round === "22" && s.results === 22 && s.seasonOver === false && s.ok === true, JSON.stringify(s));
  const lines = await allGuardLines(env);
  ok("M2 mid-season guard line has no season_over marker", lines.some((l) => l.what === "src_f1_tick" && /\/r22 /.test(l.text || "") && !/season_over/.test(l.text || "")), JSON.stringify(lines.map((l) => l.text)));
  ok("M3 schedule fetched once (day-cache written)", env._store.get("src:f1:schedule:2026") && JSON.parse(env._store.get("src:f1:schedule:2026")).total === 23 && env._store.get("src:f1:schedule:day:2026") === "2026-11-30", [...env._store.keys()].join(","));
}

// ---------- (4) THE live trigger: final round ingested -> season-over ----------
{
  resetMock();
  const env = fakeEnv();
  const s = await f1Tick(env, { now: D("2026-12-08") });
  ok("F1 season-over 2026-12-08: round 23, results 22, seasonOver TRUE", s.season === "2026" && s.round === "23" && s.results === 22 && s.seasonOver === true && s.ok === true, JSON.stringify(s));
  const lines = await allGuardLines(env);
  ok("F2 season-over guard line carries ' season_over' + results=22", lines.some((l) => l.what === "src_f1_tick" && /\/r23 season_over /.test(l.text || "") && /results=22/.test(l.text || "")), JSON.stringify(lines.map((l) => l.text)));
}

// ---------- (5) KV sentinel ----------
{
  resetMock();
  const env = fakeEnv({ "src:f1:current-round": "done" });
  const s = await f1Tick(env, { now: D("2026-12-08") });
  ok("K1 sentinel 'done' -> seasonOver true, round 23 (from schedule), results still fetched", s.round === "23" && s.results === 22 && s.seasonOver === true, JSON.stringify(s));
}
{
  resetMock();
  const env = fakeEnv({ "src:f1:current-round": "Season-Over" });
  const s = await f1Tick(env, { now: D("2026-11-30") });
  ok("K2 sentinel 'Season-Over' (case-insensitive) -> seasonOver true even mid-season, round = derived 22", s.round === "22" && s.seasonOver === true, JSON.stringify(s));
}

// ---------- (6) KV numeric override: wins, but a mismatch is logged ----------
{
  resetMock();
  const env = fakeEnv({ "src:f1:current-round": "22" });
  const s = await f1Tick(env, { now: D("2026-12-08") });
  ok("K3 KV 22 on Dec 8 wins over derived 23, seasonOver false", s.round === "22" && s.seasonOver === false && s.results === 22, JSON.stringify(s));
  const lines = await allGuardLines(env);
  ok("K4 KV/derived mismatch is guard-logged (visible, not silent)", lines.some((l) => l.what === "src_f1_fail" && /kv round 22 != derived round 23/.test(l.text || "")), JSON.stringify(lines.map((l) => l.text)));
}
{
  resetMock();
  const env = fakeEnv({ "src:f1:current-round": "99" });
  const s = await f1Tick(env, { now: D("2026-12-08") });
  ok("K5 KV 99 out of range (total 23) -> ignored, derived 23, seasonOver true", s.round === "23" && s.seasonOver === true, JSON.stringify(s));
  const lines = await allGuardLines(env);
  ok("K6 out-of-range KV is guard-logged", lines.some((l) => l.what === "src_f1_fail" && /kv round 99 out of range/.test(l.text || "")), JSON.stringify(lines.map((l) => l.text)));
}
{
  resetMock();
  const env = fakeEnv({ "src:f1:current-round": "abc" });
  const s = await f1Tick(env, { now: D("2026-12-08") });
  ok("K7 unparseable KV 'abc' -> ignored, derived 23 (old code fetched /abc/results.json)", s.round === "23" && s.seasonOver === true, JSON.stringify(s));
}

// ---------- (7) year rollover: 2027 calendar unpublished -> previous season ----------
{
  resetMock();
  const env = fakeEnv();
  const s = await f1Tick(env, { now: D("2027-01-01") });
  ok("R1 rollover 2027-01-01: 2027 schedule empty -> reports 2026 r23 as season_over", s.season === "2026" && s.round === "23" && s.results === 22 && s.seasonOver === true, JSON.stringify(s));
  ok("R2 rollover fetched both schedules (2027 empty + 2026)", schedCalls().some((u) => u.includes("/2027.json")) && schedCalls().some((u) => u.includes("/2026.json")), schedCalls().join("|"));
}

// ---------- (8) schedule fetch fails, no cache -> last-resort fallback "23" (old behaviour) ----------
{
  resetMock(); mock.schedule = "404";
  const env = fakeEnv();
  const s = await f1Tick(env, { now: D("2026-12-08") });
  ok("B1 schedule 404, no cache -> fallback round 23, seasonOver false, results still 22", s.round === "23" && s.seasonOver === false && s.results === 22, JSON.stringify(s));
  const lines = await allGuardLines(env);
  ok("B2 schedule failure is guard-logged (src_f1_fail)", lines.some((l) => l.what === "src_f1_fail" && /jolpica schedule 2026 http 404/.test(l.text || "")), JSON.stringify(lines.map((l) => l.text)));
}
{
  resetMock(); mock.schedule = "throw";
  const env = fakeEnv();
  let threw = false, s = null;
  try { s = await f1Tick(env, { now: D("2026-12-08") }); } catch { threw = true; }
  ok("B3 schedule fetch throws -> no throw from f1Tick, fallback 23", threw === false && s && s.round === "23", JSON.stringify(s));
}

// ---------- (9) schedule day-cache: 1 fetch/day, 429 serves stale cache ----------
{
  resetMock();
  const env = fakeEnv();
  await f1Tick(env, { now: D("2026-12-08") });
  const first = schedCalls().length;
  await f1Tick(env, { now: D("2026-12-08") });
  ok("C1 second tick same day: no second schedule fetch", schedCalls().length === first && first === 1, "calls=" + schedCalls().length);
  await f1Tick(env, { now: D("2026-12-09") });
  ok("C2 next day: schedule re-fetched once", schedCalls().length === 2, "calls=" + schedCalls().length);
}
{
  resetMock(); mock.schedule = "429";
  const yesterday = "2026-12-07";
  const seeded = { total: 23, rounds: [{ round: 1, date: "2026-03-08", name: "Australian Grand Prix" }, { round: 23, date: "2026-12-06", name: "Abu Dhabi Grand Prix" }] };
  const env = fakeEnv({ "src:f1:schedule:2026": JSON.stringify(seeded), "src:f1:schedule:day:2026": yesterday });
  const a = await srcF1Schedule(env, "2026", { now: D("2026-12-08") });
  ok("C3 429 with stale cache -> cached schedule, stale true", a.ok === true && a.cached === true && a.stale === true && a.total === 23, JSON.stringify(a));
}
{
  resetMock();
  const env = fakeEnv({ "src:f1:schedule:2026": "{corrupt", "src:f1:schedule:day:2026": "2026-12-08" });
  const a = await srcF1Schedule(env, "2026", { now: D("2026-12-08") });
  ok("C4 corrupt cached schedule -> refetched, not trusted", a.ok === true && a.cached === false && a.total === 23, JSON.stringify(a));
}

// ---------- (10) pre-season + o.round ----------
{
  resetMock();
  const env = fakeEnv();
  const s = await f1Tick(env, { now: D("2026-02-01") });
  ok("P1 pre-season 2026-02-01 -> round 1 (first round), seasonOver false", s.round === "1" && s.seasonOver === false, JSON.stringify(s));
}
{
  resetMock();
  const env = fakeEnv();
  const s = await f1Tick(env, { now: D("2026-12-08"), round: "21" });
  ok("P2 explicit o.round 21 wins, no schedule fetch at all", s.round === "21" && schedCalls().length === 0, JSON.stringify(s) + " schedCalls=" + schedCalls().length);
}

// ---------- (11) cancelled final round (documented residual): results never arrive ----------
// No signal declares the season over on its own (max 2026 inter-round gap is 35 days live,
// so no age-out threshold is safe); the sentinel is the escape hatch, and the new calendar
// moves derivation on. The tick must keep reporting the round as current with results=0.
{
  resetMock(); mock.jolpicaResults = "empty";
  const env = fakeEnv();
  const s = await f1Tick(env, { now: D("2026-12-08") });
  ok("X1 cancelled final round: results 0, seasonOver FALSE (no false season-over claim)", s.round === "23" && s.results === 0 && s.seasonOver === false && /jolpica:empty/.test(s.reason || ""), JSON.stringify(s));
}
{
  resetMock(); mock.jolpicaResults = "empty";
  const env = fakeEnv({ "src:f1:current-round": "season-over" });
  const s = await f1Tick(env, { now: D("2026-12-08") });
  ok("X2 same scenario + sentinel -> seasonOver true (escape hatch works)", s.round === "23" && s.seasonOver === true, JSON.stringify(s));
}

console.log(`\nq010-g2-n1: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
