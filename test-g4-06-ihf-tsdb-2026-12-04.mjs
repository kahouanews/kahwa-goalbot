// test-g4-06-ihf-tsdb-2026-12-04.mjs — G4-06 trio verdict apply (4 Dec 2026).
//
// Wave 6 G4-06 (P2): srcHandballDay gated the TSDB leg on the IHF verifier
// (when ihf.ok was false, TSDB was never tried) and its outer catch returned
// ok:true — a failure reported as a successful empty result.
// Trio verdict (Opus 5.5 + GPT-6.2 + Fable 5.2, 3/3, comparison §4):
// - TSDB runs ALWAYS, regardless of IHF state (365Scores first, TSDB ALT2).
// - IHF is verifier-only: logged once as src_hb_verify_warn, never src_hb_fail.
// - srcHbFetchTsdb returns a TYPED result { ok, games, reason }:
//   ok:true  = leg completed its fetch (games may be [] — clean empty day);
//   ok:false = no schedule data could be fetched at all (via:"tsdb_error").
// - Clean empty is { ok:true, via:"tsdb", games:[], reason:"no_games_today" }.
// - Outer catch is { ok:false, via:"error", error:"srcHandballDay failed: …" }.
// - via:"none" NEVER appears in any srcHandballDay result.
// Run: node test-g4-06-ihf-tsdb-2026-12-04.mjs (exit 1 on any FAIL)
import { readFileSync } from "node:fs";
import {
  srcHandballDay, srcHbVerifyIhf, srcHbFetchTsdb, handballTick, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- inline payloads (same shapes as test-handball-src-2026-11-28) ----------
const S365_EHF = {
  lastUpdateId: 5841568316, ttl: 300,
  competitions: [{ id: 542, name: "Champions League" }],
  games: [
    { id: 4896669, sportId: 5, competitionId: 542, startTime: "2026-11-25T17:45:00+00:00", statusGroup: 4, statusText: "Final", gameTime: 60.0,
      homeCompetitor: { id: 17880, name: "Dinamo Bucuresti", score: 25.0 }, awayCompetitor: { id: 8090, name: "Kielce", score: 32.0 } },
  ],
};
const S365_EMPTY = { lastUpdateId: 1, ttl: 300, competitions: [{ id: 644, name: "World Handball Championship" }], games: [] };
const TSDB_LEAGUES = { countries: [
  { idLeague: "5001", strLeague: "EHF Champions League", strSport: "Handball" },
  { idLeague: "5002", strLeague: "German Handball Bundesliga", strSport: "Handball" },
  { idLeague: "5003", strLeague: "Liga ASOBAL", strSport: "Handball" },
  { idLeague: "6001", strLeague: "English Premier League", strSport: "Soccer" },
] };
const TSDB_EVENTS = { events: [
  { idEvent: "9001", idLeague: "5001", strLeague: "EHF Champions League", strHomeTeam: "THW Kiel", strAwayTeam: "Barca", dateEvent: "2026-11-28", strTime: "18:45:00", intHomeScore: "31", intAwayScore: "29" },
  { idEvent: "9002", idLeague: "5001", strLeague: "EHF Champions League", strHomeTeam: "Aalborg", strAwayTeam: "Veszprem", dateEvent: "2026-11-29", strTime: "17:00:00", intHomeScore: null, intAwayScore: null },
] };
const TSDB_EVENTS_NULL = { events: null }; // TSDB's real "no events" shape
const IHF_HTML = "<!doctype html><html><head><title>IHF</title></head><body>International Handball Federation</body></html>";

// ---------- mocked network (scenario-driven) ----------
// s365: ok | empty | fail500 | throw
// ihf: ok | down (503) | throw
// tsdbLeagues: ok | down429 | fail500 | throw | malformed (200, wrong shape)
// tsdbEvents: ok | down429 | fail500 | throw | malformed (events wrong type) | empty ({events:null}) | partial429 (only league 5002 429s)
const scenario = { s365: "ok", ihf: "ok", tsdbLeagues: "ok", tsdbEvents: "ok" };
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
    if (scenario.tsdbLeagues === "fail500") return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
    if (scenario.tsdbLeagues === "throw") throw new Error("network down");
    if (scenario.tsdbLeagues === "malformed") return { ok: true, status: 200, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => TSDB_LEAGUES };
  }
  if (u.includes("eventsnextleague.php")) {
    if (scenario.tsdbEvents === "down429") return { ok: false, status: 429, json: async () => ({}), text: async () => "" };
    if (scenario.tsdbEvents === "fail500") return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
    if (scenario.tsdbEvents === "throw") throw new Error("network down");
    if (scenario.tsdbEvents === "malformed") return { ok: true, status: 200, json: async () => ({ events: "nope" }) };
    if (scenario.tsdbEvents === "empty") return { ok: true, status: 200, json: async () => TSDB_EVENTS_NULL };
    if (scenario.tsdbEvents === "partial429" && u.includes("id=5002")) return { ok: false, status: 429, json: async () => ({}), text: async () => "" };
    return { ok: true, status: 200, json: async () => TSDB_EVENTS };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
}
globalThis.fetch = mockFetch;

