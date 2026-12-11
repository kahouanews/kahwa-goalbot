// Emerald card swap (2026-11-24) — Stage 3 tests.
// Covers: (a) emerald URL structure per template, (b) CARD_TEMPLATE=legacy
// restores the exact legacy cardUrl/statsCardUrl output, (c) a forced emerald
// failure produces NO legacy card URL, (d) lineups layer count + chunking,
// (e) statistics fill-bar overlay. No network: every check below is pure
// URL building except the guard-log capture (in-memory STATE stub).
import { emeraldCardUrl, emeraldStatsCardUrl, emeraldFixtureCard, emeraldLineupLayers, emeraldLineupsUrl, cardImageFor, cardUrl, statsCardUrl, xurlSplit, toArabic, getCard, guardFlush, EMERALD_ON } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };
const LEGACY_BASES = ["kahwa_ft_dev1", "kahwa_br/kahwa_ht", "kahwa_br/kahwa_red", "kahwa_stats_pro3", "/kahwa_goal.", "/kahwa_ko.", "/kahwa_ht.", "/kahwa_red.", "/kahwa_ft.", "/kahwa_lineup."];

// ---- shared fixtures (trial data: Santos 0-2 Gremio, Amuzu 14', red 50') ----
const card = {
  home: "سانتوس", away: "غريميو", hs: "0", as: "2",
  sub: "فرانسيس أموزو (غريميو) في الدقيقة 14",
  lg: "الدوري البرازيلي", homeEn: "Santos", awayEn: "Gremio", lgEn: "Serie A",
  goal: { min: "14", player: "فرانسيس أموزو", team: "غريميو", teamEn: "Gremio", side: "right", own: false },
  red: { min: "50'", player: "اسم اللاعب", team: "المغرب", teamEn: "Morocco", reason: "طرد مباشر" },
  hcr: { u: "https://example.com/crest-santos.png" }, acr: { u: "https://example.com/crest-gremio.png" },
  stats: { home: { poss: "58", shots: "14", onTarget: "5", passes: "400", passPct: "82", corners: "6" }, away: { poss: "42", shots: "9", onTarget: "3", passes: "300", passPct: "75", corners: "2" } },
};
const noStats = { ...card }; delete noStats.stats;
const noCrests = { ...card }; delete noCrests.hcr; delete noCrests.acr;

