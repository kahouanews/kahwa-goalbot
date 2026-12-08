// v86 — FotMob fast KO detection (2026-11-17, Niger-Morocco KO 6 min late).
// Root cause: ESPN's status flip lags ~3-5 min behind the whistle, so
// kickoffTick's rescue only fires late. FotMob's day bundle carries
// status.started which flips with the live clock (~1 min). fmStartedSet
// returns the started team-pairs; kickoffTick overrides an ESPN-"pre"
// match to "in" when its FotMob twin is started, so koDecide fires the
// flip on the first tick after the whistle.
//
// 2026-12-08 (Q-071 fix round): the live 17 Nov fixture is long finished
// (date-rot), so the FotMob day bundle is STUBBED — a deterministic replay
// of the verified 17 Nov scenario (Niger-Morocco, id 6040206, started) in
// TODAY's window, instead of a live fetch. The stub answers any FotMob day
// bundle URL with the same started match; anything else throws (no live net).
import { fmStartedSet, koDecide } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
const today = ymdOf(Date.now()), yesterday = ymdOf(Date.now() - 864e5);
const jsonResp = (j) => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches?date=")) {
    return jsonResp({ leagues: [{ name: "Africa Cup of Nations Qualification", ccode: "CAF", matches: [
      { id: 6040206, home: { name: "Niger" }, away: { name: "Morocco" }, status: { started: true, finished: false, utcTime: new Date(Date.now() - 30 * 60000).toISOString() } },
    ] }] });
  }
  throw new Error("unexpected fetch: " + u);
};

const env = {};
const days = [yesterday, today]; // yesterday + today (same as kickoffTick)
const set = await fmStartedSet(env, days);
check("returns a Set", set instanceof Set);
// Niger x Morocco kicked off 21:00 CET 2026-11-17 and is live now — both orientations must be present.
// (Stubbed replay of that fixture in today's window; see the header note.)
const nigMor = set.has("niger|morocco") && set.has("morocco|niger");
check("live Niger-Morocco is in the started set", nigMor, `size=${set.size}`);
// A pair with NO match today (France do not play Germany today) must NOT be in the set.
check("a pair with no match today is not in the set", !set.has("france|germany") && !set.has("germany|france"));
// Stronger: every entry in the set must be a real started pair (non-empty keys).
let bad = 0; for (const k of set) { const [a, b] = k.split("|"); if (!a || !b || a === b) bad++; }
check("all set entries are valid team pairs", bad === 0, `${bad} bad`);

// koDecide: the FotMob override turns an ESPN-"pre" into "in", and with
// prev="pre" (the bot polled it all day) the flip FIRES on the first tick.
const evPre = { home: "Niger", away: "Morocco", st: "pre", stName: "", stDetail: "" };
const dPre = koDecide("pre", evPre);
check("ESPN-pre alone does NOT fire", dPre.fire === false && dPre.why === "pre");
const evIn = { ...evPre, st: "in" }; // after the v86 override
const dIn = koDecide("pre", evIn);
check("FotMob override (st=in, prev=pre) FIRES the flip", dIn.fire === true && dIn.why === "flip", JSON.stringify(dIn));
// First-seen-in (prev null, no must-cover) does not fire the flip itself —
// the next tick's rescue_no_ko handles it (existing behaviour, unchanged).
const dFirst = koDecide(null, evIn);
check("first_seen_in does not fire the flip (rescue handles it next tick)", dFirst.fire === false && dFirst.why === "first_seen_in");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
