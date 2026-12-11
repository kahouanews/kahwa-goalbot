// test-p1p2-audit-obs-2026-11-27.mjs — G5 (audit 2026-11-27): phantom audit +
// observability + trust. P1-6, P1-7, P1-15, P1-16, P1-23, P1-24, P2-15, P2-16,
// P2-17, P2-20, P2-36. Run: node test-p1p2-audit-obs-2026-11-27.mjs
// (worker.js must sit next to it). Every check FAILS on main and PASSES with
// the fix. New exports are reached through the namespace import (W.*) so the
// file still runs on main — a missing export fails its own check instead of
// crashing the whole file at link time.
import {
  postFixtureRecord, phantomAudit, d1Cleanup, d1Reconcile, d1FbAdd,
  koPublish, mcPublish, mustCoverTick, mcGoalKey, mcRedKey, lineupRun,
  stRoundGate, trustGet, trustDec, trustBump, guardFlush, guardLog,
  wrapState, teamKey,
} from "./worker.js";
import * as W from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS " + name); } else { fail++; console.log("FAIL " + name + (extra ? " " + extra : "")); } }; // no leading spaces: run_suite.sh counts ^PASS / ^FAIL lines
const has = (fn) => typeof fn === "function";

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const isoAgo = (mins) => new Date(Date.now() - mins * 60000).toISOString();
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const DAY = ymdOf(new Date());
const CRB = "CR Belouizdad", CSC = "CS Constantine", ALG = "Ligue 1";

// ---- in-memory D1 mock (from test-truth-audit-2026-11-26, extended:
// UPDATE actor_trust with meta.changes, COUNT(*), LIMIT-parsing guard cap,
// claims for claimOnce, sqlLog spy) ----
function makeD1(opts = {}) {
  const T = { posted_fixtures: [], phantom_flags: [], guard_log: [], blocked_fixtures: [], actor_trust: [], claims: [], posted_goals: [], round_posts: [], mc_matches: [] };
  let gid = 0, pid = 0;
  const sqlLog = [];
  const meta = (n) => (opts.noMeta ? { success: true } : { success: true, meta: { changes: n } });
  const runOne = (sql, params) => {
    sqlLog.push(String(sql));
    const s = String(sql).trim().toUpperCase();
    if (s.startsWith("UPDATE ACTOR_TRUST SET SCORE = MAX(0, SCORE - ?)")) {
      const [n, _u, exp, actor, now] = params;
      const r = T.actor_trust.find((x) => x.actor === actor && x.expires_at > now);
      if (!r) return meta(0);
      r.score = Math.max(0, r.score - n); r.streak = 0; r.expires_at = exp;
      return meta(1);
    }
    if (s.startsWith("UPDATE ACTOR_TRUST SET STREAK = CASE")) {
      const [st, _st2, start, _u, exp, actor, cap, now] = params;
      const r = T.actor_trust.find((x) => x.actor === actor && x.score < cap && x.expires_at > now);
      if (!r) return meta(0);
      const hit = r.streak + 1 >= st;
      r.streak = hit ? 0 : r.streak + 1;
      if (hit) r.score = Math.min(start, r.score + 1);
      r.expires_at = exp;
      return meta(1);
    }
    if (s.startsWith("INSERT OR REPLACE INTO POSTED_FIXTURES")) {
      const [fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at] = params;
      const i = T.posted_fixtures.findIndex((r) => r.fm_id === fm_id && r.day === day && r.kind === kind);
      const row = { fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at };
      if (i >= 0) T.posted_fixtures[i] = row; else T.posted_fixtures.push(row);
      return { success: true };
    }
    if (s.startsWith("INSERT INTO PHANTOM_FLAGS")) {
      const [fm_id, day, kind, post_id, reason, payload, created_at] = params;
      T.phantom_flags.push({ id: ++pid, fm_id, day, kind, post_id, reason, payload, created_at });
      return { success: true };
    }
    if (s.startsWith("INSERT INTO GUARD_LOG")) {
      const [ts, what, text, issues] = params;
      T.guard_log.push({ id: ++gid, ts, what, text, issues });
      return { success: true };
    }
    if (s.startsWith("INSERT OR REPLACE INTO BLOCKED_FIXTURES")) {
      const [fixture_key, reason, actor, payload, created_at, expires_at] = params;
      const i = T.blocked_fixtures.findIndex((r) => r.fixture_key === fixture_key);
      const row = { fixture_key, reason, actor, payload, created_at, expires_at };
      if (i >= 0) T.blocked_fixtures[i] = row; else T.blocked_fixtures.push(row);
      return { success: true };
    }
    if (s.startsWith("INSERT OR REPLACE INTO ACTOR_TRUST") || s.startsWith("INSERT INTO ACTOR_TRUST")) {
      // trustWrite: 5 params (actor, score, streak, now, exp); trustDec's
      // fallback INSERT: 4 params (actor, score, now, exp) with streak 0 in SQL.
      const actor = params[0], score = params[1];
      const streak = params.length === 5 ? params[2] : 0;
      const expires_at = params.length === 5 ? params[4] : params[3];
      const i = T.actor_trust.findIndex((r) => r.actor === actor);
      const row = { actor, score, streak, expires_at };
      if (i >= 0) T.actor_trust[i] = row; else T.actor_trust.push(row);
      return { success: true };
    }
    if (s.startsWith("DELETE FROM GUARD_LOG WHERE TS <")) { const n = T.guard_log.length; T.guard_log = T.guard_log.filter((r) => r.ts >= params[0]); return meta(n - T.guard_log.length); }
    if (s.startsWith("DELETE FROM POSTED_FIXTURES WHERE CREATED_AT <")) { const n = T.posted_fixtures.length; T.posted_fixtures = T.posted_fixtures.filter((r) => r.created_at >= params[0]); return meta(n - T.posted_fixtures.length); }
    if (s.startsWith("DELETE FROM PHANTOM_FLAGS WHERE CREATED_AT <")) { const n = T.phantom_flags.length; T.phantom_flags = T.phantom_flags.filter((r) => r.created_at >= params[0]); return meta(n - T.phantom_flags.length); }
    if (s.startsWith("DELETE FROM BLOCKED_FIXTURES WHERE CREATED_AT <")) { const n = T.blocked_fixtures.length; T.blocked_fixtures = T.blocked_fixtures.filter((r) => r.created_at >= params[0]); return meta(n - T.blocked_fixtures.length); }
    if (s.startsWith("DELETE FROM GUARD_LOG WHERE ID NOT IN")) { const keepN = +((String(sql).match(/LIMIT (\d+)/) || [])[1] || 500); const keep = new Set([...T.guard_log].sort((a, b) => b.ts - a.ts || b.id - a.id).slice(0, keepN).map((g) => g.id)); const n = T.guard_log.length; T.guard_log = T.guard_log.filter((g) => keep.has(g.id)); return meta(n - T.guard_log.length); }
    if (s.startsWith("DELETE FROM CLAIMS WHERE KEY = ?")) { const n = T.claims.length; T.claims = T.claims.filter((r) => params.length > 1 ? !(r.key === params[0] && r.expires_at <= params[1]) : r.key !== params[0]); return meta(n - T.claims.length); }
    if (s.startsWith("INSERT OR IGNORE INTO CLAIMS")) { const [key, value, created_at, expires_at] = params; const live = T.claims.find((r) => r.key === key && r.expires_at > Date.now()); if (live) return meta(0); T.claims.push({ key, value, created_at, expires_at }); return meta(1); }
    if (s.startsWith("DELETE FROM CLAIMS") || s.startsWith("DELETE FROM POSTED_GOALS") || s.startsWith("DELETE FROM ROUND_POSTS") || s.startsWith("DELETE FROM MC_MATCHES")) return { success: true };
    return { success: true };
  };
  const allOne = (sql, params) => {
    sqlLog.push(String(sql));
    const s = String(sql).trim().toUpperCase();
    if (s.includes("FROM POSTED_FIXTURES")) return { results: T.posted_fixtures.filter((r) => r.created_at > params[0]).sort((a, b) => b.created_at - a.created_at).slice(0, 500) };
    if (s.includes("FROM GUARD_LOG")) return { results: [...T.guard_log].sort((a, b) => b.ts - a.ts).slice(0, params[0] || 100) };
    return { results: [] };
  };
  const firstOne = (sql, params) => {
    sqlLog.push(String(sql));
    const s = String(sql).trim().toUpperCase();
    if (s.includes("COUNT(*)")) return { n: T.guard_log.length };
    if (s.includes("FROM BLOCKED_FIXTURES")) { const r = T.blocked_fixtures.find((x) => x.fixture_key === params[0] && x.expires_at > params[1]); return r ? { one: 1 } : null; }
    if (s.includes("FROM ACTOR_TRUST")) { const r = T.actor_trust.find((x) => x.actor === params[0] && x.expires_at > params[1]); return r ? { score: r.score, streak: r.streak } : null; }
    if (s.includes("FROM CLAIMS")) { const r = T.claims.find((x) => x.key === params[0] && x.expires_at > params[1]); return r ? { value: r.value } : null; }
    if (s.includes("SELECT 1 AS ONE")) return { one: 1 };
    return null;
  };
  return {
    tables: T, sqlLog,
    prepare(sql) {
      return {
        bind(...p) {
          return {
            run: async () => runOne(sql, p),
            all: async () => allOne(sql, p),
            first: async () => firstOne(sql, p),
          };
        },
      };
    },
    async batch(stmts) { const out = []; for (const st of stmts) out.push(await st.run()); return out; },
  };
}