// ---------- mock env (same shape as the handball-src harness) ----------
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
      putBatched: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const resetScenario = (s = {}) => { Object.assign(scenario, { s365: "ok", ihf: "ok", tsdbLeagues: "ok", tsdbEvents: "ok" }, s); fetched.length = 0; };
async function guardLines(env) {
  await guardFlush(env);
  return JSON.parse(env._store.get("guard:log") || "[]");
}

// ---------- (1) typed srcHbFetchTsdb ----------
{
  resetScenario();
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T1 TSDB ok returns {ok:true, games:[1]} (typed result)", r.ok === true && Array.isArray(r.games) && r.games.length === 1 && r.games[0].id === "tsdb:9001", JSON.stringify(r));
}
{
  resetScenario({ tsdbLeagues: "down429" });
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T2 TSDB leagues 429 -> {ok:false, games:[], reason tsdb_error}", r.ok === false && Array.isArray(r.games) && r.games.length === 0 && typeof r.reason === "string" && r.reason.startsWith("tsdb_error:"), JSON.stringify(r));
}
{
  resetScenario({ tsdbLeagues: "fail500" });
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T3 TSDB leagues 500 -> {ok:false, reason tsdb_error}", r.ok === false && r.games.length === 0 && typeof r.reason === "string" && r.reason.includes("500"), JSON.stringify(r));
}
{
  resetScenario({ tsdbLeagues: "throw" });
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T4 TSDB leagues throw -> {ok:false, reason tsdb_error} (never throws)", r.ok === false && r.games.length === 0 && typeof r.reason === "string" && r.reason.startsWith("tsdb_error:"), JSON.stringify(r));
}
{
  resetScenario({ tsdbLeagues: "malformed" });
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T5 TSDB leagues malformed (200, wrong shape) -> {ok:false} (shape change surfaces as failure, never silent empty)", r.ok === false && r.games.length === 0 && typeof r.reason === "string" && r.reason.startsWith("tsdb_error:"), JSON.stringify(r));
}
{
  resetScenario({ tsdbEvents: "down429" });
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T6 TSDB events 429 on every league -> {ok:false}", r.ok === false && r.games.length === 0 && typeof r.reason === "string" && r.reason.startsWith("tsdb_error:"), JSON.stringify(r));
}
{
  resetScenario({ tsdbEvents: "malformed" });
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T7 TSDB events malformed (events wrong type) -> {ok:false}", r.ok === false && r.games.length === 0 && typeof r.reason === "string" && r.reason.startsWith("tsdb_error:"), JSON.stringify(r));
}
{
  resetScenario({ tsdbEvents: "empty" });
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T8 TSDB events {events:null} -> {ok:true, games:[]} (clean empty: fetch succeeded, zero games)", r.ok === true && Array.isArray(r.games) && r.games.length === 0, JSON.stringify(r));
}
{
  resetScenario({ tsdbEvents: "partial429" });
  const env = fakeEnv();
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T9a partial failure (one league 429, others ok) + games found -> {ok:true, games:[1]}", r.ok === true && r.games.length === 1 && r.games[0].id === "tsdb:9001", JSON.stringify(r));
  resetScenario({ tsdbEvents: "partial429" });
  const env2 = fakeEnv();
  const r2 = await srcHbFetchTsdb(env2, "20261130");
  ok("T9b partial failure + zero games anywhere -> {ok:true, games:[]} (a valid league answered: clean empty, not failure)", r2.ok === true && r2.games.length === 0, JSON.stringify(r2));
}
{
  // KV-cached leagues: the leagues fetch would throw, but the cache hit skips it.
  resetScenario({ tsdbLeagues: "throw" });
  const env = fakeEnv();
  env._store.set("src:hb:tsdb:leagues", JSON.stringify([
    { id: "5001", name: "EHF Champions League" },
    { id: "5002", name: "German Handball Bundesliga" },
    { id: "5003", name: "Liga ASOBAL" },
  ]));
  const r = await srcHbFetchTsdb(env, "20261128");
  ok("T10 cached leagues survive a leagues-fetch throw -> {ok:true, games:[1]}", r.ok === true && r.games.length === 1 && !fetched.some((u) => u.includes("search_all_leagues.php")), JSON.stringify(r) + " | " + fetched.join(","));
}

