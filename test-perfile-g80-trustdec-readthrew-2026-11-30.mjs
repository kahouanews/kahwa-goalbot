// test-perfile-g80-trustdec-readthrew-2026-11-30.mjs — g80-F01 (Phase 2, slice g03).
//
// trustDec's double-read-failure early return used to skip BOTH the kill-TTL
// extension UPDATE and the trust_kill guard line: an actor killed on that
// path kept a 90-day expiry with no operator-visible record. The fix mirrors
// the normal path's extension + log inside the early return.
//
// Harness: test-luna-g6-trust.mjs makeKvEnv + makeMockD1, PLUS a real
// batch() (d1GuardInsert needs it) and first() failing by call order —
// call #1 is trustGet's pre-read, #2 the read-back, #3 the re-read.
// Run: node test-perfile-g80-trustdec-readthrew-2026-11-30.mjs
import { trustDec, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));

const DAY = 86400;
const TTL90 = 90 * DAY;
const KILL_TTL = 10 * 365 * DAY;

function makeKvEnv() {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k) => { const e = store.get(k); if (!e) return null; if (e.exp && e.exp <= Date.now()) { store.delete(k); return null; } return e.v; },
    put: async (k, v, opts) => { store.set(k, { v: String(v), exp: opts && opts.expirationTtl ? Date.now() + opts.expirationTtl * 1000 : 0 }); putCalls.push([k, opts || null]); },
    putBatched: async (k, v) => { store.set(k, { v: String(v), exp: 0 }); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { STATE, _store: store, _puts: putCalls };
}

function makeMockD1(failFirstCalls = new Set()) {
  const rows = { actor_trust: new Map(), guard_log: [] };
  let firstCalls = 0;
  const applyRun = (sql, params) => {
    if (/INSERT OR REPLACE INTO actor_trust/i.test(sql)) rows.actor_trust.set(params[0], { actor: params[0], score: params[1], streak: params[2], updated_at: params[3], expires_at: params[4] });
    else if (/UPDATE actor_trust SET expires_at/i.test(sql)) {
      const [killExp, actor, now] = params;
      const r = rows.actor_trust.get(actor);
      if (r && r.score <= 0 && r.expires_at > now) r.expires_at = killExp;
    }
    else if (/UPDATE actor_trust/i.test(sql)) {
      const [n, updNow, exp, actor, whereNow] = params;
      const r = rows.actor_trust.get(actor);
      if (r && r.expires_at > whereNow) { r.score = Math.max(0, r.score - n); r.streak = 0; r.updated_at = updNow; r.expires_at = exp; }
    }
    else if (/INSERT INTO guard_log/i.test(sql)) rows.guard_log.push({ sql, params });
    return { meta: { changes: 1 } };
  };
  const db = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            run: async () => applyRun(sql, params),
            first: async () => {
              firstCalls++;
              if (failFirstCalls.has(firstCalls)) throw new Error("d1 first boom #" + firstCalls);
              if (/FROM actor_trust/i.test(sql)) { const r = rows.actor_trust.get(params[0]); return r && r.expires_at > params[1] ? { score: r.score, streak: r.streak } : null; }
              return null;
            },
            all: async () => ({ results: [] }),
          };
        },
      };
    },
    batch: async (stmts) => { const out = []; for (const s of stmts) out.push(await s.run()); return out; },
  };
  return { db, rows };
}

const seedRow = (rows, actor, score) => {
  const now = Date.now();
  rows.actor_trust.set(actor, { actor, score, streak: 0, updated_at: now, expires_at: now + TTL90 * 1000 });
};
const killLines = (rows) => rows.guard_log.filter((g) => g.params && g.params[1] === "trust_kill");

// Main: both read-backs fail — the kill still gets the 10y expiry + one trust_kill line.
{
  const env = makeKvEnv();
  const { db, rows } = makeMockD1(new Set([2, 3]));
  env.DB = db; env.D1_PRIMARY = "true";
  const actor = "g80.readthrew";
  seedRow(rows, actor, 25);
  const res = await trustDec(env, actor, 25, "truth_postponed");
  checkEq("G80-1 double read failure still returns the kill {0,0}", res, { score: 0, streak: 0 });
  const row = rows.actor_trust.get(actor);
  check("G80-2 kill row expires at updated_at + 10 years (not 90 days)", !!row && row.expires_at - row.updated_at === KILL_TTL * 1000, row ? String(row.expires_at - row.updated_at) : "no row");
  await guardFlush(env);
  check("G80-3 exactly one trust_kill line", killLines(rows).length === 1, JSON.stringify(rows.guard_log.map((g) => g.params && g.params[1])));
  check("G80-4 no KV mirror write on the early-return path", !env._puts.some(([k]) => k === "trust:" + actor), JSON.stringify(env._puts.map(([k]) => k)));
}

// Control A: no read failure, non-kill decrement — nothing logged, nothing extended.
{
  const env = makeKvEnv();
  const { db, rows } = makeMockD1(new Set());
  env.DB = db; env.D1_PRIMARY = "true";
  const actor = "g80.control-nokill";
  seedRow(rows, actor, 50);
  const res = await trustDec(env, actor, 25, "truth_postponed");
  checkEq("G80-5 control (50 -> 25) returns {25,0}", res, { score: 25, streak: 0 });
  const row = rows.actor_trust.get(actor);
  check("G80-6 control row keeps the 90-day expiry", !!row && row.expires_at - row.updated_at === TTL90 * 1000, row ? String(row.expires_at - row.updated_at) : "no row");
  await guardFlush(env);
  check("G80-7 control logs no trust_kill", killLines(rows).length === 0, JSON.stringify(rows.guard_log.map((g) => g.params && g.params[1])));
}

// Control B: read-back fails but the re-read succeeds — normal path, no duplicate log.
{
  const env = makeKvEnv();
  const { db, rows } = makeMockD1(new Set([2]));
  env.DB = db; env.D1_PRIMARY = "true";
  const actor = "g80.control-reread";
  seedRow(rows, actor, 25);
  const res = await trustDec(env, actor, 25, "truth_postponed");
  checkEq("G80-8 re-read success still returns the kill {0,0}", res, { score: 0, streak: 0 });
  const row = rows.actor_trust.get(actor);
  check("G80-9 re-read kill row expires at updated_at + 10 years", !!row && row.expires_at - row.updated_at === KILL_TTL * 1000, row ? String(row.expires_at - row.updated_at) : "no row");
  await guardFlush(env);
  check("G80-10 re-read path logs exactly one trust_kill (no duplicate)", killLines(rows).length === 1, JSON.stringify(rows.guard_log.map((g) => g.params && g.params[1])));
}

console.log(`\nperfile-g80-trustdec-readthrew: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
