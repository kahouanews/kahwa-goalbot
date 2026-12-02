// Egypt guard (2026-11-20, Momo's order: decision-independent — NO gate, NO BIG/TEAMS entries,
// NO leagueAr label here; the gate decision (one-big vs both-big) is still pending).
// WIRING LANDED 2026-11-21 (Momo: BOTH-BIG ONLY, decided 00:01 CET): the gate, BIG/TEAMS
// entries and the leagueAr label now exist in worker.js (see test-egypt-wiring.mjs);
// the two expectations this guard locked in as gaps were updated below to assert the
// closed state. This file still tests the GUARD (fmLgKey ccode routing) itself.
// The trap: FotMob names the Egyptian Premier League bare "Premier League" (ccode EGY) and its
// cup bare "Cup" — fmLgKey used to key by NAME ONLY, so Egypt goals would post mislabelled as
// English Premier League from round 9 (Mon 23 Nov). Same trap, verified live 20 Nov 2026:
// "Ligue 1" is FRA *and* ALG (id 516 — the 23 Nov JSK–MCA Clasico would post as French Ligue 1),
// "Cup" is EGY *and* CHN, "Premier League" is ENG/UKR/EGY/RUS/WAL/AZE/ARM/SIN/TAN on one day.
// Fix: fmLgKey(name, ccode) + ccode-gated bare-name branches; FM_LG + LG_EN egy.1/egy.cup.
// CLOSED 2026-11-21 by the wiring: leagueAr now has the "Egyptian Premier League" entry
// (الدوري المصري) — the §D check below asserts the closed state.
// ESPN_FALLBACK_LG is NOT fixed here: its call sites pass only a league STRING (no ccode
// available) — but it is SAFE for Egypt: must-cover sc.league comes from LG_EN ("Egyptian
// Premier League" / "Egypt Cup"), which the anchored ^Premier League$ never matches.
import { fmLgKey, fmLiveRecs, fmMatchLeagues, FM_LG, LG_EN, leagueAr, toArabic } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra); }
};

// ---------- A. fmLgKey unit cases ----------
check('"Premier League" + EGY -> egy.1', fmLgKey("Premier League", "EGY") === "egy.1", "got: " + fmLgKey("Premier League", "EGY"));
check('"Premier League" + ENG -> eng.1', fmLgKey("Premier League", "ENG") === "eng.1");
check('"Premier League" (no ccode, legacy) -> eng.1', fmLgKey("Premier League") === "eng.1");
check('"Premier League" + UKR -> "" (must not post as EPL)', fmLgKey("Premier League", "UKR") === "", "got: " + fmLgKey("Premier League", "UKR"));
check('"Premier League" + RUS -> ""', fmLgKey("Premier League", "RUS") === "");
check('"Premier League" + WAL -> ""', fmLgKey("Premier League", "WAL") === "");
check('"English Premier League" + EGY -> eng.1 (full name is unambiguous)', fmLgKey("English Premier League", "EGY") === "eng.1");
check('"Cup" + EGY -> egy.cup', fmLgKey("Cup", "EGY") === "egy.cup", "got: " + fmLgKey("Cup", "EGY"));
check('"Cup" + CHN -> "" (not the Egypt Cup)', fmLgKey("Cup", "CHN") === "", "got: " + fmLgKey("Cup", "CHN"));
check('"Cup" (no ccode) -> ""', fmLgKey("Cup") === "");
check('"Ligue 1" + ALG -> "alg" (Tier B 2026-11-20: Algeria is now its own key, Tier-B gated downstream — must not post as French Ligue 1)', fmLgKey("Ligue 1", "ALG") === "alg", "got: " + fmLgKey("Ligue 1", "ALG"));
check('"Ligue 1" + FRA -> fra.1', fmLgKey("Ligue 1", "FRA") === "fra.1");
check('"Ligue 1" (no ccode, legacy) -> fra.1', fmLgKey("Ligue 1") === "fra.1");
check('"French Ligue 1" + ALG -> fra.1 (full name is unambiguous)', fmLgKey("French Ligue 1", "ALG") === "fra.1");
check('"Serie A" + ITA -> ita.1 (unchanged)', fmLgKey("Serie A", "ITA") === "ita.1");
check('"La Liga" + ESP -> esp.1 (unchanged)', fmLgKey("La Liga", "ESP") === "esp.1");
check('"Bundesliga" + GER -> ger.1 (unchanged)', fmLgKey("Bundesliga", "GER") === "ger.1");
check('"Saudi Pro League" + KSA -> sau.1 (unchanged)', fmLgKey("Saudi Pro League", "KSA") === "sau.1");
check('"Liga Profesional" + ARG -> arg.1 (unchanged)', fmLgKey("Liga Profesional", "ARG") === "arg.1");
check('"Friendlies" -> "" (unchanged)', fmLgKey("Friendlies") === "");

