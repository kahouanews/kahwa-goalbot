// test-reslice-w21-wg38-f03-2026-12-01.mjs — wg38-F03: t2Publish swallowed
// the table-story outcome (return discarded, throws swallowed), so a
// quota-refused story left the out entry advertising story: <url> as if
// posted. Patched: the out entry carries storyOk + storyWhy.
// (A)/(B) FAIL on pristine (no such fields), PASS patched; (C) pins the
// "skipped" default. Legacy branch only (CARD_TEMPLATE=legacy); the
// emerald branch never posts a story.
// Run: node test-reslice-w21-wg38-f03-2026-12-01.mjs (exit 1 on any FAIL)
import { t2Publish } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
function fakeEnv(seeds = {}, extra = {}) {
  const m = new Map(Object.entries(seeds));
  return { ...extra, STATE: { get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } } };
}
const C = { key: "eng.1", uefa: false, ar: "الدوري الإنجليزي", lg: "eng.1" };
const T = { rows: [{ ar: "ليفربول", PTS: 10 }], n: 4, sig: "x", psig: "y" };
const BASE = { CARD_TEMPLATE: "legacy", T2_NORENDER: true, ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" };
function stubFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("example.com/make2")) return new Response("ok", { status: 200 });
    return new Response("{}", { status: 404 });
  };
}

// (A) story refused/throws (bare env: spDO has no binding) -> patched records storyOk=false + non-empty storyWhy
{
  stubFetch();
  const env = fakeEnv({}, { ...BASE });
  const out = [];
  const r = await t2Publish(env, C, T, "round", false, out, "test", true);
  const e = out[out.length - 1] || {};
  check("(A) publish still succeeds", r === true, "r=" + JSON.stringify(r) + " out=" + JSON.stringify(out).slice(0, 300));
  check("(A) out entry records storyOk === false", e.storyOk === false, JSON.stringify(e));
  check("(A) out entry records a non-empty storyWhy", typeof e.storyWhy === "string" && e.storyWhy.length > 0, JSON.stringify(e));
  globalThis.fetch = realFetch;
}
// (B) STORY_PLAN=false -> postStory returns {ok:false, why:"story_plan_off"}; patched records it verbatim
{
  stubFetch();
  const env = fakeEnv({}, { ...BASE, STORY_PLAN: "false" });
  const out = [];
  const r = await t2Publish(env, C, T, "round", false, out, "test", true);
  const e = out[out.length - 1] || {};
  check("(B) publish still succeeds", r === true, "r=" + JSON.stringify(r));
  check("(B) storyOk === false, storyWhy === 'story_plan_off'", e.storyOk === false && e.storyWhy === "story_plan_off", JSON.stringify(e));
  globalThis.fetch = realFetch;
}
// (C) pin: TABLE_V2_STORY=false -> story never attempted; patched records storyOk=false, storyWhy='skipped'
{
  stubFetch();
  const env = fakeEnv({}, { ...BASE, TABLE_V2_STORY: "false" });
  const out = [];
  const r = await t2Publish(env, C, T, "round", false, out, "test", true);
  const e = out[out.length - 1] || {};
  check("(C) publish still succeeds", r === true, "r=" + JSON.stringify(r));
  check("(C) storyOk === false, storyWhy === 'skipped'", e.storyOk === false && e.storyWhy === "skipped", JSON.stringify(e));
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
