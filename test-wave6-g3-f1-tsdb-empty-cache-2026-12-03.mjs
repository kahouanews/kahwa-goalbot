// test-wave6-g3-f1-tsdb-empty-cache-2026-12-03.mjs — Wave 6 G3-F1 (P1):
// tsdbEvents cached a successful-but-empty [] for the full 3600 s TTL (and had
// no r.ok check), so one soft-empty upstream body ({"events": null} — observed
// live 3 Dec 2026) blinded the Algeria leg for an hour. Same class already
// fixed in espnEvents / koFetchDay / srcFbFetchTsdb / the tennis leg.
// All cases FAIL on pristine main 6eefbd87 and PASS with the fix.
// Run: node test-wave6-g3-f1-tsdb-empty-cache-2026-12-03.mjs (exit 1 on any FAIL)
import { srcFbFetchTsdb } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

const EVENTS = { events: [
  { idEvent: "2000001", dateEvent: "2026-12-03", strTime: "17:00:00", strHomeTeam: "JS Kabylie", strAwayTeam: "MC Alger", intHomeScore: "1", intAwayScore: "1" },
  { idEvent: "2000002", dateEvent: "2026-12-03", strTime: "19:30:00", strHomeTeam: "USM Alger", strAwayTeam: "MC Oran", intHomeScore: null, intAwayScore: null },
] };
const realFetch = globalThis.fetch;
function fakeEnv() {
  const m = new Map();
  return { STATE: { _m: m,
    get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } } };
}
let fetchCalls = 0, nextBody = null, nextOk = true;
globalThis.fetch = async (url) => {
  fetchCalls++;
  if (String(url).includes("thesportsdb.com")) return { ok: nextOk, status: nextOk ? 200 : 500, json: async () => nextBody };
  return { ok: false, status: 404, json: async () => ({}) };
};

// (A) soft-empty body first, real events second: the second call must re-fetch and return games
{
  const env = fakeEnv();
  fetchCalls = 0; nextOk = true; nextBody = { events: null }; // the live shape: 200 {"events":null}
  const first = await srcFbFetchTsdb(env, "20261203");
  ok("(A) soft-empty upstream -> leg unavailable (null)", first === null, JSON.stringify(first));
  ok("(A) the empty day is NOT cached under tsdb:2026-12-03", env.STATE._m.get("tsdb:2026-12-03") === undefined, String(env.STATE._m.get("tsdb:2026-12-03")));
  nextBody = EVENTS;
  const second = await srcFbFetchTsdb(env, "20261203");
  ok("(A) next tick re-fetches and returns the 2 real games", Array.isArray(second) && second.length === 2 && second[0].home === "JS Kabylie", JSON.stringify(second));
  ok("(A) two upstream fetches happened (no poisoned cache hit)", fetchCalls === 2, "fetchCalls=" + fetchCalls);
  const cached = env.STATE._m.get("tsdb:2026-12-03");
  ok("(A) the real day IS cached", typeof cached === "string" && JSON.parse(cached).length === 2, String(cached).slice(0, 80));
}
// (B) non-OK upstream is not cached either
{
  const env = fakeEnv();
  fetchCalls = 0; nextOk = false; nextBody = { events: null };
  const first = await srcFbFetchTsdb(env, "20261203");
  ok("(B) HTTP 500 -> leg unavailable (null)", first === null, JSON.stringify(first));
  ok("(B) the failed day is NOT cached", env.STATE._m.get("tsdb:2026-12-03") === undefined, String(env.STATE._m.get("tsdb:2026-12-03")));
  nextOk = true; nextBody = EVENTS;
  const second = await srcFbFetchTsdb(env, "20261203");
  ok("(B) next tick re-fetches and returns the 2 real games", Array.isArray(second) && second.length === 2, JSON.stringify(second));
}

globalThis.fetch = realFetch;
console.log(`\nwave6-g3-f1: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
