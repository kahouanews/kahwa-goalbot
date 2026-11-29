// test-football-src-2026-11-28.mjs — Football source legs (365Scores -> FotMob -> TheSportsDB)
// Wiring Phase 2, 2026-11-28. Payloads are trimmed shapes of the real verify fixtures:
// s365_alg_current.json (games list), s365_alg_game_4890784.json (game detail:
// JS Kabylie 1-1, Mahious 85' pen + Benkhemassa 87'), FotMob fixtures/matchDetails
// shapes as used by fotmobDay/fmScorersFrom, TheSportsDB eventsday shape.
// Run: node test-football-src-2026-11-28.mjs (exit 1 on any FAIL)
import {
  srcFootballAlgDay, srcFbParse365, srcFbParseFotmob, srcFbParseTsdb,
  srcFbFetch365, srcFbFetchFotmob, srcFbFetchTsdb, SRC_FOOTBALL_ON,
  espnEvents, guardFlush,
  subReset, subCount,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const YMD = "20261128"; // Algiers day; KO 17:00Z = 18:00 Algiers, same date
const KO = "2026-11-28T17:00:00+00:00";

// ---------- inline payloads (shaped from the real verify fixtures) ----------
const s365Current = {
  ttl: 300, games: [
    { id: 4890784, competitionId: 560, startTime: KO, statusGroup: 4, statusText: "Ended", gameTime: 90,
      homeCompetitor: { id: 8223, name: "JS Kabylie", score: 1 }, awayCompetitor: { id: 8218, name: "MC Alger", score: 1 } },
    { id: 4890785, competitionId: 560, startTime: KO, statusGroup: 3, statusText: "Live", gameTime: 67,
      homeCompetitor: { id: 8224, name: "ES Setif", score: 1 }, awayCompetitor: { id: 8225, name: "CR Belouizdad", score: 0 } },
    { id: 4890786, competitionId: 560, startTime: "2026-11-28T19:30:00+00:00", statusGroup: 2, statusText: "Scheduled", gameTime: -1,
      homeCompetitor: { id: 8226, name: "USM Alger", score: -1 }, awayCompetitor: { id: 8227, name: "MC Oran", score: -1 } },
    { id: 4890787, competitionId: 560, startTime: KO, statusGroup: 4, statusText: "Postponed", gameTime: -1,
      homeCompetitor: { id: 8228, name: "CS Constantine", score: -1 }, awayCompetitor: { id: 8229, name: "ASO Chlef", score: -1 } },
    { id: 4890788, competitionId: 560, startTime: "2026-11-29T17:00:00+00:00", statusGroup: 2, statusText: "Scheduled", gameTime: -1,
      homeCompetitor: { id: 8230, name: "JS Saoura", score: -1 }, awayCompetitor: { id: 8231, name: "Paradou AC", score: -1 } },
  ],
};
const s365Detail = { // real 4890784 shape, trimmed: 2 GOAL events + the 2 scorer members
  ttl: 300, game: {
    id: 4890784, competitionId: 560, startTime: "2026-11-23T18:00:00+00:00", statusGroup: 4, statusText: "Ended", gameTime: 90,
    homeCompetitor: { id: 8223, name: "JS Kabylie", score: 1 }, awayCompetitor: { id: 8218, name: "MC Alger", score: 1 },
    events: [
      { competitorId: 8223, gameTime: 85, playerId: 67693484, eventType: { id: 1, name: "Goal", subTypeId: 3, subTypeName: "Penalty" } },
      { competitorId: 8218, gameTime: 87, playerId: 613792, eventType: { id: 1, name: "Goal", subTypeId: 1, subTypeName: "Field Goal" } },
      { competitorId: 8218, gameTime: 10, playerId: 70942477, eventType: { id: 2, name: "Yellow Card", subTypeId: -1 } },
    ],
    members: [
      { id: 67693484, name: "Aimen Mahious" }, { id: 613792, name: "Mohamed Benkhemassa" },
      { id: 70942477, name: "Some Midfielder" },
    ],
  },
};
const s365DetailMismatch = { // score 2-1 but only 1 GOAL event -> scorers must be []
  game: {
    id: 4890784, competitionId: 560, startTime: KO, statusGroup: 4, statusText: "Ended", gameTime: 90,
    homeCompetitor: { id: 8223, name: "JS Kabylie", score: 2 }, awayCompetitor: { id: 8218, name: "MC Alger", score: 1 },
    events: [{ competitorId: 8223, gameTime: 85, playerId: 67693484, eventType: { id: 1, name: "Goal", subTypeId: 3 } }],
    members: [{ id: 67693484, name: "Aimen Mahious" }],
  },
};
const fmFixtures = { fixtures: [
  { id: 7000001, home: { name: "JS Kabylie", score: 1 }, away: { name: "MC Alger", score: 1 },
    status: { utcTime: KO, started: true, finished: true, ongoing: false } },
  { id: 7000002, home: { name: "ES Setif", score: 0 }, away: { name: "CR Belouizdad", score: 0 },
    status: { utcTime: KO, started: false, finished: false, ongoing: false } },
  { id: 7000003, home: { name: "CS Constantine" }, away: { name: "ASO Chlef" },
    status: { utcTime: KO, started: false, finished: false, reason: { long: "Postponed" } } },
  { id: 7000004, home: { name: "JS Saoura" }, away: { name: "Paradou AC" },
    status: { utcTime: "2026-11-29T17:00:00Z", started: false, finished: false } },
] };
const fmDetails = { // matchDetails for 7000001: 2 goals, header teams in feed orientation
  header: { teams: [{ name: "JS Kabylie" }, { name: "MC Alger" }] },
  content: { matchFacts: { events: { events: [
    { type: "Goal", time: 85, isHome: true, player: { name: "Aimen Mahious" }, goalDescription: "Penalty" },
    { type: "Goal", time: 87, isHome: false, player: { name: "Mohamed Benkhemassa" } },
    { type: "Yellow Card", time: 10, isHome: false, player: { name: "Some Midfielder" } },
  ] } } },
};
const tsdbDay = { events: [
  { idEvent: "2000001", dateEvent: "2026-11-28", strTime: "17:00:00", strHomeTeam: "JS Kabylie", strAwayTeam: "MC Alger", intHomeScore: "1", intAwayScore: "1" },
  { idEvent: "2000002", dateEvent: "2026-11-28", strTime: "19:30:00", strHomeTeam: "USM Alger", strAwayTeam: "MC Oran", intHomeScore: null, intAwayScore: null },
] };

// ---------- mocked network (mode switches per scenario) ----------
const mode = { s365: "ok", s365detail: "ok", fm: "ok", fmdetail: "ok", tsdb: "ok" }; // ok | fail | empty | r429
const fetchCount = { s365list: 0, s365detail: 0, fm: 0, fmdetail: 0, tsdb: 0 };
const resp = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });
const mockFetch = async (url) => {
  const u = String(url);
  if (u.includes("365scores.com/web/games/current")) { fetchCount.s365list++; if (mode.s365 === "fail") return resp(500, {}); if (mode.s365 === "empty") return resp(200, { games: [] }); return resp(200, s365Current); }
  if (u.includes("365scores.com/web/game/")) { fetchCount.s365detail++; if (mode.s365detail === "fail") return resp(500, {}); if (u.includes("gameId=4890785")) return resp(200, { game: { id: 4890785, competitionId: 560, startTime: KO, statusGroup: 3, statusText: "Live", gameTime: 67, homeCompetitor: { id: 8224, name: "ES Setif", score: 1 }, awayCompetitor: { id: 8225, name: "CR Belouizdad", score: 0 }, events: [
    { competitorId: 8224, gameTime: 67, playerId: 900001, eventType: { id: 1, name: "Goal", subTypeId: 1 } },
  ], members: [{ id: 900001, name: "Live Scorer" }] } }); return resp(200, s365Detail); }
  if (u.includes("fotmob.com/api/data/fixtures")) { fetchCount.fm++; if (mode.fm === "fail") return resp(500, {}); if (mode.fm === "empty") return resp(200, { fixtures: [] }); return resp(200, fmFixtures); }
  if (u.includes("fotmob.com/api/data/matchDetails")) { fetchCount.fmdetail++; if (mode.fmdetail === "fail") return resp(500, {}); return resp(200, fmDetails); }
  if (u.includes("thesportsdb.com")) { fetchCount.tsdb++; if (mode.tsdb === "r429") return resp(429, { error: "rate limit" }); if (mode.tsdb === "fail") return resp(500, {}); return resp(200, tsdbDay); }
  return resp(404, {});
};
globalThis.fetch = mockFetch;

