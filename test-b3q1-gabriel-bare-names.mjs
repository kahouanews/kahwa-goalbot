// test-b3q1-gabriel-bare-names.mjs — GPT-6.2 Astra B3 Q1 test file, adopted as-is
// per G-B3-6 (B3-TRIO-COMPARISON.md). Verbatim from VERDICT-B3-gpt62.md.
// NOTE: bareNameOverride returns the full LATIN name by design; the render site must
// wrap it in pl() — pl(bareNameOverride(team, j) || p.n, team) — so the dict resolves
// it. GPT's literal usage (bareNameOverride(...) || pl(...)) would emit Latin and
// guardText would block the post ("latin-letters"). The wrapped form is asserted in
// test-b3-dict-names.mjs.
import { playerLookup, bareNameOverride } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };
ok('bare "Gabriel" never guesses a surname', playerLookup("Gabriel") === null);
ok('bare "Gabriel" is not Jesus', playerLookup("Gabriel") !== "غابرييل جيسوس");
ok('bare "Gabriel" is not Magalhães', playerLookup("Gabriel") !== "غابرييل ماغالهايس");
ok('Arsenal #6 override -> Magalhães', bareNameOverride("Arsenal", 6) === "Gabriel Magalhães");
ok('Arsenal #9 override -> Jesus', bareNameOverride("Arsenal", 9) === "Gabriel Jesus");
ok('unknown shirt -> no override', bareNameOverride("Arsenal", 20) === "");
ok('unrelated team unaffected', bareNameOverride("Real Madrid", 6) === "");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