// ---- (a) emerald URL structure per template ----
const EM_BASE = { goal: "kahwa_emerald_goal", ht: "kahwa_emerald_halftime", red: "kahwa_emerald_redcard", ko: "kahwa_emerald_kickoff", ft: "kahwa_emerald_fulltime" };
for (const [kind, base] of Object.entries(EM_BASE)) {
  const u = emeraldCardUrl(kind, card);
  check(`(a) ${kind}: emerald base ${base}`, u.includes(`/w_1080/`) && u.includes(`/${base}.jpg`), u.slice(0, 120));
  check(`(a) ${kind}: no legacy base string`, !LEGACY_BASES.some((b) => u.includes(b)), u.slice(0, 200));
}
const uGoal = emeraldCardUrl("goal", card);
check("(a) goal: minute layer 166 (digits only, apostrophe stripped)", uGoal.includes("l_text:Cairo@google_166_700:14"), uGoal.slice(0, 400));
const fetchUrls = (u) => [...u.matchAll(/l_fetch:([^,\/]+)/g)].map((m) => { try { return Buffer.from(m[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"); } catch { return ""; } });
check("(a) goal: scorer-side (right) emblem is Gremio, scorestrip has both crests", fetchUrls(uGoal).includes("https://example.com/crest-gremio.png") && fetchUrls(uGoal).includes("https://example.com/crest-santos.png") && (uGoal.match(/l_fetch:/g) || []).length === 3, JSON.stringify(fetchUrls(uGoal)));
check("(a) goal: player + team layers present", dec(uGoal).includes("فرانسيس أموزو") && dec(uGoal).includes("غريميو"), dec(uGoal).slice(0, 400));
check("(a) goal: scorestrip scores 0 - 2 present", dec(uGoal).includes("0") && uGoal.includes("l_text:Cairo@google_66_700:2"), uGoal.slice(0, 600));
const uHt = emeraldCardUrl("ht", card);
check("(a) ht: score layer '0 - 2' at 150", dec(uHt).includes("0 - 2") && uHt.includes("l_text:Cairo@google_150_700:0%20-%202"), uHt.slice(0, 400));
const uRed = emeraldCardUrl("red", card);
check("(a) red: minute kept WITH apostrophe (50')", dec(uRed).includes("50'"), dec(uRed).slice(0, 400));
check("(a) red: reason layer present", dec(uRed).includes("طرد مباشر"), dec(uRed).slice(0, 400));
const uKo = emeraldCardUrl("ko", card);
check("(a) ko: score layer '0 - 2' at 144", dec(uKo).includes("0 - 2") && uKo.includes("l_text:Cairo@google_144_700:0%20-%202"), uKo.slice(0, 400));
const uFt = emeraldCardUrl("ft", card);
check("(a) ft: status + footer layers present", dec(uFt).includes("نهاية المباراة") && dec(uFt).includes("أخبار الكرة لحظة بلحظة"), dec(uFt).slice(0, 400));
check("(a) ft: status at full 137 weight 900 (constant string, unshrunk — 0.64 factor gave 104; kit 950, Cloudinary caps at 900)", uFt.includes("Cairo@google_137_900:") && dec(uFt).includes("نهاية المباراة"), uFt.slice(0, 400));
check("(a) ft: footer at full 34 weight 800 (constant string, unshrunk; kit 800)", uFt.includes("Cairo@google_34_800:") && dec(uFt).includes("أخبار الكرة لحظة بلحظة"), uFt.slice(0, 400));
check("(a) ft: no portrait/CAF layers (no slot in kit)", !uFt.includes("t2_px") && !uFt.includes("kahwa_caf_emblem") && !uFt.includes("cxl_caf"), uFt.slice(0, 400));
// sub-parse fallback (card built without CARD.goal/CARD.red)
const subOnly = { ...noStats }; delete subOnly.goal; delete subOnly.red;
check("(a) goal: sub-parse fallback finds minute/player/team", dec(emeraldCardUrl("goal", subOnly)).includes("فرانسيس أموزو"), dec(emeraldCardUrl("goal", subOnly)).slice(0, 300));
check("(a) red: sub-parse fallback re-adds the apostrophe (14' from the goal sub)", dec(emeraldCardUrl("red", subOnly)).includes("14'"), dec(emeraldCardUrl("red", subOnly)).slice(0, 300));
// toArabic wires the structured fields
toArabic("GOAL! 90' — Olwan scores for Jordan. Jordan 2–0 Australia. Friendlies", "afc");
check("(a) toArabic goal: CARD.goal side=left (Jordan home), min=90", getCard() && getCard().goal && getCard().goal.side === "left" && getCard().goal.min === "90" && !!getCard().goal.player, JSON.stringify(getCard() && getCard().goal));
toArabic("🟥 Red Card 51' — A. Lajami (Saudi Arabia). Saudi Arabia 1–2 Uzbekistan. Friendlies", "afc");
check("(a) toArabic red: CARD.red min=51' + reason", getCard() && getCard().red && getCard().red.min === "51'" && getCard().red.reason === "طرد مباشر", JSON.stringify(getCard() && getCard().red));

// ---- (e) statistics fill bar ----
const uStats = emeraldStatsCardUrl("ft", card);
check("(e) stats: emerald statistics base", uStats.includes("/kahwa_emerald_statistics.jpg"), uStats.slice(0, 120));
check("(e) stats: fill bar 58% -> w_325 h_7 (560*58/100)", uStats.includes("l_kahwa_emerald_accent,w_325,h_7"), uStats.slice(0, 900));
check("(e) stats: fill bar shots 14v9 -> w_341 h_7", uStats.includes("l_kahwa_emerald_accent,w_341,h_7"), uStats.slice(0, 900));
check("(e) stats: exactly 4 fill bars (one per row)", (uStats.match(/l_kahwa_emerald_accent/g) || []).length === 4, uStats.slice(0, 900));
check("(e) stats: labels + values present", dec(uStats).includes("الاستحواذ") && dec(uStats).includes("58%") && dec(uStats).includes("الركنيات"), dec(uStats).slice(0, 500));
check("(e) stats: no legacy base string", !LEGACY_BASES.some((b) => uStats.includes(b)), uStats.slice(0, 200));

// ---- fixture (unwired template — renderer built, no live caller) ----
const uFx = emeraldFixtureCard({ home: "النصر", away: "القادسية", lg: "الدوري السعودي", fixtureUtc: "2026-12-04T15:30:00+00:00" });
check("(a) fixture: emerald base + GMT big time 15:30", uFx.includes("/kahwa_emerald_fixture.jpg") && dec(uFx).includes("15:30"), uFx.slice(0, 200));
check("(a) fixture: KSA 18:30 + Algeria 16:30 bottom times", dec(uFx).includes("18:30") && dec(uFx).includes("16:30"), dec(uFx).slice(0, 600));
check("(a) fixture: no legacy base string", !LEGACY_BASES.some((b) => uFx.includes(b)), uFx.slice(0, 200));

// ---- (d) lineups layer count + chunking ----
const mkXi = (names, poss) => names.map((n, i) => ({ n, j: [1, 14, 23, 42, 6, 8, 11, 15, 7, 10, 9][i], pos: poss[i] }));
const luData = { lg: "الدوري البرازيلي", date: "2026-11-24T18:00:00+00:00",
  home: { en: "Santos", ar: "سانتوس", formation: "4-2-3-1", coach: "كوكا", hcr: { u: "https://example.com/crest-santos.png" }, xi: mkXi(["ديوغينيس لارا", "لوان بيريس", "رودينيي مارسيلو", "جواو ألينكار", "آرثر", "جابرييل بونتيمبو", "فيليبي كوتينيو", "ويليان أراو", "إيفرتون", "نيمار", "غابرييل باربوسا"], ["G", "D", "D", "D", "D", "M", "M", "M", "M", "M", "F"]) },
  away: { en: "Gremio", ar: "غريميو", formation: "4-2-3-1", coach: "مانو مينيزيس", hcr: { u: "https://example.com/crest-gremio.png" }, xi: mkXi(["مارسيلو غروهي", "جواو بيدرو", "كانمان", "جيرسون", "كايو", "فيلا سانتي", "كريستالدو", "إيدينيلسون", "سوتيلدو", "أموزو", "برايثوايت"], ["G", "D", "D", "D", "D", "M", "M", "M", "M", "M", "F"]) } };
const luLayers = emeraldLineupLayers(luData);
check("(d) lineups: 67 layers (65 text + 2 crests)", luLayers.length === 67, "got " + luLayers.length);
const luChunks = xurlSplit(luLayers);
check("(d) lineups: splits into 2 xurlBig chunks", luChunks.length === 2, "got " + luChunks.length);
check("(d) lineups: every chunk URL < 5800 chars", luChunks.every((ch) => ("https://res.cloudinary.com/l7scqr2u/image/upload/w_1080/" + ch.join("/") + "/q_86/kahwa_emerald_lineups.jpg").length < 5800), luChunks.map((ch) => ch.join("/").length).join(","));
check("(d) lineups: mm -> g_center (comp y=-485 on 1350 canvas)", luLayers.some((l) => l.includes("g_center,x_0,y_-485")), luLayers[0]);
check("(d) lineups: rm -> g_east (left-team player name right edge 452 -> x_628)", luLayers.some((l) => l.includes("g_east,x_628")), luLayers.filter((l) => l.includes("g_east")).slice(0, 3).join(" | "));
check("(d) lineups: 4 group labels per side (8 total)", luLayers.filter((l) => dec(l).includes("حراسة") || dec(l).includes("دفاع") || dec(l).includes("وسط") || dec(l).includes("هجوم")).length === 8, "got " + luLayers.filter((l) => dec(l).includes("حراسة")).length);
const luNoCrest = emeraldLineupLayers({ ...luData, home: { ...luData.home, hcr: null }, away: { ...luData.away, hcr: null } });
check("(d) lineups: 67 layers without crests (65 text + 2 monograms)", luNoCrest.length === 67, "got " + luNoCrest.length); // 2026-11-28 (cards radical fix #8): a missing crest no longer drops its layer — it renders a monogram instead, so the crestless count is 67 (65 + 2 monograms), the same as the crested count
check("(d) lineups: crestless sides get monograms (SA + GR)", luNoCrest.some((l) => l.includes(":SA,co_rgb:F2FBF7")) && luNoCrest.some((l) => l.includes(":GR,co_rgb:F2FBF7")), luNoCrest.filter((l) => l.includes("co_rgb:F2FBF7")).join(" | "));
const luNums = [...luLayers.join("/").matchAll(/Cairo@google_24_700:(\d+),co_rgb:35E5A0/g)].map((m) => Number(m[1]));
check("(d) lineups: within-group order kept (trial defence 14,23,42,6 — NOT jersey-sorted)", JSON.stringify(luNums.slice(0, 11)) === JSON.stringify([1, 14, 23, 42, 6, 8, 11, 15, 7, 10, 9]), luNums.join(","));

// ---- (b) CARD_TEMPLATE=legacy restores legacy for all templates ----
const envLegacy = { CARD_TEMPLATE: "legacy" };
for (const kind of ["goal", "ht", "red", "ko", "ft"]) {
  const got = await cardImageFor(envLegacy, kind, noStats, "test", true, null, "");
  check(`(b) legacy ${kind}: URL equals cardUrl output`, got === cardUrl(kind, noStats), String(got).slice(0, 120) + " vs " + cardUrl(kind, noStats).slice(0, 120));
}
for (const kind of ["ht", "ft"]) {
  const got = await cardImageFor(envLegacy, kind, card, "test", true, statsCardUrl(kind, card), "");
  check(`(b) legacy ${kind}+stats: URL equals statsCardUrl output`, got === statsCardUrl(kind, card), String(got).slice(0, 120));
}
check("(b) EMERALD_ON: unset env -> emerald, legacy env -> legacy", EMERALD_ON({}) === true && EMERALD_ON({ CARD_TEMPLATE: "legacy" }) === false && EMERALD_ON({ CARD_TEMPLATE: "emerald" }) === true);
const emDry = await cardImageFor({}, "goal", noStats, "test", true, null, "");
check("(b) emerald default (unset var): goal URL is emerald, not legacy", emDry.includes("kahwa_emerald_goal") && !LEGACY_BASES.some((b) => emDry.includes(b)), emDry.slice(0, 150));

// ---- (c) forced emerald failure produces NO legacy card URL ----
check("(c) emeraldCardUrl unknown kind throws", (() => { try { emeraldCardUrl("bogus", card); return false; } catch { return true; } })());
const bogus = emeraldCardUrl("goal", card, { base: "kahwa_emerald_NONEXISTENT" });
check("(c) broken-base injection: URL carries the bogus base, no legacy string", bogus.includes("kahwa_emerald_NONEXISTENT") && !LEGACY_BASES.some((b) => bogus.includes(b)), bogus.slice(0, 150));
// capture the guard log via a STATE stub, then force failures through cardImageFor
const flushed = [];
const fakeEnv = { CARD_TEMPLATE: "emerald", STATE: { get: async () => "[]", putBatched: async (k, v) => { flushed.push([k, v]); } } };
await guardFlush(fakeEnv); flushed.length = 0; // clear any buffer from earlier checks
const penOut = await cardImageFor(fakeEnv, "pen", noStats, "test", true, null, "caption");
check("(c) pen kind (BL-04E Q6 pen slot): dry returns kahwa_emerald_pen URL", typeof penOut === "string" && penOut.includes("kahwa_emerald_pen"), JSON.stringify(penOut));
const noScorer = { home: "سانتوس", away: "غريميو", hs: "0", as: "1", lg: "الدوري البرازيلي", sub: "الدوري البرازيلي" };
const goalFail = await cardImageFor(fakeEnv, "goal", noScorer, "test", true, null, "caption");
check("(c) goal without scorer/minute: text-only '' returned, no legacy URL", goalFail === "", JSON.stringify(goalFail));
await guardFlush(fakeEnv);
const logged = flushed.flatMap(([, v]) => { try { return JSON.parse(v); } catch { return []; } });
check("(c) guard log carries emerald_card_fail (loud fail)", logged.some((l) => l.what === "emerald_card_fail"), JSON.stringify(logged).slice(0, 300));
check("(c) guard log carries NO legacy fallback entry", !logged.some((l) => /legacy|crest_card_fail/.test(l.what || "")), JSON.stringify(logged).slice(0, 300));

console.log(`\nEMERALD-SWAP: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
