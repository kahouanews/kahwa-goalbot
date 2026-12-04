// Brazil Série A both-big test (owner 2026-11-20, Momo: new leagues — only
// high-viewership matches; league matches post ONLY if BOTH teams are big).
// Gate: isBraDomestic() keys on (league string + actor) — "Serie A" alone is
// ambiguous with Italy, so the league branch needs actor "brasil*" (must-cover
// carries the distinct string "Brazilian Serie A", so it needs no actor check).
// Allowlist: the brasil actor carries ~43% youth/regional noise — only Série A
// (+ senior Copa do Brasil) posts from that actor. One-big posts NOTHING, not
// even FT (gate sits above the FT exception). Cup final = always is STEP 2
// (not implemented — feed carries no round info). Other cup rounds (v1): big-vs-big.
// Manual path: actor "manual" + league "Serie A" is NOT caught by the Brazil gate
// (documented — a manual Brazil post must carry actor "brasil" or league
// "Brazilian Serie A"); it is labelled Italian, like today.
// Kickoffs (koGatePass): Brazil needs BOTH teams big too — tested directly below.
// Lineups: Brazil clubs are not in POP_TEAMS, so lineupRun skips Brazil in v1
// (same as Saudi — no lineup posts).
import { toArabic, koGatePass, pl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra); }
};
const BRA = "brasil.goalbot.dev";
const SER = "seriea.goalbot.dev";
const MC = "mustcover"; // FotMob/must-cover path carries actor "mustcover"
const MAN = "manual";

// 1. Both-big goal, feed actor — MUST post
const g0 = "GOAL! 32' — H. Barbosa scores for Flamengo. Flamengo 1–0 Palmeiras. Serie A";
const ar0 = await toArabic(g0, BRA);
check("Flamengo–Palmeiras goal posts (both big)", ar0 !== null && ar0.startsWith("⚽") && ar0.includes("فلامنغو") && ar0.includes("بالميراس"), "got: " + (ar0 || "null").slice(0, 80));

// 2. Both-big goal, Santos–Corinthians — MUST post (Neymar's Santos)
const g1 = "GOAL! 55' — Neymar scores for Santos. Santos 1–0 Corinthians. Serie A";
const ar1 = await toArabic(g1, BRA);
check("Santos–Corinthians goal posts (both big)", ar1 !== null && ar1.startsWith("⚽") && ar1.includes("سانتوس") && ar1.includes("كورينثيانز"), "got: " + (ar1 || "null").slice(0, 80));

// 3. Both-big FT — MUST post (Internacional is NOT in the Big 8 — cut at ~7M
// followers — so Vasco–Internacional is one-big and must NOT post; see case 3b)
const ft0 = "🏁 FULLTIME — Vasco da Gama 2–1 Gremio. Serie A";
const arFt0 = await toArabic(ft0, BRA);
check("Vasco–Gremio FT posts (both big)", arFt0 !== null && arFt0.startsWith("🏁") && arFt0.includes("فاسكو دا غاما"), "got: " + (arFt0 || "null").slice(0, 60));

// 3b. Vasco–Internacional FT — one-big (Internacional below the Big-8 cut) — suppressed
const ft0b = "🏁 FULLTIME — Vasco da Gama 2–1 Internacional. Serie A";
const arFt0b = await toArabic(ft0b, BRA);
check("Vasco–Internacional FT suppressed (Internacional not big)", arFt0b === null, "got: " + (arFt0b || "").slice(0, 60));

// 4. Variant spellings (unaccented) — MUST post
const g2 = "GOAL! 70' — A. Patrick scores for Sao Paulo. Sao Paulo 1–0 Gremio. Serie A";
const ar2 = await toArabic(g2, BRA);
check("Sao Paulo–Gremio goal posts (unaccented variants)", ar2 !== null && ar2.startsWith("⚽") && ar2.includes("ساو باولو") && ar2.includes("غريميو"), "got: " + (ar2 || "null").slice(0, 80));

