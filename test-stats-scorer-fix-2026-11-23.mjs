// test-stats-scorer-fix-2026-11-23.mjs — stats card scorer radical fix, DESIGN v2
// (Momo's order 23 Nov 2026: "شوف حل جذري بعد بحث عميق وطبقه").
// The defect: the joined one-line scorer string overflowed its half-width and Cloudinary
// expanded the canvas (+245px, white strip, stats ~120px off their baked cells) on any
// 2+-scorer game (Liverpool 4–0 Man Utd, real render). v1 (multi-line, ls -4, block growing
// up from y448) FAILED on real renders: the true line pitch is 1.75*fs, not 0.9*fs (the
// round-2 plain-card pitch measurement was wrong — the stats-exp1/exp2.jpg experiment proves
// BOTH layer formats pitch 49px at fs 28 and 38px at fs 22; the pitch is a Cairo font
// property, natural line height ~= 1.89*fs). v1's 4-line block ran y334-507: line 2 struck
// through by the gold rule, line 4 inside the first stats row.
// v2 (this file): the pitch is CHOSEN via a dynamic line_spacing (ls = -round(0.7*fs) ->
// pitch ~= 1.19*fs) and the block is placed where it fits:
//   nMax <= 1: the OLD single line at y416, untouched (it never broke the canvas).
//   nMax == 2: Zone A, above the gold rule (y336-403), fs 28, yTop 336.
//   nMax >= 3: Zone C, below the stats table (y900-1018), bottom-aligned at 1008.
// Plus the two-digit score/dash shrink (84px). See STATS-SCORER-RADICAL-FIX-2026-11-23.md.
// Run: node test-stats-scorer-fix-2026-11-23.mjs
import { statsCardUrl, statsScorerLayout, cardUrl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name, "->", JSON.stringify(got)); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const approx = (name, got, want, eps = 0.01) => check(name, Math.abs(got - want) < eps, true);

// Parse a text layer incl. the scorer suffix: l_text:Cairo@google_<size>_700[_center_line_spacing_<ls>]:<enc>,co_rgb:<col>/fl_layer_apply,g_<g>,x_<x>,y_<y>
const layers = (url) => [...url.matchAll(/l_text:Cairo@google_(\d+)_700(?:_center_line_spacing_-?\d+)?:([^,]+),co_rgb:([0-9A-F]+)\/fl_layer_apply,g_([a-z_]+),x_(-?\d+),y_(-?\d+)/g)]
  .map((m) => ({ size: +m[1], txt: decodeURIComponent(m[2]), col: m[3], g: m[4], x: +m[5], y: +m[6] }));
const scorerLayer = (url, x) => layers(url).find((l) => l.col === "FFD400" && l.g === "north" && l.x === x && l.txt.includes("'"));
const scoreLayers = (url) => layers(url).filter((l) => l.col === "FFD400" && l.g === "center" && Math.abs(l.x) === 72);
const dashLayer = (url) => layers(url).find((l) => l.col === "FFFFFF" && l.g === "center" && l.x === 0);

const CR = { u: "https://images.fotmob.com/image_resources/logo/teamlogo/364.png", flag: false };
const STATS6 = { home: { poss: 64, shots: 28, onTarget: 11, passes: 575, passPct: 90, corners: 15 }, away: { poss: 36, shots: 10, onTarget: 3, passes: 327, passPct: 80, corners: 5 } };
const base = (o) => ({ lg: "الدوري الإنجليزي", home: "ليفربول", away: "مانشستر يونايتد", hs: 4, as: 0, hcr: CR, acr: CR, stats: STATS6, ...o });

// --- (1) The exact defect case: Liverpool 4–0 Man Utd, 4 home scorers, ~76-char joined line ---
const LIV = ["دومينيك سوبوسلاي 10'", "فلوريان فيرتز 13'", "ريو نغوموها 66'", "فيكتور مونيوز 82'"];
console.log("== (1) Liverpool 4-0 — the exact defect case ==");
const livCard = base({ hsc: LIV.join("\n"), asc: "" });
const livUrl = statsCardUrl("ft", livCard);
const livLay = statsScorerLayout(livCard.hsc, livCard.asc);
check("layout zone=C (below the table)", livLay.zone, "C");
check("layout nMax=4", livLay.nMax, 4);
check("layout longest=20", livLay.longest, 20);
check("layout fs=23 (vertical cap floor(106/4.52))", livLay.fs, 23);
check("layout ls=-16 (dynamic -round(0.7*23))", livLay.ls, -16);
check("layout yTopHome=904 (bottom-aligned at 1008)", livLay.yTopHome, 904);
const livSc = scorerLayer(livUrl, -305);
check("scorer layer size 23", livSc?.size, 23);
check("scorer layer yTop 904", livSc?.y, 904);
check("scorer layer has 4 lines", livSc?.txt.split("\n").length, 4);
check("scorer layer has no joined '، ' line", livSc?.txt.includes("، "), false);
check("scorer layer carries all 4 scorers", ["سوبوسلاي", "فيرتز", "نغوموها", "مونيوز"].every((n) => livSc?.txt.includes(n)), true);
approx("scorer width bound <= 470px (0.64 worst)", livSc.size * 0.64 * livLay.longest <= 470, true);
check("no old single-line scorer layer at y416", layers(livUrl).some((l) => l.y === 416), false);
check("canvas-safe: URL has no 959px joined scorer string", livUrl.includes(encodeURIComponent("سوبوسلاي 10'،")), false);
check("no away scorer layer (away scored none)", scorerLayer(livUrl, 305), undefined);

