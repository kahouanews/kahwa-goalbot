// test-alg-cup-string.mjs — Algeria Cup feed-string prep (cup starts Thu 3 Dec 2026).
// The feed actor's cup league string is UNVERIFIED (cup not started; PLAN 20 Nov §2.4/§7).
// The patch widens the Tier B cup gate to every plausible spelling so that whichever
// string the actor writes, the big-vs-big rule still applies:
//   "Algerian Cup" (Wikipedia/LG_MORE) · "Algeria Cup" (odds/FotMob-style) · bare "Cup"
//   from the algeria actor only (FotMob writes bare "Cup" for Egypt's cup).
// "Mobilis Algerian Cup" (sponsored name) matches by substring. Super Cup untouched.
// Run: node test-alg-cup-string.mjs   (expects ./worker.js beside it — the PATCHED copy)
import { toArabic } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra); }
};
const ALG = "algeria.goalbot.dev";
const L1 = "ligue1.goalbot.dev";

// 1. "Algeria Cup" big-vs-big goal — MUST post, comp line names the cup
const g1 = "GOAL! 67' — R. Bensayah scores for MC Alger. MC Alger 2–1 JS Kabylie. Algeria Cup";
const ar1 = await toArabic(g1, ALG);
check('"Algeria Cup" MCA–JSK goal posts', ar1 !== null && ar1.startsWith("⚽"), "got: " + (ar1 || "null").slice(0, 60));
check('"Algeria Cup" caption names the cup', ar1 !== null && ar1.includes("كأس الجزائر"), "got: " + (ar1 || "null").slice(0, 120));

// 2. "Algeria Cup" one-big goal — must be suppressed (the gap this patch closes)
const g2 = "GOAL! 67' — R. Bensayah scores for MC Alger. MC Alger 2–0 US Biskra. Algeria Cup";
const ar2 = await toArabic(g2, ALG);
check('"Algeria Cup" MCA–Biskra goal suppressed (null)', ar2 === null, "got: " + (ar2 || "").slice(0, 60));

// 3. "Algeria Cup" big-vs-big FT — MUST post
const ft1 = "🏁 FULLTIME — USM Alger 2–1 CR Belouizdad. Algeria Cup";
const ar3 = await toArabic(ft1, ALG);
check('"Algeria Cup" USMA–CRB FT posts', ar3 !== null && ar3.startsWith("🏁"), "got: " + (ar3 || "null").slice(0, 60));

// 4. "Algeria Cup" one-big FT — must be suppressed
const ft2 = "🏁 FULLTIME — MC Alger 2–0 US Biskra. Algeria Cup";
const ar4 = await toArabic(ft2, ALG);
check('"Algeria Cup" MCA–Biskra FT suppressed (null)', ar4 === null, "got: " + (ar4 || "").slice(0, 60));

// 5. Bare "Cup" from the algeria actor, big-vs-big — MUST post
const g3 = "GOAL! 55' — A. Mahious scores for MC Alger. MC Alger 1–0 JS Kabylie. Cup";
const ar5 = await toArabic(g3, ALG);
check('bare "Cup" (algeria actor) MCA–JSK goal posts', ar5 !== null && ar5.startsWith("⚽"), "got: " + (ar5 || "null").slice(0, 60));

// 6. Bare "Cup" from the algeria actor, one-big — must be suppressed
const g4 = "GOAL! 55' — A. Mahious scores for MC Alger. MC Alger 1–0 US Biskra. Cup";
const ar6 = await toArabic(g4, ALG);
check('bare "Cup" (algeria actor) MCA–Biskra goal suppressed (null)', ar6 === null, "got: " + (ar6 || "").slice(0, 60));

// 7. Sponsored name "Mobilis Algerian Cup" — MUST post big-vs-big (substring)
const g5 = "GOAL! 70' — S. Akkal scores for ES Setif. ES Setif 2–1 MC Alger. Mobilis Algerian Cup";
const ar7 = await toArabic(g5, ALG);
check('"Mobilis Algerian Cup" ESS–MCA goal posts', ar7 !== null && ar7.startsWith("⚽"), "got: " + (ar7 || "null").slice(0, 60));

// 8. Super Cup untouched — small-club FT still posts
const ft3 = "🏁 FULLTIME — US Biskra 1–0 MC El Bayadh. Algerian Super Cup";
const ar8 = await toArabic(ft3, ALG);
check('Super Cup small-club FT still posts', ar8 !== null && ar8.startsWith("🏁"), "got: " + (ar8 || "null").slice(0, 60));

// 9. Regression: original "Algerian Cup" spelling still works both ways
const g6 = "GOAL! 67' — R. Bensayah scores for MC Alger. MC Alger 2–1 JS Kabylie. Algerian Cup";
const ar9 = await toArabic(g6, ALG);
check('"Algerian Cup" MCA–JSK goal posts (regression)', ar9 !== null && ar9.startsWith("⚽"), "got: " + (ar9 || "null").slice(0, 60));
const g7 = "GOAL! 67' — R. Bensayah scores for MC Alger. MC Alger 2–0 US Biskra. Algerian Cup";
const ar10 = await toArabic(g7, ALG);
check('"Algerian Cup" MCA–Biskra suppressed (regression)', ar10 === null, "got: " + (ar10 || "").slice(0, 60));

// 10. Control: bare "Cup" from a NON-Algeria actor is NOT caught by the Algeria gate
const ft4 = "🏁 FULLTIME — Paris Saint-Germain 2–0 Marseille. Cup";
const ar11 = await toArabic(ft4, L1);
check('bare "Cup" (french actor) PSG–Marseille FT posts, not Algeria-gated', ar11 !== null && ar11.startsWith("🏁"), "got: " + (ar11 || "null").slice(0, 60));

console.log(`\n${pass}/${pass + fail} PASS`);
if (fail) process.exit(1);
