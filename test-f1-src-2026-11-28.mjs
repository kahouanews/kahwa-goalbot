// test-f1-src-2026-11-28.mjs — F1 sources leg (wiring Phase 2, 2026-11-28;
// activation 2026-11-28: flag SRC_F1 ON by default — unset/null = ON, only
// explicit "0"/"false" = OFF; adds f1Tick + live-payload verification).
// Failover jolpica -> openf1 -> espn; standings cached-rare; flag SRC_F1 ON by default.
// Harness pattern: test-yanga-mca-truth-hold-2026-11-28.mjs (import from
// ./worker.js, PASS/FAIL counting, exit 1 on any FAIL, mocked globalThis.fetch
// + in-memory env.STATE). Inline payloads are shaped from the ../verify fixtures
// (jolpica_2026_vegas.json, jolpica_2026_stand.json, openf1_vegas_quali.json,
// openf1_session11424.json, openf1_qatar_quali.json).
// Run: node test-f1-src-2026-11-28.mjs (exit 1 on any FAIL)
import {
  srcF1Results, srcF1Standings, srcF1ParseJolpica, srcF1ParseOpenf1, srcF1ParseEspn,
  SRC_F1_ON, f1Tick, subReset, subCount, guardFlush,
} from "./worker.js";
import { readFileSync, existsSync } from "node:fs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- inline payloads (fixture-shaped) ----------
const JOLPICA_RESULTS = { MRData: { RaceTable: { season: "2026", round: "21", Races: [{ raceName: "Las Vegas Grand Prix", date: "2026-11-22", Results: [
  { position: "1", points: "25", Driver: { givenName: "Max", familyName: "Verstappen" }, Constructor: { name: "Red Bull" }, grid: "1", laps: "50", status: "Finished", Time: { millis: "5259624", time: "1:27:39.624" } },
  { position: "2", points: "18", Driver: { givenName: "Lando", familyName: "Norris" }, Constructor: { name: "McLaren" }, status: "Finished", Time: { millis: "5260263", time: "+0.639" } },
  { position: "3", points: "15", Driver: { givenName: "Oscar", familyName: "Piastri" }, Constructor: { name: "McLaren" }, status: "Finished", Time: { millis: "5261153", time: "+1.529" } },
  { position: "22", points: "0", Driver: { givenName: "Alexander", familyName: "Albon" }, Constructor: { name: "Williams" }, status: "Did not start" },
] }] } } };
const JOLPICA_STANDINGS = { MRData: { StandingsTable: { season: "2026", round: "21", StandingsLists: [{ DriverStandings: [
  { position: "1", points: "402", wins: "9", Driver: { givenName: "Andrea Kimi", familyName: "Antonelli" }, Constructors: [{ name: "Mercedes" }] },
  { position: "2", points: "304", wins: "4", Driver: { givenName: "Max", familyName: "Verstappen" }, Constructors: [{ name: "Red Bull" }] },
] }] } } };
const OPENF1_QUALI = [
  { position: 1, driver_number: 4, number_of_laps: 25, dnf: false, dns: false, dsq: false, duration: [115.473, 111.379, 107.934], gap_to_leader: [2.329, 0.444, 0.0], meeting_key: 1274, session_key: 9854 },
  { position: 2, driver_number: 1, number_of_laps: 24, dnf: false, dns: false, dsq: false, duration: [113.458, 111.593, 108.257], gap_to_leader: [0.314, 0.658, 0.323], meeting_key: 1274, session_key: 9854 },
  { position: 3, driver_number: 55, number_of_laps: 24, dnf: false, dns: false, dsq: false, duration: [114.873, 111.144, 108.296], gap_to_leader: [1.729, 0.209, 0.362], meeting_key: 1274, session_key: 9854 },
  { position: 20, driver_number: 23, number_of_laps: 2, dnf: true, dns: false, dsq: false, duration: [], gap_to_leader: [], meeting_key: 1274, session_key: 9854 },
];
const OPENF1_SESSION = [{ session_key: 11424, session_type: "Qualifying", session_name: "Qualifying", date_start: "2026-11-28T18:00:00+00:00", date_end: "2026-11-28T19:00:00+00:00", meeting_key: 1301, circuit_key: 150, circuit_short_name: "Lusail", country_code: "QAT", country_name: "Qatar", location: "Lusail", gmt_offset: "03:00:00", year: 2026, is_cancelled: false }];
const ESPN_F1 = { events: [
  { id: "704000001", name: "Qatar Grand Prix — Qualifying", date: "2026-11-28T18:00:00Z", status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final" } }, competitions: [{ competitors: [
    { order: 1, athlete: { displayName: "Andrea Kimi Antonelli" }, team: { displayName: "Mercedes" } },
    { order: 2, athlete: { displayName: "Max Verstappen" }, team: { displayName: "Red Bull" } },
  ] }] },
  { id: "704000002", name: "Qatar Grand Prix", date: "2026-11-29T15:00:00Z", status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final" } }, competitions: [{ competitors: [
    { order: 1, athlete: { displayName: "Max Verstappen" }, team: { displayName: "Red Bull" } },
    { order: 2, athlete: { displayName: "Lando Norris" }, team: { displayName: "McLaren" } },
    { order: 3, athlete: { displayName: "Oscar Piastri" }, team: { displayName: "McLaren" } },
  ] }] },
] };

