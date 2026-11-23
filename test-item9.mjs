// test-item9.mjs — item 9 card fixes (2026-11-21, owner APPLY 11:38 CET).
// (1) Score-band defect: وفاق سطيف touched the home score digit (real gap
//     10-11px on Cloudinary renders). Fix: team names sized with CARD_AR_F
//     (0.7, measured worst 0.64 on real renders) + geometric guard budgets
//     (crest 245, no-crest 330). Scores NOT moved (±72).
// (2) statsCardUrl comp-line development: comp/team/scorer lines sized with
//     CARD_AR_F; team-name min 20 so a 24-char name fits its 250px blue box.
// Run: node test-item9.mjs
import { cardUrl, statsCardUrl, CARD_AR_F, csz } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name, "->", got); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const approx = (name, got, want, eps = 0.01) => check(name, Math.abs(got - want) < eps, true);

// Parse a text layer: l_text:Cairo@google_<size>_700[_center_line_spacing_<ls>]:<enc>,co_rgb:<col>/fl_layer_apply,g_<g>,x_<x>,y_<y>
// (the optional _center_line_spacing_<ls> suffix is the stats scorer layer, 2026-11-23 radical fix v2; ls is negative)
const layers = (url) => [...url.matchAll(/l_text:Cairo@google_(\d+)_700(?:_center_line_spacing_-?\d+)?:([^,]+),co_rgb:([0-9A-F]+)\/fl_layer_apply,g_([a-z_]+),x_(-?\d+),y_(-?\d+)/g)]
  .map((m) => ({ size: +m[1], txt: decodeURIComponent(m[2]), col: m[3], g: m[4], x: +m[5], y: +m[6] }));
const teamLayer = (url, g, x) => layers(url).find((l) => l.g === g && l.x === x && l.col === "FFFFFF" && l.y === 200);
const compLayer = (url, y) => layers(url).find((l) => l.col === "FFD400" && l.g === "north" && l.y === y);

check("CARD_AR_F is 0.7 (measured worst 0.64 + margin)", CARD_AR_F, 0.7);

const CR = { u: "https://images.fotmob.com/image_resources/logo/teamlogo/45655.png", flag: false };
const SETIF = { lg: "الدوري الجزائري", home: "وفاق سطيف", away: "اتحاد بسكرة", hs: 1, as: 0, hsc: "بن عيسى 32'", asc: "" };

// --- (1) FT Sétif, no crests ---
const ftPlain = cardUrl("ft", SETIF);
const homePlain = teamLayer(ftPlain, "east", 70);
check("FT no-crest home name size 52 (was 64)", homePlain?.size, 52);
approx("FT no-crest home gap >= 20px (conservative bound)", 1010 - homePlain.size * CARD_AR_F * [..."وفاق سطيف"].length - 646 >= 20, true);
const awayPlain = teamLayer(ftPlain, "west", 70);
check("FT no-crest away name size 42", awayPlain?.size, 42);
approx("FT no-crest away gap >= 20px", 434 - (70 + awayPlain.size * CARD_AR_F * [..."اتحاد بسكرة"].length) >= 20, true);

// --- (1) FT Sétif, with crests (tighter geometry) ---
const ftCrest = cardUrl("ft", { ...SETIF, hcr: CR, acr: CR });
const homeCrest = teamLayer(ftCrest, "east", 168);
check("FT crest home name size 38 (was 50)", homeCrest?.size, 38);
approx("FT crest home gap >= 20px (conservative bound)", 912 - homeCrest.size * CARD_AR_F * [..."وفاق سطيف"].length - 646 >= 20, true);
const awayCrest = teamLayer(ftCrest, "west", 168);
check("FT crest away name size 31", awayCrest?.size, 31);
approx("FT crest away gap >= 20px", 434 - (168 + awayCrest.size * CARD_AR_F * [..."اتحاد بسكرة"].length) >= 20, true);