// ---------- (2) srcHandballDay return contract ----------
// D1 is THE regression proof: old code returns {ok:true, via:"none", games:[]}
// on this fixture (IHF down blocked TSDB); new code returns the TSDB games.
{
  resetScenario({ s365: "fail500", ihf: "down" });
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261128");
  ok("D1 REGRESSION IHF down + TSDB up -> {ok:true, via:tsdb, games:[1]} (TSDB tried despite IHF down)", out.ok === true && out.via === "tsdb" && out.games.length === 1 && out.games[0].id === "tsdb:9001", JSON.stringify(out));
  ok("D1b IHF down annotates verify:ihf_down + verify_status 503", out.verify === "ihf_down" && out.verify_status === 503, JSON.stringify(out));
  ok("D1c TSDB was actually fetched (not skipped)", fetched.some((u) => u.includes("thesportsdb.com")), fetched.join(","));
}
{
  resetScenario({ s365: "empty", ihf: "down" });
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261130");
  ok("D2 IHF down + TSDB clean empty -> {ok:true, via:tsdb, games:[], reason:no_games_today}", out.ok === true && out.via === "tsdb" && out.games.length === 0 && out.reason === "no_games_today" && out.verify === "ihf_down" && out.verify_status === 503, JSON.stringify(out));
}
{
  resetScenario({ s365: "empty" });
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261128");
  ok("D3 IHF up + TSDB up -> {ok:true, via:tsdb, games:[1], verify:ihf_ok}", out.ok === true && out.via === "tsdb" && out.games.length === 1 && out.verify === "ihf_ok" && out.verify_status === 200, JSON.stringify(out));
}
{
  resetScenario({ s365: "empty" });
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261130");
  ok("D4 IHF up + TSDB clean empty -> {ok:true, via:tsdb, games:[], reason:no_games_today}", out.ok === true && out.via === "tsdb" && out.games.length === 0 && out.reason === "no_games_today" && out.verify === "ihf_ok", JSON.stringify(out));
}
{
  resetScenario({ s365: "empty", tsdbLeagues: "fail500" });
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261128");
  ok("D5 TSDB down (leagues 500), IHF up -> {ok:false, via:tsdb_error} (never ok:true)", out.ok === false && out.via === "tsdb_error" && out.games.length === 0 && typeof out.reason === "string" && out.reason.startsWith("tsdb_error:"), JSON.stringify(out));
}
{
  resetScenario({ s365: "fail500", ihf: "down", tsdbLeagues: "fail500" });
  const env = fakeEnv();
  const out = await srcHandballDay(env, "20261128");
  ok("D6 both down (365 500 + IHF 503 + TSDB 500) -> {ok:false, via:tsdb_error}", out.ok === false && out.via === "tsdb_error" && out.games.length === 0 && out.verify === "ihf_down" && out.verify_status === 503, JSON.stringify(out));
  const lines = await guardLines(env);
  ok("D6b both-down logs BOTH the verifier warning and the source failure", lines.some((l) => l.what === "src_hb_verify_warn" && /IHF verifier down status=503/.test(l.text)) && lines.some((l) => l.what === "src_hb_fail" && /source=tsdb/.test(l.text)), JSON.stringify(lines.map((l) => l.what + ":" + l.text)));
  ok("D6c no src_hb_fail line ever mentions IHF (verifier failures are warnings, not source failures)", !lines.some((l) => l.what === "src_hb_fail" && /IHF/i.test(l.text)), JSON.stringify(lines.map((l) => l.what + ":" + l.text)));
}
{
  // D7 — outer catch: all helpers are never-throw by contract, so the catch is
  // unreachable via public inputs; pin its exact bytes statically instead.
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("async function srcHandballDay"), src.indexOf("export { srcHandballDay"));
  const catchBlock = fn.slice(fn.indexOf("} catch (e) {"));
  ok("D7 outer catch returns {ok:false, via:error} (static pin: helpers never throw, catch unreachable via inputs)", catchBlock.includes("ok: false") && catchBlock.includes('via: "error"') && catchBlock.includes("srcHandballDay failed"), catchBlock.slice(0, 400));
  ok("D7b outer catch never returns ok:true", !/return\s*{\s*ok:\s*true/.test(catchBlock), catchBlock.slice(0, 400));
}
{
  // D8 — via:"none" must not appear anywhere in srcHandballDay's body.
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("async function srcHandballDay"), src.indexOf("export { srcHandballDay"));
  ok('D8 via:"none" never appears in srcHandballDay', !fn.includes('via: "none"') && !fn.includes("via:'none'"), fn.slice(0, 200));
  ok("D8b no IHF gate remains (no branch where ihf.ok===false skips TSDB)", !/if\s*\(\s*ihf\s*&&\s*ihf\.ok\s*\)/.test(fn), fn.slice(0, 1200));
}