// ---------- mock env (in-memory STATE, same shape as the Yanga harness) ----------
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    _store: store,
    SRC_FOOTBALL: initial.SRC_FOOTBALL,
    STATE: {
      get: async (k, fmt) => {
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); }, // activation §11: guardFlush needs it (KV path)
      delete: async (k) => { store.delete(k); },
    },
  };
}
const resetCounts = () => { for (const k of Object.keys(fetchCount)) fetchCount[k] = 0; };
const resetModes = () => { mode.s365 = "ok"; mode.s365detail = "ok"; mode.fm = "ok"; mode.fmdetail = "ok"; mode.tsdb = "ok"; };
const fresh = (flag = "1") => { resetModes(); resetCounts(); subReset(0); return fakeEnv({ SRC_FOOTBALL: flag }); };

// ---------- (1) 365Scores parse: list, day filter, statuses, scores ----------
{
  const games = srcFbParse365(s365Current);
  ok("1a 365 parse returns all 5 list games", games.length === 5, JSON.stringify(games.length));
  const fin = games.find((g) => g.id === "s365:4890784");
  ok("1b 365 finished game: 1-1, st post, lg alg", !!fin && fin.hs === 1 && fin.as === 1 && fin.st === "post" && fin.lg === "alg" && fin.home === "JS Kabylie" && fin.away === "MC Alger", JSON.stringify(fin));
  const live = games.find((g) => g.id === "s365:4890785");
  ok("1c 365 live game: st in, min 67, 1-0", !!live && live.st === "in" && live.min === 67 && live.hs === 1 && live.as === 0, JSON.stringify(live));
  const pre = games.find((g) => g.id === "s365:4890786");
  ok("1d 365 pre game: scores null, st pre", !!pre && pre.hs === null && pre.as === null && pre.st === "pre" && pre.min === null, JSON.stringify(pre));
  const pp = games.find((g) => g.id === "s365:4890787");
  ok("1e 365 postponed game parks as post", !!pp && pp.st === "post", JSON.stringify(pp));
  ok("1f 365 parse never throws on junk", srcFbParse365(null).length === 0 && srcFbParse365({}).length === 0 && srcFbParse365("x").length === 0);
}