// ---------- mocked network ----------
const mock = { jolpicaResults: "ok", jolpicaStandings: "ok", openf1: "ok", espn: "ok", calls: [] };
const resp = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });
globalThis.fetch = async (url) => {
  const u = String(url);
  mock.calls.push(u);
  if (u.includes("driverStandings.json")) {
    if (mock.jolpicaStandings === "429") return resp(429, {});
    if (mock.jolpicaStandings === "500") return resp(500, {});
    if (mock.jolpicaStandings === "throw") throw new Error("boom");
    return resp(200, JOLPICA_STANDINGS);
  }
  if (u.includes("/results.json")) {
    if (mock.jolpicaResults === "404") return resp(404, {});
    if (mock.jolpicaResults === "empty") return resp(200, { MRData: { RaceTable: { Races: [] } } });
    if (mock.jolpicaResults === "throw") throw new Error("boom");
    return resp(200, JOLPICA_RESULTS);
  }
  if (u.includes("session_result")) {
    if (mock.openf1 === "401") return resp(401, { detail: "Live F1 session in progress. Global API access (including past sessions) is restricted to authenticated users until the session ends." });
    if (mock.openf1 === "empty") return resp(200, { detail: "No results found." });
    if (mock.openf1 === "throw") throw new Error("boom");
    return resp(200, OPENF1_QUALI);
  }
  if (u.includes("/v1/sessions")) return resp(200, OPENF1_SESSION);
  if (u.includes("racing/f1/scoreboard")) {
    if (mock.espn === "500") return resp(500, {});
    if (mock.espn === "empty") return resp(200, { events: [] });
    return resp(200, ESPN_F1);
  }
  return resp(404, {});
};

// ---------- mock env (yanga harness shape) ----------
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
async function guardLines(env) {
  await guardFlush(env);
  const puts = env.captured.filter(([k]) => k === "guard:log");
  const put = puts[puts.length - 1]; // last flush only: the buffer is module-level, earlier tests' lines land in earlier puts
  return put ? JSON.parse(put[1]) : [];
}
const todayStr = () => new Date().toISOString().slice(0, 10);
const resetMock = () => { mock.jolpicaResults = "ok"; mock.jolpicaStandings = "ok"; mock.openf1 = "ok"; mock.espn = "ok"; mock.calls = []; };