// --- (2) Two scorers (39-char joined line -> +21px canvas before the fix) ---
console.log("== (2) two scorers ==");
const twoCard = base({ hs: 2, as: 1, hsc: "دومينيك سوبوسلاي 10'\nفلوريان فيرتز 13'", asc: "برونو فيرنانديز 55'" });
const twoUrl = statsCardUrl("ft", twoCard);
const twoLay = statsScorerLayout(twoCard.hsc, twoCard.asc);
check("layout zone=A (above the gold rule)", twoLay.zone, "A");
check("layout nMax=2", twoLay.nMax, 2);
check("layout fs=28", twoLay.fs, 28);
check("layout ls=-20", twoLay.ls, -20);
check("layout yTop=336", twoLay.yTopHome, 336);
check("home scorer layer has 2 lines", scorerLayer(twoUrl, -305)?.txt.split("\n").length, 2);
check("away scorer layer has 1 line, same yTop", scorerLayer(twoUrl, 305)?.txt.split("\n").length === 1 && scorerLayer(twoUrl, 305)?.y === 336, true);

// --- (3) Long names, 3 scorers (horizontal cap binds) ---
console.log("== (3) long names, 3 scorers ==");
const longCard = base({ hs: 3, as: 0, hsc: "عبد القادر بدران بن سليمان 23'\nمحمد عبد المنعم شريف 45'\nأحمد سيد زيزو عبد الله 78'" });
const longLay = statsScorerLayout(longCard.hsc, longCard.asc);
check("layout zone=C", longLay.zone, "C");
check("layout nMax=3", longLay.nMax, 3);
check("layout longest=30", longLay.longest, 30);
check("layout fs=22 (horizontal cap floor(470/(0.7*30)))", longLay.fs, 22);
check("layout ls=-15", longLay.ls, -15);
check("layout yTopHome=935", longLay.yTopHome, 935);
approx("long-name width bound <= 470px", longLay.fs * 0.64 * longLay.longest <= 470, true);
const longSc = scorerLayer(statsCardUrl("ft", longCard), -305);
check("long-name layer has 3 lines", longSc?.txt.split("\n").length, 3);
check("long-name layer fs=22 yTop=935", longSc?.size === 22 && longSc?.y === 935, true);

// --- (4) One scorer: the OLD single line, byte-identical to today ---
console.log("== (4) one scorer ==");
const oneLay = statsScorerLayout("بن عيسى 32'", "");
check("layout zone=single", oneLay.zone, "single");
check("layout nMax=1", oneLay.nMax, 1);
const oneUrl = statsCardUrl("ft", base({ hs: 1, as: 0, hsc: "بن عيسى 32'", asc: "" }));
const oneSc = scorerLayer(oneUrl, -305);
check("one-scorer layer is the old single line at y416", oneSc?.y, 416);
check("one-scorer layer is 1 line (no line_spacing suffix)", oneSc?.txt.split("\n").length, 1);
check("one-scorer layer size 30 (old csz max for a short line)", oneSc?.size, 30);

// --- (5) No scorers: no scorer layer at all ---
console.log("== (5) no scorers ==");
check("layout null when no scorers", statsScorerLayout("", ""), null);
check("URL has no scorer layer when no scorers", scorerLayer(statsCardUrl("ft", base({ hsc: "", asc: "" })), -305), undefined);

// --- (6) Two-digit scores: 10-2 shrinks scores AND dash to 84; 4-0 stays 140 ---
console.log("== (6) two-digit scores ==");
const tdUrl = statsCardUrl("ft", base({ hs: 10, as: 2, hsc: "", asc: "" }));
check("two-digit home score size 84", scoreLayers(tdUrl).find((l) => l.x === -72)?.size, 84);
check("two-digit away score size 84", scoreLayers(tdUrl).find((l) => l.x === 72)?.size, 84);
check("two-digit dash size 84 (scales with the digits)", dashLayer(tdUrl)?.size, 84);
const sdUrl = statsCardUrl("ft", base({ hs: 4, as: 0, hsc: "", asc: "" }));
check("single-digit home score size 140", scoreLayers(sdUrl).find((l) => l.x === -72)?.size, 140);
check("single-digit dash size 140", dashLayer(sdUrl)?.size, 140);

