// test-fwave-chunk04-2026-11-27.mjs — F-WAVE chunk 04 (Opus chunk-4 findings,
// worker.js lines 5401-7200 of the old pin): P0-5, P0-1, P0-3, P0-4, P0-2
// (dropped — already fixed, GUARD), P1-6..P1-16, P2-17..P2-21.
// Run: node test-fwave-chunk04-2026-11-27.mjs (stubbed fetch + in-memory
// STATE + minimal MockD1, no live calls). Every section pins the fixed
// behaviour AND the pre-fix failure it replaces, so the file FAILS on current
// main (negative control) and PASSES on the patched worker — except the checks
// marked GUARD, which pin behaviour identical before/after.
import {
  nbaParseEvent, nbaCanonicalId, nbaGameTick, nbaSummaryTick, nbaSummaryCaption, nbaPhase,
  nbaFetchDay, mcGoalScore, mcGoalKey, mcRedKey, mcGoalKeyParts,
  mcGoalIdxAppend, feedGoalMark, koDecide, TRUTH_DROP_STATES,
  TRUTH_HOLD_STATES, truthBlockWrite, isBlocked, bufferPost, hermosoPost,
  trustGet, trustDec, trustBump, mcWrite, mcDay, lineupKoWatch, manualFtTick,
  koArgPlayoff, koPublish, koFetchDay, guardFlush, guardLog, claimOnce,
  d1ClaimGet, d1ClaimOne, koSharedKey, koFmKey, NBA_AR,
} from "./worker.js";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const eq = (name, got, want) => ok(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));
const realFetch = globalThis.fetch;

// ---------- mock env (recording Map KV + STATE.raw + putBatched) ----------
function makeEnv(vars = {}, opts = {}) {
  const store = new Map();
  const ops = [];
  const puts = [];
  const throwKeys = opts.throwKeys || [];
  const putThrow = opts.putThrow || null; // (key, count) => true to throw SYNCHRONOUSLY
  const putCounts = new Map();
  const STATE = {
    get: async (k, t) => {
      ops.push("get:" + k);
      if (throwKeys.some((p) => String(k).startsWith(p))) throw new Error("KV read fail (simulated): " + k);
      const v = store.has(k) ? store.get(k) : null;
      if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    put: (k, v, o) => {
      ops.push("put:" + k);
      const n = (putCounts.get(k) || 0) + 1; putCounts.set(k, n);
      if (putThrow && putThrow(k, n)) throw new Error("KV put fail (simulated): " + k);
      puts.push([k, String(v), o || null]);
      store.set(k, String(v));
      return Promise.resolve();
    },
    delete: async (k) => { ops.push("delete:" + k); store.delete(k); },
    putBatched: async (k, v) => { ops.push("putBatched:" + k); puts.push([k, String(v), null]); store.set(k, String(v)); },
    prefetch: async () => {},
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", ...vars, STATE, _store: store, _ops: ops, _puts: puts };
}
// Batching mock: putBatched QUEUES (production semantics — the DO-mirror flush
// happens at end of tick via kvFlush); get reads only flushed state. Used for
// P0-4: a marker that only sits in the queue must not stop claimOnce.
function makeBatchEnv(vars = {}) {
  const env = makeEnv(vars);
  const pending = new Map();
  env.STATE.putBatched = async (k, v) => { env._ops.push("putBatched:" + k); pending.set(k, String(v)); };
  env._pending = pending;
  env._flush = async () => { for (const [k, v] of pending) { env._store.set(k, v); env._puts.push([k, v, null]); } pending.clear(); };
  return env;
}
const hasPut = (env, key) => env._puts.some((x) => x[0] === key);
const putOpts = (env, key) => { const p = env._puts.filter((x) => x[0] === key); return p.length ? p[p.length - 1][2] : null; };
async function drainGuards() {
  const env = makeEnv({});
  await guardFlush(env);
  try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; }
}
const hasGuard = (rows, what) => rows.some((r) => r && r.what === what);

// ---------- minimal MockD1 (claims + actor_trust + blocks + fixtures) ----------
// Covers only the SQL the chunk-04 tests exercise; unknown SQL returns neutral
// success (no throw) so best-effort paths (d1NoteFallback, guard_log) never
// break a test. failAll simulates a D1 outage (every call throws).
class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { return this.db.exec(this.sql, this.params); }
  async all() { return this.db.query(this.sql, this.params); }
  async first() { const r = await this.db.query(this.sql, this.params); return (r.results && r.results[0]) || null; }
}
class MockD1 {
  constructor() {
    this.claims = new Map(); this.trust = new Map(); this.blocks = new Map();
    this.fixtures = []; this.calls = 0; this.failAll = false; this.failSql = null;
    this.trustSelectHook = null; // run once, then throw, on actor_trust SELECT
  }
  withSession() { return this; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    this.calls++;
    if (this.failAll) throw new Error("D1 simulated failure: overloaded");
    for (const s of stmts) if (this.failSql && this.failSql.test(s.sql)) throw new Error("D1 simulated failure: " + s.sql.slice(0, 40));
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
  _fail(sql) { if (this.failAll) throw new Error("D1 simulated failure: overloaded"); if (this.failSql && this.failSql.test(sql)) throw new Error("D1 simulated failure: " + sql.slice(0, 40)); }
  exec(sql, p) {
    this.calls++; this._fail(sql);
    const res = (changes) => ({ success: true, meta: { changes }, results: [] });
    if (/^DELETE FROM claims WHERE key = \? AND expires_at <= \?/.test(sql)) { const e = this.claims.get(p[0]); if (e && e.expires_at <= p[1]) { this.claims.delete(p[0]); return res(1); } return res(0); }
    if (/^DELETE FROM claims WHERE key = \?/.test(sql)) return res(this.claims.delete(p[0]) ? 1 : 0);
    if (/^INSERT OR IGNORE INTO claims/.test(sql)) {
      const [k, v, created, exp] = p.length === 4 ? p : [p[0], "1", p[1], p[2]];
      if (this.claims.has(k)) return res(0);
      this.claims.set(k, { value: v, created_at: created, expires_at: exp }); return res(1);
    }
    if (/^UPDATE claims SET expires_at/.test(sql)) { const e = this.claims.get(p[1]); if (e && e.expires_at < p[2]) { e.expires_at = p[0]; return res(1); } return res(0); }
    if (/^INSERT OR REPLACE INTO blocked_fixtures/.test(sql)) { this.blocks.set(p[0], { fixture_key: p[0], reason: p[1], actor: p[2], payload: p[3], created_at: p[4], expires_at: p[5] }); return res(1); }
    if (/^DELETE FROM blocked_fixtures WHERE fixture_key = \?/.test(sql)) return res(this.blocks.delete(p[0]) ? 1 : 0);
    if (/^INSERT OR REPLACE INTO posted_fixtures/.test(sql)) { this.fixtures.push({ fm_id: p[0], day: p[1], kind: p[2], post_id: p[3], score: p[4], home: p[5], away: p[6], league: p[7], actor: p[8], via: p[9], created_at: p[10] }); return res(1); }
    if (/^INSERT OR REPLACE INTO actor_trust/.test(sql)) { this.trust.set(p[0], { score: p[1], streak: p[2], updated_at: p[3], expires_at: p[4] }); return res(1); }
    if (/^UPDATE actor_trust SET score = MAX\(0, score - \?\)/.test(sql)) {
      const e = this.trust.get(p[3]);
      if (e && e.expires_at > p[4]) { e.score = Math.max(0, e.score - p[0]); e.streak = 0; e.updated_at = p[1]; e.expires_at = p[2]; return res(1); }
      return res(0);
    }
    if (/^UPDATE actor_trust SET streak = CASE/.test(sql)) {
      const e = this.trust.get(p[5]);
      if (e && e.expires_at > p[7]) { const ns = e.streak + 1; e.streak = ns >= 100 ? 0 : ns; if (ns >= 100) e.score = Math.min(100, e.score + 1); e.updated_at = p[3]; e.expires_at = p[4]; return res(1); }
      return res(0);
    }
    return res(0); // neutral: best-effort writes (guard_log, d1_fb, ...) never throw
  }
  query(sql, p) {
    this.calls++; this._fail(sql);
    const out = (results) => ({ success: true, meta: {}, results });
    if (/^SELECT value FROM claims/.test(sql)) { const e = this.claims.get(p[0]); return out(e && e.expires_at > p[1] ? [{ value: e.value }] : []); }
    if (/^SELECT score, streak FROM actor_trust/.test(sql)) {
      this._tsc = (this._tsc || 0) + 1;
      if (this.trustSelectHook) { const h = this.trustSelectHook; if (h(this._tsc)) { this.trustSelectHook = null; throw new Error("D1 simulated failure: actor_trust read-back"); } }
      const e = this.trust.get(p[0]); return out(e && e.expires_at > p[1] ? [{ score: e.score, streak: e.streak }] : []);
    }
    if (/^SELECT 1 AS one FROM blocked_fixtures/.test(sql)) { const e = this.blocks.get(p[0]); return out(e && e.expires_at > p[1] ? [{ one: 1 }] : []); }
    return out([]); // neutral: mc_matches / posted_goals / guard_log reads
  }
}
const d1env = (db, extra = {}) => ({ DB: db, D1_PRIMARY: "true", ...extra });

// ---------- fetch stubs ----------
const espnResp = (payload) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload, text: async () => JSON.stringify(payload) });
const bufferSent = () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }), text: async () => "{}" });

