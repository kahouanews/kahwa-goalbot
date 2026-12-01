// test-fix-g09-g23-f03.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g23-F03.
// A surname collision across the two squads misattributed a VAR claim's team
// (fmSquadSide returned the first/home match) and the stood branch then falsely
// contradicted on the namesake's goal, dropping a REAL disallowance post.
// The fix: (a) fmSquadSide returns null when the surname matches in both squads;
// (b) when verifyVarDecide's team was derived from the named player, the stood
// contradiction needs the FULL player name, not a surname-only match.
// Run: node test-fix-g09-g23-f03.mjs (worker.js must sit next to it)
import { verifyVarDecide } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const det = (events, homeSquad, awaySquad) => ({
  header: { teams: [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } } },
  content: {
    matchFacts: { events: { events } },
    lineup: { homeTeam: { starters: homeSquad.map((name) => ({ name })), substitutes: [], bench: [] }, awayTeam: { starters: awaySquad.map((name) => ({ name })), substitutes: [], bench: [] } },
  },
});
const goalEv = (time, name, isHome) => ({ type: "Goal", time, overloadTime: 0, isHome, player: { name } });
const SC = { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1", hs: "1", as: "0" };

{
  // Brief probe: VAR disallowance at 46' by away "K. Smith"; home has "J. Smith",
  // away has "K. Smith"; a goal STOOD at 46' by home "J. Smith"; no VAR event.
  const d = det([goalEv(46, "J. Smith", true)], ["J. Smith"], ["K. Smith"]);
  const v = verifyVarDecide(d, SC, 46, "K. Smith");
  check("brief probe: cross-squad namesake stood goal does NOT contradict (hold)", v.v === "unknown", JSON.stringify(v));
}
{
  // Same-squad namesake: claim "K. Smith", away squad has both Smiths, the stood
  // goal is away "J. Smith" — a surname match must not contradict either.
  const d = det([goalEv(46, "J. Smith", false)], ["A. Player"], ["K. Smith", "J. Smith"]);
  const v = verifyVarDecide(d, SC, 46, "K. Smith");
  check("same-squad namesake stood goal does NOT contradict (hold)", v.v === "unknown", JSON.stringify(v));
}
{
  // Control: the SAME player's goal stood -> still contradicts.
  const d = det([goalEv(46, "K. Smith", false)], ["J. Smith"], ["K. Smith"]);
  const v = verifyVarDecide(d, SC, 46, "K. Smith");
  check("control: same-player stood goal still contradicts P6-var-goal-stood", v.v === "contradicted" && v.why === "P6-var-goal-stood", JSON.stringify(v));
}
{
  // Control: explicit team param + full-name match -> still contradicts.
  const d = det([goalEv(46, "K. Smith", false)], ["J. Smith"], ["K. Smith"]);
  const v = verifyVarDecide(d, SC, 46, "K. Smith", "CS Constantine");
  check("control: explicit team + player match still contradicts", v.v === "contradicted" && v.why === "P6-var-goal-stood", JSON.stringify(v));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
