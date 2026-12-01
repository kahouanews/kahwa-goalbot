// test-b3-badcoachname.mjs — B3 §4.3 merged (Opus 5 + Fable badcoach).
// Pure predicate table, no env. Anchored whole-string matches so a real named interim
// coach ("Samy Komsan (interim)") survives while a bare title does not.
import { badCoachName, translitName } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

const rejected = ["Vacant", "vacant", "VACANT", "vacant ", "Vacancy", "شاغر", "غير محدد",
  "TBD", "<TBD>", "TBC", "TBA", "Unknown", "N/A", "None", "—", "-", "?", "", null, undefined,
  "Interim", "Caretaker", "Acting", "Temporary", "Head Coach", "Manager", "(interim)",
  "Uruguayan Football Federation", "اتحاد", "منتخب", "France national team"];
for (const s of rejected) ok(`rejected: ${JSON.stringify(s)}`, badCoachName(s) === true);

const accepted = ["Samy Komsan", "Samy Komsan (interim)", "Niko Kovač", "Interim Ahmed",
  "Seydou Zerbo", "Beto Bianchi", "Pep Guardiola"];
for (const s of accepted) ok(`accepted: ${JSON.stringify(s)}`, badCoachName(s) === false);

// Pin: the published string really was translit output, so the predicate is the fix.
ok('translitName("Vacant") === "فاكانت" (#2 mechanism)', translitName("Vacant") === "فاكانت");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