// ---------- B. LG_EN mappings ----------
check('LG_EN["egy.1"] = "Egyptian Premier League"', LG_EN["egy.1"] === "Egyptian Premier League", "got: " + LG_EN["egy.1"]);
check('LG_EN["egy.cup"] = "Egypt Cup"', LG_EN["egy.cup"] === "Egypt Cup", "got: " + LG_EN["egy.cup"]);
check('LG_EN["eng.1"] unchanged', LG_EN["eng.1"] === "English Premier League");
check('FM_LG["egy.1"] = ["Premier League","EGY"]', JSON.stringify(FM_LG["egy.1"]) === JSON.stringify(["Premier League", "EGY"]));
check('FM_LG["egy.cup"] = ["Cup","EGY"]', JSON.stringify(FM_LG["egy.cup"]) === JSON.stringify(["Cup", "EGY"]));

// ---------- C. fmMatchLeagues (FM_LG, ccode-aware) on a canned bundle ----------
// Real fixture shapes from the live FotMob bundles 20261123 + 20261120.
const bundle23 = { leagues: [
  { name: "Premier League", ccode: "ENG", id: 47, matches: [{ id: 1, home: { name: "Brentford" }, away: { name: "Everton" } }] },
  { name: "Premier League", ccode: "UKR", id: 940431, matches: [
    { id: 2, home: { name: "Chornomorets Odesa" }, away: { name: "Epitsentr Kamianets-Podilskyi" } },
    { id: 3, home: { name: "LNZ Cherkasy" }, away: { name: "Polissya Zhytomyr" } }] },
  { name: "Premier League", ccode: "EGY", id: 1000001827, matches: [
    { id: 4, home: { name: "El Gouna FC" }, away: { name: "Zamalek SC" } },
    { id: 5, home: { name: "Wadi Degla FC" }, away: { name: "Al Ittihad Alexandria" } },
    { id: 6, home: { name: "Al Ahly SC" }, away: { name: "Pyramids FC" } }] },
  { name: "Ligue 1", ccode: "ALG", id: 516, matches: [
    { id: 7, home: { name: "CR Bélouizdad" }, away: { name: "Olympique Akbou" } },
    { id: 8, home: { name: "JS Kabylie" }, away: { name: "MC Alger" } }] },
  { name: "Serie A", ccode: "ITA", id: 55, matches: [{ id: 9, home: { name: "Monza" }, away: { name: "Fiorentina" } }] },
] };
const bundleCup = { leagues: [
  { name: "Cup", ccode: "EGY", id: 9941, matches: [{ id: 10, home: { name: "Kahrbaa Ismailia" }, away: { name: "Ceramica Cleopatra" } }] },
  { name: "Cup", ccode: "CHN", id: 9550, matches: [{ id: 11, home: { name: "Beijing Guoan" }, away: { name: "Shanghai Port" } }] },
  { name: "Premier League", ccode: "RUS", id: 63, matches: [{ id: 12, home: { name: "FC Rostov" }, away: { name: "Krylya Sovetov Samara" } }] },
] };
const egy1 = fmMatchLeagues(bundle23, "egy.1");
check('fmMatchLeagues(23 Nov, egy.1) = 3 Egypt matches', egy1.length === 3, "got: " + egy1.length);
check('egy.1 matches are the Egypt ones only', egy1.every((m) => ["El Gouna FC", "Wadi Degla FC", "Al Ahly SC"].includes(m.home?.name)));
check('fmMatchLeagues(23 Nov, egy.cup) = 0 (no cup that day)', fmMatchLeagues(bundle23, "egy.cup").length === 0);
check('fmMatchLeagues(23 Nov, eng.1) = 1 (Brentford–Everton only)', fmMatchLeagues(bundle23, "eng.1").length === 1);
check('fmMatchLeagues(23 Nov, fra.1) = 0 (no FRA Ligue 1 that day — ALG must not leak in)', fmMatchLeagues(bundle23, "fra.1").length === 0);
check('fmMatchLeagues(cup day, egy.cup) = 1 (Kahrbaa–Ceramica only)', fmMatchLeagues(bundleCup, "egy.cup").length === 1);
check('fmMatchLeagues(cup day, eng.1) = 0 (RUS Premier League must not leak in)', fmMatchLeagues(bundleCup, "eng.1").length === 0);

