// test-standings-playoff-round-2026-11-26.mjs — standings after EVERY round
// (Momo 26 Nov 2026 09:07 CET: "ولازم ترتيب الدوري بعد كل جولة").
// The gap (research in ../standings/REPORT.md): the 24 Nov gate dedupes by
// ROUND NUMBER (max games played). In the Clausura the group tables FREEZE
// at 16 games when the regular season ends, so after every playoff round
// the gate passes, the settle passes, and the round key
// st:round:arg.1:<zone>:16 is already sealed — NOTHING posts for the whole
// playoff phase.
// REWORK 26 Nov (Momo 10:23 CET "طبق التوصية انا موافق" — the big-channels
// verdict is UNANIMOUS: nobody re-posts the frozen table after a playoff
// round; TNT/ESPN post the qualified teams + the next-round bracket): the
// post is the QUALIFIED TEAMS for the next round + the NEXT-ROUND PAIRINGS,
// one post per stage per zone, TEXT-ONLY (the emerald end-round card renders
// "نهاية الجولة N" and has no stage label). Winners + pairings come from ONE
// FotMob leagues call (id 112, season 2026): playoff.rounds[].matchups[]
// carries the authoritative winner (TRAP: matches[].home.winner is false for
// BOTH teams on a shoot-out — Vélez–Belgrano 2-2, pens 3-1, winner 10079).
// Pairing dates are NOT posted: the feed's next-round utcTime is a
// placeholder (all 26 Nov QF ties read 2026-11-29T00:00:00Z with
// matchDateTbd — the real times live only on TNT/ESPN), so a date line
// would be invented. If the pairings are incomplete and the stage is
// younger than 12h, the post WAITS (no seal, next tick retries); at 12h+
// it posts the qualified list alone.
// Covers: stPlayoffKey / stPlayoffStage / stPlayoffParseLeague / stZoneKey
// (pure), the full standingsRun playoff flow (8th finals pending /
// complete / aged, QF→SF, F→champion, dedupe, text-only, no dates), the
// regular-season path unchanged, the ESPN-fallback fail-closed case (no
// stage -> no playoff post), and the UEL guard (t2Standings still refuses
// a table with a banned team — Hapoel Tel Aviv).
import { standingsRun, stRoundGate, stPlayoffStage, stPlayoffKey, stPlayoffParseLeague, stZoneKey, t2Standings, tr } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const LAST_FT = NOW - 5 * H; // last finished match 5h ago (settled, >118 min)
const LAST_FT_OLD = NOW - 13 * H; // last finished match 13h ago (past the 12h pairings wait)
const LAST_FT_DAY = ymd(new Date(LAST_FT));

// ---------- stPlayoffKey ----------
ok("key: Clausura - 8th Finals", stPlayoffKey("Clausura - 8th Finals") === "8th-finals", stPlayoffKey("Clausura - 8th Finals"));
ok("key: Clausura - Quarterfinals", stPlayoffKey("Clausura - Quarterfinals") === "quarterfinals");
ok("key: Clausura - Quarter-Final", stPlayoffKey("Clausura - Quarter-Final") === "quarterfinals");
ok("key: Clausura - Semifinals", stPlayoffKey("Clausura - Semifinals") === "semifinals");
ok("key: Clausura - Semi-Final", stPlayoffKey("Clausura - Semi-Final") === "semifinals");
ok("key: Clausura - Final", stPlayoffKey("Clausura - Final") === "final");
ok("key: Torneo Clausura -> none", stPlayoffKey("Torneo Clausura") === "");
ok("key: Liga Profesional - Clausura -> none", stPlayoffKey("Liga Profesional - Clausura") === "");
ok("key: empty -> none", stPlayoffKey("") === "");
ok("key: Argentine Liga Profesional de Fútbol -> none", stPlayoffKey("Argentine Liga Profesional de Fútbol") === "");

// ---------- stPlayoffStage (pure) ----------
const ev = (st, ms, stage) => ({ date: iso(ms), st, stage });
ok("stage: 8th finals done 5h ago",
  stPlayoffStage([ev("post", LAST_FT, "Clausura - 8th Finals"), ev("post", LAST_FT - 2 * H, "Clausura - 8th Finals")], NOW) === "8th-finals");
ok("stage: quarterfinals",
  stPlayoffStage([ev("post", LAST_FT, "Clausura - Quarterfinals")], NOW) === "quarterfinals");
ok("stage: semifinals",
  stPlayoffStage([ev("post", LAST_FT, "Clausura - Semifinals")], NOW) === "semifinals");
ok("stage: final",
  stPlayoffStage([ev("post", LAST_FT, "Clausura - Final")], NOW) === "final");
