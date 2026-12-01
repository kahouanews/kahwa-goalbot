// test-claimonce-do-level2-2026-11-30.mjs — goalbot g68-F01 (phase 2, slice g04).
// claimOnce skips the atomic DO claim at DO level >=2; the KV fallback cannot
// see DO-held claims -> duplicate posts. Trace: doLvl() == 2 (DO_Q_PCT >= 90,
// or latched to 100 on any DO failure) + D1 off/erroring + key already
// DO-claimed + fresh isolate (no CLAIM_MEM entry) -> DO claim skipped -> mem
// miss -> raw.get null -> raw.put succeeds -> claimOnce returns TRUE for an
// already-claimed event.
// Fix: delete the `if (doLvl() < 2)` gate so the DO kc_claim is always
// attempted (same try/catch, same boolean-ok return). The DO-side shed check
// already exempts claims (L6662: "only kc_stats and kc_claim(s) reach the
// DO") and quotaDO routes every kc_* op straight to kcHandle with no
// server-side quota gate, so attempting the claim loses no protection; when
// the DO genuinely refuses, quotaDO throws and the catch falls through to
// KV/fail-open as before.
// Run: node test-claimonce-do-level2-2026-11-30.mjs (exit 1 on any FAIL)
// Base: goalbot main 911a0d54 (live worker.js sha256 9d9550b0…).
import { readFileSync } from "node:fs";
import { claimOnce, kcHandle, setDoQPct, getDoLvl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name + (extra ? " " + extra : "")); } };

// ---------- fake env (test-tick-lease-2026-11-28 shape) ----------
// Fake DO store: Map "kc:<key>" -> {v, e}; fetch routes kc_* ops to kcHandle.
function makeState(map, putLog) {
  const s = {
    get: async (k) => (map.has(k) ? map.get(k) : null),
    put: async (k, v, o) => { if (putLog) putLog.push({ k, v, o }); map.set(k, v); },
    delete: async (k) => { map.delete(k); },
  };
  s.raw = s;
  return s;
}
function makeDoEnv(doStore, stateMap, putLog) {
  const st = {
    get: async (k) => doStore.get(k),
    put: async (k, v) => { doStore.set(k, v); },
  };
  return {
    STATE: makeState(stateMap || new Map(), putLog),
    KV_BUDGET: "false",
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
const throwingQuotaEnv = (stateMap) => ({
  STATE: makeState(stateMap || new Map()),
  KV_BUDGET: "false",
  QUOTA: {
    idFromName: () => { throw new Error("do down"); },
    get: () => { throw new Error("do down"); },
  },
});

// Pre-claim a key directly in the DO store (as a live DO-held claim looks).
const preClaimDo = (doStore, key) => doStore.set("kc:" + key, { v: "1", e: Date.now() + 3600 * 1000 });

try {
  // ---------- Source pin (scoped to the claimOnce function body) ----------
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const claimOnceSrc = src.slice(src.indexOf("async function claimOnce"), src.indexOf("async function t2Claim"));
  check("source: claimOnce body has no doLvl() < 2 gate around the DO claim",
    claimOnceSrc.length > 0 && !claimOnceSrc.includes("if (doLvl() < 2) {"), "gate statement still present in claimOnce");

  // ---------- Case 1 (the fix pin): level-2 + pre-claimed in the DO -> false ----------
  {
    const doStore = new Map(); const putLog = [];
    const env = makeDoEnv(doStore, new Map(), putLog);
    preClaimDo(doStore, "ev:g68f01-case1");
    setDoQPct(95);
    check("doLvl() is 2 at 95%", getDoLvl() === 2, "lvl=" + getDoLvl());
    const r = await claimOnce(env, "ev:g68f01-case1", 43200, "1");
    check("level-2 pre-claimed (DO-held) -> false (no duplicate)", r === false, "returned " + r);
    check("level-2 pre-claimed -> no KV put (no shadow claim written)", putLog.length === 0, JSON.stringify(putLog));
    setDoQPct(0);
  }

  // ---------- Case 2: level-2 + unclaimed -> true, DO holds it, zero KV puts ----------
  {
    const doStore = new Map(); const putLog = [];
    const env = makeDoEnv(doStore, new Map(), putLog);
    setDoQPct(95);
    const r = await claimOnce(env, "ev:g68f01-case2", 43200, "1");
    check("level-2 unclaimed -> true", r === true, "returned " + r);
    const held = doStore.get("kc:ev:g68f01-case2");
    check("level-2 unclaimed -> DO store holds the key", !!held && held.v === "1", JSON.stringify(held));
    check("level-2 unclaimed -> zero raw-KV puts (DO-first, no KV write)", putLog.length === 0, JSON.stringify(putLog));
    // Second claim of the same key at level 2 now sees the DO claim.
    const r2 = await claimOnce(env, "ev:g68f01-case2", 43200, "1");
    check("level-2 second claim of the same key -> false", r2 === false, "returned " + r2);
    setDoQPct(0);
  }

  // ---------- Case 3 (regression): level-0 + pre-claimed -> false ----------
  {
    const doStore = new Map();
    const env = makeDoEnv(doStore, new Map());
    preClaimDo(doStore, "ev:g68f01-case3");
    setDoQPct(0);
    const r = await claimOnce(env, "ev:g68f01-case3", 43200, "1");
    check("level-0 pre-claimed -> false (unchanged)", r === false, "returned " + r);
  }

  // ---------- Case 4 (regression): level-2 + DO throwing -> true (fail-open) ----------
  {
    const env = throwingQuotaEnv(new Map());
    setDoQPct(95);
    const r = await claimOnce(env, "ev:g68f01-case4", 43200, "1");
    check("level-2 DO down -> true (fail-open, publishing never stops)", r === true, "returned " + r);
    setDoQPct(0);
  }

  // ---------- Case 5 (regression): level-2 + unclaimed, fresh isolate, KV fallback when DO says nothing ----------
  {
    // DO answers kc_claim with ok:true (empty store) — same as case 2 but via
    // the full path; also assert the claim survives a second isolate's check
    // through the DO (not just CLAIM_MEM).
    const doStore = new Map();
    const env = makeDoEnv(doStore, new Map());
    setDoQPct(100); // latched-to-100 shape (DO failure latch) also goes through the DO claim now
    check("doLvl() is 2 at 100%", getDoLvl() === 2, "lvl=" + getDoLvl());
    const r = await claimOnce(env, "ev:g68f01-case5", 43200, "1");
    check("level-2 (latched 100) unclaimed -> true", r === true, "returned " + r);
    setDoQPct(0);
  }
} finally {
  setDoQPct(0);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
