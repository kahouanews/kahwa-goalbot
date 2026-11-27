// test-luna-g5-p1-9-league-filter.mjs — Luna N-P1-9: the team-only FotMob
// lookup scanned EVERY league and took the first match with the same two
// team keys — a league/cup twin (or an adjacent-date fixture) could attach
// another fixture's XI. The fix passes the canonical league key into
// fmLineupsByTeams / fmLineupType / fmUnavailableNames, filters with the
// FotMob league mapping (fmLgKey), and requires a UNIQUE fixture match
// (dedupe by FotMob match id across the ±1-day window); ambiguous matches
// fail closed.
import { fmFindByTeams, fmLineupsByTeams, fmLineupType, fmUnavailableNames } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
const DAY = ymdOf(Date.now());
const KO = new Date(Date.now() + 3600000).toISOString();
const starters = (prefix) => Array.from({ length: 11 }, (_, i) => ({
  name: `${prefix} Player ${i + 1}`, shirtNumber: String(i + 1), usualPlayingPositionId: [0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3][i],
}));
const lineupDet = (home, away, type = "standard") => ({ content: { lineup: { lineupType: type,
  homeTeam: { name: home, formation: "4-3-3", starters: starters("Home"), unavailable: [] },
  awayTeam: { name: away, formation: "4-4-2", starters: starters("Away"), unavailable: [] } } } });

// Scenario bundles. The SAME bundle is served for every date (like the
// existing lineup mocks) — so the resolver must dedupe one fixture that
// surfaces in several day bundles, while two DIFFERENT ids are ambiguous.
let bundle = null, dets = {};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, json: async () => bundle };
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    const d = dets[id];
    return d ? { ok: true, json: async () => d } : { ok: false, status: 404, json: async () => ({}) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};
const match = (id, home, away, league) => ({ id, home: { name: home }, away: { name: away },
  status: { utcTime: KO, started: false, finished: false } });
const leagueBundle = (leagues) => ({ leagues: leagues.map(([name, ccode, matches]) => ({ name, ccode, matches })) });

// (1) League/cup twin: the SAME pair plays a UEL tie (id 1001) and a
// domestic cup tie (id 2002) in the window. wantKey=uefa.europa must pick
// the UEL fixture; wantKey="" keeps the old first-match behaviour.
{
  bundle = leagueBundle([
    ["Europa League", "INT", [match(1001, "Torreense", "Celtic")]],
    ["Cup", "POR", [match(2002, "Torreense", "Celtic")]],
  ]);
  dets = { 1001: lineupDet("Torreense", "Celtic"), 2002: lineupDet("Torreense", "Celtic") };
  const r = await fmFindByTeams({}, "Torreense", "Celtic", DAY, "uefa.europa");
  check("N-P1-9 league filter picks the UEL fixture, not the cup twin", r.mid === "1001" && r.ambiguous === false, JSON.stringify(r));
  const ro = await fmLineupsByTeams({}, "Torreense", "Celtic", DAY, "uefa.europa");
  check("fmLineupsByTeams with league key returns the XI", ro.length === 2 && ro.every((x) => x.xi.length === 11));
  const t = await fmLineupType({}, "Torreense", "Celtic", DAY, "uefa.europa");
  check("fmLineupType with league key reads standard", t === "standard", String(t));
  const un = await fmUnavailableNames({}, "Torreense", "Celtic", DAY, "uefa.europa");
  check("fmUnavailableNames with league key resolves (empty set)", !!un && un.size === 0, JSON.stringify(un && [...un]));
}

// (2) Wrong league only: the pair exists ONLY in the cup — a uefa.europa
// lookup must NOT attach the cup fixture's XI.
{
  bundle = leagueBundle([["Cup", "POR", [match(2002, "Torreense", "Celtic")]]]);
  dets = { 2002: lineupDet("Torreense", "Celtic") };
  const r = await fmFindByTeams({}, "Torreense", "Celtic", DAY, "uefa.europa");
  check("N-P1-9 pair only in the wrong league -> no match (fail closed)", r.mid === null && r.ambiguous === false, JSON.stringify(r));
  check("fmLineupsByTeams wrong league -> []", (await fmLineupsByTeams({}, "Torreense", "Celtic", DAY, "uefa.europa")).length === 0);
  check("fmLineupType wrong league -> null", (await fmLineupType({}, "Torreense", "Celtic", DAY, "uefa.europa")) === null);
  check("fmUnavailableNames wrong league -> null", (await fmUnavailableNames({}, "Torreense", "Celtic", DAY, "uefa.europa")) === null);
}

// (3) Ambiguous: TWO different fixtures, same teams, same league, different
// ids (adjacent-date twins) -> fail closed everywhere.
{
  bundle = leagueBundle([["Europa League", "INT", [match(1001, "Torreense", "Celtic"), match(1009, "Torreense", "Celtic")]]]);
  dets = { 1001: lineupDet("Torreense", "Celtic"), 1009: lineupDet("Torreense", "Celtic") };
  const r = await fmFindByTeams({}, "Torreense", "Celtic", DAY, "uefa.europa");
  check("N-P1-9 ambiguous twins -> ambiguous, no mid", r.mid === null && r.ambiguous === true, JSON.stringify(r));
  check("fmLineupsByTeams ambiguous -> []", (await fmLineupsByTeams({}, "Torreense", "Celtic", DAY, "uefa.europa")).length === 0);
  check("fmLineupType ambiguous -> null", (await fmLineupType({}, "Torreense", "Celtic", DAY, "uefa.europa")) === null);
  check("fmUnavailableNames ambiguous -> null", (await fmUnavailableNames({}, "Torreense", "Celtic", DAY, "uefa.europa")) === null);
}

// (4) Same fixture in every day bundle (the existing mocks serve one bundle
// for all dates) dedupes to one candidate — no false ambiguity.
{
  bundle = leagueBundle([["Europa League", "INT", [match(1001, "Torreense", "Celtic")]]]);
  dets = { 1001: lineupDet("Torreense", "Celtic") };
  const r = await fmFindByTeams({}, "Torreense", "Celtic", DAY, "uefa.europa");
  check("same fixture across day bundles dedupes to one", r.mid === "1001" && r.ambiguous === false, JSON.stringify(r));
}

// (5) Swapped orientation resolves the same fixture.
{
  const r = await fmFindByTeams({}, "Celtic", "Torreense", DAY, "uefa.europa");
  check("swapped home/away resolves the same fixture", r.mid === "1001", JSON.stringify(r));
}

// (6) No wantKey (legacy callers, e.g. the live v85 test) keeps the old
// first-match behaviour.
{
  bundle = leagueBundle([
    ["Cup", "POR", [match(2002, "Torreense", "Celtic")]],
    ["Europa League", "INT", [match(1001, "Torreense", "Celtic")]],
  ]);
  dets = { 1001: lineupDet("Torreense", "Celtic"), 2002: lineupDet("Torreense", "Celtic") };
  const r = await fmFindByTeams({}, "Torreense", "Celtic", DAY);
  check("no wantKey: legacy first-match behaviour kept", r.mid === "2002" && r.ambiguous === false, JSON.stringify(r));
  check("unknown teams -> no match", (await fmFindByTeams({}, "No Such Team", "Also No Such Team", DAY, "uefa.europa")).mid === null);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
