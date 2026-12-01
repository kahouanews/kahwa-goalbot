// wg28-F01 residual (fix-everything round 3, re-slice of kahwa-worker #151):
// perfile g86 already fixed koPublish's corrupt `count:` (→ 0) and non-numeric
// MONTHLY_CAP (→ 480), but the `apcount:` leg was left behind — a corrupt apcount
// parsed to NaN, so `NaN < 900` was false and the AP-overflow branch never fired,
// and the AP-branch increment wrote the literal "NaN" back (via aptest).
// This file covers ONLY that apcount residual, in g86's own `|| 0` idiom.
// Run: node --test test-fix-everything-r3-wg28-f01-apcount-2026-12-01.mjs (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { koPublish } from "./worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
  };
}

const MON = "count:" + new Date().toISOString().slice(0, 7);
const APK = "apcount:" + new Date().toISOString().slice(0, 7);

// koPublish first tries bufferPost; with PUB_DEDUPE=false and no chain keys it
// falls through to the Make/AP path, where the monthly counters live.
async function withFetch(fn, ok = true) {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok, status: ok ? 200 : 500 }; };
  try { return { out: await fn(), calls }; } finally { globalThis.fetch = realFetch; }
}

test("corrupt apcount: is repaired and the AP-overflow branch still fires at the cap", async () => {
  const st = mockState({ [MON]: "480", [APK]: "CORRUPT" });
  const env = { STATE: st, MAKE_WEBHOOK: "https://make.test/hook", AP_WEBHOOK: "https://ap.test/hook", AP_OVERFLOW: "true", PUB_DEDUPE: "false" };
  const { out, calls } = await withFetch(() => koPublish(env, "اختبار المباراة", "", false, { id: "123" }));
  assert.equal(out.via, "ap_accepted");
  assert.equal(calls, 1);
  assert.equal(st.store.get(APK), "1");
});

test("corrupt apcount + aptest: repaired to 1, never the literal 'NaN'", async () => {
  const st = mockState({ [MON]: "0", [APK]: "CORRUPT", aptest: "1" });
  const env = { STATE: st, MAKE_WEBHOOK: "https://make.test/hook", AP_WEBHOOK: "https://ap.test/hook", PUB_DEDUPE: "false" };
  const { out } = await withFetch(() => koPublish(env, "اختبار المباراة", "", false, { id: "123" }));
  assert.equal(out.via, "ap_accepted");
  assert.equal(st.store.get(APK), "1");
});

test("corrupt apcount + refused AP webhook: refund writes 0, never 'NaN'", async () => {
  const st = mockState({ [MON]: "480", [APK]: "CORRUPT", aptest: "1" });
  const env = { STATE: st, MAKE_WEBHOOK: "https://make.test/hook", AP_WEBHOOK: "https://ap.test/hook", PUB_DEDUPE: "false" };
  const { out } = await withFetch(() => koPublish(env, "اختبار المباراة", "", false, { id: "123" }), false);
  assert.equal(out.via, "ap_failed");
  assert.equal(st.store.get(APK), "0");
});

test("healthy apcount behaves as before (control)", async () => {
  const st = mockState({ [MON]: "480", [APK]: "41" });
  const env = { STATE: st, MAKE_WEBHOOK: "https://make.test/hook", AP_WEBHOOK: "https://ap.test/hook", AP_OVERFLOW: "true", PUB_DEDUPE: "false" };
  const { out } = await withFetch(() => koPublish(env, "اختبار المباراة", "", false, { id: "123" }));
  assert.equal(out.via, "ap_accepted");
  assert.equal(st.store.get(APK), "42");
});
