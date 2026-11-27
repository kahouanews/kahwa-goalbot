// test-fwave-phantom-claims-2026-11-27.mjs — F-WAVE phantom-audit + claims fixes
// (Opus chunk 01: P0-B, P0-C, P1-G, P1-L, P2-R, P2-P; base main 28d2402c).
// Run: node test-fwave-phantom-claims-2026-11-27.mjs   (worker.js must sit next to it)
// Every check is written to PASS on the patched worker and FAIL on the
// unpatched baseline where the defect is observable; controls PASS on both.
// Harness patterns copied from test-truth-audit-2026-11-26.mjs (MockD1 tables
// + FotMob fetch stub) and test-d1-primary-2026-11-26.mjs (MockD1 batch +
// fakeQuota kc_claim/kc_del stub).
import {
  phantomAudit, postFixtureRecord, d1PostedTriplesAll, d1ClaimGetAny,
  d1MarkGoal, d1FbAdd, d1FbList, d1FbClear, d1Reconcile, d1Cleanup,
  isBlocked, mcRetractCheck, teamCanon, wrapState, guardFlush,
  claimMany, claimOnce, unclaim,
} from "./worker.js";
// New helpers exist only on the patched worker — dynamic import so the file
// still loads on baseline (they are undefined there and the checks fail).
const _fwNs = await import("./worker.js");
const d1FbAddMany = _fwNs.d1FbAddMany, d1NoteFallbackMany = _fwNs.d1NoteFallbackMany;
import fs from "node:fs";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const dayOf = (ms) => { const d = new Date(ms); return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0"); };
const DAY = dayOf(Date.now());
const isoAgo = (min) => new Date(Date.now() - min * 60000).toISOString();
const CRB = "CR Belouizdad", CSC = "CS Constantine";

// ---------- in-memory D1 mock (tables + batch + fail switches) ----------
function makeD1(opts = {}) {
  const T = { posted_fixtures: [], phantom_flags: [], guard_log: [], blocked_fixtures: [], actor_trust: [], claims: new Map(), posted: new Map(), rounds: new Map(), matches: new Map() };
  let gid = 0, pid = 0;
  const db = {
    tables: T, calls: 0, failAll: !!opts.failAll, failSql: opts.failSql || null,
    failLimitDeletes: !!opts.failLimitDeletes, // P2-P: D1 build without SQLITE_ENABLE_UPDATE_DELETE_LIMIT
    failBatchAfter: opts.failBatchAfter ?? null, // P1-9: throw from the (N+1)th batch() call — chunk 0 wins, later chunks fail
    failPostedGoalsDeletes: !!opts.failPostedGoalsDeletes, // P2-P: one statement errors outright
    withSession(b) { return this; },
    prepare(sql) {
      return { bind(...p) { return {
        run: async () => db.exec(sql, p),
        all: async () => db.query(sql, p),
        first: async () => { const r = await db.query(sql, p); return (r.results && r.results[0]) || null; },
      }; } };
    },
    async batch(stmts) {
      this.calls++; this.batchCalls = (this.batchCalls || 0) + 1;
      if (this.failBatchAfter != null && this.batchCalls > this.failBatchAfter) throw new Error("D1 simulated failure: batch " + this.batchCalls);
      if (this.failAll) throw new Error("D1 simulated failure: overloaded");
      if (this.failSql) for (const s of stmts) if (this.failSql.test(s.sql || s[0])) throw new Error("D1 simulated failure: " + String(s.sql || s[0]).slice(0, 40));
      const out = [];
      for (const st of stmts) out.push(await (typeof st.run === "function" ? st.run() : db.exec(st[0], st[1])));
      return out;
    },
    _fail(sql) {
      if (this.failAll) throw new Error("D1 simulated failure: overloaded");
      if (this.failSql && this.failSql.test(sql)) throw new Error("D1 simulated failure: " + sql.slice(0, 40));
    },
    exec(sql, p) {
      this.calls++; this._fail(sql);
      const s = String(sql).trim().toUpperCase();
      const res = (changes) => ({ success: true, meta: { changes }, results: [] });
      if (s.startsWith("INSERT OR REPLACE INTO POSTED_FIXTURES")) {
        const [fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at] = p;
        const i = T.posted_fixtures.findIndex((r) => r.fm_id === fm_id && r.day === day && r.kind === kind);
        const row = { fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at };
        if (i >= 0) T.posted_fixtures[i] = row; else T.posted_fixtures.push(row);
        return { success: true };
      }
      if (s.startsWith("INSERT INTO PHANTOM_FLAGS")) {
        const [fm_id, day, kind, post_id, reason, payload, created_at] = p;
        T.phantom_flags.push({ id: ++pid, fm_id, day, kind, post_id, reason, payload, created_at });
        return { success: true };
      }
      if (s.startsWith("INSERT INTO GUARD_LOG")) {
        const [ts, what, text, issues] = p;
        T.guard_log.push({ id: ++gid, ts, what, text, issues });
        return { success: true };
      }
      if (s.startsWith("INSERT OR REPLACE INTO BLOCKED_FIXTURES")) {
        const [fixture_key, reason, actor, payload, created_at, expires_at] = p;
        const i = T.blocked_fixtures.findIndex((r) => r.fixture_key === fixture_key);
        const row = { fixture_key, reason, actor, payload, created_at, expires_at };
        if (i >= 0) T.blocked_fixtures[i] = row; else T.blocked_fixtures.push(row);
        return { success: true };
      }
      if (s.startsWith("INSERT OR REPLACE INTO ACTOR_TRUST") || s.startsWith("INSERT INTO ACTOR_TRUST")) {
        const [actor, score, streak, updated_at, expires_at] = p;
        const i = T.actor_trust.findIndex((r) => r.actor === actor);
        const row = { actor, score, streak, expires_at };
        if (i >= 0) T.actor_trust[i] = row; else T.actor_trust.push(row);
        return { success: true };
      }
      if (/^DELETE FROM CLAIMS WHERE KEY = \? AND EXPIRES_AT <= \?/.test(s)) { const e = T.claims.get(p[0]); if (e && e.expires_at <= p[1]) { T.claims.delete(p[0]); return res(1); } return res(0); }
      if (/^DELETE FROM CLAIMS WHERE KEY = \?/.test(s)) return res(T.claims.delete(p[0]) ? 1 : 0);
      if (/^INSERT OR IGNORE INTO CLAIMS/.test(s)) {
        const [k, v, created, exp] = p.length === 4 ? p : [p[0], "1", p[1], p[2]];
        if (T.claims.has(k)) return res(0);
        T.claims.set(k, { value: v, created_at: created, expires_at: exp }); return res(1);
      }
      if (/^UPDATE CLAIMS SET EXPIRES_AT/.test(s)) { const e = T.claims.get(p[1]); if (e && e.expires_at < p[2]) { e.expires_at = p[0]; return res(1); } return res(0); }
      if (/^DELETE FROM POSTED_GOALS WHERE FM_ID/.test(s)) { const k = p[0] + "|" + p[1] + "|" + p[2] + "|" + p[3]; const e = T.posted.get(k); if (e && e.expires_at <= p[4]) { T.posted.delete(k); return res(1); } return res(0); }
      if (/^DELETE FROM ROUND_POSTS WHERE COMP/.test(s)) { const k = p[0] + "|" + p[1] + "|" + p[2] + "|round"; const e = T.rounds.get(k); if (e && e.expires_at <= p[3]) { T.rounds.delete(k); return res(1); } return res(0); }
      if (/^INSERT OR IGNORE INTO POSTED_GOALS/.test(s)) {
        const k = p[0] + "|" + p[1] + "|" + p[3] + "|" + p[4];
        if (T.posted.has(k)) return res(0);
        T.posted.set(k, { fm_id: p[0], min_raw: p[1], min_true: p[2], team_key: p[3], pk: p[4], posted_at: p[5], expires_at: p[6] }); return res(1);
      }
      if (/^INSERT OR IGNORE INTO ROUND_POSTS/.test(s)) { const k = p[0] + "|" + p[1] + "|" + p[2] + "|round"; if (T.rounds.has(k)) return res(0); T.rounds.set(k, { comp: p[0], zone: p[1], round_no: p[2], kind: "round", sig: null, settled_at: null, posted_at: p[3], expires_at: p[4] }); return res(1); }
      if (/^INSERT OR REPLACE INTO ROUND_POSTS/.test(s)) { const k = p[0] + "|" + p[1] + "|" + p[2] + "|snap"; T.rounds.set(k, { comp: p[0], zone: p[1], round_no: p[2], kind: "snap", sig: p[3], settled_at: p[4], posted_at: p[5], expires_at: p[6] }); return res(1); }
      if (/^INSERT OR REPLACE INTO MC_MATCHES/.test(s)) { T.matches.set(p[0] + "|" + p[1], { day: p[0], espn_id: p[1], fm_id: p[2], payload: p[3], expires_at: p[4] }); return res(1); }
      // ---- d1Cleanup chunked deletes (P2-P) ----
      if (/^DELETE FROM (CLAIMS|POSTED_GOALS|ROUND_POSTS|MC_MATCHES) WHERE EXPIRES_AT < \?/.test(s)) {
        const table = s.match(/^DELETE FROM (\w+)/)[1];
        if (this.failPostedGoalsDeletes && table === "POSTED_GOALS") throw new Error("D1 simulated failure: posted_goals delete");
        if (this.failLimitDeletes && /LIMIT 500\s*$/.test(String(sql).trim())) throw new Error("near \"LIMIT\": syntax error");
        const store = { CLAIMS: T.claims, POSTED_GOALS: T.posted, ROUND_POSTS: T.rounds, MC_MATCHES: T.matches }[table];
        let n = 0; for (const [k, v] of [...store.entries()]) { if (v.expires_at < p[0]) { store.delete(k); n++; } } return res(n);
      }
      if (/^DELETE FROM GUARD_LOG WHERE TS < \?/.test(s)) { const before = T.guard_log.length; T.guard_log = T.guard_log.filter((g) => g.ts >= p[0]); return res(before - T.guard_log.length); }
      if (/^DELETE FROM (POSTED_FIXTURES|PHANTOM_FLAGS|BLOCKED_FIXTURES) WHERE CREATED_AT < \?/.test(s)) {
        const table = s.match(/^DELETE FROM (\w+)/)[1];
        const arr = { POSTED_FIXTURES: T.posted_fixtures, PHANTOM_FLAGS: T.phantom_flags, BLOCKED_FIXTURES: T.blocked_fixtures }[table];
        const before = arr.length, kept = arr.filter((r) => r.created_at >= p[0]);
        arr.length = 0; arr.push(...kept); return res(before - kept.length);
      }
      if (/^DELETE FROM GUARD_LOG WHERE ID NOT IN/.test(s)) {
        const keep = new Set([...T.guard_log].sort((a, b) => b.ts - a.ts || b.id - a.id).slice(0, 20000).map((g) => g.id));
        const before = T.guard_log.length; T.guard_log = T.guard_log.filter((g) => keep.has(g.id)); return res(before - T.guard_log.length);
      }
      if (/^DELETE FROM (CLAIMS|POSTED_GOALS|ROUND_POSTS|MC_MATCHES)/.test(s)) return res(0);
      if (s.startsWith("SELECT 1 AS ONE")) return { success: true };
      throw new Error("mock: unsupported exec: " + sql);
    },
    query(sql, p) {
      this.calls++; this._fail(sql);
      const s = String(sql).trim().toUpperCase();
      const out = (results) => ({ success: true, meta: {}, results });
      // NOTE: the specific FROM branches MUST precede the generic SELECT 1
      // branch — d1BlockHas selects "SELECT 1 AS one FROM blocked_fixtures",
      // which would otherwise always read as a hit.
      if (s.includes("FROM BLOCKED_FIXTURES")) { const r = T.blocked_fixtures.find((x) => x.fixture_key === p[0] && x.expires_at > p[1]); return out(r ? [{ one: 1 }] : []); }
      if (s.includes("FROM ACTOR_TRUST")) { const r = T.actor_trust.find((x) => x.actor === p[0] && x.expires_at > p[1]); return out(r ? [{ score: r.score, streak: r.streak }] : []); }
      if (/^SELECT 1 AS ONE/.test(s)) return out([{ one: 1 }]);
      if (/^SELECT COUNT\(\*\) AS N FROM GUARD_LOG/.test(s)) return out([{ n: T.guard_log.length }]);
      if (/^SELECT VALUE FROM CLAIMS/.test(s)) { const e = T.claims.get(p[0]); return out(e && e.expires_at > p[1] ? [{ value: e.value }] : []); }
      if (/^SELECT MIN_RAW, TEAM_KEY, PK FROM POSTED_GOALS/.test(s)) return out([...T.posted.values()].filter((r) => r.fm_id === p[0] && r.expires_at > p[1]).map((r) => ({ min_raw: r.min_raw, team_key: r.team_key, pk: r.pk })));
      if (/^SELECT SIG, SETTLED_AT FROM ROUND_POSTS/.test(s)) { const r = T.rounds.get(p[0] + "|" + p[1] + "|" + p[2] + "|" + p[3]); return out(r && r.expires_at > p[4] ? [{ sig: r.sig, settled_at: r.settled_at }] : []); }
      if (/FROM GUARD_LOG WHERE WHAT LIKE/.test(s)) return out([...T.guard_log].filter((g) => String(g.what).startsWith("ft_skipped") && g.ts > p[0]).sort((a, b) => b.ts - a.ts).map((g) => ({ ts: g.ts, what: g.what, text: g.text, issues: g.issues })));
      if (s.includes("FROM POSTED_FIXTURES")) return out(T.posted_fixtures.filter((r) => r.created_at > p[0]).sort((a, b) => b.created_at - a.created_at).slice(0, 500));
      if (s.includes("FROM GUARD_LOG")) return out([...T.guard_log].sort((a, b) => b.ts - a.ts).slice(0, p[0] || 100));
      if (s.includes("FROM BLOCKED_FIXTURES")) { const r = T.blocked_fixtures.find((x) => x.fixture_key === p[0] && x.expires_at > p[1]); return r ? { one: 1 } : null; }
      if (s.includes("FROM ACTOR_TRUST")) { const r = T.actor_trust.find((x) => x.actor === p[0] && x.expires_at > p[1]); return r ? { score: r.score, streak: r.streak } : null; }
      throw new Error("mock: unsupported query: " + sql);
    },
  };
  return db;
}

// ---------- KV fakes ----------
function makeKv(throwGet = false) {
  const m = new Map();
  const state = {
    get: async (k) => { if (throwGet) throw new Error("kv down"); return m.has(k) ? m.get(k) : null; },
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
    list: async () => ({ keys: [], cursor: "" }),
  };
  state.raw = state;
  return { state, m };
}
const d1env = (db, extra = {}) => ({ DB: db, D1_PRIMARY: "true", ...extra });
function makeAuditEnv(extra = {}) {
  const { state, m } = makeKv();
  const d1 = makeD1();
  const env = { STATE: state, DB: d1, D1_PRIMARY: "true", ENABLED: "true", SELF_URL: "https://kahwa-goalbot.test.workers.dev", DAILY_CAP: "200", MONTHLY_CAP: "480", QUOTA_KEY: "test", ...extra };
  env.__d1 = d1; env.__kv = m;
  return env;
}
// Minimal QUOTA stub: kc_claim / kc_del only (fakeQuota shape from test-d1-primary).
function makeQuotaStub(opts = {}) {
  const store = new Map();
  const stub = {
    idFromName: () => "page",
    get: () => ({ fetch: async (url, init) => {
      const b = JSON.parse(init.body), now = Date.now();
      const resp = (o) => ({ json: async () => o });
      if (b.op === "kc_claim") { const e = store.get("kc:" + b.k); if (e && !e.tomb && e.e > now) return resp({ ok: false, v: e.v }); store.set("kc:" + b.k, { v: String(b.v || "1"), e: now + (b.ttl || 43200) * 1000 }); return resp({ ok: true }); }
      if (b.op === "kc_del") { store.set("kc:" + b.k, { tomb: 1, e: now + 30 * 86400000 }); return resp({ ok: true }); }
      if (b.op === "kc_claims") { // mirrors the real DO handler incl. the silent 128 truncation (P2-15); claimsShort returns a malformed short reply
        const items = (b.items || []).slice(0, opts.claimsTruncate ?? 128), results = [];
        const cap = opts.claimsShort ?? items.length;
        for (const it of items.slice(0, cap)) { const e = store.get("kc:" + it.k); if (e && !e.tomb && e.e > now) { results.push({ k: it.k, ok: false, v: e.v }); continue; } store.set("kc:" + it.k, { v: String(it.v || "1"), e: now + (it.ttl || 43200) * 1000 }); results.push({ k: it.k, ok: true }); }
        return resp({ ok: true, results });
      }
      if (b.op === "kc_stats") return resp({ ok: true, lvl: 0, pct: { q: 0 } });
      return resp({ ok: false });
    } }),
  };
  return { stub, store };
}

// ---------- FotMob stubs (bundle + details) ----------
const det = (status, teams, events = []) => ({
  header: { teams: teams.map((t) => ({ name: t.name, score: t.score })), status, startDate: isoAgo(120) },
  content: { matchFacts: { events: { events } }, lineup: { lineups: [] }, stats: { Periods: { All: { stats: [] } } } },
});
const POSTPONED_DET = det({ cancelled: true, started: false, finished: false, reason: { short: "PP", longKey: "postponed" }, utcTime: isoAgo(1440) }, [{ name: CRB, score: 0 }, { name: CSC, score: 0 }]);
const FINISHED_DET = det({ cancelled: false, started: true, finished: true, utcTime: isoAgo(120) }, [{ name: CRB, score: 1 }, { name: CSC, score: 1 }]);
const LIVE_DET = det({ cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "65'", long: "", maxTime: 90 }, utcTime: isoAgo(65) }, [{ name: CRB, score: 1 }, { name: CSC, score: 0 }]);
// started=false + KO 2h ago + NO reason field = inferred postponed-late (stale snapshot), never a block.
const POSTPONED_LATE_DET = det({ cancelled: false, started: false, finished: false, utcTime: isoAgo(120) }, [{ name: CRB, score: 0 }, { name: CSC, score: 0 }]);
const ARS_FINISHED_DET = det({ cancelled: false, started: true, finished: true, utcTime: isoAgo(120) }, [{ name: "Arsenal", score: 1 }, { name: "Chelsea", score: 0 }]);
const ARS_POSTPONED_DET = det({ cancelled: true, started: false, finished: false, reason: { short: "PP", longKey: "postponed" }, utcTime: isoAgo(1440) }, [{ name: "Arsenal", score: 0 }, { name: "Chelsea", score: 0 }]);
const ARS3_DET = det({ cancelled: false, started: true, finished: true, utcTime: isoAgo(120) }, [{ name: "Arsenal", score: 3 }, { name: "Chelsea", score: 1 }]);
const UCL_BUNDLE = { leagues: [
  { name: "Champions League", ccode: "INT", matches: [
    { id: 6000002, home: { name: "Club Brugge" }, away: { name: "Liverpool" }, status: { started: true, finished: true, utcTime: isoAgo(120) } },
  ] },
] };
// Drain the module-level guard buffer into a fresh KV store and read it back
// (pattern from test-truth-audit-2026-11-26.mjs).
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w2 = wrapState({ STATE, QUOTA: { idFromName: (_n) => "page", get: (_id) => ({ fetch: async () => ({ json: async () => ({ ok: true }) }) }) } });
  await guardFlush(w2);
  const lines = JSON.parse((await w2.STATE.get("guard:log")) || "[]");
  return lines.map((l) => l.what + "::" + l.text);
};
let detailsMode = "postponed"; // postponed | finished | live | postponed-late | http500 | http404 | throw
let bundleMode = "empty"; // empty | alg | twins | ucl
const EMPTY_BUNDLE = { leagues: [] };
const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "DZA", matches: [{ id: 5989893, home: { name: CRB }, away: { name: CSC }, status: { started: false, finished: false, utcTime: isoAgo(1440) } }] }] };
// FA Cup league FIRST: the unfiltered baseline resolves the cup twin (id 200,
// postponed) before the league match (id 100, finished 1-0).
const TWINS_BUNDLE = { leagues: [
  { name: "FA Cup", ccode: "ENG", matches: [{ id: 200, home: { name: "Arsenal" }, away: { name: "Chelsea" }, status: { started: false, finished: false, utcTime: isoAgo(1440) } }] },
  { name: "Premier League", ccode: "ENG", matches: [{ id: 100, home: { name: "Arsenal" }, away: { name: "Chelsea" }, status: { started: true, finished: true, utcTime: isoAgo(120) } }] },
] };
const bundleFor = () => bundleMode === "twins" ? TWINS_BUNDLE : bundleMode === "alg" ? ALG_BUNDLE : bundleMode === "ucl" ? UCL_BUNDLE : EMPTY_BUNDLE;
const detFor = () => detailsMode === "postponed" ? POSTPONED_DET : detailsMode === "finished" ? FINISHED_DET : detailsMode === "live" ? LIVE_DET : detailsMode === "postponed-late" ? POSTPONED_LATE_DET : null;
const detForId = (id) => String(id) === "5989893" ? detFor() : String(id) === "100" ? ARS_FINISHED_DET : String(id) === "200" ? ARS_POSTPONED_DET : String(id) === "300" ? ARS3_DET : null;
const origFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    if (detailsMode === "throw") throw new Error("network down");
    if (detailsMode === "http500") return { ok: false, status: 500, json: async () => null };
    if (detailsMode === "http404") return { ok: false, status: 404, json: async () => null };
    const id = new URL(u).searchParams.get("matchId");
    const d = detForId(id);
    return { ok: !!d, status: d ? 200 : 404, json: async () => d };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    if (detailsMode === "throw") throw new Error("network down");
    if (detailsMode === "http500") return { ok: false, status: 500, json: async () => null };
    return { ok: true, status: 200, json: async () => bundleFor() };
  }
  return origFetch(url);
};

