// g12-F01 (2026-12-01): d1Backfill must return partial progress + a resumable
// cursor when D1 throws mid-loop, instead of propagating the throw (500 with
// no record of how far the backfill got).
// Harness copied from test-luna-g4a-2026-11-27.mjs (MockD1 + fakeDO through
// the REAL kcHandle), with failBatchAt added to MockD1.batch.
import { d1Backfill, kcHandle } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { return this.db.exec(this.sql, this.params); }
  async all() { return this.db.query(this.sql, this.params); }
  async first() { const r = await this.db.query(this.sql, this.params); return (r.results && r.results[0]) || null; }
}
class MockD1 {
  constructor() {
    this.claims = new Map(); this.posted = new Map(); this.rounds = new Map();
    this.guard = []; this.matches = new Map(); this.guardSeq = 0;
    this.calls = 0; this.failAll = false; this.failSql = null; this.sessionUsed = false;
    this.batchN = 0; this.failBatchAt = 0; // g12-F01 test hook: throw on the Nth batch() call
  }
  withSession(bookmark) { this.sessionUsed = bookmark; return this; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    this.calls++;
    this.batchN++;
    if (this.failBatchAt && this.batchN === this.failBatchAt) throw new Error("D1 simulated failure: mid-loop batch");
    if (this.failAll) throw new Error("D1 simulated failure: overloaded");
    for (const s of stmts) if (this.failSql && this.failSql.test(s.sql)) throw new Error("D1 simulated failure: " + s.sql.slice(0, 40));
    const out = [];
    this._inBatch = true;
    try { for (const s of stmts) out.push(await s.run()); } finally { this._inBatch = false; }
    return out;
  }
  _fail(sql) { if (this.failAll) throw new Error("D1 simulated failure: overloaded"); if (this.failSql && this.failSql.test(sql)) throw new Error("D1 simulated failure: " + sql.slice(0, 40)); }
  exec(sql, p) {
    if (!this._inBatch) this.calls++; this._fail(sql);
    const res = (changes) => ({ success: true, meta: { changes }, results: [] });
    if (/^DELETE FROM claims WHERE key = \? AND expires_at <= \?/.test(sql)) { const e = this.claims.get(p[0]); if (e && e.expires_at <= p[1]) { this.claims.delete(p[0]); return res(1); } return res(0); }
    if (/^DELETE FROM claims WHERE key = \?/.test(sql)) return res(this.claims.delete(p[0]) ? 1 : 0);
    if (/^INSERT OR IGNORE INTO claims/.test(sql)) {
      const [k, v, created, exp] = p.length === 4 ? p : [p[0], "1", p[1], p[2]];
      if (this.claims.has(k)) return res(0);
      this.claims.set(k, { value: v, created_at: created, expires_at: exp }); return res(1);
    }
    if (/^UPDATE claims SET expires_at/.test(sql)) { const e = this.claims.get(p[1]); if (e && e.expires_at < p[2]) { e.expires_at = p[0]; return res(1); } return res(0); }
    if (/^DELETE FROM posted_goals WHERE fm_id/.test(sql)) { const k = p[0] + "|" + p[1] + "|" + p[2] + "|" + p[3]; const e = this.posted.get(k); if (e && e.expires_at <= p[4]) { this.posted.delete(k); return res(1); } return res(0); }
    if (/^DELETE FROM round_posts WHERE comp/.test(sql)) { const k = p[0] + "|" + p[1] + "|" + p[2] + "|round"; const e = this.rounds.get(k); if (e && e.expires_at <= p[3]) { this.rounds.delete(k); return res(1); } return res(0); }
    if (/^INSERT INTO guard_log\(ts, what, text, issues\) SELECT/.test(sql)) { if (this.guard.some((g) => g.ts === p[4] && g.what === p[5] && g.text === p[6])) return res(0); this.guard.push({ id: ++this.guardSeq, ts: p[0], what: p[1], text: p[2], issues: p[3] }); return res(1); }
    if (/^INSERT OR IGNORE INTO posted_goals/.test(sql)) {
      const k = p[0] + "|" + p[1] + "|" + p[3] + "|" + p[4];
      if (this.posted.has(k)) return res(0);
      this.posted.set(k, { fm_id: p[0], min_raw: p[1], min_true: p[2], team_key: p[3], pk: p[4], posted_at: p[5], expires_at: p[6] }); return res(1);
    }
    if (/^INSERT OR REPLACE INTO round_posts/.test(sql)) { const k = p[0] + "|" + p[1] + "|" + p[2] + "|snap"; this.rounds.set(k, { comp: p[0], zone: p[1], round_no: p[2], kind: "snap", sig: p[3], settled_at: p[4], posted_at: p[5], expires_at: p[6] }); return res(1); }
    if (/^INSERT OR IGNORE INTO round_posts/.test(sql)) { const kind = /'snap'/.test(sql) ? "snap" : "round"; const k = p[0] + "|" + p[1] + "|" + p[2] + "|" + kind; if (this.rounds.has(k)) return res(0); this.rounds.set(k, kind === "snap" ? { comp: p[0], zone: p[1], round_no: p[2], kind, sig: p[3], settled_at: p[4], posted_at: p[5], expires_at: p[6] } : { comp: p[0], zone: p[1], round_no: p[2], kind, sig: null, settled_at: null, posted_at: p[3], expires_at: p[4] }); return res(1); }
    if (/^INSERT OR REPLACE INTO mc_matches/.test(sql)) { this.matches.set(p[0] + "|" + p[1], { day: p[0], espn_id: p[1], fm_id: p[2], payload: p[3], expires_at: p[4] }); return res(1); }
    if (/^INSERT INTO guard_log/.test(sql)) { this.guard.push({ id: ++this.guardSeq, ts: p[0], what: p[1], text: p[2], issues: p[3] }); return res(1); }
    if (/^DELETE FROM (claims|posted_goals|round_posts|mc_matches) WHERE expires_at < \? LIMIT 500/.test(sql)) {
      const table = sql.match(/^DELETE FROM (\w+)/)[1];
      const store = { claims: this.claims, posted_goals: this.posted, round_posts: this.rounds, mc_matches: this.matches }[table];
      let n = 0; for (const [k, v] of [...store.entries()]) { if (n >= 500) break; if (v.expires_at < p[0]) { store.delete(k); n++; } } return res(n);
    }
    if (/^DELETE FROM guard_log WHERE ts < \?/.test(sql)) { const before = this.guard.length; this.guard = this.guard.filter((g) => g.ts >= p[0]); return res(before - this.guard.length); }
    if (/^DELETE FROM (posted_fixtures|phantom_flags|blocked_fixtures) WHERE created_at < \?/.test(sql)) return res(0);
    if (/^DELETE FROM guard_log WHERE id NOT IN/.test(sql)) {
      const keep = new Set([...this.guard].sort((a, b) => b.ts - a.ts || b.id - a.id).slice(0, 500).map((g) => g.id));
      const before = this.guard.length; this.guard = this.guard.filter((g) => keep.has(g.id)); return res(before - this.guard.length);
    }
    throw new Error("mock: unsupported exec: " + sql);
  }
  query(sql, p) {
    if (!this._inBatch) this.calls++; this._fail(sql);
    const out = (results) => ({ success: true, meta: {}, results });
    if (/^SELECT 1 AS one/.test(sql)) return out([{ one: 1 }]);
    if (/^SELECT value FROM claims/.test(sql)) { const e = this.claims.get(p[0]); return out(e && e.expires_at > p[1] ? [{ value: e.value }] : []); }
    if (/^SELECT min_raw, team_key, pk FROM posted_goals/.test(sql)) return out([...this.posted.values()].filter((r) => r.fm_id === p[0] && r.expires_at > p[1]).map((r) => ({ min_raw: r.min_raw, team_key: r.team_key, pk: r.pk })));
    if (/^SELECT sig, settled_at FROM round_posts/.test(sql)) { const r = this.rounds.get(p[0] + "|" + p[1] + "|" + p[2] + "|" + p[3]); return out(r && r.expires_at > p[4] ? [{ sig: r.sig, settled_at: r.settled_at }] : []); }
    if (/^SELECT payload FROM mc_matches WHERE day = \? AND espn_id/.test(sql)) { const r = this.matches.get(p[0] + "|" + p[1]); return out(r && r.expires_at > p[2] ? [{ payload: r.payload }] : []); }
    if (/^SELECT payload FROM mc_matches WHERE day = \?/.test(sql)) return out([...this.matches.values()].filter((r) => r.day === p[0] && r.expires_at > p[1]).map((r) => ({ payload: r.payload })));
    if (/^SELECT ts, what, text, issues FROM guard_log/.test(sql)) return out([...this.guard].sort((a, b) => b.ts - a.ts || b.id - a.id).slice(0, p[0]).map((g) => ({ ts: g.ts, what: g.what, text: g.text, issues: g.issues })));
    throw new Error("mock: unsupported query: " + sql);
  }
}
function fakeDO() {
  const store = new Map();
  const st = {
    get: async (k) => {
      if (Array.isArray(k)) { const m = new Map(); for (const kk of k) if (store.has(kk)) m.set(kk, store.get(kk)); return m; }
      return store.has(k) ? store.get(k) : undefined;
    },
    put: async (k, v) => { store.set(k, v); },
    delete: async (ks) => { for (const k of (Array.isArray(ks) ? ks : [ks])) store.delete(k); },
    list: async ({ prefix = "kc:", limit = 500, startAfter } = {}) => {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const out = [];
      for (const k of keys) {
        if (startAfter && k <= startAfter) continue;
        out.push([k, store.get(k)]);
        if (out.length >= limit) break;
      }
      return out;
    },
  };
  const stub = {
    idFromName: () => "page",
    get: () => ({ fetch: async (url, init) => ({ json: async () => kcHandle(st, JSON.parse(init.body)) }) }),
  };
  return { stub, store, st };
}
const d1env = (db, extra = {}) => ({ DB: db, D1_PRIMARY: "true", ...extra });

