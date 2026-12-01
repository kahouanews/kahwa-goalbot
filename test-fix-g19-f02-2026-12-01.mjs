// test-fix-g19-f02-2026-12-01.mjs — g19-F02: ESPN_FALLBACK_LG canonical-key
// passthrough + "Série A" -> bra.1. Run: node test-fix-g19-f02-2026-12-01.mjs
import { ESPN_FALLBACK_LG } from "./worker.js";
let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  console.log((ok ? "PASS" : "FAIL") + " — " + name + " -> got " + JSON.stringify(got) + " want " + JSON.stringify(want));
  ok ? pass++ : fail++;
};
// canonical keys pass through (was: only caf.champions / caf.confed)
check('canonical "uefa.champions"', ESPN_FALLBACK_LG("uefa.champions"), "uefa.champions");
check('canonical "eng.1"', ESPN_FALLBACK_LG("eng.1"), "eng.1");
check('canonical "bra.1"', ESPN_FALLBACK_LG("bra.1"), "bra.1");
check('canonical "ksa.1"', ESPN_FALLBACK_LG("ksa.1"), "ksa.1");
check('canonical "esp.1"', ESPN_FALLBACK_LG("esp.1"), "esp.1");
check('canonical "caf.champions" (kept)', ESPN_FALLBACK_LG("caf.champions"), "caf.champions");
check('canonical "caf.confed" (kept)', ESPN_FALLBACK_LG("caf.confed"), "caf.confed");
check('canonical uppercase "ENG.1" lowercased', ESPN_FALLBACK_LG("ENG.1"), "eng.1");
// Série A
check('"Série A" (brasil actor) -> bra.1', ESPN_FALLBACK_LG("Série A"), "bra.1");
check('"Serie A" (bare Italian) -> ita.1', ESPN_FALLBACK_LG("Serie A"), "ita.1");
check('"Brazilian Serie A" -> bra.1', ESPN_FALLBACK_LG("Brazilian Serie A"), "bra.1");
// display names still map as before
check('"UEFA Champions League" -> uefa.champions', ESPN_FALLBACK_LG("UEFA Champions League"), "uefa.champions");
check('"Premier League" -> eng.1', ESPN_FALLBACK_LG("Premier League"), "eng.1");
// every display name AFTER the Série A insertion point in the chain (a //
// comment there once swallowed the rest of the one-line chain — pinned)
check('"Saudi Pro League" -> ksa.1', ESPN_FALLBACK_LG("Saudi Pro League"), "ksa.1");
check('"Argentine Liga Profesional de Fútbol" -> arg.1', ESPN_FALLBACK_LG("Argentine Liga Profesional de Fútbol"), "arg.1");
check('"Bundesliga" -> ger.1', ESPN_FALLBACK_LG("Bundesliga"), "ger.1");
check('"Ligue 1" -> fra.1', ESPN_FALLBACK_LG("Ligue 1"), "fra.1");
check('"AFC Champions League Elite" -> afc.champions', ESPN_FALLBACK_LG("AFC Champions League Elite"), "afc.champions");
check('"UEFA Europa League" -> uefa.europa', ESPN_FALLBACK_LG("UEFA Europa League"), "uefa.europa");
check('"CAF Confederation Cup" -> caf.confed', ESPN_FALLBACK_LG("CAF Confederation Cup"), "caf.confed");
check('unknown league -> ""', ESPN_FALLBACK_LG("No Such League"), "");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
