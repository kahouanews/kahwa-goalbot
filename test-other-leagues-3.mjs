// Other-leagues important-matches-only test (owner 2026-11-20, Momo approved
// 17:42-17:47 CET "نمر للدوريات الاخرى" — the 3 approved changes from
// goalbot-other-leagues-important-matches-2026-11-20/PLAN.md §7):
//   1. Friendlies BOTH-BIG (Arab-NT exception kept — Arab national-team
//      friendlies still post whatever the opponent).
//   2. UEL/UECL FT gate: FT posts need >=1 big team, like goals (kills the
//      0-big FT leak, e.g. Torreense–Ararat-Armenia).
//   3. EFL Trophy: `trophy` added to CUP_RE (small ties post nothing, like
//      every other domestic cup).
// What is DELIBERATELY unchanged (controls in this file): UCL FTs, top-5
// league FTs (the FT exception still applies there), domestic cups, the
// Trophée des Champions (NOT_CUP_RE exempt), the Algeria/Saudi/Brazil/
// Argentina/Egypt gates, and koGatePass (no KO path carries friendlies or
// the EFL Trophy — ESPN_LG has no key for either — and kickoffs are not FTs,
// so no koGatePass change was needed; the two UEL KO checks below lock that).
// Base snapshot: /tmp/other-leagues-base-worker.js, sha256
// d4964458fca5e4d27ae86325bfbda95f69a94d4b8b2536d78d0c433ca59ab2e7 (6015 lines,
// live-sync worker.js copied 20:00 CET 20 Nov 2026 — ALREADY contains the
// duplicate-goal fix edits; see READY-TO-APPLY.md).
import { toArabic, koGatePass } from "/home/hatch/workspace/kahwa-project/live-sync/kahwa-goalbot/worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra); }
};
const CONMEBOL = "conmebol.goalbot.dev";
const AFC = "afc.goalbot.dev";
const UEFA = "uefa.goalbot.dev";
const UCL = "ucl.goalbot.dev";
const EPL = "epl.goalbot.dev";
const L1 = "ligue1.goalbot.dev";
const ALG = "algeria.goalbot.dev";
const MUSTCOVER = "mustcover";
const MANUAL = "manual";

// ---------- 1. Friendlies BOTH-BIG ----------
const f1 = "GOAL! 23' — K. Mbappé scores for France. France 1–0 Brazil. Friendlies";
const ar1 = await toArabic(f1, CONMEBOL);
check("friendly France–Brazil goal (both-big) posts", ar1 !== null && ar1.startsWith("⚽"), "got: " + (ar1 || "null").slice(0, 60));

const f2 = "GOAL! 41' — L. Messi scores for Argentina. Argentina 1–0 Brazil. Friendlies";
const ar2 = await toArabic(f2, CONMEBOL);
check("friendly Argentina–Brazil goal (both-big) posts", ar2 !== null && ar2.startsWith("⚽"), "got: " + (ar2 || "null").slice(0, 60));

const f3 = "GOAL! 55' — K. Mbappé scores for France. France 1–0 Kazakhstan. Friendlies";
const ar3 = await toArabic(f3, UEFA);
check("friendly France–Kazakhstan goal (one-big) suppressed (null)", ar3 === null, "got: " + (ar3 || "").slice(0, 60));

const f4 = "🏁 FULLTIME — Brazil 2–0 Kazakhstan. Friendlies";
const ar4 = await toArabic(f4, AFC);
check("friendly Brazil–Kazakhstan FT (one-big) suppressed (null)", ar4 === null, "got: " + (ar4 || "").slice(0, 60));

const f5 = "GOAL! 30' — A. Player scores for Kazakhstan. Kazakhstan 1–0 Lithuania. Friendlies";
const ar5 = await toArabic(f5, AFC);
check("friendly Kazakhstan–Lithuania goal (0-big) suppressed (null)", ar5 === null, "got: " + (ar5 || "").slice(0, 60));

