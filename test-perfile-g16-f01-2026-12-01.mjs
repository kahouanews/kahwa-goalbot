// test-perfile-g16-f01-2026-12-01.mjs — goalbot g16-F01 (phase 2, slice g04).
// fotmobScorersByTeams took the FIRST match in ANY league whose team pair
// matched (either orientation) and returned that fixture's scorers (or null)
// immediately. It never checked the league, never checked the match
// status/kickoff, never detected ambiguity, and never tried a second
// candidate. A same-pair twin (league + cup, senior + reserve/U21 with
// identical names, or the same pair on adjacent days) attaches the WRONG
// fixture's scorers — or, if the twin's goals have not landed, returns null
// and the caller retries a fixture that can never satisfy the count gate.
// Fix: the same team-pair resolver discipline the file itself already applies
// to lineups (fmFindByTeams) — league-filtered via sc.league, unique-fixture
// lookup, ambiguous/absent fails closed — with a legacy team-only fallback
// when the league key is wrong (a mapping gap must never lose scorers).
// All network is stubbed (FotMob day bundles + matchDetails); no live fetch.
// Run: node test-perfile-g16-f01-2026-12-01.mjs (exit 1 on any FAIL)
// Base: goalbot main 911a0d54 (live worker.js sha256 9d9550b0…).
import { fotmobScorersByTeams } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name + (extra ? " " + extra : "")); } };

