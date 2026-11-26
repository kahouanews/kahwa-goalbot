// test-nba-scorer-team-check-2026-11-26.mjs — NBA scorer team check (2026-11-26).
//
// VERDICT FIRST — THERE IS NO BUG. The 09:00 CET 26 Nov summary
// (122114531781518080) is 9/9 CORRECT on scorers. The two "wrong" names
// were a FALSE ALARM from stale 2025-26 roster knowledge: the 22 Jun 2026
// Giannis<->Herro blockbuster trade (official 6 Jul 2026, Reuters/USA
// Today/Journal Sentinel/AP) sent Giannis Antetokounmpo + Bobby Portis to
// the MIAMI HEAT and Tyler Herro + Ware + Jaquez + Jakucionis + picks to
// the MILWAUKEE BUCKS. So Giannis 32 for MIA and Herro 28 for MIL are
// TRUE, confirmed by Sportradar box scores, GMA/Inquirer roundups, YES
// Network, the Bucks' own Facebook post, and ESPN's own payload, where
// athlete.team.id matches the competitor on ALL 18 leaders (0 mismatches).
// Do NOT "fix" Giannis -> Herro or Herro -> Giannis: that would INTRODUCE
// real errors. Full evidence: SECOND-SOURCE-VERIFICATION.md in this dir.
//
// THIS FILE PROVES THE HARDENING GUARD (worker.js, nbaParseEvent):
// the robot must NEVER post a scorer whose team is not in the game.
// The guard validates the leaders shortcut in-payload: the athlete's
// team id (athlete.team.id, already in ESPN's payload — zero extra
// fetches, zero subrequest cost) must equal the competitor's team id.
// On a contradiction that side's leader is dropped and ANY dropped
// leader voids the game's scorer entirely (fail-closed: the score line
// still posts, the scorer line is omitted; the dropped scorer is
// guard-logged as nba_scorer_team_mismatch at post time). A missing
// team id is accepted (older payload shape) — only a contradiction drops.
// Run: node test-nba-scorer-team-check-2026-11-26.mjs
// EXPECTED: all PASS on the new worker.js; the crossed cases FAIL on the
// original worker.js (old code posts the foreign star — run the same file
// against the pre-fix worker to see it).
import GOALBOT, { guardFlush, nbaPhase, nbaParseEvent, nbaFetchDay, nbaSummaryTick, nbaGameTick } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const realFetch = globalThis.fetch;
const espnResp = (payload) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload, text: async () => JSON.stringify(payload) });
const zOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };
const stubFetch = (payload) => { globalThis.fetch = async (url) => String(url).includes("espn") ? espnResp(payload) : zOk; };
const gamesOf = (r) => (Array.isArray(r) ? r : (r && Array.isArray(r.games) ? r.games : []));
const textOf = (out) => (Array.isArray(out) ? out.map((o) => o.caption || o.text || "").join("\n") : "");

