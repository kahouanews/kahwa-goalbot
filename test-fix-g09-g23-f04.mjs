// test-fix-g09-g23-f04.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g23-F04.
// A missing header-team score was silently treated as 0 (+undefined is NaN,
// NaN || 0 is 0), so absent data could CONFIRM a 0-0 HT claim or CONTRADICT any
// non-0-0 claim. The fix leaves fh/fa unset (null) when a score is missing or
// non-numeric, so the code falls through to the event reconstruction.
// Run: node test-fix-g09-g23-f04.mjs (worker.js must sit next to it)
import { verifyHtDecide } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const det = (status, teams, events = []) => ({
  header: { teams: teams.map((t) => ({ name: t.name, score: t.score })), status },
  content: { matchFacts: { events: { events } }, lineup: { homeTeam: null, awayTeam: null } },
});
const goalEv = (time, isHome) => ({ type: "Goal", time, overloadTime: 0, isHome });
const HT = { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "HT", long: "", maxTime: 90 } };
const CRB = { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1" };

{
  // Brief probe, strong form: scores ABSENT but a 44' goal IS listed; claim 1-0.
  // Old code invented a 0-0 header and contradicted; fixed code reconstructs
  // from the events and confirms.
  const d = det(HT, [{ name: "CR Belouizdad" }, { name: "CS Constantine" }], [goalEv(44, true)]);
  const v = verifyHtDecide(d, { ...CRB, hs: "1", as: "0" });
  check("missing scores + listed 44' goal, claim 1-0 -> confirmed via events", v.v === "confirmed" && v.why === "C5-ht-score-events", JSON.stringify(v));
}
{
  // Brief probe, weak form: scores ABSENT, no events, claim 0-0 — must confirm
  // via the reconstruction, NOT via the invented header score.
  const d = det(HT, [{ name: "CR Belouizdad" }, { name: "CS Constantine" }], []);
  const v = verifyHtDecide(d, { ...CRB, hs: "0", as: "0" });
  check("missing scores + no events, claim 0-0 -> C5-ht-score-events, not C5-ht-score", v.v === "confirmed" && v.why === "C5-ht-score-events", JSON.stringify(v));
}
{
  // Control: scores PRESENT still confirm via the header.
  const d = det(HT, [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], []);
  const v = verifyHtDecide(d, { ...CRB, hs: "1", as: "0" });
  check("control: present scores 1-0 -> confirmed C5-ht-score", v.v === "confirmed" && v.why === "C5-ht-score", JSON.stringify(v));
}
{
  // Control: a real 0 score is still a score (not "missing").
  const d = det(HT, [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], []);
  const v = verifyHtDecide(d, { ...CRB, hs: "0", as: "0" });
  check("control: present scores 0-0 -> confirmed C5-ht-score", v.v === "confirmed" && v.why === "C5-ht-score", JSON.stringify(v));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
