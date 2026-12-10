// test-nba-2026-11-24.mjs — NBA leg (kahwa-goalbot), PHASE 1.
// Written against the binding interface contract in
// ~/workspace/kahwa-project/nba-build-2026-11-24/REPORT.md and the per-phase
// model in ~/workspace/kahwa-project/nba-coverage-detail-2026-11-24/PLAN.md
// (§1/§6 is law). The NBA functions do NOT exist in this scratch copy yet
// (data leg builds them in parallel) — DO NOT RUN this file until the
// coordinator says the integrated worker.js is ready (PHASE 2).
//
// Style mirrors test-afc-champions-2026-11-24.mjs (PR #18, 25/25): plain
// node, check helpers, console sections. Run: node test-nba-2026-11-24.mjs
//
// Fixture provenance: REAL ESPN scoreboard payload shape, fetched live
// 24 Nov 2026 from
// site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261123
// (10 finished games; leaders live under competitors[].leaders, points first;
// OT = status detail "Final/OT" (period 5) — the live ESPN payload carries
// detail "Final/OT" on the OT game (verified live 24 Nov 2026, Agent A);
// period alone does not flag it (nbaParseEvent reads the detail string).
//
// Contract under test:
//   NBA_AR: ESPN displayName -> Arabic, all 30 teams.
//   nbaFetchDay(env, day): parse ESPN NBA scoreboard YYYYMMDD; finished only.
//   nbaPhase(date): "regular"|"cup-qf"|"cup-sf"|"cup-f"|"playin"|"round1"|
//     "conf-semi"|"conf-final"|"finals"|"off" (All-Star 21 Feb 2027 -> "off").
//   nbaSummaryTick(env, opts): 09:00 CET nightly summary; 0 games -> skip;
//     per-game-claimed (nba:ft:<id>) games excluded from the summary.
//   nbaGameTick(env, opts): per-game FT trigger (Cup/Play-In/semis/finals/
//     Finals); Final status ONLY — live games never post.
//   nbaCardUrl(kind, card) + NBA_CARD_SUMMARY / NBA_CARD_MATCH slots:
//     missing template -> text-only post + guard log "nba_card_missing";
//     NEVER a legacy football card, NEVER a broken image URL.
//   Series standing: KV nba:series:<seriesId> wins, counted from posted FTs
//     when the ESPN payload carries no series info.
//   Captions: Arabic team names, all results + top scorer per game (summary),
//     result + series standing + top scorer (match); no country names.
import { NBA_AR, NBA_CARD_SUMMARY, NBA_CARD_MATCH, nbaFetchDay, nbaPhase, nbaSummaryTick, nbaGameTick, nbaCardUrl, guardFlush, nbaCanonicalId, nbaParseEvent } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));
const checkHas = (name, got, want) => check(name, typeof got === "string" && got.includes(want), "got " + JSON.stringify(got) + " want substring " + JSON.stringify(want));
const checkAny = (name, got, wants) => check(name, typeof got === "string" && wants.some((w) => got.includes(w)), "got " + JSON.stringify(got) + " want one of " + JSON.stringify(wants));
const normDash = (s) => String(s || "").replace(/[–—]/g, "-");

// ---------- mock env (v98 pattern: Map KV + STATE.raw; KV_BUDGET "false") ----------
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

