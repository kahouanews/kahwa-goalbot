// Algerian important-matches-only test (owner 2026-11-20, Momo: "الدوري الجزائري
// لازم نجوزو غير المباريات الهامة مثلا كلاسيكو او نهائي كاس الجزائر، من سيشاهد
// بسكرة ضد سطيف" — Tier B approved 17:28 CET, "حسنا طبق الامر").
// For Algerian domestic matches ONLY important ones post:
//   Ligue 1 — BOTH teams in the Big 7 (MC Alger, USM Alger, CR Belouizdad,
//   JS Kabylie, ES Setif, CS Constantine, MC Oran).
//   Algeria Cup v1 — big-vs-big only (round is not in the feed text).
//   Algerian Super Cup — always (one-match final).
//   CAF matches of Algerian clubs — UNCHANGED.
// A non-important Algerian match posts NOTHING, not even FT (the gate sits
// above the small-match FT exception). French Ligue 1 must NEVER be caught.
import { toArabic } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra); }
};
const ALG = "algeria.goalbot.dev";
const L1 = "ligue1.goalbot.dev";
const CAF = "caf.goalbot.dev";
const UEFA = "uefa.goalbot.dev";

// 1. The exact post Momo saw — must be suppressed (null)
const g0 = "GOAL! 9' — S. Akkal scores for ES Setif. ES Setif 1–0 US Biskra. Ligue 1";
const ar0 = await toArabic(g0, ALG);
check("Biskra–Setif goal suppressed (null)", ar0 === null, "got: " + (ar0 || "").slice(0, 60));

// 1b. Same post with the accented spelling — must be suppressed too
const g0b = "GOAL! 9' — S. Akkal scores for ES Sétif. ES Sétif 1–0 US Biskra. Ligue 1";
const ar0b = await toArabic(g0b, ALG);
check("Biskra–Setif (accented) goal suppressed (null)", ar0b === null, "got: " + (ar0b || "").slice(0, 60));

// 2. FT of Biskra–Setif — must be suppressed too (gate is above the FT exception)
const ft0 = "🏁 FULLTIME — ES Setif 1–0 US Biskra. Ligue 1";
const arFt0 = await toArabic(ft0, ALG);
check("Biskra–Setif FT suppressed (null)", arFt0 === null, "got: " + (arFt0 || "").slice(0, 60));

// 3. Clasico MCA–JSK — MUST post
const g1 = "GOAL! 12' — A. Mahious scores for MC Alger. MC Alger 1–0 JS Kabylie. Ligue 1";
const ar1 = await toArabic(g1, ALG);
check("Clasico MCA–JSK goal posts", ar1 !== null && ar1.startsWith("⚽"), "got: " + (ar1 || "null").slice(0, 60));

// 3b. Clasico with the "MC Algiers" spelling — MUST post (name variant)
const g1b = "GOAL! 12' — A. Mahious scores for MC Algiers. MC Algiers 1–0 JS Kabylie. Ligue 1";
const ar1b = await toArabic(g1b, ALG);
check("Clasico MC Algiers–JSK goal posts (variant spelling)", ar1b !== null && ar1b.startsWith("⚽"), "got: " + (ar1b || "null").slice(0, 60));

// 4. Algiers derby USMA–MCA FT — MUST post
const ft1 = "🏁 FULLTIME — USM Alger 2–1 MC Alger. Ligue 1";
const ar2 = await toArabic(ft1, ALG);
check("Algiers derby USMA–MCA FT posts", ar2 !== null && ar2.startsWith("🏁"), "got: " + (ar2 || "null").slice(0, 60));

// 5. CRB–MCA goal — MUST post
const g2 = "GOAL! 44' — A. Meziane scores for CR Belouizdad. CR Belouizdad 1–0 MC Alger. Ligue 1";
const ar3 = await toArabic(g2, ALG);
check("CRB–MCA goal posts", ar3 !== null && ar3.startsWith("⚽"), "got: " + (ar3 || "null").slice(0, 60));

// 6. East derby ESS–CSC goal — MUST post
const g3 = "GOAL! 61' — S. Akkal scores for ES Setif. ES Setif 1–0 CS Constantine. Ligue 1";
const ar4 = await toArabic(g3, ALG);
check("East derby ESS–CSC goal posts", ar4 !== null && ar4.startsWith("⚽"), "got: " + (ar4 || "null").slice(0, 60));

// 7. ESS–MCA goal — MUST post (big-vs-big, not just named fixtures)
const g4 = "GOAL! 70' — S. Akkal scores for ES Setif. ES Setif 2–1 MC Alger. Ligue 1";
const ar5 = await toArabic(g4, ALG);
check("ESS–MCA goal posts", ar5 !== null && ar5.startsWith("⚽"), "got: " + (ar5 || "null").slice(0, 60));

