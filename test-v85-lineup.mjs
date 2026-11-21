// v85 — lineupRun FotMob fallback for ESPN events (2026-11-17, Niger-Morocco).
// Root cause: ESPN's summary carries NO XI in the pre-match window for CAF
// qualifiers, and lineupRun's FotMob fallback only fired when e.id starts
// with "fm" — ESPN-sourced leagues (caf.nations_qual etc.) never do, so the
// fallback was dead code for them and the line-up was skipped even though
// FotMob had the XI. fmLineupsByTeams resolves the FotMob match by teams +
// date (same lookup as fotmobScorersByTeams / fotmobReferee) so the fallback
// works for ANY event. LIVE test (hits FotMob, no key).
import { fmLineupsByTeams } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const env = {};
const day = "20261117"; // Niger x Morocco, 21:00 CET 2026-11-17
const ro = await fmLineupsByTeams(env, "Niger", "Morocco", day);
check("returns 2 teams", ro.length === 2, `got ${ro.length}`);
check("both XIs have 11 starters", ro.length === 2 && ro.every((r) => r.xi.length === 11), ro.map((r) => `${r.team}:${r.xi.length}`).join(", "));
const mor = ro.find((r) => /morocco/i.test(r.team || ""));
const nig = ro.find((r) => /niger/i.test(r.team || ""));
check("Morocco side found", !!mor);
check("Morocco XI has Bounou + Hakimi", !!mor && mor.xi.some((p) => /bounou/i.test(p.n)) && mor.xi.some((p) => /hakimi/i.test(p.n)), mor ? mor.xi.map((p) => p.n).join(", ") : "no Morocco side");
check("Morocco has a formation", !!mor && !!mor.f, mor?.f || "");
check("Niger side found with 11", !!nig && nig.xi.length === 11);
check("coach field is a string (lineupRun fills it via coachOf when FotMob omits it)", !!mor && typeof mor.coach === "string", JSON.stringify(mor?.coach));

// Swapped orientation must resolve the same match.
const ro2 = await fmLineupsByTeams(env, "Morocco", "Niger", day);
check("swapped home/away resolves the same match", ro2.length === 2 && ro2.every((r) => r.xi.length === 11));

// Nonsense teams fail closed (no crash, no XI).
const ro3 = await fmLineupsByTeams(env, "No Such Team", "Also No Such Team", day);
check("unknown teams return [] (fail-closed)", Array.isArray(ro3) && ro3.length === 0, `got ${ro3.length}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
