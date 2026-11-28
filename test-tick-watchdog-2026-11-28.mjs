// test-tick-watchdog-2026-11-28.mjs — tick_overlap watchdog (PR 4, agreed design TICK-MSG3-COMPARISON.md §6).
//
// What PR 4 adds (worker.js, scheduled() + claimOnce only):
//   - tick_lock_held on EVERY skip (holder + age_ms + ttlLeft_ms, 90 s TTL)
//   - tick_lock_outage alert when age > 90 s OR the same holder skipped twice
//   - tick_claim_failopen when claimOnce fails open on tick:lock (other keys quiet)
//   - tick_release in the chain .finally() (unclaimIf's boolean result)
//   - tick_ok per successful tick (token + durationMs + subreqUsed) — the denominator
//   - measurable skip-rate counters tick:cnt:<UTC date>:start/:skip/:done (kcIncr, 2d TTL)
//   - helpers tickLockInfo / tickOutage / tickLockRead (exported for tests)
//
// Harness: import from "./worker.js", ok(name, cond) printing PASS/FAIL lines.
// Guard lines are observed the way test-guard-log-restore-2026-11-24.mjs does:
// claimOnce logs into the module GUARD_BUF, guardFlush drains it into a
// recording STATE (get + putBatched) whose guard:log value is inspected.
//
// Run: node test-tick-watchdog-2026-11-28.mjs   (exit 1 on any FAIL)
import { readFileSync } from "node:fs";
import {
  tickLockInfo, tickOutage, tickLockRead, TICK_LOCK_TTL_MS,
  claimOnce, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra));
  cond ? pass++ : fail++;
};

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

// ---------- 1. Source assertions ----------
ok("S1 tick_lock_held present", src.includes('"tick_lock_held"'));
ok("S2 tick_lock_outage present", src.includes('"tick_lock_outage"'));
ok("S3 tick_claim_failopen present", src.includes('"tick_claim_failopen"'));
ok("S4 tick_release present", src.includes('"tick_release"'));
ok("S5 tick_ok present", src.includes('"tick_ok"'));
ok("S6 tick_overlap line still present", src.includes('"tick_overlap"') && src.includes("per-minute tick skipped"));
ok("S7 counter keys present (start/skip/done)", src.includes('"tick:cnt:"') && src.includes('":start"') && src.includes('":skip"') && src.includes('":done"'));
ok("S8 tick_claim_failopen is in claimOnce's fail-open tail", src.indexOf('"tick_claim_failopen"') > src.indexOf("[do-down] claimOnce fail-open"));
ok("S9 tick_lock_held is logged in the skip branch (after tick_overlap)", src.indexOf('"tick_lock_held"') > src.indexOf('"tick_overlap"'));
ok("S10 tick_release is logged from the chain .finally()", src.includes(".finally(async () => {") && src.indexOf('"tick_release"') > src.indexOf(".finally(async () => {"));
ok("S11 tick_ok is logged after the chain await", src.indexOf('"tick_ok"') > src.indexOf("await chain.catch"));
ok("S12 TICK_LOCK_TTL_MS is 90000", TICK_LOCK_TTL_MS === 90000);

// ---------- 2. tickLockInfo / tickOutage unit tests ----------
const now = Date.now();
const tok = "tick-" + now.toString(36) + "-abcdef12";
const info = tickLockInfo(tok, now + 5000);
ok("P1 valid token -> holder is the token", info.holder === tok, JSON.stringify(info));
ok("P2 valid token -> claimedAt correct", info.claimedAt === now, JSON.stringify(info));
ok("P3 valid token -> age_ms correct", info.ageMs === 5000, JSON.stringify(info));
ok("P4 null -> holder unknown, age null", tickLockInfo(null).holder === "unknown" && tickLockInfo(null).ageMs === null);
ok("P5 garbage -> holder unknown, age null", tickLockInfo("garbage").holder === "unknown" && tickLockInfo("garbage").ageMs === null);
ok("P6 short token (2 segments) -> unknown", tickLockInfo("tick-abc").holder === "unknown");
ok("P7 bad base36 time segment -> unknown", tickLockInfo("tick-!!!-x").holder === "unknown" && tickLockInfo("tick-!!!-x").ageMs === null);
ok("P8 ttlLeft arithmetic: 89 s old -> 1000 ms left", TICK_LOCK_TTL_MS - 89000 === 1000);
ok("P9 ttlLeft arithmetic: 91 s old -> outage condition true", tickOutage(91000, tok, null) === true);
ok("P10 age 89 s, fresh holder -> no outage", tickOutage(89000, tok, null) === false);
ok("P11 same holder twice -> outage", tickOutage(1000, tok, tok) === true);
ok("P12 unknown holder never outages by repeat", tickOutage(1000, "unknown", "unknown") === false);
ok("P13 null age + different holder -> no outage", tickOutage(null, tok, "tick-other") === false);
ok("P14 null age + same holder -> outage", tickOutage(null, tok, tok) === true);

// ---------- 3. tickLockRead unit tests (fake envs) ----------
const fakeDo = (m) => ({
  idFromName: () => "page",
  get: () => ({ fetch: async () => ({ json: async () => ({ ok: true, m }) }) }),
});
ok("R1 tickLockRead: DO kc_mget hit returns the token", (await tickLockRead({ QUOTA: fakeDo({ "tick:lock": { v: tok } }), STATE: { get: async () => null } })) === tok);
ok("R2 tickLockRead: DO down falls back to STATE.get", (await tickLockRead({ QUOTA: { idFromName: () => { throw new Error("do down"); } }, STATE: { get: async (k) => (k === "tick:lock" ? tok : null) } })) === tok);
ok("R3 tickLockRead: both down -> null", (await tickLockRead({ STATE: { get: async () => { throw new Error("kv down"); } } })) === null);
ok("R4 tickLockRead: DO tombstone -> null (not the dead value)", (await tickLockRead({ QUOTA: fakeDo({ "tick:lock": { tomb: 1 } }), STATE: { get: async () => null } })) === null);

// ---------- 4. claimOnce fail-open test (DO + KV down) ----------
const downKv = {
  get: async () => { throw new Error("kv down"); },
  put: async () => { throw new Error("kv down"); },
};
const failEnv = { STATE: downKv }; // no QUOTA, no DB -> d1On false, quotaDO throws
const got = await claimOnce(failEnv, "tick:lock", 600, tok);
ok("F1 claimOnce fail-open returns true for tick:lock", got === true);
const store = new Map();
await guardFlush({ STATE: { get: async (k) => store.get(k) ?? null, putBatched: async (k, v) => { store.set(k, v); } } });
const rows = JSON.parse(store.get("guard:log") || "[]");
const whats = rows.map((r) => r.what);
ok("F2 guard buffer contains a tick_claim_failopen line", whats.includes("tick_claim_failopen"), JSON.stringify(whats));
const got2 = await claimOnce(failEnv, "ev:test:1", 600, "1");
ok("F3 other-key fail-open still returns true", got2 === true);
const store2 = new Map();
await guardFlush({ STATE: { get: async (k) => store2.get(k) ?? null, putBatched: async (k, v) => { store2.set(k, v); } } });
const rows2 = JSON.parse(store2.get("guard:log") || "[]");
ok("F4 no tick_claim_failopen for other keys (stays quiet)", !rows2.map((r) => r.what).includes("tick_claim_failopen"), JSON.stringify(rows2.map((r) => r.what)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
