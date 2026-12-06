// test-preflight-2026-12-06-dict.mjs — pre-flight dict fix, Sun 6 Dec 2026.
// Predicted error (FIX-SPECS-2026-12-06 §FIX 2 LOW): the FotMob/press short form
// "Black Bulls" has no TEAMS_EXTRA entry, so teamLookup returns null and
// in-match posts on FotMob spellings (goals/FT via mustCoverTick / feed) would
// render the home team in Latin instead of بلاك بولز. The KO post is safe
// (ESPN spelling "Associação Black Bulls" → بلاك بولز ✓).
// Match: Black Bulls–USM Alger, today 14:00 CET, WOULD POST on resume.
// No-collision (crest auditor, 6 Dec): no other club keys to "black bulls";
// the full form already maps to بلاك بولز.
// Run: node test-preflight-2026-12-06-dict.mjs (no fetch, no STATE)
import { readFileSync } from "node:fs";
import { teamKey, teamLookup, teamCanon, koSharedKey, TEAMS_EXTRA } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// TEAMS_EXTRA literal as the pin test counts it (source extraction, not the module
// export — L114 Object.assign adds Remo + Clube do Remo at runtime, +2).
function extractLiteral(marker) {
  const start = src.indexOf(marker);
  let depth = 0, end = -1;
  for (let i = start + marker.length - 1; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return new Function("return (" + src.slice(start + marker.length - 1, end) + ")")();
}
const literal = extractLiteral("const TEAMS_EXTRA = {");

console.log("== 1. source pins: the entry + the pin update ==");
ok('source: "Black Bulls":"بلاك بولز" in TEAMS_EXTRA', src.includes('"Black Bulls":"بلاك بولز"'));
ok("TEAMS_EXTRA literal has 492 keys (491 + 1)", Object.keys(literal).length === 492, "got " + Object.keys(literal).length);
{
  const pin = readFileSync("./test-fix-everything-slice14-wg04-f03.mjs", "utf8");
  ok("pin file updated to 492", pin.includes("Object.keys(extra).length === 492"), "");
}

console.log("== 2. fail-old / pass-new: the bare spelling resolves ==");
ok('teamLookup("Black Bulls") === "بلاك بولز"', teamLookup("Black Bulls") === "بلاك بولز", JSON.stringify(teamLookup("Black Bulls")));
ok('teamCanon("Black Bulls") === "بلاك بولز"', teamCanon("Black Bulls") === "بلاك بولز", JSON.stringify(teamCanon("Black Bulls")));
ok('teamKey("Black Bulls").k === "black bulls"', teamKey("Black Bulls").k === "black bulls", JSON.stringify(teamKey("Black Bulls")));

console.log("== 3. unification + no-regression pins ==");
ok('teamLookup("Associação Black Bulls") still === "بلاك بولز"', teamLookup("Associação Black Bulls") === "بلاك بولز", JSON.stringify(teamLookup("Associação Black Bulls")));
ok('teamCanon unifies "Black Bulls" with "Associação Black Bulls"', teamCanon("Black Bulls") === teamCanon("Associação Black Bulls"));
ok("koSharedKey unifies Black Bulls with Associação Black Bulls (same dedupe key)", koSharedKey("Black Bulls", "USMA", "20261206") === koSharedKey("Associação Black Bulls", "USMA", "20261206"), koSharedKey("Black Bulls", "USMA", "20261206") + " vs " + koSharedKey("Associação Black Bulls", "USMA", "20261206"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
