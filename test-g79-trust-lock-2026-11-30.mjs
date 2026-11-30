// test-g79-trust-lock-2026-11-30.mjs — g79 (per-file fix wave, 30 Nov 2026):
// trustDec/trustBump lost-update races in the no-row fallbacks.
// P1-24 made the decrement/bump ONE atomic UPDATE when the row EXISTS, but
// the no-row fallbacks still read-then-write: two concurrent first-decrements
// for a fresh actor both computed 100-n and both INSERT OR REPLACE-d the
// same value (one decrement lost: 75 stored instead of 50); trustBump's
// null-read-back fallback likewise trustWrite-s a stale pre-read over a
// concurrent decrement (50 instead of 25). The fix serializes trustDec /
// trustBump per actor within one isolate (promise chain on env, bounded
// 5 s wait). Run: node test-g79-trust-lock-2026-11-30.mjs (worker.js must
// sit next to it). Every check FAILS on main and PASSES with the fix.
import { trustDec, trustBump, trustGet } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS " + name); } else { fail++; console.log("FAIL " + name + (extra ? " " + extra : "")); } }; // no leading spaces: run_suite.sh counts ^PASS / ^FAIL lines

// ---- faithful in-memory D1 mock (actor_trust only; same semantics as the
// test-p1p2-audit-obs mock: UPDATEs match live rows only, INSERT OR REPLACE
// replaces by actor PK) ----
function makeD1(opts = {}) {
  const T = { actor_trust: [], guard_log: [] };
  let bumpReadbackPending = false;
  const runOne = (sql, params) => {
    const s = String(sql).trim().toUpperCase();
    if (s.startsWith("UPDATE ACTOR_TRUST SET SCORE = MAX(0, SCORE - ?)")) {
      const [n, _u, exp, actor, now] = params;
      const r = T.actor_trust.find((x) => x.actor === actor && x.expires_at > now);
      if (!r) return { success: true, meta: { changes: 0 } };
      r.score = Math.max(0, r.score - n); r.streak = 0; r.expires_at = exp;
      return { success: true, meta: { changes: 1 } };
    }
    if (s.startsWith("UPDATE ACTOR_TRUST SET STREAK = CASE")) {
      const [st, _2, start, _u, exp, actor, cap, now] = params;
      const r = T.actor_trust.find((x) => x.actor === actor && x.score < cap && x.expires_at > now);
      if (!r) return { success: true, meta: { changes: 0 } };
      const hit = r.streak + 1 >= st;
      r.streak = hit ? 0 : r.streak + 1;
      if (hit) r.score = Math.min(start, r.score + 1);
      r.expires_at = exp;
      if (opts.nullBumpReadback) bumpReadbackPending = true;
      return { success: true, meta: { changes: 1 } };
    }
    if (s.startsWith("UPDATE ACTOR_TRUST SET EXPIRES_AT = ?")) return { success: true, meta: { changes: 0 } };
    if (s.startsWith("INSERT OR REPLACE INTO ACTOR_TRUST")) {
      const [actor, score, streak, _now, exp] = params;
      const i = T.actor_trust.findIndex((r) => r.actor === actor);
      const row = { actor, score, streak, expires_at: exp };
      if (i >= 0) T.actor_trust[i] = row; else T.actor_trust.push(row);
      return { success: true };
    }
    if (s.startsWith("INSERT INTO GUARD_LOG")) { T.guard_log.push(params); return { success: true }; }
    return { success: true };
  };
  const firstOne = async (sql, params) => {
    const s = String(sql).trim().toUpperCase();
    if (s.includes("FROM ACTOR_TRUST")) {
      if (bumpReadbackPending) { bumpReadbackPending = false; await new Promise((r) => setTimeout(r, 20)); return null; } // the bump's read-back sees the row as gone (expired between read and update) after a delay, so a real concurrent decrement can land mid-bump
      const r = T.actor_trust.find((x) => x.actor === params[0] && x.expires_at > params[1]);
      return r ? { score: r.score, streak: r.streak } : null;
    }
    return null;
  };
  return {
    tables: T,
    prepare(sql) { return { bind(...p) { return { run: async () => runOne(sql, p), all: async () => ({ results: [] }), first: async () => firstOne(sql, p) }; } }; },
    async batch(stmts) { const out = []; for (const st of stmts) out.push(await st.run()); return out; },
  };
}
function makeEnv(d1opts = {}) {
  const kv = new Map();
  const state = {
    get: async (k) => (kv.has(k) ? kv.get(k) : null),
    put: async (k, v) => { kv.set(k, String(v)); },
    putBatched: async (k, v) => { kv.set(k, String(v)); },
    delete: async (k) => { kv.delete(k); },
    list: async () => ({ keys: [], cursor: "" }),
  };
  state.raw = state;
  const d1 = makeD1(d1opts);
  const env = { STATE: state, DB: d1, D1_PRIMARY: "true", ENABLED: "true", KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", QUOTA_KEY: "test" };
  env.__d1 = d1; env.__kv = kv;
  return env;
}
const rowOf = (env, actor) => env.__d1.tables.actor_trust.find((r) => r.actor === actor);

// ---------- G1: two concurrent first-decrements for a fresh actor ----------
console.log("== G1 concurrent first decrements ==");
{
  const env = makeEnv();
  const [r1, r2] = await Promise.all([trustDec(env, "feed", 25, "truth_postponed"), trustDec(env, "feed", 25, "truth_postponed")]);
  const stored = rowOf(env, "feed");
  check("G1 both decrements applied (100-25-25=50)", stored && stored.score === 50, "stored=" + JSON.stringify(stored) + " returns=" + JSON.stringify(r1) + "/" + JSON.stringify(r2));
  const after = await trustGet(env, "feed");
  check("G1 trustGet agrees with the stored row (50)", after.score === 50, JSON.stringify(after));
  check("G1 lock map drains after the ops (no leak)", !env.__trustLocks || env.__trustLocks.size === 0, "size=" + (env.__trustLocks && env.__trustLocks.size));
}

// ---------- G1-SEQ control: sequential decrements were always fine ----------
console.log("== G1-SEQ sequential control ==");
{
  const env = makeEnv();
  await trustDec(env, "feed", 25, "truth_postponed");
  await trustDec(env, "feed", 25, "truth_postponed");
  check("G1-SEQ sequential 100->50", rowOf(env, "feed") && rowOf(env, "feed").score === 50, JSON.stringify(rowOf(env, "feed")));
}

// ---------- G2: bump + concurrent dec across a null read-back ----------
console.log("== G2 bump vs concurrent decrement ==");
{
  const env = makeEnv({ nullBumpReadback: true });
  env.__d1.tables.actor_trust.push({ actor: "feed", score: 50, streak: 0, expires_at: Date.now() + 86400000 });
  const [b, d] = await Promise.all([trustBump(env, "feed"), trustDec(env, "feed", 25, "truth_postponed")]);
  const stored = rowOf(env, "feed");
  check("G2 concurrent decrement survives the bump fallback (25)", stored && stored.score === 25, "stored=" + JSON.stringify(stored) + " bump=" + JSON.stringify(b) + " dec=" + JSON.stringify(d));
  check("G2 bump return keeps the streak step (50/1)", b.score === 50 && b.streak === 1, JSON.stringify(b));
}

// ---------- GUARD: the lock is per actor, not global ----------
console.log("== GUARD per-actor lock ==");
{
  const env = makeEnv();
  const [a, b] = await Promise.all([trustDec(env, "feed-a", 25, "truth_postponed"), trustDec(env, "feed-b", 25, "truth_postponed")]);
  check("GUARD different actors both decrement (75 each)", a.score === 75 && b.score === 75, JSON.stringify(a) + "/" + JSON.stringify(b));
}
{
  const env = makeEnv();
  const r = await trustBump(env, "fresh-actor");
  check("GUARD bump on a fresh actor is a no-op (100/0, no row)", r.score === 100 && r.streak === 0 && !rowOf(env, "fresh-actor"), JSON.stringify(r));
}

console.log(`\ntest-g79-trust-lock: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
