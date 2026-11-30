// test-b3q2-coach-cache-key.mjs — GPT-6.2 Astra B3 Q2 test file, adopted per G-B3-6
// (B3-TRIO-COMPARISON.md) with ONE correction: GPT asserts the put key as
// "coach3:Borussia Dortmund" (Fable's raw-string form). The comparison settled Opus's
// form "coach3:" + teamKey(team).k = "coach3:borussia dortmund" — that is what is
// asserted here. The coach2-not-read assertion stands as written.
// NOTE: the fake env's STATE.get returns null, so coachOf proceeds to a live Wikipedia
// fetch; the assertions only inspect the recorded keys, so the test holds whether the
// fetch succeeds or fails (no put is made on a failed lookup, P1-11 rule).
import { coachOf } from "./worker.js";
let pass = 0, fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + " " + name); cond ? pass++ : fail++; };
const seen = [];
const env = {
  STATE: {
    get: async (k) => { seen.push(["get", k]); return null; },
    put: async (k, v, opt) => { seen.push(["put", k, v, opt.expirationTtl]); }
  }
};
await coachOf(env, "Borussia Dortmund");
ok("coach2 cache is not read", !seen.some((x) => x[1] && x[1].startsWith("coach2:")));
ok("coach3 cache is read/written", seen.some((x) => x[1] === "coach3:borussia dortmund"));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