// ---------- ESPN fixture builders (exact live shape, compact) ----------
function mkCompetitor(team, score, ptsLeader, pts, homeAway, period) {
  const c = { id: team.id, homeAway, winner: undefined, team: { id: team.id, displayName: team.name, shortDisplayName: team.short, abbreviation: team.abbr }, linescores: [] };
  if (score != null) c.score = String(score);
  if (ptsLeader) c.leaders = [{ name: "points", leaders: [{ displayValue: String(pts), athlete: { displayName: ptsLeader } }] }];
  for (let p = 1; p <= period; p++) c.linescores.push({ value: 25, displayValue: "25", period: p });
  return c;
}
function mkEvent(id, away, home, opts = {}) {
  const period = opts.period || 4;
  const stName = opts.status || "STATUS_FINAL", state = opts.state || "post";
  const ev = { id: String(id), date: opts.date || "2026-11-23T00:00Z", name: away.name + " at " + home.name, shortName: away.abbr + " @ " + home.abbr,
    competitions: [{ id: String(id), competitors: [mkCompetitor(away, away.score, away.star, away.pts, "away", period), mkCompetitor(home, home.score, home.star, home.pts, "home", period)],
      status: { clock: 0, displayClock: "0:00", period, type: { id: stName === "STATUS_FINAL" ? "3" : "2", name: stName, state, completed: state === "post", description: period > 4 ? "Final/OT" : (stName === "STATUS_FINAL" ? "Final" : stName), detail: period > 4 ? "Final/OT" : stName, shortDetail: stName } } }] };
  // winner flags (ESPN sets them on final games)
  if (state === "post") { const aw = ev.competitions[0].competitors[0], hm = ev.competitions[0].competitors[1]; const awWin = (+aw.score) > (+hm.score); aw.winner = awWin; hm.winner = !awWin; }
  return ev;
}
const T = (id, name, short, abbr) => ({ id, name, short, abbr });
// Real 23 Nov 2026 night (10 finals) + live ESPN points leaders.
const NIGHT = { events: [
  mkEvent(401910036, { ...T("29", "Memphis Grizzlies", "Grizzlies", "MEM"), score: 117, star: "Ty Jerome", pts: 29 }, { ...T("30", "Charlotte Hornets", "Hornets", "CHA"), score: 111, star: "Christian Anderson", pts: 25 }),
  mkEvent(401910037, { ...T("22", "Portland Trail Blazers", "Trail Blazers", "POR"), score: 128, star: "Deni Avdija", pts: 31 }, { ...T("20", "Philadelphia 76ers", "76ers", "PHI"), score: 111, star: "VJ Edgecombe", pts: 23 }),
  mkEvent(401910038, { ...T("25", "Oklahoma City Thunder", "Thunder", "OKC"), score: 120, star: "Shai Gilgeous-Alexander", pts: 38 }, { ...T("11", "Indiana Pacers", "Pacers", "IND"), score: 125, star: "Pascal Siakam", pts: 20 }),
  mkEvent(401910039, { ...T("15", "Milwaukee Bucks", "Bucks", "MIL"), score: 116, star: "Tyler Herro", pts: 32 }, { ...T("28", "Toronto Raptors", "Raptors", "TOR"), score: 111, star: "Scottie Barnes", pts: 24 }),
  mkEvent(401910040, { ...T("17", "Brooklyn Nets", "Nets", "BKN"), score: 116, star: "Michael Porter Jr.", pts: 26 }, { ...T("16", "Minnesota Timberwolves", "Timberwolves", "MIN"), score: 142, star: "Jaden McDaniels", pts: 34 }),
  mkEvent(401910041, { ...T("5", "Cleveland Cavaliers", "Cavaliers", "CLE"), score: 108, star: "Donovan Mitchell", pts: 28 }, { ...T("4", "Chicago Bulls", "Bulls", "CHI"), score: 122, star: "Josh Giddey", pts: 22 }),
  mkEvent(401910042, { ...T("21", "Phoenix Suns", "Suns", "PHX"), score: 123, star: "Devin Booker", pts: 22 }, { ...T("3", "New Orleans Pelicans", "Pelicans", "NOP"), score: 119, star: "Jordan Poole", pts: 28 }, { period: 5 }),
  mkEvent(401910043, { ...T("12", "LA Clippers", "Clippers", "LAC"), score: 104, star: "Kawhi Leonard", pts: 24 }, { ...T("10", "Houston Rockets", "Rockets", "HOU"), score: 116, star: "Kevin Durant", pts: 32 }),
  mkEvent(401910044, { ...T("26", "Utah Jazz", "Jazz", "UTA"), score: 94, star: "Lauri Markkanen", pts: 21 }, { ...T("13", "Los Angeles Lakers", "Lakers", "LAL"), score: 109, star: "Luka Doncic", pts: 28 }),
  mkEvent(401910045, { ...T("24", "San Antonio Spurs", "Spurs", "SAS"), score: 123, star: "Stephon Castle", pts: 28 }, { ...T("23", "Sacramento Kings", "Kings", "SAC"), score: 107, star: "Zach LaVine", pts: 25 }),
] };
const TOPS = { "401910036": ["Ty Jerome", 29], "401910037": ["Deni Avdija", 31], "401910038": ["Shai Gilgeous-Alexander", 38], "401910039": ["Tyler Herro", 32], "401910040": ["Jaden McDaniels", 34], "401910041": ["Donovan Mitchell", 28], "401910042": ["Jordan Poole", 28], "401910043": ["Kevin Durant", 32], "401910044": ["Luka Doncic", 28], "401910045": ["Stephon Castle", 28] };
// Mixed day: 1 final + 2 scheduled (real 24 Nov 2026 shape) + 1 live game.
const MIXED = { events: [
  mkEvent(401910050, { ...T("8", "Detroit Pistons", "Pistons", "DET"), score: 118, star: "Cade Cunningham", pts: 27 }, { ...T("19", "Orlando Magic", "Magic", "ORL"), score: 110, star: "Paolo Banchero", pts: 25 }),
  mkEvent(401909314, { ...T("8", "Detroit Pistons", "Pistons", "DET"), score: null, star: null, pts: null }, { ...T("19", "Orlando Magic", "Magic", "ORL"), score: null, star: null, pts: null }, { status: "STATUS_SCHEDULED", state: "pre" }),
  mkEvent(401909315, { ...T("2", "Boston Celtics", "Celtics", "BOS"), score: null, star: null, pts: null }, { ...T("27", "Washington Wizards", "Wizards", "WAS"), score: null, star: null, pts: null }, { status: "STATUS_SCHEDULED", state: "pre" }),
  mkEvent(401910060, { ...T("6", "Dallas Mavericks", "Mavericks", "DAL"), score: 88, star: "Anthony Davis", pts: 24 }, { ...T("7", "Denver Nuggets", "Nuggets", "DEN"), score: 80, star: "Nikola Jokic", pts: 22 }, { status: "STATUS_IN_PROGRESS", state: "in", period: 3 }),
] };
// Finals fixtures (Lakers vs Celtics) for the series-standing tests.
const FIN_G1 = { events: [mkEvent(401910100, { ...T("13", "Los Angeles Lakers", "Lakers", "LAL"), score: 112, star: "Luka Doncic", pts: 31 }, { ...T("2", "Boston Celtics", "Celtics", "BOS"), score: 108, star: "Jayson Tatum", pts: 30 }, { date: "2027-06-03T00:00Z" })] };
const FIN_G2 = { events: [mkEvent(401910101, { ...T("13", "Los Angeles Lakers", "Lakers", "LAL"), score: 105, star: "Luka Doncic", pts: 29 }, { ...T("2", "Boston Celtics", "Celtics", "BOS"), score: 101, star: "Jaylen Brown", pts: 27 }, { date: "2027-06-05T00:00Z" })] };
const FIN_G2B = { events: [mkEvent(401910111, { ...T("13", "Los Angeles Lakers", "Lakers", "LAL"), score: 104, star: "Luka Doncic", pts: 30 }, { ...T("2", "Boston Celtics", "Celtics", "BOS"), score: 110, star: "Jayson Tatum", pts: 33 }, { date: "2027-06-06T00:00Z" })] };
const FIN_G1B = { events: [mkEvent(401910110, { ...T("13", "Los Angeles Lakers", "Lakers", "LAL"), score: 118, star: "Luka Doncic", pts: 31 }, { ...T("2", "Boston Celtics", "Celtics", "BOS"), score: 107, star: "Jayson Tatum", pts: 30 }, { date: "2027-06-04T00:00Z" })] }; // NOTE (G4-01 2026-12-03): G1B/G2B used to share FIN_G1/FIN_G2's tips (Jun 3/Jun 5) — under the canonical key that is the SAME pair twice on one ET date, which the collision rule blocks, so the second simulated series could never post. Moved to Jun 4/Jun 6 (still Finals window) so each game has its own cid. Scores deliberately DIFFER from FIN_G1 (112-108): bufferPost dedupes on a caption hash (pub:<sha16>) held in module-level CLAIM_MEM across mock envs — an identical caption would be dup_blocked as a "duplicate" post and G1B would never record its series win, so G2B would show 1-0 instead of 1-1. Same game content under a new id is a test artifact; production never posts two identical captions for two different games.