// ---------- (3) handballTick logging: three distinguishable outcomes ----------
{
  resetScenario({ s365: "empty", ihf: "down" });
  const env = fakeEnv();
  await guardFlush(env);
  env._store.delete("guard:log");
  const tick = await handballTick(env, { ymd: "20261128" });
  ok("K1 tick IHF down + TSDB games -> {ok:true, via:tsdb, games:1}", tick.ok === true && tick.via === "tsdb" && tick.games === 1, JSON.stringify(tick));
  const lines = await guardLines(env);
  const tickLine = lines.find((l) => l.what === "src_hb_tick");
  ok("K1b tick logs success line with no reason suffix", !!tickLine && tickLine.text === "via=tsdb games=1 live=0 final=0", JSON.stringify(tickLine));
  const warn = lines.find((l) => l.what === "src_hb_verify_warn");
  ok("K1c tick logs exactly one verifier warning (never src_hb_fail for IHF)", !!warn && warn.text === "IHF verifier down status=503; continuing with TSDB" && lines.filter((l) => l.what === "src_hb_verify_warn").length === 1, JSON.stringify(lines.map((l) => l.what + ":" + l.text)));
}
{
  resetScenario({ s365: "empty", tsdbLeagues: "fail500" });
  const env = fakeEnv();
  await guardFlush(env);
  env._store.delete("guard:log");
  const tick = await handballTick(env, { ymd: "20261128" });
  ok("K2 tick TSDB down -> {ok:false, via:tsdb_error, games:0, reason verbatim}", tick.ok === false && tick.via === "tsdb_error" && tick.games === 0 && typeof tick.reason === "string" && tick.reason.startsWith("tsdb_error:"), JSON.stringify(tick));
  const lines = await guardLines(env);
  const tickLine = lines.find((l) => l.what === "src_hb_tick");
  ok("K2b tick logs failure line carrying the reason verbatim (not a normal empty line)", !!tickLine && tickLine.text.includes("via=tsdb_error games=0") && tickLine.text.includes("reason=tsdb_error:"), JSON.stringify(tickLine));
}
{
  resetScenario({ s365: "empty" });
  const env = fakeEnv();
  await guardFlush(env);
  env._store.delete("guard:log");
  const tick = await handballTick(env, { ymd: "20261130" });
  ok("K3 tick clean empty day -> {ok:true, via:tsdb, games:0} (not an error)", tick.ok === true && tick.via === "tsdb" && tick.games === 0, JSON.stringify(tick));
  const lines = await guardLines(env);
  const tickLine = lines.find((l) => l.what === "src_hb_tick");
  ok("K3b tick logs a normal empty line (no reason suffix)", !!tickLine && tickLine.text === "via=tsdb games=0 live=0 final=0", JSON.stringify(tickLine));
}

console.log(`\ng4-06-ihf-tsdb: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