// ---------- (0) flag — ACTIVATION: unset/null/"" = ON, only "0"/"false" = OFF ----------
ok("F0 SRC_F1_ON: unset/null/''/'1'/'true' on, '0'/'false' off", SRC_F1_ON({}) === true && SRC_F1_ON({ SRC_F1: undefined }) === true && SRC_F1_ON({ SRC_F1: null }) === true && SRC_F1_ON({ SRC_F1: "" }) === true && SRC_F1_ON({ SRC_F1: "1" }) === true && SRC_F1_ON({ SRC_F1: "true" }) === true && SRC_F1_ON({ SRC_F1: "0" }) === false && SRC_F1_ON({ SRC_F1: "false" }) === false && SRC_F1_ON({ SRC_F1: "FALSE" }) === false);

// ---------- (1) Jolpica results parse (Vegas shape, P1 Verstappen) ----------
{
  const r = srcF1ParseJolpica(JOLPICA_RESULTS);
  ok("P1 Jolpica parse: 4 rows", r.length === 4, JSON.stringify(r.length));
  ok("P2 Jolpica P1 Verstappen / Red Bull / 1:27:39.624 / 25", r[0].pos === 1 && r[0].driver === "Max Verstappen" && r[0].team === "Red Bull" && r[0].time === "1:27:39.624" && r[0].pts === 25, JSON.stringify(r[0]));
  ok("P3 Jolpica P2 gap time kept (+0.639)", r[1].driver === "Lando Norris" && r[1].time === "+0.639" && r[1].pts === 18, JSON.stringify(r[1]));
  ok("P4 Jolpica no-Time row falls back to status, pts 0", r[3].driver === "Alexander Albon" && r[3].time === "Did not start" && r[3].pts === 0, JSON.stringify(r[3]));
  ok("P5 Jolpica parse never throws on garbage", srcF1ParseJolpica(null).length === 0 && srcF1ParseJolpica({}).length === 0 && srcF1ParseJolpica("x").length === 0 && srcF1ParseJolpica({ MRData: { RaceTable: { Races: [] } } }).length === 0);
}

// ---------- (2) OpenF1 parse (Vegas quali shape) ----------
{
  const r = srcF1ParseOpenf1(OPENF1_QUALI);
  ok("Q1 OpenF1 parse: 4 rows, P1 driver '#4'", r.length === 4 && r[0].driver === "#4" && r[0].driver_number === 4, JSON.stringify(r[0]));
  ok("Q2 OpenF1 best lap formatted 1:47.934 (min of Q1/Q2/Q3)", r[0].time === "1:47.934", r[0].time);
  ok("Q3 OpenF1 DNF row time DNF, no points", r[3].time === "DNF" && r[3].pts === null && r[3].team === "", JSON.stringify(r[3]));
  ok("Q4 OpenF1 'No results found.' detail object -> []", srcF1ParseOpenf1({ detail: "No results found." }).length === 0);
  ok("Q5 OpenF1 parse never throws on garbage", srcF1ParseOpenf1(null).length === 0 && srcF1ParseOpenf1({}).length === 0 && srcF1ParseOpenf1("x").length === 0);
}

// ---------- (3) ESPN parse (order + status only) ----------
{
  const r = srcF1ParseEspn(ESPN_F1);
  ok("E1 ESPN parse picks the race (latest final) over quali", r.length === 3 && r[0].driver === "Max Verstappen" && r[0].team === "Red Bull" && r[0].pos === 1, JSON.stringify(r[0]));
  ok("E2 ESPN has no lap times / no points", r[0].pts === null && r[0].time === "Final", JSON.stringify(r[0]));
  ok("E3 ESPN parse never throws on garbage", srcF1ParseEspn(null).length === 0 && srcF1ParseEspn({}).length === 0 && srcF1ParseEspn({ events: [] }).length === 0);
}

