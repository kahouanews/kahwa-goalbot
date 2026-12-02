// test-fix-everything-g10-g30-F02-2026-12-01.mjs — espnLiveCheck fails closed on delay/interruption wording.
// Brief: kahwa-goalbot-g30-F02.md. Base: goalbot main 911a0d54.
// A match whose ESPN detail reads "Delayed - Rain" (state "in") is paused, not live —
// it must not corroborate a stale FotMob snapshot as live. The fail-closed direction
// only ever holds a post, never publishes a wrong one.
// Run: node test-fix-everything-g10-g30-F02-2026-12-01.mjs
import { espnLiveCheck } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const today = ymd(new Date());

const board = (detail) => ({
  events: [{ status: { type: { state: "in", detail, shortDetail: "" } },
    competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: "Real Madrid" } },
      { homeAway: "away", team: { displayName: "Barcelona" } },
    ] }] }],
});
let currentDetail = "";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/scoreboard?dates=")) return { ok: true, status: 200, json: async () => board(currentDetail) };
  return { ok: false, status: 404, json: async () => ({}) };
};

const sc = { league: "Premier League", home: "Real Madrid", away: "Barcelona" };
// 2026-11-29 (Auxerre fix): espnLiveCheck single-flights the scoreboard per
// (league, day) on env.__espnLiveSb — per-tick in production (fresh wrapState
// env per invocation), so each check here needs a FRESH env or the first
// check's cached board ("Delayed - Rain") answers every later check.
const freshEnv = () => ({ STATE: { get: async () => null, put: async () => {}, delete: async () => {} } });

currentDetail = "Delayed - Rain";
check("'Delayed - Rain' -> false", (await espnLiveCheck(freshEnv(), sc, today)) === false, "got true");
currentDetail = "Interrupted";
check("'Interrupted' -> false", (await espnLiveCheck(freshEnv(), sc, today)) === false, "got true");
currentDetail = "Match Halted - Floodlights";
check("'Match Halted' -> false", (await espnLiveCheck(freshEnv(), sc, today)) === false, "got true");
currentDetail = "Postponed - Weather";
check("'Postponed' still -> false", (await espnLiveCheck(freshEnv(), sc, today)) === false, "got true");
currentDetail = "2nd Half - 67'";
check("genuinely live '2nd Half' -> true", (await espnLiveCheck(freshEnv(), sc, today)) === true, "got false");

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
