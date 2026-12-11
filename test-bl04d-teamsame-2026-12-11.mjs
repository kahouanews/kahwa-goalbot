// test-bl04d-teamsame-2026-12-11.mjs — BL-04D E7 PR-1: teamSame choke point.
//
// E7 root: team-identity matching was exact-key / whole-word PREFIX only, so
// suffix clubs were invisible to verifiers — feed "Alaves" never matched
// FotMob/ESPN "Deportivo Alavés": fmFindMatch/liveTruthFor found no fixture,
// the HT header pair never oriented, the HT held until the 30-min stale_drop
// killed it (Real Madrid 0-1 Alaves HT missing, 28 Nov) and the held item
// froze the feed HWM. PR-1 adds teamSame (diacritics/case/prefix-suffix
// tokens, generic-head + ambiguous-city + reserve/directional guards) and
// routes every team-identity comparison through it. Stored keys and
// dictionary lookups are unchanged. Loose mode (legacy space-stripped
// prefix) only where the call site guards ambiguity (unique candidate /
// both-sides-match skip).
//
// Run: node test-bl04d-teamsame-2026-12-11.mjs (exit 1 on any FAIL)
import {
  teamSame, teamKey, verifyHtDecide, verifyFtDecide, verifyGoalDecide,
  liveTruthFor, fmFindMatch, bigTeam, isPopTeam, afTeamMatch, crestMatch,
  fmScorersFrom, scorersBlock, sameXi, applyPostedMinutes, t2RoundOver,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };
const same = (a, b) => teamSame(a, b) === true;
const diff = (a, b) => teamSame(a, b) === false;

// ---------- 1. suffix clubs (the E7 class) ----------
ok("Alaves == Deportivo Alavés", same("Alaves", "Deportivo Alavés"));
ok("Alavés == Deportivo Alaves (diacritics both ways)", same("Alavés", "Deportivo Alaves"));
ok("Betis == Real Betis", same("Betis", "Real Betis"));
ok("Sociedad == Real Sociedad", same("Sociedad", "Real Sociedad"));
ok("Verona == Hellas Verona", same("Verona", "Hellas Verona"));
ok("Alkmaar == AZ Alkmaar", same("Alkmaar", "AZ Alkmaar"));
ok("AZ == AZ Alkmaar (distinctive abbreviation)", same("AZ", "AZ Alkmaar"));
ok("Villa == Aston Villa, Palace == Crystal Palace (distinctive short forms)",
  same("Villa", "Aston Villa") && same("Palace", "Crystal Palace"));
ok("Osasuna == CA Osasuna", same("Osasuna", "CA Osasuna"));
ok("Espanyol == RCD Espanyol", same("Espanyol", "RCD Espanyol"));
ok("Mallorca == RCD Mallorca", same("Mallorca", "RCD Mallorca"));
ok("Dortmund == Borussia Dortmund", same("Dortmund", "Borussia Dortmund"));
ok("Frankfurt == Eintracht Frankfurt", same("Frankfurt", "Eintracht Frankfurt"));
ok("Bilbao == Athletic Bilbao", same("Bilbao", "Athletic Bilbao"));
ok("Gijón == Sporting Gijón", same("Gijón", "Sporting Gijón"));
ok("Santander == Racing Santander", same("Santander", "Racing Santander"));
ok("Hilal == Al Hilal", same("Hilal", "Al Hilal"));
ok("Kabylie == JS Kabylie", same("Kabylie", "JS Kabylie"));
ok("La Coruña == Deportivo La Coruña", same("La Coruña", "Deportivo La Coruña"));
ok("keys work too: alaves == deportivo alaves", same("alaves", "deportivo alaves"));
ok("case/punct: ALAVES == deportivo-alavés", same("ALAVES", "deportivo-alavés"));

