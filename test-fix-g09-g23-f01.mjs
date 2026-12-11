// test-fix-g09-g23-f01.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g23-F01.
// verifyHtDecide contradicted a TRUE half-time post when FotMob's header used a
// short team name (header score unusable) and a late first-half goal was still
// unlisted at the whistle. The fix: at HT with no usable header score, the
// event list is NOT proven complete — hold (unknown) instead of contradicting.
// A finished match still contradicts on the reconstruction (unchanged).
// Run: node test-fix-g09-g23-f01.mjs (worker.js must sit next to it)
import { verifyHtDecide } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const det = (status, teams, events = []) => ({
  header: { teams: teams.map((t) => ({ name: t.name, score: t.score })), status },
  content: { matchFacts: { events: { events } }, lineup: { homeTeam: null, awayTeam: null } },
});
const goalEv = (time, isHome) => ({ type: "Goal", time, overloadTime: 0, isHome });
const HT = { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "HT", long: "", maxTime: 90 } };
const FT = { cancelled: false, started: true, finished: true, liveTime: { short: "FT", long: "", maxTime: 90 } };
const NEW = { home: "Newcastle United", away: "Brighton", league: "Premier League", hs: "1", as: "0" };

{
  // Brief probe: short-name header ("Newcastle"), 44' goal still unlisted, claim HT 1-0.
  // BL-04D E7: teamSame orients the short-name header, so the header score
  // is usable and confirms directly (never contradict a true HT).
  const d = det(HT, [{ name: "Newcastle", score: 1 }, { name: "Brighton", score: 0 }], []);
  const v = verifyHtDecide(d, NEW);
  check("HT + short-name header + lagging goal -> confirmed C5-ht-score (teamSame), never contradict", v.v === "confirmed" && v.why === "C5-ht-score", JSON.stringify(v));
}
{
  // Control: full names — the header score confirms as before.
  const d = det(HT, [{ name: "Newcastle United", score: 1 }, { name: "Brighton", score: 0 }], []);
  const v = verifyHtDecide(d, NEW);
  check("control: HT + full-name header 1-0 -> confirmed C5-ht-score", v.v === "confirmed" && v.why === "C5-ht-score", JSON.stringify(v));
}
{
  // Control: short-name header, but the goal IS listed -> reconstruction confirms.
  const d = det(HT, [{ name: "Newcastle", score: 1 }, { name: "Brighton", score: 0 }], [goalEv(44, true)]);
  const v = verifyHtDecide(d, NEW);
  check("control: HT + short-name header + listed 44' goal -> confirmed C5-ht-score (teamSame header path)", v.v === "confirmed" && v.why === "C5-ht-score", JSON.stringify(v));
}
{
  // Control: finished match with a complete list that disagrees -> still contradicts.
  const d = det(FT, [{ name: "Newcastle United", score: 1 }, { name: "Brighton", score: 1 }], [goalEv(20, true), goalEv(40, false)]);
  const v = verifyHtDecide(d, NEW);
  check("control: finished 1-1, HT claim 1-0 -> contradicted P5-ht-score-mismatch", v.v === "contradicted" && v.why === "P5-ht-score-mismatch", JSON.stringify(v));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
