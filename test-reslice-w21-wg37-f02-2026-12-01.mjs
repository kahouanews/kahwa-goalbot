// test-reslice-w21-wg37-f02-2026-12-01.mjs — wg37-F02: t2Layers top-run wipe.
// A missing note on the leader (or a gap row) used to wipe every zone below
// it, in t2Layers AND in the mirroring endroundZonesFromNotes.
// Patched behaviour asserted: first contiguous non-relegation run (any
// length, from the first noted row) + later runs >= 2 + bottom relegation
// run are kept; isolated singletons below the first run stay ignored.
// (A)/(C) FAIL on pristine, PASS patched; (B)/(D) pins pass on both.
// Run: node test-reslice-w21-wg37-f02-2026-12-01.mjs (exit 1 on any FAIL)
import { t2Layers, endroundZonesFromNotes } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };

const C = { key: "eng.1", uefa: false, ar: "الدوري الإنجليزي", lg: "eng.1" };
const row = (i, note) => ({ id: String(i + 1), ar: "ليفربول", rank: i + 1, P: 9, W: 6, D: 2, L: 1, GF: 10, GA: 5, GD: 5, PTS: 20, note, logo: "" });
const T = (notes) => ({ rows: notes.map((n, i) => row(i, n)), n: 9 });
const bars = (IL) => IL.filter((s) => s.includes("x_1032,")).length; // zone-bar rects sit at T2_LAY.zbar[0] = 1032
const CL = "Champions League", EL = "Europa League", REL = "Relegation";

// (A) leader un-noted: patched keeps UCL(3) + UEL(1) + REL(2) = 3 bars; pristine keeps only REL = 1
{
  const IL = t2Layers(C, T(["", CL, CL, CL, EL, "", "", "", REL, REL]), "round");
  check("(A) t2Layers leader un-noted -> 3 zone bars", bars(IL) === 3, "bars=" + bars(IL));
  const z = endroundZonesFromNotes(["", CL, CL, CL, EL, "", "", "", REL, REL].map((n) => ({ note: n })), false);
  check("(A) endroundZonesFromNotes leader un-noted -> 3 zones [2-4,5-5,9-10]",
    z.length === 3 && z[0].start === 2 && z[0].end === 4 && z[1].start === 5 && z[1].end === 5 && z[2].start === 9 && z[2].end === 10,
    JSON.stringify(z));
}
// (B) control: leader noted — unchanged on both
{
  const IL = t2Layers(C, T([CL, CL, CL, EL, "", "", "", "", "", ""]), "round");
  check("(B) t2Layers leader noted -> 2 zone bars (unchanged)", bars(IL) === 2, "bars=" + bars(IL));
  const z = endroundZonesFromNotes([CL, CL, CL, EL, "", "", "", "", "", ""].map((n) => ({ note: n })), false);
  check("(B) endroundZonesFromNotes leader noted -> 2 zones", z.length === 2 && z[0].start === 1 && z[0].end === 3 && z[1].start === 4 && z[1].end === 4, JSON.stringify(z));
}
// (C) gap case: noted, noted, gap, noted, noted — both runs >= 2 are kept
{
  const IL = t2Layers(C, T([CL, CL, "", CL, CL, "", "", "", "", ""]), "round");
  check("(C) t2Layers gap case -> 2 zone bars", bars(IL) === 2, "bars=" + bars(IL));
  const z = endroundZonesFromNotes([CL, CL, "", CL, CL, "", "", "", "", ""].map((n) => ({ note: n })), false);
  check("(C) endroundZonesFromNotes gap case -> 2 zones [1-2,4-5]",
    z.length === 2 && z[0].start === 1 && z[0].end === 2 && z[1].start === 4 && z[1].end === 5, JSON.stringify(z));
}
// (D) pin: isolated singleton below the first run is still wiped
{
  const IL = t2Layers(C, T([CL, CL, "", CL, "", "", "", "", "", ""]), "round");
  check("(D) t2Layers isolated singleton -> 1 zone bar (still ignored)", bars(IL) === 1, "bars=" + bars(IL));
  const z = endroundZonesFromNotes([CL, CL, "", CL, "", "", "", "", "", ""].map((n) => ({ note: n })), false);
  check("(D) endroundZonesFromNotes isolated singleton -> 1 zone", z.length === 1 && z[0].start === 1 && z[0].end === 2, JSON.stringify(z));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
