// test-phase2-g12-fopost-throw.mjs — Phase 2 g12 (g50-F01, 2026-12-01).
// foPost took the failover claim first, then did unguarded env.STATE
// reads/writes; any throw after the claim fell into the bare outer catch and
// returned "failed" WITHOUT releasing the claim. The 12 h claim outlived the
// 30-min retry window, so the next tick hit "dup" and foEvaluate dropped the
// never-posted event.
// Fix: the catch releases the claim (when taken) and logs "failover_throw",
// so the next tick can retry inside MAX_AGE.
// Run: node test-phase2-g12-fopost-throw.mjs (exit 1 on any FAIL)
import { __foTest, guardFlush } from "./worker.js";

const { foPost } = __foTest;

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

// bufferPost's chain sees only 404s with no credentials configured, so it
// returns false and foPost reaches the STATE reads below.
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => "" });

const ev = (uri) => ({
  uri, kind: "ft", actor: "test", eventTime: new Date().toISOString(),
  message: "اختبار نهاية المباراة", full: "🔔 نهاية المباراة: اختبار",
});

// ---------- (1) one-shot KV throw on the count: read: failed, claim released, retry works ----------
{
  const env = makeEnv({ ENABLED: "true" });
  const mon = "count:" + new Date().toISOString().slice(0, 7);
  let throwLeft = 1;
  const realGet = env.STATE.get;
  env.STATE.get = async (k, fmt) => {
    if (k === mon && throwLeft > 0) { throwLeft--; throw new Error("kv down (injected)"); }
    return realGet(k, fmt);
  };
  env.STATE.raw = env.STATE;
  await guardFlush(env); env.captured.length = 0; // drain anything earlier
  const r1 = await foPost(env, ev("fo:test:throw:1"));
  ok("throw after claim: foPost returns failed (never throws)", r1 === "failed", JSON.stringify(r1));
  const lines = await guardLines(env);
  ok("throw after claim: a failover_throw guard line is written", lines.some((l) => l.what === "failover_throw"), JSON.stringify(lines.map((l) => l.what)));
  const r2 = await foPost(env, ev("fo:test:throw:1"));
  ok("retry tick is NOT dup (claim was released, event can retry)", r2 !== "dup", JSON.stringify(r2));
  ok("retry tick runs the chain again (failed, no webhooks configured)", r2 === "failed", JSON.stringify(r2));
}

// ---------- (2) control: healthy failure still releases the claim (unchanged) ----------
{
  const env = makeEnv({ ENABLED: "true" });
  const r1 = await foPost(env, ev("fo:test:healthy:1"));
  ok("healthy failure returns failed", r1 === "failed", JSON.stringify(r1));
  const r2 = await foPost(env, ev("fo:test:healthy:1"));
  ok("healthy failure retry is not dup either", r2 !== "dup", JSON.stringify(r2));
}

// ---------- (3) source pin: the catch releases the claim ----------
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
{
  const fo = src.slice(src.indexOf("async function foPost"), src.indexOf("async function foEvaluate"));
  ok("foPost catch releases the claim (unclaim in the catch block)", /catch \(e\) \{[^}]*if \(claimed\) \{ try \{ await unclaim\(env, ck\)/.test(fo), "");
  ok("foPost catch logs failover_throw", fo.includes('"failover_throw"'), "");
}

console.log(`\nphase2-g12-fopost-throw: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
