// test-truth-audit-2026-11-26.mjs — PR D (DESIGN steps 9-10).
// Posted-fixture records + phantom audit + 30-day D1 guard retention.
// Run: node test-truth-audit-2026-11-26.mjs   (worker.js must sit next to it)
// The FotMob bundle/details are stubbed; the D1 binding is an in-memory mock.
import { postFixtureRecord, phantomAudit, d1Cleanup, koPublish, guardFlush, wrapState, truthBlockKeyPair, isBlocked, trustGet } from "./worker.js";

const ALG = "Ligue 1", CRB = "CR Belouizdad", CSC = "CS Constantine";
const dayOf = (ms) => { const d = new Date(ms); return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0"); };
const DAY = dayOf(Date.now());
const YDAY = dayOf(Date.now() - 86400000);

// ---- in-memory D1 mock (prepare/bind/run/all/first + batch) ----
function makeD1() {
  const T = { posted_fixtures: [], phantom_flags: [], guard_log: [], blocked_fixtures: [], actor_trust: [], claims: [], posted_goals: [], round_posts: [], mc_matches: [] };
  let gid = 0, pid = 0;
  const runOne = (sql, params) => {
    const s = String(sql).trim().toUpperCase();
    if (s.startsWith("INSERT OR REPLACE INTO POSTED_FIXTURES")) {
      const [fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at] = params;
      const i = T.posted_fixtures.findIndex((r) => r.fm_id === fm_id && r.day === day && r.kind === kind);
      const row = { fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at };
      if (i >= 0) T.posted_fixtures[i] = row; else T.posted_fixtures.push(row);
      return { success: true };
    }
    if (s.startsWith("INSERT INTO PHANTOM_FLAGS")) {
      const [fm_id, day, kind, post_id, reason, payload, created_at, expires_at] = params;
      // 2026-12-01 (phase2 go07-F01): the live schema declares expires_at
      // INTEGER NOT NULL with no default — enforce it here like D1 does,
      // or a missing expires_at passes silently (the old mock hid the bug).
      if (expires_at == null) throw new Error("NOT NULL constraint failed: phantom_flags.expires_at");
      T.phantom_flags.push({ id: ++pid, fm_id, day, kind, post_id, reason, payload, created_at, expires_at });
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
      const [actor, score, streak, updated_at, expires_at] = params;
      const i = T.actor_trust.findIndex((r) => r.actor === actor);
      const row = { actor, score, streak, expires_at };
      if (i >= 0) T.actor_trust[i] = row; else T.actor_trust.push(row);
      return { success: true };
    }
    if (s.startsWith("DELETE FROM GUARD_LOG WHERE TS <")) { const n = T.guard_log.length; T.guard_log = T.guard_log.filter((r) => r.ts >= params[0]); return { success: true, meta: { changes: n - T.guard_log.length } }; }
    if (s.startsWith("DELETE FROM POSTED_FIXTURES WHERE CREATED_AT <")) { const n = T.posted_fixtures.length; T.posted_fixtures = T.posted_fixtures.filter((r) => r.created_at >= params[0]); return { success: true, meta: { changes: n - T.posted_fixtures.length } }; }
    if (s.startsWith("DELETE FROM PHANTOM_FLAGS WHERE CREATED_AT <")) { const n = T.phantom_flags.length; T.phantom_flags = T.phantom_flags.filter((r) => r.created_at >= params[0]); return { success: true, meta: { changes: n - T.phantom_flags.length } }; }
    if (s.startsWith("DELETE FROM BLOCKED_FIXTURES WHERE CREATED_AT <")) { const n = T.blocked_fixtures.length; T.blocked_fixtures = T.blocked_fixtures.filter((r) => r.created_at >= params[0]); return { success: true, meta: { changes: n - T.blocked_fixtures.length } }; }
    if (s.startsWith("DELETE FROM CLAIMS WHERE KEY = ?")) { const n = T.claims.length; T.claims = T.claims.filter((r) => !(r.key === params[0] && r.expires_at <= params[1])); return { success: true, meta: { changes: n - T.claims.length } }; }
    if (s.startsWith("INSERT OR IGNORE INTO CLAIMS")) { const [key, value, created_at, expires_at] = params; const live = T.claims.find((r) => r.key === key && r.expires_at > Date.now()); if (live) return { success: true, meta: { changes: 0 } }; T.claims.push({ key, value, created_at, expires_at }); return { success: true, meta: { changes: 1 } }; }
    if (s.startsWith("DELETE FROM CLAIMS") || s.startsWith("DELETE FROM POSTED_GOALS") || s.startsWith("DELETE FROM ROUND_POSTS") || s.startsWith("DELETE FROM MC_MATCHES")) return { success: true };
    return { success: true };
  };
  const allOne = (sql, params) => {
    const s = String(sql).trim().toUpperCase();
    if (s.includes("FROM POSTED_FIXTURES")) return { results: T.posted_fixtures.filter((r) => r.created_at > params[0]).sort((a, b) => b.created_at - a.created_at).slice(0, 500) };
    if (s.includes("FROM GUARD_LOG")) return { results: [...T.guard_log].sort((a, b) => b.ts - a.ts).slice(0, params[0] || 100) };
    return { results: [] };
  };
  const firstOne = (sql, params) => {
    const s = String(sql).trim().toUpperCase();
    if (s.includes("FROM BLOCKED_FIXTURES")) { const r = T.blocked_fixtures.find((x) => x.fixture_key === params[0] && x.expires_at > params[1]); return r ? { one: 1 } : null; }
    if (s.includes("FROM ACTOR_TRUST")) { const r = T.actor_trust.find((x) => x.actor === params[0] && x.expires_at > params[1]); return r ? { score: r.score, streak: r.streak } : null; }
    return null;
  };
  return {
    tables: T,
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

// ---- FotMob stubs (bundle + details) ----
const det = (status, teams, events = []) => ({
  header: { teams: teams.map((t) => ({ name: t.name, score: t.score })), status, startDate: new Date(Date.now() - 7200000).toISOString() },
  content: { matchFacts: { events: { events } }, lineup: { lineups: [] }, stats: { Periods: { All: { stats: [] } } } },
});
const POSTPONED_DET = det({ cancelled: true, started: false, finished: false, reason: { short: "PP", longKey: "postponed" }, utcTime: new Date(Date.now() - 86400000).toISOString() }, [{ name: CRB, score: 0 }, { name: CSC, score: 0 }]);
const FINISHED_DET = det({ cancelled: false, started: true, finished: true, utcTime: new Date(Date.now() - 7200000).toISOString() }, [{ name: CRB, score: 1 }, { name: CSC, score: 1 }]);
const LIVE_DET = det({ cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "65'", long: "", maxTime: 90 }, utcTime: new Date(Date.now() - 3900000).toISOString() }, [{ name: CRB, score: 1 }, { name: CSC, score: 0 }]);
const UCL_BUNDLE = { leagues: [
  { name: "Champions League", ccode: "INT", matches: [
    { id: 6000002, home: { name: "Club Brugge" }, away: { name: "Liverpool" }, status: { started: true, finished: true, utcTime: new Date(Date.now() - 7200000).toISOString() } },
  ] },
] };
let detailsMode = "postponed"; // postponed | finished | live
let bundleMode = "alg"; // alg | ucl
const ALG_BUNDLE = { leagues: [ { name: ALG, ccode: "DZA", matches: [ { id: 5989893, home: { name: CRB }, away: { name: CSC }, status: { started: false, finished: false, utcTime: new Date(Date.now() - 86400000).toISOString() } } ] } ] };
const bundleFor = () => bundleMode === "ucl" ? UCL_BUNDLE : ALG_BUNDLE;
const detFor = () => detailsMode === "postponed" ? POSTPONED_DET : detailsMode === "finished" ? FINISHED_DET : LIVE_DET;
const detForId = (id) => String(id) === "5989893" ? detFor() : String(id) === "6000002" ? det({ cancelled: false, started: true, finished: true, utcTime: new Date(Date.now() - 7200000).toISOString() }, [{ name: "Club Brugge", score: 0 }, { name: "Liverpool", score: 3 }]) : null;

// ---- env (Map KV + mock DO + mock D1 + Buffer stub) ----
const posted = [];
function makeEnv(extra = {}) {
  const kv = new Map();
  const d1 = makeD1();
  const state = {
    get: async (k) => (kv.has(k) ? kv.get(k) : null),
    put: async (k, v, o) => { kv.set(k, v); },
    delete: async (k) => { kv.delete(k); },
    list: async () => ({ keys: [], cursor: "" }),
  };
  const env = {
    STATE: state, DB: d1, D1_PRIMARY: "true",
    ENABLED: "true", ENABLED2: "false", MAKE_WEBHOOK: "", MAKE_WEBHOOK2: "",
    SELF_URL: "https://kahwa-goalbot.test.workers.dev",
    DAILY_CAP: "200", MONTHLY_CAP: "480", QUOTA_KEY: "test",
    ...extra,
  };
  env.__d1 = d1; env.__kv = kv;
  return env;
}
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = new URL(u).searchParams.get("matchId");
    const d = detForId(id);
    return { ok: !!d, status: d ? 200 : 404, json: async () => d };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    return { ok: true, status: 200, json: async () => bundleFor() };
  }
  if (u.includes("api.buffer.com")) return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "buf1", status: "sent" } } } }) }; // GraphQL createPost, status sent (any other status triggers a 6s re-check)
  return origFetch(url, opts);
};
const readGuardLog = async () => {
  // PR C pattern: a fresh wrapState env WITHOUT a DB (d1On false) so guardFlush
  // takes the KV path and the lines land in the fresh store's guard:log.
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w = wrapState({ STATE, QUOTA: { idFromName: (_n) => "page", get: (_id) => ({ fetch: async () => ({ json: async () => ({ ok: true }) }) }) } });
  await guardFlush(w);
  const lines = JSON.parse((await w.STATE.get("guard:log")) || "[]");
  return lines.map((l) => l.what + "::" + l.text);
};

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS " + name); } else { fail++; console.log("  FAIL " + name + (extra ? " " + extra : "")); } };