// ---- envs ----
function makeState() {
  const kv = new Map();
  const state = {
    get: async (k, t) => { const v = kv.has(k) ? kv.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v) => { kv.set(k, String(v)); },
    putBatched: async (k, v) => { kv.set(k, String(v)); },
    delete: async (k) => { kv.delete(k); },
    list: async () => ({ keys: [], cursor: "" }),
    idxAppend: async (k, rec) => { const arr = JSON.parse(kv.get(k) || "[]"); arr.push([rec.m, rec.t, rec.p]); kv.set(k, JSON.stringify(arr)); return true; },
  };
  state.raw = state;
  return { state, kv };
}
function makeD1Env(extra = {}, d1opts = {}) {
  const { state, kv } = makeState();
  const d1 = makeD1(d1opts);
  const env = {
    STATE: state, DB: d1, D1_PRIMARY: "true",
    ENABLED: "true", ENABLED2: "false", MAKE_WEBHOOK: "", MAKE_WEBHOOK2: "", AP_WEBHOOK: "",
    SELF_URL: "https://kahwa-goalbot.test.workers.dev",
    DAILY_CAP: "200", MONTHLY_CAP: "480", QUOTA_KEY: "test",
    KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test",
    ...extra,
  };
  env.__d1 = d1; env.__kv = kv;
  return env;
}
function makeKvEnv(extra = {}) {
  const { state, kv } = makeState();
  const env = {
    STATE: state,
    KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true",
    CARD_TEMPLATE: "legacy",
    ...extra,
  };
  env.__kv = kv;
  return env;
}
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w = wrapState({ STATE, QUOTA: { idFromName: (_n) => "page", get: (_id) => ({ fetch: async () => ({ json: async () => ({ ok: true }) }) }) } });
  await guardFlush(w);
  const lines = JSON.parse((await w.STATE.get("guard:log")) || "[]");
  return lines.map((l) => l.what + "::" + l.text);
};

