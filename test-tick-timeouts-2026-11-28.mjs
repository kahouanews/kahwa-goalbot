// test-tick-timeouts-2026-11-28.mjs — tick_overlap PR2 (28 Nov 2026):
// fetch timeouts + burst abort + subrequest budget reserve + bounded kvFlush ops.
// Agreed design: TICK-MSG3-COMPARISON.md §AGREED item 3 + §DIFFERENCES
// (Fable's 5 s kvFlush race, GPT-6.2's 45 s burst abort, Opus's budget reserve).
//
// PROOFS in this file:
//   (A) Source: AbortSignal.timeout(8000) + SUB_N++ inside koFetchDay;
//       45 s burstStart guard + SUB_LIM - MC_BUDGET_RESERVE reserve stop (35) inside kickoffTick — 2026-12-01 must-cover outage fix (was SUB_LIM - 5 = 40);
//       SUB_N++ on the real FotMob bundle fetch (fmDayBundle, memoised per
//       tick by fmBundleCached — fotmobDay itself does no fetch, it reads the
//       shared memo, so the count lives at the one live-fetch site);
//       Promise.race 5 s on every awaited op inside kvFlushInner.
//   (B) Behaviour: koFetchDay with a signal-respecting never-resolving fetch
//       stub returns [] in ~8 s (not forever) and counts exactly 1 subrequest.
//   (C) Behaviour: kickoffTick stops its own ESPN burst at the reserve —
//       with ESPN_LG extended by 10 fake leagues (52 scoreboard fetches
//       would be needed), exactly 34 ESPN fetches happen (2 FotMob bundles
//       + 34 = SUB_N 36, the 35th check fails) and the last leagues are
//       never fetched; the tick returns [] (leagues unseen, retried next
//       tick), never throws, never marks stale.
//   (D) Behaviour: kvFlush returns in ~5 s when d1Reconcile hangs — stubbed
//       via env with a DB binding + D1_PRIMARY "true" whose STATE.get never
//       resolves (d1Reconcile hangs in d1FbList -> raw.get). GUARD_BUF is
//       empty at that point, so guardFlush returns immediately and the only
//       5 s race in the path is d1Reconcile's.
//   (E) Behaviour: kvFlush returns in ~5 s when guardFlush hangs instead —
//       stubbed via a seeded GUARD_BUF line + STATE.get that never resolves
//       and no DB binding (d1On false, so d1Reconcile/d1Cleanup return at
//       once and the only 5 s race is guardFlush's). This is the fallback
//       the task allows when the d1Reconcile stub proves impractical; both
//       variants are tested here, (D) primary and (E) as the second op.
//
// Harness: plain `ok(name, cond)` printing PASS/FAIL lines (run_suite.sh
// counts ^PASS / ^FAIL). globalThis.fetch is stubbed per test and restored
// after; env STATE/DB/QUOTA are minimal stubs, no network, no D1.
import { readFileSync } from "node:fs";
import {
  koFetchDay, kickoffTick, kvFlush, kvFlushInner, guardLog,
  subReset, subCount, ESPN_LG,
} from "./worker.js";

let fails = 0;
function ok(name, cond, detail = "") {
  if (cond) console.log(`PASS ${name}`);
  else { fails++; console.log(`FAIL ${name} ${detail}`); }
}
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const fnSrc = (marker) => {
  const i = src.indexOf(marker);
  if (i < 0) return "";
  let j = src.indexOf("\nasync function ", i + 1);
  const k = src.indexOf("\nfunction ", i + 1);
  if (k > 0 && (j < 0 || k < j)) j = k;
  return src.slice(i, j < 0 ? undefined : j);
};
const realFetch = globalThis.fetch;
const never = () => new Promise(() => {});

// ---------- (A) source assertions ----------
const koSrc = fnSrc("async function koFetchDay");
ok("koFetchDay has AbortSignal.timeout(8000)", koSrc.includes("AbortSignal.timeout(8000)"));
ok("koFetchDay spreads EH with the timeout signal", koSrc.includes("{ ...EH, signal: AbortSignal.timeout(8000) }"));
ok("koFetchDay counts one subrequest per real ESPN fetch", koSrc.includes("runCtx(env).subN++"));
const koTickSrc = fnSrc("async function kickoffTick");
ok("kickoffTick records burstStart at entry", koTickSrc.includes("const burstStart = Date.now()"));
ok("kickoffTick has the 45 s burst guard", koTickSrc.includes("45000") && koTickSrc.includes("burstBudgetLeft"));
ok("kickoffTick stops the burst at SUB_LIM - MC_BUDGET_RESERVE", koTickSrc.includes("SUB_LIM - MC_BUDGET_RESERVE")); // 2026-12-01 must-cover outage fix: reserve is 10 (stop 35), was 5 (stop 40)
const fmSrc = fnSrc("async function fmDayBundle");
ok("fmDayBundle counts one subrequest per real FotMob fetch", fmSrc.includes("runCtx(env).subN++"));
const flushSrc = fnSrc("async function kvFlushInner");
ok("kvFlushInner races each awaited op against 5 s", flushSrc.includes("Promise.race") && flushSrc.includes("5000"));
ok("kvFlushInner is exported for tests", typeof kvFlushInner === "function");

