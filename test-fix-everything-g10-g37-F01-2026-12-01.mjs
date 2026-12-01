// test-fix-everything-g10-g37-F01-2026-12-01.mjs — lineup team name reserves the monogram slot.
// Brief: kahwa-goalbot-g37-F01.md. Base: goalbot main 911a0d54.
// With no crest, emCrest still draws the two-letter monogram in the slot — but the
// team-name budget granted the WIDE width (as if the slot were empty), so a long
// Arabic name ran over the monogram. The 96px reserve now applies always.
// Driven through the exported emeraldLineupLayers: the home name layer (y=433) must
// shrink to 27px (not 31px) for a 21-char name, clearing the monogram span (72..112).
// Run: node test-fix-everything-g10-g37-F01-2026-12-01.mjs
import { emeraldLineupLayers } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };
const sizeOf = (layer) => { const m = /google_(\d+)_700/.exec(layer); return m ? +m[1] : null; };

const NAME = "اتحاد العاصمة الرياضي"; // 21 chars
const d = {
  lg: "الدوري",
  home: { en: "CR Belouizdad", ar: NAME, formation: "4-3-3", coach: "مدرب", hcr: null, xi: [] },
  away: { en: "Real Madrid", ar: "ريال مدريد", formation: "4-3-3", coach: "مدرب", hcr: { u: "https://example.com/a.png" }, xi: [] },
  date: "2026-12-01",
};
const L = emeraldLineupLayers(d).map(dec);
// Home name layer: emTR right-anchored at x2-18 = 508 -> x_572, y=433 (H=1350 -> y_-242).
const homeName = L.find((l) => l.includes("x_572") && l.includes("y_-242"));
const homeSize = homeName ? sizeOf(homeName) : null;
check("home name layer found", homeSize !== null, JSON.stringify(L.map((l) => l.slice(0, 70))));
check("21-char name shrinks to 27px with the monogram slot reserved", homeSize === 27, "got size " + homeSize);
if (homeSize !== null) {
  const width = homeSize * 0.64 * [...NAME].length;
  const leftEdge = 508 - width; // right-anchored at x2-18 = 508
  check(`name left edge (${Math.round(leftEdge)}) clears the monogram span (72..112)`, leftEdge > 112, `width=${width.toFixed(0)}`);
}
// Away side has a real crest and a short name: unaffected (renders at full 31px).
const awayName = L.find((l) => l.includes("x_73") && l.includes("y_-242"));
const awaySize = awayName ? sizeOf(awayName) : null;
check("away short name still renders at 31px", awaySize === 31, "got size " + awaySize);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