// ---------- (2) 365Scores parse: detail scorers + scores-match rule ----------
{
  const [g] = srcFbParse365(s365Detail);
  ok("2a 365 detail: 2 scorers from events[] via members[]", g.scorers.length === 2, JSON.stringify(g.scorers));
  ok("2b 365 detail scorer 1: Mahious 85 home (penalty goal)", g.scorers[0]?.name === "Aimen Mahious" && g.scorers[0]?.min === 85 && g.scorers[0]?.team === "JS Kabylie", JSON.stringify(g.scorers[0]));
  ok("2c 365 detail scorer 2: Benkhemassa 87 away", g.scorers[1]?.name === "Mohamed Benkhemassa" && g.scorers[1]?.min === 87 && g.scorers[1]?.team === "MC Alger", JSON.stringify(g.scorers[1]));
  const [bad] = srcFbParse365(s365DetailMismatch);
  ok("2d scores-match rule: 2-1 score but 1 goal event -> scorers [] (score-only)", bad.scorers.length === 0, JSON.stringify(bad.scorers));
  ok("2e yellow cards are never scorers", !g.scorers.some((s) => s.name === "Some Midfielder"));
}

// ---------- (3) FotMob parse ----------
{
  const games = srcFbParseFotmob(fmFixtures);
  ok("3a fotmob parse returns 4 fixtures", games.length === 4, JSON.stringify(games.length));
  const fin = games.find((g) => g.id === "fm7000001");
  ok("3b fotmob finished: 1-1, st post, scorers [] pre-details", !!fin && fin.hs === 1 && fin.as === 1 && fin.st === "post" && fin.scorers.length === 0, JSON.stringify(fin));
  const pre = games.find((g) => g.id === "fm7000002");
  ok("3c fotmob pre: 0-0 scores kept, st pre", !!pre && pre.hs === 0 && pre.as === 0 && pre.st === "pre", JSON.stringify(pre));
  const pp = games.find((g) => g.id === "fm7000003");
  ok("3d fotmob postponed reason -> post", !!pp && pp.st === "post", JSON.stringify(pp));
  ok("3e fotmob parse accepts bundle shape too", srcFbParseFotmob({ leagues: [{ matches: fmFixtures.fixtures }] }).length === 4);
  ok("3f fotmob parse never throws on junk", srcFbParseFotmob(null).length === 0 && srcFbParseFotmob({}).length === 0);
}