// ---- D. d1Cleanup 30-day retention ----
console.log("== D. d1Cleanup 30-day retention (step 10) ==");
{
  const env = makeEnv();
  const now = Date.now(), old = now - 31 * 86400000;
  // seed an old + a recent row in each table
  env.__d1.tables.posted_fixtures.push({ fm_id: "1", day: DAY, kind: "goal", post_id: "", score: "1-0", home: "A", away: "B", league: "L", actor: "x", via: "feed", created_at: old });
  env.__d1.tables.posted_fixtures.push({ fm_id: "2", day: DAY, kind: "goal", post_id: "", score: "1-0", home: "A", away: "B", league: "L", actor: "x", via: "feed", created_at: now });
  env.__d1.tables.phantom_flags.push({ id: 1, fm_id: "1", day: DAY, kind: "goal", post_id: "", reason: "truth_postponed", payload: "{}", created_at: old });
  env.__d1.tables.phantom_flags.push({ id: 2, fm_id: "2", day: DAY, kind: "goal", post_id: "", reason: "truth_postponed", payload: "{}", created_at: now });
  env.__d1.tables.guard_log.push({ id: 1, ts: old, what: "old_line", text: "old", issues: "[]" });
  env.__d1.tables.guard_log.push({ id: 2, ts: now, what: "new_line", text: "new", issues: "[]" });
  env.__d1.tables.blocked_fixtures.push({ fixture_key: "blocked:old", reason: "postponed", actor: "", payload: "{}", created_at: old, expires_at: old + 7 * 86400000 });
  env.__d1.tables.blocked_fixtures.push({ fixture_key: "blocked:new", reason: "postponed", actor: "", payload: "{}", created_at: now, expires_at: now + 7 * 86400000 });
  await d1Cleanup(env);
  check("D1 31-day-old posted_fixtures row deleted, recent kept", env.__d1.tables.posted_fixtures.length === 1 && env.__d1.tables.posted_fixtures[0].fm_id === "2", JSON.stringify(env.__d1.tables.posted_fixtures.map((r) => r.fm_id)));
  check("D2 31-day-old phantom_flags row deleted, recent kept", env.__d1.tables.phantom_flags.length === 1 && env.__d1.tables.phantom_flags[0].id === 2);
  check("D3 31-day-old guard_log row deleted, recent kept", env.__d1.tables.guard_log.length === 1 && env.__d1.tables.guard_log[0].what === "new_line");
  check("D4 31-day-old blocked_fixtures row deleted, recent kept", env.__d1.tables.blocked_fixtures.length === 1 && env.__d1.tables.blocked_fixtures[0].fixture_key === "blocked:new");
}

