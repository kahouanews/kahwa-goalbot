// test-fmlgkey-women-youth-2026-11-30.mjs — g120: fmLgKey must NOT map women's /
// youth / futsal / beach variants of a covered competition to the senior men's key.
// Root cause (node-proven on live bytes at a0d04e03): the AFCON + Liga substring
// branches matched any name CONTAINING the senior name, so:
//   "Women's Africa Cup of Nations" -> "caf.nations" (men's AFCON)
//   "Africa Cup of Nations U17/U19/U20/U21/U23" -> "caf.nations"
//   "Liga Profesional Femenina" -> "arg.1"
//   "Futsal/Beach Soccer Africa Cup of Nations" -> "caf.nations"
// and fmLiveRecs/fmFinishedRecs would then post those matches under the men's
// competition line. The codebase's own policy (MAPPING_LIVE_EXCLUDE) already says
// these variants are NOT covered leagues; fmLgKey now fail-closes to "".
// Run: node test-fmlgkey-women-youth-2026-11-30.mjs (against the patched worker.js)
import { fmLgKey, fmMatchLeagues } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};

console.log("== g120 — women's variants map to nothing ==");
check("wafcon", fmLgKey("Women's Africa Cup of Nations", "INT"), "");
check("afcon-women-suffix", fmLgKey("Africa Cup of Nations Women", "INT"), "");
check("wafcon-qual", fmLgKey("Women's Africa Cup of Nations Qualification", "INT"), "");
check("liga-femenina", fmLgKey("Liga Profesional Femenina", "ARG"), "");
check("liga-femenino", fmLgKey("Liga Profesional Femenino", "ARG"), "");

console.log("== g120 — youth variants map to nothing ==");
for (const age of ["U17", "U19", "U20", "U21", "U23"]) {
  check("afcon-" + age.toLowerCase(), fmLgKey(`Africa Cup of Nations ${age}`, "INT"), "");
}
check("afcon-u17-hyphen", fmLgKey("Africa Cup of Nations U-17", "INT"), "");

console.log("== g120 — futsal / beach variants map to nothing ==");
check("afcon-futsal", fmLgKey("Futsal Africa Cup of Nations", "INT"), "");
check("afcon-beach", fmLgKey("Beach Soccer Africa Cup of Nations", "INT"), "");

console.log("== g120 — senior competitions still map (guard breaks nothing covered) ==");
check("afcon", fmLgKey("Africa Cup of Nations", "INT"), "caf.nations");
check("afcon-qual", fmLgKey("Africa Cup of Nations Qualification", "INT"), "caf.nations_qual");
check("afcon-qual-grp", fmLgKey("Africa Cup of Nations Qualification Grp. A", "INT"), "caf.nations_qual");
check("afcon-grp", fmLgKey("Africa Cup of Nations Grp. A", "INT"), "caf.nations");
check("liga", fmLgKey("Liga Profesional", "ARG"), "arg.1");
check("liga-round", fmLgKey("Liga Profesional - Clausura - 8th Finals", "ARG"), "arg.1");
check("epl", fmLgKey("Premier League", "ENG"), "eng.1");
check("egy-pl", fmLgKey("Premier League", "EGY"), "egy.1");
check("laliga", fmLgKey("LaLiga", "ESP"), "esp.1");
check("seriea-bra", fmLgKey("Série A", "BRA"), "bra.1");
check("seriea-ita", fmLgKey("Serie A", "ITA"), "ita.1");
check("bundesliga", fmLgKey("Bundesliga", "GER"), "ger.1");
check("ligue1-fra", fmLgKey("Ligue 1", "FRA"), "fra.1");
check("ligue1-alg", fmLgKey("Ligue 1", "ALG"), "alg");
check("ucl", fmLgKey("Champions League", "INT"), "uefa.champions");
check("uel", fmLgKey("Europa League", "INT"), "uefa.europa");
check("uecl", fmLgKey("Conference League", "INT"), "uefa.europa.conf");
check("unl", fmLgKey("UEFA Nations League", "INT"), "uefa.nations");
check("caf-cl", fmLgKey("CAF Champions League", "INT"), "caf.champions");
check("caf-confed", fmLgKey("CAF Confed Cup", "INT"), "caf.confed");
check("caf-confed-long", fmLgKey("CAF Confederation Cup", "INT"), "caf.confed");
check("afc-elite", fmLgKey("AFC Champions League Elite", "INT"), "afc.champions");
check("afc-elite-west", fmLgKey("AFC Champions League Elite West", "INT"), "afc.champions");
check("concacaf-nations", fmLgKey("CONCACAF Nations League", "INT"), "concacaf.nations");
check("concacaf-gold", fmLgKey("CONCACAF Gold Cup", "INT"), "concacaf.gold");
check("wcq", fmLgKey("FIFA World Cup Qualification", "INT"), "fifa.worldq");
check("egy-cup", fmLgKey("Cup", "EGY"), "egy.cup");
check("sau", fmLgKey("Saudi Pro League", "KSA"), "sau.1");

console.log("== g120 — already-excluded variants stay excluded ==");
check("afc-two", fmLgKey("AFC Champions League Two - D", "INT"), "");
check("afc-women", fmLgKey("AFC Women's Champions League", "INT"), "");
check("ucl-women", fmLgKey("UEFA Women's Champions League", "INT"), "");
check("unl-women", fmLgKey("UEFA Women's Nations League", "INT"), "");
check("youth-league", fmLgKey("UEFA Youth League", "INT"), "");
check("epl-women", fmLgKey("Premier League Women", "ENG"), "");
check("epl-u21", fmLgKey("Premier League 2", "ENG"), "");

console.log("== g120 — fmMatchLeagues was already safe (prefix match, not substring) ==");
const b = { leagues: [
  { ccode: "INT", name: "Africa Cup of Nations Qualification Grp. A", matches: [{ id: 1 }] },
  { ccode: "INT", name: "Africa Cup of Nations Grp. A", matches: [{ id: 2 }] },
  { ccode: "INT", name: "Women's Africa Cup of Nations", matches: [{ id: 3 }] },
] };
check("fmMatchLeagues-caf.nations", JSON.stringify(fmMatchLeagues(b, "caf.nations").map((m) => m.id)), JSON.stringify([2]));
check("fmMatchLeagues-caf.nations_qual", JSON.stringify(fmMatchLeagues(b, "caf.nations_qual").map((m) => m.id)), JSON.stringify([1]));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
