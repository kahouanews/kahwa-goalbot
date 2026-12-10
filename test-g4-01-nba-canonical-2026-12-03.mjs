// test-g4-01-nba-canonical-2026-12-03 — G4-01 (Wave 6): canonical NBA identity.
// The per-game claim is the derived key nba:ft:v1:<YYYYMMDD>:<AAA>-<BBB>
// (ET date + sorted tricodes), never the leg's ephemeral game id.
// Offline, mocked KV + mocked legs; no live publishing; Sports stays stopped.
// NOTE: claimOnce keeps an isolate-memory copy (CLAIM_MEM, module-level), so
// every posting block below uses a DIFFERENT pair/cid — reusing one cid
// across blocks would read as a dup even with a fresh env.
// Run: node test-g4-01-nba-canonical-2026-12-03.mjs (exit 1 on any FAIL)
import {
  nbaCanonicalId, nbaSameGame, nbaResolveTri, nbaEtDate, nbaPreDispatchFailure,
  NBA_ID_LEGACY_UNTIL, NBA_SERIES_PHASES, nbaSeriesLine, nbaSeriesRecord,
  nbaSummaryTick, nbaGameTick, srcNbaParseS3, srcNbaParse365, nbaParseEvent,
  bufferPost, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;

// ---------- mock env: NO QUOTA (claims + counters live in STATE, observable) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const readLog = [], putLog = [];
  const STATE = {
    get: async (k, t) => { readLog.push(k); const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, o) => { putLog.push({ k, v: String(v), o: o || null }); store.set(k, String(v)); },
    putBatched: async (k, v, o) => { putLog.push({ k, v: String(v), o: o || null }); store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ENABLED: "true", KV_BUDGET: "false", ...vars, STATE, _store: store, _readLog: readLog, _putLog: putLog };
}
const drainGuard = async (env) => { await guardFlush(env); };
const guardWhats = async (env) => { await guardFlush(env); try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; } };

// ---------- ESPN fixture builders (same shape as the real 25 Nov payload) ----------
const T = (id, name, short, abbr) => ({ id, name, short, abbr });
const LAL = T("13", "Los Angeles Lakers", "Lakers", "LAL");
const BOS = T("2", "Boston Celtics", "Celtics", "BOS");
const MIA = T("14", "Miami Heat", "Heat", "MIA");
const NYK = T("18", "New York Knicks", "Knicks", "NYK");
const GSW = T("9", "Golden State Warriors", "Warriors", "GSW");
const SAC = T("23", "Sacramento Kings", "Kings", "SAC");
const PHI = T("20", "Philadelphia 76ers", "76ers", "PHI");
const ORL = T("19", "Orlando Magic", "Magic", "ORL");
const MIN = T("16", "Minnesota Timberwolves", "Timberwolves", "MIN");
const OKC = T("25", "Oklahoma City Thunder", "Thunder", "OKC");
const HOU = T("10", "Houston Rockets", "Rockets", "HOU");
const IND = T("11", "Indiana Pacers", "Pacers", "IND");
const DAL = T("6", "Dallas Mavericks", "Mavericks", "DAL");
const DEN = T("7", "Denver Nuggets", "Nuggets", "DEN");
function mkCompetitor(team, score, homeAway) {
  return { homeAway, score: String(score), winner: undefined, team: { id: team.id, displayName: team.name, shortDisplayName: team.short, abbreviation: team.abbr }, linescores: [] };
}
function mkEvent(id, home, away, hs, as, tipISO) {
  return { id: String(id), date: tipISO,
    status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final", completed: true } },
    competitions: [{ status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final", completed: true } },
      competitors: [mkCompetitor(home, hs, "home"), mkCompetitor(away, as, "away")] }] };
}
// S3 / 365 shapes for the same game (MIA @ NYK, Final 108-105, tip 2026-11-28T00:00Z)
const S3_GAME = { gameId: "0022600064", gameCode: "20261127/MIANYK", gameStatus: 3, gameStatusText: "Final", period: 4, gameClock: "", gameTimeUTC: "2026-11-28T00:00:00Z", gameEt: "2026-11-27T19:00:00Z",
  homeTeam: { teamId: 1610612752, teamName: "Knicks", teamCity: "New York", teamTricode: "NYK", score: 105 },
  awayTeam: { teamId: 1610612748, teamName: "Heat", teamCity: "Miami", teamTricode: "MIA", score: 108 },
  gameLeaders: { homeLeaders: { name: "Jalen Brunson", teamTricode: "NYK", points: 27 }, awayLeaders: { name: "Giannis Antetokounmpo", teamTricode: "MIA", points: 22 } } };
