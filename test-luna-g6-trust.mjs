// test-luna-g6-trust.mjs — Luna wave, group G6 (27 Nov 2026):
//   N-P2-3 the kill switch silently resets after the trust-record expiry.
//
// Trust records expired after 90 days (TRUTH_TRUST_TTL) and a missing record
// reads as fresh {score: 100, streak: 0} — so a quarantined actor was
// silently re-enabled 90 days after the kill, contradicting the kill-switch
// contract ("until a human re-enables it (trustReset + a guard-log line)").
// The fix: a killed record (score 0) is written with TRUTH_TRUST_KILL_TTL
// (10 years in D1, no expiry in KV) by trustWrite and by trustDec's
// kill-aware UPDATE/INSERT; trustBump never revives a killed actor (its
// UPDATE would also have rewritten the kill TTL back to 90 days); only
// trustReset restores 100/0 with the normal 90-day TTL.
//   T1  KV: fresh actor -> 100/0.
//   T2  KV: a non-kill decrement writes with the 90-day TTL (unchanged).
//   T3  KV: the KILL write carries NO expirationTtl (permanent in KV).
//   T4  KV: after the kill, trustGet stays 0; trustBump returns 0/0 and
//       writes nothing (no revive, no TTL rewrite); a further decrement
//       stays at the 0 floor.
//   T5  KV: trustReset restores 100/0 with the 90-day TTL again.
//   T6  KV: trust_kill is logged once.
//   T7  D1: a non-kill decrement writes a row with 90-day expiry (unchanged).
//   T8  D1: the KILL write (decrement + kill-extension statement) carries
//       10-year expiry.
//   T9  D1: 91 days later the killed actor is STILL 0 (kill row alive),
//       while a 75-score row has expired back to fresh 100/0 (control that
//       the mock enforces expiry).
//   T10 D1: trustBump on a killed actor returns 0/0 and leaves the row
//       (score, streak, expiry) untouched.
//   T11 D1: trustReset restores 100/0 with 90-day expiry.
//
// Run: node test-luna-g6-trust.mjs
import { trustGet, trustDec, trustBump, trustReset, guardFlush, wrapState } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), "got " + JSON.stringify(got) + ", want " + JSON.stringify(want));

const DAY = 86400;
const TTL90 = 90 * DAY;
const KILL_TTL = 10 * 365 * DAY;

// ---------- KV env: recording put (same shape as test-dup-goal-fix.mjs) ----------
// TTL-aware: a put with expirationTtl expires (a KV mirror of an expired
// record must read as missing — otherwise the T9 control below could never
// observe the 90-day expiry). A put without opts never expires (the kill
// record's shape).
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
const readGuardLog = async () => {
  const env = makeKvEnv();
  const w = wrapState(env);
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const trustPuts = (env) => env._puts.filter(([k]) => k.startsWith("trust:"));

// ---------- T1–T6: KV path ----------
console.log("== N-P2-3 KV path: kill record never expires ==");
{
  const env = makeKvEnv();
  const actor = "kv.actor";
  checkEq("T1 fresh actor -> 100/0", await trustGet(env, actor), { score: 100, streak: 0 });
  checkEq("T2 -25 (truth contradiction) -> 75, streak 0", await trustDec(env, actor, 25, "truth_postponed"), { score: 75, streak: 0 });
  const p75 = trustPuts(env).at(-1);
  check("T2 non-kill write carries the 90-day TTL", !!p75 && !!p75[1] && p75[1].expirationTtl === TTL90, JSON.stringify(p75));
  await trustDec(env, actor, 25, "truth_postponed");
  await trustDec(env, actor, 25, "truth_postponed");
  const killed = await trustDec(env, actor, 25, "truth_postponed");
  checkEq("T3 three more contradictions (75-25-25-25) -> 0, kill-switch engaged", killed, { score: 0, streak: 0 });
  const pKill = trustPuts(env).at(-1);
  check("T3 KILL write carries NO expirationTtl (permanent in KV)", !!pKill && pKill[1] === null, JSON.stringify(pKill));
  checkEq("T4 trustGet after the kill still returns 0", await trustGet(env, actor), { score: 0, streak: 0 });
  const putsBefore = trustPuts(env).length;
  checkEq("T4 trustBump on a killed actor returns 0/0 (no revive)", await trustBump(env, actor), { score: 0, streak: 0 });
  check("T4 trustBump on a killed actor writes NOTHING (no TTL rewrite)", trustPuts(env).length === putsBefore, "puts: " + trustPuts(env).length + " vs " + putsBefore);
  checkEq("T4 a further decrement stays at the 0 floor", await trustDec(env, actor, 25, "truth_postponed"), { score: 0, streak: 0 });
  checkEq("T5 human reset -> 100/0", await trustReset(env, actor), { score: 100, streak: 0 });
  const pReset = trustPuts(env).at(-1);
  check("T5 reset write carries the 90-day TTL again (normal record)", !!pReset && !!pReset[1] && pReset[1].expirationTtl === TTL90, JSON.stringify(pReset));
  const g = await readGuardLog();
  check("T6 trust_kill logged once", g.filter((x) => x.what === "trust_kill").length === 1, JSON.stringify(g.map((x) => x.what)));
}

// ---------- D1 mock: faithful UPDATE simulation ----------
// Same shape as test-fixture-truth-2026-11-26.mjs makeMockD1, PLUS a real
// UPDATE actor_trust handler: it applies the SQL it receives, so a worker
// that still sent the old unconditional 90-day expiry would store 90 days
// here too. (The fixture-truth mock ignores UPDATEs, which is why its
// G-section only ever exercises the INSERT fallback.) The decrement UPDATE
// keeps its original 5-param layout ([n, now, exp, actor, now] — pinned by
// test-p1p2-audit-obs, whose mock destructures positionally); the kill
// extension is a second statement (UPDATE ... SET expires_at = ? ...).
function makeMockD1() {
  const rows = { actor_trust: new Map(), guard_log: [] };
  const db = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            run: async () => {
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
            },
            first: async () => {
              if (/FROM actor_trust/i.test(sql)) { const r = rows.actor_trust.get(params[0]); return r && r.expires_at > params[1] ? { score: r.score, streak: r.streak } : null; }
              return null;
            },
            all: async () => ({ results: [] }),
          };
        },
      };
    },
  };
  return { db, rows };
}

