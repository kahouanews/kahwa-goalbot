// test-wave6-g2-p1-lineup-undefined-jersey-2026-12-03.mjs — Wave 6 G2-P1 (P1):
// an ESPN-roster starter with no jersey rendered the literal text "undefined"
// as the shirt number on the emerald lineup card (and fell back to the raw
// English name, disagreeing with the caption's "99. <Arabic>"). The ESPN arm
// now carries the same `|| 99` the FotMob arm and the caption already had, and
// the render itself can no longer print "undefined" for any source.
// All cases FAIL on pristine main 6eefbd87 and PASS with the fix.
// Run: node test-wave6-g2-p1-lineup-undefined-jersey-2026-12-03.mjs (exit 1 on any FAIL)
import { emeraldLineupLayers } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

const side = (xi) => ({ en: "Test FC", ar: "تست", formation: "4-4-2", coach: "", hcr: null, xi });
const data = (homeXi, awayXi) => ({ lg: "الدوري الإنجليزي", date: "2026-12-03T18:00:00Z", home: side(homeXi), away: side(awayXi) });
const jerseyNums = (layers) => [...layers.join("/").matchAll(/Cairo@google_24_700:(\d+),co_rgb:35E5A0/g)].map((m) => Number(m[1]));

// (A) a jersey-less starter (j: undefined, as the ESPN roster arm used to pass through)
{
  const L = emeraldLineupLayers(data(
    [{ n: "لاعب بلا رقم", j: undefined, pos: "M" }, { n: "لاعب عشرة", j: 10, pos: "F" }],
    [{ n: "لاعب واحد", j: 1, pos: "G" }]));
  const joined = L.join("/");
  ok("(A) no layer renders the literal text 'undefined'", !joined.includes("undefined"), joined.slice(0, 400));
  ok("(A) the jersey-less starter renders 99 (caption convention)", jerseyNums(L).includes(99), JSON.stringify(jerseyNums(L)));
  ok("(A) defined jerseys still render (10 and 1)", jerseyNums(L).includes(10) && jerseyNums(L).includes(1), JSON.stringify(jerseyNums(L)));
}
// (B) pin: a full XI with real jerseys renders exactly those numbers, no 99s
{
  const L = emeraldLineupLayers(data(
    [{ n: "أ", j: 1, pos: "G" }, { n: "ب", j: 4, pos: "D" }, { n: "ج", j: 7, pos: "M" }],
    [{ n: "د", j: 9, pos: "F" }]));
  ok("(B) real jerseys render verbatim, no 99 injected", JSON.stringify(jerseyNums(L).sort((a, b) => a - b)) === JSON.stringify([1, 4, 7, 9]), JSON.stringify(jerseyNums(L)));
}

console.log(`\nwave6-g2-p1: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