const T365_GAME = { id: 1234567, sportId: 2, competitionId: 103, startTime: "2026-11-28T00:00:00+00:00",
  statusGroup: 4, statusText: "Final", shortStatusText: "Final", gameTime: -1, gameTimeDisplay: "",
  homeCompetitor: { id: 111, name: "New York Knicks", symbolicName: "NYK", score: 105 },
  awayCompetitor: { id: 222, name: "Miami Heat", symbolicName: "MIA", score: 108 } };

// ---------- fetch stub: ESPN boards by dates=, Zernio success, else throw ----------
let boards = {}; // dates -> { events: [...] }
let publishMode = "throw"; // "zernio-ok" | "throw"
const zOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };
const espnResp = (p) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => p, text: async () => JSON.stringify(p) });
function stubFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("site.api.espn.com")) { const m = u.match(/dates=(\d{8})/); return espnResp(boards[m ? m[1] : ""] || { events: [] }); }
    if (publishMode === "zernio-ok") return zOk; // any publish leg succeeds (scorer-test pattern)
    throw new Error("unexpected fetch: " + u);
  };
}
const CUP_DAY = "20261204", CUP_TIP = "2026-12-04T01:00:00Z", CUP_NOW = Date.parse("2026-12-04T02:00:00Z");
const CID_CUP = "nba:ft:v1:20261203:BOS-LAL"; // LAL-BOS, tip 01:00Z 4 Dec = 20:00 ET 3 Dec

console.log("== (1) canonical key: one cid across all three legs ==");
{
  const espn = nbaParseEvent(mkEvent("401809999", LAL, BOS, 112, 108, CUP_TIP));
  const s3 = srcNbaParseS3({ scoreboard: { games: [{ ...S3_GAME, gameTimeUTC: CUP_TIP, gameEt: "2026-12-03T20:00:00Z" }] } })[0];
  const b365 = srcNbaParse365({ games: [{ ...T365_GAME, id: 9990001, startTime: CUP_TIP,
    homeCompetitor: { id: 111, name: "Los Angeles Lakers", symbolicName: "LAL", score: 112 },
    awayCompetitor: { id: 222, name: "Boston Celtics", symbolicName: "BOS", score: 108 } }] })[0];
  const rE = nbaCanonicalId(espn, CUP_DAY), rS = nbaCanonicalId(s3, CUP_DAY), rB = nbaCanonicalId(b365, CUP_DAY);
  check("ESPN leg resolves to nba:ft:v1:20261203:BOS-LAL, high confidence", rE.cid === CID_CUP && rE.confidence === "high", JSON.stringify(rE));
  check("S3 leg resolves to the SAME cid as the 365 leg (MIA-NYK game)", rS.cid === "nba:ft:v1:20261203:MIA-NYK", JSON.stringify(rS));
  check("365 leg resolves to the SAME cid as the ESPN leg", rB.cid === CID_CUP, JSON.stringify(rB));
  check("parsers carry tricodes (homeTri/awayTri)", espn.homeTri === "LAL" && espn.awayTri === "BOS" && s3.homeTri === "NYK" && b365.homeTri === "LAL", JSON.stringify([espn.homeTri, s3.homeTri, b365.homeTri]));
  const mia = nbaCanonicalId(nbaParseEvent({ id: "1", date: "2026-11-28T00:00:00Z", status: { type: { state: "post", name: "STATUS_FINAL", completed: true } }, competitions: [{ status: { type: { state: "post", name: "STATUS_FINAL", completed: true } }, competitors: [
    { homeAway: "home", team: { id: "1610612752", displayName: "New York Knicks" }, score: "105" },
    { homeAway: "away", team: { id: "1610612748", displayName: "Miami Heat" }, score: "108" }] }] }), "20261128");
  check("S3/ESPN NBA-official ids resolve (1610612752 -> NYK)", mia.cid === "nba:ft:v1:20261127:MIA-NYK", JSON.stringify(mia));
}