// ---------- (4) TheSportsDB parse: schedule/IDs only, never scores ----------
{
  const games = srcFbParseTsdb(tsdbDay);
  ok("4a tsdb parse returns 2 fixtures", games.length === 2, JSON.stringify(games.length));
  ok("4b tsdb never carries scores (hs/as null even when payload has 1-1)", games.every((g) => g.hs === null && g.as === null && g.scorers.length === 0), JSON.stringify(games));
  ok("4c tsdb scored fixture -> st post, unscored -> st pre", games[0].st === "post" && games[1].st === "pre", JSON.stringify(games.map((g) => g.st)));
  ok("4d tsdb ids are tsdb:t-prefixed", games[0].id === "tsdb:t2000001", games[0].id);
  ok("4e tsdb parse never throws on junk", srcFbParseTsdb(null).length === 0 && srcFbParseTsdb({ events: null }).length === 0);
}

// ---------- (5) entry: primary path, day filter, details attach, KV cache ----------
{
  const env = fresh();
  const out = await srcFootballAlgDay(env, YMD);
  ok("5a entry via 365scores, ok true", out.ok === true && out.via === "365scores", JSON.stringify(out.via));
  ok("5b entry filters to the Algiers day (4 of 5 list games)", out.games.length === 4, JSON.stringify(out.games.map((g) => g.id)));
  const fin = out.games.find((g) => g.id === "s365:4890784");
  ok("5c fetcher attaches detail scorers to the finished game", !!fin && fin.scorers.length === 2 && fin.scorers[0].name === "Aimen Mahious", JSON.stringify(fin?.scorers));
  const live = out.games.find((g) => g.id === "s365:4890785");
  ok("5d fetcher attaches detail scorers to the live game too", !!live && live.scorers.length === 1 && live.scorers[0].name === "Live Scorer" && live.scorers[0].min === 67, JSON.stringify(live?.scorers));
  const before = { ...fetchCount };
  const out2 = await srcFootballAlgDay(env, YMD);
  ok("5e second call same day is KV-cached (no new 365 list fetch)", fetchCount.s365list === before.s365list && out2.via === "365scores", `list ${before.s365list}->${fetchCount.s365list}`);
  ok("5f 365 list cached under srcfb:365 key with TTL 300", env._store.has("srcfb:365:" + YMD), [...env._store.keys()].join(","));
}

// ---------- (6) failover order ----------
{
  const env = fresh(); mode.s365 = "fail";
  const out = await srcFootballAlgDay(env, YMD);
  ok("6a primary fail -> alt1 fotmob", out.ok === true && out.via === "fotmob" && out.games.length === 3, JSON.stringify({ via: out.via, n: out.games.length }));
  const fin = out.games.find((g) => g.id === "fm7000001");
  ok("6b fotmob path attaches matchDetails scorers", !!fin && fin.scorers.length === 2 && fin.scorers[1].name === "Mohamed Benkhemassa", JSON.stringify(fin?.scorers));
}
{
  const env = fresh(); mode.s365 = "fail"; mode.fm = "fail";
  const out = await srcFootballAlgDay(env, YMD);
  ok("6c alt1 fail -> alt2 tsdb (schedule only)", out.ok === true && out.via === "tsdb" && out.games.length === 2 && out.games.every((g) => g.hs === null), JSON.stringify({ via: out.via, n: out.games.length }));
}
{
  const env = fresh(); mode.s365 = "fail"; mode.fm = "fail"; mode.tsdb = "fail";
  const out = await srcFootballAlgDay(env, YMD);
  ok("6d all legs fail -> via none, ok false, games []", out.ok === false && out.via === "none" && out.games.length === 0, JSON.stringify(out));
}

// ---------- (7) flag OFF short-circuit ----------
{
  const env = fresh("0");
  const out = await srcFootballAlgDay(env, YMD);
  ok("7a flag OFF -> via off, ok false, no fetch at all", out.ok === false && out.via === "off" && out.games.length === 0 && Object.values(fetchCount).every((n) => n === 0), JSON.stringify({ via: out.via, fetchCount }));
  ok("7b SRC_FOOTBALL_ON is true for unset/\"\"/1, false only for 0/false (activation default ON)", SRC_FOOTBALL_ON({}) === true && SRC_FOOTBALL_ON({ SRC_FOOTBALL: undefined }) === true && SRC_FOOTBALL_ON({ SRC_FOOTBALL: "" }) === true && SRC_FOOTBALL_ON({ SRC_FOOTBALL: "0" }) === false && SRC_FOOTBALL_ON({ SRC_FOOTBALL: "false" }) === false && SRC_FOOTBALL_ON({ SRC_FOOTBALL: "1" }) === true && SRC_FOOTBALL_ON({ SRC_FOOTBALL: "true" }) === true);
}