// ---------- NBA fixture builders (live ESPN shape, from test-nba-2026-11-24) ----------
function mkCompetitor(team, score, ptsLeader, pts, homeAway, period) {
  const c = { id: team.id, homeAway, winner: undefined, team: { id: team.id, displayName: team.name, shortDisplayName: team.short, abbreviation: team.abbr }, linescores: [] };
  if (score != null) c.score = String(score);
  if (ptsLeader) c.leaders = [{ name: "points", leaders: [{ displayValue: String(pts), athlete: { displayName: ptsLeader } }] }];
  for (let p = 1; p <= period; p++) c.linescores.push({ value: 25, displayValue: "25", period: p });
  return c;
}
function mkEvent(id, away, home, opts = {}) {
  const period = opts.period || 4;
  const stName = opts.status || "STATUS_FINAL", state = opts.state || "post";
  const ev = { id: String(id), date: opts.date || "2026-11-23T00:00Z", name: away.name + " at " + home.name, shortName: away.abbr + " @ " + home.abbr,
    competitions: [{ id: String(id), competitors: [mkCompetitor(away, away.score, away.star, away.pts, "away", period), mkCompetitor(home, home.score, home.star, home.pts, "home", period)],
      status: { clock: 0, displayClock: "0:00", period, type: { id: stName === "STATUS_FINAL" ? "3" : "2", name: stName, state, completed: state === "post", description: period > 4 ? "Final/OT" : (stName === "STATUS_FINAL" ? "Final" : stName), detail: period > 4 ? "Final/OT" : stName, shortDetail: stName } } }] };
  if (state === "post") { const aw = ev.competitions[0].competitors[0], hm = ev.competitions[0].competitors[1]; const awWin = (+aw.score) > (+hm.score); aw.winner = awWin; hm.winner = !awWin; }
  return ev;
}
const T = (id, name, short, abbr) => ({ id, name, short, abbr });
const LAL = T("13", "Los Angeles Lakers", "Lakers", "LAL"), BOS = T("2", "Boston Celtics", "Celtics", "BOS");
const MEM = T("29", "Memphis Grizzlies", "Grizzlies", "MEM"), CHA = T("30", "Charlotte Hornets", "Hornets", "CHA");

