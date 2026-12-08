// test-perfile-followup-f-2026-11-30.mjs — per-file fix program, follow-up (f)
// (worker.js live L5389–L5426 at a0d04e03: foPost).
//
// F1 — foPost burns an AP slot on a refused webhook (live L5409 + L5413):
//   the apcount increment runs BEFORE makeAccept, and the !accepted path
//   falls through to Make with NO refund — unlike the Make path in the same
//   function, which refunds `mon` on make_failed (live L5425), and unlike
//   koPublish, fixed the same way by g85's PR #166 (refund apcount on
//   !accepted, mirroring Make). Every refused AP webhook in the failover
//   path permanently burned one of the 900 monthly AP slots, so a sustained
//   AP outage exhausted the cap and forced premature Make fallback.
//   Fix: refund apcount (max(0, current - 1)) on the !accepted path,
//   mirroring PR #166's koPublish refund exactly.
//   Proof: foPost with a refusing AP webhook returns "failed" (no Make
//   webhook configured) and leaves apcount at 0. Pre-fix it leaves 1.
//   Guard: an ACCEPTED AP webhook keeps apcount at 1 (no refund on success).
//
// Run: node test-perfile-followup-f-2026-11-30.mjs   (exit 1 on any FAIL)
import { __foTest } from "./worker.js";

const { foPost } = __foTest;

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra));
  cond ? pass++ : fail++;
};

// ---------- fake env (Map KV; KV_BUDGET false keeps claimOnce on the KV path) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ...vars, STATE, _store: store };
}

const AP_URL = "https://example.invalid/ap";
const mon = "count:" + new Date().toISOString().slice(0, 7);
const apk = "apcount:" + new Date().toISOString().slice(0, 7);

// ---------- fetch stub: AP webhook refuses (502) or accepts (200); rest 404 ----------
// bufferPost's chain (zernio/woop/hermoso/shapeless) sees only 404s with no
// credentials configured, so it returns false and foPost reaches the AP leg.
let apMode = "refuse";
let apCalls = 0;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u === AP_URL) {
    apCalls++;
    if (apMode === "accept") return { ok: true, status: 200, json: async () => ({}), text: async () => "{}" };
    return { ok: false, status: 502, json: async () => ({}), text: async () => "" };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
};

const ev = (uri) => ({
  uri, kind: "ft", actor: "test", eventTime: new Date().toISOString(),
  message: "اختبار نهاية المباراة", full: "🔔 نهاية المباراة: اختبار",
});

// ---------- F1: refused AP webhook refunds the AP counter ----------
{
  const env = makeEnv({ ENABLED: "true", AP_WEBHOOK: AP_URL, AP_OVERFLOW: "true", MONTHLY_CAP: "480" });
  env._store.set(mon, "480"); // monthly cap reached -> AP overflow path is taken
  apMode = "refuse"; apCalls = 0;
  const res = await foPost(env, ev("fo:test:refuse:1"));
  ok("F1 refused AP webhook: foPost returns failed (no Make configured)", res === "failed", JSON.stringify(res));
  ok("F1 AP webhook was actually attempted", apCalls === 1, "apCalls=" + apCalls);
  ok("F1 apcount refunded to 0 after the refusal (no quota burned)",
    env._store.get(apk) === "0", "apcount=" + JSON.stringify(env._store.get(apk)));
}

// ---------- Guard: accepted AP webhook keeps the count ----------
{
  const env = makeEnv({ ENABLED: "true", AP_WEBHOOK: AP_URL, AP_OVERFLOW: "true", MONTHLY_CAP: "480" });
  env._store.set(mon, "480");
  apMode = "accept"; apCalls = 0;
  const res = await foPost(env, ev("fo:test:accept:1"));
  ok("F1-guard accepted AP webhook: foPost returns ap_accepted", res === "ap_accepted", JSON.stringify(res));
  ok("F1-guard AP webhook was attempted", apCalls === 1, "apCalls=" + apCalls);
  ok("F1-guard apcount stays 1 after acceptance (no refund on success)",
    env._store.get(apk) === "1", "apcount=" + JSON.stringify(env._store.get(apk)));
}

// ---------- source pin ----------
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
ok("S1 foPost refunds apcount on the ap_failed path (via refundMonthly — the ONE refund path, worker.js:21, Q-004 G3-F04)",
  (() => { const fo = src.slice(src.indexOf("async function foPost"), src.indexOf("async function foEvaluate")); return fo.includes("await refundMonthly(env, apk);"); })());

console.log(`\nperfile-followup-f: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