// 5. Atlético Mineiro–Flamengo FT, accented — MUST post
const ft1 = "🏁 FULLTIME — Atlético Mineiro 1–1 Flamengo. Serie A";
const arFt1 = await toArabic(ft1, BRA);
check("Atlético Mineiro–Flamengo FT posts (both big)", arFt1 !== null && arFt1.startsWith("🏁") && arFt1.includes("أتلتيكو مينيرو"), "got: " + (arFt1 || "null").slice(0, 60));

// 6. Label check: brasil actor + "Serie A" → الدوري البرازيلي (not Italian)
check("brasil Serie A labelled Brazilian league", ar0 !== null && ar0.includes("الدوري البرازيلي"), "got: " + (ar0 || "null").slice(0, 200));

// 7. Must-cover path (actor "mustcover", LG_EN string) both-big — MUST post
const g3 = "GOAL! 23' — G. Barbosa scores for Flamengo. Flamengo 1–0 Santos. Brazilian Serie A";
const ar3 = await toArabic(g3, MC);
check("must-cover Flamengo–Santos goal posts (both big)", ar3 !== null && ar3.startsWith("⚽") && ar3.includes("الدوري البرازيلي"), "got: " + (ar3 || "null").slice(0, 80));

// 8. Senior Copa do Brasil, both big — MUST post
const g4 = "GOAL! 44' — R. Veiga scores for Palmeiras. Palmeiras 1–0 Corinthians. Copa do Brasil";
const ar4 = await toArabic(g4, BRA);
check("Copa do Brasil Palmeiras–Corinthians posts (both big)", ar4 !== null && ar4.startsWith("⚽") && ar4.includes("كأس البرازيل"), "got: " + (ar4 || "null").slice(0, 80));

// 9. One-big goal — must be suppressed (Momo's strict rule; Mirassol is the
// one-big example now — Bahia joined BRA_BIG8 2026-12-04, see case 32)
const g5 = "GOAL! 30' — G. Barbosa scores for Flamengo. Flamengo 1–0 Mirassol. Serie A";
const ar5 = await toArabic(g5, BRA);
check("Flamengo–Mirassol goal suppressed (one big)", ar5 === null, "got: " + (ar5 || "").slice(0, 60));

// 10. One-big FT — must be suppressed too (gate is above the FT exception)
const ft2 = "🏁 FULLTIME — Corinthians 2–0 Mirassol. Serie A";
const arFt2 = await toArabic(ft2, BRA);
check("Corinthians–Mirassol FT suppressed (one big)", arFt2 === null, "got: " + (arFt2 || "").slice(0, 60));

// 11. Zero-big goal — must be suppressed
const g6 = "GOAL! 61' — E. Santos scores for Vitoria. Vitoria 2–1 RB Bragantino. Serie A";
const ar6 = await toArabic(g6, BRA);
check("Vitoria–RB Bragantino goal suppressed (0 big)", ar6 === null, "got: " + (ar6 || "").slice(0, 60));

// 12. Zero-big FT — must be suppressed
const ft3 = "🏁 FULLTIME — Mirassol 1–0 Athletico-PR. Serie A";
const arFt3 = await toArabic(ft3, BRA);
check("Mirassol–Athletico-PR FT suppressed (0 big)", arFt3 === null, "got: " + (arFt3 || "").slice(0, 60));

// 13. Youth goal — must be suppressed
const g7 = "GOAL! 20' — K. Endrick scores for Palmeiras U20. Palmeiras U20 1–0 Sao Paulo U20. Serie A";
const ar7 = await toArabic(g7, BRA);
check("Palmeiras U20–Sao Paulo U20 goal suppressed (youth)", ar7 === null, "got: " + (ar7 || "").slice(0, 60));

// 14. Youth FT (allowlist: not Série A senior) — must be suppressed
const ft4 = "🏁 FULLTIME — Madureira U20 1–0 Bangu U20. Carioca U20";
const arFt4 = await toArabic(ft4, BRA);
check("Madureira U20–Bangu U20 FT suppressed (youth league)", arFt4 === null, "got: " + (arFt4 || "").slice(0, 60));