// ================= P0-5 (FIRST) — NBA postponed 0-0 =================
console.log("== P0-5 NBA postponed 0-0 ==");
{
  // Postponed game, empty scores: parse must drop it (KO_DEAD_RE at parse time).
  const ppEv = mkEvent(401910900, { ...MEM, score: null, star: null, pts: null }, { ...CHA, score: null, star: null, pts: null }, { status: "STATUS_POSTPONED", state: "post", date: "2026-12-04T18:30:00Z" });
  const pp = nbaParseEvent(ppEv);
  ok("P0-5 parse postponed -> null (never enters a tick)", pp === null, JSON.stringify(pp));
  // Scheduled game, empty scores: no more || 0 — scores are NaN, guard is live.
  const schEv = mkEvent(401910901, { ...MEM, score: null, star: null, pts: null }, { ...CHA, score: null, star: null, pts: null }, { status: "STATUS_SCHEDULED", state: "pre", date: "2026-12-04T18:30:00Z" });
  const sch = nbaParseEvent(schEv);
  ok("P0-5 parse scheduled: hs is NaN, not 0", sch !== null && Number.isNaN(sch.hs) && Number.isNaN(sch.as), JSON.stringify(sch));
  // Real final still parses with real scores.
  const finEv = mkEvent(401910902, { ...MEM, score: 117, star: "Ty Jerome", pts: 29 }, { ...CHA, score: 111, star: "Christian Anderson", pts: 25 }, { date: "2026-12-04T18:30:00Z" });
  const fin = nbaParseEvent(finEv);
  ok("P0-5 parse final: hs 111 as 117 (guard)", fin !== null && fin.hs === 111 && fin.as === 117, JSON.stringify(fin && [fin.hs, fin.as]));
}
{
  // nbaGameTick dry: postponed game must NOT produce a dry 0-0 post.
  const ppEv = mkEvent(401910910, { ...MEM, score: null, star: null, pts: null }, { ...CHA, score: null, star: null, pts: null }, { status: "STATUS_POSTPONED", state: "post", date: "2026-12-04T18:30:00Z" });
  const env = makeEnv({});
  globalThis.fetch = async () => espnResp({ events: [ppEv] });
  const out = await nbaGameTick(env, { day: "20261204", now: Date.parse("2026-12-04T19:00:00Z"), dry: true });
  globalThis.fetch = realFetch;
  ok("P0-5 gameTick dry postponed: no dry post at all", out.length === 0, JSON.stringify(out));
  // A game with state post but NO final name and completed=false must not post
  // either (tick gate: STATUS_FINAL or completed).
  const noName = { id: "401910911", date: "2026-12-04T18:30:00Z",
    competitions: [{ competitors: [
      { homeAway: "away", team: { id: "29", displayName: "Memphis Grizzlies" }, score: "100", leaders: [] },
      { homeAway: "home", team: { id: "30", displayName: "Charlotte Hornets" }, score: "98", leaders: [] } ],
      status: { type: { name: "", state: "post", completed: false, detail: "Final" } } }] };
  const env2 = makeEnv({});
  globalThis.fetch = async () => espnResp({ events: [noName] });
  const out2 = await nbaGameTick(env2, { day: "20261204", now: Date.parse("2026-12-04T19:00:00Z"), dry: true });
  globalThis.fetch = realFetch;
  ok("P0-5 gameTick dry nameless post: skip not_final, no dry post", out2.length === 1 && out2[0].skip === "not_final", JSON.stringify(out2));
  // Real final still dry-posts (guard).
  const finEv = mkEvent(401910912, { ...MEM, score: 117, star: "Ty Jerome", pts: 29 }, { ...CHA, score: 111, star: "Christian Anderson", pts: 25 }, { date: "2026-12-04T18:30:00Z" });
  const env3 = makeEnv({});
  globalThis.fetch = async () => espnResp({ events: [finEv] });
  const out3 = await nbaGameTick(env3, { day: "20261204", now: Date.parse("2026-12-04T19:00:00Z"), dry: true });
  globalThis.fetch = realFetch;
  ok("P0-5 gameTick dry real final: dry post (guard)", out3.length === 1 && out3[0].dry === true && String(out3[0].caption || "").includes("117"), JSON.stringify(out3));
}
{
  // nbaSummaryTick dry: a postponed-only night must not summarise a 0-0.
  const ppEv = mkEvent(401910920, { ...MEM, score: null, star: null, pts: null }, { ...CHA, score: null, star: null, pts: null }, { status: "STATUS_POSTPONED", state: "post", date: "2026-11-23T00:00Z" });
  const env = makeEnv({});
  globalThis.fetch = async () => espnResp({ events: [ppEv] });
  const out = await nbaSummaryTick(env, { day: "20261123", dry: true });
  globalThis.fetch = realFetch;
  ok("P0-5 summaryTick dry postponed-only: skip no_games", out.length === 1 && out[0].skip === "no_games", JSON.stringify(out));
}

// ================= P0-1 — suspended/abandoned are HOLD, not dead =================
console.log("== P0-1 suspended/abandoned ==");
{
  const dS = koDecide("pre", { home: "A", away: "B", st: "in", stName: "Suspended", stDetail: "" });
  ok("P0-1 koDecide suspended: not dead, stays pre (re-check)", dS.fire === false && dS.next === "pre" && dS.why === "suspended", JSON.stringify(dS));
  const dA = koDecide("pre", { home: "A", away: "B", st: "post", stName: "Abandoned", stDetail: "" });
  ok("P0-1 koDecide abandoned: not dead, stays pre (re-check)", dA.fire === false && dA.next === "pre" && dA.why === "abandoned", JSON.stringify(dA));
  const dP = koDecide("pre", { home: "A", away: "B", st: "post", stName: "Postponed", stDetail: "" });
  ok("P0-1 koDecide postponed: still dead (guard)", dP.fire === false && dP.next === "dead" && dP.why === "dead", JSON.stringify(dP));
  const dF = koDecide("pre", { home: "A", away: "B", st: "in", stName: "", stDetail: "" });
  ok("P0-1 koDecide live flip: fires (guard)", dF.fire === true && dF.next === "in", JSON.stringify(dF));
  ok("P0-1 TRUTH_DROP_STATES has no suspended/abandoned", !TRUTH_DROP_STATES.includes("suspended") && !TRUTH_DROP_STATES.includes("abandoned") && TRUTH_DROP_STATES.includes("postponed") && TRUTH_DROP_STATES.includes("cancelled"), JSON.stringify(TRUTH_DROP_STATES));
  ok("P0-1 TRUTH_HOLD_STATES has suspended/abandoned", TRUTH_HOLD_STATES.includes("suspended") && TRUTH_HOLD_STATES.includes("abandoned"), JSON.stringify(TRUTH_HOLD_STATES));
}
{
  const env = makeEnv({});
  const rS = await truthBlockWrite(env, { fmId: "123", home: "Real Madrid", away: "FC Barcelona", day: "20261127", reason: "suspended", actor: "test" });
  ok("P0-1 truthBlockWrite suspended: no block (null)", rS === null, JSON.stringify(rS));
  ok("P0-1 truthBlockWrite suspended: no fmId key in store", !env._store.has("blocked:20261127:fm123"), [...env._store.keys()].join(","));
  const rT = await truthBlockWrite(env, { fmId: "124", home: "Real Madrid", away: "FC Barcelona", day: "20261127", reason: "truth_suspended", actor: "audit" });
  ok("P0-1 truthBlockWrite truth_suspended (phantom-audit form): no block", rT === null, JSON.stringify(rT));
  const rP = await truthBlockWrite(env, { fmId: "125", home: "Real Madrid", away: "FC Barcelona", day: "20261127", reason: "postponed", actor: "test" });
  ok("P0-1 truthBlockWrite postponed: still writes 7d block (guard)", rP !== null && env._store.has("blocked:20261127:fm125"), JSON.stringify(rP));
}