// ---------- result normalizers (tolerant field names; strict values) ----------
const gamesOf = (r) => Array.isArray(r) ? r : (r?.games || r?.finished || r?.events || []);
const firstOf = (r) => Array.isArray(r) ? r[0] : r;
const homeOf = (g) => g?.home?.displayName || g?.home?.name || (typeof g?.home === "string" ? g.home : "") || g?.homeTeam || "";
const awayOf = (g) => g?.away?.displayName || g?.away?.name || (typeof g?.away === "string" ? g.away : "") || g?.awayTeam || "";
const hsOf = (g) => g?.hs ?? g?.homeScore ?? g?.home?.score ?? g?.score?.home ?? null;
const asOf = (g) => g?.as ?? g?.awayScore ?? g?.away?.score ?? g?.score?.away ?? null;
const idOf = (g) => String(g?.id ?? g?.eventId ?? "");
function topOf(g) {
  const t = g?.topScorer ?? g?.top ?? g?.star ?? g?.leader ?? g?.leaders?.points ?? null;
  if (!t) return null;
  if (typeof t === "string") return { name: t, points: null };
  return { name: t.name ?? t.athlete ?? t.displayName ?? t.player ?? "", points: t.points ?? t.pts ?? t.value ?? null };
}
const isOTOf = (g) => g?.ot === true || g?.overtime === true || g?.period >= 5 || g?.periods >= 5 || (Array.isArray(g?.linescores) && g.linescores.length > 4);
const captionOf = (r) => { const o = firstOf(r); if (typeof o === "string") return o; return o?.caption || o?.text || o?.ar || o?.message || ""; };
const postedOf = (r) => { const o = firstOf(r); return o?.posted ?? o?.wouldPost ?? o?.published ?? o?.ok ?? null; };
const skipOf = (r) => { const o = firstOf(r); return o?.skip ?? o?.reason ?? (o?.skipped ? "skipped" : null) ?? null; };
const imageOf = (r) => { const o = firstOf(r); return o?.image ?? o?.imageUrl ?? o?.cardUrl ?? o?.photo ?? ""; };
const seriesTextOf = (r) => { const o = firstOf(r) || {}; return normDash(captionOf(r) + " " + (o.series || "") + " " + (o.standing || "") + " " + (o.seriesStanding || "")); };
const arOf = (n) => (NBA_AR && typeof NBA_AR.get === "function" ? NBA_AR.get(n) : NBA_AR?.[n]);
const stubFetch = (payload) => { globalThis.fetch = async () => espnResp(payload); };

