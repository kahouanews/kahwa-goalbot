// test-big5-2026-12-04.mjs — BIG-list decision, Fri 4 Dec 2026 (Momo 11:15 CET: "إيه، زيدوهم").
// Atalanta, Villarreal, Sevilla, Fiorentina, Bayer Leverkusen join BIG.
// Gate rule (koGatePass, verified live in code): top-5 leagues + Europe pass
// on ONE big team; Brazil/Argentina/Egypt/Saudi/Algeria need BOTH teams big.
// So each of the five now passes the KO gate vs ANY opponent in its league.
// The five pairings below are the real weekend ties (ESPN-verified 4 Dec):
// Leverkusen–Gladbach Sat 15:30 CET, Villarreal–Real Sociedad Sat 18:30 CET,
// Lazio–Atalanta Sun 15:00 CET, Fiorentina–Cagliari Mon 20:45 CET,
// Sevilla–Málaga Mon 21:00 CET. On OLD code all five return "small".
// Run: node test-big5-2026-12-04.mjs (pure, no fetch, no env)
import { bigTeam, teamKey, koGatePass } from "./worker.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

console.log("== 1. bigTeam: the six new entries ==");
ok('bigTeam("Atalanta") is true (old code: false)', bigTeam("Atalanta") === true);
ok('bigTeam("Fiorentina") is true (old code: false)', bigTeam("Fiorentina") === true);
ok('bigTeam("Sevilla") is true (old code: false)', bigTeam("Sevilla") === true);
ok('bigTeam("Villarreal") is true (old code: false)', bigTeam("Villarreal") === true);
ok('bigTeam("Bayer Leverkusen") is true (old code: false)', bigTeam("Bayer Leverkusen") === true);
ok('bigTeam("Leverkusen") is true (old code: false)', bigTeam("Leverkusen") === true);

console.log("== 2. feed spellings collapse to the bare keys (NM_DROP) ==");
ok('teamKey("Sevilla FC") is "sevilla" (fc dropped)', teamKey("Sevilla FC").k === "sevilla", JSON.stringify(teamKey("Sevilla FC")));
ok('teamKey("Villarreal CF") is "villarreal" (cf dropped)', teamKey("Villarreal CF").k === "villarreal", JSON.stringify(teamKey("Villarreal CF")));
ok('bigTeam("Sevilla FC") is true via the collapsed key', bigTeam("Sevilla FC") === true);
ok('bigTeam("Villarreal CF") is true via the collapsed key', bigTeam("Villarreal CF") === true);
// CORRECTION to the handoff research: "acf" is NOT in NM_DROP (only "afc"
// and "ac" are), so "ACF Fiorentina" does NOT collapse — its key stays
// "acf fiorentina" and bigTeam is false. No 7th entry is added: ESPN spells
// the club bare "Fiorentina" (espn-teams-ita.1.json, verified), and no feed
// in the repo's evidence uses "ACF Fiorentina". Pinned here so the gap is
// visible if a feed ever spells it that way.
ok('teamKey("ACF Fiorentina") stays "acf fiorentina" ("acf" not dropped)', teamKey("ACF Fiorentina").k === "acf fiorentina", JSON.stringify(teamKey("ACF Fiorentina")));
ok('bigTeam("ACF Fiorentina") is true via BL-04D teamSame gate membership (E7 PR-1 closes the pinned gap)', bigTeam("ACF Fiorentina") === true);

console.log("== 3. koGatePass: the five weekend ties pass (old code: \"small\") ==");
const gate = (home, away, lg) => koGatePass({ home, away, lgName: lg }, lg);
ok('Leverkusen–Gladbach (Bundesliga) passes ""', gate("Bayer Leverkusen", "Borussia Mönchengladbach", "German Bundesliga") === "", JSON.stringify(gate("Bayer Leverkusen", "Borussia Mönchengladbach", "German Bundesliga")));
ok('Villarreal–Real Sociedad (La Liga) passes ""', gate("Villarreal", "Real Sociedad", "Spanish La Liga") === "", JSON.stringify(gate("Villarreal", "Real Sociedad", "Spanish La Liga")));
ok('Lazio–Atalanta (Serie A) passes ""', gate("Lazio", "Atalanta", "Italian Serie A") === "", JSON.stringify(gate("Lazio", "Atalanta", "Italian Serie A")));
ok('Fiorentina–Cagliari (Serie A) passes ""', gate("Fiorentina", "Cagliari", "Italian Serie A") === "", JSON.stringify(gate("Fiorentina", "Cagliari", "Italian Serie A")));
ok('Sevilla–Málaga (La Liga) passes ""', gate("Sevilla", "Málaga", "Spanish La Liga") === "", JSON.stringify(gate("Sevilla", "Málaga", "Spanish La Liga")));

console.log("== 4. regression pins: small stays small, existing BIG untouched ==");
ok('Gladbach–Real Sociedad (no big team) still returns "small"', gate("Borussia Mönchengladbach", "Real Sociedad", "German Bundesliga") === "small", JSON.stringify(gate("Borussia Mönchengladbach", "Real Sociedad", "German Bundesliga")));
ok('Cagliari–Málaga (no big team) still returns "small"', gate("Cagliari", "Málaga", "Italian Serie A") === "small", JSON.stringify(gate("Cagliari", "Málaga", "Italian Serie A")));
ok('Bayern Munich still big', bigTeam("Bayern Munich") === true);
ok('Juventus still big', bigTeam("Juventus") === true);
ok('Real Madrid still big', bigTeam("Real Madrid") === true);
ok('Al Nassr–Al Qadsiah (Saudi, both big) still passes ""', gate("Al Nassr", "Al Qadsiah", "Saudi Pro League") === "", JSON.stringify(gate("Al Nassr", "Al Qadsiah", "Saudi Pro League")));
ok('Al Shabab–Al Ettifaq (Saudi, 0-big) still returns "saudi"', gate("Al Shabab", "Al Ettifaq", "Saudi Pro League") === "saudi", JSON.stringify(gate("Al Shabab", "Al Ettifaq", "Saudi Pro League")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
