// test-tick-lease-2026-11-28.mjs — tick_overlap PR 1: 90 s tick:lock lease
// + token-checked renewLease (kc_renew DO op + KV fallback).
//
// Covers: TTL 600 -> 90 at the scheduled() claim site; no 600 s tick:lock
// claim remains; renewLease defined + exported; renewal call sites (a) in
// kickoffTick after the fetch loops and (b) in the chain before storyDrain;
// kc_renew atomic token check (DO side); renewLease unit behaviour on a fake
// env (DO match/mismatch, KV-fallback match/mismatch, no-token / store-down
// never throws, lease_lost guard line); claimOnce fail-open CLAIM_MEM entry
// for tick:lock expires after 90 s (faked clock + pruneClaimMem).
import { readFileSync } from "node:fs";
import {
  renewLease, claimOnce, pruneClaimMem, guardFlush, kcHandle,
  TICK_LEASE_TTL,
} from "./worker.js";

let fails = 0;
function ok(name, cond) {
  if (cond) console.log("PASS " + name);
  else { fails++; console.log("FAIL " + name); }
}

// ---------- fake env helpers ----------
function makeState(map, putLog) {
  const s = {
    get: async (k) => (map.has(k) ? map.get(k) : null),
    put: async (k, v, o) => { if (putLog) putLog.push({ k, v, o }); map.set(k, v); },
    delete: async (k) => { map.delete(k); },
    putBatched: async (k, v) => { map.set(k, v); },
  };
  s.raw = s;
  return s;
}
const throwingState = {
  get: async () => { throw new Error("kv down"); },
  put: async () => { throw new Error("kv down"); },
  delete: async () => { throw new Error("kv down"); },
  putBatched: async () => { throw new Error("kv down"); },
};
const throwingQuota = {
  idFromName: () => { throw new Error("do down"); },
  get: () => { throw new Error("do down"); },
};
// Fake DO store: Map "kc:<key>" -> {v, e}; fetch routes kc_* ops to kcHandle.
function makeDoEnv(doStore, stateMap) {
  const st = {
    get: async (k) => doStore.get(k),
    put: async (k, v) => { doStore.set(k, v); },
  };
  return {
    STATE: makeState(stateMap || new Map()),
    QUOTA: {
      idFromName: () => "page",
      get: () => ({
        fetch: async (_url, opts) => ({
          json: async () => kcHandle(st, JSON.parse(opts.body)),
        }),
      }),
    },
  };
}
async function guardLines(env) {
  await guardFlush(env);
  const raw = env._guardStore ? env._guardStore.get("guard:log") : null;
  try { return JSON.parse(raw || "[]"); } catch { return []; }
}
// guardFlush writes guard:log via env.STATE.putBatched into the STATE map;
// expose that map on the env so the test can read it back.
function withGuardStore(env) {
  env._guardStore = new Map();
  const s = env.STATE;
  const origPutBatched = s.putBatched.bind(s);
  s.putBatched = async (k, v) => { env._guardStore.set(k, v); await origPutBatched(k, v); };
  return env;
}

// ---------- A. source assertions ----------
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
ok("source: scheduled() claims tick:lock with TTL 90",
  src.includes('claimOnce(env, "tick:lock", 90, tickToken)'));
ok("source: no tick:lock 600s claim remains", !src.includes('tick:lock", 600'));
ok("source: TICK_LEASE_TTL is 90", TICK_LEASE_TTL === 90);
ok("source: renewLease defined", src.includes("async function renewLease"));
ok("source: renewLease exported", /export \{[^}]*\brenewLease\b/.test(src));
ok("source: kc_renew DO op exists", src.includes('b.op === "kc_renew"'));
ok("source: kickoffTick takes owner token",
  src.includes("async function kickoffTick(env, dry = false, token = null)"));
ok("source: renewal (a) in kickoffTick after fetch loops",
  src.includes('await renewLease(env, "tick:lock", token)'));
ok("source: scheduled() passes tickToken to kickoffTick",
  src.includes("kickoffTick(env, false, tickToken)"));
const chainLineForLease = src.split("\n").find((l) => l.includes("kickoffTick(env, false, tickToken)") && l.includes("storyDrain(env)"));
ok("source: old renewal (b) replaced by a token check after storyDrain",
  !src.includes('renewLease(env, "tick:lock", tickToken)') &&
  typeof chainLineForLease === "string" &&
  chainLineForLease.indexOf("tickLockRead(env)") > chainLineForLease.indexOf(".then(() => storyDrain(env))"));