// ================= P0-3 — Number(null) === 0 =================
console.log("== P0-3 null pre-goal score ==");
{
  ok("P0-3 mcGoalScore null scores: counts the array, no fabrication", JSON.stringify(mcGoalScore({ homeScore: null, awayScore: null, isHome: true }, [{ type: "Goal", isHome: false }], 0)) === JSON.stringify([0, 1]), JSON.stringify(mcGoalScore({ homeScore: null, awayScore: null, isHome: true }, [{ type: "Goal", isHome: false }], 0)));
  ok("P0-3 mcGoalScore empty-string scores: counts the array", JSON.stringify(mcGoalScore({ homeScore: "", awayScore: "", isHome: false }, [{ type: "Goal", isHome: true }], 0)) === JSON.stringify([1, 0]), JSON.stringify(mcGoalScore({ homeScore: "", awayScore: "", isHome: false }, [{ type: "Goal", isHome: true }], 0)));
  ok("P0-3 mcGoalScore real scores: pre-goal + 1 (guard)", JSON.stringify(mcGoalScore({ homeScore: 1, awayScore: 0, isHome: true }, [], 0)) === JSON.stringify([2, 0]), JSON.stringify(mcGoalScore({ homeScore: 1, awayScore: 0, isHome: true }, [], 0)));
  const kNull = mcGoalKey("123", { timeStr: "45'", isHome: true, player: { name: "" }, homeScore: null, awayScore: null }, "Real Madrid", "FC Barcelona", 3);
  ok("P0-3 mcGoalKey null scores: unnamed falls to u<idx>, never u0-0", kNull.endsWith(":u3"), kNull);
  const rNull = mcRedKey("123", { timeStr: "45'", isHome: true, player: { name: "" }, homeScore: null, awayScore: null }, "Real Madrid", "FC Barcelona", 3);
  ok("P0-3 mcRedKey null scores: unnamed falls to u<idx>, never u0-0", rNull.endsWith(":u3"), rNull);
  const kReal = mcGoalKey("123", { timeStr: "45'", isHome: true, player: { name: "" }, homeScore: 1, awayScore: 0 }, "Real Madrid", "FC Barcelona", 3);
  ok("P0-3 mcGoalKey real scores: u1-0 (guard)", kReal.endsWith(":u1-0"), kReal);
}

// ================= P0-4 — feedGoalMark must claim atomically =================
console.log("== P0-4 feedGoalMark atomic marker ==");
{
  const env = makeBatchEnv({});
  const key = await feedGoalMark(env, "777", { home: "Real Madrid", away: "FC Barcelona" }, { min: "45'", team: "Real Madrid", p: "" }, "1-0");
  ok("P0-4 feedGoalMark returns the mcgoal key", typeof key === "string" && key.startsWith("mcgoal:777"), key);
  const again = await claimOnce(env, key, 86400, "feed");
  ok("P0-4 same-key claimOnce after the mark: false (no duplicate window)", again === false, "claimOnce returned " + again);
  await env._flush();
  ok("P0-4 marker readable after flush (guard)", (await env.STATE.get(key)) !== null, key);
}

// ================= P0-2 (DROPPED — already fixed by the P1-19 deep-audit fix) =================
// GUARD (passes both): the kickoffTick publish tail releases all KO claims
// on EVERY failure via (guard_block / make_failed / publish_fail / budget / !res),
// not only on budget. Pinned here so a later refactor cannot silently re-open it.
// 2026-12-01 (#190 rebase): the pinned release shape changed — the detector
// claim model replaced the koSharedKey unclaim (evDet/skDet/fireDet +
// koFmKey(detFm) + koClaimRelease, plus capUndo). The old pin failed on
// pristine main (76/77, same P0-2 line), NOT on #190's change. Intent
// unchanged: every failure via still releases every held KO claim.
{
  const i = SRC.indexOf('res.via === "guard_block"');
  const seg = i >= 0 ? SRC.slice(i, i + 900) : "";
  ok("P0-2 GUARD: publish tail releases on guard_block/make_failed/publish_fail", seg.includes("make_failed") && seg.includes("publish_fail") && seg.includes("await unclaim(env, evDet") && seg.includes("await unclaim(env, fireDet") && seg.includes("await koClaimRelease("), seg.slice(0, 200));
}

// ================= P1-6 — bufferPost published flag vs quotaRelease =================
console.log("== P1-6 bufferPost published-before-quotaRelease ==");
{
  // Reel + video via Shapeless (the only leg that returns as:"post" for a reel,
  // so quotaRelease runs after a SUCCESSFUL publish). The 2nd put to the quota
  // key (the release) throws synchronously — the exact "do shed" shape.
  const env = makeEnv({ BUFFER_ON: "false", SHAPELESS_ON: "true", SHAPELESS_KEY: "test" }, {
    putThrow: (k, n) => k === "qfb:q24:reel" && n >= 2,
  });
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === "https://example.com/v-chunk04.mp4") return { ok: true, status: 200, headers: { get: () => "video/mp4" }, arrayBuffer: async () => new ArrayBuffer(10), json: async () => ({}), text: async () => "" };
    if (u.includes("shapelessai.com/api/studio/attachments/")) return espnResp({ attachment: { mediaKey: "mk1" } });
    if (u.includes("shapelessai.com/api/posts")) return espnResp({ id: "sh1", status: "published" });
    throw new Error("unexpected fetch: " + u);
  };
  let res = null, threw = null;
  try { res = await bufferPost(env, "اختبار النشر", "", "https://example.com/v-chunk04.mp4", "reel"); } catch (e) { threw = e; }
  globalThis.fetch = realFetch;
  const pubKeys = [...env._store.keys()].filter((k) => k.startsWith("pub:"));
  ok("P1-6 reel publish survives a throwing quotaRelease (returns true)", threw === null && res === true, "threw=" + (threw && threw.message) + " res=" + JSON.stringify(res));
  ok("P1-6 pub: dedupe claim KEPT for the live post (no Make duplicate)", pubKeys.length === 1, "pubKeys=" + JSON.stringify(pubKeys));
}

// ================= P1-7 — hermosoPost stale why =================
console.log("== P1-7 hermosoPost stale why ==");
{
  const i = SRC.indexOf("async function hermosoPost");
  const seg = i >= 0 ? SRC.slice(i, SRC.indexOf("async function pubHealth", i)) : "";
  ok("P1-7 hermosoPost catch tests the EXCEPTION (emsg), not the stale why", seg.includes("const emsg = String(e)") && seg.includes("isPreSendErr(emsg)"), seg.slice(seg.indexOf("} catch (e)"), seg.indexOf("} catch (e)") + 300));
  // GUARD (passes both): a pre-send budget throw on the POST is "budget".
  const env = makeEnv({ HERMOSO_ON: "true", HERMOSO_KEY: "test" });
  globalThis.fetch = async (url) => {
    if (String(url).includes("app.hermoso.ai/v1/posts")) throw new Error("Too many subrequests by single Worker invocation");
    throw new Error("unexpected fetch: " + url);
  };
  const r = await hermosoPost(env, "اختبار", "", "", "post");
  globalThis.fetch = realFetch;
  eq("P1-7 GUARD: pre-send throw -> budget, never assumed", r, "budget");
}

