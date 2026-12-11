// test-tick-ttl-renewal-2026-11-28.mjs — tick-lock TTL renewal-gap fix
// (branch (b) of TICK-TTL-DECISION.md): TTL stays 90 s; renewal before every
// step that sleeps or fetches, + a 120 s step-scoped lease before the feed
// step; renewal (b) becomes a token check only after storyDrain.
//
// Covers: renewLeaseOrThrow unit behaviour on a fake env (confirmed loss
// throws LEASE_LOST + logs lease_lost_abort; store down / absent lease
// fails open and never throws; 120 s ttl respected); lease expiry mid-chain
// without renewal (second tick cannot claim while the first renews — no
// double-post); renewal before a 45 s sleep keeps the lease alive across
// the sleep; dead-holder release at the TTL (second tick claims after
// expiry, tickLockRead null); lease_lost stops posting (chain renewal
// steps are bare .then() steps, so the throw skips the remaining steps
// down to the final .catch, and .finally() still releases token-checked).
import { readFileSync } from "node:fs";
import {
  renewLease, renewLeaseOrThrow, LEASE_LOST, claimOnce, pruneClaimMem,
  guardFlush, kcHandle, tickLockRead, TICK_LEASE_TTL,
} from "./worker.js";

let fails = 0;
function ok(name, cond) {
  if (cond) console.log("PASS " + name);
  else { fails++; console.log("FAIL " + name); }
}