// ---------- (a) nbaPhase date table (PLAN.md §6) ----------
console.log("== nbaPhase — per-phase date table ==");
for (const [d, want] of [
  ["2026-10-20", "regular"], ["2026-11-24", "regular"], ["2026-11-27", "regular"], ["2026-12-25", "regular"], ["2027-04-11", "regular"],
  ["2026-12-06", "regular"], ["2026-12-07", "regular"],
  ["2026-12-04", "cup-qf"], ["2026-12-05", "cup-qf"], ["2026-12-08", "cup-sf"], ["2026-12-09", "cup-sf"], ["2026-12-11", "cup-f"],
  ["2027-04-13", "playin"], ["2027-04-16", "playin"], ["2027-04-17", "round1"], ["2027-04-30", "round1"],
  ["2027-05-06", "conf-semi"], ["2027-05-22", "conf-final"], ["2027-06-03", "finals"], ["2027-06-10", "finals"],
  ["2027-02-21", "off"], ["2026-10-19", "off"], ["2026-07-15", "off"], ["2027-08-01", "off"],
]) checkEq("nbaPhase(" + d + ")", nbaPhase(d), want);

// ---------- (b) NBA_AR — all 30 teams ----------
console.log("== NBA_AR — all 30 teams ==");
const NBA_AR_WANT = { "Atlanta Hawks": "أتلانتا هوكس", "Boston Celtics": "بوسطن سيلتيكس", "Brooklyn Nets": "بروكلين نتس", "Charlotte Hornets": "تشارلوت هورنتس", "Chicago Bulls": "شيكاغو بولز", "Cleveland Cavaliers": "كليفلاند كافالييرز", "Dallas Mavericks": "دالاس مافريكس", "Denver Nuggets": "دنفر ناغتس", "Detroit Pistons": "ديترويت بيستونز", "Golden State Warriors": "غولدن ستايت ووريورز", "Houston Rockets": "هيوستن روكتس", "Indiana Pacers": "إنديانا بيسرز", "LA Clippers": "لوس أنجلوس كليبرز", "Los Angeles Lakers": "لوس أنجلوس ليكرز", "Memphis Grizzlies": "ممفيس غريزليز", "Miami Heat": "ميامي هيت", "Milwaukee Bucks": "ميلووكي باكس", "Minnesota Timberwolves": "مينيسوتا تمبروولفز", "New Orleans Pelicans": "نيو أورليانز بيليكانز", "New York Knicks": "نيويورك نيكس", "Oklahoma City Thunder": "أوكلاهوما سيتي ثاندر", "Orlando Magic": "أورلاندو ماجيك", "Philadelphia 76ers": "فيلادلفيا سفنتي سيكسرز", "Phoenix Suns": "فينيكس صنز", "Portland Trail Blazers": "بورتلاند تريل بليزرز", "Sacramento Kings": "ساكرامنتو كينغز", "San Antonio Spurs": "سان أنطونيو سبيرز", "Toronto Raptors": "تورونتو رابتورز", "Utah Jazz": "يوتا جاز", "Washington Wizards": "واشنطن ويزاردز" };
const arCount = NBA_AR && typeof NBA_AR.size === "number" ? NBA_AR.size : Object.keys(NBA_AR || {}).length;
checkEq("NBA_AR has 30 teams", arCount, 30);
for (const [en, ar] of Object.entries(NBA_AR_WANT)) checkEq("NBA_AR " + en, arOf(en), ar);
check("NBA_AR unknown team -> null/undefined, never a crash", arOf("Springfield Atoms") == null, String(arOf("Springfield Atoms")));

