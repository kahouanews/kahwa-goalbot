// test-handball-src-2026-11-28.mjs — Handball sources leg (Phase 2 wiring, 28 Nov 2026).
//
// PRIMARY 365Scores sport 5 (EHF CL 542 / Asobal 536 / HBL 540 / WC 644),
// ALT1 IHF verifier only, ALT2 TheSportsDB schedule/ID map only.
// Payloads below are shaped from ../verify/s365_hand_ehf542.json,
// ../verify/s365_hand_wc644.json and the Phase 1 probe shapes.
// Run: node test-handball-src-2026-11-28.mjs (exit 1 on any FAIL)
import {
  srcHandballDay, srcHbVerifyIhf, srcHbParse365, srcHbParseTsdb,
  srcHbFetch365, srcHbFetchTsdb, SRC_HANDBALL_ON, handballTick, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- inline payloads shaped from the verify fixtures ----------
// EHF 542 shape: statusGroup 4 = Final, 3 = live, 2 = scheduled, 1 = scheduled; gameTime = minutes.
// 2026-12-03 (Wave 6 G4-05): the old "2 = live" was wrong — live data 3 Dec 13:13 UTC shows every sg-2 game
// with statusText "لم تبدأ" (not started) and a future startTime; the live game below is sg 3.
const S365_EHF = {
  lastUpdateId: 5841568316, ttl: 300,
  competitions: [{ id: 542, name: "Champions League" }],
  games: [
    { id: 4896669, sportId: 5, competitionId: 542, startTime: "2026-11-25T17:45:00+00:00", statusGroup: 4, statusText: "Final", gameTime: 60.0,
      homeCompetitor: { id: 17880, name: "Dinamo Bucuresti", score: 25.0 }, awayCompetitor: { id: 8090, name: "Kielce", score: 32.0 } },
    { id: 4896670, sportId: 5, competitionId: 542, startTime: "2026-11-25T19:45:00+00:00", statusGroup: 3, statusText: "Live", gameTime: 37.0,
      homeCompetitor: { id: 8063, name: "SC Magdeburg", score: 19.0 }, awayCompetitor: { id: 17697, name: "Sporting Cp", score: 17.0 } },
    { id: 4896674, sportId: 5, competitionId: 542, startTime: "2026-11-26T17:45:00+00:00", statusGroup: 1, statusText: "Not Started", gameTime: 0.0,
      homeCompetitor: { id: 8125, name: "Veszprem" }, awayCompetitor: { id: 8148, name: "AaB Handbold" } },
    { id: 9990001, sportId: 5, competitionId: 999, startTime: "2026-11-25T18:00:00+00:00", statusGroup: 4, statusText: "Final", gameTime: 60.0,
      homeCompetitor: { id: 1, name: "Other Comp Home", score: 10.0 }, awayCompetitor: { id: 2, name: "Other Comp Away", score: 9.0 } },
  ],
};
const S365_EMPTY = { lastUpdateId: 1, ttl: 300, competitions: [{ id: 644, name: "World Handball Championship" }], games: [] }; // comp 644: no fixtures yet (Jan 2027)
const TSDB_LEAGUES = { countries: [
  { idLeague: "5001", strLeague: "EHF Champions League", strSport: "Handball" },
  { idLeague: "5002", strLeague: "German Handball Bundesliga", strSport: "Handball" },
  { idLeague: "5003", strLeague: "Liga ASOBAL", strSport: "Handball" },
  { idLeague: "6001", strLeague: "English Premier League", strSport: "Soccer" }, // must be ignored (not handball)
] };
const TSDB_EVENTS = { events: [
  // Scores present in the raw payload on purpose: the parser must NEVER read them (schedule only).
  { idEvent: "9001", idLeague: "5001", strLeague: "EHF Champions League", strHomeTeam: "THW Kiel", strAwayTeam: "Barca", dateEvent: "2026-11-28", strTime: "18:45:00", intHomeScore: "31", intAwayScore: "29" },
  { idEvent: "9002", idLeague: "5001", strLeague: "EHF Champions League", strHomeTeam: "Aalborg", strAwayTeam: "Veszprem", dateEvent: "2026-11-29", strTime: "17:00:00", intHomeScore: null, intAwayScore: null },
] };
const IHF_HTML = "<!doctype html><html><head><title>IHF</title></head><body>International Handball Federation</body></html>";

// ---------- mocked network (scenario-driven) ----------
const scenario = { s365: "ok", ihf: "ok", tsdbLeagues: "ok", tsdbEvents: "ok" }; // ok | empty | fail500 | throw | down429
const fetched = [];
function mockFetch(url) {
  const u = String(url);
  fetched.push(u);
  if (u.includes("365scores.com")) {
    if (scenario.s365 === "empty") return { ok: true, status: 200, json: async () => S365_EMPTY };
    if (scenario.s365 === "fail500") return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
    if (scenario.s365 === "throw") throw new Error("network down");
    return { ok: true, status: 200, json: async () => S365_EHF };
  }
  if (u.includes("ihf.info")) {
    if (scenario.ihf === "down") return { ok: false, status: 503, text: async () => "" };
    if (scenario.ihf === "throw") throw new Error("network down");
    return { ok: true, status: 200, text: async () => IHF_HTML };
  }
  if (u.includes("search_all_leagues.php")) {
    if (scenario.tsdbLeagues === "down429") return { ok: false, status: 429, json: async () => ({}), text: async () => "" };
    return { ok: true, status: 200, json: async () => TSDB_LEAGUES };
  }
  if (u.includes("eventsnextleague.php")) {
    if (scenario.tsdbEvents === "down429") return { ok: false, status: 429, json: async () => ({}), text: async () => "" };
    return { ok: true, status: 200, json: async () => TSDB_EVENTS };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
}
globalThis.fetch = mockFetch;

// ---------- mock env (same shape as the Yanga–MCA harness) ----------
function fakeEnv(extra = {}) {
  const store = new Map();
  return {
    SRC_HANDBALL: "1",
    ...extra,
    _store: store,
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); }, // activation tests: lets guardFlush persist the src_hb_tick line to guard:log
      delete: async (k) => { store.delete(k); },
    },
  };
}
const resetScenario = (s = {}) => { Object.assign(scenario, { s365: "ok", ihf: "ok", tsdbLeagues: "ok", tsdbEvents: "ok" }, s); fetched.length = 0; };