// ---------- fake env helpers (same shape as test-tick-lease) ----------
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
// NOTE: kc_mget calls st.get with an ARRAY of keys (the real DO storage
// returns a Map for that); the fake must too, or tickLockRead silently
// falls through to the empty KV map.
function makeDoEnv(doStore, stateMap) {
  const st = {
    get: async (k) => Array.isArray(k) ? new Map(k.map((kk) => [kk, doStore.get(kk)])) : doStore.get(k),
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
function withGuardStore(env) {
  env._guardStore = new Map();
  const s = env.STATE;
  const origPutBatched = s.putBatched.bind(s);
  s.putBatched = async (k, v) => { env._guardStore.set(k, v); await origPutBatched(k, v); };
  return env;
}

// ---------- A. source assertions ----------
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
ok("source: renewLeaseOrThrow defined", src.includes("async function renewLeaseOrThrow"));
ok("source: renewLeaseOrThrow exported", /export \{[^}]*\brenewLeaseOrThrow\b/.test(src));
ok("source: LEASE_LOST sentinel exported", /export \{[^}]*\bLEASE_LOST\b/.test(src));
ok("source: mustCoverTick takes owner token",
  src.includes("async function mustCoverTick(env, dry = false, token = null)"));
ok("source: TICK_LEASE_TTL still 90", TICK_LEASE_TTL === 90);
// Chain renewal points (2), (4), (5) — bare .then() steps, never
// .catch-wrapped, so a confirmed loss skips the remaining steps.
const chainLine = src.split("\n").find((l) => l.includes("kickoffTick(env, false, tickToken)") && l.includes("storyDrain(env)"));
ok("source: chain line exists", typeof chainLine === "string" && chainLine.length > 0);
if (chainLine) {
  ok("source: renewal (2) after kickoffTick, before lineupKoWatch",
    chainLine.indexOf("renewLeaseOrThrow(env, \"tick:lock\", tickToken)") > 0 &&
    chainLine.indexOf("renewLeaseOrThrow(env, \"tick:lock\", tickToken)") < chainLine.indexOf("lineupKoWatch(env)"));
  {
    const mcIdx = chainLine.indexOf("mustCoverTick(env, false, tickToken)");
    const mfIdx = chainLine.indexOf("manualFtTick(env)");
    const r4 = chainLine.indexOf("renewLeaseOrThrow(env, \"tick:lock\", tickToken)", mcIdx);
    ok("source: renewal (4) after mustCoverTick, before manualFtTick",
      mcIdx !== -1 && mfIdx !== -1 && r4 !== -1 && r4 > mcIdx && r4 < mfIdx);
  }
  ok("source: renewal (5) 120s lease before the feed finish step",
    chainLine.includes("renewLeaseOrThrow(env, \"tick:lock\", tickToken, 120)") &&
    chainLine.indexOf("renewLeaseOrThrow(env, \"tick:lock\", tickToken, 120)") < chainLine.indexOf("feedSplitFinish(env, feedStarted)"));
  ok("source: old renewal (b) gone — no bare renewLease for tick:lock in chain",
    !chainLine.includes("renewLease(env, \"tick:lock\", tickToken)"));
  ok("source: token check after storyDrain (tickLockRead, no renewal)",
    chainLine.indexOf("tickLockRead(env)") > chainLine.indexOf("storyDrain(env)") &&
    !chainLine.includes("renewLease(env, \"tick:lock\", tickToken).catch"));
  ok("source: chain renewal steps are not .catch-wrapped",
    !chainLine.includes("renewLeaseOrThrow(env, \"tick:lock\", tickToken).catch") &&
    !chainLine.includes("renewLeaseOrThrow(env, \"tick:lock\", tickToken, 120).catch"));
  ok("source: abort still releases token-checked in .finally()",
    chainLine.includes("unclaimIf(env, \"tick:lock\", tickToken)") &&
    chainLine.indexOf(".finally(") > chainLine.indexOf("tickLockRead(env)"));
}
// BL-04D E10 Q3: the 45 s scorer-retry sleeps (and their pre-sleep lease
// renewals) are GONE — defer/requeue instead of sleeping in the tick.
ok("source: no 45s scorer sleep sites remain (Q3 defer/requeue)",
  !src.includes("setTimeout(res, 45000)") &&
  (src.match(/await renewLeaseOrThrow\(env, "tick:lock", token\); \} catch \(e\) \{ if \(e && e\.code === LEASE_LOST\) return out;/g) || []).length === 0);
ok("source: renewal (a) in kickoffTick still best-effort renewLease",
  src.includes('await renewLease(env, "tick:lock", token)'));

// ---------- B. renewLeaseOrThrow via DO ----------
{
  const doStore = new Map();
  doStore.set("kc:tick:lock", { v: "tok-1", e: Date.now() + 10e3 });
  const env = withGuardStore(makeDoEnv(doStore));
  const before = doStore.get("kc:tick:lock").e;
  let threw = false, res = null;
  try { res = await renewLeaseOrThrow(env, "tick:lock", "tok-1"); } catch { threw = true; }
  ok("renewLeaseOrThrow DO: token match -> true, no throw", !threw && res === true);
  ok("renewLeaseOrThrow DO: token match extends DO expiry",
    doStore.get("kc:tick:lock").e > before);
  // mismatch -> throws LEASE_LOST, logs lease_lost_abort, expiry untouched
  await guardFlush(env);
  const expBefore = doStore.get("kc:tick:lock").e;
  let err = null;
  try { await renewLeaseOrThrow(env, "tick:lock", "tok-2"); } catch (e) { err = e; }
  ok("renewLeaseOrThrow DO: token mismatch -> throws", err !== null);
  ok("renewLeaseOrThrow DO: thrown error carries LEASE_LOST code",
    err && err.code === LEASE_LOST);
  ok("renewLeaseOrThrow DO: mismatch does not extend expiry",
    doStore.get("kc:tick:lock").e === expBefore);
  ok("renewLeaseOrThrow DO: mismatch keeps stored value",
    doStore.get("kc:tick:lock").v === "tok-1");
  const lines = await guardLines(env);
  ok("renewLeaseOrThrow DO: mismatch logs lease_lost_abort",
    lines.some((l) => l.what === "lease_lost_abort"));
  // 120 s lease respected on the DO path
  doStore.set("kc:tick:lock", { v: "tok-1", e: Date.now() + 10e3 });
  const t0 = Date.now();
  await renewLeaseOrThrow(env, "tick:lock", "tok-1", 120);
  const ext = doStore.get("kc:tick:lock").e;
  ok("renewLeaseOrThrow DO: ttl=120 extends expiry to ~120s",
    ext >= t0 + 115e3 && ext <= t0 + 125e3);
}

// ---------- C. renewLeaseOrThrow via KV fallback (DO down) ----------
{
  const map = new Map([["tick:lock", "tok-1"]]);
  const putLog = [];
  const env = withGuardStore({ STATE: makeState(map, putLog), QUOTA: throwingQuota });
  let threw = false, res = null;
  try { res = await renewLeaseOrThrow(env, "tick:lock", "tok-1"); } catch { threw = true; }
  ok("renewLeaseOrThrow KV: token match -> true, no throw", !threw && res === true);
  await guardFlush(env);
  let err = null;
  try { await renewLeaseOrThrow(env, "tick:lock", "tok-2"); } catch (e) { err = e; }
  ok("renewLeaseOrThrow KV: token mismatch -> throws LEASE_LOST",
    err !== null && err.code === LEASE_LOST);
  const lines = await guardLines(env);
  ok("renewLeaseOrThrow KV: mismatch logs lease_lost_abort",
    lines.some((l) => l.what === "lease_lost_abort"));
  // 120 s lease respected on the KV path
  const putLog120 = [];
  const env120 = { STATE: makeState(new Map([["tick:lock", "tok-1"]]), putLog120), QUOTA: throwingQuota };
  await renewLeaseOrThrow(env120, "tick:lock", "tok-1", 120);
  ok("renewLeaseOrThrow KV: ttl=120 re-puts with 120s TTL",
    putLog120.length === 1 && putLog120[0].k === "tick:lock" &&
    putLog120[0].o && putLog120[0].o.expirationTtl === 120);
}

// ---------- D. store down / absent lease / no token -> fail open, never throws ----------
{
  let threw = false, res = null;
  try { res = await renewLeaseOrThrow({ STATE: throwingState, QUOTA: throwingQuota }, "tick:lock", "tok-1"); } catch { threw = true; }
  ok("renewLeaseOrThrow: DO+KV down -> true, never throws", !threw && res === true);
  const emptyDo = withGuardStore(makeDoEnv(new Map()));
  threw = false; res = null;
  try { res = await renewLeaseOrThrow(emptyDo, "tick:lock", "tok-1"); } catch { threw = true; }
  ok("renewLeaseOrThrow: absent lease -> true, never throws", !threw && res === true);
  const env = withGuardStore(makeDoEnv(new Map([["kc:tick:lock", { v: "tok-1", e: Date.now() + 90e3 }]])));
  threw = false; res = null;
  try { res = await renewLeaseOrThrow(env, "tick:lock", null); } catch { threw = true; }
  ok("renewLeaseOrThrow: null token -> true, never throws", !threw && res === true);
  threw = false;
  try { res = await renewLeaseOrThrow(env, "tick:lock", ""); } catch { threw = true; }
  ok("renewLeaseOrThrow: empty token -> true, never throws", !threw && res === true);
}

// ---------- E. lease expiry mid-chain without renewal (no double-post) ----------
// Fake clock: tick A claims at t0 (90 s). At t0+45 s it renews (the
// renewal-before-a-45s-sleep point) -> alive until t0+135 s, so tick B
// cannot claim at t0+100 s. With no further renewal the lease dies at
// t0+135 s and tick B claims at t0+140 s — the dead holder releases at
// the TTL; while it was alive there was never a second holder.
{
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  try {
    const doStore = new Map();
    const env = withGuardStore(makeDoEnv(doStore));
    ok("expiry: tick A claims tick:lock at t0",
      (await claimOnce(env, "tick:lock", 90, "tok-A")) === true);
    fakeNow += 45e3; // +45 s: renewal before the 45 s sleep
    let threw = false, res = null;
    try { res = await renewLeaseOrThrow(env, "tick:lock", "tok-A"); } catch { threw = true; }
    ok("expiry: renewal before the 45s sleep succeeds", !threw && res === true);
    fakeNow += 55e3; // +100 s total: the sleep itself has passed
    ok("expiry: tick B cannot claim at +100s while A renewed (no double-post)",
      (await claimOnce(env, "tick:lock", 90, "tok-B")) === false);
    fakeNow += 40e3; // +140 s total: past the renewed expiry (+135 s), no further renewal
    pruneClaimMem();
    ok("expiry: tickLockRead sees no live holder after expiry",
      (await tickLockRead(env)) === null);
    ok("expiry: tick B claims at +140s — dead holder released at the TTL",
      (await claimOnce(env, "tick:lock", 90, "tok-B")) === true);
    // cleanup: expire B's claim too
    fakeNow += 91e3;
    pruneClaimMem();
  } finally {
    Date.now = realNow;
  }
}

// ---------- F. renewal before a 45 s sleep keeps the lease alive across it ----------
// Same mechanism as E, isolated: without the renewal the lease would die
// at +90 s mid-sleep; with it, the other tick still cannot claim at +91 s.
{
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  try {
    const doStore = new Map();
    const env = withGuardStore(makeDoEnv(doStore));
    await claimOnce(env, "tick:lock", 90, "tok-A");
    fakeNow += 45e3; // time before the sleep
    await renewLeaseOrThrow(env, "tick:lock", "tok-A");
    fakeNow += 46e3; // the 45 s sleep has now elapsed (+91 s total)
    ok("sleep: lease alive at +91s after a pre-sleep renewal (other tick blocked)",
      (await claimOnce(env, "tick:lock", 90, "tok-B")) === false);
    // control: no renewal at all -> the lease dies 90 s after ITS claim
    const doStore2 = new Map();
    const env2 = withGuardStore(makeDoEnv(doStore2));
    await claimOnce(env2, "tick:lock", 90, "tok-A"); // claimed at +91 s
    fakeNow += 91e3; // +182 s total: past env2's +90 s expiry (+181 s)
    pruneClaimMem();
    ok("sleep: control — without any renewal the lease dies at +90s (other tick claims)",
      (await claimOnce(env2, "tick:lock", 90, "tok-B")) === true);
    fakeNow += 91e3;
    pruneClaimMem();
  } finally {
    Date.now = realNow;
  }
}

console.log("done fails=" + fails);
if (fails) process.exitCode = 1;