// ---------- 2. prefix clubs (existing behaviour preserved) ----------
ok("Newcastle == Newcastle United", same("Newcastle", "Newcastle United"));
ok("Brighton == Brighton & Hove Albion", same("Brighton", "Brighton & Hove Albion"));
ok("Tottenham == Tottenham Hotspur", same("Tottenham", "Tottenham Hotspur"));
ok("Zenit == Zenit Saint Petersburg", same("Zenit", "Zenit Saint Petersburg"));
ok("PSV == PSV Eindhoven", same("PSV", "PSV Eindhoven"));
ok("Boca == Boca Juniors", same("Boca", "Boca Juniors"));
ok("Saint Germain == Paris Saint Germain", same("Saint Germain", "Paris Saint Germain"));
ok("exact still exact: Real Madrid == Real Madrid", same("Real Madrid", "Real Madrid"));
ok("legal forms still collapse: Sevilla == Sevilla FC", same("Sevilla", "Sevilla FC"));
ok("St/Saint: St Etienne == AS Saint-Étienne", same("St Etienne", "AS Saint-Étienne"));

// ---------- 3. generic heads never subset-match ----------
ok("Deportivo != Deportivo Alavés (bare Deportivo is La Coruña)", diff("Deportivo", "Deportivo Alavés"));
ok("Deportivo != Deportivo La Coruña", diff("Deportivo", "Deportivo La Coruña"));
ok("Real != Real Madrid", diff("Real", "Real Madrid"));
ok("Sporting != Sporting Gijón", diff("Sporting", "Sporting Gijón"));
ok("Union != Union Berlin", diff("Union", "Union Berlin"));
ok("Borussia != Borussia Dortmund", diff("Borussia", "Borussia Dortmund"));
ok("Inter != Inter Miami", diff("Inter", "Inter Miami"));
ok("Athletic != Athletic Bilbao (strict; loose pair sites keep legacy)", diff("Athletic", "Athletic Bilbao"));
ok("City != Manchester City", diff("City", "Manchester City"));
ok("United != Manchester United", diff("United", "Manchester United"));

// ---------- 4. distinct clubs never merge ----------
ok("Real Madrid != Real Betis", diff("Real Madrid", "Real Betis"));
ok("Manchester City != Manchester United", diff("Manchester City", "Manchester United"));
ok("Deportivo Alavés != Deportivo La Coruña", diff("Deportivo Alavés", "Deportivo La Coruña"));
ok("Al Hilal != Al Nassr", diff("Al Hilal", "Al Nassr"));
ok("Paris != Paris Saint Germain (Paris FC is the bare Paris)", diff("Paris", "Paris Saint Germain"));
ok("Madrid != Real Madrid (ambiguous bare city)", diff("Madrid", "Real Madrid"));
ok("Manchester != Manchester City (ambiguous bare city, strict)", diff("Manchester", "Manchester City"));
ok("Korea != South Korea", diff("Korea", "South Korea"));
ok("Congo != DR Congo", diff("Congo", "DR Congo"));
ok("Ireland != Northern Ireland", diff("Ireland", "Northern Ireland"));
ok("Alaves Women != Alaves", diff("Alaves Women", "Alaves"));
ok("Alaves U21 != Alaves", diff("Alaves U21", "Alaves"));
ok("Real Madrid Castilla != Real Madrid (reserve veto)", diff("Real Madrid Castilla", "Real Madrid"));
ok("Barcelona B != Barcelona (reserve veto)", diff("Barcelona B", "Barcelona"));
ok("Jong Ajax != Ajax (reserve veto)", diff("Jong Ajax", "Ajax"));
ok("Remo != Remo Stars (different clubs)", diff("Remo", "Remo Stars"));
ok("Newcastle != Newcastle Jets (different clubs)", diff("Newcastle", "Newcastle Jets"));
ok("Al Hilal != Al Hilal Omdurman (different clubs)", diff("Al Hilal", "Al Hilal Omdurman"));
ok("Estudiantes != Estudiantes Río Cuarto (different club; (RC) already collapses in teamKey)", diff("Estudiantes", "Estudiantes Río Cuarto"));
ok("Estudiantes != Estudiantes La Plata strict (generic head; loose pair sites keep legacy)", diff("Estudiantes", "Estudiantes La Plata") && teamSame("Estudiantes", "Estudiantes La Plata", true) === true);
ok("empty never matches", diff("", "") && diff("Alaves", "") && diff(null, "Alaves"));