// ---------- (4) flag OFF short-circuit (no fetch) ----------
{
  resetMock(); subReset(0);
  const env = fakeEnv(); env.SRC_F1 = "0";
  const a = await srcF1Results(env, "2026", "21", { sessionKey: 9854 });
  const b = await srcF1Standings(env, "2026");
  ok("F1 flag OFF results -> via off, no fetch", a.ok === false && a.via === "off" && a.results.length === 0 && mock.calls.length === 0 && subCount() === 0, JSON.stringify(a) + " calls=" + mock.calls.length);
  ok("F2 flag OFF standings -> via off, no fetch", b.ok === false && b.via === "off" && b.standings.length === 0 && b.cached === false && mock.calls.length === 0, JSON.stringify(b));
}

// ---------- (5) results: Jolpica primary + SUB_N counting ----------
{
  resetMock(); subReset(0);
  const env = fakeEnv();
  const a = await srcF1Results(env, "2026", "21", { sessionKey: 9854 });
  ok("R1 Jolpica primary -> via jolpica, P1 Verstappen", a.ok === true && a.via === "jolpica" && a.results[0].driver === "Max Verstappen", JSON.stringify(a).slice(0, 200));
  ok("R2 one fetch costs exactly SUB_N 1", subCount(env) === 1 && mock.calls.length === 1 && mock.calls[0].includes("api.jolpi.ca"), "SUB_N=" + subCount(env) + " calls=" + mock.calls.join("|"));
}

// ---------- (6) failover order ----------
{
  resetMock(); mock.jolpicaResults = "empty";
  const env = fakeEnv();
  const a = await srcF1Results(env, "2026", "21", { sessionKey: 9854, window: { start: Date.now() + 3600000, end: Date.now() + 7200000 } });
  ok("R3 Jolpica empty -> OpenF1 (window outside) -> via openf1, P1 '#4'", a.ok === true && a.via === "openf1" && a.results[0].driver === "#4" && a.results[0].time === "1:47.934", JSON.stringify(a).slice(0, 200));
}
{
  resetMock(); mock.jolpicaResults = "404"; mock.openf1 = "401";
  const env = fakeEnv();
  const a = await srcF1Results(env, "2026", "21", { sessionKey: 11424, date: "20261129" });
  ok("R4 Jolpica 404 + OpenF1 401 -> ESPN -> via espn, P1 Verstappen", a.ok === true && a.via === "espn" && a.results[0].driver === "Max Verstappen", JSON.stringify(a).slice(0, 200));
}
{
  resetMock(); mock.jolpicaResults = "404"; mock.espn = "500";
  const env = fakeEnv();
  const a = await srcF1Results(env, "2026", "21", {});
  ok("R5 all legs fail (no sessionKey) -> via none, ok false, no throw", a.ok === false && a.via === "none" && a.results.length === 0 && /jolpica/.test(a.reason || "") && /espn/.test(a.reason || ""), JSON.stringify(a));
}

// ---------- (7) OpenF1 live-window short-circuit (no fetch inside window) ----------
{
  resetMock(); mock.jolpicaResults = "404"; mock.espn = "empty";
  const env = fakeEnv();
  const now = Date.now();
  const a = await srcF1Results(env, "2026", "21", { sessionKey: 11424, window: { start: now - 60000, end: now + 60000 } });
  ok("W1 live window -> OpenF1 NOT fetched", !mock.calls.some((u) => u.includes("openf1.org")), mock.calls.join(" | "));
  ok("W2 live window + ESPN empty -> via none, reason names openf1:live_window", a.ok === false && a.via === "none" && /openf1:live_window/.test(a.reason || ""), JSON.stringify(a));
}
{
  resetMock(); mock.jolpicaResults = "404"; mock.openf1 = "401";
  const env = fakeEnv();
  const a = await srcF1Results(env, "2026", "21", { sessionKey: 11424, date: "20261129", window: { start: Date.now() + 3600000, end: Date.now() + 7200000 } });
  ok("W3 OpenF1 401 outside window -> live_window, no throw, failover to ESPN", a.ok === true && a.via === "espn", JSON.stringify(a).slice(0, 200));
}

