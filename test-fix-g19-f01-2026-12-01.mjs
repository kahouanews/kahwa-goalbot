// test-fix-g19-f01-2026-12-01.mjs — g19-F01: C1 needs a nameOk third tier.
// A real, minute+team+name-matched FotMob goal must confirm even when the
// actor's running scoreline is stale (FotMob post-count != claimed count).
// Run: node test-fix-g19-f01-2026-12-01.mjs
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
const det = (events) => ({
  header: {
    status: { finished: false, started: true, ongoing: true, liveTime: { short: "65'", long: "", maxTime: 90 } },
    teams: [{ name: "MCA", score: 2 }, { name: "Opp FC", score: 0 }],
  },
  content: { matchFacts: { events: { events } } },
});
// MCA scored at 31' (actor missed it) and at 63' (Mahious). Actor claims 63' Mahious MCA 1-0 (stale).
// FotMob: 31' pre [0,0] -> post 1; 63' pre [1,0] -> post 2. Claimed count 1, FotMob post-count 2.
const sc = { home: "MCA", away: "Opp FC", hs: 1, as: 0 };
const evs = [goalEv(31, true, "Earlier Scorer", 0, 0), goalEv(63, true, "Mahious", 1, 0)];
check("(a) stale actor scoreline + name match confirms (C1)", verifyGoalDecide(det(evs), sc, 63, "MCA", "Mahious"), { v: "confirmed", why: "C1-minute-team" });
// (b) same stale scoreline, WRONG scorer name -> still holds U6-score-mismatch (no false confirm)
check("(b) stale scoreline + wrong scorer still holds (U6)", verifyGoalDecide(det(evs), sc, 63, "MCA", "Someone Else"), { v: "unknown", why: "U6-score-mismatch" });
// (c) fresh scoreline (claim 2-0) still confirms on the arithOk tier as before
check("(c) fresh scoreline confirms (C1)", verifyGoalDecide(det(evs), { home: "MCA", away: "Opp FC", hs: 2, as: 0 }, 63, "MCA", "Mahious"), { v: "confirmed", why: "C1-minute-team" });
// (d) score-less candidate with a matching name -> U6-score-unavailable, NOT a confirm (hasScores guard)
const evsNoScores = [goalEv(63, true, "Mahious")];
check("(d) score-less name match holds (U6-score-unavailable)", verifyGoalDecide(det(evsNoScores), sc, 63, "MCA", "Mahious"), { v: "unknown", why: "U6-score-unavailable" });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