// ---------- ESPN fixture builders (athlete.team.id included) ----------
// teamId defaults to the competitor's own team id (correct data). Pass a
// DIFFERENT id to simulate a crossed leader (athlete from another team).
function mkCompetitor(team, score, ptsLeader, pts, homeAway, period, teamId) {
  const c = { id: team.id, homeAway, winner: undefined, team: { id: team.id, displayName: team.name, shortDisplayName: team.short, abbreviation: team.abbr }, linescores: [] };
  if (score != null) c.score = String(score);
  if (ptsLeader) {
    const ath = { displayName: ptsLeader };
    if (teamId !== undefined) ath.team = { id: String(teamId) }; // undefined = old payload shape (no team field)
    c.leaders = [{ name: "points", leaders: [{ displayValue: String(pts), athlete: ath }] }];
  }
  for (let p = 1; p <= period; p++) c.linescores.push({ value: 25, displayValue: "25", period: p });
  return c;
}
function mkEvent(id, away, home, opts = {}) {
  const period = opts.period || 4;
  const stName = opts.status || "STATUS_FINAL", state = opts.state || "post";
  const ev = { id: String(id), date: opts.date || "2026-11-25T00:00Z", name: away.name + " at " + home.name, shortName: away.abbr + " @ " + home.abbr,
    competitions: [{ id: String(id), competitors: [mkCompetitor(away, away.score, away.star, away.pts, "away", period, away.teamId), mkCompetitor(home, home.score, home.star, home.pts, "home", period, home.teamId)],
      status: { clock: 0, displayClock: "0:00", period, type: { id: "3", name: stName, state, completed: state === "post", description: "Final", detail: stName, shortDetail: stName } } }] };
  if (state === "post") { const aw = ev.competitions[0].competitors[0], hm = ev.competitions[0].competitors[1]; const awWin = (+aw.score) > (+hm.score); aw.winner = awWin; hm.winner = !awWin; }
  return ev;
}
const T = (id, name, short, abbr) => ({ id, name, short, abbr });
// The REAL night: US Tue 25 Nov 2026, 9 Cup-group games, home/away and
// team ids as in the saved ESPN payload (espn-scoreboard-20261125.json).
// Expected tops: Giannis 32, Miller 35, Mitchell 30, SGA 32 (tie, home
// wins), Wells 19, Herro 28 (tie, home wins), Booker 25, Sabonis 27,
// Wembanyama 44 (star of the night).
const NIGHT9 = { events: [
  mkEvent(401909317, { ...T("14", "Miami Heat", "Heat", "MIA"), score: 104, star: "Giannis Antetokounmpo", pts: 32, teamId: "14" }, { ...T("20", "Philadelphia 76ers", "76ers", "PHI"), score: 111, star: "Tyrese Maxey", pts: 30, teamId: "20" }),
  mkEvent(401909318, { ...T("30", "Charlotte Hornets", "Hornets", "CHA"), score: 105, star: "Brandon Miller", pts: 35, teamId: "30" }, { ...T("4", "Chicago Bulls", "Bulls", "CHI"), score: 107, star: "Matas Buzelis", pts: 24, teamId: "4" }),
  mkEvent(401909319, { ...T("18", "New York Knicks", "Knicks", "NYK"), score: 121, star: "Jose Alvarado", pts: 21, teamId: "18" }, { ...T("5", "Cleveland Cavaliers", "Cavaliers", "CLE"), score: 102, star: "Donovan Mitchell", pts: 30, teamId: "5" }),
  mkEvent(401909320, { ...T("16", "Minnesota Timberwolves", "Timberwolves", "MIN"), score: 113, star: "Jaden McDaniels", pts: 32, teamId: "16" }, { ...T("25", "Oklahoma City Thunder", "Thunder", "OKC"), score: 106, star: "Shai Gilgeous-Alexander", pts: 32, teamId: "25" }),
  mkEvent(401909321, { ...T("29", "Memphis Grizzlies", "Grizzlies", "MEM"), score: 115, star: "Jaylen Wells", pts: 19, teamId: "29" }, { ...T("12", "LA Clippers", "Clippers", "LAC"), score: 97, star: "Brandon Ingram", pts: 18, teamId: "12" }),
  mkEvent(401909322, { ...T("17", "Brooklyn Nets", "Nets", "BKN"), score: 104, star: "Julius Randle", pts: 28, teamId: "17" }, { ...T("15", "Milwaukee Bucks", "Bucks", "MIL"), score: 97, star: "Tyler Herro", pts: 28, teamId: "15" }),
  mkEvent(401909323, { ...T("10", "Houston Rockets", "Rockets", "HOU"), score: 116, star: "Alperen Sengun", pts: 23, teamId: "10" }, { ...T("21", "Phoenix Suns", "Suns", "PHX"), score: 104, star: "Devin Booker", pts: 25, teamId: "21" }),
  mkEvent(401909324, { ...T("9", "Golden State Warriors", "Warriors", "GSW"), score: 129, star: "De'Anthony Melton", pts: 24, teamId: "9" }, { ...T("23", "Sacramento Kings", "Kings", "SAC"), score: 110, star: "Domantas Sabonis", pts: 27, teamId: "23" }),
  mkEvent(401909325, { ...T("22", "Portland Trail Blazers", "Trail Blazers", "POR"), score: 116, star: "Deni Avdija", pts: 33, teamId: "22" }, { ...T("24", "San Antonio Spurs", "Spurs", "SAS"), score: 111, star: "Victor Wembanyama", pts: 44, teamId: "24" }),
] };
// Crossed fixtures: the leader's athlete.team.id contradicts the
// competitor — the shape a REAL ESPN crossing would take (and the shape
// the false alarm THOUGHT the 25 Nov payload had).
const CROSSED_MIA = { events: [mkEvent(401909317, { ...T("14", "Miami Heat", "Heat", "MIA"), score: 104, star: "Giannis Antetokounmpo", pts: 32, teamId: "15" }, { ...T("20", "Philadelphia 76ers", "76ers", "PHI"), score: 111, star: "Tyrese Maxey", pts: 30, teamId: "20" })] }; // Giannis under MIA with MIL's id
const CROSSED_MIL = { events: [mkEvent(401909322, { ...T("17", "Brooklyn Nets", "Nets", "BKN"), score: 104, star: "Julius Randle", pts: 28, teamId: "17" }, { ...T("15", "Milwaukee Bucks", "Bucks", "MIL"), score: 97, star: "Tyler Herro", pts: 28, teamId: "14" })] }; // Herro under MIL with MIA's id
const CROSSED_BOTH = { events: [mkEvent(401909317, { ...T("14", "Miami Heat", "Heat", "MIA"), score: 104, star: "Giannis Antetokounmpo", pts: 32, teamId: "15" }, { ...T("20", "Philadelphia 76ers", "76ers", "PHI"), score: 111, star: "Tyrese Maxey", pts: 30, teamId: "14" })] }; // both sides crossed
const NO_TEAM_ID = { events: [mkEvent(401909317, { ...T("14", "Miami Heat", "Heat", "MIA"), score: 104, star: "Giannis Antetokounmpo", pts: 32, teamId: undefined }, { ...T("20", "Philadelphia 76ers", "76ers", "PHI"), score: 111, star: "Tyrese Maxey", pts: 30, teamId: undefined })] }; // old payload shape

