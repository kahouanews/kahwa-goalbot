// Saudi Pro League both-big test (owner 2026-11-20, Momo: new leagues — only
// high-viewership matches; league matches post ONLY if BOTH teams are big).
// Gate: isSauDomestic() keys on the LEAGUE STRING ("Saudi Pro League") only —
// never on team names ("Al Ahli" collides with Egyptian "Al Ahly" and
// "Al Ahli Tripoli"; "Al Hilal" with "Al Hilal Omdurman") and never on the
// actor (must-cover carries "mustcover", /manual carries "manual").
// One-big posts NOTHING, not even FT (gate sits above the FT exception).
// Cup final = always is STEP 2 (not implemented — feed carries no round info).
// Other cup rounds (v1): big-vs-big. King's Cup league string is provisional.
import { toArabic } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra); }
};
const MC = "mustcover"; // FotMob path carries actor "mustcover"
const AFC = "afc.goalbot.dev";
const CAF = "caf.goalbot.dev";
const L1 = "ligue1.goalbot.dev";
const UEFA = "uefa.goalbot.dev";

// 1. Tonight: Al Ahli–Al Nassr goal, both big — MUST post (FotMob path actor)
const g0 = "GOAL! 23' — I. Toney scores for Al Ahli. Al Ahli 1–0 Al Nassr. Saudi Pro League";
const ar0 = await toArabic(g0, MC);
check("Al Ahli–Al Nassr goal posts (both big)", ar0 !== null && ar0.startsWith("⚽") && ar0.includes("الأهلي") && ar0.includes("النصر"), "got: " + (ar0 || "null").slice(0, 80));

// 2. Al Nassr–Al Ahli FT, both big — MUST post
const ft0 = "🏁 FULLTIME — Al Nassr 2–1 Al Ahli. Saudi Pro League";
const arFt0 = await toArabic(ft0, MC);
check("Al Nassr–Al Ahli FT posts (both big)", arFt0 !== null && arFt0.startsWith("🏁"), "got: " + (arFt0 || "null").slice(0, 60));

// 3. Al Hilal–Al Ittihad goal, both big — MUST post
const g1 = "GOAL! 55' — K. Benzema scores for Al-Ittihad FC. Al Hilal 0–1 Al-Ittihad FC. Saudi Pro League";
const ar1 = await toArabic(g1, MC);
check("Al Hilal–Al Ittihad goal posts (both big)", ar1 !== null && ar1.startsWith("⚽"), "got: " + (ar1 || "null").slice(0, 60));

// 4. Variant spelling: "Al Nassr FC" vs Al Hilal — MUST post
const g1b = "GOAL! 70' — C. Ronaldo scores for Al Nassr FC. Al Nassr FC 1–0 Al Hilal. Saudi Pro League";
const ar1b = await toArabic(g1b, MC);
check("Al Nassr FC–Al Hilal goal posts (variant spelling)", ar1b !== null && ar1b.startsWith("⚽"), "got: " + (ar1b || "null").slice(0, 60));

// 5. One-big goals — must be suppressed (Momo's strict rule)
const g2 = "GOAL! 30' — C. Ronaldo scores for Al Nassr. Al Hazem 0–1 Al Nassr. Saudi Pro League";
const ar2 = await toArabic(g2, MC);
check("Al Hazem–Al Nassr goal suppressed (one big)", ar2 === null, "got: " + (ar2 || "").slice(0, 60));

const g3 = "GOAL! 44' — S. Milinković-Savić scores for Al Hilal. Al-Ettifaq 0–1 Al Hilal. Saudi Pro League";
const ar3 = await toArabic(g3, MC);
check("Al-Ettifaq–Al Hilal goal suppressed (one big)", ar3 === null, "got: " + (ar3 || "").slice(0, 60));

const g4 = "GOAL! 61' — K. Benzema scores for Al-Ittihad FC. Al-Ittihad FC 1–0 Neom SC. Saudi Pro League";
const ar4 = await toArabic(g4, MC);
check("Al Ittihad–Neom SC goal posts (Neom IS big since 2026-11-24 radical fix)", ar4 !== null && ar4.startsWith("⚽"), "got: " + (ar4 || "null").slice(0, 60));

// 6. One-big FT — must be suppressed too (gate is above the FT exception)
const ft1 = "🏁 FULLTIME — Al Qadsiah 2–0 Al-Fayha. Saudi Pro League";
const arFt1 = await toArabic(ft1, MC);
check("Al Qadsiah–Al-Fayha FT suppressed (one big)", arFt1 === null, "got: " + (arFt1 || "").slice(0, 60));

