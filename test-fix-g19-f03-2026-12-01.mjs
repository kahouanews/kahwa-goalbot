// test-fix-g19-f03-2026-12-01.mjs — g19-F03: the ESPN stoppage alias must pick
// the SCORER-matching event, not the first one. Two same-team goals in one
// stoppage period (90+1' Alpha, 90+4' Bravo), claim 90' Bravo -> confirms
// C4-espn-stoppage-alias with mmin "90+4". Run:
// node test-fix-g19-f03-2026-12-01.mjs
import { verifyEspnGoal } from "./worker.js";
let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got.v === want.v && got.why === want.why && (want.mmin === undefined || got.mmin === want.mmin) && (want.mscorer === undefined || got.mscorer === want.mscorer);
  console.log((ok ? "PASS" : "FAIL") + " — " + name + " -> got " + JSON.stringify(got) + " want " + JSON.stringify(want));
  ok ? pass++ : fail++;
};
const sc = { league: "UEFA Champions League", home: "Team A", away: "Team B" };
const ev = (dv, scorer) => ({ scoringPlay: true, clock: { displayValue: dv }, team: { displayName: "Team B" }, participants: [{ athlete: { displayName: scorer } }], ownGoal: false });
const stub = (details) => async (url) => {
  const u = String(url);
  if (u.includes("uefa.champions/scoreboard")) return { ok: true, json: async () => ({ events: [{ id: "900001", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Team A" } }, { homeAway: "away", team: { displayName: "Team B" } }] }] }] }) };
  if (u.includes("uefa.champions/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details }] } }) };
  return { ok: false, json: async () => null };
};
const realFetch = globalThis.fetch;
try {
  // (a) two alias events, claimed scorer on the LATER one -> confirms as 90+4
  globalThis.fetch = stub([ev("90'+1'", "Alpha"), ev("90'+4'", "Bravo")]);
  check("(a) alias prefers scorer match (90+4 Bravo)", await verifyEspnGoal({}, sc, 90, "Team B", "Bravo"), { v: "confirmed", why: "C4-espn-stoppage-alias", mmin: "90+4", mscorer: "Bravo" });
  // (b) same, claimed scorer on the FIRST one -> still confirms as 90+1
  globalThis.fetch = stub([ev("90'+1'", "Alpha"), ev("90'+4'", "Bravo")]);
  check("(b) alias prefers scorer match (90+1 Alpha)", await verifyEspnGoal({}, sc, 90, "Team B", "Alpha"), { v: "confirmed", why: "C4-espn-stoppage-alias", mmin: "90+1", mscorer: "Alpha" });
  // (c) single alias event, scorer mismatch -> holds U6-scorer-mismatch (unchanged)
  globalThis.fetch = stub([ev("90'+1'", "Alpha")]);
  check("(c) single alias, wrong scorer holds (U6)", await verifyEspnGoal({}, sc, 90, "Team B", "Bravo"), { v: "unknown", why: "U6-scorer-mismatch", mscorer: "Alpha" });
} finally { globalThis.fetch = realFetch; }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