const f6 = "🏁 FULLTIME — Kazakhstan 1–0 Lithuania. Friendlies";
const ar6 = await toArabic(f6, AFC);
check("friendly Kazakhstan–Lithuania FT (0-big) suppressed (null)", ar6 === null, "got: " + (ar6 || "").slice(0, 60));

const f7 = "GOAL! 12' — R. Mahrez scores for Algeria. Algeria 1–0 Kazakhstan. Friendlies";
const ar7 = await toArabic(f7, UEFA);
check("friendly Algeria–Kazakhstan goal (Arab-NT exception) posts", ar7 !== null && ar7.startsWith("⚽"), "got: " + (ar7 || "null").slice(0, 60));

const f8 = "🏁 FULLTIME — Egypt 2–0 Kazakhstan. Friendlies";
const ar8 = await toArabic(f8, AFC);
check("friendly Egypt–Kazakhstan FT (Arab-NT exception) posts", ar8 !== null && ar8.startsWith("🏁"), "got: " + (ar8 || "null").slice(0, 60));

const f9 = "GOAL! 67' — H. Ziyech scores for Morocco. Morocco 1–0 Lithuania. Friendlies";
const ar9 = await toArabic(f9, UEFA);
check("friendly Morocco–Lithuania goal (Arab-NT exception) posts", ar9 !== null && ar9.startsWith("⚽"), "got: " + (ar9 || "null").slice(0, 60));

const f10 = "GOAL! 55' — K. Mbappé scores for France. France 1–0 Kazakhstan. International Friendly";
const ar10 = await toArabic(f10, UEFA);
check("friendly France–Kazakhstan, 'International Friendly' string, suppressed (null)", ar10 === null, "got: " + (ar10 || "").slice(0, 60));

const f11 = "GOAL! 23' — K. Mbappé scores for France. France 1–0 Brazil. International Friendly";
const ar11 = await toArabic(f11, CONMEBOL);
check("friendly France–Brazil, 'International Friendly' string, posts", ar11 !== null && ar11.startsWith("⚽"), "got: " + (ar11 || "null").slice(0, 60));

const f12 = "🏁 FULLTIME — France Women 2–0 England Women. Friendlies Women";
const ar12 = await toArabic(f12, UEFA);
// 2026-11-21 One Gate R1: the global FT gate blocks ALL 0-big FTs — France
// Women vs England Women is 0-big, so this FT is blocked by R1, NOT by the
// friendlies gate (which still excludes /women/: a both-big women's friendly
// FT would post). Expectation updated from the pre-R1 file.
check("women's friendly FT 0-big blocked by One Gate R1 (friendlies gate itself excludes /women/)", ar12 === null, "got: " + (ar12 || "null").slice(0, 60));

const f13 = "GOAL! 55' — K. Mbappé scores for France. France 1–0 Kazakhstan. Friendlies";
const ar13 = await toArabic(f13, MANUAL);
check("friendly France–Kazakhstan via manual actor suppressed (null)", ar13 === null, "got: " + (ar13 || "").slice(0, 60));

const f14 = "GOAL! 55' — K. Mbappé scores for France. France 1–0 Kazakhstan. Friendlies";
const ar14 = await toArabic(f14, MUSTCOVER);
check("friendly France–Kazakhstan via mustcover actor suppressed (null)", ar14 === null, "got: " + (ar14 || "").slice(0, 60));

// ---------- 2. UEL/UECL FT gate (>=1 big team) ----------
const u1 = "🏁 FULLTIME — Torreense 1–0 Ararat-Armenia. UEFA Europa League";
const ar15 = await toArabic(u1, UCL);
check("UEL FT Torreense–Ararat-Armenia (0-big) suppressed (null)", ar15 === null, "got: " + (ar15 || "").slice(0, 60));