// ---------- (8) standings cached-rare ----------
{
  resetMock();
  const env = fakeEnv();
  const a = await srcF1Standings(env, "2026");
  ok("S1 standings fresh fetch -> ok, cached false, P1 Antonelli 402/9 wins", a.ok === true && a.via === "jolpica-standings" && a.cached === false && a.standings[0].driver === "Andrea Kimi Antonelli" && a.standings[0].pts === 402 && a.standings[0].wins === 9, JSON.stringify(a).slice(0, 250));
  ok("S2 standings KV written (standings + day, today)", env._store.get("src:f1:standings") === JSON.stringify(a.standings) && env._store.get("src:f1:standings:day") === todayStr(), [...env._store.keys()].join(","));
  const callsAfterFirst = mock.calls.length;
  const b = await srcF1Standings(env, "2026");
  ok("S3 second call same day uses cache, no second fetch", b.ok === true && b.cached === true && b.standings[0].driver === "Andrea Kimi Antonelli" && mock.calls.length === callsAfterFirst, "calls=" + mock.calls.length + " vs " + callsAfterFirst);
}
{
  resetMock(); mock.jolpicaStandings = "429";
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const seeded = [{ pos: 1, driver: "Andrea Kimi Antonelli", pts: 402, wins: 9 }];
  const env = fakeEnv({ "src:f1:standings": JSON.stringify(seeded), "src:f1:standings:day": yesterday });
  await guardFlush(env); // drain earlier tests' buffered lines so S5 sees only this call's lines
  const mark = env.captured.length;
  const a = await srcF1Standings(env, "2026");
  ok("S4 429 with cache -> cached copy, stale true, no throw", a.ok === true && a.cached === true && a.stale === true && a.standings[0].driver === "Andrea Kimi Antonelli", JSON.stringify(a));
  await guardFlush(env);
  const fresh = env.captured.slice(mark).filter(([k]) => k === "guard:log").flatMap(([, v]) => JSON.parse(v));
  ok("S5 no src_f1_fail line when stale cache serves the 429 (silent fallback)", !fresh.some((l) => l.what === "src_f1_fail"), JSON.stringify(fresh.map((l) => l.what)));
}
{
  resetMock(); mock.jolpicaStandings = "429";
  const env = fakeEnv();
  const a = await srcF1Standings(env, "2026");
  ok("S6 429 without cache -> ok false, reason rate_limited, no throw", a.ok === false && a.via === "jolpica-standings" && a.reason === "rate_limited" && a.standings.length === 0, JSON.stringify(a));
  const lines = await guardLines(env);
  ok("S7 429 without cache logs src_f1_fail", lines.some((l) => l.what === "src_f1_fail"), JSON.stringify(lines.map((l) => l.what)));
}
{
  resetMock(); mock.jolpicaStandings = "throw";
  const env = fakeEnv();
  const a = await srcF1Standings(env, "2026");
  ok("S8 standings fetch throw -> ok false, fetch_failed, no throw", a.ok === false && a.reason === "fetch_failed", JSON.stringify(a));
}

async function allGuardLines(env) { // every flushed guard:log line (all puts, not just the last flush)
  await guardFlush(env);
  return env.captured.filter(([k]) => k === "guard:log").flatMap(([, v]) => { try { return JSON.parse(v); } catch { return []; } });
}