// ---------- (D) kvFlush vs hanging d1Reconcile (runs first: GUARD_BUF empty) ----------
{
  const dbStub = { prepare: () => ({ bind: () => ({ run: async () => ({}), first: async () => null, all: async () => ({ results: [] }) }) }) };
  const d1Env = { DB: dbStub, D1_PRIMARY: "true", STATE: { get: never, put: async () => {} } };
  const t0 = Date.now();
  await kvFlush(d1Env); // d1Reconcile hangs on STATE.get (d1FbList); the 5 s race must release it
  const ms = Date.now() - t0;
  ok("kvFlush returns within ~6 s when d1Reconcile hangs", ms >= 4500 && ms <= 8000, ms + "ms");
}

// ---------- (E) kvFlush vs hanging guardFlush ----------
{
  const guardEnv = { STATE: { get: never, put: async () => {}, putBatched: async () => {} } }; // no DB -> d1On false; no flushBatched; no QUOTA (quotaDO rejects fast)
  await guardLog(guardEnv, "tick_test", "hang test line", []); // seeds module-level GUARD_BUF
  const t0 = Date.now();
  await kvFlush(guardEnv); // guardFlush hangs on STATE.get; the 5 s race must release it
  const ms = Date.now() - t0;
  ok("kvFlush returns within ~6 s when guardFlush hangs", ms >= 4500 && ms <= 8000, ms + "ms");
}

// ---------- (B) koFetchDay vs hanging ESPN fetch ----------
{
  globalThis.fetch = (u, o) => new Promise((resolve, reject) => {
    const sig = o && o.signal;
    const onAbort = () => reject(Object.assign(new Error("The operation timed out."), { name: "TimeoutError" }));
    if (!sig) return; // no signal: never resolves (a hung connection)
    if (sig.aborted) return onAbort();
    sig.addEventListener("abort", onAbort, { once: true });
  });
  const koEnv = { STATE: { get: async () => null, put: async () => {} } };
  subReset(koEnv, 0);
  const t0 = Date.now();
  const keepAlive = setInterval(() => {}, 1000); // Node's AbortSignal.timeout timer is unref'd — without a ref'd handle the event loop empties and Node exits before the 8 s abort fires (Workers has no such exit); cleared right after the await
  const res = await koFetchDay(koEnv, "eng.1", "20261128");
  clearInterval(keepAlive);
  const ms = Date.now() - t0;
  globalThis.fetch = realFetch;
  ok("koFetchDay hanging ESPN fetch returns [] (never throws)", Array.isArray(res) && res.length === 0, JSON.stringify(res));
  ok("koFetchDay hanging ESPN fetch returns within ~9 s (8 s timeout)", ms >= 7000 && ms <= 12000, ms + "ms");
  ok("koFetchDay counted exactly one subrequest", subCount(koEnv) === 1, "SUB_N=" + subCount(koEnv));
}

// ---------- (C) burst reserve stops kickoffTick before the burst spends past 35 ----------
// 2026-12-01 (must-cover outage fix): stop moved SUB_LIM - 5 (40) -> SUB_LIM -
// MC_BUDGET_RESERVE (35) so mustCoverTick keeps a 10-fetch slice on a cold tick.
// kickoffTick resets SUB_N at entry (same run__0 precedent), so a preset
// cannot trip the reserve — the burst itself must spend past it. ESPN_LG
// carries 17 ESPN leagues x 2 days = 34 scoreboard fetches — the burst still
// completes on its own (the last fetch starts at SUB_N 35), so extend it
// with fake leagues (this process only) so the burst would need 54 fetches:
// fmStartedSet's 2 FotMob bundles + 34 koFetchDay fetches (now all real
// leagues) bring SUB_N to 36, the 35th check fails, and the rest of the
// leagues stay unfetched (unseen this tick, retried next tick).
{
  const seenUrls = [];
  globalThis.fetch = async (u) => {
    seenUrls.push(String(u));
    if (String(u).includes("fotmob.com/api/data/matches")) return { ok: true, json: async () => ({ leagues: [] }) };
    if (String(u).includes("site.api.espn.com")) return { ok: true, json: async () => ({ leagues: [], events: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const extra = Array.from({ length: 10 }, (_, i) => ({ k: `zz.${i}`, ar: "دوري وهمي" }));
  ESPN_LG.push(...extra);
  subReset(0);
  const resEnv = { STATE: { get: async () => null, put: async () => {}, delete: async () => {} } };
  const out = await kickoffTick(resEnv);
  globalThis.fetch = realFetch;
  ESPN_LG.splice(ESPN_LG.length - extra.length, extra.length); // restore
  const espnFetches = seenUrls.filter((u) => u.includes("site.api.espn.com"));
  ok("burst reserve: kickoffTick stops the ESPN burst at SUB_LIM - MC_BUDGET_RESERVE (34 fetches)", espnFetches.length === 34, "espnFetches=" + espnFetches.length);
  ok("burst reserve: the last leagues are never fetched", !seenUrls.some((u) => u.includes("zz.9")), seenUrls.join(","));
  ok("burst reserve: kickoffTick returns [] when the burst is stopped", Array.isArray(out) && out.length === 0, JSON.stringify(out));
}

if (fails) { console.log(`FAIL ${fails} check(s)`); process.exitCode = 1; }