// ---- A. postFixtureRecord ----
console.log("== A. postFixtureRecord (step 9) ==");
{
  const env = makeEnv();
  const ok = await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: ALG, kind: "goal", score: "1-0", postId: "", actor: "algeria.goalbot.dev", via: "feed" });
  check("A1 record writes a D1 row", ok === true && env.__d1.tables.posted_fixtures.length === 1, JSON.stringify(env.__d1.tables.posted_fixtures));
  check("A1b row carries fmId/day/kind/via", env.__d1.tables.posted_fixtures[0]?.fm_id === "5989893" && env.__d1.tables.posted_fixtures[0]?.via === "feed" && env.__d1.tables.posted_fixtures[0]?.score === "1-0");
  // idempotent: same fmId/day/kind replaces (no duplicate row)
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: ALG, kind: "goal", score: "1-0", postId: "fb1", actor: "algeria.goalbot.dev", via: "feed" });
  check("A2 same fmId/day/kind REPLACES (no duplicate)", env.__d1.tables.posted_fixtures.length === 1 && env.__d1.tables.posted_fixtures[0].post_id === "fb1");
  // no fmId -> pair key
  await postFixtureRecord(env, { fmId: null, home: CRB, away: CSC, day: DAY, league: ALG, kind: "ko", score: "", postId: "", actor: "goalbot", via: "detector" });
  const pair = env.__d1.tables.posted_fixtures.find((r) => r.kind === "ko");
  check("A3 no fmId -> pair key", pair && pair.fm_id.startsWith("pair:"), pair?.fm_id || "");
  // D1 off -> no-op, never throws
  const env2 = makeEnv({ D1_PRIMARY: "false" }); delete env2.DB;
  const ok2 = await postFixtureRecord(env2, { fmId: "1", home: CRB, away: CSC, day: DAY, league: ALG, kind: "goal", score: "1-0", postId: "", actor: "x", via: "feed" });
  check("A4 D1 off -> no-op, no throw", ok2 === false);
}