// ---------- D. fmLiveRecs replay (stubbed fetch) — the 23 Nov round-9 fixture replay ----------
const live = (id, home, away, utc) => ({ id, home: { name: home }, away: { name: away }, status: { started: true, finished: false, ongoing: true, utcTime: utc } });
const bundle23Live = { leagues: [
  { name: "Premier League", ccode: "ENG", id: 47, matches: [live(101, "Brentford", "Everton", "2026-11-23T20:00:00.000Z")] },
  { name: "Premier League", ccode: "UKR", id: 940431, matches: [
    live(102, "Chornomorets Odesa", "Epitsentr Kamianets-Podilskyi", "2026-11-23T11:00:00.000Z"),
    live(103, "LNZ Cherkasy", "Polissya Zhytomyr", "2026-11-23T11:00:00.000Z")] },
  { name: "Premier League", ccode: "EGY", id: 1000001827, matches: [
    live(104, "El Gouna FC", "Zamalek SC", "2026-11-23T15:00:00.000Z"),
    live(105, "Wadi Degla FC", "Al Ittihad Alexandria", "2026-11-23T15:00:00.000Z"),
    live(106, "Al Ahly SC", "Pyramids FC", "2026-11-23T18:00:00.000Z")] },
  { name: "Ligue 1", ccode: "ALG", id: 516, matches: [
    live(107, "CR Bélouizdad", "Olympique Akbou", "2026-11-23T16:45:00.000Z"),
    live(108, "JS Kabylie", "MC Alger", "2026-11-23T18:00:00.000Z")] },
] };
const bundleCupLive = { leagues: [
  { name: "Cup", ccode: "EGY", id: 9941, matches: [live(109, "Kahrbaa Ismailia", "Ceramica Cleopatra", "2026-11-20T15:00:00.000Z")] },
  { name: "Cup", ccode: "CHN", id: 9550, matches: [live(110, "Beijing Guoan", "Shanghai Port", "2026-11-20T11:35:00.000Z")] },
] };
const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, json: async () => bundle23Live });
const recs23 = await fmLiveRecs({}, ["20261123"]);
globalThis.fetch = async () => ({ ok: true, json: async () => bundleCupLive });
const recsCup = await fmLiveRecs({}, ["20261120"]);
globalThis.fetch = realFetch;
check('fmLiveRecs 23 Nov = 6 recs (3 EGY + 1 ENG + 2 ALG keyed "alg")', recs23.length === 6, "got: " + recs23.length + " " + recs23.map((r) => `${r.home}-${r.away}(${r.lg})`).join(" | "));
check('the 3 Egypt league matches key egy.1', recs23.filter((r) => r.lg === "egy.1").length === 3);
check('the ENG match keys eng.1', recs23.some((r) => r.home === "Brentford" && r.lg === "eng.1"));
check('NO rec for UKR matches (must not post as EPL)', !recs23.some((r) => ["Chornomorets Odesa", "LNZ Cherkasy"].includes(r.home)));
check('ALG Ligue 1 recs key "alg" (2), none key "fra.1" (must not post as French Ligue 1)', recs23.filter((r) => r.lg === "alg").length === 2 && !recs23.some((r) => r.lg === "fra.1"));
check('fmLiveRecs cup day = 1 rec (Egypt Cup only)', recsCup.length === 1, "got: " + recsCup.length + " " + recsCup.map((r) => `${r.home}-${r.away}(${r.lg})`).join(" | "));
check('the Egypt Cup match keys egy.cup', recsCup[0]?.lg === "egy.cup");
check('all recs have fmId + home + away + lg', [...recs23, ...recsCup].every((r) => r.fmId && r.home && r.away && r.lg));
// WIRING (2026-11-21, step 5): the gap is CLOSED — leagueAr now has the
// "Egyptian Premier League" entry, so the competition line reads الدوري المصري.
// (Was: KNOWN GAP locked in by the guard — the label was pending until the wiring.)
check('WIRING step 5: lgAr for egy.1 is now الدوري المصري', recs23.find((r) => r.lg === "egy.1")?.lgAr === "الدوري المصري", "got: " + recs23.find((r) => r.lg === "egy.1")?.lgAr);