ok("stage: no stage info -> none",
  stPlayoffStage([ev("post", LAST_FT, ""), ev("post", LAST_FT - 2 * H, undefined)], NOW) === "");
ok("stage: regular season only -> none",
  stPlayoffStage([ev("post", LAST_FT, "Torneo Clausura")], NOW) === "");
ok("stage: mixed 8th + QF inside 72h -> none (fail closed)",
  stPlayoffStage([ev("post", LAST_FT, "Clausura - Quarterfinals"), ev("post", LAST_FT - 2 * H, "Clausura - 8th Finals")], NOW) === "");
ok("stage: playoff matches 5 days ago (outside 72h) -> none",
  stPlayoffStage([ev("post", NOW - 5 * 24 * H, "Clausura - 8th Finals")], NOW) === "");
ok("stage: latest done is regular, older is playoff -> none",
  stPlayoffStage([ev("post", LAST_FT, "Torneo Clausura"), ev("post", LAST_FT - 2 * H, "Clausura - 8th Finals")], NOW) === "");
ok("stage: pre-match (next round) does not count",
  stPlayoffStage([ev("pre", NOW + 30 * H, "Clausura - Quarterfinals")], NOW) === "");

// ---------- stPlayoffParseLeague (pure) — the real 26 Nov FotMob payload, trimmed ----------
// Vélez–Belgrano is the shoot-out trap: matches[0].home.winner AND away.winner
// are BOTH false (2-2, pens 3-1) — the winner lives ONLY on matchup.winner (10079).
const REAL_LEAGUES = { playoff: { rounds: [
  { stage: "1/8", participantCount: 16, started: true, matchups: [
    { homeTeam: "Vélez Sarsfield", awayTeam: "Belgrano", homeTeamId: 10079, awayTeamId: 10092, winner: 10079, aggregatedWinner: 10079,
      matches: [{ matchId: 1000023194, status: { utcTime: "2026-11-20T23:00:00Z", finished: true, scoreStr: "2 - 2" }, home: { winner: false }, away: { winner: false } }] },
    { homeTeam: "Defensa y Justicia", awayTeam: "Barracas Central", homeTeamId: 161730, awayTeamId: 213534, winner: 213534, aggregatedWinner: 213534,
      matches: [{ matchId: 1000023196, status: { utcTime: "2026-11-21T18:00:00Z", finished: true, scoreStr: "0 - 1" }, home: { winner: false }, away: { winner: true } }] },
  ] },
  { stage: "1/4", participantCount: 8, started: false, matchups: [
    { homeTeam: "Vélez Sarsfield", awayTeam: "Independiente", homeTeamId: 10079, awayTeamId: 10078, winner: null, aggregatedWinner: null,
      matches: [{ matchId: 1000024632, status: { utcTime: "2026-11-29T00:00:00Z", finished: false, scoreStr: null } }] },
    { homeTeam: "Rosario Central", awayTeam: "Barracas Central", homeTeamId: 10084, awayTeamId: 213534, winner: null, aggregatedWinner: null,
      matches: [{ matchId: 1000024633, status: { utcTime: "2026-11-29T00:00:00Z", finished: false, scoreStr: null } }] },
    { homeTeam: "Instituto", awayTeam: "River Plate", homeTeamId: 10090, awayTeamId: 10076, winner: null, aggregatedWinner: null,
      matches: [{ matchId: 1000024638, status: { utcTime: "2026-11-29T00:00:00Z", finished: false, scoreStr: null } }] },
    {},
  ] },
] } };
{
  const p = stPlayoffParseLeague(REAL_LEAGUES);
  ok("parse: 2 rounds", p.rounds.length === 2, JSON.stringify(p.rounds.length));
  ok("parse: 1/8 has 2 matchups", p.rounds[0].matchups.length === 2);
  ok("parse: Vélez pens winner is 10079 (NOT from home.winner — both false)", p.rounds[0].matchups[0].winnerId === 10079, JSON.stringify(p.rounds[0].matchups[0].winnerId));
  ok("parse: Vélez finished + matchId", p.rounds[0].matchups[0].finished === true && String(p.rounds[0].matchups[0].matchId) === "1000023194");
  ok("parse: Barracas winner 213534", p.rounds[0].matchups[1].winnerId === 213534);
  ok("parse: 1/4 has 3 matchups ({} TBD slot skipped)", p.rounds[1].matchups.length === 3, JSON.stringify(p.rounds[1].matchups.length));
  ok("parse: 1/4 winners all null, none finished", p.rounds[1].matchups.every((m) => m.winnerId === null && m.finished === false));
  ok("parse: no playoff -> no rounds", stPlayoffParseLeague({}).rounds.length === 0 && stPlayoffParseLeague(null).rounds.length === 0);
}

