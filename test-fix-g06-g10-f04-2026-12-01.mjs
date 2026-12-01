// test-fix-g06-g10-f04-2026-12-01.mjs — kahwa-goalbot-g10-F04:
// d1MirrorAdd silently dropped the oldest mirrors at the 200-cap (bare
// slice(-200), no counter, no log). Fix mirrors the P2-36 d1:fb accounting:
// a D1_MIRROR_OVERFLOW_N counter + a throttled d1_mirror_overflow guard line
// (at most one per hour per isolate), so the loss is measured, not silent.
// Same pattern as the existing P2-36b test (test-p1p2-audit-obs §11).
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g10-f04-2026-12-01.mjs
import { d1MirrorAdd, d1MirrorList, D1_MIRROR_KEY, wrapState, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };

function fakeState() {
  const m = new Map();
  const s = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
  s.raw = s; return { s, m };
}
// Drain GUARD_BUF into a throwaway wrapped env and return "what::text" lines
// (same readGuardLog pattern as test-p1p2-audit-obs-2026-11-27.mjs).
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w = wrapState({ STATE, QUOTA: { idFromName: (_n) => "page", get: (_id) => ({ fetch: async () => ({ json: async () => ({ ok: true }) }) }) } });
  await guardFlush(w);
  const lines = JSON.parse((await w.STATE.get("guard:log")) || "[]");
  return lines.map((l) => l.what + "::" + l.text);
};
const seed = async (s, n, prefix = "m:") => {
  const arr = Array.from({ length: n }, (_, i) => ({ k: prefix + i, v: "1", exp: Date.now() + 3600e3 }));
  await s.put(D1_MIRROR_KEY, JSON.stringify(arr));
};

// THE fix pins (seed 202, add 1 -> one call drops 3, one line naming 3)
// NOTE: each single add can only exceed the cap by 1, so the cumulative
// counter in the message is the drops of THAT call (3 here because the seed
// itself was already 2 over the cap); later adds are counted but throttled.
{
  const { s } = fakeState();
  const env = { STATE: s };
  await seed(s, 202);
  await d1MirrorAdd(env, "m:202", "1", 3600);
  const gl = await readGuardLog();
  const ov = gl.filter((l) => l.startsWith("d1_mirror_overflow::"));
  ok("F04: overflow emits exactly one d1_mirror_overflow guard line", ov.length === 1, JSON.stringify(ov));
  ok("F04: guard line names the 3 dropped mirrors", ov.length === 1 && ov[0].includes("3 oldest mirror(s) dropped"), JSON.stringify(ov));
  const list = await d1MirrorList(env);
  ok("F04: list still capped at 200", list.length === 200, String(list.length));
  ok("F04: oldest 3 mirrors dropped, newest kept", !list.some((e) => ["m:0", "m:1", "m:2"].includes(e.k)) && list.some((e) => e.k === "m:202"), JSON.stringify(list.slice(0, 3).map((e) => e.k)) + " ... " + JSON.stringify(list.slice(-3).map((e) => e.k)));
  // Second overflow inside the hour: counted, but NO second log line.
  for (let i = 203; i < 206; i++) await d1MirrorAdd(env, "m:" + i, "1", 3600);
  const gl2 = await readGuardLog();
  ok("F04: second overflow within the hour logs nothing new (throttled)", gl2.filter((l) => l.startsWith("d1_mirror_overflow::")).length === 0, JSON.stringify(gl2));
  ok("F04: list still capped at 200 after the second overflow", (await d1MirrorList(env)).length === 200);
}
// Controls (must not change vs pristine)
{
  const { s } = fakeState();
  const env = { STATE: s };
  for (let i = 0; i < 5; i++) await d1MirrorAdd(env, "c:" + i, "1", 3600);
  const gl = await readGuardLog();
  ok("F04 control: under the cap -> no overflow line", !gl.some((l) => l.startsWith("d1_mirror_overflow::")), JSON.stringify(gl));
  ok("F04 control: under-cap adds all queue", (await d1MirrorList(env)).length === 5);
  await d1MirrorAdd(env, "c:0", "1", 3600); // duplicate key: no growth, no drop
  ok("F04 control: duplicate key does not grow the list", (await d1MirrorList(env)).length === 5);
  const gl2 = await readGuardLog();
  ok("F04 control: duplicate key logs nothing", !gl2.some((l) => l.startsWith("d1_mirror_overflow::")), JSON.stringify(gl2));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
