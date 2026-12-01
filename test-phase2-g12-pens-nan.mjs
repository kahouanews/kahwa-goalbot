// test-phase2-g12-pens-nan.mjs — Phase 2 g12 (g49-F01, 2026-12-01).
// toArabic's decided-shootout branch tested `+pens.p1 !== +pens.p2`; a
// non-numeric pens value (a manual typo like p1 "3-1" coerces to NaN, and
// NaN !== NaN is true) selected the branch and rendered a "NaN–NaN"
// shootout headline on a published FT post.
// Fix: the branch requires finite pens values; non-finite pens falls through
// to the plain FT line.
// Run: node test-phase2-g12-pens-nan.mjs (exit 1 on any FAIL)
import { toArabic } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const RAW = "🏁 FULLTIME. Ghana 1–1 Turkey. Amputee World Cup";

{
  const ar = toArabic(RAW, "manual", { pens: { p1: NaN, p2: 4 } });
  ok("NaN pens FT posts (not null)", !!ar, String(ar));
  ok("NaN pens FT never contains NaN", !!ar && !ar.includes("NaN"), String(ar));
  ok("NaN pens FT does not take the shootout branch", !!ar && !ar.includes("بركلات الترجيح"), String(ar));
  ok("NaN pens FT renders the plain FT draw line", !!ar && ar.includes("بالتعادل"), String(ar));
}
{
  const ar = toArabic(RAW, "manual", { pens: { p1: "3-1", p2: 4 } });
  ok("string pens '3-1' (the natural typo) never contains NaN", !!ar && !ar.includes("NaN"), String(ar));
  ok("string pens '3-1' does not take the shootout branch", !!ar && !ar.includes("بركلات الترجيح"), String(ar));
}
{
  const ar = toArabic(RAW, "manual", { pens: { p1: Infinity, p2: 4 } });
  ok("Infinity pens never contains Infinity/NaN", !!ar && !ar.includes("NaN") && !ar.includes("Infinity"), String(ar));
}
{
  const ar = toArabic(RAW, "manual", { pens: { p1: 4, p2: 3 } });
  ok("control: finite decided shootout still renders 4–3", !!ar && ar.includes("بركلات الترجيح 4–3"), String(ar));
}
{
  const ar = toArabic(RAW, "manual", { pens: { p1: 3, p2: 3 } });
  ok("control: undecided shootout still renders the plain FT line", !!ar && !ar.includes("بركلات الترجيح") && ar.includes("بالتعادل"), String(ar));
}

console.log(`\nphase2-g12-pens-nan: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