console.log("== (2) resolution order: id -> tricode -> name -> nickname ==");
{
  check("ESPN small id 13 -> LAL", nbaResolveTri({ id: "13", name: "Los Angeles Lakers" }) === "LAL");
  check("NBA-official id 1610612747 -> LAL", nbaResolveTri({ id: "1610612747" }) === "LAL");
  check("tricode LAL -> LAL", nbaResolveTri("LAL") === "LAL");
  check("full name -> LAL", nbaResolveTri("Los Angeles Lakers") === "LAL");
  check("nickname Lakers -> LAL", nbaResolveTri("Lakers") === "LAL");
  check("365 alias Los Angeles Clippers -> LAC", nbaResolveTri("Los Angeles Clippers") === "LAC");
  check("Arabic name -> LAL", nbaResolveTri("لوس أنجلوس ليكرز") === "LAL");
  check("ESPN alt abbr GS -> GSW, SA -> SAS, NY -> NYK", nbaResolveTri("GS") === "GSW" && nbaResolveTri("SA") === "SAS" && nbaResolveTri("NY") === "NYK");
  check("unknown team -> empty (unresolvable)", nbaResolveTri("Springfield Atoms") === "" && nbaResolveTri({ id: "999999", name: "Springfield Atoms" }) === "");
  check("365 live-verified id 1316 -> SAS, 1300 -> BOS", nbaResolveTri({ id: "1316" }) === "SAS" && nbaResolveTri({ id: "1300" }) === "BOS");
}

console.log("== (3) ET date: Intl America/New_York, -8h fallback documented ==");
{
  check("01:00Z 4 Dec -> ET 20261203", nbaEtDate(Date.parse("2026-12-04T01:00:00Z")).et === "20261203");
  check("05:30Z 4 Dec -> ET 20261204", nbaEtDate(Date.parse("2026-12-04T05:30:00Z")).et === "20261204");
  check("04:59Z 4 Dec -> ET 20261203 (23:59 ET)", nbaEtDate(Date.parse("2026-12-04T04:59:00Z")).et === "20261203");
  check("missing tip -> empty + fromTip false", nbaEtDate(NaN).et === "" && nbaEtDate(NaN).fromTip === false);
  const noTip = nbaCanonicalId({ home: "Los Angeles Lakers", away: "Boston Celtics", homeId: "13", awayId: "2", date: "" }, CUP_DAY);
  check("tip missing -> low confidence, ET date from tick day", noTip.cid === "nba:ft:v1:20261204:BOS-LAL" && noTip.confidence === "low", JSON.stringify(noTip)); // the tick day IS the fallback date (20261204), not the 01:00Z tip's ET date (20261203) — a tip-less game has no tip to convert
  const noDate = nbaCanonicalId({ home: "Los Angeles Lakers", away: "Boston Celtics", homeId: "13", awayId: "2", date: "" }, "");
  check("tip missing + no day hint -> unresolvable (date)", noDate.cid === null && noDate.confidence === "none", JSON.stringify(noDate));
  const unk = nbaCanonicalId({ home: "Springfield Atoms", away: "Boston Celtics", homeId: "", awayId: "2", date: CUP_TIP }, CUP_DAY);
  check("unknown team -> unresolvable (team)", unk.cid === null && unk.confidence === "none", JSON.stringify(unk));
}

console.log("== (4) nbaSameGame adjudication ==");
{
  const gA = nbaParseEvent(mkEvent("401809999", LAL, BOS, 112, 108, CUP_TIP));
  const gB = nbaParseEvent(mkEvent("0022600999", LAL, BOS, 112, 108, CUP_TIP));
  check("same pair, same tip -> same game", nbaSameGame(gA, gB) === true);
  const gLate = nbaParseEvent(mkEvent("0022600998", LAL, BOS, 112, 108, "2026-12-04T03:30:00Z"));
  check("same pair, tip 2.5h apart -> same game", nbaSameGame(gA, gLate) === true);
  const gFar = nbaParseEvent(mkEvent("0022600997", LAL, BOS, 118, 110, "2026-12-04T20:00:00Z"));
  check("same pair, tip 19h apart + different score -> NOT same game", nbaSameGame(gA, gFar) === false);
  const gFarSameScore = nbaParseEvent(mkEvent("0022600996", LAL, BOS, 112, 108, "2026-12-04T20:00:00Z"));
  check("same pair, tip 19h apart but equal final score -> same game (score fallback)", nbaSameGame(gA, gFarSameScore) === true);
  const gOther = nbaParseEvent(mkEvent("0022600995", GSW, BOS, 120, 108, CUP_TIP));
  check("different pair -> NOT same game", nbaSameGame(gA, gOther) === false);
}

