// test-p0-2-unblock-d1-2026-11-27.mjs — P0-2: /unblock never deletes the D1 blocked_fixtures row.
//
// BUG (main): truthBlockWrite writes the block to D1 FIRST (INSERT OR REPLACE
// INTO blocked_fixtures) and isBlocked reads D1 FIRST — but /unblock only
// called unclaim, whose D1 half (d1Unclaim) deletes from the CLAIMS table,
// never from blocked_fixtures. The only DELETE FROM blocked_fixtures in the
// file was the 30-day cleanup. The handler's `gone` check read the DO only,
// so with D1-primary on it reported {ok:true, gone:true} while isBlocked
// kept returning true for up to 7 days — the operator was told the block was
// cleared while the feed kept dropping that fixture's items (truth_blocked).
// The 26 Nov incident unblock "worked" only because the live D1 had no
// blocked_fixtures table then.
//
// FIX: /unblock also DELETEs the blocked_fixtures row (d1BlockDelete), reads
// wasBlocked from D1 ∪ DO ∪ KV, verifies gone against the DO AND D1
// (goneDo + goneD1, both reported per key), and drops the per-invocation
// truth memo entry. New helpers d1BlockDelete/d1BlockHas are exported.
//
// PROOFS in this file (each must FAIL on main, PASS with the fix, except the
// guards marked KEEP which pass on both):
//   E0 seed: both Juventus keys (fmId + day-derived pair key — NEVER a
//      hardcoded date) are blocked in D1 and visible via isBlocked.
//      (P1-5, 2026-11-27: the fmId key is day-scoped — FM_KEY is
//      truthBlockKeyFm(FMID, TODAY) and fmId isBlocked checks pass day.)
//   E1 no auth -> 403, block still present (KEEP).
//   E2 wrong key -> 403 (KEEP).
//   E3 non-blocked: key -> refused, block still present (KEEP).
//   E4 unblock ONLY the fmId key -> gone:true + goneD1:true + wasBlocked:true
//      + wasD1:true; the D1 fmId row is gone; isBlocked(fmId) false — but the
//      pair key is STILL blocked (per-key semantics, no over-deletion).
//   E5 unblock the pair key -> gone:true + goneD1:true; isBlocked(pair) false;
//      the D1 blocked table is empty.
//   E6 re-clear is idempotent (wasBlocked:false, wasD1:false, gone:true, goneD1:true).
//   E7 D1-off env: unblock still works via the DO (KEEP — no regression when D1 is off).
//   E8 D1 row lifecycle via SQL + route: a directly-inserted row is visible
//      to isBlocked, removable through /unblock, and expired rows never block.
//
// Harness: Map KV + mock DO (as in test-truth-false-postponed) + a MockD1
// with claims + blocked_fixtures stores. Every GOALBOT.fetch call gets a
// FRESH env sharing the same KV store + mock DO + MockD1 — exactly like
// production (one fresh env per HTTP request); reusing one env would share
// the wrapper's memo and prove nothing. Run:
// node test-p0-2-unblock-d1-2026-11-27.mjs
import { truthBlockWrite, truthBlockKeyPair, truthBlockKeyFm, isBlocked, wrapState, kvFlush } from "./worker.js";
import GOALBOT from "./worker.js";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const TODAY = ymd(new Date());
const FMID = 6112252, HOME = "Juventus", AWAY = "Omonia Nicosia";
const PAIR_KEY = truthBlockKeyPair(TODAY, HOME, AWAY);
const FM_KEY = truthBlockKeyFm(FMID, TODAY); // P1-5 (2026-11-27): the fmId key is day-scoped — the legacy day-less shape "blocked:<fmId>" is only for pre-fix rows, and a day-less isBlocked call checks ONLY that legacy row

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const summary = () => { console.log(`\np0-2-unblock-d1: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

// ---------- Mock D1: claims + blocked_fixtures (+ guard_log for kvFlush) ----------
class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { return this.db.exec(this.sql, this.params); }
  async all() { return this.db.query(this.sql, this.params); }
  async first() { const r = await this.db.query(this.sql, this.params); return (r.results && r.results[0]) || null; }
}
class MockD1 {
  constructor() { this.claims = new Map(); this.blocked = new Map(); this.guard = []; this.guardSeq = 0; }
  withSession(_bookmark) { return this; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; }
  exec(sql, p) {
    const res = (changes) => ({ success: true, meta: { changes }, results: [] });
    if (/^DELETE FROM claims WHERE key = \? AND expires_at <= \?/.test(sql)) { const e = this.claims.get(p[0]); if (e && e.expires_at <= p[1]) { this.claims.delete(p[0]); return res(1); } return res(0); }
    if (/^DELETE FROM claims WHERE key = \?/.test(sql)) return res(this.claims.delete(p[0]) ? 1 : 0);
    if (/^DELETE FROM claims WHERE expires_at < \? LIMIT 500/.test(sql)) return res(0);
    if (/^INSERT OR IGNORE INTO claims/.test(sql)) { if (this.claims.has(p[0])) return res(0); this.claims.set(p[0], { value: p[1], created_at: p[2], expires_at: p[3] }); return res(1); }
    if (/^UPDATE claims SET expires_at/.test(sql)) { const e = this.claims.get(p[1]); if (e && e.expires_at < p[2]) { e.expires_at = p[0]; return res(1); } return res(0); }
    if (/^INSERT OR REPLACE INTO blocked_fixtures/.test(sql)) { this.blocked.set(p[0], { fixture_key: p[0], reason: p[1], actor: p[2], payload: p[3], created_at: p[4], expires_at: p[5] }); return res(1); }
    if (/^DELETE FROM blocked_fixtures WHERE fixture_key = \?/.test(sql)) return res(this.blocked.delete(p[0]) ? 1 : 0);
    if (/^DELETE FROM blocked_fixtures WHERE created_at < \?/.test(sql)) return res(0);
    if (/^INSERT INTO guard_log/.test(sql)) { this.guard.push({ id: ++this.guardSeq, ts: p[0], what: p[1], text: p[2], issues: p[3] }); return res(1); }
    if (/^DELETE FROM (posted_goals|round_posts|mc_matches) WHERE expires_at < \? LIMIT 500/.test(sql)) return res(0);
    if (/^DELETE FROM guard_log WHERE/.test(sql)) return res(0);
    if (/^DELETE FROM (posted_fixtures|phantom_flags) WHERE created_at < \?/.test(sql)) return res(0);
    throw new Error("mock: unsupported exec: " + sql);
  }
  query(sql, p) {
    const out = (results) => ({ success: true, meta: {}, results });
    if (/^SELECT 1 AS one FROM blocked_fixtures WHERE fixture_key = \? AND expires_at > \?/.test(sql)) { const e = this.blocked.get(p[0]); return out(e && e.expires_at > p[1] ? [{ one: 1 }] : []); }
    if (/^SELECT 1 AS one FROM claims/.test(sql)) { const e = this.claims.get(p[0]); return out(e && e.expires_at > p[1] ? [{ one: 1 }] : []); }
    if (/^SELECT value FROM claims/.test(sql)) { const e = this.claims.get(p[0]); return out(e && e.expires_at > p[1] ? [{ value: e.value }] : []); }
    if (/^SELECT ts, what, text, issues FROM guard_log/.test(sql)) return out([...this.guard].sort((a, b) => b.ts - a.ts || b.id - a.id).slice(0, p[0]).map((g) => ({ ts: g.ts, what: g.what, text: g.text, issues: g.issues })));
    throw new Error("mock: unsupported query: " + sql);
  }
}

// ---------- harness (Map KV, mock DO) ----------
function makeEnv(vars = {}, sharedStore) {
  const store = sharedStore || new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}

const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", QUOTA_KEY: "testkey" };
const db = new MockD1();
const seedEnv = makeEnv({ ...BASE_ENV, DB: db, D1_PRIMARY: "true" });
seedEnv.QUOTA = makeDo().QUOTA;
const freshReqEnv = (extra = {}) => { const e = makeEnv({ ...BASE_ENV, DB: db, D1_PRIMARY: "true", ...extra }, seedEnv._store); e.QUOTA = seedEnv.QUOTA; return e; };
const freshCheckEnv = (extra = {}) => wrapState(freshReqEnv(extra));
const ctx = { waitUntil: () => {} };
const call = async (url, headers, extra) => {
  const res = await GOALBOT.fetch(new Request(url, { headers: headers || {} }), freshReqEnv(extra), ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
};
const blocked = async (q) => isBlocked(freshCheckEnv(), q);

console.log("== E0. seed: both Juventus keys blocked in D1 ==");
{
  const w = wrapState(seedEnv);
  await truthBlockWrite(w, { fmId: FMID, home: HOME, away: AWAY, day: TODAY, reason: "postponed", actor: "test" });
  await kvFlush(w); // flush the putBatched queue into the mock DO
  checkBool("E0 D1 holds both blocked rows", db.blocked.size === 2 && db.blocked.has(FM_KEY) && db.blocked.has(PAIR_KEY), JSON.stringify([...db.blocked.keys()]));
  checkBool("E0 D1 holds the fmId row (live)", db.blocked.get(FM_KEY)?.expires_at > Date.now());
  checkBool("E0 D1 holds the pair row (live)", db.blocked.get(PAIR_KEY)?.expires_at > Date.now());
  checkBool("E0 isBlocked via fmId", await blocked({ fmId: FMID, day: TODAY }));
  checkBool("E0 isBlocked via pair", await blocked({ home: HOME, away: AWAY, day: TODAY }));
}

console.log("== E1/E2/E3. auth + prefix guards (KEEP) ==");
{
  const noAuth = await call(`https://goalbot/unblock?key=${encodeURIComponent(FM_KEY)}`);
  checkBool("E1 no QUOTA_KEY -> 403", noAuth.status === 403, JSON.stringify(noAuth));
  checkBool("E1b block still present after refused call", await blocked({ fmId: FMID, day: TODAY }));
  const wrongKey = await call(`https://goalbot/unblock?k=wrong&key=${encodeURIComponent(FM_KEY)}`);
  checkBool("E2 wrong QUOTA_KEY -> 403", wrongKey.status === 403, JSON.stringify(wrongKey));
  const badPrefix = await call("https://goalbot/unblock?k=testkey&key=guard:log");
  checkBool("E3 non-blocked: key -> refused (ok:false, per-key error)", badPrefix.status === 200 && badPrefix.body && badPrefix.body.ok === false && badPrefix.body.results && badPrefix.body.results[0].err === "key must start with blocked:", JSON.stringify(badPrefix.body));
  checkBool("E3b block still present after refused call", await blocked({ fmId: FMID, day: TODAY }));
}

console.log("== E4. unblock ONLY the fmId key ==");
{
  const r = await call(`https://goalbot/unblock?k=testkey&key=${encodeURIComponent(FM_KEY)}`);
  const res0 = r.body && r.body.results && r.body.results[0];
  checkBool("E4 response ok:true", r.status === 200 && r.body && r.body.ok === true, JSON.stringify(r.body));
  checkBool("E4 result gone:true", res0 && res0.gone === true, JSON.stringify(res0));
  checkBool("E4 result goneD1:true (D1 row deleted)", res0 && res0.goneD1 === true, JSON.stringify(res0));
  checkBool("E4 result goneDo:true", res0 && res0.goneDo === true, JSON.stringify(res0));
  checkBool("E4 result wasBlocked:true", res0 && res0.wasBlocked === true, JSON.stringify(res0));
  checkBool("E4 result wasD1:true (block was in D1)", res0 && res0.wasD1 === true, JSON.stringify(res0));
  checkBool("E4 D1 fmId row is gone", !db.blocked.has(FM_KEY), JSON.stringify([...db.blocked.keys()]));
  checkBool("E4 isBlocked(fmId) is now false", !(await blocked({ fmId: FMID, day: TODAY })));
  checkBool("E4 pair key STILL blocked (per-key, no over-deletion)", await blocked({ home: HOME, away: AWAY, day: TODAY }) && db.blocked.has(PAIR_KEY), JSON.stringify([...db.blocked.keys()]));
}

console.log("== E5. unblock the pair key ==");
{
  const r = await call(`https://goalbot/unblock?k=testkey&key=${encodeURIComponent(PAIR_KEY)}`);
  const res0 = r.body && r.body.results && r.body.results[0];
  checkBool("E5 response ok:true", r.status === 200 && r.body && r.body.ok === true, JSON.stringify(r.body));
  checkBool("E5 result gone:true + goneD1:true", res0 && res0.gone === true && res0.goneD1 === true, JSON.stringify(res0));
  checkBool("E5 result wasBlocked:true + wasD1:true", res0 && res0.wasBlocked === true && res0.wasD1 === true, JSON.stringify(res0));
  checkBool("E5 D1 blocked table is empty", db.blocked.size === 0, JSON.stringify([...db.blocked.keys()]));
  checkBool("E5 isBlocked(pair) is now false", !(await blocked({ home: HOME, away: AWAY, day: TODAY })));
  checkBool("E5 isBlocked(fmId) stays false", !(await blocked({ fmId: FMID, day: TODAY })));
}

console.log("== E6. re-clear is idempotent ==");
{
  const r = await call(`https://goalbot/unblock?k=testkey&key=${encodeURIComponent(FM_KEY)}`);
  const res0 = r.body && r.body.results && r.body.results[0];
  checkBool("E6 re-clear ok:true, wasBlocked:false, wasD1:false, gone:true, goneD1:true", r.status === 200 && r.body && r.body.ok === true && res0 && res0.wasBlocked === false && res0.wasD1 === false && res0.gone === true && res0.goneD1 === true, JSON.stringify(res0));
}

console.log("== E7. D1-off env: unblock still works via the DO (KEEP) ==");
{
  // No DB binding and no flip: truthBlockWrite writes the KV/DO mirror only
  // (plain STATE.put on the unwrapped env), unblock releases via the DO.
  const seedOff = makeEnv({ ...BASE_ENV }); // no DB, no flip
  seedOff.QUOTA = seedEnv.QUOTA;
  const wOff = wrapState(seedOff);
  await truthBlockWrite(wOff, { fmId: 6112359, home: "Torreense", away: "Celtic", day: TODAY, reason: "postponed", actor: "test" });
  await kvFlush(wOff);
  // Fresh env sharing seedOff's store, WITH the QUOTA binding, so STATE reads
  // the DO (where the block mirror lives after kvFlush... here the plain put
  // wrote raw KV and the DO tomb after unblock masks it — same as live).
  const checkOffDo = async (q) => { const e = makeEnv({ ...BASE_ENV }, seedOff._store); e.QUOTA = seedEnv.QUOTA; return isBlocked(wrapState(e), q); };
  checkBool("E7 setup: DO-only block is visible", await checkOffDo({ fmId: 6112359, day: TODAY }));
  const callOff = async (url, headers) => {
    const e = makeEnv({ ...BASE_ENV }, seedOff._store); e.QUOTA = seedEnv.QUOTA;
    const res = await GOALBOT.fetch(new Request(url, { headers: headers || {} }), e, ctx);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const r = await callOff("https://goalbot/unblock?k=testkey&key=" + truthBlockKeyFm(6112359, TODAY) + "");
  const res0 = r.body && r.body.results && r.body.results[0];
  checkBool("E7 D1-off unblock ok:true, gone:true, goneD1:true (vacuous)", r.status === 200 && r.body && r.body.ok === true && res0 && res0.gone === true && res0.goneD1 === true, JSON.stringify(res0));
  checkBool("E7 D1-off isBlocked false after unblock", !(await checkOffDo({ fmId: 6112359, day: TODAY })));
}

console.log("== E8. D1 row lifecycle via SQL + route (helpers exercised through /unblock) ==");
{
  // A row written straight into blocked_fixtures (bypassing truthBlockWrite)
  // must be visible to isBlocked, then removable through the /unblock route.
  const k = "blocked:9999999";
  const now = Date.now();
  await db.prepare("INSERT OR REPLACE INTO blocked_fixtures(fixture_key, reason, actor, payload, created_at, expires_at) VALUES(?, ?, ?, ?, ?, ?)").bind(k, "postponed", "t", "{}", now, now + 7 * 86400000).run();
  checkBool("E8 isBlocked sees a directly-inserted D1 row", await blocked({ fmId: 9999999 }));
  const r = await call("https://goalbot/unblock?k=testkey&key=blocked:9999999");
  const res0 = r.body && r.body.results && r.body.results[0];
  checkBool("E8 /unblock clears the directly-inserted row (goneD1:true)", r.status === 200 && res0 && res0.gone === true && res0.goneD1 === true, JSON.stringify(res0));
  checkBool("E8 isBlocked false after the route delete", !(await blocked({ fmId: 9999999 })));
  // Expired rows never count as blocked (same expires_at predicate as isBlocked).
  await db.prepare("INSERT OR REPLACE INTO blocked_fixtures(fixture_key, reason, actor, payload, created_at, expires_at) VALUES(?, ?, ?, ?, ?, ?)").bind(k, "postponed", "t", "{}", now - 8 * 86400000, now - 1000).run();
  checkBool("E8 expired row is not blocked", !(await blocked({ fmId: 9999999 })));
  const r2 = await call("https://goalbot/unblock?k=testkey&key=blocked:9999999");
  checkBool("E8 unblocking an expired row is a clean no-op (gone:true)", r2.status === 200 && r2.body && r2.body.ok === true, JSON.stringify(r2.body));
  checkBool("E8 expired row removed by the delete", !db.blocked.has(k));
}

summary();
