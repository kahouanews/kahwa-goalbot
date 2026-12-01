// 2026-12-01 (phase2 go06-F01): ONE club, two spellings. "CR Témouchent"
// and bare "Témouchent" share teamKey "temouchent" (NM_DROP drops "cr"),
// but TEAMS mapped them to different Arabic names — "شباب عين تموشنت" vs
// "عين تموشنت" — so the same club posted under two names. One club, verified
// 1 Dec 2026: Wikipedia "Chabab Riadhi Témouchent, known as CR Témouchent
// or simply CRT", founded 1961, Aïn Témouchent; FotMob team 319205 "CR
// Temouchent"; no second club in the town in the List of football clubs in
// Algeria. Fix: bare "Témouchent" now maps to "شباب عين تموشنت", matching
// "CR Témouchent" (TEAMS), TEAMS_EXTRA, and the Arabic→Latin reverse map.
import { teamCanon, teamKey } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name, "->", JSON.stringify(got)); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
}
// The collision mechanism is unchanged: both spellings key to "temouchent".
check("both-key-temouchent", teamKey("CR Témouchent").k === "temouchent" && teamKey("Témouchent").k === "temouchent" ? "temouchent" : "MISMATCH", "temouchent");
// The fix: both spellings now canon to the SAME Arabic name.
check("cr-canon", teamCanon("CR Témouchent"), "شباب عين تموشنت");
check("bare-canon", teamCanon("Témouchent"), "شباب عين تموشنت");
// FotMob's spelling (no accent) resolves through the same key.
check("fotmob-spelling-canon", teamCanon("CR Temouchent"), "شباب عين تموشنت");
// The town name alone is not a club: "Aïn Témouchent" must NOT canon to the club.
{
  const town = teamCanon("Aïn Témouchent");
  if (town !== "شباب عين تموشنت") { pass++; console.log("  PASS", "town-not-club", "->", JSON.stringify(town)); }
  else { fail++; console.log("  FAIL", "town-not-club", "-> town resolved to the club name"); }
}
// Source pin: TEAMS maps bare "Témouchent" to the club name.
{
  const src = readFileSync("./worker.js", "utf8");
  const ok = src.includes('"Témouchent": "شباب عين تموشنت"');
  if (ok) { pass++; console.log("  PASS", "teams-bare-temouchent-club-name"); }
  else { fail++; console.log("  FAIL", "teams-bare-temouchent-club-name"); }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