console.log("== N-P2-3 D1 path: kill row lives 10 years ==");
{
  const env = makeKvEnv();
  const { db, rows } = makeMockD1();
  env.DB = db; env.D1_PRIMARY = "true";
  const actor = "d1.actor";
  await trustDec(env, actor, 25, "truth_postponed");
  const row75 = rows.actor_trust.get(actor);
  check("T7 non-kill D1 row: score 75", !!row75 && row75.score === 75 && row75.streak === 0, JSON.stringify(row75));
  check("T7 non-kill D1 row expires at updated_at + 90 days (unchanged)", !!row75 && row75.expires_at - row75.updated_at === TTL90 * 1000, row75 ? String(row75.expires_at - row75.updated_at) : "no row");
  await trustDec(env, actor, 25, "truth_postponed");
  await trustDec(env, actor, 25, "truth_postponed");
  const killed = await trustDec(env, actor, 25, "truth_postponed");
  checkEq("T8 three more contradictions -> 0, kill-switch engaged", killed, { score: 0, streak: 0 });
  const rowKill = rows.actor_trust.get(actor);
  check("T8 KILL D1 row expires at updated_at + 10 years (not 90 days)", !!rowKill && rowKill.expires_at - rowKill.updated_at === KILL_TTL * 1000, rowKill ? String(rowKill.expires_at - rowKill.updated_at) : "no row");
  // 91 days later: the kill row is still alive, the 75-row control expired.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 91 * DAY * 1000;
    checkEq("T9 91 days later, killed actor still reads 0 (kill row alive)", await trustGet(env, actor), { score: 0, streak: 0 });
    const env2 = makeKvEnv();
    const { db: db2, rows: rows2 } = makeMockD1();
    env2.DB = db2; env2.D1_PRIMARY = "true";
    // A 75-score row written "now" (patched clock) with a 90-day expiry is
    // read as fresh once the clock passes it: write it unpatched first.
    Date.now = realNow;
    await trustDec(env2, "d1.control", 25, "truth_postponed");
    Date.now = () => realNow() + 91 * DAY * 1000;
    checkEq("T9 control: a 75-score row expired after 91 days reads fresh 100/0", await trustGet(env2, "d1.control"), { score: 100, streak: 0 });
    // trustBump on the killed actor: no revive, row untouched.
    const before = { ...rows.actor_trust.get(actor) };
    checkEq("T10 trustBump on a killed D1 actor returns 0/0 (no revive)", await trustBump(env, actor), { score: 0, streak: 0 });
    const after = rows.actor_trust.get(actor);
    check("T10 trustBump leaves the kill row untouched (score, streak, expiry)", !!after && after.score === before.score && after.streak === before.streak && after.expires_at === before.expires_at, JSON.stringify({ before, after }));
  } finally {
    Date.now = realNow;
  }
  checkEq("T11 human reset restores 100/0", await trustReset(env, actor), { score: 100, streak: 0 });
  const rowReset = rows.actor_trust.get(actor);
  check("T11 reset row expires at updated_at + 90 days again", !!rowReset && rowReset.expires_at - rowReset.updated_at === TTL90 * 1000, rowReset ? String(rowReset.expires_at - rowReset.updated_at) : "no row");
}

console.log(`\nluna-g6-trust: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