// ---- FotMob det builders ----
const finishedDet = (home, away, hs, as, events = []) => ({
  header: { teams: [{ name: home, score: hs }, { name: away, score: as }], status: { cancelled: false, started: true, finished: true, utcTime: isoAgo(120) } },
  general: { matchTimeUTCDate: isoAgo(120) },
  content: { matchFacts: { events: { events } }, lineup: { lineups: [] }, stats: { Periods: { All: { stats: [] } } } },
});
const liveDet = (home, away, hs, as) => ({
  header: { teams: [{ name: home, score: hs }, { name: away, score: as }], status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "65'", long: "", maxTime: 90 }, utcTime: isoAgo(65) } },
  general: { matchTimeUTCDate: isoAgo(65) },
  content: { matchFacts: { events: { events: [] } }, lineup: { lineups: [] }, stats: { Periods: { All: { stats: [] } } } },
});
const postponedDet = (home, away) => ({
  header: { teams: [{ name: home, score: 0 }, { name: away, score: 0 }], status: { cancelled: true, started: false, finished: false, reason: { short: "PP", longKey: "postponed" }, utcTime: isoAgo(1440) } },
  general: { matchTimeUTCDate: isoAgo(1440) },
  content: { matchFacts: { events: { events: [] } }, lineup: { lineups: [] }, stats: { Periods: { All: { stats: [] } } } },
});
const goalEv = (min, player, isHome, hs, as, extra = {}) => ({ type: "Goal", time: min, timeStr: String(min), isHome, isGoal: true, player: { name: player }, homeScore: hs, awayScore: as, ...extra });
const redEv = (min, player, isHome) => ({ type: "Card", card: "Red", time: min, timeStr: String(min), isHome, player: { name: player } });
const seedMc = async (env, fmId, lg, home, away) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: "fm" + fmId, fmId, lg, home, away, ko: new Date(Date.now() - 3600000).toISOString() }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};

