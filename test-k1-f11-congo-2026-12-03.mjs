// test-k1-f11-congo-2026-12-03.mjs — Wave 6 K1-F11 regression test.
// "Republic Of Congo" (cg, NAT_ISO "republic of congo") had no Arabic
// name: teamLookup fell through to Wikipedia/translit, and "Congo" alone
// is ambiguous against DR Congo. The fix adds the curated name to the
// CX_NAMES national-team block (indexed into the team dictionary).
// No "Congo Republic" alias is added: no feed uses that spelling (zero
// hits in worker.js), and an unverified alias would be a guess.
// Run: node test-k1-f11-congo-2026-12-03.mjs (exit 0 = all pass).
import { teamLookup } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

check("Republic Of Congo resolves to جمهورية الكونغو", teamLookup("Republic Of Congo") === "جمهورية الكونغو", String(teamLookup("Republic Of Congo")));
check("Congo still resolves to الكونغو (no ambiguity)", teamLookup("Congo") === "الكونغو", String(teamLookup("Congo")));
check("DR Congo still resolves to الكونغو الديمقراطية", teamLookup("DR Congo") === "الكونغو الديمقراطية", String(teamLookup("DR Congo")));
check("Congo DR still resolves to الكونغو الديمقراطية", teamLookup("Congo DR") === "الكونغو الديمقراطية", String(teamLookup("Congo DR")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