// ---------- A. P0-B: a failed FotMob fetch is "unknown" (skip), never "absent" ----------
console.log("== A. P0-B fetch failure -> unknown ==");
{
  detailsMode = "http500"; bundleMode = "empty";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: "Ligue 1", kind: "goal", score: "1-0", postId: "fb-a1", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  ok("A1 details 500: audit flags nothing", out.flagged === 0 && out.checked === 1, JSON.stringify(out));
  ok("A1b no phantom_flags row on a 500", env.__d1.tables.phantom_flags.length === 0);
  ok("A1c fixture NOT blocklisted on a 500", (await isBlocked(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY })) === false);
}
{
  detailsMode = "throw"; bundleMode = "empty";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: "Ligue 1", kind: "goal", score: "1-0", postId: "fb-a2", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  ok("A2 details fetch throws: audit flags nothing", out.flagged === 0 && out.checked === 1, JSON.stringify(out));
  ok("A2b no phantom_flags row on a fetch throw", env.__d1.tables.phantom_flags.length === 0);
}
{
  // No fmId (pair: row) + both day bundles fail to load = total outage -> unknown.
  detailsMode = "throw"; bundleMode = "empty";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: null, home: CRB, away: CSC, day: DAY, league: "Ligue 1", kind: "goal", score: "1-0", postId: "fb-a3", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  ok("A3 bundles down + no fmId: audit flags nothing", out.flagged === 0 && out.checked === 1, JSON.stringify(out));
  ok("A3b no phantom_flags row when bundles are down", env.__d1.tables.phantom_flags.length === 0);
}
{
  // CONTROL (passes on baseline too): a 404 IS genuine absence — still flagged.
  detailsMode = "http404"; bundleMode = "empty";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: "Ligue 1", kind: "goal", score: "1-0", postId: "fb-a4", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  ok("A4 details 404: genuinely absent fixture still flagged", out.flagged === 1, JSON.stringify(out));
  ok("A4b reason truth_absent on a 404", env.__d1.tables.phantom_flags[0]?.reason === "truth_absent", env.__d1.tables.phantom_flags[0]?.reason || "");
}
{
  // CONTROL: a genuinely postponed fixture is still flagged.
  detailsMode = "postponed"; bundleMode = "alg";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: "Ligue 1", kind: "goal", score: "1-0", postId: "fb-a5", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  ok("A5 postponed fixture: still flagged", out.flagged === 1, JSON.stringify(out));
  ok("A5b reason truth_postponed", env.__d1.tables.phantom_flags[0]?.reason === "truth_postponed", env.__d1.tables.phantom_flags[0]?.reason || "");
}
{
  // postponed-late is an INFERRED state (stale snapshot), never a block.
  detailsMode = "postponed-late"; bundleMode = "alg";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: "Ligue 1", kind: "goal", score: "1-0", postId: "fb-a6", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  ok("A6 postponed-late: audit flags nothing", out.flagged === 0 && out.checked === 1, JSON.stringify(out));
  ok("A6b no phantom_flags row for postponed-late", env.__d1.tables.phantom_flags.length === 0);
  ok("A6c fixture NOT blocklisted for postponed-late", (await isBlocked(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY })) === false);
}
{
  // CONTROL: bundles load but the fixture is nowhere in them = genuinely absent.
  detailsMode = "finished"; bundleMode = "alg";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: null, home: "Ghost FC", away: "Phantom SC", day: DAY, league: "Ligue 1", kind: "goal", score: "1-0", postId: "fb-a7", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  ok("A7 bundles up + no match: still flagged absent", out.flagged === 1, JSON.stringify(out));
  ok("A7b reason truth_absent", env.__d1.tables.phantom_flags[0]?.reason === "truth_absent", env.__d1.tables.phantom_flags[0]?.reason || "");
}