const EXPECTED_TOPS = [
  ["401909317", "Giannis Antetokounmpo", 32], ["401909318", "Brandon Miller", 35],
  ["401909319", "Donovan Mitchell", 30], ["401909320", "Shai Gilgeous-Alexander", 32],
  ["401909321", "Jaylen Wells", 19], ["401909322", "Tyler Herro", 28],
  ["401909323", "Devin Booker", 25], ["401909324", "Domantas Sabonis", 27],
  ["401909325", "Victor Wembanyama", 44],
];

console.log("== (1) nbaParseEvent — real 25 Nov night: all 9 tops intact, no drops ==");
for (const ev of NIGHT9.events) {
  const g = nbaParseEvent(ev);
  const exp = EXPECTED_TOPS.find((x) => x[0] === ev.id);
  check(`game ${ev.id}: top = ${exp[1]} ${exp[2]}`, g && g.top && g.top.name === exp[1] && g.top.pts === exp[2], JSON.stringify(g && g.top));
  check(`game ${ev.id}: no topDropped`, g && !g.topDropped, JSON.stringify(g && g.topDropped));
}

console.log("== (2) nbaParseEvent — crossed leaders are dropped, fail-closed ==");
{
  const g1 = nbaParseEvent(CROSSED_MIA.events[0]);
  check("crossed MIA: top is null (no scorer named)", g1 && g1.top === null, JSON.stringify(g1 && g1.top));
  check("crossed MIA: topDropped names Giannis 32", g1 && Array.isArray(g1.topDropped) && g1.topDropped.some((x) => x.name === "Giannis Antetokounmpo" && x.pts === 32), JSON.stringify(g1 && g1.topDropped));
  check("crossed MIA: score line survives (111-104)", g1 && g1.hs === 111 && g1.as === 104, JSON.stringify(g1 && [g1.hs, g1.as]));
  const g2 = nbaParseEvent(CROSSED_MIL.events[0]);
  check("crossed MIL: top is null", g2 && g2.top === null, JSON.stringify(g2 && g2.top));
  check("crossed MIL: topDropped names Herro 28", g2 && Array.isArray(g2.topDropped) && g2.topDropped.some((x) => x.name === "Tyler Herro" && x.pts === 28), JSON.stringify(g2 && g2.topDropped));
  const g3 = nbaParseEvent(CROSSED_BOTH.events[0]);
  check("both sides crossed: top null, both dropped", g3 && g3.top === null && Array.isArray(g3.topDropped) && g3.topDropped.length === 2, JSON.stringify(g3 && g3.topDropped));
  const g4 = nbaParseEvent(NO_TEAM_ID.events[0]);
  check("old shape (no athlete.team.id): leader ACCEPTED, top = Giannis 32", g4 && g4.top && g4.top.name === "Giannis Antetokounmpo" && g4.top.pts === 32 && !g4.topDropped, JSON.stringify(g4 && g4.top));
}

console.log("== (3) nbaFetchDay — real night parses 9/9 with tops ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch(NIGHT9);
  const games = gamesOf(await nbaFetchDay(env, "20261125"));
  globalThis.fetch = realFetch;
  check("nbaFetchDay parses 9 finished games", games.length === 9, String(games.length));
  check("all 9 parsed tops match the posted summary", EXPECTED_TOPS.every(([id, nm, pts]) => { const g = games.find((x) => x.id === id); return g && g.top && g.top.name === nm && g.top.pts === pts; }), JSON.stringify(games.map((g) => [g.id, g.top && g.top.name, g.top && g.top.pts])));
  check("no game flagged topDropped on the real night", games.every((g) => !g.topDropped), JSON.stringify(games.filter((g) => g.topDropped)));
}