// ---------- (8) empty day + TSDB 429 never throws ----------
{
  const env = fresh(); mode.s365 = "empty";
  const out = await srcFootballAlgDay(env, YMD);
  ok("8a empty 365 day -> via 365scores, games [] (confirmed empty, not a failure)", out.ok === true && out.via === "365scores" && out.games.length === 0, JSON.stringify(out));
}
{
  const env = fresh(); mode.s365 = "fail"; mode.fm = "fail"; mode.tsdb = "r429";
  let out = null, threw = false;
  try { out = await srcFootballAlgDay(env, YMD); } catch { threw = true; }
  ok("8b TSDB 429 never throws; entry falls through to via none", !threw && out && out.via === "none" && out.ok === false, JSON.stringify(out));
  const env429 = fresh(); mode.tsdb = "r429";
  const t = await srcFbFetchTsdb(env429, YMD);
  ok("8c srcFbFetchTsdb returns null on 429 (never throws, never claims scores)", t === null);
}
{
  const env = fresh(); mode.s365 = "fail"; mode.fm = "empty";
  const out = await srcFootballAlgDay(env, YMD);
  ok("8d empty fotmob day -> via fotmob, games []", out.ok === true && out.via === "fotmob" && out.games.length === 0, JSON.stringify(out));
}

// ---------- (9) subrequest budget: details skipped at the cap, list still returns ----------
{
  const env = fresh(); subReset(env, 44); // 1 left: list fetch consumes it, details must be skipped
  const out = await srcFootballAlgDay(env, YMD);
  ok("9a budget-exhausted tick still returns the list (scorers []), via 365scores", out.ok === true && out.via === "365scores" && out.games.length === 4 && out.games.every((g) => g.scorers.length === 0), JSON.stringify({ via: out.via, n: out.games.length, subs: subCount(env) }));
  ok("9b no detail fetches happened at the budget cap", fetchCount.s365detail === 0, `details ${fetchCount.s365detail}`);
}

// ---------- (10) fetchers never throw ----------
{
  globalThis.fetch = async () => { throw new Error("network down"); };
  const env = fresh();
  let r1 = null, r2 = null, r3 = null, threw = false;
  try { r1 = await srcFbFetch365(env, YMD); r2 = await srcFbFetchFotmob(env, YMD); r3 = await srcFbFetchTsdb(env, YMD); } catch { threw = true; }
  ok("10a all three fetchers return null (never throw) when fetch throws", !threw && r1 === null && r2 === null && r3 === null, JSON.stringify([r1, r2, r3]));
  globalThis.fetch = mockFetch; // restore for the activation section below
}

