// test-phase2-g12-varx.mjs — Phase 2 g12 (g47-F01, 2026-12-01).
// toArabic's VAR disallowed-goal rebuild took the FIRST parseable line and
// stopped, so a reason line carrying a scoreline-shaped pair (e.g. "Handball
// — Smith 1–1 Jones") beat the real scoreline below it; and every
// unparseable VAR block returned null with zero trace.
// Fix: the LAST parseable line wins; each unparseable exit writes a
// "varx_unparsed" guard line (via the module guard buffer, same channel as
// bad_name — toArabic has no env).
// Run: node test-phase2-g12-varx.mjs (exit 1 on any FAIL)
import { toArabic, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

function fakeEnv() {
  const captured = [];
  const store = new Map();
  return {
    captured, _store: store,
    STATE: {
      get: async (k) => (k === "guard:log" ? "[]" : (store.has(k) ? store.get(k) : null)),
      putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      put: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
async function guardLines(env) {
  await guardFlush(env);
  const put = env.captured.find(([k]) => k === "guard:log");
  return put ? JSON.parse(put[1]) : [];
}
async function drain(env) { await guardFlush(env); env.captured.length = 0; }

// ---------- (b) last parseable line wins: the real scoreline, not the reason line ----------
{
  const raw = "❌⚽ VAR: Goal Disallowed 78'\nHandball — Smith 1–1 Jones. Play resumes\nReal Madrid 2–1 Barcelona\nUEFA Champions League";
  const ar = toArabic(raw, "feed");
  ok("VAR rebuild posts (not null)", !!ar, String(ar));
  ok("VAR rebuild carries the real teams (Real Madrid / Barcelona)", !!ar && ar.includes("ريال مدريد") && ar.includes("برشلونة"), String(ar));
  ok("VAR rebuild does NOT carry the reason-line names (Smith/Jones)", !!ar && !ar.includes("Smith") && !ar.includes("Jones"), String(ar));
  ok("VAR rebuild keeps the real scoreline (Real Madrid 2, Barcelona 1)", !!ar && ar.includes("ريال مدريد: 2") && ar.includes("برشلونة: 1"), String(ar));
  ok("VAR rebuild is a VAR cancellation post", !!ar && ar.includes("إلغاء الهدف"), String(ar));
}

// ---------- (c) unparseable VAR blocks leave a varx_unparsed guard line ----------
{
  const env = fakeEnv();
  await drain(env);
  const raw = "❌⚽ VAR: Goal Disallowed 78'\nOffside — marginal call\nUEFA Champions League";
  const ar = toArabic(raw, "feed");
  ok("unparseable VAR block still returns null (fail closed)", ar === null, String(ar));
  const lines = await guardLines(env);
  ok("unparseable VAR block writes a varx_unparsed guard line", lines.some((l) => l.what === "varx_unparsed"), JSON.stringify(lines));
}
{
  const env = fakeEnv();
  await drain(env);
  const raw = "❌⚽ VAR: Goal Disallowed\nReal Madrid 2–1 Barcelona\nUEFA Champions League";
  const ar = toArabic(raw, "feed");
  ok("VAR block with no minute returns null", ar === null, String(ar));
  const lines = await guardLines(env);
  ok("no-minute VAR block writes a varx_unparsed guard line", lines.some((l) => l.what === "varx_unparsed"), JSON.stringify(lines));
}

// ---------- control: a clean 3-line VAR block still rebuilds ----------
{
  const raw = "❌⚽ VAR: Goal Disallowed 78'\nReal Madrid 2–1 Barcelona\nUEFA Champions League";
  const ar = toArabic(raw, "feed");
  ok("clean VAR block still posts with the real scoreline", !!ar && ar.includes("ريال مدريد") && ar.includes("برشلونة") && ar.includes("ريال مدريد: 2") && ar.includes("برشلونة: 1"), String(ar));
}

console.log(`\nphase2-g12-varx: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
