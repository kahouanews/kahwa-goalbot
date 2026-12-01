// test-fix-g09-g24-f02.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g24-F02.
// verifyVarDecide's confirm branch ignored the claimed team entirely (the F-2
// fix only gated the stood contradiction branch), so a VAR claim carrying a team
// confirmed on a goal-disallowance VAR event for EITHER team. The fix gates the
// confirm branch on the claimed team, mirroring the stood branch.
// Run: node test-fix-g09-g24-f02.mjs (worker.js must sit next to it)
import { verifyVarDecide } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const det = (events) => ({
  header: { teams: [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } } },
  content: { matchFacts: { events: { events } }, lineup: { homeTeam: null, awayTeam: null } },
});
const varEv = (time, name, isHome) => ({ type: "VAR", time, overloadTime: 0, isHome, player: { name }, VAR: { pendingDecision: false, decision: { key: ["var_goal_cancelled", "foul"], value: ["Goal ruled out", "foul"] } } });
const SC = { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1", hs: "0", as: "0" };

{
  // VAR disallowance by the OTHER team at the minute, claim carries a team.
  const d = det([varEv(32, "Yacine Mansouri", false)]);
  const v = verifyVarDecide(d, SC, 32, "Yacine Mansouri", "CR Belouizdad");
  check("other-team VAR event + claimed team -> NOT confirmed", v.v !== "confirmed", JSON.stringify(v));
}
{
  // Same facts, claim team matches the VAR event's team -> confirms.
  const d = det([varEv(32, "Yacine Mansouri", false)]);
  const v = verifyVarDecide(d, SC, 32, "Yacine Mansouri", "CS Constantine");
  check("control: matching-team VAR event -> confirmed C6-var-goal-cancelled", v.v === "confirmed" && v.why === "C6-var-goal-cancelled", JSON.stringify(v));
}
{
  // Control: no team passed (today's live path) -> confirms as before.
  const d = det([varEv(32, "Yacine Mansouri", false)]);
  const v = verifyVarDecide(d, SC, 32, "Yacine Mansouri");
  check("control: no team passed -> confirmed as before", v.v === "confirmed" && v.why === "C6-var-goal-cancelled", JSON.stringify(v));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