const u2 = "🏁 FULLTIME — Torreense 1–0 Ararat-Armenia. UEFA Europa Conference League";
const ar16 = await toArabic(u2, UCL);
check("UECL FT Torreense–Ararat-Armenia (0-big) suppressed (null)", ar16 === null, "got: " + (ar16 || "").slice(0, 60));

const u3 = "🏁 FULLTIME — Juventus 2–0 Torreense. UEFA Europa League";
const ar17 = await toArabic(u3, UCL);
check("UEL FT Juventus–Torreense (1-big) posts", ar17 !== null && ar17.startsWith("🏁"), "got: " + (ar17 || "null").slice(0, 60));

const u4 = "🏁 FULLTIME — Roma 2–1 Ararat-Armenia. UEFA Europa Conference League";
const ar18 = await toArabic(u4, UCL);
check("UECL FT Roma–Ararat-Armenia (1-big) posts", ar18 !== null && ar18.startsWith("🏁"), "got: " + (ar18 || "null").slice(0, 60));

const u5 = "GOAL! 34' — D. Vlahovic scores for Juventus. Juventus 1–0 Torreense. UEFA Europa League";
const ar19 = await toArabic(u5, UCL);
check("UEL goal Juventus–Torreense (1-big) posts (unchanged)", ar19 !== null && ar19.startsWith("⚽"), "got: " + (ar19 || "null").slice(0, 60));

const u6 = "GOAL! 34' — J. Player scores for Torreense. Torreense 1–0 Ararat-Armenia. UEFA Europa League";
const ar20 = await toArabic(u6, UCL);
check("UEL goal Torreense–Ararat-Armenia (0-big) suppressed (unchanged)", ar20 === null, "got: " + (ar20 || "").slice(0, 60));

const u7 = "🏁 FULLTIME — Celtic 1–0 Slovan Bratislava. UEFA Champions League";
const ar21 = await toArabic(u7, UCL);
// 2026-11-21 One Gate R1: the global FT gate blocks ALL 0-big FTs, UCL
// included. Expectation updated from the pre-R1 file (was "still posts").
// 2026-11-24 (radical fix): the fixture was Club Brugge–Celtic — Club Brugge
// is BIG now (UCL regular, audit 24 Nov), so it no longer proves 0-big
// blocking; Slovan Bratislava takes its place (still 0-big). Club Brugge
// coverage lives in test-allowlist-radical-fix-2026-11-24.mjs.
// 2026-12-08 (Q-071 fix round): Celtic itself joined BIG 2026-11-26
// (worker.js:83; beIN first tier — 'Benfica + Celtic join the covered
// set'), so Celtic–Slovan is 1-big and POSTS. The 0-big FT block is still
// pinned by u6 (goal) and u9 (mustcover FT) in this file.
check("UCL FT Celtic–Slovan Bratislava (1-big — Celtic in BIG since 26 Nov) posts", ar21 !== null && ar21.startsWith("🏁"), "got: " + (ar21 || "null").slice(0, 60));

const u8 = "🏁 FULLTIME — Real Madrid 3–1 Celtic. UEFA Champions League";
const ar22 = await toArabic(u8, UCL);
check("UCL FT Real Madrid–Celtic (1-big) posts", ar22 !== null && ar22.startsWith("🏁"), "got: " + (ar22 || "null").slice(0, 60));

const u9 = "🏁 FULLTIME — Torreense 1–0 Ararat-Armenia. UEFA Europa League";
const ar23 = await toArabic(u9, MUSTCOVER);
check("UEL FT 0-big via mustcover (LG_EN string) suppressed (null)", ar23 === null, "got: " + (ar23 || "").slice(0, 60));

const u10 = "🏁 FULLTIME — Juventus 2–0 Torreense. UEFA Europa League";
const ar24 = await toArabic(u10, MUSTCOVER);
check("UEL FT 1-big via mustcover posts", ar24 !== null && ar24.startsWith("🏁"), "got: " + (ar24 || "null").slice(0, 60));

