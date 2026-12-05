// test-preflight-2026-12-05-dict.mjs — pre-flight dict fix, Sat 5 Dec 2026.
// Predicted error (FIX-REPORT-2026-12-05 §2 LOW-1/LOW-2): the two spellings the feeds
// actually use — "FAR Rabat" (FotMob/ESPN for AS FAR) and "Deportivo La Coruña"
// (LaLiga's own spelling) — have no TEAMS_EXTRA entry, so teamLookup returns null
// and the names render untranslated instead of الجيش الملكي / ديبورتيفو لاكورونيا.
// (The audit errors in the same report were NO-FIX: "Internazionale" / "AJ Auxerre" /
// "Le Mans" already exist in TEAMS via the Object.assign block; "GmbH" stays in NM_DROP.)
// Run: node test-preflight-2026-12-05-dict.mjs (no fetch, no STATE)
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

console.log("== 1. source pins: the two entries + the pin update ==");
ok('source: "FAR Rabat":"الجيش الملكي" in TEAMS_EXTRA', src.includes('"FAR Rabat":"الجيش الملكي"'));
ok('source: "Deportivo La Coruña":"ديبورتيفو لاكورونيا" in TEAMS_EXTRA', src.includes('"Deportivo La Coruña":"ديبورتيفو لاكورونيا"'));
ok("TEAMS_EXTRA literal has 491 keys (489 + 2)", Object.keys(literal).length === 491, "got " + Object.keys(literal).length);
{
  const pin = readFileSync("./test-fix-everything-slice14-wg04-f03.mjs", "utf8");
  ok("pin file updated to 491", pin.includes("Object.keys(extra).length === 491"), "");
}

console.log("== 2. fail-old / pass-new: the two spellings resolve ==");
ok('teamLookup("FAR Rabat") === "الجيش الملكي"', teamLookup("FAR Rabat") === "الجيش الملكي", JSON.stringify(teamLookup("FAR Rabat")));
ok('teamLookup("Deportivo La Coruña") === "ديبورتيفو لاكورونيا"', teamLookup("Deportivo La Coruña") === "ديبورتيفو لاكورونيا", JSON.stringify(teamLookup("Deportivo La Coruña")));
ok('teamCanon("FAR Rabat") === "الجيش الملكي"', teamCanon("FAR Rabat") === "الجيش الملكي", JSON.stringify(teamCanon("FAR Rabat")));
ok('teamCanon("Deportivo La Coruña") === "ديبورتيفو لاكورونيا"', teamCanon("Deportivo La Coruña") === "ديبورتيفو لاكورونيا", JSON.stringify(teamCanon("Deportivo La Coruña")));
ok('teamKey("FAR Rabat").k === "far rabat"', teamKey("FAR Rabat").k === "far rabat", JSON.stringify(teamKey("FAR Rabat")));
ok('teamKey("Deportivo La Coruña").k === "deportivo la coruna"', teamKey("Deportivo La Coruña").k === "deportivo la coruna", JSON.stringify(teamKey("Deportivo La Coruña")));

console.log("== 3. unification + no-regression pins ==");
ok('teamLookup("AS FAR") still === "الجيش الملكي"', teamLookup("AS FAR") === "الجيش الملكي", JSON.stringify(teamLookup("AS FAR")));
ok('teamLookup("Deportivo A Coruña") still === "ديبورتيفو لاكورونيا"', teamLookup("Deportivo A Coruña") === "ديبورتيفو لاكورونيا", JSON.stringify(teamLookup("Deportivo A Coruña")));
ok('teamCanon unifies "FAR Rabat" with "AS FAR"', teamCanon("FAR Rabat") === teamCanon("AS FAR"));
ok('teamCanon unifies "Deportivo La Coruña" with "Deportivo A Coruña"', teamCanon("Deportivo La Coruña") === teamCanon("Deportivo A Coruña"));
ok("koSharedKey unifies FAR Rabat with AS FAR (same dedupe key)", koSharedKey("FAR Rabat", "Wydad", "20261205") === koSharedKey("AS FAR", "Wydad", "20261205"), koSharedKey("FAR Rabat", "Wydad", "20261205") + " vs " + koSharedKey("AS FAR", "Wydad", "20261205"));
ok("koSharedKey unifies Deportivo La Coruña with A Coruña (same dedupe key)", koSharedKey("Deportivo La Coruña", "Real Madrid", "20261205") === koSharedKey("Deportivo A Coruña", "Real Madrid", "20261205"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
