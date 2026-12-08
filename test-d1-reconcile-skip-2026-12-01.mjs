// g11-F07 (2026-12-01): d1Reconcile must LOG entries it skips for cause
// (unparseable round payload / non-numeric trust score) instead of clearing
// them silently. Expired entries are still cleared silently by design.
// Harness copied from test-d1-primary-2026-11-26.mjs (MockD1 + fakeState +
// fakeQuota + d1env).
import { d1Reconcile, d1FbList, guardFlush } from "./worker.js";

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
  }
  withSession(bookmark) { this.sessionUsed = bookmark; return this; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    this.calls++;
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
      const keepN = +((sql.match(/LIMIT (\d+)/) || [])[1] || 500);
      const keep = new Set([...this.guard].sort((a, b) => b.ts - a.ts || b.id - a.id).slice(0, keepN).map((g) => g.id));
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
function fakeKv(throwAll = false) {
  const m = new Map();
  const kv = {
    get: async (k) => { if (throwAll) throw new Error("kv down"); return m.has(k) ? m.get(k) : null; },
    put: async (k, v) => { if (throwAll) throw new Error("kv down"); m.set(k, String(v)); },
    delete: async (k) => { if (throwAll) throw new Error("kv down"); m.delete(k); },
  };
  kv.raw = kv; return { kv, m };
}
function fakeState(throwAll = false) {
  const { kv, m } = fakeKv(throwAll);
  const idx = new Map();
  const s = {
    ...kv,
    putBatched: async (k, v) => { if (throwAll) throw new Error("kv down"); m.set(k, String(v)); },
    idxAppend: async (k, rec) => {
      if (throwAll) throw new Error("kv down");
      const arr = JSON.parse(m.get(k) || "[]");
      const kk = rec.m + "|" + rec.t + "|" + rec.p;
      if (!arr.some((r) => (r[0] + "|" + r[1] + "|" + r[2]) === kk)) arr.push([rec.m, rec.t, rec.p]);
      m.set(k, JSON.stringify(arr)); return true;
    },
  };
  s.raw = s; return { s, m, idx };
}
function fakeQuota(throwAll = false) {
  const store = new Map();
  const idx = new Map();
  const stub = {
    idFromName: () => "page",
    get: () => ({
      fetch: async (url, init) => {
        if (throwAll) throw new Error("do down");
        const b = JSON.parse(init.body), now = Date.now();
        const resp = (o) => ({ json: async () => o });
        if (b.op === "kc_claim") { const e = store.get("kc:" + b.k); if (e && e.e > now) return resp({ ok: false, v: e.v }); store.set("kc:" + b.k, { v: String(b.v || "1"), e: now + (b.ttl || 43200) * 1000 }); return resp({ ok: true }); }
        if (b.op === "kc_claims") { const results = []; for (const it of b.items) { const e = store.get("kc:" + it.k); if (e && e.e > now) results.push({ ok: false, v: e.v }); else { store.set("kc:" + it.k, { v: String(it.v || "1"), e: now + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return resp({ ok: true, results }); }
        if (b.op === "kc_del") { store.delete("kc:" + b.k); return resp({ ok: true }); }
        if (b.op === "kc_idxappend") { const arr = JSON.parse(idx.get(b.k) || "[]"); const kk = b.rec.m + "|" + b.rec.t + "|" + b.rec.p; if (!arr.some((r) => (r[0] + "|" + r[1] + "|" + r[2]) === kk)) arr.push([b.rec.m, b.rec.t, b.rec.p]); idx.set(b.k, JSON.stringify(arr)); return resp({ ok: true }); }
        if (b.op === "kc_list") { const entries = [...store.entries()].filter(([k]) => k.startsWith(b.prefix || "kc:")).slice(0, b.limit || 500).map(([k, e]) => ({ k, v: e.v, e: e.e })); return resp({ ok: true, entries }); }
        if (b.op === "kc_stats") return resp({ ok: true, lvl: 0, pct: { q: 0 } });
        return resp({ ok: false });
      },
    }),
  };
  return { stub, store, idx };
}
const d1env = (db, extra = {}) => ({ DB: db, D1_PRIMARY: "true", ...extra });

// ---------- g11-F07: skipped-for-cause entries are guard-logged, not silently cleared ----------
{
  const db = new MockD1(), { stub } = fakeQuota(), { s, m } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const now = Date.now(), future = now + 3600e3;
  await s.put("d1:fb", JSON.stringify([
    { k: "round:bad-json", v: "{not json", fb: "round", exp: future },          // unparseable round payload
    { k: "round:no-comp", v: JSON.stringify({ zone: "x" }), fb: "round", exp: future }, // round missing comp/roundNo
    { k: "trust:actor1", v: JSON.stringify({ score: "5" }), fb: "trust", exp: future }, // trust score not a number
    { k: "ev:good1", v: "1", exp: future },                                       // healthy claim — must still replay
    { k: "ev:expired1", v: "1", exp: now - 1000 },                                // expired — cleared silently by design
  ]));
  const n = await d1Reconcile(env);
  // 2026-12-08 (Q-071 fix round): d1Reconcile returns #replayed — only the 4
  // entries passing the expiry filter (worker.js:1029 'Returns #replayed',
  // :1042 replayed++ after the expiry continue, g11-F05). The expired entry
  // is dropped, not replayed, so the count is 4, not the list length 5.
  ok("reconcile: returns #replayed (entries passing the expiry filter)", n === 4, `n=${n}`);
  ok("reconcile: healthy claim replayed", db.claims.has("ev:good1"));
  ok("reconcile: no round_posts row from corrupt round entries", db.rounds.size === 0, `rounds=${db.rounds.size}`);
  ok("reconcile: d1:fb list cleared", (await d1FbList(env)).length === 0);
  await guardFlush({ STATE: s }); // D1-off flush: buffered lines drain into the KV array
  const lines = JSON.parse(m.get("guard:log") || "[]");
  const skip = lines.find((l) => l.what === "d1_reconcile_skip");
  ok("reconcile: d1_reconcile_skip guard line written", !!skip, JSON.stringify(lines.map((l) => l.what)));
  ok("reconcile: skip line names the corrupt round entry", skip && String(skip.text).includes("round:bad-json"), skip && String(skip.text));
  ok("reconcile: skip line names the comp-less round entry", skip && String(skip.text).includes("round:no-comp"), skip && String(skip.text));
  ok("reconcile: skip line names the bad-score trust entry", skip && String(skip.text).includes("trust:actor1"), skip && String(skip.text));
  ok("reconcile: skip line does NOT name the expired entry (silent by design)", skip && !String(skip.text).includes("ev:expired1"), skip && String(skip.text));
  ok("reconcile: skip line does NOT name the healthy replayed claim", skip && !String(skip.text).includes("ev:good1"), skip && String(skip.text));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