// 7. No-big matches — must be suppressed
const g5 = "GOAL! 12' — M. Al-Sahafi scores for Al Fateh. Al Fateh 1–0 Al Riyadh. Saudi Pro League";
const ar5 = await toArabic(g5, MC);
check("Al Fateh–Al Riyadh goal suppressed (no big)", ar5 === null, "got: " + (ar5 || "").slice(0, 60));

const g6 = "GOAL! 78' — G. Carrasco scores for Al Shabab. Abha 0–1 Al Shabab. Saudi Pro League";
const ar6 = await toArabic(g6, MC);
check("Abha–Al Shabab goal suppressed (Shabab NOT big)", ar6 === null, "got: " + (ar6 || "").slice(0, 60));

const ft2 = "🏁 FULLTIME — Al Kholood 1–1 Al Khaleej. Saudi Pro League";
const arFt2 = await toArabic(ft2, MC);
check("Al Kholood–Al Khaleej FT suppressed (no big)", arFt2 === null, "got: " + (arFt2 || "").slice(0, 60));

const g7 = "GOAL! 25' — D. Núñez scores for Al Diriyah. Al-Faisaly 0–1 Al Diriyah. Saudi Pro League";
const ar7 = await toArabic(g7, MC);
check("Al-Faisaly–Al Diriyah goal suppressed (no big)", ar7 === null, "got: " + (ar7 || "").slice(0, 60));

// 8. Name traps: Al Hilal Omdurman (Sudan) must NOT count as big
const g8 = "GOAL! 33' — C. Ronaldo scores for Al Nassr. Al Hilal Omdurman 0–1 Al Nassr. Saudi Pro League";
const ar8 = await toArabic(g8, MC);
check("Al Hilal Omdurman–Al Nassr suppressed (Omdurman NOT big)", ar8 === null, "got: " + (ar8 || "").slice(0, 60));

const g8b = "GOAL! 33' — A. Ali scores for Al Hilal Omdurman. Al Hilal Omdurman 1–0 Al-Fayha. Saudi Pro League";
const ar8b = await toArabic(g8b, MC);
check("Al Hilal Omdurman–Al-Fayha suppressed (0 big)", ar8b === null, "got: " + (ar8b || "").slice(0, 60));

// 9. King's Cup v1: one-big cup tie suppressed (big-vs-big); both-big cup tie posts
const g9 = "GOAL! 50' — C. Ronaldo scores for Al Nassr. Al Nassr 2–0 Al Fateh. King Cup";
const ar9 = await toArabic(g9, MC);
check("King Cup Al Nassr–Al Fateh suppressed (one big)", ar9 === null, "got: " + (ar9 || "").slice(0, 60));

const g9b = "GOAL! 50' — K. Benzema scores for Al-Ittihad FC. Al-Ittihad FC 1–0 Al Hilal. King Cup";
const ar9b = await toArabic(g9b, MC);
check("King Cup Al Ittihad–Al Hilal posts (both big)", ar9b !== null && ar9b.startsWith("⚽"), "got: " + (ar9b || "null").slice(0, 60));

// 10. Unaffected: Saudi NT match (afc actor) — posts via the Arab-NT rule
const g10 = "GOAL! 51' — A. Lajami scores for Saudi Arabia. Saudi Arabia 1–0 Uzbekistan. AFC Asian Cup";
const ar10 = await toArabic(g10, AFC);
check("Saudi Arabia NT goal posts (unchanged)", ar10 !== null && ar10.startsWith("⚽"), "got: " + (ar10 || "null").slice(0, 60));

// 11. Unaffected: Al-Hilal in CAF CL (league string differs) — posts
const g11 = "GOAL! 41' — A. Mitrović scores for Al Hilal. Al Hilal 1–0 Al Ahly. CAF Champions League";
const ar11 = await toArabic(g11, CAF);
check("CAF CL Al Hilal–Al Ahly posts (unchanged)", ar11 !== null && ar11.startsWith("⚽"), "got: " + (ar11 || "null").slice(0, 60));

// 12. Control: French Ligue 1 still posts; weak non-Saudi FT is BLOCKED
// (2026-11-20 radical: the FT exemption is DEAD — worker.js:5920)
const g12 = "GOAL! 23' — O. Dembélé scores for Paris Saint-Germain. Paris Saint-Germain 1–0 Marseille. Ligue 1";
const ar12 = await toArabic(g12, L1);
check("French Ligue 1 PSG–Marseille posts (control)", ar12 !== null && ar12.startsWith("⚽"), "got: " + (ar12 || "null").slice(0, 60));

const ft3 = "🏁 FULLTIME — Liechtenstein 0–0 San Marino. UEFA Nations League";
const ar13 = await toArabic(ft3, UEFA);
check("control non-Saudi weak FT is blocked (FT exemption dead)", ar13 === null, "got: " + (ar13 || "null").slice(0, 60));

console.log(`\n${pass}/${pass + fail} PASS`);
if (fail) process.exit(1);