// ---------- (9) activation flag — unset fetches, "false" is off ----------
{
  resetMock(); subReset(0);
  const env = fakeEnv(); delete env.SRC_F1;
  const a = await srcF1Results(env, "2026", "21", { sessionKey: 9854 });
  ok("A1 flag UNSET -> results fetch (activation default ON)", a.ok === true && a.via === "jolpica" && mock.calls.length === 1, JSON.stringify(a).slice(0, 150) + " calls=" + mock.calls.length);
}
{
  resetMock();
  const env = fakeEnv(); delete env.SRC_F1;
  const b = await srcF1Standings(env, "2026");
  ok("A2 flag UNSET -> standings fetch (activation default ON)", b.ok === true && b.via === "jolpica-standings" && b.cached === false, JSON.stringify(b).slice(0, 150));
}
{
  resetMock(); subReset(0);
  const env = fakeEnv(); env.SRC_F1 = "false";
  const a = await srcF1Results(env, "2026", "21", {});
  ok("A3 flag 'false' -> off, zero fetches", a.ok === false && a.via === "off" && mock.calls.length === 0 && subCount() === 0, JSON.stringify(a));
}

// ---------- (10) f1Tick ----------
{
  resetMock();
  const env = fakeEnv();
  const s = await f1Tick(env, { season: "2026", round: "21", sessionKey: 9854 });
  ok("T1 f1Tick summary: ok, season/round, via jolpica, results 4, standings 2", s.ok === true && s.season === "2026" && s.round === "21" && s.via === "jolpica" && s.results === 4 && s.standings === 2 && s.standingsCached === false, JSON.stringify(s));
  const lines = await allGuardLines(env);
  ok("T2 f1Tick guard-logs src_f1_tick (via=jolpica, results=4)", lines.some((l) => l.what === "src_f1_tick" && /via=jolpica/.test(l.text || "") && /results=4/.test(l.text || "")), JSON.stringify(lines.map((l) => l.what)));
}
{
  resetMock(); mock.jolpicaResults = "404"; mock.openf1 = "401"; mock.jolpicaStandings = "500";
  const env = fakeEnv();
  const s = await f1Tick(env, { season: "2026", round: "22", sessionKey: 11424, date: "20261129" });
  ok("T3 f1Tick ESPN failover: via espn, results 3 (mock payload)", s.ok === true && s.via === "espn" && s.results === 3, JSON.stringify(s));
}
{
  resetMock(); mock.jolpicaResults = "404"; mock.espn = "500"; mock.jolpicaStandings = "500";
  const env = fakeEnv();
  const s = await f1Tick(env, { season: "2026", round: "22" });
  ok("T4 f1Tick all legs down -> ok false, 0/0, no throw", s.ok === false && s.via === "none" && s.results === 0 && s.standings === 0 && /jolpica/.test(s.reason || ""), JSON.stringify(s));
  const lines = await allGuardLines(env);
  ok("T5 f1Tick all-down still guard-logs src_f1_tick", lines.some((l) => l.what === "src_f1_tick"), JSON.stringify(lines.map((l) => l.what)));
}
{
  resetMock(); mock.jolpicaResults = "throw"; mock.openf1 = "throw"; mock.espn = "500"; mock.jolpicaStandings = "throw";
  const env = fakeEnv();
  let threw = false, s = null;
  try { s = await f1Tick(env, { season: "2026", round: "22" }); } catch { threw = true; }
  ok("T6 f1Tick never throws when every fetch throws", threw === false && s && s.ok === false && s.results === 0 && s.standings === 0, JSON.stringify(s));
}
{
  resetMock(); subReset(0);
  const env = fakeEnv(); env.SRC_F1 = "0";
  const s = await f1Tick(env, { season: "2026", round: "22" });
  ok("T7 f1Tick flag '0' -> via off, 0/0, zero fetches", s.ok === false && s.via === "off" && s.results === 0 && s.standings === 0 && mock.calls.length === 0 && subCount() === 0, JSON.stringify(s) + " calls=" + mock.calls.length);
}