// ---------- (1) 365 parse — EHF 542 shape ----------
{
  const games = srcHbParse365(S365_EHF);
  ok("P1 365 parse returns all 4 games", games.length === 4, JSON.stringify(games.length));
  const g = games.find((x) => x.id === "s365:4896669");
  ok("P2 final game normalized (25-32, post, lg 542)", !!g && g.home === "Dinamo Bucuresti" && g.away === "Kielce" && g.hs === 25 && g.as === 32 && g.st === "post" && g.min === null && g.ko === "2026-11-25T17:45:00+00:00" && g.lg === 542, JSON.stringify(g));
  const live = games.find((x) => x.id === "s365:4896670");
  ok("P3 live game keeps minute (in, 37')", !!live && live.st === "in" && live.min === 37 && live.hs === 19 && live.as === 17, JSON.stringify(live));
  const pre = games.find((x) => x.id === "s365:4896674");
  ok("P4 scheduled game has null scores (pre)", !!pre && pre.st === "pre" && pre.hs === null && pre.as === null && pre.min === null, JSON.stringify(pre));
  ok("P5 parsers never throw on garbage", JSON.stringify(srcHbParse365(null)) === "[]" && JSON.stringify(srcHbParse365({})) === "[]" && JSON.stringify(srcHbParse365("x")) === "[]" && JSON.stringify(srcHbParseTsdb(null)) === "[]" && JSON.stringify(srcHbParseTsdb({ events: null })) === "[]", "");
}

// ---------- (2) flag OFF short-circuit (no fetch at all) ----------
{
  resetScenario();
  const env = fakeEnv({ SRC_HANDBALL: "0" });
  const out = await srcHandballDay(env, "20261128");
  ok("F1 flag OFF returns ok:false via:off games:[]", out.ok === false && out.via === "off" && Array.isArray(out.games) && out.games.length === 0, JSON.stringify(out));
  ok("F2 flag OFF fetches nothing", fetched.length === 0, fetched.join(","));
  ok("F3 SRC_HANDBALL_ON true for unset/1, false for 0/false (activation 2026-11-28: default ON)", SRC_HANDBALL_ON({}) === true && SRC_HANDBALL_ON({ SRC_HANDBALL: "0" }) === false && SRC_HANDBALL_ON({ SRC_HANDBALL: "false" }) === false && SRC_HANDBALL_ON({ SRC_HANDBALL: "1" }) === true, "");
}

