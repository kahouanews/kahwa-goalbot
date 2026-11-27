// Luna re-audit fix wave, group G4b — reconcile + guard (2026-11-27).
// N-P1-2 (d1 reconcile resurrects released claims), N-P1-3 (D1-winning claims
// accepted despite failed DO mirror), N-P1-7 (round-dedupe fail-open),
// N-P1-13 (guard evidence dropped at tick end), N-P2-5 (quota DO daily usage
// rows have no retention), N-P2-6 (quota DO key pruning misses pages past the
// first), N-P2-7 (KV usage counters discarded on stats-call error),
// N-P2-8 (review endpoint silently returns an incomplete guard log).
// Harness (MockD1 + fakeKv/fakeState/fakeQuota + d1env) copied from
// test-d1-primary-2026-11-26.mjs. Runs against ./worker.js.
import {
  d1On, d1ClaimOne, d1ClaimGet, d1RoundPutSafe, d1RoundPosted, d1Reconcile,
  d1NoteFallback, d1FbAdd, d1FbList, d1FbRemove, d1MirrorList,
  d1MirrorReconcile, d1CancelFallbacks, claimOnce, claimMany, unclaim,
  guardFlush, guardLog, kvFlush, wrapState, kcHandle, kcPrune, D1_FB_KEY,
  D1_MIRROR_KEY,
} from "./worker.js";
import GOALBOT from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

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
// ---------- Mock DO storage (Map-backed, Cloudflare list() semantics) ----------
function mockDoStorage() {
  const m = new Map();
  const st = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, v); },
    delete: async (k) => { if (Array.isArray(k)) k.forEach((x) => m.delete(x)); else m.delete(k); }, // DO storage delete() takes one key OR an array (kcPrune passes 128-key slices)
    list: async ({ prefix = "", limit = 1000, startAfter } = {}) => {
      const keys = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      let out = keys;
      if (startAfter !== undefined && startAfter !== null) out = out.filter((k) => k > startAfter);
      out = out.slice(0, limit);
      return new Map(out.map((k) => [k, m.get(k)]));
    },
  };
  return { st, m };
}
// ---------- Configurable QUOTA stub (fakeQuota with per-op failure + capture) ----------
function quotaStub({ failClaim = false, failStats = false } = {}) {
  const store = new Map(); // full "kc:..." keys -> {v, e}
  let lastStatsAdd = null, statsCalls = 0;
  const stub = {
    idFromName: () => "page",
    get: () => ({
      fetch: async (url, init) => {
        const b = JSON.parse(init.body), now = Date.now();
        const resp = (o) => ({ json: async () => o });
        if (b.op === "kc_claim") { if (failClaim) throw new Error("do down"); const e = store.get("kc:" + b.k); if (e && e.e > now) return resp({ ok: false, v: e.v }); store.set("kc:" + b.k, { v: String(b.v || "1"), e: now + (b.ttl || 43200) * 1000 }); return resp({ ok: true }); }
        if (b.op === "kc_claims") { if (failClaim) throw new Error("do down"); const results = []; for (const it of b.items) { const e = store.get("kc:" + it.k); if (e && e.e > now) results.push({ ok: false, v: e.v }); else { store.set("kc:" + it.k, { v: String(it.v || "1"), e: now + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return resp({ ok: true, results }); }
        if (b.op === "kc_del") { store.delete("kc:" + b.k); return resp({ ok: true }); }
        if (b.op === "kc_mget") { const m = {}; for (const k of b.keys || []) { const e = store.get("kc:" + k); if (e && e.e > now) m[k] = { v: e.v }; } return resp({ ok: true, m }); }
        if (b.op === "kc_stats") { statsCalls++; if (failStats) throw new Error("do down"); if (b.add) lastStatsAdd = b.add; return resp({ ok: true, lvl: 0, pct: { q: 0 }, day: new Date().toISOString().slice(0, 10) }); }
        return resp({ ok: false });
      },
    }),
  };
  return { stub, store, get lastStatsAdd() { return lastStatsAdd; }, get statsCalls() { return statsCalls; }, setFailClaim(v) { failClaim = v; }, setFailStats(v) { failStats = v; } };
}

// ================= N-P2-7 (runs FIRST: depends on fresh KV_STATS / KV_FLUSH_AT) =================
{
  const { kv, m } = fakeKv();
  const q = quotaStub({ failStats: true });
  const env = wrapState({ STATE: kv, QUOTA: q.stub });
  const s = env.STATE;
  await s.get("probe:get:1"); await s.get("probe:get:2"); await s.get("probe:get:3");
  await kvFlush(env); // stats call throws -> counts must be restored, not discarded
  const realNow = Date.now; let skew = 0; Date.now = () => realNow() + skew;
  try {
    skew = 360000; q.setFailStats(false);
    await kvFlush(env); // past the 5-min throttle: re-sends the restored delta
    ok("P2-7: failed stats flush restores counters (add.r carries the 3 reads)", q.lastStatsAdd && q.lastStatsAdd.r === 3, `add=${JSON.stringify(q.lastStatsAdd)}`);
    ok("P2-7: restored delta still counts the DO calls (add.q >= 1)", q.lastStatsAdd && q.lastStatsAdd.q >= 1, `add=${JSON.stringify(q.lastStatsAdd)}`);
  } finally { Date.now = realNow; }
}

// ================= N-P1-2: unclaim cancels the d1:fb replay marker =================
{
  const db = new MockD1(), { stub, store } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const k = "ev:" + U("resurrect");
  await d1NoteFallback(env, "claim", k, 3600, "1");
  ok("P1-2: fallback queued in d1:fb", (await d1FbList(env)).some((e) => e.k === k));
  await unclaim(env, k);
  ok("P1-2: unclaim removes the d1:fb marker", !(await d1FbList(env)).some((e) => e.k === k));
  await d1Reconcile(env);
  ok("P1-2: reconcile after release does NOT resurrect the claim", (await d1ClaimGet(env, k)) === null);
}
{
  const db = new MockD1(), { stub } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const k = "ev:" + U("control");
  await d1NoteFallback(env, "claim", k, 3600, "1");
  await d1Reconcile(env); // control: no release -> reconcile still replays
  ok("P1-2 control: reconcile replays an unreleased fallback marker", (await d1ClaimGet(env, k)) === "1");
}
{
  const db = new MockD1(), { stub, store } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  const k = "ev:" + U("e2e");
  db.failAll = true; // D1 outage: claim falls back, marker queued
  ok("P1-2 e2e: claimOnce wins via DO during D1 outage", (await claimOnce(env, k, 3600)) === true);
  ok("P1-2 e2e: fallback marker queued", (await d1FbList(env)).some((e) => e.k === k));
  db.failAll = false; // D1 recovers
  await unclaim(env, k); // publish failed -> release
  await d1Reconcile(env);
  ok("P1-2 e2e: released claim stays released after reconcile", (await d1ClaimGet(env, k)) === null);
  ok("P1-2 e2e: retry is allowed after release", (await claimOnce(env, k, 3600)) === true);
}

// ================= N-P1-3: failed DO mirror is durably retried, never silently accepted =================
{
  const db = new MockD1(), q = quotaStub({ failClaim: true }), { s } = fakeState();
  const env = d1env(db, { QUOTA: q.stub, STATE: s });
  const k = "ev:" + U("mirror");
  ok("P1-3: D1 win accepted while the DO mirror throws (publishing never stops)", (await claimOnce(env, k, 3600, "1")) === true);
  ok("P1-3: D1 holds the claim", db.claims.has(k));
  ok("P1-3: DO does NOT hold the unmirrored claim", !q.store.has("kc:" + k));
  ok("P1-3: failed mirror queued in d1:mirror", (await d1MirrorList(env)).some((e) => e.k === k));
  q.setFailClaim(false);
  ok("P1-3: mirror reconcile resolves 1 entry", (await d1MirrorReconcile(env)) === 1);
  ok("P1-3: DO holds the claim after mirror retry", q.store.has("kc:" + k));
  ok("P1-3: mirror queue empty after retry", (await d1MirrorList(env)).length === 0);
}
{
  const db = new MockD1(), q = quotaStub({ failClaim: true }), { s } = fakeState();
  const env = d1env(db, { QUOTA: q.stub, STATE: s });
  const k = "ev:" + U("mirror-rel");
  ok("P1-3 release: claim wins with failing mirror", (await claimOnce(env, k, 3600, "1")) === true);
  await unclaim(env, k);
  ok("P1-3 release: unclaim cancels the pending mirror retry", !(await d1MirrorList(env)).some((e) => e.k === k));
  q.setFailClaim(false);
  ok("P1-3 release: reconcile after release mirrors nothing", (await d1MirrorReconcile(env)) === 0);
  ok("P1-3 release: released claim is never re-mirrored into the DO", !q.store.has("kc:" + k));
}
{
  const db = new MockD1(), q = quotaStub({ failClaim: true }), { s } = fakeState();
  const env = d1env(db, { QUOTA: q.stub, STATE: s });
  const keys = ["ev:" + U("mb1"), "ev:" + U("mb2")];
  const won = await claimMany(env, keys.map((k) => ({ k, ttl: 3600, v: "1" })));
  ok("P1-3 batch: all keys win with failing mirror", eq(won, [true, true]));
  ok("P1-3 batch: both mirrors queued", (await d1MirrorList(env)).length === 2);
  q.setFailClaim(false);
  ok("P1-3 batch: mirror reconcile resolves both", (await d1MirrorReconcile(env)) === 2);
  ok("P1-3 batch: DO holds both claims after retry", keys.every((k) => q.store.has("kc:" + k)));
}

// ================= N-P1-7: round writes reconciled; round-post read fail-closed =================
{
  const db = new MockD1(), { stub } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  db.failAll = true;
  await d1RoundPutSafe(env, "ucl", ":a", 5, "round");
  const fb = await d1FbList(env);
  ok("P1-7 round: failed D1 round write queued as fb=round", fb.some((e) => e.k === "st:round:ucl:a:5" && e.fb === "round"));
  db.failAll = false;
  await d1Reconcile(env);
  ok("P1-7 round: reconcile replays the round_posts row", db.rounds.has("ucl|a|5|round"));
  ok("P1-7 round: round now reads as posted", (await d1RoundPosted(env, "ucl", ":a", 5)) === true);
}
{
  const db = new MockD1(), { stub } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  db.failAll = true;
  await d1RoundPutSafe(env, "ucl", ":a", 6, "snap", "sig1", Date.now());
  ok("P1-7 snap: failed D1 snap write queued as fb=round", (await d1FbList(env)).some((e) => e.k === "st:snap:ucl:a" && e.fb === "round"));
  db.failAll = false;
  await d1Reconcile(env);
  const snap = db.rounds.get("ucl|a|6|snap");
  ok("P1-7 snap: reconcile replays the snap row with its signature", snap && snap.sig === "sig1", JSON.stringify(snap));
}
{
  const db = new MockD1(), { stub } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  db.failAll = true; // D1 read errors...
  await d1FbAdd(env, { k: "st:round:ucl:a:7", v: JSON.stringify({ comp: "ucl", zone: "a", roundNo: 7, kind: "round", sig: null, settledAt: null }), exp: Date.now() + 2592000e3, fb: "round" });
  ok("P1-7 posted: D1 miss + KV absent + queued round fallback -> posted (true)", (await d1RoundPosted(env, "ucl", ":a", 7)) === true);
}
{
  const db = new MockD1(), { stub } = fakeQuota(), { s } = fakeState();
  const env = d1env(db, { QUOTA: stub, STATE: s });
  db.failAll = true; // D1 read errors, KV affirmatively absent, no fallback evidence
  ok("P1-7 posted: D1 miss + KV absent + no fallback entry -> not posted (false)", (await d1RoundPosted(env, "ucl", ":a", 8)) === false);
}
{
  const db = new MockD1();
  const badKv = { get: async (k) => { if (k === D1_FB_KEY) throw new Error("kv down"); return null; }, put: async () => {}, delete: async () => {} };
  badKv.raw = badKv;
  const env = d1env(db, { STATE: badKv });
  db.failAll = true; // D1 read errors, KV mirror absent, fallback list unreadable
  ok("P1-7 posted: D1 miss + KV absent + unreadable fallback list -> fail-closed (true)", (await d1RoundPosted(env, "ucl", ":a", 9)) === true);
}

// ================= N-P1-13: failed guard batch survives in GUARD_BUF =================
{
  const { kv } = fakeKv();
  const throwStub = { idFromName: () => "page", get: () => ({ fetch: async () => { throw new Error("do down"); } }) };
  const wenv = wrapState({ STATE: kv, QUOTA: throwStub });
  const marker = "g4b-guard-" + Math.random().toString(36).slice(2, 8);
  await guardLog(wenv, "g4b_test", marker, ["g4b"]);
  await guardFlush(wenv); // D1 off -> KV path -> putBatched("guard:log")
  await wenv.STATE.flushBatched(); // DO down -> durable write fails
  await wenv.STATE.flushBatched(); // second flush in the same tick: still down
  let captured = null;
  const captureEnv = { STATE: { get: async () => "[]", putBatched: async (k, v) => { if (k === "guard:log") captured = v; } } };
  await guardFlush(captureEnv); // cross-invocation retry must still carry the line
  ok("P1-13: guard line survives a whole dead tick in GUARD_BUF", typeof captured === "string" && captured.includes(marker), `captured=${String(captured).slice(0, 120)}`);
}

// ================= N-P2-5 + N-P2-6: quota DO retention + paginated prune =================
{
  const { st, m } = mockDoStorage();
  const now = Date.now();
  const day = (off) => new Date(now + off * 86400000).toISOString().slice(0, 10);
  await st.put("wc:" + day(-10), 123); await st.put("wc:" + day(-1), 45); await st.put("wc:" + day(0), 7);
  await st.put("kvc:" + day(-10), { r: 1 }); await st.put("kvc:" + day(0), { r: 2 });
  await st.put("kc:live", { v: "1", e: 0 }); await st.put("kc:dead", { v: "1", e: now - 1000 });
  await kcPrune(st, now);
  ok("P2-5: 10-day-old wc: row pruned", !m.has("wc:" + day(-10)));
  ok("P2-5: yesterday + today wc: rows kept", m.has("wc:" + day(-1)) && m.has("wc:" + day(0)));
  ok("P2-5: 10-day-old kvc: row pruned", !m.has("kvc:" + day(-10)));
  ok("P2-5: today kvc: row kept", m.has("kvc:" + day(0)));
  ok("P2-5: expired kc: row pruned, live kc: row kept", !m.has("kc:dead") && m.has("kc:live"));
}
{
  const { st, m } = mockDoStorage();
  const now = Date.now();
  for (let i = 0; i < 6000; i++) await st.put("kc:row:" + String(i).padStart(6, "0"), { v: "1", e: i < 5000 ? 0 : now - 1000 });
  await kcPrune(st, now); // budget 5000: only the live first page is examined
  ok("P2-6: first prune leaves the beyond-budget expired rows (cursor saved, not re-scanned from scratch)", m.has("kcprune:cursor") && [...m.keys()].filter((k) => k.startsWith("kc:row:005")).length === 1000, `cursor=${m.has("kcprune:cursor")} tail=${[...m.keys()].filter((k) => k.startsWith("kc:row:005")).length}`);
  await kcPrune(st, now); // resumes from the persisted cursor
  ok("P2-6: second prune reaches the tail and deletes the expired rows", [...m.keys()].filter((k) => k.startsWith("kc:row:005")).length === 0);
  ok("P2-6: live rows survive both sweeps", [...m.keys()].filter((k) => k.startsWith("kc:row:00")).length === 5000, `live=${[...m.keys()].filter((k) => k.startsWith("kc:row:00")).length}`);
  ok("P2-6: cursor cleared when the sweep completes", !m.has("kcprune:cursor"));
}

// ================= N-P2-8: review endpoint flags a failed D1 guard read =================
{
  const db = new MockD1();
  const revState = { get: async (k) => (k === "guard:log" || k === "rev:names" ? "[]" : null), put: async () => {}, delete: async () => {} };
  const env = { DB: db, D1_PRIMARY: "true", QUOTA_KEY: "testkey", STATE: revState };
  db.failAll = true; // D1 guard read fails
  const res = await GOALBOT.fetch(new Request("https://example.com/?review=1&k=testkey"), env);
  const body = await res.json();
  ok("P2-8: D1 read failure surfaces d1ReadError=true", body.d1ReadError === true, JSON.stringify(body).slice(0, 200));
  ok("P2-8: D1 read failure surfaces partial=true", body.partial === true);
  ok("P2-8: shape preserved (guard array still returned)", Array.isArray(body.guard));
  db.failAll = false; // D1 healthy
  const res2 = await GOALBOT.fetch(new Request("https://example.com/?review=1&k=testkey"), env);
  const body2 = await res2.json();
  ok("P2-8 control: healthy D1 -> d1ReadError=false, partial=false", body2.d1ReadError === false && body2.partial === false, JSON.stringify(body2).slice(0, 200));
}

console.log(`G4B done pass=${pass} fail=${fail}`);
if (fail) process.exitCode = 1;