// ================= P1-8 — truth block day default =================
console.log("== P1-8 truth block day ==");
{
  const env = makeEnv({});
  const w = await truthBlockWrite(env, { fmId: "201", reason: "postponed", actor: "test" });
  ok("P1-8 write with no day: writes (guard)", w !== null, JSON.stringify(w));
  ok("P1-8 read with no day: same default as the write -> blocked", (await isBlocked(env, { fmId: "201" })) === true, "isBlocked=" + (await isBlocked(env, { fmId: "201" })));
  // Legacy day-less block (written before P1-5 day-scoping): visible to a
  // day-less read, NEVER to a known-day read (P1-5d/e — a legacy row has no
  // day, so it must never block a known-day replay).
  env._store.set("blocked:202", JSON.stringify({ reason: "postponed" }));
  ok("P1-8 legacy day-less block does NOT block a known-day read (P1-5d/e)", (await isBlocked(env, { fmId: "202", day: "20261127" })) === false, "isBlocked=" + (await isBlocked(env, { fmId: "202", day: "20261127" })));
  ok("P1-8 legacy day-less block readable with NO day (P1-5f)", (await isBlocked(env, { fmId: "202" })) === true, "isBlocked=" + (await isBlocked(env, { fmId: "202" })));
  const w2 = await truthBlockWrite(env, { fmId: "203", home: "Real Madrid", away: "FC Barcelona", day: "20261127", reason: "postponed", actor: "test" });
  ok("P1-8 day-scoped write+read: blocked (guard)", w2 !== null && (await isBlocked(env, { fmId: "203", day: "20261127" })) === true, JSON.stringify(w2));
}

// ================= P1-9 — actor kill-switch fail-open + trustDec clobber =================
console.log("== P1-9 trust fail-open / clobber ==");
{
  // (a) Both stores down -> trustGet reports unknown, never fresh-100.
  const db = new MockD1(); db.failAll = true;
  const env = makeEnv({ DB: db, D1_PRIMARY: "true" }, { throwKeys: ["trust:"] });
  const t = await trustGet(env, "actor1");
  ok("P1-9 trustGet both stores down: unknown:true, not silent fresh", t.unknown === true && t.score === 100, JSON.stringify(t));
  // (b) D1 value still wins when D1 is up (guard).
  const db2 = new MockD1();
  db2.trust.set("actor1", { score: 0, streak: 0, expires_at: Date.now() + 86400000 });
  const env2 = makeEnv({ DB: db2, D1_PRIMARY: "true" });
  const t2 = await trustGet(env2, "actor1");
  ok("P1-9 GUARD: quarantined actor reads 0 from D1", t2.score === 0 && t2.unknown !== true, JSON.stringify(t2));
  // (c) UPDATE applied, read-back throws after a concurrent decrement: the
  // computed INSERT must NOT clobber the concurrent decrement upward.
  const db3 = new MockD1();
  db3.trust.set("actor1", { score: 75, streak: 0, expires_at: Date.now() + 86400000 });
  db3.trustSelectHook = (n) => { if (n === 2) { const e = db3.trust.get("actor1"); e.score = Math.max(0, e.score - 25); return true; } return false; }; // concurrent dec lands on the read-back, not the pre-read
  const env3 = makeEnv({ DB: db3, D1_PRIMARY: "true" });
  const n3 = await trustDec(env3, "actor1", 25, "test");
  ok("P1-9 trustDec read-back failure: concurrent decrement survives (25, not 50)", db3.trust.get("actor1").score === 25, "row=" + JSON.stringify(db3.trust.get("actor1")) + " returned=" + JSON.stringify(n3));
  // (d) trustDec with both stores down: no computed write, unknown out.
  const db4 = new MockD1(); db4.failAll = true;
  const env4 = makeEnv({ DB: db4, D1_PRIMARY: "true" }, { throwKeys: ["trust:"] });
  const n4 = await trustDec(env4, "actor1", 25, "test");
  ok("P1-9 trustDec both stores down: unknown, nothing written", n4.unknown === true && !env4._store.has("trust:actor1"), JSON.stringify(n4) + " store=" + [...env4._store.keys()].join(","));
  // (e) trustBump, same read-back shape: UPDATE applied, concurrent dec, no clobber.
  const db5 = new MockD1();
  db5.trust.set("actor1", { score: 50, streak: 99, expires_at: Date.now() + 86400000 });
  db5.trustSelectHook = (n) => { if (n === 2) { const e = db5.trust.get("actor1"); e.score = Math.max(0, e.score - 25); return true; } return false; };
  const env5 = makeEnv({ DB: db5, D1_PRIMARY: "true" });
  await trustBump(env5, "actor1");
  ok("P1-9 trustBump read-back failure: concurrent decrement survives (26, not 51)", db5.trust.get("actor1").score === 26, "row=" + JSON.stringify(db5.trust.get("actor1")));
  // (f) The feed gate holds on unknown (source check).
  const gi = SRC.indexOf("const trB = await trustGet(env, actor);");
  const gseg = gi >= 0 ? SRC.slice(gi, gi + 700) : "";
  ok("P1-9 feed gate holds on unknown trust (no publish during outage)", gseg.includes("unknown") && gseg.includes("blockedAny = true"), gseg.slice(0, 200));
}

// ================= P1-10 — mcWrite day-index TTL =================
console.log("== P1-10 mcWrite day-index TTL ==");
{
  const env = makeEnv({});
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const t0 = Date.now();
  const ttlFor = (koMs) => Math.max(3600, Math.ceil((koMs - t0) / 1000) + 4 * 3600);
  const late = { day, espnId: "9001", fmId: "9001", ko: new Date(t0 + 10 * 3600e3).toISOString(), home: "Real Madrid", away: "FC Barcelona", lg: "eng.1" };
  const early = { day, espnId: "9002", fmId: "9002", ko: new Date(t0 + 1 * 3600e3).toISOString(), home: "Real Madrid", away: "FC Barcelona", lg: "eng.1" };
  await mcWrite(env, late);
  await mcWrite(env, early);
  const idxPuts = env._puts.filter((x) => x[0] === "mcday:" + day);
  const idxTtl = idxPuts.length ? idxPuts[idxPuts.length - 1][2].expirationTtl : null;
  const lateTtl = ttlFor(t0 + 10 * 3600e3), earlyTtl = ttlFor(t0 + 1 * 3600e3);
  ok("P1-10 day index keeps the LATEST record's TTL (max, not last)", idxTtl !== null && Math.abs(idxTtl - lateTtl) <= 5, "idxTtl=" + idxTtl + " lateTtl=" + lateTtl + " earlyTtl=" + earlyTtl);
}