// ---------- (11) activation: flag default ON + espnEvents wiring ----------
// Findings (mirror read 28 Nov): kickoffTick serves Algeria through NEITHER loop
// (alg is src:"tsdb" — excluded from the !src ESPN loop and from the src:"fotmob"
// loop; koFetchDay is ESPN-only and never called for alg), and the fotmobDay KO
// loop serves sau.1/egy.1 only. The ONLY Algeria day-fetch in the worker is
// espnEvents(env, "alg", dates) -> tsdbEvents (schedule-only, no scores/minutes/
// scorers). The leg is wired there: single-day calls try it FIRST, anything else
// falls back to tsdbEvents unchanged. A fresh env per block (the leg KV-caches).
const freshUnset = () => { resetModes(); resetCounts(); subReset(0); return fakeEnv({}); }; // SRC_FOOTBALL absent
const guardLines = async (env) => { await guardFlush(env); const v = await env.STATE.get("guard:log"); return v ? JSON.parse(v) : []; };
{
  const env = freshUnset();
  const out = await srcFootballAlgDay(env, YMD);
  ok("11a flag UNSET -> leg fetches (default ON): via 365scores, 4 games", out.ok === true && out.via === "365scores" && out.games.length === 4 && fetchCount.s365list === 1, JSON.stringify({ via: out.via, n: out.games.length, list: fetchCount.s365list }));
}
{
  const env = fresh("false");
  const out = await srcFootballAlgDay(env, YMD);
  ok("11b flag \"false\" -> off, zero fetches (same as \"0\")", out.ok === false && out.via === "off" && Object.values(fetchCount).every((n) => n === 0), JSON.stringify({ via: out.via, fetchCount }));
}
{
  const env = freshUnset();
  const ev = await espnEvents(env, "alg", YMD);
  ok("11c espnEvents alg flows the leg into the day-fetch shape (4 events)", ev.length === 4 && ev.every((e) => e.date && e.st && e.home && e.away && e.pop === 1 && e.lg === "alg"), JSON.stringify(ev.map((e) => e.id)));
  const fin = ev.find((e) => e.id === "s365:4890784");
  ok("11d day shape carries scores + detail scorers (finished 1-1, Mahious 85')", !!fin && fin.hs === 1 && fin.as === 1 && fin.st === "post" && fin.scorers.length === 2 && fin.scorers[0].name === "Aimen Mahious" && fin.scorers[0].min === 85, JSON.stringify(fin));
  const live = ev.find((e) => e.id === "s365:4890785");
  ok("11e day shape carries live state (st in, min 67) the TSDB path never had", !!live && live.st === "in" && live.min === 67 && live.hs === 1 && live.as === 0, JSON.stringify(live));
  const pre = ev.find((e) => e.id === "s365:4890786");
  ok("11f day shape carries pre state (scores null) + ISO date", !!pre && pre.st === "pre" && pre.hs === null && pre.as === null && pre.date === "2026-11-28T19:30:00.000Z", JSON.stringify(pre));
  ok("11g no duplicate fixtures (4 unique ids) and TSDB never fetched on the leg path", new Set(ev.map((e) => e.id)).size === 4 && fetchCount.tsdb === 0, `ids ${ev.map((e) => e.id).join(",")} tsdb ${fetchCount.tsdb}`);
  await guardFlush(env); env._store.delete("guard:log"); // drain earlier lines (failover src_fb_fail from §6/§8), then re-run: the cached leg still logs its summary
  const ev2 = await espnEvents(env, "alg", YMD);
  const lines = await guardLines(env);
  const tick = lines.find((l) => l.what === "src_fb_tick");
  ok("11h tick summary guard-logged (src_fb_tick, via + games count)", !!tick && /365scores/.test(tick.text || "") && /4 games/.test(tick.text || "") && ev2.length === 4, JSON.stringify(tick));
}
{
  const env = freshUnset(); mode.s365 = "fail";
  const ev = await espnEvents(env, "alg", YMD);
  const fin = ev.find((e) => e.id === "fm7000001");
  ok("11i failover INSIDE the day-fetch: 365 down -> fotmob games flow (3 events)", ev.length === 3 && ev.every((e) => e.id.startsWith("fm")) && !!fin && fin.scorers.length === 2 && fin.scorers[1].name === "Mohamed Benkhemassa", JSON.stringify({ n: ev.length, fin: fin?.scorers }));
}
{
  const env = fresh("0"); // leg off -> the existing tsdbEvents path, unchanged
  const ev = await espnEvents(env, "alg", YMD);
  ok("11j leg off -> fallback is the existing tsdbEvents path (2 schedule-only events)", ev.length === 2 && ev[0].id === "t2000001" && ev[0].st === "post" && ev[1].id === "t2000002" && ev[1].st === "pre" && ev.every((e) => e.hs === undefined && e.pop === 1), JSON.stringify(ev));
  ok("11k fallback fetched TSDB only (365 leg never tried while off)", fetchCount.s365list === 0 && fetchCount.tsdb === 1, JSON.stringify(fetchCount));
}
{
  const env = freshUnset();
  const ev = await espnEvents(env, "alg", YMD + "-20261130"); // standingsRun range: leg cannot serve it
  ok("11l multi-day range keeps the existing path (leg never tried, 3 days x 2 TSDB events)", ev.length === 6 && fetchCount.s365list === 0 && fetchCount.fm === 0 && fetchCount.tsdb === 3, JSON.stringify({ n: ev.length, fetchCount }));
}
{
  const saveFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("network down"); };
  const env = freshUnset();
  let ev = null, threw = false;
  try { ev = await espnEvents(env, "alg", YMD); } catch { threw = true; }
  ok("11m espnEvents alg never throws when every fetch throws (leg none -> TSDB [] )", !threw && Array.isArray(ev) && ev.length === 0, JSON.stringify(ev));
  globalThis.fetch = saveFetch;
}

console.log(`\nfootball-src: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