// ---------- (11) round derivation: o.round > KV src:f1:current-round > fallback 23 ----------
// 2026-12-03 (Wave 6 G2-P2-2): fallback moved 22 -> 23 — Qatar (r22) ran
// 29-30 Nov (Jolpica: 22 results, winner Antonelli), so the stale r22
// fallback would re-serve a finished round; Abu Dhabi (r23) runs 6 Dec.
{
  resetMock();
  const env = fakeEnv();
  const s = await f1Tick(env, { season: "2026" }); // no round, no KV -> fallback 23
  ok("D1 f1Tick no round + no KV -> fallback round 23 (Abu Dhabi, Qatar r22 already run)", s.round === "23" && mock.calls.some((u) => u.includes("/2026/23/results.json")), JSON.stringify(s) + " " + mock.calls.join("|"));
}
{
  resetMock();
  const env = fakeEnv({ "src:f1:current-round": "23" });
  const s = await f1Tick(env, { season: "2026" });
  ok("D2 f1Tick KV src:f1:current-round wins over fallback", s.round === "23" && mock.calls.some((u) => u.includes("/2026/23/results.json")), JSON.stringify(s) + " " + mock.calls.join("|"));
}
{
  resetMock();
  const env = fakeEnv({ "src:f1:current-round": "23" });
  const s = await f1Tick(env, { season: "2026", round: "21" });
  ok("D3 f1Tick explicit o.round wins over KV", s.round === "21" && mock.calls.some((u) => u.includes("/2026/21/results.json")), JSON.stringify(s) + " " + mock.calls.join("|"));
}
{
  resetMock();
  const env = fakeEnv();
  const s = await f1Tick(env, { round: "21" });
  ok("D4 f1Tick season defaults to current UTC year", s.season === String(new Date().getUTCFullYear()), JSON.stringify(s));
}

// ---------- (12) srcF1ParseEspn against the LIVE ESPN payload (verify/espn_f1_20261128.json) ----------
{
  const candidates = [
    new URL("./espn_f1_20261128.json", import.meta.url),
    new URL("file:///home/hatch/workspace/kahwa-project/api-football-alternatives-2026-11-28/wiring-activation/verify/espn_f1_20261128.json"),
  ];
  let live = null, used = "";
  for (const u of candidates) { try { const p = decodeURIComponent(u.pathname); if (existsSync(p)) { live = JSON.parse(readFileSync(p, "utf8")); used = p; break; } } catch {} }
  ok("L0 live ESPN payload loads (verify/espn_f1_20261128.json, 1 event)", !!live && Array.isArray(live.events) && live.events.length === 1, used);
  if (live) {
    const ev = live.events[0];
    ok("L1 live payload is the Qatar GP, 2026-11-27T13:30Z, type.name STATUS_FINAL (type.state 'post')", ev && /Qatar/.test(ev.name || "") && ev.date === "2026-11-27T13:30Z" && ev.status && ev.status.type && ev.status.type.name === "STATUS_FINAL" && ev.status.type.state === "post", JSON.stringify({ name: ev && ev.name, date: ev && ev.date, type: ev && ev.status && ev.status.type }));
    const r = srcF1ParseEspn(live);
    ok("L2 live ESPN parse: 22 rows, P1 Kimi Antonelli, order 1", r.length === 22 && r[0].driver === "Kimi Antonelli" && r[0].pos === 1, JSON.stringify(r[0]) + " n=" + r.length);
    ok("L3 live ESPN parse: P2 Russell, P3 Hadjar, P22 Bottas", r[1].driver === "George Russell" && r[2].driver === "Isack Hadjar" && r[21].driver === "Valtteri Bottas" && r[21].pos === 22, JSON.stringify(r.slice(1, 3)) + " " + JSON.stringify(r[21]));
    ok("L4 live ESPN parse: time 'Final', status 'post' (type.state), no lap times, no points, no team in payload", r[0].time === "Final" && r[0].status === "post" && r[0].pts === null && r[0].team === "", JSON.stringify(r[0]));
    ok("L5 live ESPN parse: order preserved 1..22, never throws", r.every((x, i) => x.pos === i + 1) && srcF1ParseEspn(live).length === 22, r.map((x) => x.pos).join(","));
  }
}

console.log(`\nf1-src: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