// ---------- 5. loose mode = legacy prefix, guarded call sites only ----------
ok("loose: Depor == Deportivo La Coruña", teamSame("Depor", "Deportivo La Coruña", true) === true);
ok("loose: Sporting == Sporting Gijón", teamSame("Sporting", "Sporting Gijón", true) === true);
ok("loose: Alaves == Deportivo Alavés (suffix too)", teamSame("Alaves", "Deportivo Alavés", true) === true);
ok("strict: Depor != Deportivo La Coruña", diff("Depor", "Deportivo La Coruña"));

// ---------- 6. E7 integration: HT verifier orients on the suffix club ----------
const htDet = { header: { teams: [{ name: "Real Madrid", score: 0 }, { name: "Deportivo Alavés", score: 1 }],
    status: { started: true, finished: false, ongoing: true, liveTime: { short: "HT" } } },
  content: { matchFacts: { events: { events: [] } } } };
const ht = verifyHtDecide(htDet, { home: "Real Madrid", away: "Alaves", hs: 0, as: 1 });
ok("verifyHtDecide confirms Real 0-1 Alaves HT from Deportivo Alavés header", ht.v === "confirmed" && ht.why === "C5-ht-score", JSON.stringify(ht));
const htSwap = verifyHtDecide({ header: { teams: [{ name: "Deportivo Alavés", score: 1 }, { name: "Real Madrid", score: 0 }],
    status: { started: true, finished: false, ongoing: true, liveTime: { short: "HT" } } },
  content: { matchFacts: { events: { events: [] } } } },
  { home: "Real Madrid", away: "Alaves", hs: 0, as: 1 });
ok("verifyHtDecide orients a swapped Deportivo Alavés header", htSwap.v === "confirmed", JSON.stringify(htSwap));
const ft = verifyFtDecide({ header: { teams: [{ name: "Real Madrid", score: 2 }, { name: "Deportivo Alavés", score: 1 }],
    status: { started: true, finished: true, ongoing: false } },
  content: { matchFacts: { events: { events: [] } } } },
  { home: "Real Madrid", away: "Alaves", hs: 2, as: 1 });
ok("verifyFtDecide confirms FT vs Deportivo Alavés header", ft.v === "confirmed", JSON.stringify(ft));
const goal = verifyGoalDecide({ header: { teams: [{ name: "Real Madrid", score: 0 }, { name: "Deportivo Alavés", score: 1 }],
    status: { started: true, finished: false, ongoing: true, liveTime: { short: "23" } } },
  content: { matchFacts: { events: { events: [{ type: "Goal", time: 22, isHome: false, player: { name: "Martínez" }, homeScore: 0, awayScore: 0 }] } } } },
  { home: "Real Madrid", away: "Alaves", hs: 0, as: 1 }, "22", "Alaves", "Martínez");
ok("verifyGoalDecide confirms the Alaves goal (claimed team suffix form)", goal.v === "confirmed", JSON.stringify(goal));

// ---------- 7. liveTruthFor + fmFindMatch find the suffix fixture ----------
const bundle = { leagues: [{ name: "LaLiga", ccode: "ESP", matches: [{ id: 4242,
  home: { name: "Deportivo Alavés" }, away: { name: "Real Madrid" },
  status: { started: true, ongoing: true, finished: false, utcTime: new Date(Date.now() - 3600000).toISOString(), liveTime: { short: "45+2" } } }] }] };
