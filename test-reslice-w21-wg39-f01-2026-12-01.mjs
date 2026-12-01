// test-reslice-w21-wg39-f01-2026-12-01.mjs — wg39-F01: CX_SAUDI's lookahead
// scanned the whole "winner + loser" string, so a Saudi winner was missed
// whenever the LOSER carried an excluded city ("Al Hilal Al Ahli Tripoli").
// Patched: test each finalist separately, and the exclusion list gains
// Khartoum/Sanaa/Dubai/Hudaydah. CX_SAUDI is exported as the test hook
// (it was unexported before, so on pristine every check below FAILs).
// Run: node test-reslice-w21-wg39-f01-2026-12-01.mjs (exit 1 on any FAIL)
import * as W from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const CX_SAUDI = W.CX_SAUDI;
check("CX_SAUDI is exported", !!CX_SAUDI, typeof CX_SAUDI);

// (A) Saudi winner + loser carrying an excluded city: per-team test fires, combined test does not
{
  const W1 = "Al Hilal", L1 = "Al Ahli Tripoli";
  check("(A) per-team gate fires for Al Hilal vs Al Ahli Tripoli",
    !!CX_SAUDI && (CX_SAUDI.test(W1) || CX_SAUDI.test(L1)) === true, "per-team=" + (CX_SAUDI && (CX_SAUDI.test(W1) || CX_SAUDI.test(L1))));
  check("(A) combined string still misses it (the original bug shape)",
    !!CX_SAUDI && CX_SAUDI.test(W1 + " " + L1) === false, "combined=" + (CX_SAUDI && CX_SAUDI.test(W1 + " " + L1)));
}
// (B) same with Omdurman
{
  const W2 = "Al Nassr", L2 = "Al Hilal Omdurman";
  check("(B) per-team gate fires for Al Nassr vs Al Hilal Omdurman",
    !!CX_SAUDI && (CX_SAUDI.test(W2) || CX_SAUDI.test(L2)) === true, "per-team=" + (CX_SAUDI && (CX_SAUDI.test(W2) || CX_SAUDI.test(L2))));
  check("(B) combined string still misses it",
    !!CX_SAUDI && CX_SAUDI.test(W2 + " " + L2) === false, "combined=" + (CX_SAUDI && CX_SAUDI.test(W2 + " " + L2)));
}
// (C) pins: single-team behaviour is unchanged, new cities excluded
check("(C) 'Al Ahli Tripoli' alone -> false (excluded city)", !!CX_SAUDI && CX_SAUDI.test("Al Ahli Tripoli") === false, "got=" + (CX_SAUDI && CX_SAUDI.test("Al Ahli Tripoli")));
check("(C) 'Al Hilal' alone -> true", !!CX_SAUDI && CX_SAUDI.test("Al Hilal") === true, "got=" + (CX_SAUDI && CX_SAUDI.test("Al Hilal")));
check("(C) 'Al Ahli Khartoum' alone -> false (new exclusion)", !!CX_SAUDI && CX_SAUDI.test("Al Ahli Khartoum") === false, "got=" + (CX_SAUDI && CX_SAUDI.test("Al Ahli Khartoum")));
check("(C) 'Al Hilal Al Ittihad' combined -> true", !!CX_SAUDI && CX_SAUDI.test("Al Hilal Al Ittihad") === true, "got=" + (CX_SAUDI && CX_SAUDI.test("Al Hilal Al Ittihad")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
