// test-nba-src-2026-11-28.mjs — NBA sources leg (Phase 2 wiring, 2026-11-28)
// S3 PRIMARY -> ESPN ALT1 (existing nbaFetchDay) -> 365Scores ALT2, flag SRC_NBA.
// Payloads shaped from LIVE data: the S3 game below is verbatim from the live
// todaysScoreboard_00.json fetch 28 Nov 2026 16:00 UTC (game 0022600064,
// MIA @ NYK, Final 108-105); the 365 fixtures follow the LIVE comp-103
// payload 30 Nov 2026 ~21:30 CET (statusGroup 2 Scheduled / 3 live /
// 4 Final — the old 1/2/3/4 mapping was never live-verified and was wrong).
// Run: node test-nba-src-2026-11-28.mjs (exit 1 on any FAIL)
import {
  srcNbaDay, srcNbaParseS3, srcNbaParse365, srcNbaFetchS3, srcNbaFetch365,
  SRC_NBA_ON, nbaParseEvent, nbaSummaryTick, nbaGameTick,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- fixtures ----------
const S3_GAME = {
  gameId: "0022600064", gameCode: "20261127/MIANYK", gameStatus: 3, gameStatusText: "Final",
  period: 4, gameClock: "", gameTimeUTC: "2026-11-28T00:00:00Z", gameEt: "2026-11-27T19:00:00Z",
  regulationPeriods: 4,
  homeTeam: { teamId: 1610612752, teamName: "Knicks", teamCity: "New York", teamTricode: "NYK", wins: 12, losses: 7, score: 105 },
  awayTeam: { teamId: 1610612748, teamName: "Heat", teamCity: "Miami", teamTricode: "MIA", wins: 11, losses: 7, score: 108 },
  gameLeaders: {
    homeLeaders: { personId: 1628973, name: "Jalen Brunson", jerseyNum: "11", position: "G", teamTricode: "NYK", points: 27, rebounds: 3, assists: 8 },
    awayLeaders: { personId: 203507, name: "Giannis Antetokounmpo", jerseyNum: "7", position: "F", teamTricode: "MIA", points: 22, rebounds: 23, assists: 3 },
  },
};
const S3_PAYLOAD = { meta: { version: 1, code: 200 }, scoreboard: { gameDate: "2026-11-27", leagueId: "00", leagueName: "National Basketball Association", games: [S3_GAME] } };
const S3_LIVE = { ...S3_GAME, gameId: "0022600070", gameStatus: 2, gameStatusText: "Q3 05:12", period: 3, gameClock: "05:12", gameTimeUTC: "2026-11-28T01:00:00Z",
  homeTeam: { ...S3_GAME.homeTeam, score: 68 }, awayTeam: { ...S3_GAME.awayTeam, score: 71 } };
const S3_OT = { ...S3_GAME, gameId: "0022600071", gameStatus: 2, gameStatusText: "OT 02:30", period: 5, gameClock: "02:30" };
const S3_POSTPONED = { ...S3_GAME, gameId: "0022600072", gameStatus: 1, gameStatusText: "Postponed", period: 0,
  homeTeam: { ...S3_GAME.homeTeam, score: 0 }, awayTeam: { ...S3_GAME.awayTeam, score: 0 } };
const S3_BAD_LEADER = { ...S3_GAME, gameId: "0022600073",
  gameLeaders: { homeLeaders: S3_GAME.gameLeaders.homeLeaders,
    awayLeaders: { ...S3_GAME.gameLeaders.awayLeaders, teamTricode: "NYK" } } }; // away leader filed under the WRONG tricode
// Same game as an ESPN scoreboard event (nbaParseEvent's input shape)
const ESPN_EVENT = {
  id: "0022600064", date: "2026-11-28T00:00:00Z",
  status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final", completed: true } },
  competitions: [{ status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final", completed: true } },
    competitors: [
      { homeAway: "home", score: "105", team: { id: "1610612752", displayName: "New York Knicks" }, leaders: [{ name: "points", leaders: [{ value: 27, athlete: { displayName: "Jalen Brunson", team: { id: "1610612752" } } }] }] },
      { homeAway: "away", score: "108", team: { id: "1610612748", displayName: "Miami Heat" }, leaders: [{ name: "points", leaders: [{ value: 22, athlete: { displayName: "Giannis Antetokounmpo", team: { id: "1610612748" } } }] }] },
    ] }],
};
const T365_GAME = {
  id: 1234567, sportId: 2, competitionId: 103, startTime: "2026-11-28T00:00:00+00:00",
  statusGroup: 4, statusText: "Final", shortStatusText: "Final", gameTime: -1, gameTimeDisplay: "",
  homeCompetitor: { id: 111, name: "New York Knicks", symbolicName: "NYK", score: 105 },
  awayCompetitor: { id: 222, name: "Miami Heat", symbolicName: "MIA", score: 108 },
};
const T365_PRE = { ...T365_GAME, id: 1234568, statusGroup: 2, statusText: "Scheduled", shortStatusText: "Scheduled",
  homeCompetitor: { ...T365_GAME.homeCompetitor, score: -1 }, awayCompetitor: { ...T365_GAME.awayCompetitor, score: -1 } };
const T365_LIVE = { ...T365_GAME, id: 1234570, statusGroup: 3, statusText: "3rd Quarter", shortStatusText: "Q3", gameTimeDisplay: "Q3 05:12",
  homeCompetitor: { ...T365_GAME.homeCompetitor, score: 68 }, awayCompetitor: { ...T365_GAME.awayCompetitor, score: 71 } };
const T365_POSTPONED = { ...T365_GAME, id: 1234569, statusGroup: 4, statusText: "Postponed", shortStatusText: "Post.",
  homeCompetitor: { ...T365_GAME.homeCompetitor, score: -1 }, awayCompetitor: { ...T365_GAME.awayCompetitor, score: -1 } };
// Verbatim excerpt of the LIVE 365Scores comp-103 payload, 30 Nov 2026 ~21:30 CET
// (langId=1): SAS 126-105 BOS Final + CHA vs WAS Scheduled.
const T365_LIVE_EXCERPT = { games: [
  { id: 4812489, startTime: "2026-11-29T21:00:00+00:00", statusGroup: 4, statusText: "Final", shortStatusText: "Final", gameTimeDisplay: "",
    homeCompetitor: { id: 1316, name: "San Antonio Spurs", score: 126 }, awayCompetitor: { id: 1300, name: "Boston Celtics", score: 105 } },
  { id: 4812498, startTime: "2026-12-01T00:00:00+00:00", statusGroup: 2, statusText: "Scheduled", shortStatusText: "Scheduled", gameTimeDisplay: "",
    homeCompetitor: { id: 1311, name: "Charlotte Hornets", score: -1 }, awayCompetitor: { id: 1304, name: "Washington Wizards", score: -1 } },
] };

// ---------- mocked network ----------
let mode = { s3: "ok", espn: "ok", b365: "ok" }; // ok | fail500 | throw | empty
let fetchCalls = [];
globalThis.fetch = async (url) => {
  const u = String(url); fetchCalls.push(u);
  if (u.includes("s3.amazonaws.com")) {
    if (mode.s3 === "throw") throw new Error("s3 boom");
    if (mode.s3 === "fail500") return { ok: false, status: 500, json: async () => ({}) };
    if (mode.s3 === "empty") return { ok: true, status: 200, json: async () => ({ meta: { code: 200 }, scoreboard: { gameDate: "2026-11-27", games: [] } }) };
    return { ok: true, status: 200, json: async () => S3_PAYLOAD };
  }
  if (u.includes("site.api.espn.com")) {
    if (mode.espn === "throw") throw new Error("espn boom");
    if (mode.espn === "fail500") return { ok: false, status: 500, json: async () => { throw new Error("not json"); } };
    if (mode.espn === "empty") return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: [ESPN_EVENT] }) };
  }
  if (u.includes("365scores.com")) {
    if (mode.b365 === "throw") throw new Error("365 boom");
    if (mode.b365 === "fail500") return { ok: false, status: 500, json: async () => ({}) };
    if (mode.b365 === "empty") return { ok: true, status: 200, json: async () => ({ games: [] }) };
    return { ok: true, status: 200, json: async () => ({ games: [T365_GAME] }) };
  }
  throw new Error("unexpected fetch: " + u);
};