// ---------- (3) PRIMARY happy path + KV cache ----------
{
  resetScenario();
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261128");
  ok("H1 PRIMARY returns via:365scores with 3 in-scope games (comp 999 filtered out)", out.ok === true && out.via === "365scores" && out.games.length === 3, JSON.stringify(out));
  ok("H2 no failover fetch on PRIMARY hit (no ihf/tsdb calls)", !fetched.some((u) => u.includes("ihf.info") || u.includes("thesportsdb.com")), fetched.join(","));
  ok("H3 365 payload cached in KV (TTL 300)", env._store.has("src:hb:365:current"), [...env._store.keys()].join(","));
  fetched.length = 0;
  const out2 = await srcHandballDay(env, "20261128");
  ok("H4 second call reuses KV cache (no new 365 fetch)", out2.via === "365scores" && out2.games.length === 3 && !fetched.some((u) => u.includes("365scores.com")), fetched.join(","));
  const cached = await srcHbFetch365(env);
  ok("H5 srcHbFetch365 returns cached JSON without fetching", !!cached && Array.isArray(cached.games) && cached.games.length === 4 && fetched.length === 0, fetched.join(","));
}

// ---------- (4) EMPTY-LIST RULE — comp 644 has no fixtures yet ----------
// Empty PRIMARY + no TSDB game for the day (20261130) is the comp-644 shape:
// { ok:true, via:"tsdb", games:[], reason:"no_games_today" } — no post, no
// error, no throw. G4-06: a clean empty day is via tsdb, never via none.
{
  resetScenario({ s365: "empty" });
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261130");
  ok("E1 empty everywhere on an off-day -> ok:true via:tsdb games:[] reason:no_games_today", out.ok === true && out.via === "tsdb" && Array.isArray(out.games) && out.games.length === 0 && out.reason === "no_games_today", JSON.stringify(out));
  // Same empty PRIMARY, but TSDB has a game for the day -> failover still works.
  resetScenario({ s365: "empty" });
  const env2 = fakeEnv();
  const out2 = await srcHandballDay(env2, "20261128");
  ok("E2 empty PRIMARY + TSDB game for the day -> via:tsdb (failover on empty)", out2.ok === true && out2.via === "tsdb" && out2.games.length === 1, JSON.stringify(out2));
  ok("E3 srcHbParse365(empty comp-644 payload) is []", srcHbParse365(S365_EMPTY).length === 0, "");
}

// ---------- (5) IHF verifier returns status/bytes, parses no scores ----------
{
  resetScenario();
  const env = fakeEnv();
  const v = await srcHbVerifyIhf(env);
  ok("I1 IHF verifier returns ok/status/bytes", v.ok === true && v.status === 200 && v.bytes === IHF_HTML.length, JSON.stringify(v));
  resetScenario({ ihf: "down" });
  const v2 = await srcHbVerifyIhf(env);
  ok("I2 IHF down returns ok:false with status (never throws)", v2.ok === false && v2.status === 503 && v2.bytes === 0, JSON.stringify(v2));
}

// ---------- (6) TSDB schedule-only (scores in payload are ignored) ----------
// G4-06: srcHbFetchTsdb returns the typed { ok, games, reason } result.
{
  resetScenario();
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  const games = r.games;
  ok("T1 TSDB returns only the 20261128 game (day filter) as {ok:true, games}", r.ok === true && games.length === 1 && games[0].id === "tsdb:9001", JSON.stringify(r));
  ok("T2 TSDB game is schedule-only (hs/as null despite scores in payload, st pre)", games[0].hs === null && games[0].as === null && games[0].st === "pre" && games[0].min === null && games[0].home === "THW Kiel" && games[0].away === "Barca" && games[0].ko === "2026-11-28T18:45:00Z", JSON.stringify(games[0]));
  ok("T3 TSDB league list cached (24h) + events cached", env._store.has("src:hb:tsdb:leagues") && env._store.has("src:hb:tsdb:ev:5001"), [...env._store.keys()].join(","));
  const leagues = JSON.parse(env._store.get("src:hb:tsdb:leagues"));
  ok("T4 soccer league excluded from handball league list", leagues.length === 3 && leagues.every((l) => l.id !== "6001"), JSON.stringify(leagues));
}

