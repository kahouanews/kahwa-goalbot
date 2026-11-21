// v94 (2026-11-17, ~23:40 CET): resolver name fixes from the evening audit §5.
// (1) "ريان سويسي" -> "ريان": Rayan (Rayan Vitor Simplício Rocha, Bournemouth, mononym per ESPN)
//     was NOT in the dict, so it fell through to a verified source that returned "ريان سويسي"
//     ("سويسي" is not part of his name). (2) "إستيباو" -> "إستيفاو": Estêvão was NOT in the dict;
//     verified sources were inconsistent (one post "إستيفاو" correct, another "إستيباو" wrong —
//     v is ف, not ب; translitName already maps v->ف, so the wrong form came from a source).
// Fix: mononym overrides in NICK (checked FIRST by playerLookup) + full names in PLAYERS_AR.
// Other Rayans (Aït-Nouri, Cherki) must keep their full names.
import { playerLookup } from "./worker.js";
let pass = 0, fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + "  " + name); cond ? pass++ : fail++; };

ok('Rayan (mononym) -> "ريان"', playerLookup("Rayan") === "ريان");
ok('Rayan full name -> "ريان"', playerLookup("Rayan Vitor Simplício Rocha") === "ريان");
ok('Estêvão (accented) -> "إستيفاو"', playerLookup("Estêvão") === "إستيفاو");
ok('Estevao (unaccented) -> "إستيفاو"', playerLookup("Estevao") === "إستيفاو");
ok('Estêvão Willian -> "إستيفاو"', playerLookup("Estêvão Willian") === "إستيفاو");
ok('Rayan Aït-Nouri unchanged -> "ريان آيت نوري"', playerLookup("Rayan Aït-Nouri") === "ريان آيت نوري");
ok('Rayan Cherki unchanged -> "ريان شرقي"', playerLookup("Rayan Cherki") === "ريان شرقي");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