console.log("== (5) leg flip: S3/ESPN id change cannot duplicate ==");
{
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
  publishMode = "zernio-ok"; boards = { [CUP_DAY]: { events: [mkEvent("401809999", LAL, BOS, 112, 108, CUP_TIP)] } }; stubFetch();
  const out1 = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
  const e1 = out1.find((x) => x && String(x.id) === "401809999");
  check("tick 1 (leg A) posts", !!e1 && e1.posted === true && e1.cid === CID_CUP, JSON.stringify(e1));
  check("tick 1 claim is on the canonical cid, value carries leg A", (await env.STATE.get(CID_CUP) || "").startsWith("401809999@"), String(await env.STATE.get(CID_CUP)));
  check("tick 1 dual-writes the legacy key inside the window", env._putLog.some((p) => p.k === "nba:ft:401809999"), JSON.stringify(env._putLog.map((p) => p.k)));
  check("tick 1 threads dedupKey to the pub: backstop (12h)", env._putLog.some((p) => p.k === "pub:" + CID_CUP && p.o && p.o.expirationTtl === 43200), JSON.stringify(env._putLog.filter((p) => p.k.startsWith("pub:"))));
  // leg flip: same game, new leg id B, served on the next Cup day board
  boards = { "20261205": { events: [mkEvent("0022600999", LAL, BOS, 112, 108, CUP_TIP)] } };
  const out2 = await nbaGameTick(env, { day: "20261205", now: Date.parse("2026-12-04T03:00:00Z") });
  const e2 = out2.find((x) => x && String(x.id) === "0022600999");
  check("tick 2 (leg B) is a dup, NOT a second post", !!e2 && e2.skip === "dup" && !e2.posted && e2.cid === CID_CUP, JSON.stringify(e2));
  check("no second post across both ticks", out1.filter((x) => x.posted).length === 1 && out2.filter((x) => x.posted).length === 0, JSON.stringify([out1.length, out2.length]));
  const flipRow = JSON.parse((await env.STATE.get("nba_leg_flip:" + CID_CUP)) || "null");
  check("nba_leg_flip guard row names both leg ids", !!flipRow && flipRow.postedLeg === "401809999" && flipRow.currentLeg === "0022600999" && flipRow.cid === CID_CUP, JSON.stringify(flipRow));
  check("nba_dup_suppressed counter incremented", (await env.STATE.get("nba_dup_suppressed:20261203")) === "1", String(await env.STATE.get("nba_dup_suppressed:20261203")));
  const log = await guardWhats(env);
  check("guard log has NBA_ID_FLIP", log.some((l) => l.what === "nba_leg_flip" && /NBA_ID_FLIP/.test(l.text || "")), JSON.stringify(log.map((l) => l.what)));
  globalThis.fetch = realFetch;
}

console.log("== (6) same pair, two legs, same ET date, different tips -> one cid, one post ==");
{
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
  publishMode = "zernio-ok";
  boards = { [CUP_DAY]: { events: [mkEvent("401810010", MIA, NYK, 108, 105, CUP_TIP), mkEvent("0022600010", MIA, NYK, 108, 105, "2026-12-04T03:30:00Z")] } }; stubFetch();
  const out = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
  check("one post total", out.filter((x) => x.posted).length === 1, JSON.stringify(out));
  check("second leg is a dup on the same cid", out.filter((x) => x.skip === "dup" && x.cid === "nba:ft:v1:20261203:MIA-NYK").length === 1, JSON.stringify(out));
  globalThis.fetch = realFetch;
}

console.log("== (7) same pair twice on one ET date -> both blocked, collision logged ==");
{
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
  publishMode = "zernio-ok";
  // tips 21:00Z Dec 3 (16:00 ET) and 04:00Z Dec 4 (23:00 ET): same ET date Dec 3,
  // 7h apart with different scores -> NOT the same game -> collision.
  boards = { [CUP_DAY]: { events: [mkEvent("401810020", GSW, SAC, 112, 108, "2026-12-03T21:00:00Z"), mkEvent("0022600020", GSW, SAC, 118, 110, "2026-12-04T04:00:00Z")] } }; stubFetch();
  const out = await nbaGameTick(env, { day: CUP_DAY, now: Date.parse("2026-12-04T05:00:00Z") });
  check("zero posts", out.filter((x) => x.posted).length === 0, JSON.stringify(out));
  check("both games blocked as collision", out.filter((x) => x.skip === "collision").length === 2, JSON.stringify(out));
  const log = await guardWhats(env);
  check("collision logged loudly", log.some((l) => l.what === "nba_id_collision" && /NBA_ID_COLLISION/.test(l.text || "")), JSON.stringify(log.map((l) => l.what)));
  globalThis.fetch = realFetch;
}