// ================= P1-11 — lineupKoWatch shared-KO probe (primary store) =================
console.log("== P1-11 lineupKoWatch shared-KO probe ==");
{
  const nowMs = Date.now();
  const koMs = nowMs - 20 * 60e3;
  const koDay = new Date(koMs).toISOString().slice(0, 10).replace(/-/g, "");
  const rec = { day: koDay, espnId: "3001", fmId: "3001", ko: new Date(koMs).toISOString(), home: "Real Madrid", away: "FC Barcelona", lg: "eng.1" };
  const seed = (env) => env._store.set("mcday:" + koDay, JSON.stringify([rec]));
  globalThis.fetch = async () => espnResp({ leagues: [] }); // fixtureTruth fallback in the baseline alert path
  // (a) The feed already posted this KO (claim lives in D1 only).
  {
    const db = new MockD1();
    db.claims.set(koSharedKey("Real Madrid", "FC Barcelona", koDay), { value: "feed", created_at: nowMs, expires_at: nowMs + 6 * 3600e3 });
    const env = makeEnv({ DB: db, D1_PRIMARY: "true" }); seed(env);
    const out = await lineupKoWatch(env, true);
    ok("P1-11 feed-posted KO (D1 claim): watch ok via feed, no false alert", out.length === 1 && out[0].watch === "ok" && out[0].via === "feed", JSON.stringify(out));
  }
  // (b) D1 unreadable: the read is unknown, not "no KO" — suppress the alert.
  {
    const db = new MockD1(); db.failAll = true;
    const env = makeEnv({ DB: db, D1_PRIMARY: "true" }); seed(env);
    await drainGuards(); // clear lines from the (a) run above
    const out = await lineupKoWatch(env, true);
    ok("P1-11 D1 down: watch unknown, alert suppressed (fail closed)", out.length === 1 && out[0].watch === "unknown", JSON.stringify(out));
    const guards = await drainGuards();
    ok("P1-11 D1 down: no lineup_no_ko guard line", !hasGuard(guards, "lineup_no_ko"), JSON.stringify(guards.map((g) => g.what)));
  }
  // (c) Nothing anywhere: the alert still fires (guard).
  {
    const env = makeEnv({}); seed(env);
    const out = await lineupKoWatch(env, true);
    ok("P1-11 no claim anywhere: alert still fires (guard)", out.length === 1 && out[0].watch === "alert", JSON.stringify(out));
  }
  globalThis.fetch = realFetch;
}

// ================= P1-12 — nbaSummaryTick per-game skip (primary store) =================
console.log("== P1-12 nbaSummaryTick per-game skip ==");
{
  const finEv = mkEvent(401910930, { ...MEM, score: 117, star: "Ty Jerome", pts: 29 }, { ...CHA, score: 111, star: "Christian Anderson", pts: 25 }, { date: "2026-11-23T00:00Z" });
  // (a) Already posted per-game (claim lives in D1 only).
  // G4-01 (2026-12-03, Q-071 G2): the summary probes the CANONICAL claim,
  // not the legacy leg id — seed the canonical cid, computed via
  // nbaCanonicalId (not hard-coded) so the ET-date derivation stays the
  // worker's. The legacy key is only probed inside the window (ended 9 Dec).
  {
    const db = new MockD1();
    const cidA = nbaCanonicalId(nbaParseEvent(finEv), "20261123").cid; // nba:ft:v1:20261122:CHA-MEM
    db.claims.set(cidA, { value: "1", created_at: Date.now(), expires_at: Date.now() + 5 * 86400e3 });
    const env = makeEnv({ DB: db, D1_PRIMARY: "true" });
    globalThis.fetch = async () => espnResp({ events: [finEv] });
    const out = await nbaSummaryTick(env, { day: "20261123", dry: true });
    globalThis.fetch = realFetch;
    ok("P1-12 D1-posted game: skipped, night is all_posted_per_game", out.length === 1 && out[0].skip === "all_posted_per_game", JSON.stringify(out));
  }
  // (b) Read error: fail closed (skip), never "looks fresh".
  {
    const db = new MockD1(); db.failAll = true;
    const env = makeEnv({ DB: db, D1_PRIMARY: "true" }, { throwKeys: ["nba:ft:"] });
    globalThis.fetch = async () => espnResp({ events: [finEv] });
    const out = await nbaSummaryTick(env, { day: "20261123", dry: true });
    globalThis.fetch = realFetch;
    ok("P1-12 read error: skipped, not double-posted (fail closed)", out.length === 1 && out[0].skip === "all_posted_per_game", JSON.stringify(out));
  }
  // (c) Prev-day catch-up (live run, no pinned day): a D1 outage makes the
  // summary-claim read unknown — the catch-up must be skipped, not run blind.
  {
    const prevEv = mkEvent(401910950, { ...MEM, score: 117, star: "Ty Jerome", pts: 29 }, { ...CHA, score: 111, star: "Christian Anderson", pts: 25 }, { date: "2026-11-22T00:00Z" });
    const db = new MockD1(); db.failAll = true;
    const env = makeEnv({ DB: db, D1_PRIMARY: "true" });
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("api.buffer.com")) return bufferSent();
      if (u.includes("20261123")) return espnResp({ events: [] });
      if (u.includes("20261122")) return espnResp({ events: [prevEv] });
      throw new Error("unexpected fetch: " + u);
    };
    const out = await nbaSummaryTick(env, { now: Date.parse("2026-11-24T09:00:00Z") });
    globalThis.fetch = realFetch;
    ok("P1-12 D1 down: catch-up skipped on unknown, one entry only", out.length === 1 && out[0].day === "20261123" && out[0].skip === "no_games", JSON.stringify(out));
  }
}

// ================= P1-13 — nbaSeriesRecord idempotent count =================
console.log("== P1-13 nbaSeriesRecord idempotent ==");
{
  // G4-01 (2026-12-03): the series record is now keyed by canonical tricodes
  // ("nba:series:BOS-LAL") and counts per game in a byGame map (cid -> winner),
  // and Cup games no longer write series records at all (series phases only).
  // Both sub-cases therefore run in conf-semi (20270503-20270518), and the
  // assertions read the canonical key + the byGame map, not the legacy
  // "nba:series:13-2" shape.
  const finEv = mkEvent(401910940, { ...LAL, score: 117, star: "LeBron James", pts: 30 }, { ...BOS, score: 111, star: "Jayson Tatum", pts: 28 }, { date: "2027-05-04T18:30:00Z" });
  // (a) A record written by the patched code (byGame present) is not
  // counted twice when the post succeeds but the record write is retried.
  {
    const env = makeEnv({});
    env._store.set("nba:series:BOS-LAL", JSON.stringify({ ids: ["BOS", "LAL"], byGame: { "nba:ft:v1:20270504:BOS-LAL": "LAL" } })); // prior successful post already counted this game
    globalThis.fetch = async (url) => {
      if (String(url).includes("api.buffer.com")) return bufferSent();
      return espnResp({ events: [finEv] });
    };
    const out = await nbaGameTick(env, { day: "20270504", now: Date.parse("2027-05-04T19:00:00Z") });
    globalThis.fetch = realFetch;
    const rec = JSON.parse((await env.STATE.get("nba:series:BOS-LAL")) || "null");
    ok("P1-13 live re-post of the same game: series win NOT counted twice", out.length === 1 && out[0].posted === true && rec !== null && Object.keys(rec.byGame || {}).length === 1 && rec.byGame["nba:ft:v1:20270504:BOS-LAL"] === "LAL", "out=" + JSON.stringify(out) + " rec=" + JSON.stringify(rec));
  }
  // (b) A fresh post creates the byGame record (the idempotency token itself).
  {
    const freshEv = mkEvent(401910941, { ...LAL, score: 118, star: "LeBron James", pts: 31 }, { ...BOS, score: 111, star: "Jayson Tatum", pts: 28 }, { date: "2027-05-06T18:30:00Z" }); // distinct tip date AND distinct score/scorer from (a): the canonical cid is pair + ET date, so the same pair on the same ET date would be a duplicate of (a); the pub: claim is caption-keyed, so an identical caption would dup_block
    const env = makeEnv({});
    globalThis.fetch = async (url) => {
      if (String(url).includes("api.buffer.com")) return bufferSent();
      return espnResp({ events: [freshEv] });
    };
    const out = await nbaGameTick(env, { day: "20270506", now: Date.parse("2027-05-06T19:00:00Z") });
    globalThis.fetch = realFetch;
    const rec = JSON.parse((await env.STATE.get("nba:series:BOS-LAL")) || "null");
    ok("P1-13 series record carries the counted game ids", out.length === 1 && out[0].posted === true && rec !== null && rec.byGame && rec.byGame["nba:ft:v1:20270506:BOS-LAL"] === "LAL" && (await env.STATE.get("nba:series:13-2")) === null, JSON.stringify(rec));
  }
}

