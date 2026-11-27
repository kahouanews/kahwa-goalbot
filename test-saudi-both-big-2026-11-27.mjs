// test-saudi-both-big-2026-11-27.mjs — Saudi gate is BOTH-big (Momo's decision,
// Fri 27 Nov 2026, tapped "بدلو لزوج كبار (القادسية ما تنشرش)").
// WHY THIS FILE EXISTS: the morning pre-flight (27 Nov) claimed live code was
// ONE-big, citing saudi-PLAN.md §5 — but §5 was only a RECOMMENDATION. The code
// that shipped 20 Nov 2026 already enforces BOTH-big on every automatic path
// (sauImportantMatch, koGatePass, toArabic feed/mustCover gate), and the older
// test-saudi.mjs / test-saudi-ko.mjs already assert it. A direct probe of main
// 1b69bd70 on 27 Nov confirmed: Qadsiah–Fayha is blocked on KO/goal/FT/HT.
// This file pins Momo's 27 Nov decision with TODAY's exact fixtures, so any
// future change back to one-big (e.g. someone "fixing" the code per the stale
// plan §5) fails loudly here first. No worker.js change ships with this file:
// the gate already implements the decision.
// Run: node test-saudi-both-big-2026-11-27.mjs
import { toArabic, koGatePass, sauImportantMatch, isSauBig } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra); }
};
const checkNull = (name, got) => check(name, got === null, "got: " + (got || "").slice(0, 80));
const checkPosts = (name, got, want) => check(name, typeof got === "string" && got.includes(want), "got: " + (got || "null").slice(0, 80));
const MC = "mustcover"; // FotMob path carries actor "mustcover"
const SA = "saudi-pro-league.goalbot.dev";
const SPL = "Saudi Pro League";

// 1. TODAY 15:20 CET — Al Qadsiah vs Al-Fayha (ONE big: Qadsiah only) — posts NOTHING
check("Qadsiah big, Fayha not", isSauBig("Al Qadsiah") && !isSauBig("Al-Fayha"));
check("QAD-FAY koGatePass blocks (saudi)", koGatePass({ home: "Al Qadsiah", away: "Al-Fayha", lgName: SPL }, SPL) === "saudi");
check("QAD-FAY sauImportantMatch false (mustcover)", sauImportantMatch("Al Qadsiah", "Al-Fayha", SPL, MC) === false);
check("QAD-FAY sauImportantMatch false (saudi actor)", sauImportantMatch("Al Qadsiah", "Al-Fayha", "Pro League", SA) === false);
checkNull("QAD-FAY KO blocked", toArabic("⚽ KICKOFF — Al Qadsiah 0–0 Al-Fayha. Pro League", SA));
checkNull("QAD-FAY KO blocked (mustcover)", toArabic("⚽ KICKOFF — Al Qadsiah 0–0 Al-Fayha. Saudi Pro League", MC));
checkNull("QAD-FAY goal blocked", toArabic("GOAL! 30' — J. Retegui scores for Al Qadsiah. Al Qadsiah 1–0 Al-Fayha. Saudi Pro League", MC));
checkNull("QAD-FAY FT blocked", toArabic("🏁 FULLTIME — Al Qadsiah 2–0 Al-Fayha. Saudi Pro League", MC));
checkNull("QAD-FAY HT blocked", toArabic("⏸️ HALFTIME — Al Qadsiah 1–0 Al-Fayha. Saudi Pro League", MC));

// 2. TODAY 18:30 CET — Al Ittihad vs Neom SC (BOTH big) — posts everything
check("ITT-NEO koGatePass passes", koGatePass({ home: "Al Ittihad", away: "Neom SC", lgName: SPL }, SPL) === "");
check("ITT-NEO sauImportantMatch true", sauImportantMatch("Al Ittihad", "Neom SC", SPL, MC) === true);
checkPosts("ITT-NEO KO posts", toArabic("⚽ KICKOFF — Al Ittihad 0–0 Neom SC. Pro League", SA), "🔔 انطلاق المباراة");
checkPosts("ITT-NEO goal posts", toArabic("GOAL! 61' — K. Benzema scores for Al-Ittihad FC. Al-Ittihad FC 1–0 Neom SC. Saudi Pro League", MC), "⚽ هدف!");
checkPosts("ITT-NEO FT posts", toArabic("🏁 FULLTIME — Al Ittihad 2–1 Neom SC. Saudi Pro League", MC), "🏁");

// 3. TODAY 13:15 CET — Al Kholood vs Al Khaleej (ZERO big) — dark, incl. FT
check("KHO-KHA koGatePass blocks (saudi)", koGatePass({ home: "Al Kholood", away: "Al Khaleej", lgName: SPL }, SPL) === "saudi");
check("KHO-KHA sauImportantMatch false", sauImportantMatch("Al Kholood", "Al Khaleej", SPL, MC) === false);
checkNull("KHO-KHA FT blocked", toArabic("🏁 FULLTIME — Al Kholood 1–1 Al Khaleej. Saudi Pro League", MC));
checkNull("KHO-KHA goal blocked", toArabic("GOAL! 12' — M. Al-Sahafi scores for Al Kholood. Al Kholood 1–0 Al Khaleej. Saudi Pro League", MC));

// 4. Other leagues UNCHANGED — one-big UCL/CAF still posts; Egypt both-big intact
check("UCL one-big koGatePass passes", koGatePass({ home: "Chelsea", away: "Nottingham Forest", lgName: "English Premier League" }, "English Premier League") === "");
checkPosts("UCL one-big goal posts", toArabic("GOAL! 23' — C. Palmer scores for Chelsea. Nottingham Forest 0–1 Chelsea. English Premier League", MC), "⚽ هدف!");
check("CAF one-big koGatePass passes", koGatePass({ home: "Al Ahly", away: "Pyramids", lgName: "CAF Champions League" }, "CAF Champions League") === "");
check("Egypt one-big koGatePass still blocked", koGatePass({ home: "Zamalek", away: "El Gouna", lgName: "Egyptian Premier League" }, "Egyptian Premier League") === "egypt");
check("Egypt both-big koGatePass passes", koGatePass({ home: "Zamalek", away: "Al Ahly", lgName: "Egyptian Premier League" }, "Egyptian Premier League") === "");

console.log(`\n${pass}/${pass + fail} PASS`);
if (fail) process.exit(1);
