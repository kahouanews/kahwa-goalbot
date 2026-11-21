// v82 — red-card image defects (Momo 2026-11-17, Arzani/Australia 80' post):
//   (1) the competition header "مباراة ودية" rendered UNDER the red base's wide
//       KAHWA SPORTS pill (only "مبار" peeked out) — the v75 header (centred at 620,
//       y=48) was calibrated on the standard bases' ~320px badge (ends ~335), but the
//       kahwa_br/kahwa_red base carries a ~610px pill (ends ~655);
//   (2) the image never said WHICH team the card was for — toArabic never set
//       CARD.sub for red cards (sub stayed = lg, so cardUrl rendered no sub line).
// v82: (1) red header moves below the pill (y=160, centred at 540, budget 960);
//      (2) toArabic sets CARD.sub = player (team) + minute, same convention as
//      goals/penalties; (3) the red sub renders at g_center y=360 (centre 900) —
//      the red base's score box ends at y≈960, so the default y=390 (centre 930)
//      would sit flush against the box's bottom border.
import { toArabic, getCard, cardUrl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// 1) toArabic sets CARD.sub for a named red card (player + team + minute)
const rawArzani = "🟥 Red Card 80' — Arzani (Australia). Jordan 1–0 Australia. Friendlies";
const capArzani = toArabic(rawArzani, "afc");
check("Arzani red card posts", typeof capArzani === "string" && capArzani.startsWith("🟥 بطاقة حمراء"), JSON.stringify(capArzani));
const cardArzani = getCard();
check("Arzani CARD.sub is set and is NOT the league", cardArzani && cardArzani.sub && cardArzani.sub !== cardArzani.lg, JSON.stringify(cardArzani && cardArzani.sub));
check("Arzani CARD.sub names the team + minute", cardArzani && cardArzani.sub.includes("(أستراليا)") && cardArzani.sub.includes("في الدقيقة 80"), JSON.stringify(cardArzani && cardArzani.sub));

// a player in the lookup resolves fully (Lajami, v81 case)
const rawLajami = "🟥 Red Card 51' — A. Lajami (Saudi Arabia). Saudi Arabia 1–2 Uzbekistan. Friendlies";
toArabic(rawLajami, "afc");
check("Lajami CARD.sub fully resolved", getCard().sub === "علي لاجامي (السعودية) في الدقيقة 51", JSON.stringify(getCard().sub));

// nameless red card still skipped (v81 behaviour unchanged)
check("nameless red card still returns null", toArabic("🟥 Red Card 50' (Saudi Arabia). Saudi Arabia 1–2 Uzbekistan. Friendlies", "afc") === null);

// 2) cardUrl("red") — header below the pill, sub at y=360
const urlRed = cardUrl("red", cardArzani);
check("red header at y=160 (below the pill), not y=48", urlRed.includes("g_north,x_0,y_160") && !urlRed.includes("g_north,x_80,y_48"), urlRed.slice(0, 220));
check("red sub renders at g_center y=360", urlRed.includes("g_center,x_0,y_360"), urlRed.slice(-260));
check("red card uses the kahwa_br/kahwa_red base", urlRed.endsWith("/q_87/kahwa_br/kahwa_red.jpg"), urlRed.slice(-60));

// 3) long CAF red card: long competition name + emblem, header still clear
const rawCaf = "🟥 Red Card 65' — Ben Slimane (Tunisia). Tunisia 1–0 Libya. Africa Cup of Nations - Qualification";
toArabic(rawCaf, "caf");
const cardCaf = getCard();
check("CAF red card sub set (team + minute; player is a {{P:}} placeholder until resolve())", cardCaf && cardCaf.sub !== cardCaf.lg && cardCaf.sub.includes("(تونس)") && cardCaf.sub.includes("في الدقيقة 65"), JSON.stringify(cardCaf && cardCaf.sub));
const urlCaf = cardUrl("red", cardCaf);
check("CAF red header at y=160 (long name, still below the pill)", urlCaf.includes("g_north,x_0,y_160"), urlCaf.slice(0, 220));
check("CAF emblem layer present on the CAF red card", urlCaf.includes("l_kahwa_caf_emblem"), urlCaf.slice(-400));

// 4) regressions — goal + HT cards keep the v75 header and the default sub slot
const rawGoal = "GOAL! 90' — Olwan scores for Jordan. Jordan 2–0 Australia. Friendlies";
toArabic(rawGoal, "afc");
const urlGoal = cardUrl("goal", getCard());
check("goal header unchanged (y=48, centred 620)", urlGoal.includes("g_north,x_80,y_48") && !urlGoal.includes("g_north,x_0,y_160"), urlGoal.slice(0, 220));
check("goal sub unchanged (g_center y=390)", urlGoal.includes("g_center,x_0,y_390"), urlGoal.slice(-200));
check("goal card uses the kahwa_goal base", urlGoal.endsWith("/q_87/kahwa_goal.jpg"), urlGoal.slice(-40));

const rawHt = "⏸️ HALFTIME. Jordan 1–0 Australia. Friendlies";
toArabic(rawHt, "afc");
const urlHt = cardUrl("ht", getCard());
check("HT header unchanged (y=48, centred 620)", urlHt.includes("g_north,x_80,y_48") && !urlHt.includes("g_north,x_0,y_160"), urlHt.slice(0, 220));
check("HT card uses the kahwa_br/kahwa_ht base", urlHt.endsWith("/q_87/kahwa_br/kahwa_ht.jpg"), urlHt.slice(-50));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