console.log("== (8) unresolvable game -> fail closed, counted, loud ==");
{
  const env = makeEnv();
  publishMode = "throw";
  boards = { [CUP_DAY]: { events: [mkEvent("401810001", T("", "Springfield Atoms", "Atoms", "SPR"), BOS, 100, 98, CUP_TIP)] } }; stubFetch();
  const out = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
  const e = out.find((x) => x && String(x.id) === "401810001");
  check("unresolvable game is not posted", !!e && !e.posted && e.skip === "unmapped", JSON.stringify(e));
  check("nba_id_unmapped counter incremented", (await env.STATE.get("nba_id_unmapped:20261204")) === "1", String(await env.STATE.get("nba_id_unmapped:20261204")));
  const log = await guardWhats(env);
  check("guard log has NBA_ID_UNMAPPED", log.some((l) => l.what === "nba_id_unmapped" && /NBA_ID_UNMAPPED/.test(l.text || "")), JSON.stringify(log.map((l) => l.what)));
  globalThis.fetch = realFetch;
}

console.log("== (9) date confidence: tip missing -> neighbour probe; tip present -> no probe ==");
{
  const env = makeEnv();
  publishMode = "throw";
  const noTipGame = mkEvent("401810002", LAL, BOS, 112, 108, CUP_TIP); noTipGame.date = "";
  boards = { [CUP_DAY]: { events: [noTipGame] } }; stubFetch();
  env._readLog.length = 0;
  const out = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW, dry: true });
  const neighbourReads = env._readLog.filter((k) => k === "nba:ft:v1:20261203:BOS-LAL" || k === "nba:ft:v1:20261205:BOS-LAL");
  check("low confidence probes both neighbour days", neighbourReads.length === 2, JSON.stringify(env._readLog.filter((k) => k.startsWith("nba:ft:v1:"))));
  check("low-confidence game still resolves (dry) on the tick-day cid", out.some((x) => x && x.dry === true && x.cid === "nba:ft:v1:20261204:BOS-LAL"), JSON.stringify(out));
  const env2 = makeEnv();
  boards = { [CUP_DAY]: { events: [mkEvent("401809999", LAL, BOS, 112, 108, CUP_TIP)] } };
  env2._readLog.length = 0;
  await nbaGameTick(env2, { day: CUP_DAY, now: CUP_NOW, dry: true });
  check("high confidence probes NO neighbour day", !env2._readLog.some((k) => k === "nba:ft:v1:20261203:BOS-LAL" || k === "nba:ft:v1:20261205:BOS-LAL"), JSON.stringify(env2._readLog.filter((k) => k.startsWith("nba:ft:v1:"))));
  globalThis.fetch = realFetch;
}

console.log("== (10) Cup QF writes no series record; playoff series game does ==");
{
  // Cup QF, successful post -> no nba:series:* write
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
  publishMode = "zernio-ok";
  boards = { [CUP_DAY]: { events: [mkEvent("401810030", PHI, ORL, 118, 110, CUP_TIP)] } }; stubFetch();
  const out = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
  check("Cup QF posts", out.some((x) => x.posted === true), JSON.stringify(out));
  check("Cup QF writes no series record", ![...env._store.keys()].some((k) => k.startsWith("nba:series:")), JSON.stringify([...env._store.keys()]));
  // conf-semi, two games same pair -> byGame map, wins derived by counting
  const env2 = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
  boards = {
    "20270503": { events: [mkEvent("401810100", LAL, BOS, 112, 108, "2027-05-04T01:00:00Z")] },
    "20270505": { events: [mkEvent("401810101", LAL, BOS, 110, 115, "2027-05-06T01:00:00Z")] },
  };
  await nbaGameTick(env2, { day: "20270503", now: Date.parse("2027-05-04T02:00:00Z") });
  await nbaGameTick(env2, { day: "20270505", now: Date.parse("2027-05-06T02:00:00Z") });
  const rec = JSON.parse((await env2.STATE.get("nba:series:BOS-LAL")) || "null");
  check("series record is a byGame map (cid -> winner)", !!rec && !!rec.byGame && rec.byGame["nba:ft:v1:20270503:BOS-LAL"] === "LAL" && rec.byGame["nba:ft:v1:20270505:BOS-LAL"] === "BOS", JSON.stringify(rec));
  const g2 = { home: "Los Angeles Lakers", away: "Boston Celtics", homeId: "13", awayId: "2", homeTri: "LAL", awayTri: "BOS", hs: 110, as: 115, cid: "nba:ft:v1:20270505:BOS-LAL" };
  const line = await nbaSeriesLine(env2, g2, "conf-semi", false);
  check("wins derived by counting: 1-1 tie line", /متعادلة 1–1/.test(line), line);
  const lineThis = await nbaSeriesLine(env2, g2, "conf-semi", true);
  check("includeThis does not double-count an already-recorded game", /متعادلة 1–1/.test(lineThis), lineThis);
  globalThis.fetch = realFetch;
}