// ================= P1-14 — manualFtTick posted check + prune by key =================
console.log("== P1-14 manualFtTick posted check + prune ==");
{
  const entryA = { key: "fwave14a", home: "Real Madrid", away: "FC Barcelona", hs: 2, as: 1, status: "FT", date: "2026-11-27" };
  const entryB = { key: "fwave14b", home: "Real Madrid", away: "FC Barcelona", hs: 3, as: 1, status: "FT", date: "2026-11-27" };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.buffer.com")) return bufferSent();
    return espnResp({ leagues: [] }); // fixtureTruth: no FotMob twin -> unknown -> proceeds
  };
  // (a) Already posted (marker lives in D1 only): dry run must skip it.
  {
    const db = new MockD1();
    db.claims.set("manual:ft:fwave14a", { value: "manual", created_at: Date.now(), expires_at: Date.now() + 5 * 86400e3 });
    const env = makeEnv({ DB: db, D1_PRIMARY: "true" });
    env._store.set("manual:ft", JSON.stringify([entryA]));
    const out = await manualFtTick(env, true);
    ok("P1-14 D1-posted entry: skip already posted (dry)", out.length === 1 && out[0].skip === "already posted", JSON.stringify(out));
  }
  // (b) Prune by key: a concurrent POST adds entry B between the read and the
  // prune — the posted entry A must leave the list, B must survive it.
  {
    const env = makeEnv({});
    env._store.set("manual:ft", JSON.stringify([entryA]));
    let calls = 0;
    const origGet = env.STATE.get;
    env.STATE.get = async (k, t) => {
      if (k === "manual:ft" && t === "json") {
        calls++;
        if (calls === 1) return [entryA];
        env._store.set("manual:ft", JSON.stringify([entryA, entryB])); // concurrent POST lands
        return [entryA, entryB];
      }
      return origGet(k, t);
    };
    const out = await manualFtTick(env, false);
    const kept = JSON.parse((await origGet.call(env.STATE, "manual:ft")) || "[]");
    ok("P1-14 live run posts entry A", out.length === 1 && out[0].posted === true, JSON.stringify(out));
    ok("P1-14 prune by key: posted A gone, concurrent B kept", kept.length === 1 && kept[0].key === "fwave14b", JSON.stringify(kept));
  }
  globalThis.fetch = realFetch;
}

// ================= P1-15 — koArgPlayoff memoises only a resolved answer =================
console.log("== P1-15 koArgPlayoff memo ==");
{
  let nFetch = 0;
  globalThis.fetch = async () => { nFetch++; throw new Error("fotmob down (simulated)"); };
  const e = { home: "River Plate", away: "Boca Juniors", lgName: "Argentine Liga Profesional de Fútbol" };
  const env = makeEnv({});
  const r1 = await koArgPlayoff(env, e);
  const nAfterFirst = nFetch;
  const r2 = await koArgPlayoff(makeEnv({}), e); // fresh env: fmBundleCached memoises per env, so the retry must re-fetch (same event object — the memoise under test lives on e)
  ok("P1-15 FotMob blip: isPlayoff stays undefined (retry next tick)", e.isPlayoff === undefined && r1 === false && r2 === false, "isPlayoff=" + JSON.stringify(e.isPlayoff) + " r=" + r1 + "," + r2);
  ok("P1-15 FotMob blip: the second call re-runs the lookup, not the memo", nFetch > nAfterFirst, "nAfterFirst=" + nAfterFirst + " nFetch=" + nFetch);
  // League relax: "Argentine Liga Profesional" (no "de Fútbol") is still l1.
  nFetch = 0;
  const e2 = { home: "River Plate", away: "Boca Juniors", lgName: "Argentine Liga Profesional" };
  await koArgPlayoff(makeEnv({}), e2);
  ok("P1-15 relaxed league match: lookup attempted for the short name", nFetch === 2 && e2.isPlayoff === undefined, "nFetch=" + nFetch + " isPlayoff=" + JSON.stringify(e2.isPlayoff));
  // Non-Argentine is a RESOLVED false (guard): no fetch, memoised.
  nFetch = 0;
  const e3 = { home: "Real Madrid", away: "FC Barcelona", lgName: "Spanish LaLiga" };
  const r3 = await koArgPlayoff(env, e3);
  ok("P1-15 GUARD: non-Argentine is a resolved false, no fetch", r3 === false && e3.isPlayoff === false && nFetch === 0, "r=" + r3 + " nFetch=" + nFetch);
  globalThis.fetch = realFetch;
  ok("P1-15 no stray e.isPlayoff = false assignment survives", !SRC.includes("e.isPlayoff = false"), "found e.isPlayoff = false");
}

// ================= P1-16 — koPublish fmId + KO score =================
console.log("== P1-16 koPublish fmId + score ==");
{
  const db = new MockD1();
  const env = makeEnv({ DB: db, D1_PRIMARY: "true" });
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.buffer.com")) return bufferSent();
    throw new Error("unexpected fetch: " + url);
  };
  const ev = { id: "401234", detFm: "7001", home: "Real Madrid", away: "FC Barcelona", date: "2026-11-27T20:00:00Z", lgName: "Spanish LaLiga" };
  const r = await koPublish(env, "🔔 انطلاق المباراة: ريال مدريد 2–1 برشلونة. الدوري الإسباني", "", null, ev, "ko", "detector");
  globalThis.fetch = realFetch;
  ok("P1-16 detector KO posts (guard)", r.via && r.via.startsWith("chain:"), JSON.stringify(r));
  const row = db.fixtures[0];
  ok("P1-16 posted-fixture row carries the resolved detFm, not null", row && row.fm_id === "7001", JSON.stringify(row));
  ok("P1-16 KO row score is empty (parseScore skipped for kind ko)", row && row.score === "", JSON.stringify(row));
}