// 8. JSK–USMA goal — MUST post
const g5 = "GOAL! 15' — R. Berkane scores for JS Kabylie. JS Kabylie 1–0 USM Alger. Ligue 1";
const ar6 = await toArabic(g5, ALG);
check("JSK–USMA goal posts", ar6 !== null && ar6.startsWith("⚽"), "got: " + (ar6 || "null").slice(0, 60));

// 9. One-big-team matches — must be suppressed
const g6 = "GOAL! 55' — Y. Laouafi scores for MC Alger. MC Alger 1–0 US Biskra. Ligue 1";
const ar7 = await toArabic(g6, ALG);
check("MCA–Biskra goal suppressed (null)", ar7 === null, "got: " + (ar7 || "").slice(0, 60));

const g7 = "GOAL! 30' — A. Boulbina scores for JS Kabylie. JS Kabylie 1–0 ASO Chlef. Ligue 1";
const ar8 = await toArabic(g7, ALG);
check("JSK–Chlef goal suppressed (null)", ar8 === null, "got: " + (ar8 || "").slice(0, 60));

const g8 = "GOAL! 78' — S. Akkal scores for ES Setif. ES Setif 1–0 USM Khenchela. Ligue 1";
const ar9 = await toArabic(g8, ALG);
check("ESS–Khenchela goal suppressed (null)", ar9 === null, "got: " + (ar9 || "").slice(0, 60));

// 10. French Ligue 1 (actor ligue1) — MUST post, never caught by the Algeria gate
const g9 = "GOAL! 23' — O. Dembélé scores for Paris Saint-Germain. Paris Saint-Germain 1–0 Marseille. Ligue 1";
const ar10 = await toArabic(g9, L1);
check("French Ligue 1 PSG–Marseille goal posts", ar10 !== null && ar10.startsWith("⚽"), "got: " + (ar10 || "null").slice(0, 60));

// 11. Ligue 2 FT — still blocked by the DIV2 gate
const ft2 = "🏁 FULLTIME — ES Mostaganem 1–0 GC Mascara. Ligue 2";
const ar11 = await toArabic(ft2, ALG);
check("Ligue 2 FT suppressed (null)", ar11 === null, "got: " + (ar11 || "").slice(0, 60));

// 12. Algerian Cup big-vs-big — MUST post
const g10 = "GOAL! 67' — R. Bensayah scores for MC Alger. MC Alger 2–1 JS Kabylie. Algerian Cup";
const ar12 = await toArabic(g10, ALG);
check("Algerian Cup MCA–JSK goal posts", ar12 !== null && ar12.startsWith("⚽"), "got: " + (ar12 || "null").slice(0, 60));

// 13. Algerian Cup MCA vs small club — must be suppressed
const g11 = "GOAL! 67' — R. Bensayah scores for MC Alger. MC Alger 2–0 US Biskra. Algerian Cup";
const ar13 = await toArabic(g11, ALG);
check("Algerian Cup MCA–Biskra goal suppressed (null)", ar13 === null, "got: " + (ar13 || "").slice(0, 60));

// 14. Algerian Super Cup, any pairing — MUST post (one-match final)
const ft3 = "🏁 FULLTIME — MC Alger 2–1 CR Belouizdad. Algerian Super Cup";
const ar14 = await toArabic(ft3, ALG);
check("Algerian Super Cup MCA–CRB FT posts", ar14 !== null && ar14.startsWith("🏁"), "got: " + (ar14 || "null").slice(0, 60));

const ft4 = "🏁 FULLTIME — US Biskra 1–0 MC El Bayadh. Algerian Super Cup";
const ar15 = await toArabic(ft4, ALG);
check("Algerian Super Cup small-club FT posts", ar15 !== null && ar15.startsWith("🏁"), "got: " + (ar15 || "null").slice(0, 60));

// 15. CAF Champions League, MCA vs an African club — UNCHANGED, must post
const g12 = "GOAL! 41' — A. Mahious scores for MC Alger. MC Alger 1–0 Al Ahly. CAF Champions League";
const ar16 = await toArabic(g12, CAF);
check("CAF CL MCA–Al Ahly goal posts (unchanged)", ar16 !== null && ar16.startsWith("⚽"), "got: " + (ar16 || "null").slice(0, 60));

// 16. Control: non-Algerian weak-team FT is BLOCKED (2026-11-20 radical:
// the FT exemption is DEAD — worker.js:5920: a 0-big FT obeys the same
// importance rule as a goal, so Liechtenstein–San Marino returns null).
const ft5 = "🏁 FULLTIME — Liechtenstein 0–0 San Marino. UEFA Nations League";
const ar17 = await toArabic(ft5, UEFA);
check("control non-Algerian weak FT is blocked (FT exemption dead)", ar17 === null, "got: " + (ar17 || "null").slice(0, 60));

console.log(`\n${pass}/${pass + fail} PASS`);
if (fail) process.exit(1);