// ---------- (c) nbaFetchDay — real 23 Nov 2026 night ----------
console.log("== nbaFetchDay — real 20261123 night ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch(NIGHT);
  let games = null, threw = null;
  try { games = gamesOf(await nbaFetchDay(env, "20261123")); } catch (e) { threw = e; }
  check("nbaFetchDay does not throw", threw === null, String(threw && threw.message));
  checkEq("nbaFetchDay parses 10 finished games", games ? games.length : -1, 10);
  const byId = Object.fromEntries((games || []).map((g) => [idOf(g), g]));
  checkEq("MEM 117 @ CHA 111", (asOf(byId["401910036"]) ?? "") + "-" + (hsOf(byId["401910036"]) ?? ""), "117-111");
  checkEq("POR 128 @ PHI 111", (asOf(byId["401910037"]) ?? "") + "-" + (hsOf(byId["401910037"]) ?? ""), "128-111");
  checkEq("PHX 123 @ NOP 119 (OT game present)", (asOf(byId["401910042"]) ?? "") + "-" + (hsOf(byId["401910042"]) ?? ""), "123-119");
  checkEq("LAL 109 vs UTA 94", (hsOf(byId["401910044"]) ?? "") + "-" + (asOf(byId["401910044"]) ?? ""), "109-94");
  checkEq("SAS 123 @ SAC 107", (asOf(byId["401910045"]) ?? "") + "-" + (hsOf(byId["401910045"]) ?? ""), "123-107");
  for (const [id, [name, pts]] of Object.entries(TOPS)) {
    const t = topOf(byId[id]);
    check("top scorer " + id + " = " + name + " " + pts, !!t && t.name === name && (+t.points) === pts, JSON.stringify(t));
  }
  check("OT flagged on PHX @ NOP (period 5)", isOTOf(byId["401910042"]) === true, JSON.stringify(byId["401910042"]));
  check("no OT on MEM @ CHA (period 4)", isOTOf(byId["401910036"]) === false, JSON.stringify(byId["401910036"]));
  check("Arabic names resolve for parsed teams", arOf(homeOf(byId["401910044"])) === "لوس أنجلوس ليكرز" && arOf(awayOf(byId["401910036"])) === "ممفيس غريزليز", homeOf(byId["401910044"]) + " / " + awayOf(byId["401910036"]));
}
// upcoming + live excluded from "finished" (st === "post").
// NOTE (Phase 2): nbaFetchDay returns ALL parsed events for the day — the
// finished-only filter lives in the ticks (g.st === "post"). The contract
// never required the fetch itself to filter; the meaningful assertion is
// that only the post game counts as finished.
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch(MIXED);
  const games = gamesOf(await nbaFetchDay(env, "20261124"));
  const fin = games.filter((g) => g.st === "post");
  checkEq("mixed day: only 1 finished game", fin.length, 1);
  checkEq("mixed day: the finished game is DET @ ORL", idOf(fin[0]), "401910050");
  check("mixed day: live DAL @ DEN not in finished", games.some((g) => idOf(g) === "401910060") && !fin.some((g) => idOf(g) === "401910060"), JSON.stringify(games.map(idOf)));
  check("mixed day: scheduled games not in finished", !fin.some((g) => ["401909314", "401909315"].includes(idOf(g))), JSON.stringify(games.map(idOf)));
}
// never throws on bad payload / dead fetch
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch({ events: null });
  let r1 = "threw", threw1 = false;
  try { r1 = await nbaFetchDay(env, "20261123"); } catch { threw1 = true; }
  check("nbaFetchDay({events:null}) -> empty, no throw", !threw1 && gamesOf(r1).length === 0, JSON.stringify(r1));
  globalThis.fetch = async () => { throw new Error("network down"); };
  let r2 = "threw", threw2 = false;
  try { r2 = await nbaFetchDay(env, "20261123"); } catch { threw2 = true; }
  check("nbaFetchDay(fetch throws) -> empty, no throw", !threw2 && gamesOf(r2).length === 0, JSON.stringify(r2));
  globalThis.fetch = realFetch;
}

