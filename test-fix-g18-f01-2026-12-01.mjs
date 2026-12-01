// test-fix-g18-f01-2026-12-01.mjs — g18-F01: P1 must skip a score-less later goal
// (its pre-scores default to 0s, so P1-arithmetic "proves" a contradiction
// for every goal claim). Run: node test-fix-g18-f01-2026-12-01.mjs
import { verifyGoalDecide } from "./worker.js";
let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got.v === want.v && got.why === want.why;
  console.log((ok ? "PASS" : "FAIL") + " — " + name + " -> got " + JSON.stringify(got) + " want " + JSON.stringify(want));
  ok ? pass++ : fail++;
};
const goalEv = (time, isHome, player, hs, as) => {
  const e = { time, timeStr: time, type: "Goal", isHome, player: { id: 1, name: player } };
  if (hs !== undefined) e.homeScore = hs;
  if (as !== undefined) e.awayScore = as;
  return e;
};
const det = (clockShort, events) => ({
  header: {
    status: { finished: false, started: true, ongoing: true, liveTime: { short: clockShort, long: "", maxTime: 90 } },
    teams: [{ name: "Home FC", score: 1 }, { name: "Away FC", score: 0 }],
  },
  content: { matchFacts: { events: { events } } },
});
const sc = { home: "Home FC", away: "Away FC", hs: 1, as: 0 };
// (a) score-less 70' home goal, claim 30' Home FC 1-0 -> held, NOT contradicted
check("(a) score-less later goal holds (U4)", verifyGoalDecide(det("75'", [goalEv(70, true, "Later Scorer")]), sc, 30, "Home FC"), { v: "unknown", why: "U4-late-unconfirmed" });
// (b) same goal WITH scores pre [1,0] -> also held (control: no contradiction either way)
check("(b) scored later goal holds (U4)", verifyGoalDecide(det("75'", [goalEv(70, true, "Later Scorer", 1, 0)]), sc, 30, "Home FC"), { v: "unknown", why: "U4-late-unconfirmed" });
// (c) later goal with scores pre [0,0] -> P1 still contradicts (real arithmetic proof kept)
check("(c) scored later goal pre [0,0] still contradicts (P1)", verifyGoalDecide(det("75'", [goalEv(70, true, "Later Scorer", 0, 0)]), sc, 30, "Home FC"), { v: "contradicted", why: "P1-arithmetic" });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
