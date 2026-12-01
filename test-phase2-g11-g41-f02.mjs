// test-phase2-g11-g41-f02.mjs — Round 3 g11 (g41-F02, 2026-12-01).
// srcF1FetchJson incremented the subrequest counter with no SUB_LIM test,
// so one f1Tick could spend up to 4 fetches past the proactive budget
// (SUB_LIM 45). In-repo precedent: tennis srcTnFetchCached
// `if (runCtx(env).subN >= SUB_LIM) return null;`.
// Regression: with the budget spent, srcF1Results makes ZERO fetches and
// fails over gracefully (ok false, fetch_failed reasons, no throw).
// Run: node test-phase2-g11-g41-f02.mjs (exit 1 on any FAIL)
import { srcF1Results, subReset, subCount } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const JOLPICA_RESULTS = { MRData: { RaceTable: { season: "2026", round: "21", Races: [{ raceName: "Las Vegas Grand Prix", date: "2026-11-22", Results: [
  { position: "1", points: "25", Driver: { givenName: "Max", familyName: "Verstappen" }, Constructor: { name: "Red Bull" }, grid: "1", laps: "50", status: "Finished", Time: { millis: "5259624", time: "1:27:39.624" } },
] }] } } };

let calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  return { ok: true, status: 200, json: async () => JOLPICA_RESULTS, text: async () => "{}" };
};

function fakeEnv() {
  const store = new Map();
  return {
    SRC_F1: "1", _store: store,
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}

// Control: budget fresh -> one fetch, via jolpica.
{
  calls = [];
  const env = fakeEnv();
  subReset(env, 0);
  const a = await srcF1Results(env, "2026", "21", { sessionKey: 9854 });
  ok("F02-1 control: fresh budget fetches Jolpica once", a.ok === true && a.via === "jolpica" && calls.length === 1 && subCount(env) === 1, JSON.stringify(a).slice(0, 150) + " calls=" + calls.length + " subN=" + subCount(env));
}

// Budget spent -> zero fetches, graceful failover, no throw.
{
  calls = [];
  const env = fakeEnv();
  subReset(env, 999); // far past SUB_LIM (45)
  let threw = false, a = null;
  try { a = await srcF1Results(env, "2026", "21", { sessionKey: 9854 }); } catch { threw = true; }
  ok("F02-2 spent budget makes zero fetches", calls.length === 0, "calls=" + calls.join("|"));
  ok("F02-3 spent budget fails gracefully (ok false, via none, fetch_failed reasons, no throw)", threw === false && a && a.ok === false && a.via === "none" && /fetch_failed/.test(a.reason || ""), JSON.stringify(a));
  ok("F02-4 spent budget does not consume further counter", subCount(env) === 999, "subN=" + subCount(env));
}

console.log(`\nphase2-g11-g41-f02: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
