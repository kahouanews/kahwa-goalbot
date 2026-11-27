// test-luna-g5-p2-10-scorers.mjs — Luna N-P2-10: FotMob scorer attribution
// assumed its home/away order matches the feed. fmFindMatch accepts both
// orientations, but fmScorersFrom mapped every x.isHome goal to sc.home
// without checking det.header.teams — so when FotMob lists the fixture Y–X
// while the feed lists X–Y, Y's goals rendered under X. The fix normalizes
// isHome using the details' team names; when orientation cannot be
// established the structured scorer block is omitted (null) rather than
// assigned to the wrong side.
import { fmScorersFrom } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// One goal each way. FotMob's isHome=true goal is the HOME side's goal in
// FotMob's own orientation — the question is which feed side that is.
const goal = (isHome, min, name) => ({ type: "Goal", time: min, timeStr: String(min), player: { name }, isHome, overloadTime: 0 });
const detWith = (homeTeam, awayTeam, goals) => ({
  header: { teams: [{ name: homeTeam, score: 1 }, { name: awayTeam, score: 1 }] },
  content: { matchFacts: { events: { events: goals } } },
});
const sc = { home: "Marseille", away: "Levski Sofia", hs: 1, as: 1 };

// (1) Same orientation: FotMob home = feed home. isHome goal -> Marseille.
{
  const fb = fmScorersFrom(detWith("Marseille", "Levski Sofia", [goal(true, 20, "Gouiri"), goal(false, 55, "Ivanov")]), sc);
  check("same orientation: home goal under Marseille", !!fb && fb.home.some((x) => x.includes("Gouiri")) && !fb.away.some((x) => x.includes("Gouiri")), JSON.stringify(fb && fb.home));
  check("same orientation: away goal under Levski", !!fb && fb.away.some((x) => x.includes("Ivanov")), JSON.stringify(fb && fb.away));
}

// (2) SWAPPED orientation: FotMob lists Levski–Marseille while the feed lists
// Marseille–Levski. FotMob's isHome=true goal is LEVSKI's (not Marseille's).
{
  const fb = fmScorersFrom(detWith("Levski Sofia", "Marseille", [goal(true, 20, "Ivanov"), goal(false, 55, "Gouiri")]), sc);
  check("N-P2-10 swapped: FotMob-home goal (Ivanov) lands under Levski, not Marseille",
    !!fb && fb.away.some((x) => x.includes("Ivanov")) && !fb.home.some((x) => x.includes("Ivanov")), JSON.stringify(fb && { home: fb.home, away: fb.away }));
  check("N-P2-10 swapped: FotMob-away goal (Gouiri) lands under Marseille",
    !!fb && fb.home.some((x) => x.includes("Gouiri")) && !fb.away.some((x) => x.includes("Gouiri")), JSON.stringify(fb && { home: fb.home, away: fb.away }));
  check("N-P2-10 swapped: caption block lists both scorers on the right sides",
    !!fb && fb.blk.includes("Gouiri") && fb.blk.includes("Ivanov"), String(fb && fb.blk));
}

// (3) Header teams contradict the feed pair entirely (wrong fixture) -> omit.
{
  const fb = fmScorersFrom(detWith("Real Madrid", "Barcelona", [goal(true, 20, "Gouiri"), goal(false, 55, "Ivanov")]), sc);
  check("N-P2-10 contradictory header teams -> null (block omitted, never mis-assigned)", fb === null, JSON.stringify(fb));
}

// (4) No header teams at all -> historical behaviour (assume feed orientation).
{
  const det = { content: { matchFacts: { events: { events: [goal(true, 20, "Gouiri"), goal(false, 55, "Ivanov")] } } } };
  const fb = fmScorersFrom(det, sc);
  check("no header teams: isHome goal still under feed home (legacy fallback)",
    !!fb && fb.home.some((x) => x.includes("Gouiri")), JSON.stringify(fb && fb.home));
}

// (5) Swapped orientation + own goal: the OG credit follows the credited side.
{
  const og = { type: "Goal", time: 70, timeStr: "70", player: { name: "Karnicnik" }, isHome: false, ownGoal: true, overloadTime: 0 };
  const fb = fmScorersFrom(detWith("Levski Sofia", "Marseille", [goal(true, 20, "Ivanov"), og]), sc);
  check("N-P2-10 swapped OG: FotMob-away OG credits Marseille's side",
    !!fb && fb.home.some((x) => x.includes("Karnicnik")), JSON.stringify(fb && { home: fb.home, away: fb.away }));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