// ---------- g12-F01: mid-loop D1 throw returns progress + resumable cursor ----------
{
  const db = new MockD1(), { stub, store } = fakeDO();
  const now = Date.now();
  // 30 live claims -> 60 stmts (DELETE + INSERT each) -> chunk 1 (40 stmts,
  // 20 claims) commits, chunk 2 throws.
  for (let i = 0; i < 30; i++) store.set("kc:ev:bf" + String(i).padStart(2, "0"), { v: "mustcover", e: now + 3600e3 });
  const env = d1env(db, { QUOTA: stub });
  db.failBatchAt = 2;
  let out, threw = null;
  try { out = await d1Backfill(env, ""); } catch (e) { threw = e; }
  ok("backfill: mid-loop D1 throw does NOT propagate", threw === null, threw && String(threw.message || threw));
  ok("backfill: done=false on mid-loop failure", out && out.done === false, JSON.stringify(out));
  ok("backfill: err names the failure", out && typeof out.err === "string" && out.err.includes("mid-loop"), JSON.stringify(out && out.err));
  ok("backfill: next is the page-start cursor (resume re-runs this page)", out && out.next === "", JSON.stringify(out && out.next));
  ok("backfill: inserted counts the committed first chunk (20 claims)", out && out.inserted === 20, JSON.stringify(out && out.inserted));
  ok("backfill: per-table claims count matches", out && out.tables.claims === 20, JSON.stringify(out && out.tables));
  ok("backfill: first-chunk claims are in D1", db.claims.size === 20, `claims=${db.claims.size}`);
  // Resume from the returned cursor with D1 healthy: idempotent re-run.
  db.failBatchAt = 0;
  const out2 = await d1Backfill(env, out.next);
  ok("backfill: resume completes the page", out2.done === true && out2.next === "", JSON.stringify(out2));
  ok("backfill: resume imports the remaining 10 claims", out2.inserted === 10, JSON.stringify(out2.inserted));
  ok("backfill: all 30 claims present after resume", db.claims.size === 30, `claims=${db.claims.size}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