// ---------- (7) failover order: PRIMARY -> IHF verify -> TSDB ----------
{
  resetScenario({ s365: "fail500" });
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261128");
  ok("O1 PRIMARY 500 -> failover yields TSDB games via:tsdb", out.ok === true && out.via === "tsdb" && out.games.length === 1 && out.games[0].id === "tsdb:9001", JSON.stringify(out));
  const i365 = fetched.findIndex((u) => u.includes("365scores.com"));
  const iIhf = fetched.findIndex((u) => u.includes("ihf.info"));
  const iTsdb = fetched.findIndex((u) => u.includes("thesportsdb.com"));
  ok("O2 fetch order is 365 -> ihf -> tsdb", i365 >= 0 && iIhf > i365 && iTsdb > iIhf, fetched.join(" | "));
  // PRIMARY throws (network) -> same failover
  resetScenario({ s365: "throw" });
  const env2 = fakeEnv();
  const out2 = await srcHandballDay(env2, "20261128");
  ok("O3 PRIMARY throw -> failover still yields TSDB (never throws)", out2.ok === true && out2.via === "tsdb" && out2.games.length === 1, JSON.stringify(out2));
  // IHF down -> TSDB is STILL tried, via tsdb (G4-06: the IHF verifier never gates TSDB)
  resetScenario({ s365: "fail500", ihf: "down" });
  const env3 = fakeEnv();
  const out3 = await srcHandballDay(env3, "20261128");
  ok("O4 IHF down -> via:tsdb, TSDB fetched and games returned", out3.ok === true && out3.via === "tsdb" && out3.games.length === 1 && out3.games[0].id === "tsdb:9001" && fetched.some((u) => u.includes("thesportsdb.com")), JSON.stringify(out3) + " | " + fetched.join(","));
}

// ---------- (8) a 429 on TSDB never throws ----------
{
  resetScenario({ tsdbLeagues: "down429" });
  const env = fakeEnv();
  let threw = false, r = null;
  try { r = await srcHbFetchTsdb(env, "20261128"); } catch { threw = true; }
  ok("R1 429 on TSDB leagues -> {ok:false, games:[]} without throwing", !threw && !!r && r.ok === false && Array.isArray(r.games) && r.games.length === 0, JSON.stringify(r));
  resetScenario({ tsdbEvents: "down429" });
  const env2 = fakeEnv();
  let threw2 = false, r2 = null;
  try { r2 = await srcHbFetchTsdb(env2, "20261128"); } catch { threw2 = true; }
  ok("R2 429 on TSDB events -> {ok:false, games:[]} without throwing", !threw2 && !!r2 && r2.ok === false && Array.isArray(r2.games) && r2.games.length === 0, JSON.stringify(r2));
  // 429 inside the full entry path: PRIMARY empty, IHF up, TSDB 429 -> ok:false via:tsdb_error, no throw
  resetScenario({ s365: "empty", tsdbEvents: "down429" });
  const env3 = fakeEnv();
  let threw3 = false, out3 = null;
  try { out3 = await srcHandballDay(env3, "20261128"); } catch { threw3 = true; }
  ok("R3 entry with TSDB 429 -> ok:false via:tsdb_error games:[] (no throw)", !threw3 && out3.ok === false && out3.via === "tsdb_error" && out3.games.length === 0, JSON.stringify(out3));
}