console.log("== (11) series conflict: first kept, WARN, lead suppressed ==");
{
  const env = makeEnv();
  const g1 = { id: "401810100", date: "2027-05-04T01:00:00Z", home: "Los Angeles Lakers", away: "Boston Celtics", homeId: "13", awayId: "2", homeTri: "LAL", awayTri: "BOS", hs: 112, as: 108, cid: "nba:ft:v1:20270503:BOS-LAL" };
  const g1flip = { ...g1, hs: 108, as: 112 }; // same cid, other leg says BOS won
  await nbaSeriesRecord(env, g1);
  await nbaSeriesRecord(env, g1flip);
  const rec = JSON.parse((await env.STATE.get("nba:series:BOS-LAL")) || "null");
  check("conflict keeps the first winner", !!rec && rec.byGame["nba:ft:v1:20270503:BOS-LAL"] === "LAL" && !!rec.conflict, JSON.stringify(rec));
  check("nba_series_conflict counter incremented", (await env.STATE.get("nba_series_conflict:20270503")) === "1", String(await env.STATE.get("nba_series_conflict:20270503")));
  const line = await nbaSeriesLine(env, g1, "conf-semi", false);
  check("lead suppressed while the conflict stands", line === "", JSON.stringify(line));
  const log = await guardWhats(env);
  check("guard log has NBA_SERIES_CONFLICT", log.some((l) => l.what === "nba_series_conflict" && /NBA_SERIES_CONFLICT/.test(l.text || "")), JSON.stringify(log.map((l) => l.what)));
}

console.log("== (12) pub: backstop: drifted caption caught by dedupKey (12h); others stay 1h ==");
{
  const env = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "k" });
  const bufOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  globalThis.fetch = async (url) => { if (String(url).includes("api.buffer.com")) return bufOk; throw new Error("unexpected fetch: " + url); };
  const cap1 = "🏀 لوس أنجلوس ليكرز يفوز على بوسطن سيلتيكس 112–108 في ربع نهائي الكأس.";
  const cap2 = "🏀 لوس أنجلوس ليكرز يفوز على بوسطن سيلتيكس 112–108 في ربع نهائي الكأس!"; // drifted caption, same game
  const CID12 = "nba:ft:v1:20261206:GSW-SAC"; // a cid no earlier block posted under — CLAIM_MEM is module-level, so reusing CID_CUP here would dup_block on §5's tick-1 post
  const r1 = await bufferPost(env, cap1, "", "", "post", { dedupKey: CID12 });
  check("first post with dedupKey publishes", r1 === true, String(r1));
  const r2 = await bufferPost(env, cap2, "", "", "post", { dedupKey: CID12 });
  check("drifted caption, same cid -> dup_block", r2 === "dup_block", String(r2));
  const dedupClaim = env._putLog.find((p) => p.k === "pub:" + CID12);
  check("dedupKey backstop TTL is 12h", !!dedupClaim && dedupClaim.o && dedupClaim.o.expirationTtl === 43200, JSON.stringify(dedupClaim));
  const env2 = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "k" });
  await bufferPost(env2, cap1, "", "", "post", {});
  const shaClaim = env2._putLog.find((p) => p.k.startsWith("pub:"));
  check("other callers keep the 1h backstop", !!shaClaim && shaClaim.o && shaClaim.o.expirationTtl === 3600, JSON.stringify(shaClaim));
  globalThis.fetch = realFetch;
}