// ================= P2-17 — nbaSummaryLine undefined names =================
console.log("== P2-17 nbaSummaryLine undefined ==");
{
  const i = SRC.indexOf("function nbaSummaryLine");
  const seg = i >= 0 ? SRC.slice(i, i + 400) : "";
  ok("P2-17 nbaSummaryLine returns '' when either NBA_AR name is missing", seg.includes('if (!hAr || !aAr) return "";') || seg.includes("if (!hAr || !aAr) return ''"), seg.slice(0, 200));
  const j = SRC.indexOf("const lines = [];\n    for (const g of known) lines.push(nbaSummaryLine");
  const j2 = SRC.indexOf("for (const g of known) { const ln = nbaSummaryLine");
  ok("P2-17 nbaSummaryTick drops empty lines at the caller", j2 >= 0 && (j < 0 || j2 < j + 200), "caller loop updated");
}

// ================= P2-18 — lineupKoWatch alert cap =================
console.log("== P2-18 lineupKoWatch alert cap ==");
{
  const nowMs = Date.now();
  const koMs = nowMs - 20 * 60e3;
  const koDay = new Date(koMs).toISOString().slice(0, 10).replace(/-/g, "");
  const recs = [];
  for (let n = 1; n <= 6; n++) recs.push({ day: koDay, espnId: "31" + String(n).padStart(2, "0"), fmId: "31" + String(n).padStart(2, "0"), ko: new Date(koMs).toISOString(), home: "Real Madrid", away: "FC Barcelona", lg: "eng.1" });
  const env = makeEnv({});
  env._store.set("mcday:" + koDay, JSON.stringify(recs));
  globalThis.fetch = async () => espnResp({ leagues: [] });
  const out = await lineupKoWatch(env, true);
  globalThis.fetch = realFetch;
  const alerts = out.filter((o) => o.watch === "alert");
  ok("P2-18 six alerting records: out holds at most 5 alerts", alerts.length === 5, "alerts=" + alerts.length + " out=" + JSON.stringify(out.map((o) => o.watch)));
}

// ================= P2-19 — nbaPhase season-table staleness =================
console.log("== P2-19 nbaPhase stale table ==");
{
  // Live runs (no fetch happens on an off day): 2027-10-20 is past the table's
  // last end (20270619) -> a daily guard line; 2026-10-19 is pre-season -> none.
  const env = makeEnv({});
  const out = await nbaSummaryTick(env, { day: "20271020" });
  ok("P2-19 summary past the table: skip off (guard)", out.length === 1 && out[0].skip === "off", JSON.stringify(out));
  const guards = await drainGuards();
  ok("P2-19 summary past the table: nba_season_table_stale guard line", hasGuard(guards, "nba_season_table_stale"), JSON.stringify(guards.map((g) => g.what)));
  const env2 = makeEnv({});
  await nbaSummaryTick(env2, { day: "20261019" });
  const guards2 = await drainGuards();
  ok("P2-19 pre-season off day: NO stale line (not past the table)", !hasGuard(guards2, "nba_season_table_stale"), JSON.stringify(guards2.map((g) => g.what)));
  const env3 = makeEnv({});
  globalThis.fetch = async () => espnResp({ events: [] });
  await nbaGameTick(env3, { day: "20271021" });
  globalThis.fetch = realFetch;
  const guards3 = await drainGuards();
  ok("P2-19 gameTick past the table: stale line too", hasGuard(guards3, "nba_season_table_stale"), JSON.stringify(guards3.map((g) => g.what)));
}

// ================= P2-20 — koFetchDay empty cache =================
console.log("== P2-20 koFetchDay empty cache ==");
{
  const oneEv = { id: "700001", date: "2026-11-27T20:00:00Z", status: { type: { state: "pre", name: "STATUS_SCHEDULED" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Real Madrid" } }, { homeAway: "away", team: { displayName: "FC Barcelona" } }] }] };
  let nFetch = 0;
  globalThis.fetch = async () => { nFetch++; return espnResp({ events: nFetch === 1 ? [] : [oneEv] }); };
  const env = makeEnv({});
  const first = await koFetchDay(env, "eng.1", "20261127");
  const second = await koFetchDay(env, "eng.1", "20261127");
  globalThis.fetch = realFetch;
  ok("P2-20 empty day is NOT cached: second call re-fetches", nFetch === 2, "nFetch=" + nFetch);
  ok("P2-20 second call sees the match that arrived after the empty read", first.length === 0 && second.length === 1 && second[0].id === "700001", "first=" + JSON.stringify(first) + " second=" + JSON.stringify(second));
}

// ================= P2-21 — mcGoalKeyParts anchored regex =================
console.log("== P2-21 mcGoalKeyParts separator ==");
{
  // A team key containing a colon: the old 5-segment split read teamK as the
  // first segment and swallowed the rest into pk. The anchored regex takes
  // the whole middle as the team key (fmId/min/pk can never contain ":").
  const pColon = mcGoalKeyParts("mcgoal:123:45:team:with:colon:u1-0");
  ok("P2-21 colon in team key parses whole (anchored regex)", pColon !== null && pColon.fmId === "123" && pColon.min === "45" && pColon.teamK === "team:with:colon" && pColon.pk === "u1-0", JSON.stringify(pColon));
  const pOld = mcGoalKeyParts("mcgoal:123:45:ريال مدريد:u1-0");
  ok("P2-21 normal key parses (guard)", pOld !== null && pOld.fmId === "123" && pOld.min === "45" && pOld.teamK === "ريال مدريد" && pOld.pk === "u1-0", JSON.stringify(pOld));
  ok("P2-21 too-short key returns null (guard)", mcGoalKeyParts("mcgoal:123:45") === null, JSON.stringify(mcGoalKeyParts("mcgoal:123:45")));
  const emitted = mcGoalKey("123", { timeStr: "45'", isHome: true, player: { name: "" }, homeScore: 1, awayScore: 0 }, "Real Madrid", "FC Barcelona", 3);
  ok("P2-21 emission keeps the stable colon format (guard)", emitted === "mcgoal:123:45:ريال مدريد:u1-0", emitted);
  const pRound = mcGoalKeyParts(emitted);
  ok("P2-21 emitted key round-trips through the parser", pRound !== null && pRound.fmId === "123" && pRound.pk === "u1-0", JSON.stringify(pRound));
}

console.log(`TOTAL pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