// ---------- B. P1-G: the audit resolves with the league filter on ----------
console.log("== B. P1-G league-filtered resolution ==");
{
  detailsMode = "finished"; bundleMode = "twins";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: null, home: "Arsenal", away: "Chelsea", day: DAY, league: "Premier League", kind: "goal", score: "1-0", postId: "fb-b1", actor: "", via: "feed" });
  const out = await phantomAudit(env);
  ok("B1 league twin resolves (finished 1-0): no flag", out.flagged === 0 && out.checked === 1, JSON.stringify(out));
  ok("B1b no phantom_flags row for the league twin", env.__d1.tables.phantom_flags.length === 0);
  ok("B1c league fixture NOT blocklisted", (await isBlocked(env, { fmId: "100", home: "Arsenal", away: "Chelsea", day: DAY })) === false);
}

// ---------- C. P0-C: double read failure fails CLOSED ----------
console.log("== C. P0-C double read failure fails closed ==");
{
  const db = makeD1({ failAll: true }), { state } = makeKv(true);
  const env = d1env(db, { STATE: state });
  let err = null;
  try { await d1PostedTriplesAll(env, "4242"); } catch (e) { err = e; }
  ok("C1 triples: D1 + KV both down -> throws (never [])", !!err && /store_unreachable/.test(String(err && err.message)), String(err && err.message));
}
{
  const db = makeD1({ failAll: true }), { state } = makeKv();
  await state.put("mcgoalidx:4242", JSON.stringify([["32", "realmadrid", "mbappe"]]));
  const env = d1env(db, { STATE: state });
  const triples = await d1PostedTriplesAll(env, "4242");
  ok("C2 triples: D1 down + KV up -> KV triple returned", triples.some((t) => t[0] === "32" && t[2] === "mbappe"), JSON.stringify(triples));
}
{
  const db = makeD1(), { state } = makeKv(true);
  db.tables.posted.set("4242|32|realmadrid|mbappe", { fm_id: "4242", min_raw: "32", min_true: 32, team_key: "realmadrid", pk: "mbappe", posted_at: Date.now(), expires_at: Date.now() + 86400e3 });
  const env = d1env(db, { STATE: state });
  const triples = await d1PostedTriplesAll(env, "4242");
  ok("C3 triples: D1 up + KV down -> D1 triple returned", triples.some((t) => t[0] === "32" && t[2] === "mbappe"), JSON.stringify(triples));
}
{
  const db = makeD1({ failAll: true }), { state } = makeKv(true);
  const env = d1env(db, { STATE: state });
  let err = null;
  try { await d1ClaimGetAny(env, "ev:test"); } catch (e) { err = e; }
  ok("C4 claim: D1 + KV both down -> throws (never null)", !!err && /store_unreachable/.test(String(err && err.message)), String(err && err.message));
}
{
  const db = makeD1({ failAll: true }), { state } = makeKv();
  await state.put("ev:test", "mustcover");
  const env = d1env(db, { STATE: state });
  ok("C5 claim: D1 down + KV up -> KV value returned", (await d1ClaimGetAny(env, "ev:test")) === "mustcover");
}
{
  // D1 off: the KV read IS the store; a KV failure stays fail-open (mirrors d1RoundPosted).
  const { state } = makeKv(true);
  const env = { STATE: state };
  ok("C6 claim: D1 off + KV down -> null (fail-open preserved)", (await d1ClaimGetAny(env, "ev:test")) === null);
}
{
  // C7: a correction whose store is unreachable is HELD, not re-posted.
  // Triples come from D1 (keys non-empty); the corr-claim read fails on both
  // arms (claims SELECT fails + KV get throws); FotMob proves the goal false
  // (0-0 header, empty event list). dry=true so nothing actually posts.
  const db = makeD1({ failSql: /from claims/i }), { state } = makeKv(true);
  const homeK = teamCanon("Arsenal");
  db.tables.posted.set("100|32|" + homeK + "|pk1", { fm_id: "100", min_raw: "32", min_true: 32, team_key: homeK, pk: "pk1", posted_at: Date.now(), expires_at: Date.now() + 86400e3 });
  const env = d1env(db, { STATE: state });
  const det0 = det({ cancelled: false, started: true, finished: true, utcTime: isoAgo(120) }, [{ name: "Arsenal", score: 0 }, { name: "Chelsea", score: 0 }], []);
  const out = await mcRetractCheck(env, det0, { fmId: "100" }, "Arsenal", "Chelsea", "Premier League", { id: "fm100" }, false, false, 60, true, false);
  ok("C7 retraction held when the corr-claim store is unreachable", Array.isArray(out) && out.length === 0, JSON.stringify(out));
}