// ---------- (9) ACTIVATION (2026-11-28): flag default ON + handballTick ----------
// Flag flip: UNSET/null means ON (no new Worker var); only "0"/"false" = OFF.
// handballTick: fetch-only summary { ok, via, games, live, final, ymd } +
// one guardLog line "src_hb_tick"; posts nothing, claims nothing, never throws.
{
  // A1 flag UNSET -> leg fetches (default ON)
  resetScenario();
  const env = fakeEnv({ SRC_HANDBALL: undefined });
  const out = await srcHandballDay(env, "20261128");
  ok("A1 flag UNSET -> leg ON (fetches, via:365scores, 3 games)", out.ok === true && out.via === "365scores" && out.games.length === 3 && fetched.some((u) => u.includes("365scores.com")), JSON.stringify(out) + " | " + fetched.join(","));
  ok("A1b SRC_HANDBALL_ON({}) === true (unset is ON)", SRC_HANDBALL_ON({}) === true, "");
  // A2 flag "false" -> off, zero fetches (same as "0")
  resetScenario();
  const env2 = fakeEnv({ SRC_HANDBALL: "false" });
  const out2 = await srcHandballDay(env2, "20261128");
  ok("A2 flag \"false\" -> ok:false via:off, zero fetches", out2.ok === false && out2.via === "off" && out2.games.length === 0 && fetched.length === 0, JSON.stringify(out2) + " | " + fetched.join(","));
  // A3 handballTick returns the summary + guard-logs src_hb_tick
  resetScenario();
  const env3 = fakeEnv();
  await guardFlush(env3); // drain earlier sections' buffered guard lines first
  env3._store.delete("guard:log");
  const tick = await handballTick(env3, { ymd: "20261128" });
  ok("A3 tick returns summary {ok, via, games, live, final, ymd}", tick.ok === true && tick.via === "365scores" && tick.games === 3 && tick.live === 1 && tick.final === 1 && tick.ymd === "20261128", JSON.stringify(tick));
  await guardFlush(env3);
  const logLines = JSON.parse(env3._store.get("guard:log") || "[]");
  const tickLine = logLines.find((l) => l.what === "src_hb_tick");
  ok("A3b tick guard-logs one src_hb_tick line (via/games/live/final)", !!tickLine && tickLine.text === "via=365scores games=3 live=1 final=1" && Array.isArray(tickLine.issues) && tickLine.issues.includes("handball"), JSON.stringify(tickLine));
  // A3c tick derives today's Algiers day itself (12:00Z 28 Nov = 13:00 Algiers -> 20261128)
  resetScenario();
  const env3c = fakeEnv();
  const tick3c = await handballTick(env3c, { now: Date.parse("2026-11-28T12:00:00Z") });
  ok("A3c tick with {now} derives Algiers ymd 20261128 via t2ymdDZ", tick3c.ymd === "20261128" && tick3c.ok === true && tick3c.via === "365scores" && tick3c.games === 3, JSON.stringify(tick3c));
  // A3d tick with flag "0" -> ok:false via:off, zero fetches, still guard-logged
  resetScenario();
  const env3d = fakeEnv({ SRC_HANDBALL: "0" });
  const tick3d = await handballTick(env3d, { ymd: "20261128" });
  ok("A3d tick with flag \"0\" -> {ok:false, via:off, games:0}, zero fetches", tick3d.ok === false && tick3d.via === "off" && tick3d.games === 0 && tick3d.live === 0 && tick3d.final === 0 && fetched.length === 0, JSON.stringify(tick3d) + " | " + fetched.join(","));
  // A4 tick never throws: (a) 365 + IHF down, TSDB up -> the tick returns the
  // TSDB games (G4-06: the IHF gate no longer suppresses a working TSDB day),
  // (b) null env -> ok:false via:error summary
  resetScenario({ s365: "throw", ihf: "throw" });
  const env4 = fakeEnv();
  let threw4 = false, tick4 = null;
  try { tick4 = await handballTick(env4, { ymd: "20261128" }); } catch { threw4 = true; }
  ok("A4a 365 + IHF down, TSDB up -> tick returns a summary, no throw (via:tsdb, games:1)", !threw4 && !!tick4 && tick4.ok === true && tick4.via === "tsdb" && tick4.games === 1, JSON.stringify(tick4));
  let threw4b = false, tick4b = null;
  try { tick4b = await handballTick(fakeEnv(), { now: {} }); } catch { threw4b = true; } // invalid now -> t2ymdDZ throws inside the tick -> caught, ok:false summary
  ok("A4b invalid now -> tick returns {ok:false, via:error, games:0}, no throw", !threw4b && !!tick4b && tick4b.ok === false && tick4b.via === "error" && tick4b.games === 0, JSON.stringify(tick4b));
  resetScenario();
  let threw4c = false, tick4c = null;
  try { tick4c = await handballTick(null, { ymd: "20261128" }); } catch { threw4c = true; } // null env: flag helper is null-safe, leg catches its own STATE errors
  ok("A4c null env -> tick still returns a summary, no throw", !threw4c && !!tick4c && tick4c.ok === true && tick4c.via === "365scores" && tick4c.games === 3, JSON.stringify(tick4c));
  // A5 empty comp-644 list -> tick ok with games 0 (leg games:[] per E1, via:tsdb)
  resetScenario({ s365: "empty" });
  const env5 = fakeEnv();
  const tick5 = await handballTick(env5, { ymd: "20261130" });
  ok("A5 empty comp-644 list -> tick {ok:true, via:tsdb, games:0}", tick5.ok === true && tick5.via === "tsdb" && tick5.games === 0 && tick5.live === 0 && tick5.final === 0, JSON.stringify(tick5));
  const out5 = await srcHandballDay(env5, "20261130");
  ok("A5b leg itself returns {ok:true, via:tsdb, games:[]} on the empty day", out5.ok === true && out5.via === "tsdb" && Array.isArray(out5.games) && out5.games.length === 0, JSON.stringify(out5));
}

console.log(`\nhandball-src: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