// 15. Regional league FT (allowlist) — must be suppressed
const ft5 = "🏁 FULLTIME — Santa Cruz 2–1 Nautico. Pernambucano - 1";
const arFt5 = await toArabic(ft5, BRA);
check("Pernambucano FT suppressed (regional)", arFt5 === null, "got: " + (arFt5 || "").slice(0, 60));

// 16. Regional league goal (allowlist) — must be suppressed
const g8 = "GOAL! 15' — J. Silva scores for Madureira. Madureira 1–0 Bangu. Carioca B2";
const ar8 = await toArabic(g8, BRA);
check("Carioca B2 goal suppressed (regional)", ar8 === null, "got: " + (ar8 || "").slice(0, 60));

// 17. Copa do Brasil U20 (exact-match cup regex) — must be suppressed
const ft6 = "🏁 FULLTIME — Flamengo U20 2–0 Palmeiras U20. Copa do Brasil U20";
const arFt6 = await toArabic(ft6, BRA);
check("Copa do Brasil U20 FT suppressed (youth cup)", arFt6 === null, "got: " + (arFt6 || "").slice(0, 60));

// 18. Senior Copa do Brasil one-big — must be suppressed (Mirassol is the
// one-big example now — Bahia joined BRA_BIG8 2026-12-04, see case 32)
const g9 = "GOAL! 71' — G. Barbosa scores for Flamengo. Flamengo 1–0 Mirassol. Copa do Brasil";
const ar9 = await toArabic(g9, BRA);
check("Copa do Brasil Flamengo–Mirassol suppressed (one big)", ar9 === null, "got: " + (ar9 || "").slice(0, 60));

// 19. Must-cover one-big — must be suppressed (Mirassol is the one-big
// example now — Bahia joined BRA_BIG8 2026-12-04, see case 32)
const g10 = "GOAL! 23' — G. Barbosa scores for Flamengo. Flamengo 1–0 Mirassol. Brazilian Serie A";
const ar10 = await toArabic(g10, MC);
check("must-cover Flamengo–Mirassol suppressed (one big)", ar10 === null, "got: " + (ar10 || "").slice(0, 60));

// 20. ITALY CONTROL: seriea actor "Serie A" both-big posts, labelled Italian (unchanged)
const gi = "GOAL! 10' — L. Martinez scores for Inter. Inter 1–0 Juventus. Serie A";
const ari = await toArabic(gi, SER);
check("Italy Inter–Juventus posts, labelled Italian", ari !== null && ari.startsWith("⚽") && ari.includes("الدوري الإيطالي"), "got: " + (ari || "null").slice(0, 80));

// 21. ITALY CONTROL: seriea actor one-big posts (Italy's rule unchanged — one-big posts)
const gi2 = "GOAL! 10' — L. Martinez scores for Inter. Inter 1–0 Lecce. Serie A";
const ari2 = await toArabic(gi2, SER);
check("Italy Inter–Lecce posts (one-big, rule unchanged)", ari2 !== null && ari2.startsWith("⚽"), "got: " + (ari2 || "null").slice(0, 60));

// 22. MANUAL CONTROL (documented): manual actor + "Serie A" is NOT caught by the
// Brazil gate — it posts as Italian, like today. A manual Brazil post must carry
// actor "brasil" or league "Brazilian Serie A".
const gm = "GOAL! 10' — L. Martinez scores for Inter. Inter 1–0 Lecce. Serie A";
const arm = await toArabic(gm, MAN);
check("manual Serie A posts as Italian (documented, unchanged)", arm !== null && arm.includes("الدوري الإيطالي"), "got: " + (arm || "null").slice(0, 80));

// 23. KICKOFF gate: Brazil both-big kickoff passes
const ko0 = koGatePass({ home: "Flamengo", away: "Palmeiras" }, "Brazilian Serie A");
check("kickoff Flamengo–Palmeiras passes (both big)", ko0 === "", "got: " + ko0);