// ---------- D. P1-L: d1MarkGoal throws on an unparseable key ----------
console.log("== D. P1-L d1MarkGoal throws on a bad key ==");
{
  const db = makeD1(), env = d1env(db);
  let err = null;
  try { await d1MarkGoal(env, "mcgoal:bad", 86400); } catch (e) { err = e; }
  ok("D1 unparseable mcgoal: key throws (never false)", !!err && /unparseable/.test(String(err && err.message)), String(err && err.message));
}
{
  const db = makeD1(), env = d1env(db);
  let err = null;
  try { await d1MarkGoal(env, "ev:whatever", 86400); } catch (e) { err = e; }
  ok("D2 non-goal key throws (never false)", !!err && /unparseable/.test(String(err && err.message)), String(err && err.message));
}
{
  const db = makeD1(), env = d1env(db);
  const key = "mcgoal:5989885:32:realmadrid:mbappe";
  ok("D3 valid key still returns true", (await d1MarkGoal(env, key, 86400)) === true);
  ok("D3b posted_goals row written", db.tables.posted.has("5989885|32|realmadrid|mbappe"));
}

// ---------- E. P2-R: fallback list survives interleaved add/clear ----------
console.log("== E. P2-R per-entry clear, no lost adds ==");
{
  const { state } = makeKv();
  const env = { STATE: state };
  const now = Date.now();
  await d1FbAdd(env, { k: "fb:a", v: "1", exp: now + 86400e3 });
  await d1FbAdd(env, { k: "fb:b", v: "1", exp: now + 86400e3 });
  ok("E0 setup: two entries queued", (await d1FbList(env)).length === 2);
  // A second add lands AFTER the reconciler's read: clearing only the first
  // entry must not delete the second.
  await d1FbClear(env, ["fb:a"]);
  const rest = await d1FbList(env);
  ok("E1 targeted clear keeps entries added after the read", rest.length === 1 && rest[0].k === "fb:b", JSON.stringify(rest.map((e) => e.k)));
}
{
  const { state } = makeKv();
  const env = { STATE: state };
  const now = Date.now();
  await d1FbAdd(env, { k: "fb:dup", v: "1", exp: now + 86400e3 });
  await d1FbAdd(env, { k: "fb:dup", v: "1", exp: now + 86400e3 });
  ok("E2 same key added twice -> one entry", (await d1FbList(env)).length === 1);
}
{
  const { state } = makeKv();
  const env = { STATE: state };
  const now = Date.now();
  for (let i = 0; i < 205; i++) await d1FbAdd(env, { k: "fb:test:" + i, v: "1", exp: now + 86400e3 });
  ok("E3 200-entry cap preserved", (await d1FbList(env)).length === 200, String((await d1FbList(env)).length));
}
{
  // Lock held by another isolate: the add must still land (best-effort after
  // bounded retries), never be dropped.
  const { state } = makeKv();
  const { stub } = makeQuotaStub();
  const env = { STATE: state, QUOTA: stub };
  await stub.get().fetch("https://quota/", { method: "POST", body: JSON.stringify({ op: "kc_claim", k: "d1fb:lock", ttl: 30, v: "1" }) });
  await d1FbAdd(env, { k: "fb:locked", v: "1", exp: Date.now() + 86400e3 });
  ok("E4 add lands even while the fb lock is held elsewhere", (await d1FbList(env)).some((e) => e.k === "fb:locked"));
}
{
  // Reconciler clears exactly what it replayed, nothing else.
  const db = makeD1(), { state } = makeKv();
  const env = d1env(db, { STATE: state });
  const now = Date.now();
  await d1FbAdd(env, { k: "mcgoal:3131:70:teamq:qqq", v: "1", exp: now + 86400e3, goal: 1 });
  const n = await d1Reconcile(env);
  ok("E5 reconciler replays the queued marker", n >= 1, String(n));
  ok("E5b list empty after reconcile", (await d1FbList(env)).length === 0);
  ok("E5c posted_goals row replayed", [...db.tables.posted.values()].some((r) => r.fm_id === "3131" && r.min_raw === "70"));
}

