// test-saudi-ko.mjs — automatic Saudi kickoffs via the goalbot actor (Step 4, 2026-11-20).
// The actor posts "⚽ KICKOFF — ..." in the feed format run__0 already handles. Tests:
// (1) the Saudi gate recognizes the actor's league string "Pro League" (actor-gated);
// (2) both-big KOs/goals/FTs/HTs post, one-big/0-big post nothing; (3) LINEUPS/ratings/
// SECOND HALF return null; (4) Belgium's "Pro League" is NOT treated as Saudi;
// (5) the actor's team-name forms resolve to FotMob crests. Run: node test-saudi-ko.mjs
import { toArabic, isSauDomestic, sauImportantMatch, crestFor } from "./worker.js";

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

console.log("== isSauDomestic — actor league string ==");
check("pro-league+saudi-actor", isSauDomestic("Pro League", SA), "l1");
check("pro-league+other-actor", isSauDomestic("Pro League", "epl.goalbot.dev"), "");
check("saudi-pro-league+mustcover", isSauDomestic("Saudi Pro League", "mustcover"), "l1");
check("saudi-pro-league+saudi-actor", isSauDomestic("Saudi Pro League", SA), "l1");
check("sauImportantMatch-both-big", sauImportantMatch("Al-Ahli Jeddah", "Al-Nassr", "Pro League", SA), true);
check("sauImportantMatch-one-big", sauImportantMatch("Al-Hilal Saudi FC", "Al-Fateh", "Pro League", SA), false);

console.log("== toArabic — kickoffs via the actor ==");
const koBothBig = toArabic("⚽ KICKOFF — Al-Ahli Jeddah 0–0 Al-Nassr. Pro League", SA);
checkHas("ko-both-big-posts", koBothBig, "🔔 انطلاق المباراة");
checkHas("ko-both-big-home", koBothBig, "الأهلي");
checkHas("ko-both-big-away", koBothBig, "النصر");
checkHas("ko-both-big-league", koBothBig, "الدوري السعودي");
const koClasico = toArabic("⚽ KICKOFF — Al-Hilal Saudi FC 0–0 Al-Nassr. Pro League", SA);
checkHas("ko-clasico-posts", koClasico, "🔔 انطلاق المباراة");
checkHas("ko-clasico-home", koClasico, "الهلال");
checkNull("ko-one-big-blocked", toArabic("⚽ KICKOFF — Al-Hilal Saudi FC 0–0 Al-Fateh. Pro League", SA));
checkNull("ko-one-big-blocked-2", toArabic("⚽ KICKOFF — Al-Ahli Jeddah 0–0 Al-Fayha. Pro League", SA));
checkNull("ko-zero-big-blocked", toArabic("⚽ KICKOFF — Al-Fayha 0–0 Al-Faisaly FC. Pro League", SA));

console.log("== toArabic — other kinds via the actor ==");
const goalBothBig = toArabic("Cristiano Ronaldo 14' — Goal for Al-Nassr. Al-Ahli Jeddah 0–1 Al-Nassr. Pro League", SA);
checkHas("goal-both-big-posts", goalBothBig, "⚽ هدف!");
checkHas("goal-both-big-league", goalBothBig, "الدوري السعودي");
checkNull("goal-one-big-blocked", toArabic("Ollie Watkins 12' — Goal for Al-Hilal Saudi FC. Al-Hilal Saudi FC 1–0 Al-Fateh. Pro League", SA));
const ftBothBig = toArabic("🏁 FULLTIME — Al-Ahli Jeddah 1–1 Al-Nassr. Pro League", SA);
checkHas("ft-both-big-posts", ftBothBig, "🏁");
checkNull("ft-one-big-blocked", toArabic("🏁 FULLTIME — Al-Hilal Saudi FC 2–0 Al-Fateh. Pro League", SA));
const htBothBig = toArabic("⏸️ HALFTIME — Al-Ahli Jeddah 0–1 Al-Nassr. Pro League", SA);
checkHas("ht-both-big-posts", htBothBig, "⏸️ نهاية الشوط الأول");
const penBothBig = toArabic("PENALTY MISSED! 18' — Cristiano Ronaldo's penalty is missed for Al-Nassr. Al-Ahli Jeddah 0–1 Al-Nassr. Pro League", SA);
checkHas("pen-both-big-posts", penBothBig, "❌ ضربة جزاء ضائعة!");
checkNull("lineups-null", toArabic("📋 LINEUPS: Al-Ahli Jeddah vs Al-Nassr", SA));
checkNull("ratings-null", toArabic("⭐ Match Ratings: Al-Hilal Saudi FC 2–0 Al-Fateh", SA));
checkNull("second-half-null", toArabic("⚽ SECOND HALF — Al-Hilal Saudi FC 1–0 Al-Fateh. Pro League", SA));

console.log("== Belgium Pro League is NOT Saudi ==");
const beKo = toArabic("⚽ KICKOFF — Real Madrid 0–0 Barcelona. Pro League", "ucl.goalbot.dev");
checkHas("belgian-ko-posts", beKo, "🔔 انطلاق المباراة");
check("belgian-ko-no-saudi-league", typeof beKo === "string" && !beKo.includes("الدوري السعودي"), true);

console.log("== crestFor — actor name forms resolve (stubbed ESPN, empty bundle) ==");
const store = new Map();
const env = { STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } } };
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("thesportsdb.com")) throw new Error("TSDB CALLED");
  if (u.includes("site.api.espn.com")) return { ok: true, json: async () => ({ sports: [{ leagues: [{ teams: [] }] }] }) };
  if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
  throw new Error("unexpected fetch: " + u);
};
const fmUrl = (id) => `https://images.fotmob.com/image_resources/logo/teamlogo/${id}.png`;
check("crest-al-ahli-jeddah", (await crestFor(env, "Al-Ahli Jeddah", SA))?.u, fmUrl(2530));
check("crest-al-hilal-saudi-fc", (await crestFor(env, "Al-Hilal Saudi FC", SA))?.u, fmUrl(2529));
check("crest-al-nassr", (await crestFor(env, "Al-Nassr", SA))?.u, fmUrl(101918));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
