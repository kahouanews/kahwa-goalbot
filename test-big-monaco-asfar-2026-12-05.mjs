// test-big-monaco-asfar-2026-12-05.mjs — BIG-list decision, Sat 5 Dec 2026 (Momo 11:50 CET: "إيه، زيدوهم").
// Monaco + AS FAR join BIG. Gate rule (koGatePass, verified live in code): top-5 leagues + Europe/CAF pass
// on ONE big team, so each now passes the KO gate vs ANY opponent in its competition.
// Key mechanics (verified by probe, not assumed):
//   - "as" IS in NM_DROP (worker.js L84), so teamKey("AS Monaco").k == "monaco" == teamKey("Monaco").k:
//     ONE entry ("Monaco") covers both spellings — the Sevilla FC pattern from test-big5 §2.
//   - The AS FAR keys DIFFER: teamKey("AS FAR").k == "far" but teamKey("FAR Rabat").k == "far rabat"
//     (FotMob spells it "FAR Rabat", ESPN "AS FAR" — test-caf-crests-2026-11-28.mjs L40/L58), so BOTH
//     entries are needed; the Arabic bridge alone would depend on the unmerged pre-flight TEAMS_EXTRA fix.
//   - Egypt: NO code change — EGY_BIG3 already includes Pyramids (worker.js L16126) and egyImportantMatch
//     is any-two of Ahly/Zamalek/Pyramids (L16135-16140); §3 pins that.
// The two real ties below are tonight (5 Dec): Monaco–Angers (Ligue 1, 21:05 CET) and
// AS FAR–Al Ahli Tripoli (CAF Confederation Cup group stage). On OLD code both return "small".
// Run: node test-big-monaco-asfar-2026-12-05.mjs (pure, no fetch, no env)
import { bigTeam, teamKey, koGatePass, isEgyBig, egyImportantMatch } from "./worker.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

console.log("== 1. bigTeam: the three new entries ==");
ok('bigTeam("Monaco") is true (old code: false)', bigTeam("Monaco") === true);
ok('bigTeam("AS Monaco") is true (old code: false)', bigTeam("AS Monaco") === true);
ok('bigTeam("AS FAR") is true (old code: false)', bigTeam("AS FAR") === true);
ok('bigTeam("FAR Rabat") is true (old code: false)', bigTeam("FAR Rabat") === true);

console.log("== 2. keys: Monaco collapses, AS FAR does not ==");
ok('teamKey("AS Monaco") is "monaco" ("as" dropped)', teamKey("AS Monaco").k === "monaco", JSON.stringify(teamKey("AS Monaco")));
ok('teamKey("Monaco") is "monaco"', teamKey("Monaco").k === "monaco", JSON.stringify(teamKey("Monaco")));
ok('teamKey("AS FAR") is "far"', teamKey("AS FAR").k === "far", JSON.stringify(teamKey("AS FAR")));
ok('teamKey("FAR Rabat") is "far rabat" (distinct key)', teamKey("FAR Rabat").k === "far rabat", JSON.stringify(teamKey("FAR Rabat")));

console.log("== 3. koGatePass: tonight's two ties pass (old code: \"small\") ==");
const gate = (home, away, lg) => koGatePass({ home, away, lgName: lg }, lg);
ok('Monaco–Angers (Ligue 1) passes ""', gate("AS Monaco", "Angers", "French Ligue 1") === "", JSON.stringify(gate("AS Monaco", "Angers", "French Ligue 1")));
ok('Monaco–Angers bare spelling passes ""', gate("Monaco", "Angers", "French Ligue 1") === "", JSON.stringify(gate("Monaco", "Angers", "French Ligue 1")));
ok('AS FAR–Al Ahli Tripoli (CAF Confed) passes ""', gate("AS FAR", "Al Ahli Tripoli", "CAF Confederation Cup") === "", JSON.stringify(gate("AS FAR", "Al Ahli Tripoli", "CAF Confederation Cup")));
ok('FAR Rabat–Al Ahli Tripoli (FotMob spelling) passes ""', gate("FAR Rabat", "Al Ahli Tripoli", "CAF Confederation Cup") === "", JSON.stringify(gate("FAR Rabat", "Al Ahli Tripoli", "CAF Confederation Cup")));

console.log("== 4. Egypt: Pyramids already counts — NO code change (pinned) ==");
ok('isEgyBig("Pyramids") is true', isEgyBig("Pyramids") === true);
ok('egyImportantMatch Ahly–Pyramids is true', egyImportantMatch("Al Ahly", "Pyramids", "Egyptian Premier League", "x", {}) === true);
ok('egyImportantMatch Zamalek–Pyramids is true', egyImportantMatch("Zamalek", "Pyramids", "Egyptian Premier League", "x", {}) === true);
ok('egyImportantMatch Ahly–Zamalek is true', egyImportantMatch("Al Ahly", "Zamalek", "Egyptian Premier League", "x", {}) === true);
ok('egyImportantMatch Ahly–ENPPI is false (one big is not enough)', egyImportantMatch("Al Ahly", "ENPPI", "Egyptian Premier League", "x", {}) === false);

console.log("== 5. regression pins: small stays small, existing BIG untouched ==");
ok('Angers–Nantes (no big team) still returns "small"', gate("Angers", "Nantes", "French Ligue 1") === "small", JSON.stringify(gate("Angers", "Nantes", "French Ligue 1")));
ok('Al Ahli Tripoli–Durban City (no big team) still returns "small"', gate("Al Ahli Tripoli", "Durban City", "CAF Confederation Cup") === "small", JSON.stringify(gate("Al Ahli Tripoli", "Durban City", "CAF Confederation Cup")));
ok('Lyon still NOT big (2026-11-28 audit)', bigTeam("Lyon") === false);
ok('PSG still big', bigTeam("Paris Saint-Germain") === true);
ok('Marseille still big', bigTeam("Marseille") === true);
ok('Raja still big', bigTeam("Raja Casablanca") === true);
ok('Wydad still big', bigTeam("Wydad") === true);
ok('Raja–Primeiro (CAF Confed, control) still passes ""', gate("Raja Casablanca", "CD Primeiro de Agosto", "CAF Confederation Cup") === "", JSON.stringify(gate("Raja Casablanca", "CD Primeiro de Agosto", "CAF Confederation Cup")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
