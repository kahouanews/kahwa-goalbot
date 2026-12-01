// test-fix-everything-g10-g30-F01-2026-12-01.mjs — espnStatsFor fails closed on a non-numeric counting stat.
// Brief: kahwa-goalbot-g30-F01.md. Base: goalbot main 911a0d54.
// ESPN returning displayValue "-" for a counting stat used to leak the literal string
// "NaN" onto the published FT/HT stats card; the function must return null instead.
// Run: node test-fix-everything-g10-g30-F01-2026-12-01.mjs
import { espnStatsFor } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const today = ymd(new Date());

const mkState = (seed = {}) => {
  const kv = new Map(Object.entries(seed));
  return {
    kv,
    get: async (k, t) => { const v = kv.has(k) ? kv.get(k) : null; return t === "json" && v != null ? JSON.parse(v) : v; },
    put: async (k, v) => { kv.set(k, String(v)); },
    delete: async (k) => { kv.delete(k); },
  };
};

const stats = (shots) => ([
  { name: "possessionPct", displayValue: "58" },
  { name: "passPct", displayValue: "0.87" },
  { name: "totalShots", displayValue: shots },
  { name: "shotsOnTarget", displayValue: "6" },
  { name: "totalPasses", displayValue: "512" },
  { name: "wonCorners", displayValue: "7" },
]);
const summaryFor = (homeShots) => ({
  boxscore: { teams: [
    { homeAway: "home", team: { displayName: "Real Madrid" }, statistics: stats(homeShots) },
    { homeAway: "away", team: { displayName: "Barcelona" }, statistics: stats("12") },
  ] },
});
let currentSummary = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/summary?event=999002")) return { ok: true, status: 200, json: async () => currentSummary };
  return { ok: false, status: 404, json: async () => ({}) };
};

const sc = { league: "Premier League", home: "Real Madrid", away: "Barcelona" };
const env = { STATE: mkState({ [`sb:eng.1:${today}`]: JSON.stringify([{ id: "999002", home: "Real Madrid", away: "Barcelona" }]) }) };

// (a) non-numeric home totalShots "-" -> null (fail-closed, no "NaN" anywhere)
currentSummary = summaryFor("-");
const bad = await espnStatsFor(env, sc, "ft");
check("non-numeric totalShots '-' -> null", bad === null, "got " + JSON.stringify(bad));

// (b) clean numbers still work
currentSummary = summaryFor("15");
const good = await espnStatsFor(env, sc, "ft");
check("clean numbers still return stats", good !== null && good.home.shots === "15" && good.home.poss === "58" && good.home.passPct === "87", "got " + JSON.stringify(good));
check("no NaN string in clean result", JSON.stringify(good).indexOf("NaN") === -1, JSON.stringify(good));

// (c) non-numeric away stat also fails closed
currentSummary = { boxscore: { teams: [
  { homeAway: "home", team: { displayName: "Real Madrid" }, statistics: stats("15") },
  { homeAway: "away", team: { displayName: "Barcelona" }, statistics: stats("12").map((s) => (s.name === "wonCorners" ? { name: "wonCorners", displayValue: "n/a" } : s)) },
] } };
const badAway = await espnStatsFor(env, sc, "ft");
check("non-numeric away corners 'n/a' -> null", badAway === null, "got " + JSON.stringify(badAway));

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