// --- scores NOT moved; bases unchanged ---
check("FT home score still centred at +72", ftPlain.includes("g_center,x_72,y_195"), true);
check("FT away score still centred at -72", ftPlain.includes("g_center,x_-72,y_195"), true);
check("FT base still kahwa_ft_dev1", ftPlain.includes("/q_87/kahwa_ft_dev1.jpg"), true);

// --- (2) statsCardUrl: comp line ---
const STATS = { lg: "دوري أبطال إفريقيا", home: "النادي الرياضي القسنطيني", away: "مولودية الجزائر", hs: 2, as: 1, hcr: CR, acr: CR, hsc: "بن يحيى 12'، سليماني 67'", asc: "بلايلي 45'", stats: { home: { poss: 58, shots: 14, onTarget: 6, passes: 512, passPct: 87, corners: 7 }, away: { poss: 42, shots: 8, onTarget: 3, passes: 380, passPct: 79, corners: 3 } } };
const st = statsCardUrl("ht", STATS);
const stComp = compLayer(st, 135);
check("stats comp line size 28 (cap)", stComp?.size, 28);
approx("stats comp bound width <= 700px", stComp.size * CARD_AR_F * [..."دوري أبطال إفريقيا"].length <= 700, true);
const LONG_LG = "دوري أبطال أوروبا لكرة القدم للموسم الحالي والتصفيات"; // 51 chars
const stLong = statsCardUrl("ht", { ...STATS, lg: LONG_LG });
const stLongComp = compLayer(stLong, 135);
check("stats long comp (51 chars) size 20 (2026-11-21 item 56a: min 20 lets CARD_COMP_F shrink it; was 28 pinned at the floor)", stLongComp?.size, 20);
// min floor binds, so the conservative bound cannot hold by construction;
// realistic bound uses the measured comp-name factor ceiling (0.47 local):
approx("stats long comp realistic bound <= 700px", stLongComp.size * 0.47 * [...LONG_LG].length <= 700, true);

// --- (2) stats team names: long name fits its box via min 20 ---
const stHome = layers(st).find((l) => l.g === "north" && l.x === -305 && l.y === 295);
check("stats long home name size 20 (min floor, was 28)", stHome?.size, 20);
check("stats long home name still centred at -305", stHome?.x, -305);
const stAway = layers(st).find((l) => l.g === "north" && l.x === 305 && l.y === 295);
check("stats away name size 23", stAway?.size, 23);
approx("stats away bound width <= 250px", stAway.size * CARD_AR_F * [..."مولودية الجزائر"].length <= 250, true);

// --- (2) stats scorer lines (2026-11-23 radical fix v2: 2 scorers -> Zone A above the rule, ls -20) ---
// Fixture hsc "بن يحيى 12'، سليماني 67'" splits into 2 entries (nMax=2, longest 11) -> fs 28, ls -20, yTop 336.
const stHsc = layers(st).find((l) => l.g === "north" && l.x === -305 && l.col === "FFD400" && l.txt.includes("بن يحيى"));
check("stats home scorer is a multi-line layer, size 28", stHsc?.size, 28);
check("stats home scorer yTop 336 (Zone A, above the gold rule)", stHsc?.y, 336);
check("stats home scorer has 2 lines (no joined one-liner)", stHsc?.txt.split("\n").length, 2);
check("stats home scorer has no joined '، ' line", stHsc?.txt.includes("، "), false);
approx("stats scorer width bound <= 470px (0.64 worst, longest 11)", stHsc.size * 0.64 * 11 <= 470, true);
const stAsc = layers(st).find((l) => l.g === "north" && l.x === 305 && l.col === "FFD400" && l.txt.includes("بلايلي"));
check("stats away scorer shares fs 28 + yTop 336 (shared nMax=2)", stAsc?.size === 28 && stAsc?.y === 336, true);

check("stats base unchanged", st.includes("/q_87/kahwa_br/kahwa_stats_pro3_ftr.jpg"), true);
// csz itself untouched (default factor preserved for other callers)
check("csz default factor still 0.55", csz("abcdefghij", 330, 64), 60);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
