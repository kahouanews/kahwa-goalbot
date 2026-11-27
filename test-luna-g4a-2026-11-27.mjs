// Luna re-audit fix wave, group G4a — N-P0-7 + N-P1-12 (2026-11-27).
// Backfill must NOT import DO claim tombstones as live D1 claims (N-P0-7),
// must NOT renew expired rows with a fresh 24h TTL (N-P1-12), and must never
// infer a live claim from a missing value.
// Harness pattern copied from work/base/test-d1-primary-2026-11-26.mjs
// (MockD1 + d1env); the DO side uses the REAL kcHandle from ./worker.js
// through a QUOTA stub, so kc_list/kc_del are exercised for real, not stubbed.
import { d1Backfill, kcHandle } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- MockD1 (copied from test-d1-primary-2026-11-26.mjs) ----------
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
    if (/^DELETE FROM guard_log WHERE ts < \?/.test(sql)) {
      const before = this.guard.length; this.guard = this.guard.filter((g) => g.ts >= p[0]); return res(before - this.guard.length);
    }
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

// ---------- Fake DO storage wired through the REAL kcHandle ----------
function fakeDO() {
  const store = new Map(); // full "kc:..." keys -> {v, e, tomb}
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

// ---------- 1. kc_list exposes the tombstone flag (N-P0-7) ----------
{
  const { stub, store } = fakeDO();
  const env = { QUOTA: stub };
  const now = Date.now();
  store.set("kc:ev:tomb1", { tomb: 1, e: now + 30 * 86400000 }); // as kc_del writes it
  store.set("kc:ev:live1", { v: "mustcover", e: now + 3600e3 });
  const r2 = await (async () => { const { json } = await stub.get().fetch("https://quota/", { method: "POST", body: JSON.stringify({ op: "kc_list", prefix: "kc:", limit: 500 }) }); return json(); })();
  const tomb = r2.entries.find((e) => e.k === "kc:ev:tomb1");
  const live = r2.entries.find((e) => e.k === "kc:ev:live1");
  ok("kc_list: tombstone entry carries tomb=1", tomb && tomb.tomb === 1, JSON.stringify(tomb));
  ok("kc_list: tombstone entry carries no value", tomb && tomb.v === undefined, JSON.stringify(tomb));
  ok("kc_list: live entry carries tomb=0 and its value", live && live.tomb === 0 && live.v === "mustcover", JSON.stringify(live));
}

// ---------- 2. kc_del then kc_list round-trip ----------
{
  const { stub, store } = fakeDO();
  await kcHandle(store && { get: async (k) => store.get(k), put: async (k, v) => store.set(k, v), delete: async (k) => store.delete(k), list: async () => [] }, { op: "kc_del", k: "ev:gone" });
  const r = await (async () => { const { json } = await stub.get().fetch("https://quota/", { method: "POST", body: JSON.stringify({ op: "kc_list", prefix: "kc:", limit: 500 }) }); return json(); })();
  const e = r.entries.find((x) => x.k === "kc:ev:gone");
  ok("kc_del round-trip: kc_list flags the deleted key as a tombstone", e && e.tomb === 1, JSON.stringify(e));
}

// ---------- 3. Backfill: tombstone / expired / missing-value / live matrix ----------
{
  const db = new MockD1(), { stub, store } = fakeDO();
  const now = Date.now();
  // live claim — must be backfilled with its own expiry
  store.set("kc:ev:live", { v: "mustcover", e: now + 3600e3 });
  // tombstone (released claim, 30-day tomb expiry) — must NOT become a D1 claim
  store.set("kc:ev:released", { tomb: 1, e: now + 30 * 86400000 });
  // expired claim — must NOT be renewed with a fresh 24h TTL
  store.set("kc:ev:expired", { v: "mustcover", e: now - 1000 });
  // expired exactly at now — "at or before now" is expired too
  store.set("kc:ev:expired-now", { v: "mustcover", e: now });
  // legacy entry with no expiry (e: 0) — genuinely unexpired: default 24h TTL
  store.set("kc:ev:legacy", { v: "mustcover", e: 0 });
  // live row with no value — must never become a "1" claim
  store.set("kc:ev:novalue", { e: now + 3600e3 });
  // expired non-claim rows must not resurrect either
  store.set("kc:mcgoalidx:expired", { v: JSON.stringify([["20", "teamz", "ppp"]]), e: now - 1000 });
  store.set("kc:st:round:esp.1:16", { v: "1", e: now - 1000 });
  // tombstoned mcgoalidx — no posted_goals rows from it
  store.set("kc:mcgoalidx:tomb", { tomb: 1, e: now + 30 * 86400000 });
  const env = d1env(db, { QUOTA: stub });
  const out = await d1Backfill(env, "");
  ok("backfill: done in one page", out.done === true && out.next === "");
  ok("backfill: live claim imported", db.claims.has("ev:live"), [...db.claims.keys()].join(","));
  ok("backfill: live claim keeps its own expiry", db.claims.get("ev:live")?.expires_at === now + 3600e3, String(db.claims.get("ev:live")?.expires_at));
  ok("backfill: live claim keeps its value", db.claims.get("ev:live")?.value === "mustcover");
  ok("backfill N-P0-7: released (tombstone) claim NOT imported", !db.claims.has("ev:released"), [...db.claims.keys()].join(","));
  ok("backfill N-P1-12: expired claim NOT renewed", !db.claims.has("ev:expired"), [...db.claims.keys()].join(","));
  ok("backfill N-P1-12: expiry == now is expired, NOT renewed", !db.claims.has("ev:expired-now"));
  ok("backfill: legacy no-expiry entry imported with default 24h TTL", db.claims.has("ev:legacy") && db.claims.get("ev:legacy").expires_at > now + 86000e3 && db.claims.get("ev:legacy").expires_at <= now + 86400e3 + 5000, String(db.claims.get("ev:legacy")?.expires_at)); // +5000ms: d1Backfill takes its own Date.now() after this test captured `now`, so expires_at is always a few ms past now+24h; the bound must allow that skew (test-bug fix, worker logic unchanged)
  ok("backfill N-P0-7: missing value never becomes a \"1\" claim", !db.claims.has("ev:novalue"), [...db.claims.keys()].join(","));
  ok("backfill: expired mcgoalidx imports no posted_goals", db.posted.size === 0, `posted=${db.posted.size}`);
  ok("backfill: expired st:round: imports no round_post", db.rounds.size === 0, `rounds=${db.rounds.size}`);
  ok("backfill: only the 2 expected claims exist", eq([...db.claims.keys()].sort(), ["ev:legacy", "ev:live"]), [...db.claims.keys()].join(","));
  ok("backfill: claims table count is 2", out.tables.claims === 2, JSON.stringify(out.tables));
  const out2 = await d1Backfill(env, "");
  ok("backfill: re-run inserts 0 (idempotent)", out2.inserted === 0, `inserted=${out2.inserted}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