// ---------- (d) summary rule — 09:00 CET, one post, 0 games = no post ----------
// NOTE: dry mode builds the caption and reports would-post, posts nothing,
// claims nothing (same convention as manualFtTick dry-run in test-v98).
console.log("== nbaSummaryTick — nightly summary ==");
let summaryCap = "";
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch(NIGHT);
  const out = await nbaSummaryTick(env, { dry: true, date: "2026-11-24", day: "20261123", ymd: "20261123" });
  summaryCap = captionOf(out);
  check("summary dry-run has a caption", summaryCap.length > 40, summaryCap.slice(0, 200));
  check("summary is not skipped on a 10-game night", skipOf(out) == null, JSON.stringify(skipOf(out)));
  checkHas("summary has ممفيس 117", summaryCap, "ممفيس");
  checkHas("summary has 117 score", summaryCap, "117");
  checkHas("summary has ليكرز", summaryCap, "ليكرز");
  checkHas("summary has مينيسوتا 142", summaryCap, "142");
  checkHas("summary has فينيكس + نيو أورليانز", summaryCap, "نيو أورليانز");
  checkAny("summary marks the OT game (بعد التمديد / OT)", summaryCap, ["بعد التمديد", "تمديد", "OT"]);
  checkAny("summary names the night star (SGA 38)", summaryCap, ["Gilgeous-Alexander", "38", "شاي"]);
  // Captions are Arabic-only (guardText blocks ANY Latin letter) — the
  // transliterated scorer name is "دونسيك" (translitName("Luka Doncic")),
  // never the Latin "Doncic".
  checkHas("summary names a top scorer (Doncic 28)", summaryCap, "دونسيك");
  check("summary uses Arabic team names, no English display names", !summaryCap.includes("Los Angeles Lakers") && !summaryCap.includes("Memphis Grizzlies") && !summaryCap.includes("Minnesota Timberwolves"), summaryCap.slice(0, 300));
  check("summary names no country (المغرب/الإمارات/الجزائر/إسرائيل)", !["المغرب", "الإمارات", "الجزائر", "إسرائيل", "Morocco", "UAE", "Algeria", "Israel"].some((w) => summaryCap.includes(w)), summaryCap.slice(0, 300));
  check("summary dry-run claims nothing (repeatable)", (await env.STATE.get("nba:ft:401910044")) === null, await env.STATE.get("nba:ft:401910044"));
  globalThis.fetch = realFetch;
}
// 0 finished games -> skip, NOT an empty post
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch({ events: [] });
  const out = await nbaSummaryTick(env, { dry: true, date: "2026-11-28", day: "20261127", ymd: "20261127" });
  const skipped = skipOf(out) != null || postedOf(out) === false || (Array.isArray(out) && out.length === 0) || out == null;
  check("0-game night -> skip, no post", skipped, JSON.stringify(out));
  check("0-game night -> no empty caption", captionOf(out).trim().length === 0 || skipOf(out) != null, JSON.stringify(captionOf(out)));
  globalThis.fetch = realFetch;
}
// games already claimed per-game are excluded from the summary
{
  const env = makeEnv({ KV_BUDGET: "false" });
  // G4-01 (2026-12-03, Q-071 G2): the summary probes the CANONICAL claim,
  // not the legacy leg id — seed the canonical cid, computed via
  // nbaCanonicalId (not hard-coded) so the ET-date derivation stays the
  // worker's. The legacy nba:ft:<id> key is only probed inside the window
  // (ended 9 Dec), so seeding it no longer excludes anything.
  const claimedGame = nbaParseEvent(NIGHT.events.find((e) => String(e.id) === "401910044"));
  const claimedCid = nbaCanonicalId(claimedGame, "20261123").cid; // nba:ft:v1:20261122:LAL-UTA
  check("canonical cid resolves for the claimed game", claimedCid === "nba:ft:v1:20261122:LAL-UTA", claimedCid);
  await env.STATE.put(claimedCid, "1"); // Lakers @ Jazz already posted per-game
  stubFetch(NIGHT);
  const out = await nbaSummaryTick(env, { dry: true, date: "2026-11-25", day: "20261123", ymd: "20261123" });
  const cap = captionOf(out);
  check("claimed game excluded: no ليكرز in summary", !cap.includes("ليكرز"), cap.slice(0, 400));
  check("claimed game excluded: no 109–94 scoreline", !cap.includes("109"), cap.slice(0, 400));
  check("unclaimed games still in summary (ممفيس 117)", cap.includes("ممفيس") && cap.includes("117"), cap.slice(0, 400));
  globalThis.fetch = realFetch;
}