// ---- fetch router (modes reset per section) ----
let detMap = {}; // matchId -> det JSON
let bundleObj = { leagues: [] };
let standingsObj = null;
let lineupScen = null; // { events: [{espnId, home, away, koMs, fmId, fmType, espnXi, fmXi, unavailable: [names]}] }
const posted = []; // captured Buffer post texts
const xi = (prefix) => Array.from({ length: 11 }, (_, i) => ({
  athlete: { displayName: `${prefix} Player ${i + 1}`, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } },
  jersey: i + 1, starter: true,
}));
const rostersFor = (home, away) => ({ rosters: [
  { team: { displayName: home }, homeAway: "home", formation: "4-3-3", roster: xi("Home") },
  { team: { displayName: away }, homeAway: "away", formation: "4-4-2", roster: xi("Away") },
] });
const fmStarters = (prefix) => Array.from({ length: 11 }, (_, i) => ({
  name: `${prefix} Player ${i + 1}`, shirtNumber: String(i + 1), usualPlayingPositionId: [0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3][i],
}));
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = new URL(u).searchParams.get("matchId");
    const d = detMap[id];
    return { ok: !!d, status: d ? 200 : 404, json: async () => d };
  }
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => bundleObj };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("ap.test/hook")) return { ok: true, status: 200, text: async () => '{"post_id":"123456789012345"}', json: async () => ({ post_id: "123456789012345" }) };
  if (u.includes("make.test/hook")) return { ok: true, status: 200, text: async () => '{"post_id":"987654321098765"}', json: async () => ({ post_id: "987654321098765" }) };
  if (u.includes("site.api.espn.com") && u.includes("/standings")) return { ok: true, status: 200, json: async () => standingsObj || { children: [] } };
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (!lineupScen || lg !== "uefa.europa") return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: lineupScen.events.map((e) => ({ id: e.espnId, date: new Date(e.koMs).toISOString(),
      status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } },
      competitions: [{ competitors: [
        { homeAway: "home", team: { displayName: e.home } },
        { homeAway: "away", team: { displayName: e.away } },
      ] }] })) }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    const eid = u.match(/event=([^&]+)/)?.[1];
    const e = (lineupScen?.events || []).find((x) => String(x.espnId) === String(eid));
    if (!e) return { ok: false, status: 404, json: async () => ({}) };
    if (e.espnXi === "full") return { ok: true, status: 200, json: async () => rostersFor(e.home, e.away) };
    return { ok: true, status: 200, json: async () => ({ rosters: [] }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
};
const resetModes = () => { detMap = {}; bundleObj = { leagues: [] }; standingsObj = null; lineupScen = null; posted.length = 0; };

// ---------- §0. P2-36a — guardLog buffer overflow marker (FIRST: the buffer starts empty) ----------
console.log("== §0. P2-36a guard overflow marker ==");
{
  for (let i = 0; i < 55; i++) await guardLog({}, "overflow_probe_" + i, "line " + i, []);
  const gl = await readGuardLog();
  const m = gl.find((l) => l.startsWith("guard_overflow::"));
  check("P2-36a overflow marker appears after 55 lines (cap 50)", !!m, JSON.stringify(gl.filter((l) => l.startsWith("guard_overflow"))));
  check("P2-36a marker counts the dropped lines (5)", !!m && m.includes("5 oldest"), m || "");
}

// ---------- §1. P1-23 — guard-log cap 500 -> 20000 + guard_log_rows surface ----------
console.log("== §1. P1-23 guard-log cap + rows count ==");
{
  const env = makeD1Env();
  const now = Date.now();
  for (let i = 0; i < 505; i++) env.__d1.tables.guard_log.push({ id: i + 1, ts: now - i * 1000, what: "old", text: "x", issues: "[]" });
  await d1Cleanup(env);
  check("P1-23a 505 guard rows ALL kept (the 500 cap is gone)", env.__d1.tables.guard_log.length === 505, `n=${env.__d1.tables.guard_log.length}`);
}
{
  const env = makeD1Env();
  const now = Date.now();
  for (let i = 0; i < 3; i++) env.__d1.tables.guard_log.push({ id: i + 1, ts: now - i * 1000, what: "r" + i, text: "x", issues: "[]" });
  check("P1-23b guardLogRows exists", has(W.guardLogRows));
  if (has(W.guardLogRows)) check("P1-23b2 guardLogRows counts the D1 rows (3)", (await W.guardLogRows(env)) === 3, String(await W.guardLogRows(env)));
}
{
  resetModes();
  const env = makeD1Env();
  const now = Date.now();
  for (let i = 0; i < 2; i++) env.__d1.tables.guard_log.push({ id: i + 1, ts: now - i * 1000, what: "r" + i, text: "x", issues: "[]" });
  const out = await phantomAudit(env);
  check("P1-23c phantomAudit returns guard_log_rows (2)", out.guard_log_rows === 2, JSON.stringify(out));
}

// ---------- §2. P1-24 — atomic trust UPDATE + once-per-incident decrement ----------
console.log("== §2. P1-24 atomic trust ==");
{
  const env = makeD1Env();
  env.__d1.tables.actor_trust.push({ actor: "feed", score: 100, streak: 5, expires_at: Date.now() + 86400e3 });
  const r1 = await trustDec(env, "feed", 25, "truth_postponed");
  check("P1-24a trustDec 100 -> 75, streak reset", r1.score === 75 && r1.streak === 0, JSON.stringify(r1));
  check("P1-24a2 the decrement is ONE atomic UPDATE (not read-then-write)", env.__d1.sqlLog.some((s) => s.includes("UPDATE actor_trust SET score = MAX(0, score - ?)")), JSON.stringify(env.__d1.sqlLog.filter((s) => s.includes("actor_trust"))));
  const r2 = await trustDec(env, "feed", 25, "truth_postponed");
  check("P1-24a3 second decrement 75 -> 50", r2.score === 50, JSON.stringify(r2));
}
{
  // A store that reports no meta.changes (test doubles): same values via the INSERT fallback.
  const env = makeD1Env({}, { noMeta: true });
  env.__d1.tables.actor_trust.push({ actor: "feed", score: 100, streak: 5, expires_at: Date.now() + 86400e3 });
  const r1 = await trustDec(env, "feed", 25, "truth_postponed");
  check("P1-24b no-meta store: trustDec 100 -> 75", r1.score === 75 && r1.streak === 0, JSON.stringify(r1));
  const r2 = await trustDec(env, "feed", 10, "truth_score_mismatch");
  check("P1-24b2 no-meta store: trustDec 75 -> 65", r2.score === 65, JSON.stringify(r2));
}
{
  const env = makeD1Env();
  env.__d1.tables.actor_trust.push({ actor: "feed", score: 65, streak: 99, expires_at: Date.now() + 86400e3 });
  const r = await trustBump(env, "feed");
  check("P1-24c trustBump 65/99 -> 66/0 (streak flips the score)", r.score === 66 && r.streak === 0, JSON.stringify(r));
  check("P1-24c2 the bump is ONE atomic UPDATE", env.__d1.sqlLog.some((s) => s.includes("UPDATE actor_trust SET streak = CASE")), JSON.stringify(env.__d1.sqlLog.filter((s) => s.includes("actor_trust"))));
}
{
  resetModes();
  detMap = { "6106401": postponedDet(CRB, CSC) };
  const env = makeD1Env();
  await postFixtureRecord(env, { fmId: "6106401", home: CRB, away: CSC, day: DAY, league: ALG, kind: "goal", score: "1-0", postId: "p1", actor: "feed", via: "feed" });
  await postFixtureRecord(env, { fmId: "6106401", home: CRB, away: CSC, day: DAY, league: ALG, kind: "ft", score: "1-0", postId: "p2", actor: "feed", via: "feed" });
  const out = await phantomAudit(env);
  const tr = await trustGet(env, "feed");
  check("P1-24d audit flags both rows of the same fixture", out.flagged === 2, JSON.stringify(out));
  check("P1-24d2 trust decremented ONCE for one incident (100 -> 75, not 50)", tr.score === 75, JSON.stringify(tr));
}

// ---------- §3. P1-6 — handed-off posts are recorded (koPublish AP/Make + mcPublish) ----------
console.log("== §3. P1-6 handed-off posts recorded ==");
{
  resetModes();
  const env = makeD1Env({ BUFFER_ON: "false", AP_WEBHOOK: "https://ap.test/hook" });
  await env.STATE.put("aptest", "1");
  const ev = { id: "fm123", date: new Date().toISOString(), home: "Real Madrid", away: "Barcelona", lgName: "LaLiga" };
  const res = await koPublish(env, "🔔 انطلاق المباراة — ريال مدريد ضد برشلونة. الدوري الإسباني.", "", false, ev, "ko", "detector");
  check("P1-6a koPublish AP-accepted returns ap_accepted + postId", res.via === "ap_accepted" && res.postId === "123456789012345", JSON.stringify(res));
  const row = env.__d1.tables.posted_fixtures.find((r) => r.kind === "ko");
  check("P1-6a2 AP hand-off IS recorded (via detector:ap_accepted, postId kept)", !!row && row.via === "detector:ap_accepted" && row.post_id === "123456789012345", JSON.stringify(row));
}
{
  resetModes();
  const env = makeD1Env({ BUFFER_ON: "false", MAKE_WEBHOOK: "https://make.test/hook" });
  const ev = { id: "fm123", date: new Date().toISOString(), home: "Real Madrid", away: "Barcelona", lgName: "LaLiga" };
  const res = await koPublish(env, "🔔 انطلاق المباراة — ريال مدريد ضد برشلونة. الدوري الإسباني.", "", false, ev, "ko", "detector");
  check("P1-6b koPublish Make-accepted returns make_accepted + postId", res.via === "make_accepted" && res.postId === "987654321098765", JSON.stringify(res));
  const row = env.__d1.tables.posted_fixtures.find((r) => r.kind === "ko");
  check("P1-6b2 Make hand-off IS recorded (via detector:make_accepted, postId kept)", !!row && row.via === "detector:make_accepted" && row.post_id === "987654321098765", JSON.stringify(row));
}
{
  resetModes();
  const env = makeD1Env({ BUFFER_ON: "true", BUFFER_KEY: "test" });
  const ev = { id: "fm123", date: new Date().toISOString(), home: "Real Madrid", away: "Barcelona", lgName: "LaLiga" };
  const res = await koPublish(env, "🔔 انطلاق المباراة — ريال مدريد ضد برشلونة. الدوري الإسباني.", "", false, ev, "ko", "detector");
  check("P1-6c chain KO returns postId null", res.via.startsWith("chain:") && res.postId === null, JSON.stringify(res));
  const row = env.__d1.tables.posted_fixtures.find((r) => r.kind === "ko");
  check("P1-6c2 chain KO recorded (via detector, postId empty)", !!row && row.via === "detector" && row.post_id === "", JSON.stringify(row));
}
{
  resetModes();
  const env = makeD1Env({ BUFFER_ON: "false", MAKE_WEBHOOK: "https://make.test/hook" });
  const card = { homeEn: "Real Madrid", awayEn: "Barcelona", lgEn: "LaLiga" };
  const ev = { id: "fm777", home: "Real Madrid", away: "Barcelona", lgName: "LaLiga" };
  const ok = await mcPublish(env, "🔔 انطلاق المباراة — ريال مدريد ضد برشلونة. الدوري الإسباني.", "ko", true, ev, "mcko:777", false, card);
  check("P1-6d mcPublish Make-accepted returns true", ok === true, String(ok));
  const row = env.__d1.tables.posted_fixtures.find((r) => r.kind === "ko");
  check("P1-6d2 mcPublish row carries actor mustcover:make_accepted + postId", !!row && row.actor === "mustcover:make_accepted" && row.post_id === "987654321098765", JSON.stringify(row));
}

// ---------- §4. P1-7 — ft_skipped markers + gated matches exempt from ft_missing ----------
console.log("== §4. P1-7 ft_skipped markers ==");
{
  const env = makeKvEnv();
  check("P1-7a ftSkippedMark exists", has(W.ftSkippedMark));
  if (has(W.ftSkippedMark)) {
    await W.ftSkippedMark(env, false, "algeria", "123", "NC Magra", "ASO Chlef", "Ligue 1");
    const gl = await readGuardLog();
    check("P1-7a2 marker writes ft_skipped_algeria with the fm issue", gl.some((l) => l.startsWith("ft_skipped_algeria::") && l.includes("NC Magra")), JSON.stringify(gl.filter((l) => l.includes("ft_skipped"))));
    check("P1-7a3 STATE marker ftsk:algeria:123 set", (await env.STATE.get("ftsk:algeria:123")) === "1");
    await W.ftSkippedMark(env, false, "algeria", "123", "NC Magra", "ASO Chlef", "Ligue 1");
    const gl2 = await readGuardLog();
    check("P1-7a4 second call writes nothing (throttled)", !gl2.some((l) => l.startsWith("ft_skipped_algeria::")), JSON.stringify(gl2));
    const env2 = makeKvEnv();
    await W.ftSkippedMark(env2, true, "algeria", "124", "NC Magra", "ASO Chlef", "Ligue 1");
    const gl3 = await readGuardLog();
    check("P1-7a5 dry mode writes no marker", !gl3.some((l) => l.startsWith("ft_skipped_algeria::")), JSON.stringify(gl3));
  }
}
{
  resetModes();
  detMap = { "6106501": liveDet("NC Magra", "ASO Chlef", 0, 0) }; // the gate runs after the det fetch + truth check, so the record needs a live det to reach it
  const env = makeKvEnv();
  await seedMc(env, "6106501", "alg", "NC Magra", "ASO Chlef");
  const out = await mustCoverTick(env, false);
  check("P1-7b algeria gate out entry skip=algeria", out.some((o) => o.skip === "algeria"), JSON.stringify(out));
  const gl = await readGuardLog();
  check("P1-7b2 ft_skipped_algeria line written at the gate", gl.some((l) => l.startsWith("ft_skipped_algeria::")), JSON.stringify(gl.filter((l) => l.includes("ft_skipped"))));
}
{
  resetModes();
  detMap = { "6106502": finishedDet("Team H0", "Team A0", 2, 1) };
  const env = makeKvEnv();
  await seedMc(env, "6106502", "uefa.champions", "Team H0", "Team A0");
  const out = await mustCoverTick(env, false);
  check("P1-7c FT-branch gated out entry (skip=small)", out.some((o) => o.kind === "ft" && o.skip === "small"), JSON.stringify(out));
  const gl = await readGuardLog();
  check("P1-7c2 ft_skipped_small line written at the FT gate", gl.some((l) => l.startsWith("ft_skipped_small::")), JSON.stringify(gl.filter((l) => l.includes("ft_skipped"))));
}
{
  resetModes();
  bundleObj = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
    { id: 6106503, home: { name: "Team H0" }, away: { name: "Team A0" }, status: { started: true, finished: true, utcTime: isoAgo(60) } },
    { id: 6106504, home: { name: "Club Brugge" }, away: { name: "Liverpool" }, status: { started: true, finished: true, utcTime: isoAgo(60) } },
  ] }] };
  const env = makeD1Env();
  await phantomAudit(env);
  const gl = await readGuardLog();
  check("P1-7d 0-big finished match does NOT flag ft_missing", !gl.some((l) => l.startsWith("ft_missing") && l.includes("Team H0")), JSON.stringify(gl.filter((l) => l.startsWith("ft_missing"))));
  check("P1-7d2 big finished match DOES flag ft_missing", gl.some((l) => l.startsWith("ft_missing") && l.includes("Liverpool")), JSON.stringify(gl.filter((l) => l.startsWith("ft_missing"))));
}