console.log("== (4) nbaSummaryTick dry — real night: caption unchanged (9 scorers + star 44) ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch(NIGHT9);
  const out = await nbaSummaryTick(env, { dry: true, date: "2026-11-26", day: "20261125", ymd: "20261125" });
  globalThis.fetch = realFetch;
  const text = textOf(out);
  const scorerParens = (text.match(/نقطة\)/g) || []).length;
  check("summary has exactly 9 scorer parentheticals", scorerParens === 9, `found ${scorerParens} in: ${text.slice(0, 400)}`);
  check("star of the night line present, Wembanyama 44", /نجم الليلة/.test(text) && /44 نقطة/.test(text), text.slice(-300));
  check("summary names Giannis (MIA game) and Herro (MIL game)", /غيانيس/.test(text) && /هيرو/.test(text), text.slice(0, 500));
  check("summary keeps all 9 score lines", (text.match(/–/g) || []).length >= 9, text.slice(0, 400));
}

console.log("== (5) nbaSummaryTick dry — crossed night: score posts, NO scorer, NO star ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch(CROSSED_MIA);
  const out = await nbaSummaryTick(env, { dry: true, date: "2026-11-26", day: "20261125", ymd: "20261125" });
  globalThis.fetch = realFetch;
  const text = textOf(out);
  check("crossed summary still posts the game line (111-104)", /111/.test(text) && /104/.test(text), text.slice(0, 300));
  check("crossed summary names NO scorer (0 parentheticals)", (text.match(/نقطة\)/g) || []).length === 0, text.slice(0, 300));
  check("crossed summary has no star-of-the-night line", !/نجم الليلة/.test(text), text.slice(-200));
}

console.log("== (6) nbaSummaryTick LIVE — crossed night posts text-only + guard log ==");
{
  const env = makeEnv({ ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  stubFetch(CROSSED_MIA);
  const out = await nbaSummaryTick(env, { dry: false, date: "2026-11-26", day: "20261125", ymd: "20261125" });
  globalThis.fetch = realFetch;
  check("crossed summary still POSTS (score line, no scorer)", out[0] && out[0].posted === true, JSON.stringify(out));
  check("crossed summary claims nba:summary:20261125", (await env.STATE.get("nba:summary:20261125")) != null, JSON.stringify([...env._store.keys()]));
  await guardFlush(env);
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  check("guard log has nba_scorer_team_mismatch naming Giannis", log.some((l) => l.what === "nba_scorer_team_mismatch" && /Giannis/.test(l.text || "")), JSON.stringify(log.map((l) => l.what)));
}

console.log("== (7) nbaGameTick dry — crossed per-game post: caption has no scorer ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch(CROSSED_MIL);
  // Finals date (2027-06-05) so the per-game leg runs; fixture teams are
  // irrelevant to the parse — the crossed leader is what is tested.
  const out = await nbaGameTick(env, { dry: true, date: "2027-06-05", day: "20270605" });
  globalThis.fetch = realFetch;
  const text = textOf(out);
  check("crossed per-game caption posts the score", /104/.test(text) && /97/.test(text), text.slice(0, 300));
  check("crossed per-game caption names NO scorer", (text.match(/نقطة\)/g) || []).length === 0 && !/هيرو/.test(text), text.slice(0, 300));
}

console.log("== (8) source-level — guard code present ==");
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("./worker.js", "utf8");
  const parse = src.slice(src.indexOf("function nbaParseEvent"), src.indexOf("function nbaFetchDay"));
  check("topOf reads athlete.team.id", parse.includes("l.athlete.team?.id"), "no athlete.team.id read");
  check("contradiction drops the leader (dropped: true)", parse.includes("dropped: true"), "no dropped marker");
  check("any drop voids the game scorer (fail-closed)", /dropped\.length \? null/.test(parse), "no fail-closed top=null");
  check("game record carries topDropped", parse.includes("topDropped: dropped.length ? dropped : null"), "no topDropped field");
  check("summary tick guard-logs nba_scorer_team_mismatch", src.includes('guardLog(env, "nba_scorer_team_mismatch"'), "no summary guard log");
  check("game tick guard-logs nba_scorer_team_mismatch", (src.match(/nba_scorer_team_mismatch/g) || []).length >= 2, "only one guard-log site");
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
