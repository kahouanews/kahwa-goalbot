// test-phase2-g12-forecord.mjs — Phase 2 g12 (g50-F02, 2026-12-01).
// foRecord's bare catch {} dropped the event silently on any error (a KV
// throw on the read, or a corrupt fo:pending value failing to parse), with
// zero diagnostic trace — failover coverage for that event vanished.
// Fix: the catch logs a "fo_record_fail" guard line (the function still
// never throws). The corrupt-value self-heal lives in foEvaluate (wg13-F03)
// and is asserted as a control here.
// Run: node test-phase2-g12-forecord.mjs (exit 1 on any FAIL)
import { __foTest, guardFlush } from "./worker.js";

const { foRecord, foEvaluate } = __foTest;

// foEvaluate probes the live worker (?zstat) via fetch in some paths — stub it.
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => "" });

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const captured = [];
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ...vars, STATE, _store: store, captured };
}
async function guardLines(env) {
  await guardFlush(env);
  const put = env.captured.find(([k]) => k === "guard:log");
  return put ? JSON.parse(put[1]) : [];
}
async function drain(env) { await guardFlush(env); env.captured.length = 0; }

const ev = (uri) => ({
  uri, kind: "ft", actor: "test", eventTime: new Date().toISOString(),
  message: "اختبار نهاية المباراة", full: "🔔 نهاية المباراة: اختبار",
});

// ---------- (a) KV throw on the read: resolves, logs fo_record_fail ----------
{
  const env = makeEnv();
  const realGet = env.STATE.get;
  let throwLeft = 1; // one-shot: models a transient KV blip on the fo:pending read; the store is healthy again when the guard line flushes
  env.STATE.get = async (k) => { if (throwLeft > 0) { throwLeft--; throw new Error("kv down (injected)"); } return realGet(k); };
  env.STATE.raw = env.STATE;
  await drain(env);
  let threw = false;
  try { await foRecord(env, ev("fo:test:rec:throw:1")); } catch { threw = true; }
  ok("foRecord with a throwing store still never throws", threw === false, "");
  const lines = await guardLines(env);
  ok("foRecord KV throw writes a fo_record_fail guard line", lines.some((l) => l.what === "fo_record_fail"), JSON.stringify(lines.map((l) => l.what)));
}

// ---------- (b) corrupt fo:pending: logs fo_record_fail, leaves the value for foEvaluate to heal ----------
{
  const env = makeEnv();
  env._store.set("fo:pending", "not-json{");
  await drain(env);
  await foRecord(env, ev("fo:test:rec:corrupt:1"));
  const lines = await guardLines(env);
  ok("foRecord on corrupt fo:pending writes a fo_record_fail guard line", lines.some((l) => l.what === "fo_record_fail"), JSON.stringify(lines.map((l) => l.what)));
  ok("foRecord does not overwrite the corrupt value itself", env._store.get("fo:pending") === "not-json{", JSON.stringify(env._store.get("fo:pending")));
  const res = await foEvaluate(env);
  ok("foEvaluate self-heals the corrupt value to [] (wg13-F03 control)", env._store.get("fo:pending") === "[]", JSON.stringify(env._store.get("fo:pending")) + " " + JSON.stringify(res));
}

// ---------- (c) control: healthy record still works, no failure line ----------
{
  const env = makeEnv();
  await drain(env);
  await foRecord(env, ev("fo:test:rec:ok:1"));
  const list = JSON.parse(env._store.get("fo:pending") || "[]");
  ok("healthy foRecord records the event", list.length === 1 && list[0].uri === "fo:test:rec:ok:1", JSON.stringify(list));
  const lines = await guardLines(env);
  ok("healthy foRecord writes no fo_record_fail line", !lines.some((l) => l.what === "fo_record_fail"), JSON.stringify(lines.map((l) => l.what)));
}

console.log(`\nphase2-g12-forecord: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