// ---------- F. P2-P: cleanup survives a bad statement + no DELETE...LIMIT ----------
console.log("== F. P2-P cleanup isolation + LIMIT fallback ==");
{
  const db = makeD1({ failLimitDeletes: true, failPostedGoalsDeletes: true });
  const env = d1env(db);
  const now = Date.now(), old = now - 31 * 86400000;
  db.tables.claims.set("ev:old", { value: "1", created_at: old, expires_at: now - 1000 });
  db.tables.claims.set("ev:live", { value: "1", created_at: now, expires_at: now + 86400e3 });
  db.tables.posted.set("1|10|teamx|aaa", { fm_id: "1", min_raw: "10", min_true: 10, team_key: "teamx", pk: "aaa", posted_at: old, expires_at: now - 1000 });
  db.tables.rounds.set("esp.1||16|round", { comp: "esp.1", zone: "", round_no: 16, kind: "round", sig: null, settled_at: null, posted_at: old, expires_at: now - 1000 });
  db.tables.matches.set("20261126|e1", { day: "20261126", espn_id: "e1", fm_id: "", payload: "{}", expires_at: now - 1000 });
  db.tables.guard_log.push({ id: 1, ts: old, what: "old_line", text: "old", issues: "[]" });
  db.tables.guard_log.push({ id: 2, ts: now, what: "new_line", text: "new", issues: "[]" });
  db.tables.posted_fixtures.push({ fm_id: "1", day: DAY, kind: "goal", post_id: "", score: "1-0", home: "A", away: "B", league: "L", actor: "x", via: "feed", created_at: old });
  db.tables.posted_fixtures.push({ fm_id: "2", day: DAY, kind: "goal", post_id: "", score: "1-0", home: "A", away: "B", league: "L", actor: "x", via: "feed", created_at: now });
  db.tables.phantom_flags.push({ id: 1, fm_id: "1", day: DAY, kind: "goal", post_id: "", reason: "truth_postponed", payload: "{}", created_at: old });
  db.tables.blocked_fixtures.push({ fixture_key: "blocked:old", reason: "postponed", actor: "", payload: "{}", created_at: old, expires_at: old + 7 * 86400000 });
  await d1Cleanup(env);
  ok("F1 claims expired row deleted via the no-LIMIT fallback", !db.tables.claims.has("ev:old") && db.tables.claims.has("ev:live"));
  ok("F2 posted_goals statement failed but the pass continued (row stays, others cleaned)", db.tables.posted.has("1|10|teamx|aaa") && !db.tables.rounds.has("esp.1||16|round"), "rounds=" + [...db.tables.rounds.keys()].join(","));
  ok("F3 mc_matches expired row deleted", !db.tables.matches.has("20261126|e1"));
  ok("F4 guard_log 31-day row deleted, recent kept", db.tables.guard_log.length === 1 && db.tables.guard_log[0].what === "new_line", JSON.stringify(db.tables.guard_log.map((g) => g.what)));
  ok("F5 posted_fixtures 31-day row deleted", db.tables.posted_fixtures.length === 1 && db.tables.posted_fixtures[0].fm_id === "2");
  ok("F6 phantom_flags 31-day row deleted", db.tables.phantom_flags.length === 0);
  ok("F7 blocked_fixtures 31-day row deleted", db.tables.blocked_fixtures.length === 0);
}