// ---------- §5. P1-15 — 24h rule scoped to the SAME round ----------
console.log("== §5. P1-15 same-round gate ==");
{
  const LAST_FT = NOW - 5 * H;
  const ev = (st, ms, home, away) => ({ date: iso(ms), st, home, away });
  const done = ev("post", LAST_FT, "Flamengo", "Palmeiras");
  const ahead = ev("pre", NOW + 12 * H, "Flamengo", "Palmeiras");
  const byTeam = (fla, pal) => ({ [teamKey("Flamengo").k]: fla, [teamKey("Palmeiras").k]: pal, [teamKey("Botafogo").k]: 10 });
  check("P1-15a next-round fixture does NOT block (both teams at rnd games)", stRoundGate([done, ahead], NOW, { rnd: 10, byTeam: byTeam(10, 10) }).ok === true, JSON.stringify(stRoundGate([done, ahead], NOW, { rnd: 10, byTeam: byTeam(10, 10) })));
  check("P1-15a2 same-round fixture still blocks (Palmeiras at 9)", stRoundGate([done, ahead], NOW, { rnd: 10, byTeam: byTeam(10, 9) }).skip === "matches within 24h", JSON.stringify(stRoundGate([done, ahead], NOW, { rnd: 10, byTeam: byTeam(10, 9) })));
  check("P1-15a3 no played arg: still blocks (fail-closed, old behaviour)", stRoundGate([done, ahead], NOW).skip === "matches within 24h");
  check("P1-15a4 unknown team fails closed", stRoundGate([done, ahead], NOW, { rnd: 10, byTeam: { [teamKey("Flamengo").k]: 10 } }).skip === "matches within 24h");
}
{
  check("P1-15b stWikiRowsFromText exists", has(W.stWikiRowsFromText));
  if (has(W.stWikiRowsFromText)) {
    const wiki = "x Sports table\n|team_order=FLA,PAL\n|win_FLA=10 |draw_FLA=0 |loss_FLA=0 |gf_FLA=20 |ga_FLA=5\n|name_FLA=[[Flamengo]]\n|win_PAL=9 |draw_PAL=1 |loss_PAL=0 |gf_PAL=18 |ga_PAL=6\n|name_PAL=[[Palmeiras]]\n|update=27 November 2026\n";
    const rows = W.stWikiRowsFromText(wiki);
    check("P1-15b2 wiki rows parsed (Flamengo 10 games, Palmeiras 10)", Array.isArray(rows) && rows.length === 2 && rows[0].t === "Flamengo" && rows[0].g === 10 && rows[1].g === 10, JSON.stringify(rows));
    check("P1-15b3 no table -> null", W.stWikiRowsFromText("no table here") === null);
  }
}
{
  resetModes();
  check("P1-15c stNextRoundCheck exists", has(W.stNextRoundCheck));
  if (has(W.stNextRoundCheck)) {
    const LAST_FT = NOW - 5 * H;
    const ev = (st, ms, home, away) => ({ date: iso(ms), st, home, away });
    const evs = [ev("post", LAST_FT, "Flamengo", "Palmeiras"), ev("pre", NOW + 12 * H, "Flamengo", "Palmeiras")];
    standingsObj = { children: [{ name: "League", standings: { entries: [
      { team: { displayName: "Flamengo" }, stats: [{ name: "gamesPlayed", value: 10 }, { name: "points", value: 30 }] },
      { team: { displayName: "Palmeiras" }, stats: [{ name: "gamesPlayed", value: 10 }, { name: "points", value: 28 }] },
      { team: { displayName: "Botafogo" }, stats: [{ name: "gamesPlayed", value: 10 }, { name: "points", value: 25 }] },
    ] } }] };
    const env = makeKvEnv();
    const rr = await W.stNextRoundCheck(env, { k: "esp.1", src: "espn" }, evs, NOW);
    check("P1-15c2 next-round re-check passes (both teams at 10 games)", rr.ok === true, JSON.stringify(rr));
    standingsObj = { children: [{ name: "League", standings: { entries: [
      { team: { displayName: "Flamengo" }, stats: [{ name: "gamesPlayed", value: 10 }, { name: "points", value: 30 }] },
      { team: { displayName: "Palmeiras" }, stats: [{ name: "gamesPlayed", value: 9 }, { name: "points", value: 28 }] },
    ] } }] };
    const rr2 = await W.stNextRoundCheck(env, { k: "esp.1", src: "espn" }, evs, NOW);
    check("P1-15c3 same-round re-check still blocks (Palmeiras at 9)", rr2.ok === false, JSON.stringify(rr2));
  }
}

