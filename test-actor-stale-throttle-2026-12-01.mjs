// test-actor-stale-throttle-2026-12-01.mjs — phase2 g51-F02: actorStaleCheck
// throttle-stamp + bundle ordering.
//
// (1) Cold path: no actor has a baseline newest -> the check returns before
//     the throttle stamp AND before the bundle fetch (nothing can fire).
// (2) The throttle stamp is written with a DIRECT env.STATE.put, not
//     putBatched, so a lost batch at the final flush cannot lose the stamp
//     (and re-fetch the bundle / repeat the per-day latch line next tick).
// (3) Bundle down: stamp still written, no line, no throw (kept behaviour —
//     the stamp stays BEFORE the bundle fetch by design, bounding bundle
//     cost while FotMob is down; the up-to-1h delay after recovery is accepted).
// (4) Throttle: second check within the hour -> no repeat bundle fetch.
//
// Run: node test-actor-stale-throttle-2026-12-01.mjs   (exit 1 on any FAIL)
import { actorStaleCheck, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
let fetchCalls = 0;
let bundleMode = "ok"; // "ok" | "throw"
let bundleJson = null;
globalThis.fetch = async (url) => {
  fetchCalls++;
  if (String(url).includes("fotmob.com/api/data/matches")) {
    if (bundleMode === "throw") throw new Error("fotmob down");
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => bundleJson };
  }
  return realFetch(url);
};

function makeEnv() {
  const store = new Map();
  const putKeys = [], batchedKeys = [];
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _o) => { putKeys.push(k); store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { batchedKeys.push(k); store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  return { STATE, _store: store, _putKeys: putKeys, _batchedKeys: batchedKeys };
}
async function staleLines(env) {
  await guardFlush(env);
  const raw = env._store.get("guard:log");
  const arr = raw ? JSON.parse(raw) : [];
  return arr.filter((l) => l.what === "actor_stale");
}
const ko2hAgo = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
const stale7d = "2026-11-20T03:30:19.644Z";
function cafBundle() {
  return { leagues: [{ ccode: "INT", name: "CAF Confed Cup", matches: [{ id: 1000021274, home: { name: "CR Belouizdad" }, away: { name: "AS Douanes" }, status: { started: true, finished: false, utcTime: ko2hAgo } }] }] };
}

// ---------- (1) cold path: no baselines at all ----------
{
  bundleMode = "ok"; bundleJson = cafBundle();
  const env = makeEnv(); const before = fetchCalls;
  await actorStaleCheck(env, {});
  check("(1) empty actorNewest -> no bundle fetch", fetchCalls === before, "delta=" + (fetchCalls - before));
  check("(1) empty actorNewest -> throttle stamp NOT consumed", (await env.STATE.get("actor:stale:checkedAt")) === null);
}
{
  bundleMode = "ok"; bundleJson = cafBundle();
  const env = makeEnv(); const before = fetchCalls;
  await actorStaleCheck(env, { "caf.goalbot.dev": null, "epl.goalbot.dev": undefined });
  check("(1b) all-newest-null -> no bundle fetch", fetchCalls === before, "delta=" + (fetchCalls - before));
  check("(1b) all-newest-null -> throttle stamp NOT consumed", (await env.STATE.get("actor:stale:checkedAt")) === null);
}

// ---------- (2) throttle stamp goes through DIRECT put ----------
{
  bundleMode = "ok"; bundleJson = cafBundle();
  const env = makeEnv();
  await actorStaleCheck(env, { "caf.goalbot.dev": stale7d });
  check("(2) stamp written via direct STATE.put", env._putKeys.includes("actor:stale:checkedAt"), "putKeys=" + JSON.stringify(env._putKeys));
  check("(2) stamp NOT written via putBatched", !env._batchedKeys.includes("actor:stale:checkedAt"), "batchedKeys=" + JSON.stringify(env._batchedKeys));
  check("(2) check ran (bundle fetched once)", (await staleLines(env)).length === 1);
}

// ---------- (3) bundle down: stamp still written, no line, no throw ----------
{
  bundleMode = "throw"; bundleJson = null;
  const env = makeEnv();
  let threw = null;
  try { await actorStaleCheck(env, { "caf.goalbot.dev": stale7d }); } catch (e) { threw = e; }
  check("(3) bundle fetch throws -> no throw", threw === null, threw ? String(threw) : "");
  check("(3) bundle down -> no actor_stale line", (await staleLines(env)).length === 0);
  check("(3) bundle down -> throttle stamp still written", (await env.STATE.get("actor:stale:checkedAt")) !== null);
}

// ---------- (4) throttle: second check within the hour -> no repeat fetch ----------
{
  bundleMode = "ok"; bundleJson = cafBundle();
  const env = makeEnv();
  await actorStaleCheck(env, { "caf.goalbot.dev": stale7d });
  const callsAfterFirst = fetchCalls;
  const env2 = { STATE: env.STATE, _store: env._store };
  await actorStaleCheck(env2, { "caf.goalbot.dev": stale7d });
  check("(4) second check within the hour -> no repeat bundle fetch", fetchCalls === callsAfterFirst, "delta=" + (fetchCalls - callsAfterFirst));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