console.log("== (13) claim phasing: pre-dispatch releases, at/after-dispatch keeps seal + orphan ==");
{
  check("pre-dispatch set: guard_block/quota_skip/make_cap/disabled/budget", ["guard_block", "quota_skip", "make_cap", "disabled", "budget"].every((v) => nbaPreDispatchFailure(v) === true));
  check("at/after-dispatch set: make_failed/ap_failed/dup_block/publish_fail/chain:*", ["make_failed", "ap_failed", "dup_block", "publish_fail", "chain:buffer", ""].every((v) => nbaPreDispatchFailure(v) === false));
  // pre-dispatch: ENABLED flips mid-tick (disabled) -> claim released, retry possible
  {
    const env = makeEnv();
    let reads = 0;
    Object.defineProperty(env, "ENABLED", { configurable: true, get() { reads++; return reads <= 1 ? "true" : "false"; } });
    env._resetFlip = () => { reads = 0; };
    publishMode = "throw"; boards = { [CUP_DAY]: { events: [mkEvent("401809999", MIN, OKC, 112, 108, CUP_TIP)] } }; stubFetch();
    const CID_MO = "nba:ft:v1:20261203:MIN-OKC";
    const out = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
    const e = out.find((x) => x && String(x.id) === "401809999");
    check("pre-dispatch failure: skip disabled, not posted", !!e && e.skip === "disabled" && !e.posted, JSON.stringify(e));
    check("pre-dispatch failure: canonical claim RELEASED", (await env.STATE.get(CID_MO)) === null, String(await env.STATE.get(CID_MO)));
    check("pre-dispatch failure: no orphan marker", (await env.STATE.get("nba:ft:orphan:" + CID_MO)) === null, String(await env.STATE.get("nba:ft:orphan:" + CID_MO)));
    env._resetFlip();
    const out2 = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
    const e2 = out2.find((x) => x && String(x.id) === "401809999");
    check("pre-dispatch failure: retry re-fires (skip disabled again, not dup)", !!e2 && e2.skip === "disabled" && !e2.posted, JSON.stringify(e2));
    await drainGuard(env);
    globalThis.fetch = realFetch;
  }
  // at/after-dispatch: no webhooks, chain down -> make_failed -> seal kept + orphan
  {
    const env = makeEnv();
    publishMode = "throw"; boards = { [CUP_DAY]: { events: [mkEvent("401809999", HOU, IND, 112, 108, CUP_TIP)] } }; stubFetch();
    const CID_HI = "nba:ft:v1:20261203:HOU-IND";
    const out = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
    const e = out.find((x) => x && String(x.id) === "401809999");
    check("at/after-dispatch failure: skip make_failed, not posted", !!e && e.skip === "make_failed" && !e.posted, JSON.stringify(e));
    check("at/after-dispatch failure: canonical claim KEPT", (await env.STATE.get(CID_HI)) != null, String(await env.STATE.get(CID_HI)));
    const orphan = JSON.parse((await env.STATE.get("nba:ft:orphan:" + CID_HI)) || "null");
    check("at/after-dispatch failure: orphan marker written", !!orphan && orphan.cid === CID_HI && orphan.leg === "401809999", JSON.stringify(orphan));
    const out2 = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
    const e2 = out2.find((x) => x && String(x.id) === "401809999");
    check("retry after orphan: dup (seal holds, no repost)", !!e2 && e2.skip === "dup" && !e2.posted, JSON.stringify(e2));
    await drainGuard(env);
    globalThis.fetch = realFetch;
  }
}

console.log("== (14) legacy: probe + dual-write inside the window, dead after it ==");
{
  check("legacy window ends deploy+6d (20261209)", NBA_ID_LEGACY_UNTIL === "20261209", NBA_ID_LEGACY_UNTIL);
  // inside the window: a legacy-held game is a dup, never re-posted
  {
    const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
    await env.STATE.put("nba:ft:401809999", "1");
    publishMode = "zernio-ok"; boards = { [CUP_DAY]: { events: [mkEvent("401809999", LAL, BOS, 112, 108, CUP_TIP)] } }; stubFetch();
    const out = await nbaGameTick(env, { day: CUP_DAY, now: CUP_NOW });
    const e = out.find((x) => x && String(x.id) === "401809999");
    check("legacy-held game: dup, no post", !!e && e.skip === "dup" && !e.posted, JSON.stringify(e));
    check("legacy-held game: canonical claim NOT taken", (await env.STATE.get(CID_CUP)) === null, String(await env.STATE.get(CID_CUP)));
    globalThis.fetch = realFetch;
  }
  // after the window (May 2027): no legacy probe, no dual-write
  {
    const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
    publishMode = "zernio-ok";
    boards = { "20270506": { events: [mkEvent("401810102", DAL, DEN, 112, 108, "2027-05-07T01:00:00Z")] } }; stubFetch();
    const out = await nbaGameTick(env, { day: "20270506", now: Date.parse("2027-05-07T02:00:00Z") });
    check("after window: post still succeeds", out.some((x) => x.posted === true), JSON.stringify(out));
    check("after window: no legacy probe read", !env._readLog.some((k) => k === "nba:ft:401810102"), JSON.stringify(env._readLog.filter((k) => k.startsWith("nba:ft:"))));
    check("after window: no legacy dual-write", !env._putLog.some((p) => p.k === "nba:ft:401810102"), JSON.stringify(env._putLog.map((p) => p.k)));
    globalThis.fetch = realFetch;
  }
}