// ---------- stZoneKey (pure) ----------
ok("zonekey: Gimnasia LP -> gimnasia la plata (the alias)", stZoneKey("Gimnasia LP") === "gimnasia la plata", stZoneKey("Gimnasia LP"));
ok("zonekey: Gimnasia La Plata -> gimnasia la plata", stZoneKey("Gimnasia La Plata") === "gimnasia la plata");
ok("zonekey: Instituto (Córdoba) -> instituto (parens stripped)", stZoneKey("Instituto (Córdoba)") === "instituto", stZoneKey("Instituto (Córdoba)"));
ok("zonekey: Vélez Sarsfield -> velez sarsfield (accents stripped)", stZoneKey("Vélez Sarsfield") === "velez sarsfield", stZoneKey("Vélez Sarsfield"));
ok("zonekey: Belgrano (Córdoba) -> belgrano", stZoneKey("Belgrano (Córdoba)") === "belgrano");

// ---------- the 6 new TEAMS_EXTRA entries resolve ----------
ok("tr: Vélez Sarsfield", tr("Vélez Sarsfield") === "فيليز سارسفيلد", tr("Vélez Sarsfield"));
ok("tr: Barracas Central", tr("Barracas Central") === "باراكاس سنترال", tr("Barracas Central"));
ok("tr: Rosario Central", tr("Rosario Central") === "روزاريو سنترال", tr("Rosario Central"));
ok("tr: Instituto", tr("Instituto") === "إنستيتوتو", tr("Instituto"));
ok("tr: Gimnasia LP", tr("Gimnasia LP") === "خيمناسيا لابلاتا", tr("Gimnasia LP"));
ok("tr: Gimnasia La Plata", tr("Gimnasia La Plata") === "خيمناسيا لابلاتا", tr("Gimnasia La Plata"));
ok("tr: Instituto (Córdoba) via key index", tr("Instituto (Córdoba)") === "إنستيتوتو", tr("Instituto (Córdoba)"));

// ---------- UEL guard: banned team in the table still blocks ----------
// (t2Standings is the Top-5/UCL/UEL/UECL path — table2Tick. The UEL table
// carries Hapoel Tel Aviv, so it must keep returning the banned error and
// never post, before and after this fix.)
const t2Ent = (name, rank, pts, gp) => ({ team: { displayName: name, id: "" }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts },
  { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: 5 },
  { name: "wins", value: 3 }, { name: "ties", value: 1 }, { name: "losses", value: 1 },
  { name: "pointsFor", value: 9 }, { name: "pointsAgainst", value: 4 } ] });
const UCL_NAMES = ["Real Madrid", "Barcelona", "Liverpool", "Arsenal", "Manchester City", "Bayern Munich",
  "Paris Saint-Germain", "Inter", "AC Milan", "Borussia Dortmund", "Atlético Madrid", "Juventus"];
const uclTable = (banned) => ({ children: [{ name: "League Phase", standings: { entries:
  UCL_NAMES.map((n, i) => t2Ent(n, i + 1, 12 - i, 5)).concat(banned ? [t2Ent("Hapoel Tel Aviv", 13, 0, 5)] : []) } }] });
const realFetch0 = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/standings")) return new Response(JSON.stringify(uclTable(true)), { status: 200 });
  return new Response(JSON.stringify({}), { status: 404 });
};
{
  const T = await t2Standings({}, { lg: "uefa.europa", ar: "الدوري الأوروبي" });
  ok("uel: Hapoel in the table -> banned error", T.err === "banned team in table", JSON.stringify(T.err));
}
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/standings")) return new Response(JSON.stringify(uclTable(false)), { status: 200 });
  return new Response(JSON.stringify({}), { status: 404 });
};
{
  const T = await t2Standings({}, { lg: "uefa.champions", ar: "دوري أبطال أوروبا" });
  ok("uel-control: clean table returns rows", !T.err && T.rows.length === 12 && T.rows[0].ar === "ريال مدريد", JSON.stringify(T.err || T.rows.length));
}
globalThis.fetch = realFetch0;