const lt = liveTruthFor({ home: "Real Madrid", away: "Alaves" }, [bundle], Date.now(), { wantKey: "esp.1" });
ok("liveTruthFor rescues Alaves vs Deportivo Alavés bundle entry", !!lt && lt.state === "live" && lt.fmId === 4242, JSON.stringify(lt));
const ltDepor = liveTruthFor({ home: "Depor", away: "Barcelona" },
  [{ leagues: [{ name: "LaLiga", ccode: "ESP", matches: [{ id: 5868143,
    home: { name: "Deportivo La Coruña" }, away: { name: "Barcelona" },
    status: { started: true, ongoing: true, finished: false, utcTime: new Date(Date.now() - 3600000).toISOString(), liveTime: { short: "10" } } }] }] }],
  Date.now(), { wantKey: "esp.1" });
ok("liveTruthFor still rescues Depor (legacy loose prefix)", !!ltDepor && ltDepor.fmId === 5868143, JSON.stringify(ltDepor));

globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => bundle };
  return { ok: false, status: 404, json: async () => ({}) };
};
const fakeEnv = () => { const store = new Map(); return { STATE: {
  get: async (k, t) => { const v = store.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; },
  put: async (k, v) => { store.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
} }; };
const mid = await fmFindMatch(fakeEnv(), { home: "Real Madrid", away: "Alaves" }, "esp.1");
ok("fmFindMatch finds Deportivo Alavés bundle entry for feed Alaves", mid === 4242, JSON.stringify(mid));

// ---------- 8. gates / AF / crest / scorers / XI / posted minutes ----------
ok("bigTeam(Betis) via Real Betis BIG entry", bigTeam("Betis") === true);
ok("isPopTeam(Betis) via Real Betis POP entry", isPopTeam("Betis") === true);
ok("bigTeam(Real) still false", bigTeam("Real") === false);
ok("bigTeam(Paris) still false", bigTeam("Paris") === false);
ok("afTeamMatch(Alaves, Deportivo Alavés)", afTeamMatch("Alaves", "Deportivo Alavés") === true);
ok("crestMatch finds Deportivo Alavés entry for Alaves",
  crestMatch([{ n: ["Deportivo Alavés"], u: "u1" }], "Alaves") === "u1");
const scb = scorersBlock(
  ["GOAL! 22' — Martínez scores for Alaves. Real Madrid 0–1 Alaves. La Liga"],
  { home: "Real Madrid", away: "Alaves", hs: 0, as: 1 }, null);
ok("scorersBlock keeps the Alaves goal line", typeof scb === "string" && scb.includes("22"), JSON.stringify(scb));
const xiA = [{ team: "Alaves", xi: [{ n: "A One" }] }, { team: "Real Madrid", xi: [{ n: "B Two" }] }];
const xiB = [{ team: "Deportivo Alavés", xi: [{ n: "A One" }] }, { team: "Real Madrid", xi: [{ n: "B Two" }] }];
ok("sameXi: Alaves XI == Deportivo Alavés XI", sameXi(xiA, xiB) === true);
const goals = [{ min: "22", team: "Alaves", p: "Martínez" }];
applyPostedMinutes(goals, new Map([["deportivo alaves:mmartinez", ["23"]]]));
ok("applyPostedMinutes joins stored deportivo alaves component", goals[0].min === "23", JSON.stringify(goals));
const ro = t2RoundOver(
  [{ home: "Real Madrid", away: "Alaves", done: false, stale: false, name: "Real Madrid v Alaves", st: "in" }],
  new Set(["real madrid|deportivo alaves"]));
ok("t2RoundOver ESPN-completed suffix twin counts done", ro.doneT.length === 1, JSON.stringify(ro));
ok("teamKey unchanged: Deportivo Alavés key still deportivo alaves (stored keys untouched)",
  teamKey("Deportivo Alavés").k === "deportivo alaves" && teamKey("Alaves").k === "alaves");

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
