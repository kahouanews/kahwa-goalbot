// test-wave6-g1-f2-ht-header-scorer-2026-12-03.mjs — Wave 6 G1-F2 (P1):
// verifyGoalDecide's E6 HT-header rule confirmed a goal on header-score equality
// alone — no scorer check, no minute in the verdict — so a wrong scorer AND a
// wrong minute published untouched (the Pirola/Maignan class, audit E2).
// (A)/(B)/(E) FAIL on pristine main 6eefbd87 and PASS with the fix; (C)/(D) pin
// behaviour that must not change.
// Run: node test-wave6-g1-f2-ht-header-scorer-2026-12-03.mjs (exit 1 on any FAIL)
import { verifyGoalDecide } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

// HT det: header 1-0 Milan, one first-half goal event 45+1' by Matteo Pirola.
const det = (events) => ({ header: { status: { finished: false, liveTime: { short: "HT" } },
  teams: [{ name: "AC Milan", score: 1 }, { name: "Olympiacos", score: 0 }] },
  content: { matchFacts: { events: { events } } } });
const pirola = { type: "Goal", time: 45, overloadTime: 1, isHome: true, homeScore: 0, awayScore: 0, player: { name: "Matteo Pirola" } };
const sc = { home: "AC Milan", away: "Olympiacos", hs: 1, as: 0 };

// (A) the finding's scenario: wrong scorer + wrong minute must HOLD, naming the real scorer
{
  const v = verifyGoalDecide(det([pirola]), sc, "45+3", "AC Milan", "Mike Maignan");
  ok("(A) 45+3 Maignan (real: 45+1 Pirola) -> unknown U6-scorer-mismatch", v.v === "unknown" && v.why === "U6-scorer-mismatch", JSON.stringify(v));
  ok("(A) hold names the verified scorer", v.mscorer === "Matteo Pirola", JSON.stringify(v));
}
// (B) right scorer, wrong minute: confirm, but the VERIFIED minute + scorer ride along
{
  const v = verifyGoalDecide(det([pirola]), sc, "45+3", "AC Milan", "Matteo Pirola");
  ok("(B) 45+3 Pirola -> confirmed C1-ht-header-score", v.v === "confirmed" && v.why === "C1-ht-header-score", JSON.stringify(v));
  ok("(B) verdict carries the verified scorer", v.mscorer === "Matteo Pirola", JSON.stringify(v));
  ok("(B) verdict carries the verified minute 45+1 (caption rewrite)", v.mmin === "45+1", JSON.stringify(v));
}
// (C) pin: exact claim still confirms via the normal C1 path, with scorer + minute
{
  const v = verifyGoalDecide(det([pirola]), sc, "45+1", "AC Milan", "Matteo Pirola");
  ok("(C) 45+1 Pirola -> confirmed with mscorer + mmin", v.v === "confirmed" && v.mscorer === "Matteo Pirola" && v.mmin === "45+1", JSON.stringify(v));
}
// (D) pin: no first-half events at all (FotMob still lagging) — header-only confirm stands (Sucic case)
{
  const v = verifyGoalDecide(det([]), sc, "45+3", "AC Milan", "Mike Maignan");
  ok("(D) no events, header 1-0 -> confirmed C1-ht-header-score (lag case preserved)", v.v === "confirmed" && v.why === "C1-ht-header-score", JSON.stringify(v));
}
// (E) no scorer passed: confirm carries the event's scorer + minute so run__0 can rewrite
{
  const v = verifyGoalDecide(det([pirola]), sc, "45+3", "AC Milan");
  ok("(E) 45+3, no scorer passed -> confirmed with mscorer + mmin", v.v === "confirmed" && v.why === "C1-ht-header-score" && v.mscorer === "Matteo Pirola" && v.mmin === "45+1", JSON.stringify(v));
}

console.log(`\nwave6-g1-f2: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