// ---------- §6. P1-16 — 90-min feed-KO recovery window ----------
console.log("== §6. P1-16 feed KO recovery ==");
{
  check("P1-16a FEED_KO_MAX_AGE_MS is 90 min", W.FEED_KO_MAX_AGE_MS === 90 * 60 * 1000, String(W.FEED_KO_MAX_AGE_MS));
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("P1-16b fresh filter uses the 90-min KO window", src.includes("Date.now() - Date.parse(p.indexedAt) < FEED_KO_MAX_AGE_MS"));
  check("P1-16c in-loop 30-min gate for non-KO kinds", src.includes('if (ageMin0 >= 30 && !ar.startsWith("🔔"))'));
  check("P1-16d KO verify hook uses the 90-min window", src.includes("ageMin < FEED_KO_MAX_AGE_MS / 60000"));
  check("P1-16e feed_outage_lost_events summary at the HWM resume", src.includes('"feed_outage_lost_events"'));
}

// ---------- §7. P2-15 — lineupRun dry collects ALL lineups ----------
console.log("== §7. P2-15 lineup dry collects all ==");
{
  resetModes();
  const koMs = Date.now() + 30 * 60000;
  lineupScen = { events: [
    { espnId: "401915512", home: "Torreense", away: "Celtic", koMs, fmId: 6112359, espnXi: "full", fmXi: "full" },
    { espnId: "401915513", home: "Juventus", away: "Omonia Nicosia", koMs, fmId: 6112360, espnXi: "full", fmXi: "full" },
  ] };
  detMap = {
    "6112359": { general: { matchRound: "5", leagueName: "Europa League" }, header: { teams: [{ name: "Torreense", score: 0 }, { name: "Celtic", score: 0 }], status: { utcTime: iso(koMs), started: false, finished: false, cancelled: false } },
      content: { lineup: { lineupType: "standard", homeTeam: { name: "Torreense", formation: "4-3-3", starters: fmStarters("Home"), unavailable: [] }, awayTeam: { name: "Celtic", formation: "4-4-2", starters: fmStarters("Away"), unavailable: [] } } } },
    "6112360": { general: { matchRound: "5", leagueName: "Europa League" }, header: { teams: [{ name: "Juventus", score: 0 }, { name: "Omonia Nicosia", score: 0 }], status: { utcTime: iso(koMs), started: false, finished: false, cancelled: false } },
      content: { lineup: { lineupType: "standard", homeTeam: { name: "Juventus", formation: "4-3-3", starters: fmStarters("Home"), unavailable: [] }, awayTeam: { name: "Omonia Nicosia", formation: "4-4-2", starters: fmStarters("Away"), unavailable: [] } } } },
  };
  bundleObj = { leagues: [{ name: "Europa League", ccode: "INT", primaryId: 73, matches: [
    { id: 6112359, home: { name: "Torreense" }, away: { name: "Celtic" }, status: { utcTime: iso(koMs), started: false, ongoing: false, finished: false } },
    { id: 6112360, home: { name: "Juventus" }, away: { name: "Omonia Nicosia" }, status: { utcTime: iso(koMs), started: false, ongoing: false, finished: false } },
  ] }] };
  const env = makeKvEnv();
  const out = await lineupRun(env, true);
  const n = out.filter((x) => x.kind === "lineup").length;
  check("P2-15 dry run collects BOTH lineups (not just the first)", n === 2, `n=${n} ` + JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
}

// ---------- §8. P2-16 — lineupRun dup + unavailable get out entries ----------
console.log("== §8. P2-16 lineup skip entries ==");
{
  resetModes();
  const koMs = Date.now() + 30 * 60000;
  lineupScen = { events: [
    { espnId: "401915512", home: "Torreense", away: "Celtic", koMs, fmId: 6112359, espnXi: "full", fmXi: "full" },
    { espnId: "401915513", home: "Juventus", away: "Omonia Nicosia", koMs, fmId: 6112360, espnXi: "full", fmXi: "full" },
  ] };
  detMap = {
    "6112359": { general: { matchRound: "5", leagueName: "Europa League" }, header: { teams: [{ name: "Torreense", score: 0 }, { name: "Celtic", score: 0 }], status: { utcTime: iso(koMs), started: false, finished: false, cancelled: false } },
      content: { lineup: { lineupType: "standard", homeTeam: { name: "Torreense", formation: "4-3-3", starters: fmStarters("Home"), unavailable: [] }, awayTeam: { name: "Celtic", formation: "4-4-2", starters: fmStarters("Away"), unavailable: [] } } } },
    "6112360": { general: { matchRound: "5", leagueName: "Europa League" }, header: { teams: [{ name: "Juventus", score: 0 }, { name: "Omonia Nicosia", score: 0 }], status: { utcTime: iso(koMs), started: false, finished: false, cancelled: false } },
      content: { lineup: { lineupType: "standard", homeTeam: { name: "Juventus", formation: "4-3-3", starters: fmStarters("Home"), unavailable: [{ name: "Home Player 1" }] }, awayTeam: { name: "Omonia Nicosia", formation: "4-4-2", starters: fmStarters("Away"), unavailable: [] } } } },
  };
  bundleObj = { leagues: [{ name: "Europa League", ccode: "INT", primaryId: 73, matches: [
    { id: 6112359, home: { name: "Torreense" }, away: { name: "Celtic" }, status: { utcTime: iso(koMs), started: false, ongoing: false, finished: false } },
    { id: 6112360, home: { name: "Juventus" }, away: { name: "Omonia Nicosia" }, status: { utcTime: iso(koMs), started: false, ongoing: false, finished: false } },
  ] }] };
  const env = makeKvEnv();
  await env.STATE.put("lu:fm6112359", "1"); // event 1 already posted (espnEvents is FotMob-first, so e.id is the fm id)
  const out = await lineupRun(env, false);
  check("P2-16a already-posted lineup gets a dup out entry", out.some((x) => x.kind === "lineup_skip" && x.skip === "dup" && x.fmId === "fm6112359"), JSON.stringify(out.filter((x) => x.skip)));
  check("P2-16b unavailable-starter lineup gets an unavailable out entry", out.some((x) => x.kind === "lineup_skip" && x.skip === "unavailable" && x.fmId === "fm6112360"), JSON.stringify(out.filter((x) => x.skip)));
  check("P2-16c nothing posted on either path", out.filter((x) => x.kind === "lineup").length === 0, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
}

// ---------- §9. P2-17 — sweep_cap names the dropped overflow ----------
console.log("== §9. P2-17 sweep cap ==");
{
  resetModes();
  const evs = [15, 30, 45, 60, 75].map((m, i) => goalEv(m, ["Kylian Mbappé", "Jamal Musiala", "Harry Kane", "Leroy Sané", "Thomas Müller"][i], i % 2 === 0, Math.ceil((i + 1) / 2), Math.floor((i + 1) / 2)));
  detMap = { "6106310": finishedDet("Lille", "Bayern München", 3, 2, evs) };
  const env = makeKvEnv();
  await seedMc(env, "6106310", "uefa.champions", "Lille", "Bayern München");
  await env.STATE.put("mcft:6106310", "1"); // FT already out — sweeps are the only work
  posted.length = 0;
  const out = await mustCoverTick(env, false);
  const sweepGoals = (out || []).filter((o) => o.kind === "goal" && o.sweep);
  const cap = (out || []).find((o) => o.kind === "goal" && o.skip === "sweep_cap");
  check("P2-17a goal sweep still posts exactly 3", sweepGoals.length === 3, JSON.stringify(sweepGoals.map((o) => o.min)));
  check("P2-17b sweep_cap entry names the 2 dropped goals", !!cap && cap.dropped === 2, JSON.stringify(cap));
  const gl = await readGuardLog();
  check("P2-17c sweep_cap guard line written", gl.some((l) => l.startsWith("sweep_cap::") && l.includes("2 more goal")), JSON.stringify(gl.filter((l) => l.startsWith("sweep_cap"))));
}
{
  resetModes();
  const evs = [20, 55, 80].map((m, i) => redEv(m, ["Dayot Upamecano", "Kim Min-jae", "Joshua Kimmich"][i], i % 2 === 0));
  detMap = { "6106311": finishedDet("Lille", "Bayern München", 1, 1, evs) };
  const env = makeKvEnv();
  await seedMc(env, "6106311", "uefa.champions", "Lille", "Bayern München");
  await env.STATE.put("mcft:6106311", "1");
  const out = await mustCoverTick(env, false);
  const sweepReds = (out || []).filter((o) => o.kind === "red" && o.sweep);
  const cap = (out || []).find((o) => o.kind === "red" && o.skip === "sweep_cap");
  check("P2-17d red sweep still posts exactly 2", sweepReds.length === 2, JSON.stringify(sweepReds.map((o) => o.min)));
  check("P2-17e sweep_cap entry names the 1 dropped red", !!cap && cap.dropped === 1, JSON.stringify(cap));
}

// ---------- §10. P2-20 — banned_drop line (helper + wiring) ----------
console.log("== §10. P2-20 banned_drop ==");
{
  const env = makeKvEnv();
  check("P2-20a bannedDropLog exists", has(W.bannedDropLog));
  if (has(W.bannedDropLog)) {
    const p = { record: { text: "Real Madrid 1-0 Barcelona. LaLiga\nsome body" } };
    await W.bannedDropLog(env, "actor1", p, "banned");
    const gl = await readGuardLog();
    check("P2-20a2 banned_drop line written", gl.some((l) => l.startsWith("banned_drop::") && l.includes("drop=banned")), JSON.stringify(gl.filter((l) => l.startsWith("banned_drop"))));
    await W.bannedDropLog(env, "actor1", p, "banned");
    const gl2 = await readGuardLog();
    check("P2-20a3 second call throttled (one line per match/day)", !gl2.some((l) => l.startsWith("banned_drop::")), JSON.stringify(gl2));
  }
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("P2-20b gate_drop logged for every match (no big-team filter)", src.includes('if (gk) { // P2-20'));
  check("P2-20c isBanned drop logs banned_drop", src.includes('await bannedDropLog(env, actor, p, "banned")'));
  check("P2-20d kind-gate drop logs banned_drop", src.includes('await bannedDropLog(env, actor, p, "kind_gate:" + kind)'));
  // 2026-11-27 (P2-35, PR #73 rebase onto main 13e769ba): premise changed — P2-20(a) is now
  // implemented, once per path, by G3's P2-35 per-actor fetch+parse try/catch in run__0, so
  // "feed_actor_err" is logged by THREE guardLog call sites in the actor loop
  // (Bluesky fetch catch + HTTP-error arm + r.json() parse catch).
  // 2026-12-01 (phase2 g51-F05): the HTTP-error arm was added — an HTTP-error
  // response (429/500/403) used to be skipped invisibly; it logs feed_actor_err
  // too (worker.js:6318). 2026-12-08 (Q-071 fix round): the literal string
  // occurs 5x live — the 3 guardLog call sites (:6316/:6318/:6321) plus 2
  // mentions inside comments (:17 timeout comment, :6318 inline comment).
  // It must NOT appear anywhere else — in particular not in the run__0
  // isBanned/kind-gate drop paths (those log banned_drop, per P2-20).
  // BL-04D E10 PR-A: actor fetch moved to feedFetchActor (parallel + paging):
  // SIX guardLog sites there (first page fetch/http/json + paging
  // fetch/http/json), still none in run__0 drop paths.
  check("P2-20e feed_actor_err logged by exactly 6 guardLog sites, all in feedFetchActor fetch/parse catches (PR-A)", (() => {
    const occ = [...src.matchAll(/feed_actor_err/g)].map((m) => m.index);
    const callSites = [...src.matchAll(/guardLog\(env, "feed_actor_err"/g)].map((m) => m.index);
    if (occ.length !== 7 || callSites.length !== 6) return false;
    const fetchAt = src.indexOf("async function feedFetchActor");
    const run0At = src.indexOf("async function run__0");
    const seg = src.slice(fetchAt, run0At);
    return callSites.every((i) => i > fetchAt && i < run0At)
      && seg.includes('guardLog(env, "feed_actor_err", actor + " :: "')
      && seg.includes('guardLog(env, "feed_actor_err", actor + " :: http "')
      && seg.includes('guardLog(env, "feed_actor_err", actor + " :: bad json :: "')
      && seg.includes('" :: page "');
  })());
}

// ---------- §11. P2-36b/c — d1:fb overflow marker + block/trust reconcile ----------
console.log("== §11. P2-36b/c fallback plumbing ==");
{
  const env = makeKvEnv();
  for (let i = 0; i < 205; i++) await d1FbAdd(env, { k: "fb:test:" + i, v: "1", exp: Date.now() + 86400e3 });
  const gl = await readGuardLog();
  check("P2-36b d1_fb_overflow line after 205 markers (cap 200)", gl.some((l) => l.startsWith("d1_fb_overflow::")), JSON.stringify(gl.filter((l) => l.startsWith("d1_fb_overflow"))));
  const list = JSON.parse((await env.STATE.get("d1:fb")) || "[]");
  check("P2-36b2 list still capped at 200", list.length === 200, String(list.length));
}
{
  resetModes();
  const env = makeD1Env();
  const now = Date.now();
  await env.STATE.put("d1:fb", JSON.stringify([
    { k: "blocked:fm:999", v: JSON.stringify({ reason: "truth_postponed", actor: "feed", firstSeen: new Date(now).toISOString(), home: "A", away: "B", fmId: "999" }), exp: now + 7 * 86400e3, fb: "block" },
    { k: "trust:feed", v: JSON.stringify({ score: 75, streak: 0 }), exp: now + 90 * 86400e3, fb: "trust" },
  ]));
  const n = await d1Reconcile(env);
  check("P2-36c reconcile replays both fallback markers", n === 2, String(n));
  check("P2-36c2 blocked_fixtures row restored", env.__d1.tables.blocked_fixtures.some((r) => r.fixture_key === "blocked:fm:999" && r.reason === "truth_postponed"), JSON.stringify(env.__d1.tables.blocked_fixtures));
  check("P2-36c3 actor_trust row restored (75/0)", env.__d1.tables.actor_trust.some((r) => r.actor === "feed" && r.score === 75 && r.streak === 0), JSON.stringify(env.__d1.tables.actor_trust));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
