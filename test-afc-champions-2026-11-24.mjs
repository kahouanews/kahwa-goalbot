// test-afc-champions-2026-11-24.mjs — AFC Champions League Elite coverage.
// Root cause: Shabab Al-Ahli vs Al Qadsiah (Tue 24 Nov 2026, 17:00 CET) never
// posted because the competition was in NO goalbot allowlist (ESPN_LG,
// FM_LG/fmLgKey, LG_EN/leagueAr, ESPN_FALLBACK_LG, CREST_ALL, feedLeagueKey)
// — a feed miss, not a gate skip. The fix mirrors the UCL/CAF treatment:
// afc.champions added everywhere, one-big rule for the Saudi covered teams
// (Big 5 + Qadsiah + NEOM); Brazil/Saudi league both-big rules untouched.
// Run: node test-afc-champions-2026-11-24.mjs  (against the patched worker.js)
import { toArabic, koGatePass, bigTeam, isBanned, isSauDomestic, leagueAr, LG_EN, fmLgKey, fmMatchLeagues, FM_LG } from "./worker.js";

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
const AFC = "AFC Champions League Elite";
const SA = "saudi-pro-league.goalbot.dev";

console.log("== league maps — afc.champions present ==");
check("LG_EN-afc", LG_EN["afc.champions"], AFC);
check("leagueAr-afc", leagueAr(AFC), "دوري أبطال آسيا للنخبة");
check("FM_LG-afc", JSON.stringify(FM_LG["afc.champions"]), JSON.stringify(["AFC Champions League Elite", "INT"]));

console.log("== fmLgKey — East/West splits map, Two/Women's excluded ==");
check("fmLgKey-west", fmLgKey("AFC Champions League Elite West", "INT"), "afc.champions");
check("fmLgKey-east", fmLgKey("AFC Champions League Elite East", "INT"), "afc.champions");
check("fmLgKey-two", fmLgKey("AFC Champions League Two - D", "INT"), "");
check("fmLgKey-women", fmLgKey("AFC Women's Champions League", "INT"), "");

console.log("== fmMatchLeagues — FotMob West league yields the match ==");
const bundle = { leagues: [{ ccode: "INT", name: "AFC Champions League Elite West", matches: [{ id: 1, home: { name: "Al Nassr FC" }, away: { name: "Al-Sadd" } }] }] };
check("fmMatchLeagues-west-1", fmMatchLeagues(bundle, "afc.champions").length, 1);

console.log("== gates — Saudi one-big rule, no domestic both-big gate ==");
check("bigTeam-qadsiah", bigTeam("Al Qadsiah"), true);
check("bigTeam-nassr", bigTeam("Al Nassr FC"), true);
check("bigTeam-shanghai", bigTeam("Shanghai Port FC"), false);
check("isSauDomestic-afc-empty", isSauDomestic(AFC, SA), "");
check("koGatePass-nassr-sadd", koGatePass({ home: "Al Nassr FC", away: "Al-Sadd", lgName: AFC }, AFC), "");
check("koGatePass-shanghai-buriram-small", koGatePass({ home: "Shanghai Port FC", away: "Buriram United", lgName: AFC }, AFC), "small");

console.log("== toArabic — Nassr posts, no-covered-team does not ==");
const koN = toArabic("⚽ KICKOFF — Al Nassr FC 0–0 Al-Sadd. AFC Champions League Elite", SA);
checkHas("ko-nassr-sadd-posts", koN, "🔔 انطلاق المباراة");
checkHas("ko-nassr-comp-line", koN, "دوري أبطال آسيا للنخبة");
checkHas("ko-nassr-home-ar", koN, "النصر");
const goalN = toArabic("Cristiano Ronaldo 23' — Goal for Al Nassr FC. Al Nassr FC 1–0 Al-Sadd. AFC Champions League Elite", SA);
checkHas("goal-nassr-posts", goalN, "⚽ هدف!");
checkHas("goal-nassr-comp-line", goalN, "دوري أبطال آسيا للنخبة");
checkNull("ko-shanghai-buriram-blocked", toArabic("⚽ KICKOFF — Shanghai Port FC 0–0 Buriram United. AFC Champions League Elite", SA));
checkNull("goal-shanghai-buriram-blocked", toArabic("Gustavo 10' — Goal for Shanghai Port FC. Shanghai Port FC 1–0 Buriram United. AFC Champions League Elite", SA));

console.log("== UAE-club ban (deliberate policy, untouched) — Qadsiah vs Shabab Al-Ahli stays blocked ==");
check("isBanned-shabab-al-ahli", isBanned("Shabab Al-Ahli Dubai FC"), true);
check("koGatePass-qadsiah-ahli-banned", koGatePass({ home: "Shabab Al-Ahli Dubai FC", away: "Al Qadsiah", lgName: AFC }, AFC), "banned");
checkNull("ko-qadsiah-ahli-banned", toArabic("⚽ KICKOFF — Shabab Al-Ahli Dubai FC 0–0 Al Qadsiah. AFC Champions League Elite", SA));
checkNull("goal-qadsiah-ahli-banned", toArabic("Julián Quiñones 23' — Goal for Al Qadsiah. Al Qadsiah 1–0 Shabab Al-Ahli Dubai FC. AFC Champions League Elite", SA));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