// ---- B. koPublish writes the record (mustCover/manual/detector paths) ----
console.log("== B. koPublish record (step 9, all paths) ==");
{
  // A KO via koPublish (detector) with a Buffer stub: bufferPost posts, so the record lands.
  const env = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "test", BUFFER_CHANNEL: "6b083dab8541f09ecbb01000" });
  const ev = { id: "espn:123", date: new Date().toISOString(), home: CRB, away: CSC, lgName: ALG };
  // The caption must be Arabic-only (guardText blocks Latin letters) — the record
  // itself still stores the English team names (what fmFindMatch needs).
  const res = await koPublish(env, "⚽ انطلاق المباراة — شباب بلوزداد ضد النادي الرياضي القسنطيني. الدوري الجزائري.", "", true, ev, "ko", "detector");
  check("B1 detector KO posts via the chain", res && res.via && res.via.startsWith("chain:"), JSON.stringify(res));
  const row = env.__d1.tables.posted_fixtures.find((r) => r.kind === "ko");
  check("B2 detector KO writes a posted-fixture row (via detector)", !!row && row.via === "detector" && row.home === CRB, JSON.stringify(env.__d1.tables.posted_fixtures));
  check("B3 KO row has no score", row && row.score === "");
}

// ---- C. phantomAudit ----
console.log("== C. phantomAudit (step 10) ==");
{
  // C1: a posted GOAL for a POSTPONED fixture -> flagged (phantom_flagged WITH the post id, blocklisted, trust -25).
  detailsMode = "postponed"; bundleMode = "alg";
  const env = makeEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: ALG, kind: "goal", score: "1-0", postId: "fb-post-1", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  check("C1 postponed fixture goal: audit flags 1", out.flagged === 1 && out.checked === 1, JSON.stringify(out));
  check("C1b phantom_flags row (reason truth_postponed)", env.__d1.tables.phantom_flags.length === 1 && env.__d1.tables.phantom_flags[0].reason === "truth_postponed" && env.__d1.tables.phantom_flags[0].post_id === "fb-post-1", JSON.stringify(env.__d1.tables.phantom_flags));
  // 2026-12-01 (phase2 go07-F01): the row's expires_at must be created_at + 30d.
  check("C1b2 phantom_flags expires_at = created_at + 30d", (() => { const r = env.__d1.tables.phantom_flags[0]; return !!r && Math.abs(r.expires_at - (r.created_at + 30 * 86400e3)) < 5000; })(), JSON.stringify(env.__d1.tables.phantom_flags[0] || null));
  const gl1 = await readGuardLog();
  check("C1c guard log phantom_flagged WITH the post id", gl1.some((l) => l.startsWith("phantom_flagged") && l.includes("fb-post-1")), JSON.stringify(gl1.filter((l) => l.includes("phantom"))));
  const blocked = await isBlocked(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY });
  check("C1d fixture blocklisted by the audit", blocked === true);
  const tr = await trustGet(env, "algeria.goalbot.dev");
  check("C1e actor trust decremented 100 -> 75", tr.score === 75, JSON.stringify(tr));
}
{
  // C2: a posted FT for a FINISHED fixture with the CORRECT score -> no flag.
  detailsMode = "finished"; bundleMode = "alg";
  const env = makeEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: ALG, kind: "ft", score: "1-1", postId: "fb-post-2", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  check("C2 finished fixture, correct score: no flag", out.flagged === 0 && out.checked === 1, JSON.stringify(out));
  check("C2b no phantom_flags row", env.__d1.tables.phantom_flags.length === 0);
}
{
  // C3: a posted FT for a FINISHED fixture with the WRONG score -> flagged (truth_score_mismatch).
  detailsMode = "finished"; bundleMode = "alg";
  const env = makeEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: ALG, kind: "ft", score: "2-1", postId: "fb-post-3", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  check("C3 finished fixture, wrong score: flagged", out.flagged === 1, JSON.stringify(out));
  check("C3b reason truth_score_mismatch", env.__d1.tables.phantom_flags[0]?.reason === "truth_score_mismatch", env.__d1.tables.phantom_flags[0]?.reason || "");
}
{
  // C4: a posted FT while the match is still LIVE -> flagged (truth_not_finished_yet, the F4 race).
  detailsMode = "live"; bundleMode = "alg";
  const env = makeEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: ALG, kind: "ft", score: "1-0", postId: "fb-post-4", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  check("C4 FT while live: flagged", out.flagged === 1, JSON.stringify(out));
  check("C4b reason truth_not_finished_yet", env.__d1.tables.phantom_flags[0]?.reason === "truth_not_finished_yet", env.__d1.tables.phantom_flags[0]?.reason || "");
}
{
  // C5: a posted goal for a fixture that is ABSENT from FotMob -> flagged (truth_absent).
  detailsMode = "postponed"; bundleMode = "alg";
  const env = makeEnv();
  await postFixtureRecord(env, { fmId: "9999999", home: "Ghost FC", away: "Phantom SC", day: DAY, league: ALG, kind: "goal", score: "1-0", postId: "fb-post-5", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  check("C5 absent fixture: flagged", out.flagged === 1, JSON.stringify(out));
  check("C5b reason truth_absent", env.__d1.tables.phantom_flags[0]?.reason === "truth_absent", env.__d1.tables.phantom_flags[0]?.reason || "");
}
{
  // C6: a posted GOAL for a LIVE fixture -> no flag (a goal during a live match is normal).
  detailsMode = "live"; bundleMode = "alg";
  const env = makeEnv();
  await postFixtureRecord(env, { fmId: "5989893", home: CRB, away: CSC, day: DAY, league: ALG, kind: "goal", score: "1-0", postId: "fb-post-6", actor: "algeria.goalbot.dev", via: "feed" });
  const out = await phantomAudit(env);
  check("C6 live fixture goal: no flag", out.flagged === 0 && out.checked === 1, JSON.stringify(out));
}
{
  // C7: coverage — a FINISHED UCL match with no FT row and no ft_skipped marker -> ft_missing.
  detailsMode = "finished"; bundleMode = "ucl";
  const env = makeEnv();
  const out = await phantomAudit(env);
  const gl = await readGuardLog();
  check("C7 finished UCL match, no FT row: ft_missing logged", gl.some((l) => l.startsWith("ft_missing") && l.includes("Club Brugge")), JSON.stringify(gl.filter((l) => l.includes("ft_missing"))));
  // ... and with an FT row present, no ft_missing.
  const env2 = makeEnv();
  await postFixtureRecord(env2, { fmId: "6000002", home: "Club Brugge", away: "Liverpool", day: DAY, league: "Champions League", kind: "ft", score: "0-3", postId: "fb-post-7", actor: "goalbot", via: "mustcover" });
  await phantomAudit(env2);
  const gl2 = await readGuardLog();
  check("C7b finished UCL match WITH an FT row: no ft_missing", !gl2.some((l) => l.startsWith("ft_missing")), JSON.stringify(gl2.filter((l) => l.includes("ft_missing"))));
}

// ---- E. source-level ----
console.log("== E. source-level ==");
{
  const fs = await import("node:fs");
  const w = fs.readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("E1 run__0 records the posted fixture after a successful feed post", w.includes("postFixtureRecord(env, { fmId: kind === \"goal\" ? goalMid"));
  check("E2 koPublish takes (kind, via) and records", w.includes("async function koPublish(env, ar, image, top, ev, kind = \"ko\", via = \"detector\")"));
  check("E3 kickoffTick passes (\"ko\", \"detector\")", w.includes("koPublish(env, ar, image, top, e, \"ko\", \"detector\")"));
  check("E4 mcPublish passes its kind + manual/mustcover", w.includes("koPublish(env, ar, image, top, ev, kind, ev && String(ev.id || \"\").startsWith(\"manual:\") ? \"manual\" : \"mustcover\")"));
  check("E5 06:00 tick chains phantomAudit after mappingHealthTick", (() => { const seg = w.slice(w.indexOf('if (c === "0 6 * * *"'), w.indexOf('if (c === "0 6 * * *"') + 1500); return seg.indexOf("fixturesRun(env)") !== -1 && seg.indexOf("fixturesRun(env)") < seg.indexOf("mappingHealthTick(env)") && seg.indexOf("mappingHealthTick(env)") < seg.indexOf("phantomAudit(env)"); })()); // 2026-11-27 (P2-3): each 06:00 step is now in its own try/catch (audit order) — the bare chained string is gone, but the order fixtures -> mapping -> phantom is preserved, and each step still runs even if the previous throws
  check("E6 d1Cleanup deletes 30-day-old guard_log / posted_fixtures / phantom_flags AND keeps the newest-20000 cap (P1-23: the 500 cap held ~4–5h on a UCL night, so the 30-day retention was a fiction)", w.includes("DELETE FROM guard_log WHERE ts < ?") && w.includes("DELETE FROM posted_fixtures WHERE created_at < ?") && w.includes("DELETE FROM phantom_flags WHERE created_at < ?") && w.includes("GUARD_LOG_KEEP_ROWS = 20000") && w.includes("DELETE FROM guard_log WHERE id NOT IN (SELECT id FROM guard_log ORDER BY ts DESC LIMIT \" + GUARD_LOG_KEEP_ROWS + \")"));
  check("E7 the audit never deletes or re-posts (no DELETE/bufferPost inside phantomAudit)", (() => { const i = w.indexOf("async function phantomAudit"); const j = w.indexOf("// ===== API-Football", i); const body = w.slice(i, j); return !body.includes("bufferPost") && !body.includes("DELETE FROM posted_fixtures") && body.includes("phantom_flagged"); })());
  check("E8 postFixtureRecord + phantomAudit are exported", w.includes("postFixtureRecord, phantomAudit,"));
}

console.log(`\ntruth-audit: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
