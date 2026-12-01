// test-fix-everything-g10-g29-F02-2026-12-01.mjs — espnScorersFallback queries today AND yesterday.
// Brief: kahwa-goalbot-g29-F02.md. Base: goalbot main 911a0d54.
// A match kicking off ~23:30 and finishing after midnight is listed by ESPN under the
// previous day; the fallback must find it on yesterday's scoreboard instead of silently
// dropping to the FotMob path. Run: node test-fix-everything-g10-g29-F02-2026-12-01.mjs
import { espnScorersFallback } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const today = ymd(new Date());
const yest = ymd(new Date(Date.now() - 86400000));

const mkState = (seed = {}) => {
  const kv = new Map(Object.entries(seed));
  return {
    kv,
    get: async (k, t) => { const v = kv.has(k) ? kv.get(k) : null; return t === "json" && v != null ? JSON.parse(v) : v; },
    put: async (k, v) => { kv.set(k, String(v)); },
    delete: async (k) => { kv.delete(k); },
  };
};

// ESPN summary stub: 1-1, named scorers on both sides.
const summary = {
  header: { competitions: [{ details: [
    { clock: { displayValue: "23'" }, team: { displayName: "Real Madrid" }, scoringPlay: true, participants: [{ athlete: { displayName: "Jude Bellingham" } }] },
    { clock: { displayValue: "67'" }, team: { displayName: "Barcelona" }, scoringPlay: true, participants: [{ athlete: { displayName: "Lamine Yamal" } }] },
  ] }] },
};
let summaryFetched = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/summary?event=999001")) { summaryFetched++; return { ok: true, status: 200, json: async () => summary }; }
  return { ok: false, status: 404, json: async () => ({}) };
};

const sc = { league: "Premier League", home: "Real Madrid", away: "Barcelona", hs: 1, as: 1 };
// Today: the cached scoreboard has other fixtures only — no Real Madrid vs Barcelona.
// Yesterday: the fixture is listed.
const env = { STATE: mkState({
  [`sb:eng.1:${today}`]: JSON.stringify([{ id: "111", home: "Arsenal", away: "Chelsea" }]),
  [`sb:eng.1:${yest}`]: JSON.stringify([{ id: "999001", home: "Real Madrid", away: "Barcelona" }]),
}) };
const r = await espnScorersFallback(env, sc, new Map());
check("yesterday fixture found via ESPN path (non-null result)", r !== null && typeof r === "object", "got " + JSON.stringify(r)?.slice(0, 120));
check("ESPN summary fetched for the yesterday event", summaryFetched === 1, "fetched=" + summaryFetched);
check("blk carries the ESPN scorer minutes 23' and 67'", typeof r?.blk === "string" && r.blk.includes("23'") && r.blk.includes("67'"), JSON.stringify(r?.blk)?.slice(0, 200));
check("home scorer line carries the 23' goal", Array.isArray(r?.home) && r.home.some((x) => String(x).includes("23'")), JSON.stringify(r?.home));
check("away scorer line carries the 67' goal", Array.isArray(r?.away) && r.away.some((x) => String(x).includes("67'")), JSON.stringify(r?.away));
globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
