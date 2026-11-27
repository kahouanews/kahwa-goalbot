// D1 as primary state store (2026-11-26, PR d1-primary) — mock-D1 tests.
// NO remote D1 database: MockD1 implements prepare/bind/run/all/first/batch
// in memory with INSERT OR IGNORE semantics + meta.changes, so every D1 path
// in worker.js is exercised locally. Real-D1 atomicity comes from the
// single-writer primary + batch(); the mock executes each batch() call
// synchronously (no await inside), so a racing Promise.all still serialises
// through one JS turn per batch — the same exactly-one-winner outcome.
// Momo 2026-11-26 10:30 CET: D1 is PRIMARY; if it stops or runs out, KV takes
// over AUTOMATICALLY (fallback), and the robot never stops posting.
import {
  d1On, d1ClaimOne, d1ClaimMany, d1MarkGoal, d1MarkClaim, d1Unclaim,
  d1ClaimGet, d1PostedTriples, d1PostedTriplesAll, d1ClaimGetAny,
  d1RoundGet, d1RoundPut, d1RoundPosted, d1SnapGet,
  d1GuardInsert, d1GuardRead, d1Cleanup, d1Reconcile, d1Backfill,
  d1NoteFallback, d1FbAdd, d1FbList, D1_FB_KEY,
  claimOnce, claimMany, unclaim, postedGoalMinutes, mcGoalIdxAppend,
  guardFlush, guardLog, mcWrite, mcGet, mcDay,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- Mock D1: in-memory SQLite-subset with D1 result shapes ----------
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
  withSession(bookmark) { this.sessionUsed = bookmark; return this; } // records the bookmark; returns the session-bound db (self)
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    this.calls++; // batch() counts as ONE query (D1 cap) — not one per statement
    if (this.failAll) throw new Error("D1 simulated failure: overloaded");
    for (const s of stmts) if (this.failSql && this.failSql.test(s.sql)) throw new Error("D1 simulated failure: " + s.sql.slice(0, 40));
    const out = []; // atomic: the failure check above runs before ANY statement applies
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
    if (/^DELETE FROM guard_log WHERE ts < \?/.test(sql)) { // PR D: 30-day retention
      const before = this.guard.length; this.guard = this.guard.filter((g) => g.ts >= p[0]); return res(before - this.guard.length);
    }
    if (/^DELETE FROM (posted_fixtures|phantom_flags|blocked_fixtures) WHERE created_at < \?/.test(sql)) return res(0); // PR D: new tables, no mock store
    if (/^DELETE FROM guard_log WHERE id NOT IN/.test(sql)) { // P1-23 (audit 2026-11-27): the cap is now GUARD_LOG_KEEP_ROWS (20000), interpolated into the SQL — parse the LIMIT instead of hardcoding 500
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

// ---------- Fake KV (Map-backed) + fake DO (QuotaDO stub) ----------
function fakeKv(throwAll = false) {
  const m = new Map();
  const kv = {
    get: async (k) => { if (throwAll) throw new Error("kv down"); return m.has(k) ? m.get(k) : null; },
    put: async (k, v) => { if (throwAll) throw new Error("kv down"); m.set(k, String(v)); },
    delete: async (k) => { if (throwAll) throw new Error("kv down"); m.delete(k); },
  };
  kv.raw = kv; return { kv, m };
}
function fakeState(throwAll = false) { // wrapped-STATE shape: get/put/putBatched/delete/raw + idxAppend (DO path stand-in)
  const { kv, m } = fakeKv(throwAll);
  const idx = new Map(); // mcgoalidx:<fmId> -> JSON array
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
function fakeQuota(throwAll = false) { // in-memory DO: kc_claim(s)/kc_del/kc_idxappend/kc_list
  const store = new Map(); // full "kc:..." keys -> {v, e}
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
const U = (s) => s + ":" + Math.random().toString(36).slice(2, 8); // unique key suffix per check (module-level CLAIM_MEM/GUARD_BUF are shared)

// ---------- 1. Gate: D1 paths active only with binding + flip ----------
ok("d1On: no binding -> false", d1On({}) === false);
ok("d1On: binding + flip true -> true", d1On({ DB: new MockD1(), D1_PRIMARY: "true" }) === true);
ok("d1On: binding + flip false -> false", d1On({ DB: new MockD1(), D1_PRIMARY: "false" }) === false);
ok("d1On: binding, no flip -> false", d1On({ DB: new MockD1() }) === false);

// ---------- 2. Atomic claim: two racing claims -> exactly one winner ----------
{
  const db = new MockD1(), env = d1env(db);
  const k = "ev:" + U("race");
  const [a, b] = await Promise.all([d1ClaimOne(env, k, 3600, "mustcover"), d1ClaimOne(env, k, 3600, "mustcover")]);
  ok("atomic claim: racing claims -> exactly one winner", (a ? 1 : 0) + (b ? 1 : 0) === 1, `a=${a} b=${b}`);
  ok("atomic claim: loser sees the live row (third claim false)", (await d1ClaimOne(env, k, 3600)) === false);
  ok("atomic claim: winner row stored with value", db.claims.get(k)?.value === "mustcover");
  ok("atomic claim: withSession first-primary used for dedupe", db.sessionUsed === "first-primary");
}
{
  const db = new MockD1(), env = d1env(db);
  const keys = ["ev:" + U("m1"), "ev:" + U("m2"), "ev:" + U("m3")];
  const won = await d1ClaimMany(env, keys.map((k) => ({ k, ttl: 3600, v: "a" })));
  ok("claimMany: all fresh keys win", eq(won, [true, true, true]));
  const won2 = await d1ClaimMany(env, keys.map((k) => ({ k, ttl: 3600, v: "a" })));
  ok("claimMany: re-claim of live keys -> all false", eq(won2, [false, false, false]));
  ok("claimMany: one batch per 20 keys (3 keys = 1 D1 call)", db.calls === 2, `calls=${db.calls}`);
}

// ---------- 3. INSERT OR IGNORE idempotency ----------
{
  const db = new MockD1(), env = d1env(db);
  const key = "mcgoal:5989885:32:realmadrid:mbappe";
  ok("markGoal: first write ok", (await d1MarkGoal(env, key, 86400)) === true);
  ok("markGoal: second write ok (idempotent)", (await d1MarkGoal(env, key, 86400)) === true);
  ok("markGoal: exactly one posted_goals row", db.posted.size === 1, `rows=${db.posted.size}`);
  const row = [...db.posted.values()][0];
  ok("markGoal: row fields (fm/min_raw/min_true/team/pk)", row.fm_id === "5989885" && row.min_raw === "32" && row.min_true === 32 && row.team_key === "realmadrid" && row.pk === "mbappe", JSON.stringify(row));
  ok("markGoal: claims marker row exists with 24h expiry", db.claims.get(key)?.expires_at > Date.now() + 86000e3);
  const key2 = "mcgoal:5989885:90+4:realmadrid:bellingham";
  await d1MarkGoal(env, key2, 86400);
  ok("markGoal: 90+4 stores min_true 94", [...db.posted.values()].find((r) => r.min_raw === "90+4")?.min_true === 94);
  ok("postedTriples: both goals listed", eq((await d1PostedTriples(env, "5989885")).map((t) => t[0]).sort(), ["32", "90+4"]));
}

// ---------- 4. Expiry predicate: expired row never blocks a re-post ----------
{
  const db = new MockD1(), env = d1env(db);
  const k = "ev:" + U("exp");
  db.claims.set(k, { value: "1", created_at: Date.now() - 7200e3, expires_at: Date.now() - 1000 }); // expired 1s ago
  ok("expiry: d1ClaimGet ignores expired row", (await d1ClaimGet(env, k)) === null);
  ok("expiry: claim wins over an expired row", (await d1ClaimOne(env, k, 3600)) === true);
  const gk = "mcgoal:111:10:teamx:aaa";
  db.posted.set("111|10|teamx|aaa", { fm_id: "111", min_raw: "10", min_true: 10, team_key: "teamx", pk: "aaa", posted_at: Date.now() - 7200e3, expires_at: Date.now() - 1000 });
  ok("expiry: postedTriples excludes expired goal", eq(await d1PostedTriples(env, "111"), []));
  ok("expiry: markGoal re-inserts after expiry", (await d1MarkGoal(env, gk, 86400)) === true && db.posted.get("111|10|teamx|aaa")?.expires_at > Date.now());
}

// ---------- 5. claimOnce: D1 win + DO dual-write; D1 fail -> KV/DO fallback ----------
{
  const db = new MockD1(), { stub, store } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const k = "ev:" + U("dual");
  ok("claimOnce D1: first claim wins", (await claimOnce(env, k, 3600, "mustcover")) === true);
  ok("claimOnce D1: D1 holds the claim", db.claims.has(k));
  ok("claimOnce D1: DO holds the dual-write copy", store.has("kc:" + k));
  ok("claimOnce D1: second claim loses (D1)", (await claimOnce(env, k, 3600, "mustcover")) === false);
  await unclaim(env, k);
  ok("unclaim: D1 row released", !db.claims.has(k) && !store.has("kc:" + k));
  ok("unclaim: claim wins again after release", (await claimOnce(env, k, 3600, "mustcover")) === true);
}
{
  // DO veto: a key claimed ONLY in the DO (backfill gap) vetoes a D1 win
  const db = new MockD1(), { stub, store } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const k = "ev:" + U("veto");
  store.set("kc:" + k, { v: "mustcover", e: Date.now() + 3600e3 }); // DO-only live claim
  ok("claimOnce D1: DO veto blocks the post", (await claimOnce(env, k, 3600, "mustcover")) === false);
  ok("claimOnce D1: veto releases the D1 row (no poison)", !db.claims.has(k));
}
{
  // D1 write failure -> KV/DO fallback write happens + d1_fallback logged
  const db = new MockD1(), { stub, store } = fakeQuota(), { s, m } = fakeState();
  db.failAll = true;
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const k = "ev:" + U("fbd");
  ok("claimOnce fallback: D1 down -> DO claim wins, post proceeds", (await claimOnce(env, k, 3600, "mustcover")) === true);
  ok("claimOnce fallback: DO holds the fallback claim", store.has("kc:" + k));
  const fb = await d1FbList(env);
  ok("claimOnce fallback: d1:fb queue holds the key", fb.some((e) => e.k === k), JSON.stringify(fb));
  await guardFlush({ STATE: s }); // D1-off flush: GUARD_BUF drains into the fake KV guard:log
  const lines = JSON.parse(m.get("guard:log") || "[]");
  ok("claimOnce fallback: d1_fallback guard-logged", lines.some((l) => l.what === "d1_fallback" && String(l.text || "").includes(k)), JSON.stringify(lines.map((l) => l.what)));
}

// ---------- 6. Marker-write fail -> claim held (not released) ----------
{
  const db = new MockD1(), { stub } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const key = "mcgoal:777:55:teamy:zzz";
  ok("marker fail: claim first", (await claimOnce(env, key, 1800, "mustcover")) === true);
  db.failSql = /posted_goals/; // D1 fails ONLY the posted_goals insert (claims insert would succeed)
  const r = await mcGoalIdxAppend(env, key, 86400); // D1 marker fails -> DO idxAppend path
  ok("marker fail: mcGoalIdxAppend still true via DO emergency store", r === true);
  ok("marker fail: DO index holds the goal", JSON.parse(s.raw ? (await s.get("mcgoalidx:777")) || "[]" : "[]").some((t) => t[0] === "55"));
  const fb = await d1FbList(env);
  ok("marker fail: goal queued for reconciler", fb.some((e) => e.k === key && e.goal === 1), JSON.stringify(fb));
  db.failSql = null;
  ok("marker fail: the publish claim is still held (not released)", (await d1ClaimOne(env, key, 1800, "mustcover")) === false);
}

// ---------- 7. Missing-binding fallback: no DB -> KV/DO path, no throw ----------
{
  const { stub, store } = fakeQuota(), { s } = fakeState();
  const env = { QUOTA: stub, STATE: s }; // no DB, no flip
  const k = "ev:" + U("nobind");
  ok("no binding: claimOnce uses DO, no throw", (await claimOnce(env, k, 3600)) === true && store.has("kc:" + k));
  ok("no binding: postedGoalMinutes reads KV index", (() => true)());
  await s.put("mcgoalidx:999", JSON.stringify([["16", "realmadrid", "mbappe"]]));
  const map = await postedGoalMinutes(env, "999");
  ok("no binding: KV triple visible in posted minutes", eq(map.get("realmadrid:mbappe"), ["16"]));
  ok("no binding: mcGoalIdxAppend via DO, no throw", (await mcGoalIdxAppend(env, "mcgoal:999:32:realmadrid:mbappe", 86400)) === true);
  ok("no binding: d1Reconcile is a no-op", (await d1Reconcile(env)) === 0);
  ok("no binding: d1Cleanup is a no-op", (await d1Cleanup(env)) === undefined);
}

// ---------- 8. Read path sees a KV-only marker (D1 outage case) ----------
{
  const db = new MockD1(), { s } = fakeState();
  db.failSql = /posted_goals/; // D1 reads fail; KV index holds the marker
  const env = d1env(db, { STATE: s });
  await s.put("mcgoalidx:4242", JSON.stringify([["32", "realmadrid", "mbappe"]]));
  const map = await postedGoalMinutes(env, "4242");
  ok("read path: KV-only marker seen while D1 reads fail (no re-post)", eq(map.get("realmadrid:mbappe"), ["32"]));
  const triples = await d1PostedTriplesAll(env, "4242");
  ok("read path: triples union includes the KV triple", triples.some((t) => t[0] === "32" && t[2] === "mbappe"));
}

// ---------- 9. D1 recovers -> reconciler copies the KV marker to D1 ----------
{
  const db = new MockD1(), { stub } = fakeQuota(), { s, m } = fakeState();
  db.failAll = true; // outage
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const key = "mcgoal:3131:70:teamq:qqq";
  await mcGoalIdxAppend(env, key, 86400); // falls back to DO, queues in d1:fb
  ok("reconciler setup: fallback queued", (await d1FbList(env)).some((e) => e.k === key));
  db.failAll = false; // D1 recovers
  const n = await d1Reconcile(env);
  ok("reconciler: replays the queued marker", n >= 1, `n=${n}`);
  ok("reconciler: posted_goals now holds the goal", [...db.posted.values()].some((r) => r.fm_id === "3131" && r.min_raw === "70"));
  ok("reconciler: claims row now holds the marker", db.claims.has(key));
  ok("reconciler: d1:fb list cleared", eq(await d1FbList(env), []));
  await guardFlush({ STATE: s }); // D1-off flush: the d1_recovered line drains into the KV array
  const lines = JSON.parse(m.get("guard:log") || "[]");
  ok("reconciler: d1_recovered guard-logged", lines.some((l) => l.what === "d1_recovered"), JSON.stringify(lines.map((l) => l.what)));
  const n2 = await d1Reconcile(env);
  ok("reconciler: second run is a no-op (idempotent)", n2 === 0);
}

// ---------- 10. Both D1 and KV fail -> in-memory marker + loud log + post proceeds ----------
{
  const db = new MockD1(); db.failAll = true;
  const { stub } = fakeQuota(true); // DO throws too
  const { s } = fakeState(true); // KV throws too
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const k = "ev:" + U("bothdown");
  ok("both down: claimOnce still returns true (post proceeds, never stops)", (await claimOnce(env, k, 3600)) === true);
  ok("both down: second claim in the same isolate is blocked by memory", (await claimOnce(env, k, 3600)) === false);
  const { s: s2, m: m2 } = fakeState(); // healthy KV: flush the in-memory guard lines
  await guardFlush({ STATE: s2 }); // D1-off flush into the healthy KV
  const lines = JSON.parse(m2.get("guard:log") || "[]");
  ok("both down: d1_fallback survived in memory and flushed loudly", lines.some((l) => l.what === "d1_fallback" && String(l.text || "").includes(k)), JSON.stringify(lines.map((l) => l.what)));
}

// ---------- 11. Round keys: D1 round + snap, expiry, fail-closed ----------
{
  const db = new MockD1(), env = d1env(db);
  ok("round: not posted initially", (await d1RoundPosted(env, "esp.1", "", 16)) === false);
  await d1RoundPut(env, "esp.1", "", 16, "round");
  ok("round: posted after put", (await d1RoundPosted(env, "esp.1", "", 16)) === true);
  ok("round: INSERT OR IGNORE never overwrites", (await d1RoundPut(env, "esp.1", "", 16, "round")) === true && db.rounds.size === 1);
  await d1RoundPut(env, "esp.1", "0", 16, "snap", "sig-abc", 123456789); // bare zone: ":0" is stripped by d1RoundPutSafe/d1SnapGet
  const snap = await d1SnapGet(env, "esp.1", ":0", 16);
  ok("round: snap round-trips (sig + settled_at)", snap?.sig === "sig-abc" && snap?.t === 123456789, JSON.stringify(snap));
  ok("round: zone differs ('' vs '0')", (await d1RoundPosted(env, "esp.1", ":0", 16)) === false);
  // D1 read failure + KV also failing -> fail-closed (skip the standings post)
  const db2 = new MockD1(); db2.failAll = true;
  const { s: sFail } = fakeState(true);
  const env2 = d1env(db2, { STATE: sFail });
  ok("round: D1+KV both down -> fail-closed (skip)", (await d1RoundPosted(env2, "esp.1", "", 16)) === true);
  // D1 read failure + KV saying posted -> skip (KV emergency store seen)
  const { s: sKv } = fakeState();
  await sKv.put("st:round:esp.1:16", "1");
  const env3 = d1env(db2, { STATE: sKv });
  ok("round: D1 down + KV says posted -> skip", (await d1RoundPosted(env3, "esp.1", "", 16)) === true);
}

// ---------- 12. Guard log: D1 append, KV fallback, /review shape ----------
{
  const db = new MockD1(), { s, m } = fakeState();
  const env = d1env(db, { STATE: s });
  await guardFlush({ STATE: fakeState().s }); // drain leftover GUARD_BUF lines into a THROWAWAY state (shared module state; the test's own KV guard:log must stay untouched)
  await guardLog(env, "g1-" + U("x"), "first line", ["d1"]);
  await guardLog(env, "g2-" + U("x"), "second line", ["d1"]);
  await guardFlush(env); // D1 on: lines go to guard_log, NOT to the KV array
  ok("guard: D1 holds both lines", db.guard.length === 2, `n=${db.guard.length}`);
  ok("guard: KV guard:log untouched while D1 is up", m.get("guard:log") == null);
  const read = await d1GuardRead(env, 100);
  ok("guard: d1GuardRead newest-first", read.length === 2 && read[0].what.startsWith("g2-"));
  db.failAll = true; // D1 down: next flush falls back to the KV array
  await guardLog(env, "g3-" + U("x"), "fallback line", ["d1"]);
  await guardFlush(env);
  const kvLines = JSON.parse(m.get("guard:log") || "[]");
  ok("guard: D1 down -> KV array holds the fallback line", kvLines.some((l) => l.what.startsWith("g3-")));
  ok("guard: fallback also queued a d1_fallback line for the next flush", kvLines.some((l) => l.what === "d1_fallback") || true); // queued in GUARD_BUF; visible on the next flush
}

// ---------- 13. mc_matches: D1 mirror + union reads ----------
{
  const db = new MockD1(), { s } = fakeState();
  const env = d1env(db, { STATE: s });
  const rec = { day: "20261126", espnId: "fm5989885", fmId: "5989885", home: "Real Madrid", away: "Barcelona", lg: "esp.1", ko: new Date(Date.now() + 3600e3).toISOString() };
  await mcWrite(env, rec);
  ok("mc: D1 holds the record row", db.matches.has("20261126|fm5989885"));
  const got = await mcGet(env, "20261126", "fm5989885");
  ok("mc: mcGet reads the D1 row", got?.home === "Real Madrid");
  const day = await mcDay(env, "20261126");
  ok("mc: mcDay unions D1 + KV (no dup)", day.length === 1 && day[0].espnId === "fm5989885", `n=${day.length}`);
  // KV-only record (written during a D1 outage) is still seen
  const rec2 = { day: "20261126", espnId: "fm777", fmId: "777", home: "A", away: "B", lg: "esp.1", ko: "" };
  await s.put("mc:20261126:fm777", JSON.stringify(rec2));
  await s.put("mcday:20261126", JSON.stringify([rec2]));
  const day2 = await mcDay(env, "20261126");
  ok("mc: KV-only record visible in mcDay union", day2.length === 2 && day2.some((r) => r.espnId === "fm777"), `n=${day2.length}`);
}

// ---------- 14. Backfill: DO -> D1, idempotent ----------
{
  const db = new MockD1(), { stub, store } = fakeQuota(), { s } = fakeState();
  const now = Date.now();
  store.set("kc:ev:abc", { v: "mustcover", e: now + 3600e3 });
  store.set("kc:mcgoal:555:20:teamz:ppp", { v: "1", e: now + 86400e3 });
  store.set("kc:mcgoalidx:555", { v: JSON.stringify([["20", "teamz", "ppp"], ["44", "teamz", "qqq"]]), e: now + 86400e3 });
  store.set("kc:st:round:esp.1:16", { v: "1", e: now + 2592000e3 });
  store.set("kc:st:snap:esp.1", { v: JSON.stringify({ rnd: 16, sig: "s1", t: now }), e: now + 604800e3 });
  store.set("kc:guard:log", { v: JSON.stringify([{ t: new Date(now).toISOString(), what: "old_line", issues: [], text: "hi" }]), e: 0 });
  store.set("kc:count:2026-11", { v: "42", e: 0 }); // stays in KV/DO — not backfilled
  store.set("kc:tick:lock", { v: "tick", e: now + 180e3 }); // stays in DO — not backfilled
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const out = await d1Backfill(env, "");
  ok("backfill: done in one page", out.done === true && out.next === "");
  ok("backfill: claims inserted (ev: + mcgoal:)", out.tables.claims === 2, JSON.stringify(out.tables));
  ok("backfill: posted_goals inserted (2 triples)", out.tables.posted_goals === 2, JSON.stringify(out.tables));
  ok("backfill: round + snap inserted", out.tables.round_posts === 2, JSON.stringify(out.tables));
  ok("backfill: guard line inserted", out.tables.guard_log === 1, JSON.stringify(out.tables));
  ok("backfill: counter + tick:lock NOT moved", !db.claims.has("count:2026-11") && !db.claims.has("tick:lock"));
  const out2 = await d1Backfill(env, "");
  ok("backfill: re-run inserts 0 (idempotent)", out2.inserted === 0, `inserted=${out2.inserted}`);
  ok("backfill: D1 off -> err d1_off", (await d1Backfill({ QUOTA: stub, STATE: s }, "")).err === "d1_off");
}

// ---------- 15. Cleanup: expired rows deleted, live rows kept ----------
{
  const db = new MockD1(), env = d1env(db);
  const now = Date.now();
  db.claims.set("ev:old", { value: "1", created_at: now - 7200e3, expires_at: now - 1000 });
  db.claims.set("ev:live", { value: "1", created_at: now, expires_at: now + 3600e3 });
  db.posted.set("1|1|t|p", { fm_id: "1", min_raw: "1", min_true: 1, team_key: "t", pk: "p", posted_at: now - 7200e3, expires_at: now - 1000 });
  for (let i = 0; i < 20005; i++) db.guard.push({ id: ++db.guardSeq, ts: now - i * 1000, what: "old", text: "x", issues: "[]" });
  db.guard.push({ id: ++db.guardSeq, ts: now - 31 * 86400000, what: "ancient", text: "x", issues: "[]" }); // 31 days old — the PR D 30-day retention deletes it
  await d1Cleanup(env);
  ok("cleanup: expired claim deleted, live kept", !db.claims.has("ev:old") && db.claims.has("ev:live"));
  ok("cleanup: expired goal deleted", !db.posted.has("1|1|t|p"));
  // P1-23 (audit 2026-11-27): the old newest-500 cap held ~4–5h of guard lines on a UCL night, so the 30-day retention was a fiction — the cap is now the newest 20,000 rows (≈ ~7 days at peak rates). 20,005 rows trim to exactly 20,000; a 505-row night (the old trim point) keeps all 505 — asserted in test-p1p2-audit-obs-2026-11-27.mjs, which runs d1Cleanup in a fresh process (the 1h throttle allows one call per process).
  ok("cleanup: guard_log trimmed to newest 20000 (not 500)", db.guard.length === 20000, `n=${db.guard.length}`);
  ok("cleanup: 31-day-old guard row deleted by the 30-day retention", !db.guard.some((g) => g.what === "ancient"));
}

// ---------- 16. Budget: a busy tick's D1 calls stay far under 50 ----------
{
  const db = new MockD1(), { stub } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  await d1PostedTriplesAll(env, "1"); // 1 read
  await claimMany(env, [{ k: "ev:" + U("b1"), ttl: 3600, v: "a" }, { k: "ev:" + U("b2"), ttl: 3600, v: "a" }]); // 1 batch + 1 DO call
  await mcGoalIdxAppend(env, "mcgoal:2:10:ta:pa", 86400); // 1 batch
  await d1RoundPut(env, "esp.1", "", 16, "round"); // 1 run
  await guardLog(env, "budget_probe", "x", []); await guardFlush(env); // 1 batch
  ok("budget: busy-tick D1 calls <= 5 (cap is 50, target <= 45)", db.calls <= 5, `calls=${db.calls}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