// ---------- G. P0-1 (chunk 2): goal/HT rows checked by reachability, not final-score equality ----------
console.log("== G. P0-1 goal/HT reachability ==");
{
  // Arsenal 3-1 Chelsea, finished: correct 1-0, 1-1, 2-1 goal posts + a 1-1
  // HT post + the 3-1 FT post must ALL pass (baseline flags the 4 non-FT rows).
  // Rows are pushed directly: postFixtureRecord REPLACEs on (fm_id, day, kind),
  // so several goal rows for one fixture cannot go through it.
  detailsMode = "finished"; bundleMode = "empty";
  const env = makeAuditEnv();
  const now = Date.now();
  const row = (kind, score) => ({ fm_id: "300", day: DAY, kind, post_id: "fb-g1-" + kind + "-" + score, score, home: "Arsenal", away: "Chelsea", league: "Premier League", actor: "feed", via: "feed", created_at: now });
  env.__d1.tables.posted_fixtures.push(row("goal", "1-0"), row("goal", "1-1"), row("goal", "2-1"), row("ht", "1-1"), row("ft", "3-1"));
  const out = await phantomAudit(env);
  ok("G1 earlier correct posts vs final 3-1: no flag", out.flagged === 0 && out.checked === 5, JSON.stringify(out));
  ok("G1b no phantom_flags rows for reachable scores", env.__d1.tables.phantom_flags.length === 0, JSON.stringify(env.__d1.tables.phantom_flags));
  ok("G1c fixture NOT blocklisted for reachable scores", (await isBlocked(env, { fmId: "300", home: "Arsenal", away: "Chelsea", day: DAY })) === false);
}
{
  // Impossible post still flags: goal 2-0 in a 1-0 final (posted home > final home).
  detailsMode = "finished"; bundleMode = "empty";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "100", home: "Arsenal", away: "Chelsea", day: DAY, league: "Premier League", kind: "goal", score: "2-0", postId: "fb-g2", actor: "feed", via: "feed" });
  const out = await phantomAudit(env);
  ok("G2 impossible goal score still flagged", out.flagged === 1, JSON.stringify(out));
  ok("G2b reason truth_score_mismatch", env.__d1.tables.phantom_flags[0]?.reason === "truth_score_mismatch", env.__d1.tables.phantom_flags[0]?.reason || "");
}
{
  // FT equality is unchanged: wrong FT score still flags, right FT score passes.
  detailsMode = "finished"; bundleMode = "empty";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "100", home: "Arsenal", away: "Chelsea", day: DAY, league: "Premier League", kind: "ft", score: "2-1", postId: "fb-g3", actor: "feed", via: "feed" });
  const out = await phantomAudit(env);
  ok("G3 wrong FT score still flagged", out.flagged === 1, JSON.stringify(out));
  ok("G3b reason truth_score_mismatch", env.__d1.tables.phantom_flags[0]?.reason === "truth_score_mismatch", env.__d1.tables.phantom_flags[0]?.reason || "");
}
{
  detailsMode = "finished"; bundleMode = "empty";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "100", home: "Arsenal", away: "Chelsea", day: DAY, league: "Premier League", kind: "ft", score: "1-0", postId: "fb-g4", actor: "feed", via: "feed" });
  const out = await phantomAudit(env);
  ok("G4 correct FT score: no flag", out.flagged === 0 && out.checked === 1, JSON.stringify(out));
}
{
  // Impossible HT score still flags: 0-1 at HT in a 1-0 final (posted away > final away).
  detailsMode = "finished"; bundleMode = "empty";
  const env = makeAuditEnv();
  await postFixtureRecord(env, { fmId: "100", home: "Arsenal", away: "Chelsea", day: DAY, league: "Premier League", kind: "ht", score: "0-1", postId: "fb-g5", actor: "feed", via: "feed" });
  const out = await phantomAudit(env);
  ok("G5 impossible HT score still flagged", out.flagged === 1, JSON.stringify(out));
  ok("G5b reason truth_score_mismatch", env.__d1.tables.phantom_flags[0]?.reason === "truth_score_mismatch", env.__d1.tables.phantom_flags[0]?.reason || "");
}