console.log("== (15) summary: canonical probe + unresolvable fail-open ==");
{
  const env = makeEnv();
  publishMode = "throw";
  const day = "20261125";
  boards = { [day]: { events: [
    mkEvent("401909300", LAL, BOS, 112, 108, "2026-11-26T01:00:00Z"),
    mkEvent("401909301", T("", "Springfield Atoms", "Atoms", "SPR"), BOS, 100, 98, "2026-11-26T01:30:00Z"),
  ] } }; stubFetch();
  // the resolvable game was already posted per-game under its canonical key
  await env.STATE.put("nba:ft:v1:20261125:BOS-LAL", "401909300@1");
  const out = await nbaSummaryTick(env, { dry: true, day });
  const entry = out.find((x) => x && x.day === day);
  check("summary skips the canonically-claimed game (all_posted_per_game)", !!entry && entry.skip === "all_posted_per_game", JSON.stringify(entry));
  // legacy key DOES exclude a game inside the window (summary probes it too —
  // a pre-deploy post under its leg id must not re-list; test-nba-2026-11-24
  // and chunk04 P1-12(a) pin this). After the window the legacy key is dead.
  // Q-071 G2 (2026-12-10): the tick's legacy probe is gated on the WALL
  // CLOCK (opts.now, default Date.now()) — without the pin, today (10 Dec)
  // is past the window (ended 9 Dec) and the probe never fires. Pin `now`
  // inside the window as a historical record of the pre-canonical behaviour
  // (the plan's accepted alternative for this one check — its subject IS the
  // legacy probe, so it cannot be re-seeded canonically), mirroring the
  // sibling "after the window" check that pins `now` to 2027-01-01.
  const env2 = makeEnv();
  await env2.STATE.put("nba:ft:401909300", "1");
  const out2 = await nbaSummaryTick(env2, { dry: true, day, now: Date.parse("2026-12-03T09:00:00Z") });
  const entry2 = out2.find((x) => x && x.day === day);
  check("summary skips on a legacy key inside the window", !!entry2 && entry2.skip === "all_posted_per_game", JSON.stringify(entry2));
  const env2b = makeEnv();
  await env2b.STATE.put("nba:ft:401909300", "1");
  const out2b = await nbaSummaryTick(env2b, { dry: true, day, now: Date.parse("2027-01-01T09:00:00Z") });
  const entry2b = out2b.find((x) => x && x.day === day);
  check("summary ignores the legacy key after the window", !!entry2b && entry2b.dry === true && /112–108/.test(entry2b.caption || ""), JSON.stringify(entry2b));
  // unresolvable game: fail-open marker, summary still posts the resolvable game
  const env3 = makeEnv();
  boards = { [day]: { events: [mkEvent("401909301", T("", "Springfield Atoms", "Atoms", "SPR"), BOS, 100, 98, "2026-11-26T01:30:00Z")] } };
  const out3 = await nbaSummaryTick(env3, { dry: true, day });
  const entry3 = out3.find((x) => x && x.day === day);
  check("unresolvable-only night: no silent drop, per-day entry flags unmapped", !!entry3 && entry3.skip === "all_posted_per_game" && entry3.unmapped === true, JSON.stringify(entry3)); // the summary's entry is per-DAY, not per-game — the unresolvable game is surfaced via the unmapped flag + counter + log, never silently dropped
  check("nba_id_unmapped counter incremented by the summary", (await env3.STATE.get("nba_id_unmapped:" + day)) === "1", String(await env3.STATE.get("nba_id_unmapped:" + day)));
  const log = await guardWhats(env3);
  check("guard log has nba_summary_fail_open", log.some((l) => l.what === "nba_summary_fail_open" && /NBA_SUMMARY_FAIL_OPEN/.test(l.text || "")), JSON.stringify(log.map((l) => l.what)));
  globalThis.fetch = realFetch;
}

globalThis.fetch = realFetch;
console.log(`\ntest-g4-01-nba-canonical-2026-12-03: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
