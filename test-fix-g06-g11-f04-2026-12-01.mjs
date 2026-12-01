// test-fix-g06-g11-f04-2026-12-01.mjs — kahwa-goalbot-g11-F04 (latent C):
// d1Cleanup's comment promises "a failed pass retries next hour", but the
// outer-catch path never set D1_CLEANUP_AT, so a failing pass re-ran on
// every tick. Fix: the timestamp is set in the outer catch (a finally on
// the whole try would also reset it on the throttled early return,
// postponing the next cleanup indefinitely). The outer catch is reachable
// in live code only via a throwing DB binding (del() swallows every
// statement error), so the test drives it with a Proxy env whose DB getter
// throws once, then behaves. NOTE: D1_CLEANUP_AT is module-level per
// process, so the throttle scenarios run in dependency order in this file.
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g11-f04-2026-12-01.mjs
import { d1Cleanup } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };

// Recording MockD1: d1Run calls db.prepare(sql).bind(...).run().
function recordingD1() {
  const statements = [];
  const db = {
    prepare: (sql) => ({ bind: (..._p) => ({ run: async () => { statements.push(sql); return { success: true }; } }) }),
  };
  return { db, statements };
}
function fakeState() {
  const m = new Map();
  const s = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
  s.raw = s; return { s, m };
}

// THE fix pin (must run FIRST in this process: the throttle is module-level).
// Call 1: the DB getter throws once (d1On throws -> outer catch).
// Call 2: the getter now behaves; patched -> throttled (0 statements),
// pristine -> runs the whole pass (9 DELETE statements).
{
  const { db, statements } = recordingD1(), { s } = fakeState();
  let threwOnce = false;
  const target = { DB: db, D1_PRIMARY: "true", STATE: s };
  const env = new Proxy(target, {
    get(t, prop) {
      if (prop === "DB" && !threwOnce) { threwOnce = true; throw new Error("DB binding boom (once)"); }
      return Reflect.get(t, prop);
    },
  });
  let call1Threw = false;
  try { await d1Cleanup(env); } catch { call1Threw = true; }
  ok("F04: failing pass never throws (contract)", !call1Threw);
  const before = statements.length;
  await d1Cleanup(env);
  ok("F04: second call after a failed pass is throttled (0 statements)", statements.length === before, `statements=${statements.length - before} (expected 0)`);
}
// Control: D1-off is a no-op and never throws (unchanged behaviour; the
// D1-off early return precedes the throttle check, so it is independent
// of the throttle state set by the pin above).
{
  const { db, statements } = recordingD1(), { s } = fakeState();
  const env = { DB: db, D1_PRIMARY: "false", STATE: s };
  let threw = false;
  try { await d1Cleanup(env); } catch { threw = true; }
  ok("F04 control: D1-off -> no-op, no statements, never throws", !threw && statements.length === 0, `statements=${statements.length}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