// ---------- fake env + fetch stub (mirrors test-standings-round-complete-2026-11-24) ----------
function fakeEnv() {
  const m = new Map();
  return {
    TABLE_V2: "true", ENABLED: "true", TABLE_V2_CRON: "slot",
    STATE: {
      _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); },
    },
  };
}
// Real 8th-final ties, 20–26 Nov 2026 (FotMob ids + team ids, live 26 Nov).
// backH = hours before the anchor (the last tie, Boca–Rivadavia). The anchor
// is LAST_FT (5h ago) except in the "old" scenario (LAST_FT_OLD, 13h ago).
const R16_TIES = [
  [1000023194, "Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 121],
  [1000023196, "Defensa y Justicia", "Barracas Central", 161730, 213534, 213534, 102],
  [1000023199, "Argentinos Juniors", "Independiente", 10086, 10078, 10078, 100],
  [1000023195, "Rosario Central", "Gimnasia Mendoza", 10084, 568727, 10084, 77],
  [1000023193, "River Plate", "Lanús", 10076, 10082, 10076, 74],
  [1000023192, "Instituto", "Huracán", 10090, 10081, 10090, 71],
  [1000023198, "Gimnasia LP", "Newell's Old Boys", 10103, 10201, 10103, 52],
  [1000023197, "Boca Juniors", "Independiente Rivadavia", 10077, 161729, 10077, 0],
];
// Simulated QF results (the 28–29 Nov ties, played out in the test so the
// QF→SF flow is provable before the ties are actually played). The 4th QF
// tie id (1000024641, Boca–Gimnasia) is invented — the live feed still has
// {} for that slot.
const QF_TIES = [
  [1000024632, "Vélez Sarsfield", "Independiente", 10079, 10078, 10079, 6],
  [1000024633, "Rosario Central", "Barracas Central", 10084, 213534, 10084, 4],
  [1000024638, "Instituto", "River Plate", 10090, 10076, 10090, 2],
  [1000024641, "Boca Juniors", "Gimnasia LP", 10077, 10103, 10077, 0],
];
const SF_PAIRINGS = [["Vélez Sarsfield", "Rosario Central", 10079, 10084], ["Instituto", "Boca Juniors", 10090, 10077]];
const F_TIE = [1000024801, "Vélez Sarsfield", "Boca Juniors", 10079, 10077, 10077, 0];
// FotMob bundle mode: the same bundle is served for every date in the range
// (fotmobEvents dedupes by match id). "dead" = FotMob unreachable (ESPN fallback).
let fmMode = "playoff8";
let fmAnchor = LAST_FT;
const fmMatch = (id, home, away, stage, ms) => ({ id, home: { name: home }, away: { name: away },
  status: { utcTime: iso(ms), finished: true, started: true }, tournamentStage: stage });
const FM_BUNDLE = () => {
  if (fmMode === "dead") return null;
  if (fmMode === "playoffQF") {
    const stage = "Clausura - Quarterfinals";
    return { leagues: [{ name: "Liga Profesional - Clausura - Quarterfinals", ccode: "ARG", matches:
      QF_TIES.map(([id, h, a, , , , bh]) => fmMatch(String(id), h, a, stage, LAST_FT - bh * H)) }] };
  }
  if (fmMode === "playoffF") {
    const [id, h, a] = F_TIE;
    return { leagues: [{ name: "Liga Profesional - Clausura - Final", ccode: "ARG", matches:
      [fmMatch(String(id), h, a, "Clausura - Final", LAST_FT)] }] };
  }
  if (fmMode === "regular") {
    return { leagues: [{ name: "Liga Profesional - Clausura - Round 16", ccode: "ARG", matches: [
      fmMatch("fm1", "Boca Juniors", "Independiente Rivadavia", "Torneo Clausura", LAST_FT),
      fmMatch("fm2", "Rosario Central", "San Lorenzo", "Torneo Clausura", LAST_FT),
    ] }] };
  }
  return { leagues: [{ name: "Liga Profesional - Clausura - 8th Finals", ccode: "ARG", matches:
    R16_TIES.map(([id, h, a, , , , bh]) => fmMatch(String(id), h, a, "Clausura - 8th Finals", fmAnchor - bh * H)) }] };
};
// FotMob leagues payload (playoff bracket) per mode. The 1/8 round is the
// real 26 Nov feed; later rounds are the test's simulated bracket.
const lgM = (home, away, homeId, awayId, winnerId, matchId, finished) => ({
  homeTeam: home, awayTeam: away, homeTeamId: homeId, awayTeamId: awayId,
  winner: winnerId, aggregatedWinner: winnerId,
  matches: [{ matchId, status: { utcTime: iso(LAST_FT), finished, scoreStr: finished ? "2 - 1" : null } }],
});
const lgRound = (stage, matchups) => ({ stage, participantCount: matchups.length * 2, started: true, matchups });
const LEAGUES = () => {
  const r16 = lgRound("1/8", R16_TIES.map(([id, h, a, hid, aid, w]) => lgM(h, a, hid, aid, w, id, true)));
  const qf3 = lgRound("1/4", [
    lgM("Vélez Sarsfield", "Independiente", 10079, 10078, null, 1000024632, false),
    lgM("Rosario Central", "Barracas Central", 10084, 213534, null, 1000024633, false),
    lgM("Instituto", "River Plate", 10090, 10076, null, 1000024638, false),
    {},
  ]);
  const qf4drawn = lgRound("1/4", QF_TIES.map(([id, h, a, hid, aid]) => lgM(h, a, hid, aid, null, id, false)));
  const qfDone = lgRound("1/4", QF_TIES.map(([id, h, a, hid, aid, w]) => lgM(h, a, hid, aid, w, id, true)));
  const sfDrawn = lgRound("1/2", SF_PAIRINGS.map(([h, a, hid, aid], i) => lgM(h, a, hid, aid, null, 1000024701 + i, false)));
  const sfDone = lgRound("1/2", [
    lgM("Vélez Sarsfield", "Rosario Central", 10079, 10084, 10079, 1000024701, true),
    lgM("Instituto", "Boca Juniors", 10090, 10077, 10077, 1000024702, true),
  ]);
  const finalDone = lgRound("1/1", [lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, 10077, 1000024801, true)]);
  if (fmMode === "playoff8" || fmMode === "playoff8old") return { playoff: { rounds: [r16, qf3] } };
  if (fmMode === "playoff8complete") return { playoff: { rounds: [r16, qf4drawn] } };
  if (fmMode === "playoffQF") return { playoff: { rounds: [r16, qfDone, sfDrawn] } };
  if (fmMode === "playoffF") return { playoff: { rounds: [r16, qfDone, sfDone, finalDone] } };
  return { playoff: { rounds: [r16, qf3] } };
};
const sbEv = (home, away, state, ms) => ({
  id: "e" + home + away, date: iso(ms), status: { type: { state } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: home } },
    { homeAway: "away", team: { displayName: away } } ] }],
});
const SB = {
  "arg.1": { events: [sbEv("Boca Juniors", "Independiente Rivadavia", "post", LAST_FT), sbEv("Rosario Central", "San Lorenzo", "post", LAST_FT - 2 * H)] },
  "bra.1": { events: [sbEv("Flamengo", "Palmeiras", "post", LAST_FT), sbEv("Botafogo", "São Paulo", "pre", NOW + 12 * H)] },
  "sau.1": { events: [] },
  "egy.1": { events: [] },
};
const stEnt = (name, rank, pts, gp) => ({ team: { displayName: name }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts },
  { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: 5 } ] });