// ---------- H. P1-7 (chunk 2): ft_skipped markers read by LIKE + ts, id matched exactly ----------
console.log("== H. P1-7 skipped-marker read ==");
{
  // An evening marker buried under 2500 newer guard lines: the old newest-2000
  // read missed it and logged ft_missing for a correctly skipped match.
  detailsMode = "finished"; bundleMode = "ucl";
  const env = makeAuditEnv();
  const now = Date.now();
  env.__d1.tables.guard_log.push({ id: 1, ts: now - 20 * 3600e3, what: "ft_skipped_algeria", text: "Club Brugge vs Liverpool — Champions League :: FT deliberately skipped (algeria)", issues: '["fm6000002"]' });
  for (let i = 0; i < 2500; i++) env.__d1.tables.guard_log.push({ id: 2 + i, ts: now - 19 * 3600e3 + i * 1000, what: "filler", text: "filler " + i, issues: "[]" });
  await phantomAudit(env);
  const gl = await readGuardLog();
  ok("H1 buried evening marker exempts the match (no ft_missing)", !gl.some((l) => l.startsWith("ft_missing") && l.includes("Club Brugge")), JSON.stringify(gl.filter((l) => l.includes("ft_missing"))));
}
{
  // Source pin: the audit extracts the id with a strict fm-id match, not a blind slice.
  const w3 = fs.readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const i = w3.indexOf("async function phantomAudit");
  const j = w3.indexOf("// ===== API-Football", i);
  const body = w3.slice(i, j);
  ok("H2 audit matches fm ids with a strict regex", body.includes("/^fm(\\d+)$/"), "no strict fm-id regex in phantomAudit");
  ok("H2b audit no longer blind-slices issue tags", !body.includes("iss).slice(2)"), "blind slice(2) still in phantomAudit");
}
{
  // A marker older than the 24h audit window must NOT exempt: the LIKE read is
  // ts-bounded to `since`, so a stale marker correctly yields ft_missing.
  detailsMode = "finished"; bundleMode = "ucl";
  const env = makeAuditEnv();
  const now = Date.now();
  env.__d1.tables.guard_log.push({ id: 1, ts: now - 25 * 3600e3, what: "ft_skipped_algeria", text: "Club Brugge vs Liverpool — Champions League :: FT deliberately skipped (algeria)", issues: '["fm6000002"]' });
  await phantomAudit(env);
  const gl = await readGuardLog();
  ok("H3 stale (>24h) marker does not exempt: ft_missing logged", gl.some((l) => l.startsWith("ft_missing") && l.includes("Club Brugge")), JSON.stringify(gl.filter((l) => l.includes("ft_missing"))));
}