// --- (7) Extreme guards: >7 entries, >40-char entry ---
console.log("== (7) extreme guards ==");
const many = Array.from({ length: 12 }, (_, i) => `لاعب ${i + 1} ${10 + i}'`).join("\n");
const manyLay = statsScorerLayout(many, "");
check("12 entries capped to nMax=7", manyLay.nMax, 7);
check("12th entry folded into '+5' on the 7th line", manyLay.home.split("\n")[6].includes("…+5"), true);
check("7-line block fs=13 (Zone C vertical cap)", manyLay.fs, 13);
const longEntryLay = statsScorerLayout("س".repeat(45) + " 10'\nلاعب 2 20'", "");
check("45-char entry truncated to 40 + '…' (41 code points)", [...longEntryLay.home.split("\n")[0]].length, 41);
check("truncated entry width bound holds", longEntryLay.fs * 0.64 * 41 <= 470, true);

// --- (8) Invariant sweep v2: every nMax x longest the formula can produce ---
// True pitch model (measured on real renders, stats-exp1/exp2.jpg): box pitch = 1.89*fs + ls,
// ls = -round(0.7*fs) -> pitch ~= 1.19*fs; ink height ~= 0.95*fs; ink top ~= box top;
// worst case +4px (per-line glyph-height variation). Zone A: ink [336, 403]. Zone C: ink [900, 1014].
console.log("== (8) invariant sweep v2: nMax=1..7 x longest=10/20/30/40 ==");
let sweepFail = 0;
for (let nMax = 1; nMax <= 7; nMax++) {
  for (const L of [10, 20, 30, 40]) {
    const entries = Array.from({ length: nMax }, () => "س".repeat(L - 4) + " 10'").join("\n");
    const lay = statsScorerLayout(entries, "");
    if (nMax === 1) {
      if (lay.zone !== "single") { sweepFail++; console.log(`  FAIL sweep nMax=1 L=${L}: zone ${lay.zone}`); }
      continue;
    }
    const width = 0.64 * L * lay.fs;
    let inkTop, inkBottom;
    if (lay.zone === "A") {
      inkTop = lay.yTopHome;
      inkBottom = lay.yTopHome + 1.19 * lay.fs + 4 + 0.95 * lay.fs; // worst case: pitch + variation + ink
      if (!(width <= 470 && inkTop >= 336 && inkBottom <= 403)) {
        sweepFail++;
        console.log(`  FAIL sweep A nMax=${nMax} L=${L} fs=${lay.fs} yTop=${lay.yTopHome} width~${width.toFixed(0)} inkTop~${inkTop.toFixed(1)} inkBottom~${inkBottom.toFixed(1)}`);
      }
    } else {
      inkTop = lay.yTopHome;
      inkBottom = lay.yTopHome + (nMax - 1) * 1.19 * lay.fs + 4 + 0.95 * lay.fs;
      if (!(width <= 470 && inkTop >= 900 && inkBottom <= 1014)) {
        sweepFail++;
        console.log(`  FAIL sweep C nMax=${nMax} L=${L} fs=${lay.fs} yTop=${lay.yTopHome} width~${width.toFixed(0)} inkTop~${inkTop.toFixed(1)} inkBottom~${inkBottom.toFixed(1)}`);
      }
    }
  }
}
check("invariant sweep: 28/28 (nMax, longest) combos inside their zone", sweepFail, 0);

// --- (9) HT card uses the same layout; plain FT card untouched ---
console.log("== (9) HT + plain FT untouched ==");
const htUrl = statsCardUrl("ht", livCard);
check("HT scorer layer fs=23 yTop=904 (same as FT)", scorerLayer(htUrl, -305)?.size === 23 && scorerLayer(htUrl, -305)?.y === 904, true);
const ftPlain = cardUrl("ft", { lg: "الدوري الإنجليزي", home: "ليفربول", away: "مانشستر يونايتد", hs: 4, as: 0, hsc: LIV.join("\n"), asc: "" });
check("plain FT scorer block still anchors y845 (untouched)", ftPlain.includes("y_845"), true);
check("plain FT still uses line_spacing multi-line scorers", ftPlain.includes("line_spacing_-4"), true);
check("stats card base unchanged", livUrl.includes("/q_87/kahwa_br/kahwa_stats_pro3_ftr.jpg"), true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