// LIVE zone split, 26 Nov (ESPN standings): Group A = Instituto, Boca,
// Vélez, Independiente; Group B = Rosario, Gimnasia La Plata, River,
// Barracas. (The old test's stub had Independiente in Group B — wrong live.)
const STANDINGS = {
  "arg.1": { children: [
    { name: "Group A", standings: { entries: [stEnt("Instituto (Córdoba)", 1, 34, 16), stEnt("Boca Juniors", 2, 33, 16), stEnt("Vélez Sarsfield", 3, 28, 16), stEnt("Independiente", 7, 23, 16)] } },
    { name: "Group B", standings: { entries: [stEnt("Rosario Central", 1, 34, 16), stEnt("Gimnasia La Plata", 3, 31, 16), stEnt("River Plate", 4, 26, 16), stEnt("Barracas Central", 5, 26, 16)] } },
  ] },
  "bra.1": { children: [{ name: "2026", standings: { entries: [stEnt("Flamengo", 1, 70, 34), stEnt("Palmeiras", 2, 68, 34)] } }] },
};
let wikiUpdate = iso(LAST_FT - 3 * 24 * H).slice(0, 10); // ALG wiki STALE in every scenario below (ALG must skip, so only ARG posts)
const wikiText = () => `{{#invoke:Sports table|main|style=WDL
|update=${wikiUpdate}
|team_order=JSK,MCA,CRB,ESS,JEB
|name_JSK=[[JS Kabylie]]
|win_JSK=6|draw_JSK=3|loss_JSK=1|gf_JSK=14|ga_JSK=4
|name_MCA=[[MC Alger]]
|win_MCA=5|draw_MCA=2|loss_MCA=2|gf_MCA=10|ga_MCA=4
|name_CRB=[[CR Belouizdad]]
|win_CRB=5|draw_CRB=2|loss_CRB=2|gf_CRB=9|ga_CRB=5
|name_ESS=[[ES Sétif]]
|win_ESS=4|draw_ESS=2|loss_ESS=3|gf_ESS=8|ga_ESS=7
|name_JEB=[[JS El Biar]]
|win_JEB=4|draw_JEB=0|loss_JEB=6|gf_JEB=10|ga_JEB=14
}}`;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  const body = (o, status = 200) => new Response(JSON.stringify(o), { status });
  if (u.includes("/api/data/leagues")) return body(LEAGUES()); // the playoff bracket — BEFORE the generic fotmob.com branch
  if (u.includes("fotmob.com")) { const b = FM_BUNDLE(); return b ? body(b) : new Response("{}", { status: 500 }); }
  if (u.includes("thesportsdb.com/api/v1/json/123/eventsday.php")) {
    const d = (u.match(/[?&]d=(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
    const isFtDay = d === iso(LAST_FT).slice(0, 10);
    return body({ events: isFtDay ? [{ idEvent: "1", dateEvent: d, strTime: iso(LAST_FT).slice(11, 19), intHomeScore: "1", intAwayScore: "1", strHomeTeam: "JS Kabylie", strAwayTeam: "MC Alger" }] : [] });
  }
  if (u.includes("thesportsdb.com")) return body({ events: null });
  if (u.includes("/scoreboard?dates=")) {
    const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || "";
    return body(SB[lg] || { events: [] });
  }
  if (u.includes("/standings")) {
    const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || "";
    return body(STANDINGS[lg] || { children: [] });
  }
  if (u.includes("en.wikipedia.org") && u.includes("Algerian")) return body({ parse: { wikitext: wikiText() } });
  if (u.includes("en.wikipedia.org")) return body({ query: { pages: {} } });
  return body({}, 404);
};

const standingsPosts = (out) => out.filter((o) => o.kind === "standings");
async function settleSnapshots(env) { // run once to store snapshots, then age them 3h so the settle passes
  const out1 = await standingsRun(env, false, false);
  ok("settle: first run stores snapshot, posts nothing", standingsPosts(out1).length === 0, JSON.stringify(out1.map((o) => o.skip || o.kind)));
  for (const k of [...env.STATE._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env.STATE._m.get(k)); s.t = Date.now() - 3 * H; env.STATE._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
}
const sealRound16 = async (env) => {
  await env.STATE.put("st:round:arg.1:0:16", "1");
  await env.STATE.put("st:round:arg.1:1:16", "1");
};
const argPosts = (posts) => posts.filter((p) => p.message.includes("الدوري الأرجنتيني"));

// ---------- full run: 8th finals, pairings INCOMPLETE (3/4) + stage 5h old -> WAIT ----------
// (Live 26 Nov: the Boca–Gimnasia QF slot is still {} ~10h after Boca's win.)
{
  fmMode = "playoff8"; fmAnchor = LAST_FT;
  const env = fakeEnv();
  await sealRound16(env); // round 16 already posted (24 Nov) — the old code stops here, forever
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out);
  ok("pending: NO post while the pairings are incomplete and the stage is young", posts.length === 0, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("pending: says playoff pairings pending", out.some((o) => (o.skip || "") === "playoff pairings pending"), JSON.stringify(out.map((o) => o.skip || o.kind)));
  ok("pending: NO playoff key written (next tick retries)", !(await env.STATE.get("st:round:arg.1:0:playoff-8th-finals")) && !(await env.STATE.get("st:round:arg.1:1:playoff-8th-finals")));
  ok("pending: round-16 keys untouched", (await env.STATE.get("st:round:arg.1:0:16")) === "1" && (await env.STATE.get("st:round:arg.1:1:16")) === "1");
}

// ---------- full run: 8th finals COMPLETE (4/4 pairings) — the qualified list + pairings ----------
{
  fmMode = "playoff8complete"; fmAnchor = LAST_FT;
  const env = fakeEnv();
  await sealRound16(env);
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = argPosts(standingsPosts(out));
  ok("complete: ARG posts BOTH zones (2 posts)", posts.length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  const za = posts.find((p) => p.message.includes("المجموعة أ"));
  const zb = posts.find((p) => p.message.includes("المجموعة ب"));
  ok("complete: zone A post exists", !!za);
  ok("complete: zone B post exists", !!zb);
  ok("complete: header says المتأهلون إلى ربع النهائي", posts.every((p) => p.message.includes("✅ المتأهلون إلى ربع النهائي في الدوري الأرجنتيني")));
  ok("complete: zone A qualifiers (Instituto, Boca, Vélez, Independiente)",
    za && ["إنستيتوتو", "بوكا جونيورز", "فيليز سارسفيلد", "إنديبندينتي"].every((n) => za.message.includes("• " + n)), za?.message);
  ok("complete: zone B qualifiers (Rosario, Gimnasia La Plata, River, Barracas)",
    zb && ["روزاريو سنترال", "خيمناسيا لابلاتا", "ريفر بليت", "باراكاس سنترال"].every((n) => zb.message.includes("• " + n)), zb?.message);
  ok("complete: all 4 QF pairings listed",
    posts.every((p) => ["فيليز سارسفيلد × إنديبندينتي", "روزاريو سنترال × باراكاس سنترال", "إنستيتوتو × ريفر بليت", "بوكا جونيورز × خيمناسيا لابلاتا"].every((t) => p.message.includes("• " + t))), JSON.stringify(posts.map((p) => p.message)));
  ok("complete: pairings block header (no 📅 — tagify strips calendar emojis)", posts.every((p) => p.message.includes("مباريات ربع النهائي:")));
  ok("complete: NO date anywhere (the feed's 29 Nov is a placeholder — never invented)",
    posts.every((p) => !/29|28 نوفمبر|2026-11-29|\d{1,2}\/\d{1,2}/.test(p.message)), JSON.stringify(posts.map((p) => p.message)));
  ok("complete: NO frozen table (no points lines)", posts.every((p) => !p.message.includes("نقاط") && !p.message.includes("نقطة")), JSON.stringify(posts.map((p) => p.message)));
  ok("complete: NO old caption (بعد ثمن النهائي / ترتيب ... بعد)", !posts.some((p) => p.message.includes("بعد ثمن النهائي") || p.message.includes("📊 ترتيب")));
  ok("complete: TEXT-ONLY — no card promised (image empty)", posts.every((p) => !p.image), JSON.stringify(posts.map((p) => p.image)));
  ok("complete: playoff keys written", (await env.STATE.get("st:round:arg.1:0:playoff-8th-finals")) === "1" && (await env.STATE.get("st:round:arg.1:1:playoff-8th-finals")) === "1");
  ok("complete: round-16 keys untouched", (await env.STATE.get("st:round:arg.1:0:16")) === "1" && (await env.STATE.get("st:round:arg.1:1:16")) === "1");
  ok("complete: ALG skipped (wiki stale)", out.some((o) => o.id === "alg" && o.skip === "wiki not updated yet"));
  ok("complete: BRA blocked (match within 24h)", out.some((o) => o.id === "bra.1" && o.skip === "matches within 24h"));
  await env.STATE.delete("stlock");
  const out2 = await standingsRun(env, false, false);
  ok("complete: second run re-posts NOTHING (dedupe by stage)", standingsPosts(out2).length === 0, JSON.stringify(out2.map((o) => o.skip || o.kind)));
  ok("complete: second run says already posted playoff", out2.some((o) => (o.skip || "").includes("already posted playoff 8th-finals")));
}

// ---------- full run: 8th finals, pairings INCOMPLETE (3/4) but stage 13h old -> qualified list ALONE ----------
{
  fmMode = "playoff8old"; fmAnchor = LAST_FT_OLD;
  const env = fakeEnv();
  await sealRound16(env);
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = argPosts(standingsPosts(out));
  ok("aged: ARG posts BOTH zones (qualified list alone)", posts.length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("aged: header says المتأهلون إلى ربع النهائي", posts.every((p) => p.message.includes("✅ المتأهلون إلى ربع النهائي")));
  ok("aged: qualified lists present", posts.every((p) => (p.message.match(/• /g) || []).length === 4), JSON.stringify(posts.map((p) => p.message)));
  ok("aged: NO pairings block (incomplete after 12h — post the list alone)", !posts.some((p) => p.message.includes("مباريات")));
  ok("aged: TEXT-ONLY", posts.every((p) => !p.image));
  ok("aged: playoff keys written", (await env.STATE.get("st:round:arg.1:0:playoff-8th-finals")) === "1" && (await env.STATE.get("st:round:arg.1:1:playoff-8th-finals")) === "1");
}

// ---------- full run: quarterfinals — a new stage posts again, the old one does not ----------
{
  fmMode = "playoffQF"; fmAnchor = LAST_FT;
  const env = fakeEnv();
  await sealRound16(env);
  await env.STATE.put("st:round:arg.1:0:playoff-8th-finals", "1");
  await env.STATE.put("st:round:arg.1:1:playoff-8th-finals", "1");
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = argPosts(standingsPosts(out));
  ok("playoffQF: ARG posts BOTH zones again", posts.length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  const za = posts.find((p) => p.message.includes("المجموعة أ"));
  const zb = posts.find((p) => p.message.includes("المجموعة ب"));
  ok("playoffQF: header says المتأهلون إلى نصف النهائي", posts.every((p) => p.message.includes("✅ المتأهلون إلى نصف النهائي")));
  ok("playoffQF: zone A qualifiers (Vélez, Instituto, Boca — 3)",
    za && ["فيليز سارسفيلد", "إنستيتوتو", "بوكا جونيورز"].every((n) => za.message.includes("• " + n)), za?.message);
  ok("playoffQF: zone B qualifier (Rosario — 1)",
    zb && zb.message.includes("• روزاريو سنترال"), zb?.message);
  ok("playoffQF: both SF pairings listed",
    posts.every((p) => p.message.includes("• فيليز سارسفيلد × روزاريو سنترال") && p.message.includes("• إنستيتوتو × بوكا جونيورز")), JSON.stringify(posts.map((p) => p.message)));
  ok("playoffQF: NO ثمن النهائي re-post", !posts.some((p) => p.message.includes("ثمن النهائي")));
  ok("playoffQF: TEXT-ONLY", posts.every((p) => !p.image));
  ok("playoffQF: QF keys written", (await env.STATE.get("st:round:arg.1:0:playoff-quarterfinals")) === "1" && (await env.STATE.get("st:round:arg.1:1:playoff-quarterfinals")) === "1");
}

// ---------- full run: final — the champion posts in ITS zone only ----------
// (Simulated: Vélez beats Rosario in SF1, Boca beats Instituto in SF2, Boca
// beats Vélez in the final. Champion = Boca Juniors, Group A.)
{
  fmMode = "playoffF"; fmAnchor = LAST_FT;
  const env = fakeEnv();
  await sealRound16(env);
  await env.STATE.put("st:round:arg.1:0:playoff-8th-finals", "1");
  await env.STATE.put("st:round:arg.1:1:playoff-8th-finals", "1");
  await env.STATE.put("st:round:arg.1:0:playoff-quarterfinals", "1");
  await env.STATE.put("st:round:arg.1:1:playoff-quarterfinals", "1");
  await env.STATE.put("st:round:arg.1:0:playoff-semifinals", "1");
  await env.STATE.put("st:round:arg.1:1:playoff-semifinals", "1");
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = argPosts(standingsPosts(out));
  ok("final: exactly ONE post (the champion's zone)", posts.length === 1, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("final: champion post says بطل الدوري الأرجنتيني: بوكا جونيورز",
    posts[0] && posts[0].message.includes("🏆 بطل الدوري الأرجنتيني:") && posts[0].message.includes("• بوكا جونيورز"), posts[0]?.message);
  ok("final: champion post is league-wide (no zone label — the champion is the league champion)", posts[0] && !posts[0].message.includes("المجموعة"));
  ok("final: NO pairings block (no next round)", !posts.some((p) => p.message.includes("مباريات")));
  ok("final: TEXT-ONLY", posts.every((p) => !p.image));
  ok("final: zone B skips (no qualifiers in this zone)", out.some((o) => (o.skip || "") === "no qualifiers in this zone"), JSON.stringify(out.map((o) => o.skip || o.kind)));
  ok("final: BOTH final keys written (A posts, B seals its skip)",
    (await env.STATE.get("st:round:arg.1:0:playoff-final")) === "1" && (await env.STATE.get("st:round:arg.1:1:playoff-final")) === "1");
}

// ---------- regression: regular season — the old round path is unchanged ----------
{
  fmMode = "regular"; fmAnchor = LAST_FT;
  const env = fakeEnv();
  await settleSnapshots(env); // round-16 keys NOT sealed here
  const out = await standingsRun(env, false, false);
  const posts = argPosts(standingsPosts(out));
  ok("regular: ARG posts BOTH zones as round 16", posts.length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("regular: caption says بعد الجولة 16", posts.every((p) => p.message.includes("بعد الجولة 16")));
  ok("regular: NO playoff caption", !posts.some((p) => /بعد (ثمن|ربع|نصف) النهائي|بعد النهائي|المتأهلون|بطل/.test(p.message)));
  ok("regular: round keys written", (await env.STATE.get("st:round:arg.1:0:16")) === "1" && (await env.STATE.get("st:round:arg.1:1:16")) === "1");
  ok("regular: NO playoff keys written", !(await env.STATE.get("st:round:arg.1:0:playoff-8th-finals")) && !(await env.STATE.get("st:round:arg.1:1:playoff-8th-finals")));
}

// ---------- fail-closed: FotMob dead -> ESPN fallback has no stage -> no playoff post ----------
{
  fmMode = "dead"; fmAnchor = LAST_FT;
  const env = fakeEnv();
  await sealRound16(env);
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  ok("espn-fallback: NO playoff post without a stage", standingsPosts(out).length === 0, JSON.stringify(standingsPosts(out).map((p) => p.message.split("\n")[0])));
  ok("espn-fallback: says already posted round 16", out.some((o) => (o.skip || "").includes("already posted round 16")));
  ok("espn-fallback: NO playoff key written", !(await env.STATE.get("st:round:arg.1:0:playoff-8th-finals")));
}

globalThis.fetch = realFetch;
console.log(`standings-playoff-round: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
