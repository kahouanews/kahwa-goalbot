// test-fix-g09-g24-f01.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g24-F01.
// verifyRedDecide compared the FotMob event side directly against teamKk with
// no unnamed-team guard, unlike its siblings verifyPenDecide / verifyVarDecide.
// teamKey(null).k is "" and fmSideK2 never returns "", so a red with no team
// could never confirm (false hold to age-out). The fix mirrors the siblings.
// Run: node test-fix-g09-g24-f01.mjs (worker.js must sit next to it)
import { verifyRedDecide } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const det = (events) => ({
  header: { teams: [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } } },
  content: { matchFacts: { events: { events } }, lineup: { homeTeam: null, awayTeam: null } },
});
const redEv = (time, name, isHome) => ({ type: "Card", time, overloadTime: 0, isHome, card: "Red", player: { name } });
const SC = { home: "CR Belouizdad", away: "CS Constantine", league: "Ligue 1", hs: "1", as: "0" };

{
  const d = det([redEv(50, "A. Player", true)]);
  const v = verifyRedDecide(d, SC, 50, "A. Player", null);
  check("unnamed team + listed red -> confirmed C6-red-card", v.v === "confirmed" && v.why === "C6-red-card", JSON.stringify(v));
}
{
  const d = det([redEv(50, "A. Player", true)]);
  const v = verifyRedDecide(d, SC, 50, "A. Player", undefined);
  check("undefined team + listed red -> confirmed C6-red-card", v.v === "confirmed" && v.why === "C6-red-card", JSON.stringify(v));
}
{
  const d = det([redEv(50, "A. Player", true)]);
  const v = verifyRedDecide(d, SC, 50, "A. Player", "CR Belouizdad");
  check("control: named correct team -> confirmed C6-red-card", v.v === "confirmed" && v.why === "C6-red-card", JSON.stringify(v));
}
{
  const d = det([redEv(50, "A. Player", true)]);
  const v = verifyRedDecide(d, SC, 50, "A. Player", "CS Constantine");
  check("control: named wrong team -> not confirmed", v.v === "unknown", JSON.stringify(v));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
