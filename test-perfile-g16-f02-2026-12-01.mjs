// test-perfile-g16-f02-2026-12-01.mjs — goalbot g16-F02 (phase 2, slice g04).
// fmScorersFrom: the orientation branches cover "both teams named", "no teams
// named" and "only the FIRST team named" — but not "only the SECOND team
// named". When ht[0].name is empty/unmapped (h0 === "") while ht[1] names a
// team, every branch misses and the function returns null, omitting the whole
// structured scorer block even though the orientation IS determinable from h1
// alone (h1 === homeK => det home is sc away => false; h1 === awayK => true).
// Run: node test-perfile-g16-f02-2026-12-01.mjs (exit 1 on any FAIL)
// Base: goalbot main 911a0d54 (live worker.js sha256 9d9550b0…).
import { fmScorersFrom } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name + (extra ? " " + extra : "")); } };

const sc = { home: "Arsenal", away: "Chelsea", hs: "1", as: "0" };
// One det-home goal, 23'. h0/h1 vary per case via header.teams.
const detFor = (t0, t1, isHome = true) => ({
  header: { teams: [{ name: t0 }, { name: t1 }], status: { finished: true } },
  content: { matchFacts: { events: { events: [
    { type: "Goal", time: "23", overloadTime: 0, isHome, player: { name: "Saka" } },
  ] } } },
});

// ---------- NEW branches (fail on pristine: fmScorersFrom returns null) ----------
// h0 empty, h1 === sc.away => det home IS sc home => the det-home goal lands on sc.home
{
  const fb = fmScorersFrom(detFor("", "Chelsea"), sc, new Map());
  check("second-team-only, h1=away => block kept, goal on sc.home", fb !== null && fb.home.length === 1 && fb.away.length === 0, JSON.stringify(fb));
}
// h0 empty, h1 === sc.home => det home is sc AWAY => the det-home goal lands on sc.away
{
  const fb = fmScorersFrom(detFor("", "Arsenal"), sc, new Map());
  check("second-team-only, h1=home => block kept, goal on sc.away", fb !== null && fb.home.length === 0 && fb.away.length === 1, JSON.stringify(fb));
}
// h0 empty, h1 === sc.home, det-AWAY goal (isHome=false) => lands on sc.home
{
  const fb = fmScorersFrom(detFor("", "Arsenal", false), sc, new Map());
  check("second-team-only, h1=home, det-away goal => goal on sc.home", fb !== null && fb.home.length === 1 && fb.away.length === 0, JSON.stringify(fb));
}

// ---------- Existing branches (regression pins, pass on pristine too) ----------
{
  const fb = fmScorersFrom(detFor("Arsenal", "Chelsea"), sc, new Map());
  check("both named, same orientation => goal on sc.home", fb !== null && fb.home.length === 1 && fb.away.length === 0, JSON.stringify(fb));
}
{
  const fb = fmScorersFrom(detFor("Chelsea", "Arsenal"), sc, new Map());
  check("both named, swapped => goal on sc.away", fb !== null && fb.home.length === 0 && fb.away.length === 1, JSON.stringify(fb));
}
{
  const fb = fmScorersFrom(detFor("Arsenal", ""), sc, new Map());
  check("first-team-only, h0=home => goal on sc.home", fb !== null && fb.home.length === 1 && fb.away.length === 0, JSON.stringify(fb));
}
{
  const fb = fmScorersFrom(detFor("Chelsea", ""), sc, new Map());
  check("first-team-only, h0=away => goal on sc.away", fb !== null && fb.home.length === 0 && fb.away.length === 1, JSON.stringify(fb));
}
{
  const fb = fmScorersFrom(detFor("", ""), sc, new Map());
  check("neither named => assume feed orientation, goal on sc.home", fb !== null && fb.home.length === 1 && fb.away.length === 0, JSON.stringify(fb));
}
{
  // Contradictory header (neither team matches the feed pair) still fails closed.
  const fb = fmScorersFrom(detFor("Real Madrid", "Barcelona"), sc, new Map());
  check("contradictory header => null (fail closed)", fb === null, JSON.stringify(fb));
}
{
  // Second team named but matches NEITHER side: still unknowable => null.
  const fb = fmScorersFrom(detFor("", "Real Madrid"), sc, new Map());
  check("second-team-only, h1 matches neither => null (fail closed)", fb === null, JSON.stringify(fb));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
