// test-reslice-w21-wg39-f02-2026-12-01.mjs — wg39-F02: CX_AFRICA's bare
// "Guinea" matched Papua New Guinea (a \\bGuinea\\b fix does NOT help —
// "Guinea" is a whole word inside "Papua New Guinea"). Patched: the
// Guinea alternative carries a negative lookbehind
// (?<!Papua(?: New)? )Guinea — CORRECTION to the banked (?<!Papua )Guinea,
// which only blocks adjacent "Papua Guinea": in "Papua New Guinea" the
// text before "Guinea" is "New ", so the banked form still matched
// (proven by case (A) below). The corrected form blocks the real name.
// NOTE: CX_AFRICA has zero call sites in live code (dead code — the
// TheSportsDB call sites are gone); the fix keeps the regex correct and
// testable if a caller returns. CX_AFRICA is exported as the test hook
// (unexported before, so on pristine every check below FAILs).
// Run: node test-reslice-w21-wg39-f02-2026-12-01.mjs (exit 1 on any FAIL)
import * as W from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const CX_AFRICA = W.CX_AFRICA;
check("CX_AFRICA is exported", !!CX_AFRICA, typeof CX_AFRICA);

// (A) the discriminating case
check("(A) 'Papua New Guinea' -> false", !!CX_AFRICA && CX_AFRICA.test("Papua New Guinea") === false, "got=" + (CX_AFRICA && CX_AFRICA.test("Papua New Guinea")));
// (B) pins: real African names still match, non-African still does not
check("(B) 'Guinea' -> true", !!CX_AFRICA && CX_AFRICA.test("Guinea") === true, "got=" + (CX_AFRICA && CX_AFRICA.test("Guinea")));
check("(B) 'Equatorial Guinea' -> true", !!CX_AFRICA && CX_AFRICA.test("Equatorial Guinea") === true, "got=" + (CX_AFRICA && CX_AFRICA.test("Equatorial Guinea")));
check("(B) 'Guinea-Bissau' -> true", !!CX_AFRICA && CX_AFRICA.test("Guinea-Bissau") === true, "got=" + (CX_AFRICA && CX_AFRICA.test("Guinea-Bissau")));
check("(B) 'Nigeria' -> true", !!CX_AFRICA && CX_AFRICA.test("Nigeria") === true, "got=" + (CX_AFRICA && CX_AFRICA.test("Nigeria")));
check("(B) 'Somalia' -> true", !!CX_AFRICA && CX_AFRICA.test("Somalia") === true, "got=" + (CX_AFRICA && CX_AFRICA.test("Somalia")));
check("(B) 'England' -> false", !!CX_AFRICA && CX_AFRICA.test("England") === false, "got=" + (CX_AFRICA && CX_AFRICA.test("England")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