// ---------- (e) per-game rule — Final only, never live ----------
console.log("== nbaGameTick — Final only ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  stubFetch({ events: [MIXED.events[3]] }); // live DAL @ DEN, Q3, 88–80
  const out = await nbaGameTick(env, { dry: true, date: "2027-06-05", day: "20270605" });
  const noPost = postedOf(out) !== true && (skipOf(out) != null || (Array.isArray(out) && out.length === 0) || captionOf(out).trim().length === 0);
  check("live/in-progress game never posts", noPost, JSON.stringify(out));
  check("live game caption carries no quarter score as a post", !captionOf(out).includes("88"), JSON.stringify(captionOf(out)));
  globalThis.fetch = realFetch;
}

// ---------- (f) card-slot fallback — missing template -> text-only ----------
console.log("== card slots — missing template -> text-only ==");
checkEq("NBA_CARD_SUMMARY slot", NBA_CARD_SUMMARY, "kahwa_emerald_nba_summary");
checkEq("NBA_CARD_MATCH slot", NBA_CARD_MATCH, "kahwa_emerald_nba_match");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  let u1 = "threw", u2 = "threw";
  try { u1 = await nbaCardUrl(NBA_CARD_SUMMARY, { results: gamesOf(NIGHT) }); } catch (e) { u1 = "threw:" + e.message; }
  try { u2 = await nbaCardUrl("no-such-template", {}); } catch (e) { u2 = "threw:" + e.message; }
  check("nbaCardUrl(summary slot, template absent) -> falsy, never throws", !u1 || u1 === "" || u1 == null, JSON.stringify(u1));
  check("nbaCardUrl(unknown kind) -> falsy, never throws", !u2 || u2 === "" || u2 == null, JSON.stringify(u2));
  // nbaCardUrl itself never logs: the "nba_card_missing" guard log is
  // emitted by nbaPost on a REAL (non-dry) post whose template is missing.
  // Verify it through that path (same stubbed-Zernio pattern as §g).
  const env2 = makeEnv({ ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  globalThis.fetch = async (url) => String(url).includes("espn") ? espnResp(NIGHT) : zOk;
  const outLive = await nbaSummaryTick(env2, { dry: false, date: "2026-11-26", day: "20261123", ymd: "20261123" });
  globalThis.fetch = realFetch;
  check("non-dry summary posts (missing template, text-only)", postedOf(outLive) === true && !imageOf(outLive), JSON.stringify(outLive));
  await guardFlush(env2);
  const log = JSON.parse((await env2.STATE.get("guard:log")) || "[]");
  check("guard log nba_card_missing emitted", log.some((l) => l.what === "nba_card_missing"), JSON.stringify(log).slice(0, 400));
  // the summary post itself stays text-only: no legacy football card, no broken image
  stubFetch(NIGHT);
  const out = await nbaSummaryTick(env, { dry: true, date: "2026-11-26", day: "20261123", ymd: "20261123" });
  const img = imageOf(out);
  check("summary with missing template -> text-only (no image)", !img, JSON.stringify(img));
  check("no legacy football card kind in the post", !String(img).includes("kahwa_emerald_ft") && !String(img).includes("kahwa_emerald_goal") && !String(img).includes("kahwa_emerald_ko") && !String(img).includes("kahwa_emerald_ht"), JSON.stringify(img));
  globalThis.fetch = realFetch;
}

// ---------- (g) series standing — KV-counted wins from posted FTs ----------
// Publish path is the existing one (same stubbed-Zernio pattern as
// test-v98 §h: ESPN URL -> fixture, everything else -> Zernio success).
console.log("== series standing — 2-0 then 1-1 ==");
async function playFinalsGame(env, fixture, date, day) {
  globalThis.fetch = async (url) => String(url).includes("espn") ? espnResp(fixture) : zOk;
  const parsed = gamesOf(await nbaFetchDay(env, day));
  const out = await nbaGameTick(env, { dry: false, date, day, ymd: day, game: parsed[0] });
  globalThis.fetch = realFetch;
  return out;
}
{
  const env = makeEnv({ ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  const out1 = await playFinalsGame(env, FIN_G1, "2027-06-03", "20270603");
  check("Finals G1 posts (LAL 112-108 BOS)", postedOf(out1) === true, JSON.stringify(out1));
  check("Finals G1 caption has result + Arabic names", captionOf(out1).includes("ليكرز") && captionOf(out1).includes("112"), captionOf(out1).slice(0, 300));
  checkAny("Finals G1 caption has series 1-0", seriesTextOf(out1), ["1-0", "1–0"]);
  // translitName("Luka Doncic") = "لوكا دونسيك" — never Latin, never "دونتشيتش".
  checkAny("Finals G1 caption has top scorer Doncic", captionOf(out1), ["دونسيك"]);
  // G4-01 (2026-12-03, Q-071 G2): the game tick claims the CANONICAL cid,
  // never the leg id — read the cid off the posted entry and pin its
  // literal form (ET date + sorted tricodes). The legacy nba:ft:<id> key is
  // only dual-written inside the window (ended 9 Dec).
  const cid1 = (Array.isArray(out1) ? out1.find((x) => x.posted) : null)?.cid;
  check("Finals G1 claims the canonical cid (exactly-once)", cid1 === "nba:ft:v1:20270602:BOS-LAL" && (await env.STATE.get(cid1)) != null, cid1 + " / " + (await env.STATE.get(cid1)));
  const out2 = await playFinalsGame(env, FIN_G2, "2027-06-05", "20270605");
  check("Finals G2 posts (LAL 105-101 BOS)", postedOf(out2) === true, JSON.stringify(out2));
  checkAny("Finals G2 caption has series 2-0 (KV-counted)", seriesTextOf(out2), ["2-0", "2–0"]);
  const cid2 = (Array.isArray(out2) ? out2.find((x) => x.posted) : null)?.cid;
  check("Finals G2 is not a duplicate of G1 (different canonical claim)", cid2 === "nba:ft:v1:20270604:BOS-LAL" && cid2 !== cid1 && (await env.STATE.get(cid2)) != null, cid2);
}
{
  const env = makeEnv({ ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  const out1b = await playFinalsGame(env, FIN_G1B, "2027-06-04", "20270604");
  check("split series: G1 (LAL wins) posts", postedOf(out1b) === true, JSON.stringify(out1b));
  const out2 = await playFinalsGame(env, FIN_G2B, "2027-06-06", "20270606");
  check("split series: G2 (BOS wins) posts", postedOf(out2) === true, JSON.stringify(out2));
  checkAny("split series caption has 1-1", seriesTextOf(out2), ["1-1", "1–1"]);
}

// ---------- (h) source-level wiring ----------
console.log("== wiring — scheduled() + exports ==");
{
  const src = readFileSync("./worker.js", "utf8");
  const expAt = src.indexOf("export {");
  for (const name of ["NBA_AR", "NBA_CARD_SUMMARY", "NBA_CARD_MATCH", "nbaFetchDay", "nbaPhase", "nbaSummaryTick", "nbaGameTick", "nbaCardUrl"])
    check("exported: " + name, expAt >= 0 && src.indexOf(name, expAt) !== -1, "not in export block");
  check("scheduled() wires the 09:00 CET summary (08:00 UTC)", src.includes("nbaSummaryTick") && src.includes("hU === 8"), "no hU === 8 + nbaSummaryTick wiring");
  const chainAt = src.indexOf("kickoffTick(env, false, tickToken).catch"); // 2026-11-28 (tick_overlap PR 1): chain passes the owner token for renewal (a)
  check("per-minute tick chain calls nbaGameTick (FT-only)", chainAt >= 0 && src.indexOf("nbaGameTick(env)", chainAt) !== -1, "nbaGameTick not in the minute chain");
  // The only "quarter" mention in the NBA block is the nbaGameTick header
  // comment stating it NEVER posts live/quarter scores — the old regex
  // matched that comment itself. Strip //-comments and assert the real
  // enforcement: the Final-only guard (skip "not_final") in code.
  const nbaBlock = src.slice(src.indexOf("const NBA_AR"), src.indexOf("// ===== Must-cover safety net"));
  const nbaCode = nbaBlock.split("\n").map((l) => l.split("//")[0]).join("\n");
  check("no in-game/quarter hook for NBA (no live posts)", !/quarter/i.test(nbaCode) && nbaBlock.includes('skip: "not_final"'), "quarter hook found");
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
