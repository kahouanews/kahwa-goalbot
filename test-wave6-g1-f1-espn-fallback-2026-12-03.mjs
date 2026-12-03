// test-wave6-g1-f1-espn-fallback-2026-12-03.mjs — Wave 6 G1-F1 (P1):
// ESPN_FALLBACK_LG was silently dead for UECL / CONCACAF Gold / Champions Cup /
// CONCACAF Nations League (mapped to the WRONG league, uefa.nations) / CAF Confed
// short form / FIFA World Cup. ESPN scoreboards for uefa.europa.conf,
// concacaf.gold, concacaf.champions, concacaf.nations.league, fifa.world all
// return 200 live (3 Dec 2026); bare concacaf.nations is 400. Every case below
// FAILS on pristine main 6eefbd87 and PASSES with the fix.
// Run: node test-wave6-g1-f1-espn-fallback-2026-12-03.mjs (exit 1 on any FAIL)
import { ESPN_FALLBACK_LG } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const cases = [
  // display names (the defect: "" — or the wrong league for CONCACAF Nations)
  ["UEFA Europa Conference League", "uefa.europa.conf"],
  ["UEFA Conference League", "uefa.europa.conf"],
  ["Conference League", "uefa.europa.conf"],
  ["CONCACAF Nations League", "concacaf.nations.league"],
  ["CONCACAF Gold Cup", "concacaf.gold"],
  ["Gold Cup", "concacaf.gold"],
  ["CONCACAF Champions Cup", "concacaf.champions"],
  ["CAF Confed Cup", "caf.confed"],
  ["FIFA World Cup", "fifa.world"],
  ["FIFA World Cup Qualifiers", "fifa.worldq"],
  // canonical lgKey inputs (the defect: "" — the whitelist did not list them)
  ["concacaf.gold", "concacaf.gold"],
  ["concacaf.champions", "concacaf.champions"],
  ["concacaf.nations.league", "concacaf.nations.league"],
  ["fifa.world", "fifa.world"],
  ["uefa.europa.conf", "uefa.europa.conf"],
  // non-regressions: neighbours that already mapped must keep mapping
  ["UEFA Nations League", "uefa.nations"],
  ["UEFA Champions League", "uefa.champions"],
  ["UEFA Europa League", "uefa.europa"],
  ["CAF Champions League", "caf.champions"],
  ["CAF Confederation Cup", "caf.confed"],
  ["AFC Champions League Elite", "afc.champions"],
  ["Africa Cup of Nations", "caf.nations"],
  // unknown input still fails closed
  ["No Such League", ""], ["", ""],
];
for (const [inp, exp] of cases) ok(`ESPN_FALLBACK_LG(${JSON.stringify(inp)}) === ${JSON.stringify(exp)}`, ESPN_FALLBACK_LG(inp) === exp, JSON.stringify(ESPN_FALLBACK_LG(inp)));

console.log(`\nwave6-g1-f1: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
