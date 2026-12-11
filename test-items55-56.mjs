// test-items55-56.mjs — items 55 + 56 (Momo's 21 Nov orders, extras 41-63).
// 55: NO standalone 2nd-half KO post — one resume line rides inside the HT
//     post text ("⏳ الشوط الثاني ينطلق بعد قليل"). No new post kind, no new
//     publish path. FT/goal/KO posts unchanged.
// 56: stats go INSIDE the FT card (merged FT stats card restored — the 16 Nov
//     "FT always standard, merged is HT-only" premise is REVERSED by Momo's
//     21 Nov order), never a separate stats post. (a) §9 comp-line fix:
//     CARD_COMP_F = 0.9 + margin + gap guard on every comp line.
//     (b) statsCardUrl gate extended to FT on BOTH publish paths (feed loop
//     + mcPublish/FotMob); HT unchanged.
// Run: node test-items55-56.mjs
import { readFileSync } from "node:fs";
import { toArabic, HT_RESUME_LINE, cardUrl, statsCardUrl, CARD_AR_F, CARD_COMP_F, csz } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name, "->", JSON.stringify(got)); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const checkHas = (name, got, want) => {
  const ok = typeof got === "string" && got.includes(want);
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want substring", JSON.stringify(want)); }
};
const checkNotHas = (name, got, want) => {
  const ok = typeof got === "string" && !got.includes(want);
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want NO substring", JSON.stringify(want)); }
};
const approx = (name, got, want, eps = 0.01) => check(name, Math.abs(got - want) < eps, true);

const SA = "saudi-pro-league.goalbot.dev";
const SRC = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

// Parse a text layer: l_text:Cairo@google_<size>_700:<enc>,co_rgb:<col>/fl_layer_apply,g_<g>,x_<x>,y_<y>
const layers = (url) => [...url.matchAll(/l_text:Cairo@google_(\d+)_700:([^,]+),co_rgb:([0-9A-F]+)\/fl_layer_apply,g_([a-z_]+),x_(-?\d+),y_(-?\d+)/g)]
  .map((m) => ({ size: +m[1], txt: decodeURIComponent(m[2]), col: m[3], g: m[4], x: +m[5], y: +m[6] }));
const compLayer = (url, y) => layers(url).find((l) => l.col === "FFD400" && l.g === "north" && l.y === y);