// ---------- stubbed FotMob ----------
let scenario = null; // { leagues: [...], details: { [id]: det } }
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) {
    return { ok: true, status: 200, json: async () => ({ leagues: scenario.leagues }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    const det = scenario.details[id];
    if (!det) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => det };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};
const freshEnv = () => ({ STATE: { get: async () => null, put: async () => {}, delete: async () => {} } });
// NOTE: a FRESH env per scenario — fmBundleCached/fmDetails memoise per
// invocation on env (__fmBundle/__fmDetails), so reusing one env would serve
// scenario 1's bundle to every later scenario.
const match = (id, home, away) => ({ id, home: { name: home }, away: { name: away }, status: { utcTime: new Date().toISOString(), started: true, ongoing: false, finished: true } });
const detFor = (home, away, goals) => ({
  header: { teams: [{ name: home }, { name: away }], status: { finished: true, utcTime: new Date().toISOString() } },
  content: { matchFacts: { events: { events: goals.map(([min, isHome, name]) => ({ type: "Goal", time: String(min), overloadTime: 0, isHome, player: { name } })) } } },
});

// ---------- 1. League/cup twin: the cup twin is listed FIRST, the EPL fixture second ----------
// Old code takes the first same-teams match in ANY league -> cup scorers (10').
// Fixed code filters by league (sc.league "Premier League" -> eng.1) -> EPL scorers (23').
{
  scenario = {
    leagues: [
      { name: "FA Cup", ccode: "ENG", matches: [match(9001, "Arsenal", "Chelsea")] },
      { name: "Premier League", ccode: "ENG", matches: [match(9002, "Arsenal", "Chelsea")] },
    ],
    details: {
      9001: detFor("Arsenal", "Chelsea", [[10, true, "Cupman"]]),
      9002: detFor("Arsenal", "Chelsea", [[23, true, "Saka"]]),
    },
  };
  const fb = await fotmobScorersByTeams(freshEnv(), { home: "Arsenal", away: "Chelsea", hs: "1", as: "0", league: "Premier League" });
  check("league/cup twin: EPL fixture chosen, not the cup twin", fb !== null && fb.blk.includes("23'") && !fb.blk.includes("10'"), fb ? fb.blk : "null");
  check("league/cup twin: goal lands on sc.home", fb !== null && fb.home.length === 1 && fb.away.length === 0, JSON.stringify(fb));
}

// ---------- 2. Same-league ambiguity: two same-teams fixtures in the SAME league -> null ----------
// Old code returns the first one's scorers (a guess). Fixed code fails closed.
{
  scenario = {
    leagues: [
      { name: "Premier League", ccode: "ENG", matches: [match(9011, "Arsenal", "Chelsea"), match(9012, "Arsenal", "Chelsea")] },
    ],
    details: {
      9011: detFor("Arsenal", "Chelsea", [[23, true, "Saka"]]),
      9012: detFor("Arsenal", "Chelsea", [[45, true, "Odegaard"]]),
    },
  };
  const fb = await fotmobScorersByTeams(freshEnv(), { home: "Arsenal", away: "Chelsea", hs: "1", as: "0", league: "Premier League" });
  check("same-league twin: ambiguous -> null (fail closed, never guesses)", fb === null, JSON.stringify(fb));
}

// ---------- 3. Friendly (unmapped league): legacy team-only behaviour preserved ----------
{
  scenario = {
    leagues: [
      { name: "International Friendly", ccode: "INT", matches: [match(9021, "Malaysia", "Yemen")] },
    ],
    details: { 9021: detFor("Malaysia", "Yemen", [[6, true, "Chin"]]) },
  };
  const fb = await fotmobScorersByTeams(freshEnv(), { home: "Malaysia", away: "Yemen", hs: "1", as: "0", league: "International Friendly" });
  check("friendly (no league key): legacy first-match still returns scorers", fb !== null && fb.blk.includes("6'"), fb ? fb.blk : "null");
}

// ---------- 4. Mapping-gap fallback: bare "Ligue 1" maps to fra.1, but the fixture is ALG ----------
// fmFindByTeams reports league_mismatch; the legacy scan still finds it.
// (Without the fallback the Algerian league would lose all FotMob scorers.)
{
  scenario = {
    leagues: [
      { name: "Ligue 1", ccode: "ALG", matches: [match(9031, "MC Alger", "JS Kabylie")] },
    ],
    details: { 9031: detFor("MC Alger", "JS Kabylie", [[33, true, "Belaid"]]) },
  };
  const fb = await fotmobScorersByTeams(freshEnv(), { home: "MC Alger", away: "JS Kabylie", hs: "1", as: "0", league: "Ligue 1" });
  check("mapping gap (ALG Ligue 1 vs fra.1): fallback still returns scorers", fb !== null && fb.blk.includes("33'"), fb ? fb.blk : "null");
}

// ---------- 5. Saudi slug fix: ESPN "ksa.1" must map to the bot key "sau.1" ----------
// The King's Cup twin is listed first; without the ksa.1->sau.1 fix the league
// filter matches nothing and the legacy fallback would take the cup twin.
{
  scenario = {
    leagues: [
      { name: "King's Cup", ccode: "KSA", matches: [match(9041, "Al Hilal", "Al Nassr")] },
      { name: "Saudi Pro League", ccode: "KSA", matches: [match(9042, "Al Hilal", "Al Nassr")] },
    ],
    details: {
      9041: detFor("Al Hilal", "Al Nassr", [[10, true, "Cupman"]]),
      9042: detFor("Al Hilal", "Al Nassr", [[55, true, "Mitrovic"]]),
    },
  };
  const fb = await fotmobScorersByTeams(freshEnv(), { home: "Al Hilal", away: "Al Nassr", hs: "1", as: "0", league: "Saudi Pro League" });
  check("Saudi: league fixture chosen, not the cup twin (ksa.1->sau.1)", fb !== null && fb.blk.includes("55'") && !fb.blk.includes("10'"), fb ? fb.blk : "null");
}

// ---------- 6. Regression: single fixture, mapped league -> scorers (as before) ----------
{
  scenario = {
    leagues: [
      { name: "La Liga", ccode: "ESP", matches: [match(9051, "Real Madrid", "Barcelona")] },
    ],
    details: { 9051: detFor("Real Madrid", "Barcelona", [[30, true, "Mbappe"], [60, false, "Yamal"]]) },
  };
  const fb = await fotmobScorersByTeams(freshEnv(), { home: "Real Madrid", away: "Barcelona", hs: "1", as: "1", league: "La Liga" });
  check("single fixture: scorers returned, both sides", fb !== null && fb.home.length === 1 && fb.away.length === 1 && fb.blk.includes("30'") && fb.blk.includes("60'"), fb ? fb.blk : "null");
}

// ---------- 7. No match anywhere -> null (unchanged) ----------
{
  scenario = {
    leagues: [
      { name: "Premier League", ccode: "ENG", matches: [match(9061, "Liverpool", "Man City")] },
    ],
    details: { 9061: detFor("Liverpool", "Man City", [[12, true, "Salah"]]) },
  };
  const fb = await fotmobScorersByTeams(freshEnv(), { home: "Arsenal", away: "Chelsea", hs: "1", as: "0", league: "Premier League" });
  check("no same-teams fixture anywhere -> null", fb === null, JSON.stringify(fb));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