// ---------- E. toArabic consequence checks (no new gate — generic + cup gates decide) ----------
const MC = "mustcover";
const cupBig = await toArabic("GOAL! 23' — Emam Ashour scores for Al Ahly. Al Ahly 1–0 Zamalek. Egypt Cup", MC);
check('Egypt Cup big-vs-big goal posts (Al Ahly–Zamalek)', cupBig !== null && cupBig.startsWith("⚽"), "got: " + (cupBig || "null").slice(0, 80));
const cupOneBig = await toArabic("GOAL! 23' — Zizo scores for Zamalek. Zamalek 1–0 Misr Insurance. Egypt Cup", MC);
check('Egypt Cup one-big goal BLOCKED (cup gate: big-vs-big)', cupOneBig === null, "got: " + (cupOneBig || "null").slice(0, 80));
const lgAhly = await toArabic("GOAL! 23' — Emam Ashour scores for Al Ahly. Al Ahly 1–0 Pyramids. Egyptian Premier League", MC);
check('Egypt league Al Ahly goal posts (Al Ahly in BIG, generic gate)', lgAhly !== null && lgAhly.startsWith("⚽"), "got: " + (lgAhly || "null").slice(0, 80));
const lgZero = await toArabic("GOAL! 23' — Ahmed Abdin scores for ENPPI. ENPPI 1–0 Petrojet. Egyptian Premier League", MC);
check('Egypt league 0-big goal BLOCKED (generic gate)', lgZero === null, "got: " + (lgZero || "null").slice(0, 80));
const epl = await toArabic("GOAL! 23' — Bukayo Saka scores for Arsenal. Arsenal 1–0 Chelsea. English Premier League", MC);
check('EPL goal still posts (regression)', epl !== null && epl.startsWith("⚽"), "got: " + (epl || "null").slice(0, 80));
const fra = await toArabic("GOAL! 23' — Ousmane Dembele scores for PSG. PSG 1–0 Marseille. French Ligue 1", MC);
check('French Ligue 1 goal still posts (regression)', fra !== null && fra.startsWith("⚽"), "got: " + (fra || "null").slice(0, 80));

// ---------- F. Source-level: the call site passes ccode ----------
const src = readFileSync("./worker.js", "utf8");
check('fmLiveRecs passes lg.ccode to fmLgKey', src.includes('fmLgKey(lg.name || "", lg.ccode)'));
// WIRING (2026-11-21, updated 2026-12-01 g14-F03): six inline fmLgKey(lg.name
// call sites exist now — fmFindMatch x2, phantomAudit, afLeagueForFm,
// fmLiveRecs, fmFinishedRecs. Every call site must pass ccode (the guard's
// rule); fmFindByTeams hoists the name to a local so it is not counted.
check('worker.js has exactly seven fmLgKey(lg.name call sites (fmFindMatch x2 + phantomAudit + afLeagueForFm + fmLiveRecs + fmFinishedRecs + liveTruthFor)', (src.match(/fmLgKey\(lg\.name/g) || []).length === 7); // 2026-11-29 (Auxerre fix): liveTruthFor filters leagues by key — the 7th site

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