// ---------- 3. EFL Trophy = domestic cup ----------
const e1 = "🏁 FULLTIME — Luton Town 1–0 Peterborough United. EFL Trophy";
const ar25 = await toArabic(e1, EPL);
check("EFL Trophy FT Luton–Peterborough (0-big) suppressed (null)", ar25 === null, "got: " + (ar25 || "").slice(0, 60));

const e2 = "🏁 FULLTIME — Bolton Wanderers 2–1 Wigan Athletic. EFL Trophy";
const ar26 = await toArabic(e2, EPL);
check("EFL Trophy FT Bolton–Wigan (0-big) suppressed (null)", ar26 === null, "got: " + (ar26 || "").slice(0, 60));

const e3 = "GOAL! 44' — J. Player scores for Luton Town. Luton Town 1–0 Peterborough United. EFL Trophy";
const ar27 = await toArabic(e3, EPL);
check("EFL Trophy goal 0-big suppressed (unchanged, small-match rule)", ar27 === null, "got: " + (ar27 || "").slice(0, 60));

const e4 = "GOAL! 23' — C. Palmer scores for Chelsea. Chelsea 1–0 Luton Town. EFL Trophy";
const ar28 = await toArabic(e4, EPL);
check("EFL Trophy goal Chelsea–Luton (1-big) posts (like other cups)", ar28 !== null && ar28.startsWith("⚽"), "got: " + (ar28 || "null").slice(0, 60));

const e5 = "🏁 FULLTIME — Chelsea 2–1 Luton Town. EFL Trophy";
const ar29 = await toArabic(e5, EPL);
check("EFL Trophy FT Chelsea–Luton (1-big) posts (like other cups)", ar29 !== null && ar29.startsWith("🏁"), "got: " + (ar29 || "null").slice(0, 60));

const e6 = "🏁 FULLTIME — Paris Saint-Germain 2–1 Marseille. Trophée des Champions";
const ar30 = await toArabic(e6, L1);
check("Trophée des Champions FT still posts (NOT_CUP_RE exempt)", ar30 !== null && ar30.startsWith("🏁"), "got: " + (ar30 || "null").slice(0, 60));

const e7 = "🏁 FULLTIME — Vendée Fontenay 1–0 Clermont. FA Cup";
const ar31 = await toArabic(e7, EPL);
check("FA Cup small FT suppressed (other cups unchanged)", ar31 === null, "got: " + (ar31 || "").slice(0, 60));

const e8 = "🏁 FULLTIME — Brentford 1–0 Fulham. Premier League";
const ar32 = await toArabic(e8, EPL);
// 2026-11-21 One Gate R1: the global FT gate blocks ALL 0-big FTs, top-5
// leagues included. Expectation updated from the pre-R1 file.
check("EPL small FT blocked by One Gate R1 (global FT gate)", ar32 === null, "got: " + (ar32 || "null").slice(0, 60));

// ---------- Spot checks: new-league gates untouched ----------
const s1 = "GOAL! 9' — S. Akkal scores for ES Setif. ES Setif 1–0 US Biskra. Ligue 1";
const ar33 = await toArabic(s1, ALG);
check("spot: Algeria Biskra–Setif goal still suppressed (Tier B untouched)", ar33 === null, "got: " + (ar33 || "").slice(0, 60));

// ---------- koGatePass consistency (no change, locked behaviour) ----------
check("koGatePass UEL 0-big KO still 'small'", koGatePass({ home: "Torreense", away: "Ararat-Armenia" }, "UEFA Europa League") === "small", "got: " + koGatePass({ home: "Torreense", away: "Ararat-Armenia" }, "UEFA Europa League"));
check("koGatePass UEL 1-big KO passes", koGatePass({ home: "Juventus", away: "Torreense" }, "UEFA Europa League") === "", "got: " + koGatePass({ home: "Juventus", away: "Torreense" }, "UEFA Europa League"));

console.log(`\n${pass}/${pass + fail} PASS`);
if (fail) process.exit(1);
