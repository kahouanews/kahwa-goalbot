// g13-F02 (2026-12-01): ESPN_FALLBACK_LG must pass canonical lgKey forms
// through, as its own comment promises — 11 of 13 returned "" on live main.
// Table is the brief's verbatim live run, plus display-name non-regressions.
import { ESPN_FALLBACK_LG } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const cases = [
  // canonical lgKey inputs (the defect: all but the two caf.* returned "")
  ["caf.champions", "caf.champions"], ["caf.confed", "caf.confed"],
  ["bra.1", "bra.1"], ["eng.1", "eng.1"], ["esp.1", "esp.1"], ["ita.1", "ita.1"],
  ["ger.1", "ger.1"], ["fra.1", "fra.1"], ["arg.1", "arg.1"], ["ksa.1", "ksa.1"],
  ["uefa.champions", "uefa.champions"], ["uefa.europa", "uefa.europa"],
  ["uefa.nations", "uefa.nations"], ["fifa.worldq", "fifa.worldq"],
  ["caf.nations", "caf.nations"], ["caf.nations_qual", "caf.nations_qual"],
  ["afc.champions", "afc.champions"],
  // case-insensitive canonical input normalises to lowercase
  ["BRA.1", "bra.1"], ["UEFA.Champions", "uefa.champions"],
  // display names keep their existing mapping (non-regression)
  ["Serie A", "ita.1"], ["Brazilian Serie A", "bra.1"], ["Premier League", "eng.1"],
  ["La Liga", "esp.1"], ["Bundesliga", "ger.1"], ["Ligue 1", "fra.1"],
  ["Liga Profesional", "arg.1"], ["Saudi Pro League", "ksa.1"],
  ["CAF Champions League", "caf.champions"], ["CAF Confederation Cup", "caf.confed"],
  ["AFC Champions League Elite", "afc.champions"], ["UEFA Champions League", "uefa.champions"],
  ["Africa Cup of Nations", "caf.nations"], ["UEFA Nations League", "uefa.nations"],
  // unknown input still fails closed
  ["No Such League", ""], ["", ""], ["foo.bar", ""], ["eng.11", ""],
];
for (const [inp, exp] of cases) ok(`ESPN_FALLBACK_LG(${JSON.stringify(inp)}) === ${JSON.stringify(exp)}`, ESPN_FALLBACK_LG(inp) === exp, JSON.stringify(ESPN_FALLBACK_LG(inp)));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
