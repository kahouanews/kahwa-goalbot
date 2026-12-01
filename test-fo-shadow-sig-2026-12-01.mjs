// test-fo-shadow-sig-2026-12-01.mjs — phase2 g51-F04: FO_SHADOW_SIG is
// counts-only, so fo:shadow:last goes stale when the pending set changes
// identity but not counts.
//
// Tick 1: pending = {A, B} (both past grace, live worker silent) -> shadow
//   logs WOULD POST A/B and writes fo:shadow:last naming A/B.
// Tick 2: pending = {C, D} (same counts, live still silent) -> the stored
//   record must be REWRITTEN naming C/D. On the old counts-only sig the
//   write is skipped and fo:shadow:last keeps naming A/B with the old `at`.
//
// Run: node test-fo-shadow-sig-2026-12-01.mjs   (exit 1 on any FAIL)
import { __foTest } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const liveLastOk = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // live worker silent for 1h
globalThis.fetch = async (url) => {
  if (String(url).includes("?zstat=1")) {
    return { ok: true, status: 200, json: async () => ({ lastOk: { t: liveLastOk } }) };
  }
  return realFetch(url);
};

function makeEnv() {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  return { STATE, LIVE_URL: "https://live.example.invalid", _store: store };
}
const ev = (uri) => ({ uri, kind: "goal", actor: "algeria.goalbot.dev", eventTime: new Date(Date.now() - 10 * 60 * 1000).toISOString(), message: "test " + uri });
async function shadowLast(env) {
  const raw = await env.STATE.get("fo:shadow:last");
  return raw ? JSON.parse(raw) : null;
}

{
  const env = makeEnv();
  await env.STATE.put("fo:pending", JSON.stringify([ev("evA"), ev("evB")]));
  const out1 = await __foTest.foEvaluate(env);
  check("tick1: both events wouldPost", out1.wouldPost.length === 2 && out1.wouldPost.includes("evA") && out1.wouldPost.includes("evB"), JSON.stringify(out1.wouldPost));
  const s1 = await shadowLast(env);
  check("tick1: fo:shadow:last written naming A/B", !!s1 && s1.wouldPost.includes("evA") && s1.wouldPost.includes("evB"), JSON.stringify(s1 && s1.wouldPost));
  // Tick 2: same counts (pending 2, wouldPost 2), different identity, live still silent.
  await env.STATE.put("fo:pending", JSON.stringify([ev("evC"), ev("evD")]));
  const out2 = await __foTest.foEvaluate(env);
  check("tick2: both new events wouldPost", out2.wouldPost.length === 2 && out2.wouldPost.includes("evC") && out2.wouldPost.includes("evD"), JSON.stringify(out2.wouldPost));
  check("tick2: counts identical to tick1 (the stale-sig trigger)", out2.pending === out1.pending && out2.wouldPost.length === out1.wouldPost.length && out2.liveLastOk === out1.liveLastOk);
  const s2 = await shadowLast(env);
  check("tick2: fo:shadow:last REWRITTEN naming C/D", !!s2 && s2.wouldPost.includes("evC") && s2.wouldPost.includes("evD") && !s2.wouldPost.includes("evA"), JSON.stringify(s2 && s2.wouldPost));
  check("tick2: fo:shadow:last timestamp refreshed", !!s2 && !!s1 && s2.at >= s1.at, "at1=" + (s1 && s1.at) + " at2=" + (s2 && s2.at));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
