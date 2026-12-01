// test-fix-g18-f03-2026-12-01.mjs — g18-F03: P2 must not read a missing finished
// header score as 0 (null -> 0 -> false P2-finished contradiction of a real
// goal). Missing score falls back to the goal-count path. Run:
// node test-fix-g18-f03-2026-12-01.mjs
import { verifyGoalDecide } from "./worker.js";
let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got.v === want.v && got.why === want.why;
  console.log((ok ? "PASS" : "FAIL") + " — " + name + " -> got " + JSON.stringify(got) + " want " + JSON.stringify(want));
  ok ? pass++ : fail++;
};
const goalEv = (time, isHome, player, hs, as) => ({ time, timeStr: time, type: "Goal", isHome, player: { id: 1, name: player }, homeScore: hs, awayScore: as });
const det = (finished, teams, events) => ({
  header: {
    status: { finished, started: true, ongoing: !finished, liveTime: { short: finished ? "FT" : "75'", long: "", maxTime: 90 } },
    teams,
  },
  content: { matchFacts: { events: { events } } },
});
const sc = { home: "Home FC", away: "Away FC", hs: 1, as: 0 };
const evs = [goalEv(30, true, "Scorer One", 0, 0)];
// (a) finished, header scores null, event list HAS the claimed 30' goal -> confirms (goal-count fallback: 1 home goal >= hs 1)
check("(a) null header scores fall back to goal count (C1)", verifyGoalDecide(det(true, [{ name: "Home FC", score: null }, { name: "Away FC", score: null }], evs), sc, 30, "Home FC"), { v: "confirmed", why: "C1-minute-team" });
// (b) finished, header scores present 1-0 -> confirms as before
check("(b) present header scores still confirm (C1)", verifyGoalDecide(det(true, [{ name: "Home FC", score: 1 }, { name: "Away FC", score: 0 }], evs), sc, 30, "Home FC"), { v: "confirmed", why: "C1-minute-team" });
// (c) finished, header scores present 0-0 but event list has the goal -> P2 still contradicts (real proof kept)
check("(c) present 0-0 header still contradicts (P2)", verifyGoalDecide(det(true, [{ name: "Home FC", score: 0 }, { name: "Away FC", score: 0 }], evs), sc, 30, "Home FC"), { v: "contradicted", why: "P2-finished" });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