// ---------- mock env ----------
function fakeEnv(flagOn) {
  const store = new Map();
  return {
    SRC_NBA: flagOn ? "1" : "0", _store: store,
    STATE: {
      get: async (k, fmt) => {
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const TODAY = new Date().toISOString().slice(0, 10).replace(/-/g, "");
const TOMORROW = new Date(Date.now() + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
// ACTIVATION 2026-11-28: env with SRC_NBA set to an exact value, or deleted (unset) when v === undefined
function fakeEnvRaw(v) { const e = fakeEnv(true); if (v === undefined) delete e.SRC_NBA; else e.SRC_NBA = v; return e; }
const reset = (m) => { mode = m; fetchCalls = []; };

// ---------- (0) flag ----------
// ACTIVATION 2026-11-28: unset/null/"" = ON (default); only explicit "0"/"false" = OFF.
ok("SRC_NBA_ON: unset/null/\"\" default ON, \"0\"/\"false\" OFF, \"1\"/\"true\" ON",
  SRC_NBA_ON({}) && SRC_NBA_ON({ SRC_NBA: undefined }) && SRC_NBA_ON({ SRC_NBA: null }) && SRC_NBA_ON({ SRC_NBA: "" })
  && !SRC_NBA_ON({ SRC_NBA: "0" }) && !SRC_NBA_ON({ SRC_NBA: "false" })
  && SRC_NBA_ON({ SRC_NBA: "1" }) && SRC_NBA_ON({ SRC_NBA: "true" }));

// ---------- (1) S3 parse -> SAME shape as nbaParseEvent, field by field ----------
{
  const s3 = srcNbaParseS3(S3_PAYLOAD)[0];
  const espn = nbaParseEvent(ESPN_EVENT);
  ok("S3 parses one game", !!s3 && srcNbaParseS3(S3_PAYLOAD).length === 1, JSON.stringify(s3));
  const fields = ["id", "date", "st", "stDetail", "completed", "home", "away", "homeId", "awayId", "hs", "as", "ot", "seasonType", "top", "topDropped", "series"];
  const diffs = fields.filter((f) => !eq(s3[f], espn[f]));
  ok("S3 record matches nbaParseEvent on every field except stName", diffs.length === 0, "diffs: " + diffs.join(",") + " | s3=" + JSON.stringify(s3) + " | espn=" + JSON.stringify(espn));
  // stName vocabulary differs by source (S3 "Final" vs ESPN "STATUS_FINAL"); both truthful, st/stDetail agree
  ok("S3 stName is the native status text", s3.stName === "Final" && espn.stName === "STATUS_FINAL");
  ok("S3 top scorer is Brunson 27 (home leader wins)", eq(s3.top, { name: "Jalen Brunson", pts: 27, team: "New York Knicks" }), JSON.stringify(s3.top));
}

// ---------- (2) S3 live / OT / postponed / bad-leader ----------
{
  const live = srcNbaParseS3({ scoreboard: { games: [S3_LIVE] } })[0];
  ok("S3 live game: st in, not completed", live.st === "in" && live.completed === false && live.stDetail === "Q3 05:12" && live.hs === 68 && live.as === 71, JSON.stringify(live));
  const ot = srcNbaParseS3({ scoreboard: { games: [S3_OT] } })[0];
  ok("S3 OT game: ot true (period 5)", ot.ot === true, JSON.stringify(ot));
  ok("S3 postponed game is dropped", srcNbaParseS3({ scoreboard: { games: [S3_POSTPONED] } }).length === 0);
  const bad = srcNbaParseS3({ scoreboard: { games: [S3_BAD_LEADER] } })[0];
  ok("S3 leader under wrong tricode voids scorer (fail-closed)", bad.top === null && Array.isArray(bad.topDropped) && bad.topDropped.length === 1 && bad.topDropped[0].name === "Giannis Antetokounmpo", JSON.stringify(bad));
  ok("S3 parsers never throw on garbage", eq(srcNbaParseS3(null), []) && eq(srcNbaParseS3({}), []) && eq(srcNbaParseS3({ scoreboard: { games: "nope" } }), []));
}

// ---------- (3) 365 parse ----------
{
  const g = srcNbaParse365({ games: [T365_GAME] })[0];
  ok("365 parses to the flat shape", g.id === "1234567" && g.home === "New York Knicks" && g.away === "Miami Heat" && g.hs === 105 && g.as === 108 && g.st === "post" && g.completed === true && g.top === null && g.topDropped === null && g.series === null && g.seasonType === null, JSON.stringify(g));
  const pre = srcNbaParse365({ games: [T365_PRE] })[0];
  ok("365 pre-game -1 scores become NaN", pre.st === "pre" && Number.isNaN(pre.hs) && Number.isNaN(pre.as), JSON.stringify(pre));
  ok("365 postponed game is dropped", srcNbaParse365({ games: [T365_POSTPONED] }).length === 0);
  ok("365 parser never throws on garbage", eq(srcNbaParse365(null), []) && eq(srcNbaParse365({}), []));
  // g90 (30 Nov 2026): statusGroup is 2 scheduled / 3 live / 4 ended — a live
  // game must NEVER parse as a Final (old code: sg 3 -> post + completed).
  const live = srcNbaParse365({ games: [T365_LIVE] })[0];
  ok("365 live game (sg 3): st in, not completed, partial scores kept", live.st === "in" && live.completed === false && live.hs === 68 && live.as === 71, JSON.stringify(live));
  // Verbatim live excerpt: the sg-4 Final parses, the sg-2 Scheduled parses
  // as pre (old code: Final dropped, Scheduled mislabelled "in").
  const ex = srcNbaParse365(T365_LIVE_EXCERPT);
  ok("365 live excerpt: 2 games, Final post + Scheduled pre", ex.length === 2 && ex[0].st === "post" && ex[0].completed === true && ex[0].hs === 126 && ex[0].as === 105 && ex[1].st === "pre" && Number.isNaN(ex[1].hs), JSON.stringify(ex));
  ok("365 live excerpt names are English (NBA_AR keys)", ex[0].home === "San Antonio Spurs" && ex[0].away === "Boston Celtics" && ex[1].home === "Charlotte Hornets" && ex[1].away === "Washington Wizards", JSON.stringify(ex));
  // 365Scores spells the Clippers "Los Angeles Clippers"; NBA_AR wants "LA Clippers".
  const clip = srcNbaParse365({ games: [{ ...T365_GAME, id: 1234571, homeCompetitor: { id: 133, name: "Golden State Warriors", score: 110 }, awayCompetitor: { id: 134, name: "Los Angeles Clippers", score: 108 } }] })[0];
  ok("365 Clippers name is normalised to LA Clippers", clip.home === "Golden State Warriors" && clip.away === "LA Clippers", JSON.stringify(clip));
}

// ---------- (4) flag OFF short-circuit: no fetch at all ----------
{
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const out = await srcNbaDay(fakeEnv(false), TODAY);
  ok("flag OFF -> { ok:false, via:'off', games:[] }", out.ok === false && out.via === "off" && eq(out.games, []), JSON.stringify(out));
  ok("flag OFF makes zero fetches", fetchCalls.length === 0, fetchCalls.join(","));
}

// ---------- (5) S3 PRIMARY path ----------
{
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const out = await srcNbaDay(fakeEnv(true), TODAY);
  ok("S3 ok -> via s3, 1 game", out.ok === true && out.via === "s3" && out.games.length === 1 && out.games[0].id === "0022600064", JSON.stringify(out));
  ok("S3 path fetches only S3 (no ESPN/365 call)", fetchCalls.length === 1 && fetchCalls[0].includes("s3.amazonaws.com"), fetchCalls.join(","));
}

// ---------- (6) failover: S3 fail -> ESPN ----------
{
  reset({ s3: "fail500", espn: "ok", b365: "ok" });
  const out = await srcNbaDay(fakeEnv(true), TODAY);
  ok("S3 500 -> via espn, 1 game", out.ok === true && out.via === "espn" && out.games.length === 1 && out.games[0].id === "0022600064", JSON.stringify(out));
}

// ---------- (7) failover: ESPN fail -> 365 ----------
{
  reset({ s3: "fail500", espn: "throw", b365: "ok" });
  const out = await srcNbaDay(fakeEnv(true), TODAY);
  ok("ESPN throw -> via 365scores, 1 game", out.ok === true && out.via === "365scores" && out.games.length === 1 && out.games[0].id === "1234567", JSON.stringify(out));
  // g90: the 365 leg must ask for English names (langId=1) — NBA_AR keys are
  // English; langId=27 returned Arabic names that never matched.
  ok("365 fetch uses langId=1 (English names)", fetchCalls.some((u) => u.includes("365scores.com") && u.includes("langId=1")), fetchCalls.join(","));
}

// ---------- (8) failover: all fail -> via none ----------
{
  reset({ s3: "throw", espn: "throw", b365: "throw" });
  const out = await srcNbaDay(fakeEnv(true), TODAY);
  ok("all legs fail -> { ok:false, via:'none', games:[] }", out.ok === false && out.via === "none" && eq(out.games, []), JSON.stringify(out));
}

// ---------- (9) empty scoreboard -> ok with games:[] ----------
{
  reset({ s3: "empty", espn: "ok", b365: "ok" });
  const out = await srcNbaDay(fakeEnv(true), TODAY);
  ok("empty S3 board -> ok, via s3, games []", out.ok === true && out.via === "s3" && eq(out.games, []), JSON.stringify(out));
  reset({ s3: "fail500", espn: "empty", b365: "empty" });
  const out2 = await srcNbaDay(fakeEnv(true), TODAY);
  ok("ESPN + 365 both empty -> ok, via espn, games []", out2.ok === true && out2.via === "espn" && eq(out2.games, []), JSON.stringify(out2));
}

// ---------- (10) a 500 on S3 never throws ----------
{
  reset({ s3: "fail500", espn: "ok", b365: "ok" });
  let v = "not-called";
  try { v = await srcNbaFetchS3(fakeEnv(true)); } catch (e) { v = "THREW: " + e.message; }
  ok("srcNbaFetchS3 on 500 returns null, never throws", v === null, JSON.stringify(v));
  reset({ s3: "ok", espn: "ok", b365: "throw" });
  try { v = await srcNbaFetch365(fakeEnv(true), TODAY); } catch (e) { v = "THREW: " + e.message; }
  ok("srcNbaFetch365 on throw returns null, never throws", v === null, JSON.stringify(v));
}

// ---------- (11) S3 KV cache: second call reuses cache, no second fetch ----------
{
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const env = fakeEnv(true);
  const first = await srcNbaFetchS3(env);
  reset({ s3: "throw", espn: "ok", b365: "ok" }); // S3 now down; cache must save us
  const second = await srcNbaFetchS3(env);
  const s3Calls = fetchCalls.filter((u) => u.includes("s3.amazonaws.com")).length;
  ok("S3 cache hit returns the cached games", eq(first, second) && first.length === 1, JSON.stringify(second));
  ok("S3 cache hit makes no second S3 fetch", s3Calls === 0, "s3 calls: " + s3Calls);
}

// ---------- (12) day != today: S3 skipped, ESPN covers ----------
{
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const out = await srcNbaDay(fakeEnv(true), TOMORROW);
  ok("tomorrow -> S3 skipped, via espn", out.ok === true && out.via === "espn" && out.games.length === 1, JSON.stringify(out));
  ok("no S3 URL was fetched for a non-today date", !fetchCalls.some((u) => u.includes("s3.amazonaws.com")), fetchCalls.join(","));
}

// ---------- (13) ACTIVATION 2026-11-28: flag defaults ON, ticks fetch via srcNbaDay ----------
{
  // (13a) unset flag -> leg ON: S3 today, 1 game
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const out = await srcNbaDay(fakeEnvRaw(undefined), TODAY);
  ok("ACTIVATION flag unset -> leg ON, via s3, 1 game", out.ok === true && out.via === "s3" && out.games.length === 1 && out.games[0].id === "0022600064", JSON.stringify(out));
  ok("ACTIVATION flag unset -> fetches happened", fetchCalls.length === 1, fetchCalls.join(","));
  // (13b) explicit "false" -> off, zero fetches
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const outF = await srcNbaDay(fakeEnvRaw("false"), TODAY);
  ok("ACTIVATION flag \"false\" -> { ok:false, via:'off', games:[] }", outF.ok === false && outF.via === "off" && eq(outF.games, []), JSON.stringify(outF));
  ok("ACTIVATION flag \"false\" makes zero fetches", fetchCalls.length === 0, fetchCalls.join(","));
  // (13c) summary tick (dry) flows through srcNbaDay: ESPN leg for a past US date, nbaParseEvent shape
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const sum = await nbaSummaryTick(fakeEnvRaw(undefined), { dry: true, day: "20261127" });
  ok("ACTIVATION summary tick dry: 1 entry, 1 game, Arabic caption", sum.length === 1 && sum[0].games === 1 && sum[0].dry === true && typeof sum[0].caption === "string" && sum[0].caption.includes("نتائج كرة السلة"), JSON.stringify(sum));
  ok("ACTIVATION summary caption names winner Miami over New York", sum[0].caption.includes("ميامي") && sum[0].caption.includes("نيويورك"), JSON.stringify(sum[0].caption));
  ok("ACTIVATION summary tick fetched ESPN (S3 is today-only)", fetchCalls.some((u) => u.includes("site.api.espn.com")) && !fetchCalls.some((u) => u.includes("s3.amazonaws.com")), fetchCalls.join(","));
  // (13d) game tick (dry) flows through srcNbaDay on a per-game phase day (cup-qf 20261204)
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const gt = await nbaGameTick(fakeEnvRaw(undefined), { dry: true, day: "20261204" });
  ok("ACTIVATION game tick dry: 1 entry, cup-qf, dry caption", gt.length === 1 && gt[0].id === "0022600064" && gt[0].phase === "cup-qf" && gt[0].dry === true && typeof gt[0].caption === "string", JSON.stringify(gt));
  ok("ACTIVATION game caption is the Cup QF result line", gt[0].caption.includes("ربع نهائي الكأس") && gt[0].caption.includes("ميامي"), JSON.stringify(gt[0].caption));
  // (13e) flag "0" -> both ticks see no games (off), never throws, zero fetches
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const sumOff = await nbaSummaryTick(fakeEnvRaw("0"), { dry: true, day: "20261127" });
  ok("ACTIVATION flag \"0\" -> summary tick no_games, zero fetches", sumOff.length === 1 && sumOff[0].skip === "no_games" && fetchCalls.length === 0, JSON.stringify(sumOff) + " | " + fetchCalls.join(","));
  reset({ s3: "ok", espn: "ok", b365: "ok" });
  const gtOff = await nbaGameTick(fakeEnvRaw("0"), { dry: true, day: "20261204" });
  ok("ACTIVATION flag \"0\" -> game tick empty, zero fetches", gtOff.length === 0 && fetchCalls.length === 0, JSON.stringify(gtOff) + " | " + fetchCalls.join(","));
  // (13f) ticks never throw when every leg fails
  reset({ s3: "throw", espn: "throw", b365: "throw" });
  let threw = false;
  try { await nbaSummaryTick(fakeEnvRaw(undefined), { dry: true, day: "20261127" }); await nbaGameTick(fakeEnvRaw(undefined), { dry: true, day: "20261204" }); } catch { threw = true; }
  ok("ACTIVATION ticks never throw when all legs fail", threw === false);
}

// ---------- (14) g90: ESPN KV-cache hit burns no subN ----------
{
  // Warm the nbasb cache for a NON-today day (S3 is today-only, so the ESPN
  // leg runs); ESPN must NOT be fetched, and subN must rise only by the one
  // real 365 fetch — the old code counted the cache hit too (subN +2).
  reset({ s3: "fail500", espn: "ok", b365: "empty" });
  const env = fakeEnv(true);
  env._store.set("nbasb:" + TOMORROW, JSON.stringify([]));
  const out = await srcNbaDay(env, TOMORROW);
  ok("ESPN cache hit -> via espn, games [], no ESPN fetch", out.ok === true && out.via === "espn" && eq(out.games, []) && !fetchCalls.some((u) => u.includes("site.api.espn.com")), JSON.stringify(out) + " | " + fetchCalls.join(","));
  ok("ESPN cache hit costs 0 subN (only the 365 fetch counts)", env.__run && env.__run.subN === 1, "subN=" + (env.__run && env.__run.subN));
  // And a real ESPN fetch still counts exactly once (365 is not reached when
  // ESPN answers with games, so the total stays 1).
  reset({ s3: "fail500", espn: "ok", b365: "empty" });
  const env2 = fakeEnv(true);
  const out2 = await srcNbaDay(env2, TOMORROW);
  ok("ESPN real fetch counts exactly 1 subN", out2.ok === true && out2.via === "espn" && fetchCalls.some((u) => u.includes("site.api.espn.com")) && !fetchCalls.some((u) => u.includes("365scores.com")) && env2.__run && env2.__run.subN === 1, "subN=" + (env2.__run && env2.__run.subN) + " | " + JSON.stringify(out2));
}

console.log(`\nnba-src: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