// 24. KICKOFF gate: Brazil one-big kickoff blocked (Mirassol is the one-big
// example now — Bahia joined BRA_BIG8 2026-12-04, see case 34)
const ko1 = koGatePass({ home: "Flamengo", away: "Mirassol" }, "Brazilian Serie A");
check("kickoff Flamengo–Mirassol blocked (one big)", ko1 === "brazil", "got: " + ko1);

// 25. KICKOFF gate: Italy unaffected
const ko2 = koGatePass({ home: "Inter", away: "Lecce" }, "Italian Serie A");
check("kickoff Inter–Lecce passes (Italy unchanged)", ko2 === "", "got: " + ko2);

// 26. BOTAFOGO (owner 2026-11-24, Momo): Botafogo–São Paulo goal posts —
// the actual 28' goal of 2026-11-23 was dropped because Botafogo was not big.
const gB = "GOAL! 28' — Pedro Lima scores for Sao Paulo. Botafogo 0–1 Sao Paulo. Serie A";
const arB = await toArabic(gB, BRA);
check("Botafogo–Sao Paulo goal posts (Botafogo big now)", arB !== null && arB.startsWith("⚽") && arB.includes("ساو باولو") && arB.includes("الدوري البرازيلي"), "got: " + (arB || "null").slice(0, 80));

// 26b. PEDRO LIMA (owner 2026-11-24): the live 28' goal post rendered
// "بيدرو إيارلي" — the upstream scorer string carried "Iarley" (the retired
// Pedro Iarley Lima Dantas) and neither variant was in PLAYERS_AR, so the
// placeholder fell through to phonetic translit. All three variants now map
// to the correct "بيدرو ليما" (Sportradar/scoreninety/matchpal/TipsBible agree:
// Pedro Lima, assist Luciano). The live post stays as-is (fix in code only).
check("pl Pedro Lima -> بيدرو ليما", pl("Pedro Lima", "São Paulo") === "بيدرو ليما", "got: " + pl("Pedro Lima", "São Paulo"));
check("pl Pedro Iarley -> بيدرو ليما", pl("Pedro Iarley", "São Paulo") === "بيدرو ليما", "got: " + pl("Pedro Iarley", "São Paulo"));
check("pl Pedro Iarley Lima -> بيدرو ليما", pl("Pedro Iarley Lima", "São Paulo") === "بيدرو ليما", "got: " + pl("Pedro Iarley Lima", "São Paulo"));

// 27. BOTAFOGO: Botafogo–São Paulo FT posts
const ftB = "🏁 FULLTIME — Botafogo 0–1 Sao Paulo. Serie A";
const arFtB = await toArabic(ftB, BRA);
check("Botafogo–Sao Paulo FT posts (Botafogo big now)", arFtB !== null && arFtB.startsWith("🏁") && arFtB.includes("الدوري البرازيلي"), "got: " + (arFtB || "null").slice(0, 60));

// 28. BOTAFOGO: kickoff Botafogo–São Paulo passes
const koB = koGatePass({ home: "Botafogo", away: "São Paulo" }, "Brazilian Serie A");
check("kickoff Botafogo–São Paulo passes (both big)", koB === "", "got: " + koB);

