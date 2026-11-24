// test-qadsiah-big5.mjs — Qadsiah into Saudi BIG (patch, NOT deployed).
// Applies to goalbot live 31fd6c29 #146. Run against a PATCHED worker.js copy:
//   cp live-sync/kahwa-goalbot/worker.js /tmp/qadsiah-patch/worker.js
//   (apply patch-goalbot-qadsiah-big5.diff) then: node test-qadsiah-big5.mjs
// Qadsiah 2nd, 28 pts. NEOM added 2026-11-24 (radical fix, audit 24 Nov —
// PROPOSED, needs Momo's approval): 8th in debut season, 5th/6th now, same
// riser profile as Qadsiah. The 3 NEOM assertions below flipped with it.
// Next Qadsiah fixtures: vs Al-Fayha Fri 27 Nov; Al-Nassr vs Qadsiah Fri 4 Dec
// 18:30 CET (Q10 decision deadline).
import { toArabic, sauImportantMatch } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const checkHas = (name, got, want) => {
  const ok = typeof got === "string" && got.includes(want);
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want substring", JSON.stringify(want)); }
};
const checkNull = (name, got) => check(name, got, null);
const SA = "saudi-pro-league.goalbot.dev";

console.log("== sauImportantMatch — Qadsiah is big ==");
check("qadsiah-vs-hilal-both-big", sauImportantMatch("Al Qadsiah", "Al-Hilal Saudi FC", "Pro League", SA), true);
check("qadsiah-hyphen-vs-nassr", sauImportantMatch("Al-Qadsiah", "Al-Nassr", "Pro League", SA), true);
check("qadisiyah-spelling-vs-ahli", sauImportantMatch("Al Qadisiyah", "Al-Ahli Jeddah", "Pro League", SA), true);
check("qadsiah-vs-fayha-one-big", sauImportantMatch("Al Qadsiah", "Al-Fayha", "Pro League", SA), false);
check("neom-now-big", sauImportantMatch("NEOM", "Al-Nassr", "Pro League", SA), true);
check("neom-vs-qadsiah-both-big", sauImportantMatch("NEOM", "Al Qadsiah", "Pro League", SA), true);

console.log("== toArabic — Qadsiah matches post ==");
const koQ = toArabic("⚽ KICKOFF — Al Qadsiah 0–0 Al-Nassr. Pro League", SA);
checkHas("ko-qadsiah-nassr-posts", koQ, "🔔 انطلاق المباراة");
checkHas("ko-qadsiah-home-ar", koQ, "القادسية");
const goalQ = toArabic("Julián Quiñones 23' — Goal for Al Qadsiah. Al Qadsiah 1–0 Al-Hilal Saudi FC. Pro League", SA);
checkHas("goal-qadsiah-posts", goalQ, "⚽ هدف!");
const ftQ = toArabic("🏁 FULLTIME — Al-Nassr 1–2 Al Qadsiah. Pro League", SA);
checkHas("ft-qadsiah-posts", ftQ, "🏁");
checkNull("ko-qadsiah-fayha-blocked", toArabic("⚽ KICKOFF — Al Qadsiah 0–0 Al-Fayha. Pro League", SA));
const koN = toArabic("⚽ KICKOFF — NEOM 0–0 Al-Nassr. Pro League", SA);
checkHas("ko-neom-nassr-posts", koN, "🔔 انطلاق المباراة");
checkHas("ko-neom-home-ar", koN, "نيوم");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
