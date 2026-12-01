// test-zernio-nan-clamp-2026-12-01 — zernioCapped NaN self-healing clamp (gL1-R1-zernio, worker.js L18-22 + kcIncr fallback + zernioPost gate, live 8cd92953).
//
// DECISION (STATUS.md ~L547): IMPLEMENT a self-healing clamp (dayCount pattern, as in
// kahwa-worker PR #96), NOT a hard fail-closed flip. Corrupt/NaN counter reads clamp
// to 0 (cap enforced from 0, posting continues, counter self-heals on next write,
// "NaN" never persisted).
//
// Checks 2, 6, 7b and 8 FAIL on pristine 8cd92953 and PASS on the patched branch;
// the normal-value checks pass on both (no behaviour change for healthy counters).
// Timers are stubbed to immediate: the 5 s poll sleeps are wall-time only in
// production; the success stub below returns "published" at once, so no poll runs.

const _setTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ..._a) => _setTimeout(fn, 0);

import { readFileSync } from "node:fs";
import vm from "node:vm";

const { zernioPost } = await import("./worker.js");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- vm-extract the clamp block (zernioCapped is not exported) ----------
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
let fns;
{
  const capStart = src.indexOf("async function zernioCapped");
  const capEnd = src.indexOf("\n}", capStart) + 2;
  const hasHelper = src.includes("async function dayCount");
  const start = hasHelper ? src.indexOf("async function dayCount") : capStart;
  const block = src.slice(start, capEnd);
  fns = vm.runInNewContext(block + "\n;({ dayCount: typeof dayCount !== 'undefined' ? dayCount : undefined, zernioCap: typeof zernioCap !== 'undefined' ? zernioCap : undefined, zernioCapped });", {});
}
const { dayCount, zernioCap, zernioCapped } = fns;
const PATCHED = typeof dayCount === "function" && typeof zernioCap === "function";
console.log("variant: " + (PATCHED ? "PATCHED (dayCount + zernioCap present)" : "PRISTINE (helpers absent)"));

// ---------- fake KV + env ----------
function makeKv(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
  };
}
const TODAY = "zday:" + new Date().toISOString().slice(0, 10);
function makeEnv(zdayValue, dailyCap = "95") {
  const kv = makeKv(zdayValue === null ? {} : { [TODAY]: zdayValue });
  return { ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_ACCOUNT: "acc-test", ZERNIO_DAILY: dailyCap, STATE: kv, kv };
}

// ---------- stubbed fetch: every create POST succeeds as "published" at once ----------
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls++;
  return {
    status: 200,
    headers: { get: () => null },
    json: async () => ({ post: { _id: "p1", platforms: [{ platform: "facebook", status: "published" }] } }),
  };
};

// ---------- 1. helpers exist (patched only) ----------
check("dayCount + zernioCap helpers exist", PATCHED);

// ---------- 2. zernioCapped: corrupt zday clamps to 0, posting continues ----------
check("capped: corrupt zday 'NaN' -> false (clamped to 0, not capped)", (await zernioCapped(makeEnv("NaN"))) === false);

// ---------- 3. zernioCapped: garbage cap falls back to 95 ----------
check("capped: zday '100' + garbage ZERNIO_DAILY -> true (cap 95 fallback)", (await zernioCapped(makeEnv("100", "garbage"))) === true);

// ---------- 4-5. zernioCapped: normal values unchanged ----------
check("capped: zday '95' -> true", (await zernioCapped(makeEnv("95"))) === true);
check("capped: zday '94' -> false", (await zernioCapped(makeEnv("94"))) === false);
check("capped: zday '120' -> true", (await zernioCapped(makeEnv("120"))) === true);

// ---------- 6. helpers: clamp + fallback values ----------
if (PATCHED) {
  check("dayCount('NaN') -> 0", (await dayCount(makeEnv("NaN"), TODAY)) === 0);
  check("dayCount('41') -> 41", (await dayCount(makeEnv("41"), TODAY)) === 41);
  check("dayCount('-3') -> 0", (await dayCount(makeEnv("-3"), TODAY)) === 0);
  check("zernioCap('garbage') -> 95", zernioCap({ ZERNIO_DAILY: "garbage" }) === 95);
  check("zernioCap('50') -> 50", zernioCap({ ZERNIO_DAILY: "50" }) === 50);
} else {
  check("dayCount/zernioCap value checks (helpers absent on pristine)", false, "skipped — helpers do not exist");
}

// ---------- 7. zernioPost: corrupt zday posts AND self-heals (stored '1', never 'NaN') ----------
{
  const env = makeEnv("NaN");
  fetchCalls = 0;
  const r = await zernioPost(env, "test post");
  check("post: corrupt zday 'NaN' -> posts (returns true)", r === true, "got " + JSON.stringify(r));
  check("post: corrupt zday 'NaN' -> fetch called", fetchCalls === 1, "calls=" + fetchCalls);
  check("post: corrupt zday 'NaN' -> stored zday is '1' (self-healed, never 'NaN')", env.kv.m.get(TODAY) === "1", "stored=" + JSON.stringify(env.kv.m.get(TODAY)));
}

// ---------- 8. zernioPost: over-cap + garbage cap -> capped, fetch never called ----------
{
  const env = makeEnv("100", "garbage");
  fetchCalls = 0;
  const r = await zernioPost(env, "test post");
  check("post: zday '100' + garbage cap -> returns false (capped)", r === false, "got " + JSON.stringify(r));
  check("post: zday '100' + garbage cap -> fetch never called", fetchCalls === 0, "calls=" + fetchCalls);
}

// ---------- 9. zernioPost: normal increment unchanged ----------
{
  const env = makeEnv("41");
  fetchCalls = 0;
  const r = await zernioPost(env, "test post");
  check("post: zday '41' -> posts (returns true)", r === true, "got " + JSON.stringify(r));
  check("post: zday '41' -> stored zday is '42'", env.kv.m.get(TODAY) === "42", "stored=" + JSON.stringify(env.kv.m.get(TODAY)));
}

// ---------- 10. zernioPost: normal cap still enforced ----------
{
  const env = makeEnv("95");
  fetchCalls = 0;
  const r = await zernioPost(env, "test post");
  check("post: zday '95' + cap 95 -> returns false (capped)", r === false, "got " + JSON.stringify(r));
  check("post: zday '95' + cap 95 -> fetch never called", fetchCalls === 0, "calls=" + fetchCalls);
}

console.log(`\n${pass} passed, ${fail} failed (${pass + fail} checks)`);
process.exit(fail ? 1 : 0);