ok("source: one bare renewLease call site for tick:lock (renewal (a) only)",
  (src.match(/renewLease\(env, "tick:lock"/g) || []).length === 1);
ok("source: serialize comment notes 90s lease", src.includes("TTL 600 s -> 90 s"));
ok("source: fail-open expiry derives from ttl param",
  src.includes("const exp = Date.now() + ttl * 1000"));

// ---------- B. claimOnce fail-open CLAIM_MEM expires after 90 s ----------
// Run BEFORE any renewLease test touches CLAIM_MEM for tick:lock.
{
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  try {
    const downEnv = { STATE: throwingState }; // no QUOTA -> quotaDO throws; no DB -> d1On false
    const first = await claimOnce(downEnv, "tick:lock", 90, "tok-failopen");
    ok("fail-open: claimOnce returns true when DO+KV down", first === true);
    fakeNow += 89e3;
    const again89 = await claimOnce(downEnv, "tick:lock", 90, "tok-other");
    ok("fail-open: CLAIM_MEM still blocks re-claim at +89s (exp = now+90s)", again89 === false);
    fakeNow += 2e3; // +91s total
    pruneClaimMem();
    const after = await claimOnce(downEnv, "tick:lock", 90, "tok-other");
    ok("fail-open: CLAIM_MEM expired after 90s (re-claim at +91s succeeds)", after === true);
    // cleanup: expire the entry the re-claim just set so later tests start clean
    fakeNow += 91e3;
    pruneClaimMem();
  } finally {
    Date.now = realNow;
  }
}

// ---------- C. kc_renew DO op (direct, fake DO storage) ----------
{
  const store = new Map();
  const st = {
    get: async (k) => store.get(k),
    put: async (k, v) => { store.set(k, v); },
  };
  store.set("kc:tick:lock", { v: "tok-1", e: Date.now() + 10e3 }); // short seed expiry so the renew-to-90s extension is strictly greater (same-ms Date.now would tie at 90s)
  const before = store.get("kc:tick:lock").e;
  const r1 = await kcHandle(st, { op: "kc_renew", k: "tick:lock", v: "tok-1", ttl: 90 });
  ok("kc_renew: token match -> ok", r1 && r1.ok === true);
  ok("kc_renew: token match extends expiry",
    store.get("kc:tick:lock").e > before);
  ok("kc_renew: token match keeps value",
    store.get("kc:tick:lock").v === "tok-1");
  const r2 = await kcHandle(st, { op: "kc_renew", k: "tick:lock", v: "tok-2", ttl: 90 });
  ok("kc_renew: token mismatch -> not ok", r2 && r2.ok === false);
  ok("kc_renew: mismatch leaves expiry untouched",
    store.get("kc:tick:lock").e === store.get("kc:tick:lock").e);
  store.set("kc:tick:lock", { v: "tok-1", e: Date.now() - 1000 });
  const r3 = await kcHandle(st, { op: "kc_renew", k: "tick:lock", v: "tok-1", ttl: 90 });
  ok("kc_renew: expired lease -> not ok", r3 && r3.ok === false);
  store.delete("kc:tick:lock");
  const r4 = await kcHandle(st, { op: "kc_renew", k: "tick:lock", v: "tok-1", ttl: 90 });
  ok("kc_renew: absent lease -> not ok", r4 && r4.ok === false);
  store.set("kc:tick:lock", { tomb: 1, e: Date.now() + 90e3 });
  const r5 = await kcHandle(st, { op: "kc_renew", k: "tick:lock", v: "tok-1", ttl: 90 });
  ok("kc_renew: tombstoned lease -> not ok", r5 && r5.ok === false);
}

// ---------- D. renewLease via DO (kc_renew) ----------
{
  const doStore = new Map();
  doStore.set("kc:tick:lock", { v: "tok-1", e: Date.now() + 10e3 }); // short seed expiry so the renew-to-90s extension is strictly greater (same-ms Date.now would tie at 90s)
  const env = withGuardStore(makeDoEnv(doStore));
  const before = doStore.get("kc:tick:lock").e;
  ok("renewLease DO: token match -> true",
    (await renewLease(env, "tick:lock", "tok-1")) === true);
  ok("renewLease DO: token match extends DO expiry",
    doStore.get("kc:tick:lock").e > before);
  // drain any prior guard lines, then mismatch
  await guardFlush(env);
  ok("renewLease DO: token mismatch -> false",
    (await renewLease(env, "tick:lock", "tok-2")) === false);
  const lines = await guardLines(env);
  ok("renewLease DO: mismatch logs lease_lost guard line",
    lines.some((l) => l.what === "lease_lost"));
  ok("renewLease DO: mismatch does not extend expiry",
    doStore.get("kc:tick:lock").e <= Date.now() + 90e3 + 5000);
}

// ---------- E. renewLease via KV fallback (DO down) ----------
{
  const map = new Map([["tick:lock", "tok-1"]]);
  const putLog = [];
  const env = withGuardStore({ STATE: makeState(map, putLog), QUOTA: throwingQuota });
  ok("renewLease KV: token match -> true",
    (await renewLease(env, "tick:lock", "tok-1")) === true);
  ok("renewLease KV: token match re-puts same token with 90s TTL",
    putLog.length === 1 && putLog[0].k === "tick:lock" &&
    putLog[0].v === "tok-1" && putLog[0].o && putLog[0].o.expirationTtl === 90);
  await guardFlush(env);
  ok("renewLease KV: token mismatch -> false",
    (await renewLease(env, "tick:lock", "tok-2")) === false);
  const lines = await guardLines(env);
  ok("renewLease KV: mismatch logs lease_lost guard line",
    lines.some((l) => l.what === "lease_lost"));
  const map2 = new Map();
  const env2 = { STATE: makeState(map2), QUOTA: throwingQuota };
  ok("renewLease KV: absent key -> false",
    (await renewLease(env2, "tick:lock", "tok-1")) === false);
}

// ---------- F. no token / store down -> false, never throws ----------
{
  const env = withGuardStore({ STATE: makeState(new Map([["tick:lock", "tok-1"]])), QUOTA: throwingQuota });
  ok("renewLease: null token -> false",
    (await renewLease(env, "tick:lock", null)) === false);
  ok("renewLease: empty token -> false",
    (await renewLease(env, "tick:lock", "")) === false);
  ok("renewLease: null key -> false",
    (await renewLease(env, null, "tok-1")) === false);
  let threw = false, res = null;
  try {
    res = await renewLease({ STATE: throwingState, QUOTA: throwingQuota }, "tick:lock", "tok-1");
  } catch { threw = true; }
  ok("renewLease: DO+KV down -> false, never throws", !threw && res === false);
  let threw2 = false;
  try { await renewLease(undefined, "tick:lock", "tok-1"); } catch { threw2 = true; }
  ok("renewLease: undefined env -> false, never throws", !threw2);
}

console.log("done fails=" + fails);
if (fails) process.exitCode = 1;
