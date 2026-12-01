// test-fix-g09-g29-f01.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g29-F01.
// cupFinalRound used ??, which skips only null/undefined: an empty matchRound
// ("") beat a leagueRoundName of "final", so isCupFinal returned "not-final"
// and the caller terminally blocked a new-league cup-final item that should
// always pass. The fix uses || so an empty matchRound falls through.
// Run: node test-fix-g09-g29-f01.mjs (worker.js must sit next to it)
import { cupFinalRound } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

{
  const r = cupFinalRound({ general: { matchRound: "", leagueRoundName: "Final" } });
  check('empty matchRound + leagueRoundName "Final" -> "final"', r === "final", JSON.stringify(r));
}
{
  const r = cupFinalRound({ general: { matchRound: "", leagueRoundName: "final" } });
  check('empty matchRound + lowercase "final" -> "final"', r === "final", JSON.stringify(r));
}
{
  const r = cupFinalRound({ general: { matchRound: "final", leagueRoundName: "" } });
  check('control: matchRound "final" -> "final"', r === "final", JSON.stringify(r));
}
{
  const r = cupFinalRound({ general: { matchRound: "Semi-Final", leagueRoundName: "Final" } });
  check('control: non-empty matchRound wins ("semi-final")', r === "semi-final", JSON.stringify(r));
}
{
  const r = cupFinalRound({ general: { matchRound: "", leagueRoundName: "" } });
  check("control: both empty -> null", r === null, JSON.stringify(r));
}
{
  const r = cupFinalRound(null);
  check("control: no details -> null", r === null, JSON.stringify(r));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
