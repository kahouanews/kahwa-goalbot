// 2026-12-01 (phase2 g53-F02): claimHeldFb — claimHeld + the D1-outage fallback
// arms. A claim written while D1 was down lives in DO/KV + the d1:fb
// reconciler queue, invisible to claimHeld's D1-only read. Drives the helper
// directly with mock envs (D1 hit/miss/throw, STATE hit/miss/throw, d1:fb
// hit/miss) + a source pin that the goal-after-FT gate calls it.
import { claimHeldFb } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = got.held === want.held && got.unknown === want.unknown;
  if (ok) { pass++; console.log("  PASS", name, "->", JSON.stringify(got)); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
}
function mapState(map, throwOnGet = false) {
  return {
    get: async (k) => { if (throwOnGet) throw new Error("kv down"); return map.has(k) ? map.get(k) : null; },
    put: async (k, v) => { map.set(k, v); },
  };
}
// D1 mock: prepare().bind().first() returns the row (or null), or throws.
function d1Env({ d1Value = undefined, d1Throw = false } = {}) {
  return {
    DB: { prepare: () => ({ bind: () => ({ first: async () => { if (d1Throw) throw new Error("d1 down"); return d1Value === undefined ? null : { value: d1Value }; } }) }) },
    D1_PRIMARY: "true",
  };
}
function mkEnv({ d1, stateMap = new Map(), stateThrow = false } = {}) {
  return { ...d1Env(d1), STATE: mapState(stateMap, stateThrow) };
}
const KEY = "ev:ft:fm1234567";

// (1) D1 miss + d1:fb entry -> held (the D1-error arm: claimOnce queued it).
{
  const m = new Map([[ "d1:fb", JSON.stringify([{ k: KEY, v: "1", exp: Date.now() + 3600000 }]) ]]);
  check("fb-arm-held", await claimHeldFb(mkEnv({ stateMap: m }), KEY), { held: true, unknown: false });
}
// (2) D1 miss + STATE key -> held (the DO-down raw-KV arm).
{
  const m = new Map([[ KEY, "1" ]]);
  check("kv-arm-held", await claimHeldFb(mkEnv({ stateMap: m }), KEY), { held: true, unknown: false });
}
// (3) D1 miss + neither arm -> not held, known.
check("all-miss-not-held", await claimHeldFb(mkEnv(), KEY), { held: false, unknown: false });
// (4) D1 hit -> held (no fallback needed).
check("d1-hit-held", await claimHeldFb(mkEnv({ d1: { d1Value: "1" } }), KEY), { held: true, unknown: false });
// (5) D1 throws -> unknown (claimHeld's fail-closed verdict passes through).
check("d1-throw-unknown", await claimHeldFb(mkEnv({ d1: { d1Throw: true } }), KEY), { held: false, unknown: true });
// (6) D1 miss + STATE unreadable + no fb entry -> unknown (cannot prove "not posted").
check("kv-throw-unknown", await claimHeldFb(mkEnv({ stateThrow: true }), KEY), { held: false, unknown: true });
// (7) D1 miss + STATE unreadable + fb entry present -> UNKNOWN, not held:
// the d1:fb list itself lives in the same unreadable STATE (d1FbList swallows
// the read error and returns []), so neither fallback arm can answer — the
// fail-closed verdict is "unknown" (hold), never "not posted".
{
  const m = new Map([[ "d1:fb", JSON.stringify([{ k: KEY, v: "1", exp: Date.now() + 3600000 }]) ]]);
  check("kv-throw-fb-unknown", await claimHeldFb(mkEnv({ stateMap: m, stateThrow: true }), KEY), { held: false, unknown: true });
}
// (8) D1 off + STATE key -> held (claimHeld's D1-off path).
{
  const m = new Map([[ KEY, "1" ]]);
  check("d1off-kv-held", await claimHeldFb({ STATE: mapState(m) }, KEY), { held: true, unknown: false });
}
// (9) D1 off + all miss -> not held, known.
check("d1off-all-miss", await claimHeldFb({ STATE: mapState(new Map()) }, KEY), { held: false, unknown: false });
// (10) d1:fb entry for a DIFFERENT key -> not held.
{
  const m = new Map([[ "d1:fb", JSON.stringify([{ k: "ev:ft:fm999", v: "1", exp: Date.now() + 3600000 }]) ]]);
  check("fb-other-key-not-held", await claimHeldFb(mkEnv({ stateMap: m }), KEY), { held: false, unknown: false });
}
// (11) The goal-after-FT gate itself calls claimHeldFb for both keys.
{
  const src = readFileSync("./worker.js", "utf8");
  const ok = src.includes('claimHeldFb(env, "ev:ft:fm" + fmid0)') && src.includes('claimHeldFb(env, "mcft:" + fmid0)');
  if (ok) { pass++; console.log("  PASS", "ft-gate-uses-claimHeldFb"); }
  else { fail++; console.log("  FAIL", "ft-gate-uses-claimHeldFb"); }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