console.log("== item 55 — resume line inside the HT post ==");
check("HT_RESUME_LINE is the ordered Arabic line", HT_RESUME_LINE, "⏳ الشوط الثاني ينطلق بعد قليل");
const htFeed = toArabic("⏸️ HALFTIME — Al-Ahli Jeddah 0–1 Al-Nassr. Pro League", SA);
checkHas("ht-feed-posts", htFeed, "⏸️ نهاية الشوط الأول");
checkHas("ht-feed-has-resume-line", htFeed, HT_RESUME_LINE);
check("ht-feed-resume-line-exactly-once", (htFeed.match(new RegExp(HT_RESUME_LINE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length, 1);
check("ht-feed-resume-after-score-before-comp",
  htFeed.indexOf(HT_RESUME_LINE) > htFeed.indexOf("🔸 النصر: 1") && htFeed.indexOf(HT_RESUME_LINE) < htFeed.indexOf("🏆 الدوري السعودي"), true);
const htMc = toArabic("⏸️ HALFTIME. Al-Ahli Jeddah 0–1 Al-Nassr. Pro League", "mustcover");
checkHas("ht-mustcover-has-resume-line", htMc, HT_RESUME_LINE);

console.log("== item 55 — NO 2nd-half KO post kind exists/fires ==");
check("second-half-feed-text-returns-null", toArabic("⚽ SECOND HALF — Al-Hilal Saudi FC 1–0 Al-Fateh. Pro League", SA), null);
check("second-half-no-score-text-returns-null", toArabic("Second half — Al-Ahli Jeddah 0–1 Al-Nassr. Pro League", SA), null);
check("46-sub-text-returns-null", toArabic("Substitution 46' — X for Y. Al-Ahli Jeddah 0–1 Al-Nassr. Pro League", SA), null);
check("no 2h kind literal in worker source", /"2h"|'2h'|\bkind === "2h"/.test(SRC), false);
const kindLine = SRC.split("\n").find((l) => l.includes('ar.startsWith("⚽") ? "goal"'));
check("kind detection line exists (feed loop)", typeof kindLine === "string", true);
check("kind detection lists exactly goal/ft/ko/ht/red/var/pen (no 2h)",
  ["\"goal\"", "\"ft\"", "\"ko\"", "\"ht\"", "\"red\"", "\"var\"", "\"pen\""].every((k) => kindLine.includes(k)) && !kindLine.includes("2h"), true);

console.log("== item 55 — FT/goal/KO posts unchanged ==");
const ftBothBig = toArabic("🏁 FULLTIME — Al-Ahli Jeddah 1–1 Al-Nassr. Pro League", SA);
checkHas("ft-still-posts", ftBothBig, "🏁 نهاية المباراة بالتعادل");
checkNotHas("ft-has-no-resume-line", ftBothBig, HT_RESUME_LINE);
const goalBothBig = toArabic("Cristiano Ronaldo 14' — Goal for Al-Nassr. Al-Ahli Jeddah 0–1 Al-Nassr. Pro League", SA);
checkHas("goal-still-posts", goalBothBig, "⚽ هدف!");
checkNotHas("goal-has-no-resume-line", goalBothBig, HT_RESUME_LINE);
const koBothBig = toArabic("⚽ KICKOFF — Al-Ahli Jeddah 0–0 Al-Nassr. Pro League", SA);
checkHas("ko-still-posts", koBothBig, "🔔 انطلاق المباراة");
checkNotHas("ko-has-no-resume-line", koBothBig, HT_RESUME_LINE);

console.log("== item 56a — §9 comp-line fix (CARD_COMP_F 0.9 + margin + gap guard) ==");
check("CARD_COMP_F is 0.9 (was 0.78)", CARD_COMP_F, 0.9);
check("CARD_AR_F untouched at 0.7 (item 9)", CARD_AR_F, 0.7);
check("csz default factor still 0.55", csz("abcdefghij", 330, 64), 60);
// Longest real comp names: Amputee WC (31 chars) + Algerian Ligue 1 (33 chars).
// Conservative bound uses the measured worst factor on REAL Cloudinary renders
// (0.64, item 9) — the 0.9 sizing factor must keep every rendered width inside
// its budget with margin.
const AMPUTEE_LG = "كأس العالم لكرة القدم للمبتورين"; // 31 chars
const ALG_LG = "الرابطة المحترفة الأولى الجزائرية"; // 33 chars
const STATS = { lg: AMPUTEE_LG, home: "النادي الرياضي القسنطيني", away: "مولودية الجزائر", hs: 2, as: 1, hcr: { u: "https://images.fotmob.com/image_resources/logo/teamlogo/45655.png" }, acr: { u: "https://images.fotmob.com/image_resources/logo/teamlogo/45655.png" }, hsc: "بن يحيى 12'، سليماني 67'", asc: "بلايلي 45'", stats: { home: { poss: 58, shots: 14, onTarget: 6, passes: 512, passPct: 87, corners: 7 }, away: { poss: 42, shots: 8, onTarget: 3, passes: 380, passPct: 79, corners: 3 } } };
const stFt = statsCardUrl("ft", STATS);
const stComp = compLayer(stFt, 135);
check("stats comp line size 23 for 31-char name (min 20 lets the 0.9 factor bite)", stComp?.size, 23);
approx("stats comp rendered width <= 660px effective budget (0.64 worst)", stComp.size * 0.64 * [...AMPUTEE_LG].length <= 660, true);
check("stats comp bottom 158 < crest row top 200 (37px+ gap guard)", stComp.y + stComp.size < 200, true);
const stAlg = statsCardUrl("ft", { ...STATS, lg: ALG_LG });
const stAlgComp = compLayer(stAlg, 135);
check("stats comp line size 22 for 33-char Algerian league name", stAlgComp?.size, 22);
approx("stats Algerian comp rendered width <= 660px", stAlgComp.size * 0.64 * [...ALG_LG].length <= 660, true);
// Standard card comp lines (cardUrl): FT navy band (920), standard header (520), red (960).
const ftCard = cardUrl("ft", { lg: ALG_LG, home: "النادي الرياضي القسنطيني", away: "مولودية الجزائر", hs: 2, as: 1 });
const ftComp = layers(ftCard).find((l) => l.col === "FFD400" && l.g === "north");
check("FT comp line size 30 for 33-char name (was 36 at 0.78)", ftComp?.size, 30);
approx("FT comp rendered width <= 920px band budget", ftComp.size * 0.64 * [...ALG_LG].length <= 920, true);
const koCard = cardUrl("ko", { lg: "تصفيات كأس أمم إفريقيا", home: "الجزائر", away: "توغو", hs: 0, as: 0, dt: "14 نوفمبر 2026" });
const koComp = compLayer(koCard, 48);
check("standard comp line size 26 for 22-char name (was 30 at 0.78)", koComp?.size, 26);
approx("standard comp rendered width <= 520px guard budget", koComp.size * 0.64 * [..."تصفيات كأس أمم إفريقيا"].length <= 520, true);
approx("standard comp span clears badge (335) and emblem (906)", 620 - (koComp.size * 0.64 * [..."تصفيات كأس أمم إفريقيا"].length) / 2 >= 335 && 620 + (koComp.size * 0.64 * [..."تصفيات كأس أمم إفريقيا"].length) / 2 <= 906, true);
const redCard = cardUrl("red", { lg: ALG_LG, home: "الجزائر", away: "توغو", hs: 1, as: 0 });
const redComp = compLayer(redCard, 160);
check("red comp line size 32 for 33-char name", redComp?.size, 32);
approx("red comp rendered width <= 960px budget", redComp.size * 0.64 * [...ALG_LG].length <= 960, true);

console.log("== item 56b — merged FT stats card restored (never a separate stats post) ==");
check("FT stats title is نهاية المباراة (not HT title)", layers(stFt).some((l) => l.txt === "نهاية المباراة" && l.size === 84 && l.y === 40), true);
checkNotHas("FT stats URL has no HT title", stFt, encodeURIComponent("نهاية الشوط الأول"));
check("FT stats base unchanged (pro3_ftr)", stFt.includes("/q_87/kahwa_br/kahwa_stats_pro3_ftr.jpg"), true);
for (const label of ["الاستحواذ (%)", "التسديدات", "على المرمى", "التمريرات", "دقة التمرير (%)", "الركنيات"])
  checkHas("FT stats has 6-row table: " + label, stFt, encodeURIComponent(label));
checkHas("FT stats carries home poss 58", stFt, "58");
checkHas("FT stats carries away poss 42", stFt, "42");
checkHas("FT stats carries home scorer line", stFt, encodeURIComponent("بن يحيى"));
const stHt = statsCardUrl("ht", STATS);
check("HT stats title still نهاية الشوط الأول (HT unchanged)", layers(stHt).some((l) => l.txt === "نهاية الشوط الأول" && l.size === 84 && l.y === 40), true);
check("FT standard card still kahwa_ft_dev1 (fallback path intact)", ftCard.includes("/q_87/kahwa_ft_dev1.jpg"), true);
check("FT standard card scores still at ±72", ftCard.includes("g_center,x_72,y_195") && ftCard.includes("g_center,x_-72,y_195"), true);
// Gates: feed loop extended to FT, mcPublish attempts FT, old HT-only gate gone.
check("feed-loop merged gate covers ft", SRC.includes('(kind === "ht" || kind === "ft") && !(kind === "ht" && htLate && htLateClock > 45) && card.hcr && card.acr && card.lgEn'), true); // BL-04D E7 PR-2: late HT (clock>45) skips cumulative stats
check("mcPublish merged gate covers ft", SRC.includes('if (kind === "ft" && card.hcr && card.acr && card.lgEn)'), true);
check("old HT-only merged gate is gone", SRC.includes('if (kind === "ht" && card.hcr && card.acr && card.lgEn)'), false);
check("statsCardUrl called from exactly the 2 merged gates (never a separate post)",
  (SRC.match(/statsCardUrl\(kind, card\)/g) || []).length, 2);
check("no standalone stats post kind in source", /kind === "stats"|"stats" :/.test(SRC), false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
