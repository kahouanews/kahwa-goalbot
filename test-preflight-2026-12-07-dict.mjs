// test-preflight-2026-12-07-dict.mjs — pre-flight dict fix, Mon 7 Dec 2026.
// Predicted error (FIX-SPECS-2026-12-07 §FIX 1 LOW): the ESPN spelling
// "Neftchi Fergana" has no TEAMS_EXTRA entry, so teamLookup returns null and
// a KO post on the ESPN spelling (or any in-match render) would show the team
// in Latin instead of نفتشي. The bare "Neftchi" resolves (FotMob short form),
// but teamKey("Neftchi Fergana") = "neftchi fergana" never collapses to it
// ("fergana" is not in NM_DROP). Today's tie (Esteghlal FC–Neftchi Fergana,
// 19:15 CET) is DARK (0-big) — preventive fix, same class as yesterday's
// FIX 2 (bare "Black Bulls", PR #406 merged).
// No-collision (spec): no other club keys to "neftchi fergana".
// Run: node test-preflight-2026-12-07-dict.mjs (no fetch, no STATE)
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
ok('source: "Neftchi Fergana":"نفتشي" in TEAMS_EXTRA', src.includes('"Neftchi Fergana":"نفتشي"'));
ok("TEAMS_EXTRA literal has 495 keys (494 + 1)", Object.keys(literal).length === 495, "got " + Object.keys(literal).length);
{
  const pin = readFileSync("./test-fix-everything-slice14-wg04-f03.mjs", "utf8");
  ok("pin file updated to 495", pin.includes("Object.keys(extra).length === 495"), "");
}

console.log("== 2. fail-old / pass-new: the ESPN spelling resolves ==");
ok('teamLookup("Neftchi Fergana") === "نفتشي"', teamLookup("Neftchi Fergana") === "نفتشي", JSON.stringify(teamLookup("Neftchi Fergana")));
ok('teamCanon("Neftchi Fergana") === "نفتشي"', teamCanon("Neftchi Fergana") === "نفتشي", JSON.stringify(teamCanon("Neftchi Fergana")));
ok('teamKey("Neftchi Fergana").k === "neftchi fergana"', teamKey("Neftchi Fergana").k === "neftchi fergana", JSON.stringify(teamKey("Neftchi Fergana")));

console.log("== 3. unification + no-regression pins ==");
ok('teamLookup("Neftchi") still === "نفتشي"', teamLookup("Neftchi") === "نفتشي", JSON.stringify(teamLookup("Neftchi")));
ok('teamCanon unifies "Neftchi Fergana" with "Neftchi"', teamCanon("Neftchi Fergana") === teamCanon("Neftchi"));
ok("koSharedKey unifies Neftchi Fergana with Neftchi (same dedupe key)", koSharedKey("Neftchi Fergana", "Esteghlal FC", "20261207") === koSharedKey("Neftchi", "Esteghlal FC", "20261207"), koSharedKey("Neftchi Fergana", "Esteghlal FC", "20261207") + " vs " + koSharedKey("Neftchi", "Esteghlal FC", "20261207"));
ok('teamLookup("Esteghlal FC") still === "استقلال"', teamLookup("Esteghlal FC") === "استقلال", JSON.stringify(teamLookup("Esteghlal FC")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