// 29. SPORTS AUDIT 2026-11-24: the live 81' goal post rendered "فرانسيسكو
// سواريس" — the upstream scorer string carried the full name of Tiquinho
// Soares (Francisco das Chagas Soares dos Santos) and no variant was in
// PLAYERS_AR, so it fell through to phonetic translit. All variants now map
// to "تيكينيو سواريس" (Sportradar/ESPN/FotMob agree: Tiquinho Soares, 81').
check("pl Francisco Soares -> تيكينيو سواريس", pl("Francisco Soares", "Botafogo") === "تيكينيو سواريس", "got: " + pl("Francisco Soares", "Botafogo"));
check("pl Tiquinho Soares -> تيكينيو سواريس", pl("Tiquinho Soares", "Botafogo") === "تيكينيو سواريس", "got: " + pl("Tiquinho Soares", "Botafogo"));
check("pl Francisco das Chagas Soares dos Santos -> تيكينيو سواريس", pl("Francisco das Chagas Soares dos Santos", "Botafogo") === "تيكينيو سواريس", "got: " + pl("Francisco das Chagas Soares dos Santos", "Botafogo"));
const gS = "GOAL! 81' — Francisco Soares scores for Botafogo. Botafogo 1–1 Sao Paulo. Serie A";
const arS = await toArabic(gS, BRA);
check("Botafogo–Sao Paulo 81' goal posts as تيكينيو سواريس", arS !== null && arS.startsWith("⚽") && arS.includes("تيكينيو سواريس"), "got: " + (arS || "null").slice(0, 120));

// 30. SPORTS AUDIT 2026-11-24: the Santos lineup rendered "ديوغينيس لارا"
// — pl("Diógenes") missed the table and Wikidata matched a wrong
// "Diógenes Lara"; the correct keeper is Diógenes Vinicius da Silva.
check("pl Diógenes -> ديوغينيس", pl("Diógenes", "Santos") === "ديوغينيس", "got: " + pl("Diógenes", "Santos"));
check("pl Diógenes Vinicius da Silva -> ديوغينيس", pl("Diógenes Vinicius da Silva", "Santos") === "ديوغينيس", "got: " + pl("Diógenes Vinicius da Silva", "Santos"));

// 31. SPORTS AUDIT 2026-11-24: "Diego Kaito" — the correct spelling is
// Diego Caito (no K); pin the table entry (the published Arabic "ديغو كايتو"
// was already the correct rendering of "Caito", so this is a pin, not a fix).
check("pl Diego Caito -> دييغو كايتو", pl("Diego Caito", "Santos") === "دييغو كايتو", "got: " + pl("Diego Caito", "Santos"));

// 32. BAHIA (owner 2026-12-04, Momo: "إيه، زيدو" — finished 5th, 60 pts,
// beat Atlético-MG 2–1 in the finale): Bahia–Atlético-MG goal posts.
const gBah = "GOAL! 55' — E. Santos scores for Bahia. Bahia 1–0 Atlético-MG. Serie A";
const arBah = await toArabic(gBah, BRA);
check("Bahia–Atlético-MG goal posts (Bahia big now)", arBah !== null && arBah.startsWith("⚽") && arBah.includes("باهيا") && arBah.includes("أتلتيكو مينيرو"), "got: " + (arBah || "null").slice(0, 80));

// 33. BAHIA: Bahia–Atlético-MG FT posts (the real finale score)
const ftBah = "🏁 FULLTIME — Bahia 2–1 Atlético-MG. Serie A";
const arFtBah = await toArabic(ftBah, BRA);
check("Bahia–Atlético-MG FT posts (Bahia big now)", arFtBah !== null && arFtBah.startsWith("🏁") && arFtBah.includes("باهيا"), "got: " + (arFtBah || "null").slice(0, 60));

// 34. BAHIA: kickoff Bahia–Flamengo passes (both big)
const koBah = koGatePass({ home: "Bahia", away: "Flamengo" }, "Brazilian Serie A");
check("kickoff Bahia–Flamengo passes (both big)", koBah === "", "got: " + koBah);

// 35. BAHIA: Bahia vs a non-big club still blocked (both-big rule unchanged)
const koBah2 = koGatePass({ home: "Bahia", away: "Mirassol" }, "Brazilian Serie A");
check("kickoff Bahia–Mirassol blocked (one big)", koBah2 === "brazil", "got: " + koBah2);
const gBah2 = "GOAL! 30' — E. Santos scores for Bahia. Bahia 1–0 Mirassol. Serie A";
const arBah2 = await toArabic(gBah2, BRA);
check("Bahia–Mirassol goal suppressed (one big)", arBah2 === null, "got: " + (arBah2 || "").slice(0, 60));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