// ---------- I. P1-9 (chunk 3): batched d1:fb fallback ----------
console.log("== I. P1-9 batched fallback ==");
{
  // Total D1 outage, 5 keys: the fallback record is still all 5 keys
  // (fail-safe — nothing won, the DO/KV path claims them and the record is
  // what backfills D1), but it costs ONE d1:fb put, not five.
  const env = makeAuditEnv({ DB: makeD1({ failAll: true }), QUOTA: makeQuotaStub().stub });
  let fbPuts = 0;
  const put0 = env.STATE.put.bind(env.STATE);
  env.STATE.put = async (k, v, o) => { if (k === "d1:fb") fbPuts++; return put0(k, v, o); };
  const keys = ["i1k0", "i1k1", "i1k2", "i1k3", "i1k4"].map((k) => ({ k, ttl: 3600, v: "1" }));
  const won = await claimMany(env, keys);
  const fb = await d1FbList(env);
  ok("I1 total outage: all 5 keys recorded (fail-safe)", fb.length === 5 && won.length === 5, JSON.stringify(fb.map((e) => e.k)) + " won=" + JSON.stringify(won));
  ok("I1b total outage: ONE d1:fb put for the batch", fbPuts === 1, "fbPuts=" + fbPuts);
}
{
  // Partial win: chunk 0 (20 keys) lands, chunk 1 throws — only the 20 real
  // winners are recorded, in one put. Baseline records all 25 in 25 puts.
  const env = makeAuditEnv({ DB: makeD1({ failBatchAfter: 1 }), QUOTA: makeQuotaStub().stub });
  let fbPuts = 0;
  const put0 = env.STATE.put.bind(env.STATE);
  env.STATE.put = async (k, v, o) => { if (k === "d1:fb") fbPuts++; return put0(k, v, o); };
  const keys = Array.from({ length: 25 }, (_, i) => ({ k: "i2k" + i, ttl: 3600, v: "1" }));
  const won = await claimMany(env, keys);
  const fb = await d1FbList(env);
  ok("I2 partial win: only the 20 real winners recorded", fb.length === 20 && fb.every((e) => /^i2k(1[0-9]|[0-9])$/.test(e.k)), "fb=" + fb.length + " won=" + JSON.stringify(won));
  ok("I2b partial win: ONE d1:fb put for the batch", fbPuts === 1, "fbPuts=" + fbPuts);
}
{
  // d1FbAddMany unit: one put for 3 entries, one put for the next batch,
  // no duplicates, entries already present are skipped.
  const env = makeAuditEnv({ QUOTA: makeQuotaStub().stub });
  let fbPuts = 0;
  const put0 = env.STATE.put.bind(env.STATE);
  env.STATE.put = async (k, v, o) => { if (k === "d1:fb") fbPuts++; return put0(k, v, o); };
  let list3 = null, list4 = null, okCall = false;
  if (typeof d1FbAddMany === "function") {
    await d1FbAddMany(env, [{ k: "i3a", v: "1", exp: Date.now() + 3600e3 }, { k: "i3b", v: "1", exp: Date.now() + 3600e3 }, { k: "i3c", v: "1", exp: Date.now() + 3600e3 }]);
    list3 = await d1FbList(env);
    await d1FbAddMany(env, [{ k: "i3b", v: "1", exp: Date.now() + 3600e3 }, { k: "i3c", v: "1", exp: Date.now() + 3600e3 }, { k: "i3d", v: "1", exp: Date.now() + 3600e3 }]);
    list4 = await d1FbList(env);
    okCall = true;
  }
  ok("I3 d1FbAddMany: 3 entries in one put", okCall && list3 && list3.length === 3 && fbPuts >= 1, "list3=" + JSON.stringify(list3) + " fbPuts=" + fbPuts);
  ok("I3b d1FbAddMany: second batch adds only the new key (4 total, 2 puts)", okCall && list4 && list4.length === 4 && fbPuts === 2, "list4=" + JSON.stringify(list4) + " fbPuts=" + fbPuts);
}

// ---------- J. P2-15 (chunk 3): chunked DO cross-check ----------
console.log("== J. P2-15 chunked cross-check ==");
{
  // 130 D1 winners; the DO already holds #129. The cross-check must veto
  // ONLY #129. Baseline sends one 130-item kc_claims, gets 128 results,
  // and throws indexing [128] — the veto never runs and all 130 keys get
  // mirror-queued instead.
  const { stub, store } = makeQuotaStub();
  store.set("kc:j1k129", { v: "1", e: Date.now() + 3600e3 });
  const env = makeAuditEnv({ QUOTA: stub });
  const keys = Array.from({ length: 130 }, (_, i) => ({ k: "j1k" + i, ttl: 3600, v: "1" }));
  const won = await claimMany(env, keys);
  const mirror = JSON.parse(env.__kv.get("d1:mirror") || "[]");
  ok("J1 130 winners: the DO-held key is vetoed", won[129] === false && won[0] === true && won[128] === true, "won[0]=" + won[0] + " won[128]=" + won[128] + " won[129]=" + won[129]);
  ok("J1b 130 winners: no mirror queue (both chunks returned full results)", mirror.length === 0, "mirror=" + mirror.length);
}
{
  // Malformed short reply: 5 keys, DO returns only 2 results. Patched
  // applies the 2 vetoes it has and mirror-queues just the 3 unmirrored
  // tail keys; baseline throws at index 2 and queues all 5.
  const { stub } = makeQuotaStub({ claimsShort: 2 });
  const env = makeAuditEnv({ QUOTA: stub });
  const keys = Array.from({ length: 5 }, (_, i) => ({ k: "j2k" + i, ttl: 3600, v: "1" }));
  const won = await claimMany(env, keys);
  const mirror = JSON.parse(env.__kv.get("d1:mirror") || "[]");
  ok("J2 short reply: claimMany still returns a full won array", Array.isArray(won) && won.length === 5 && won.every(Boolean), JSON.stringify(won));
  ok("J2b short reply: only the 3 unmirrored tail keys are mirror-queued", mirror.length === 3, "mirror=" + mirror.length + " " + JSON.stringify(mirror.map((e) => e.k)));
}
{
  // Control: 3 winners, DO holds the middle one — veto applies on both.
  const { stub, store } = makeQuotaStub();
  store.set("kc:j3k1", { v: "1", e: Date.now() + 3600e3 });
  const env = makeAuditEnv({ QUOTA: stub });
  const won = await claimMany(env, [{ k: "j3k0", ttl: 3600, v: "1" }, { k: "j3k1", ttl: 3600, v: "1" }, { k: "j3k2", ttl: 3600, v: "1" }]);
  ok("J3 small batch veto: middle key vetoed, others win", eq(won, [true, false, true]), JSON.stringify(won));
}

// ---------- K. P2-17 (chunk 3): DROPPED — already fixed by the 71-wave ----------
// Opus chunk 3 P2-17 (unclaim early-returned after a successful kc_del,
// leaving the raw-KV copy claimed for its full TTL) is the SAME defect as
// the 71-audit P2-32(3), fixed on main before this wave's base: unclaim on
// c9e25fff (and on 28d2402c) falls through and ALWAYS deletes the raw-KV
// copy — the code carries the "(P2-32 (3))" comment. Pin test: passes on
// BOTH baseline and patched (control proving the fix is already live).
console.log("== K. P2-17 already-fixed pin ==");
{
  const { state, m } = makeKv();
  const downStub = { idFromName: () => "page", get: () => ({ fetch: async () => { throw new Error("DO down"); } }) };
  const { stub: upStub } = makeQuotaStub();
  const envA = { STATE: state, QUOTA: downStub, KV_BUDGET: "false" }; // D1 off: no DB
  const envB = { STATE: state, QUOTA: upStub, KV_BUDGET: "false" };
  const first = await claimOnce(envA, "k1key", 3600, "1");
  const rawAfterClaim = m.get("k1key");
  await unclaim(envB, "k1key");
  const rawAfterUnclaim = m.get("k1key");
  const second = await claimOnce(envB, "k1key", 3600, "1");
  ok("K1 KV-fallback claim lands in raw KV, unclaim removes it", first === true && rawAfterClaim != null && rawAfterUnclaim == null, "first=" + first + " rawAfterClaim=" + rawAfterClaim + " rawAfterUnclaim=" + rawAfterUnclaim);
  ok("K1b the key is re-claimable after the unclaim", second === true, "second=" + second);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
