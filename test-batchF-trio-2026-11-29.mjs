// test-batchF-trio-2026-11-29.mjs — F-wave Batch F trio-design tests (base main c77a58f7).
// One test per trio question (design: fwave-round2/batchF-trio-comparison.md;
// Q6 re-ask: fwave-round2/batchF-q6-reask-comparison.md).
// Run: node test-batchF-trio-2026-11-29.mjs
// Every check is written to PASS on the patched worker and FAIL on the
// unpatched baseline where the defect is observable (Q5's runCtx/runReset
// exist only on the patched worker — dynamic import, checks fail without them).
import {
  mcRetractCheck, teamCanon, wrapState, guardFlush,
  fixtureTruthDecide, phantomAudit, postFixtureRecord,
  espnScorersFallback, koVerdict, verifyKoDecide,
  firstGoodImage, subCount, subReset, xurlBig,
  isArgBig, isArgPlayoffRound, argImportantMatch, koGatePass, stPlayoffKey,
  fpPlan, fpFlush, fpNote, FP,
  dayCap, capUndo,
} from "./worker.js";
// runCtx/runReset exist only on the patched worker (Batch F Q5).
const _q5ns = await import("./worker.js");
const runCtx = _q5ns.runCtx, runReset = _q5ns.runReset;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

// ---------- shared helpers ----------
// mock env (Map KV, as in test-leipzig-goal-fix-2026-11-24.mjs)
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "", limit = 1000 } = {}) => [...store.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit),
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
// Drain the module-level guard buffer into a fresh KV store and read it back
// (pattern from test-leipzig-goal-fix-2026-11-24.mjs).
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w = wrapState({ STATE, QUOTA: { idFromName: (_n) => "page", get: (_id) => ({ fetch: async () => ({ json: async () => ({ ok: true }) }) }) } });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const RealDate = globalThis.Date;
function freezeDate(ms) { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [ms])); } static now() { return ms; } }; }
function unfreezeDate() { globalThis.Date = RealDate; }
const isoIn = (min) => new Date(Date.now() + min * 60000).toISOString();
const isoAgo = (min) => new Date(Date.now() - min * 60000).toISOString();
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const DAY = ymdOf(new Date());
// FotMob details builder (pattern from test-fwave-phantom-claims-2026-11-27.mjs).
const det = (status, teams, events = []) => ({
  header: { teams: teams.map((t) => ({ name: t.name, score: t.score })), status, startDate: isoAgo(120) },
  content: { matchFacts: { events: { events } }, lineup: { lineups: [] }, stats: { Periods: { All: { stats: [] } } } },
});

// ================= Q1: nameless header holds, never retracts =================
console.log("== Q1 nameless header -> hold ==");
{
  const env = makeEnv();
  // A goal the bot already posted (Real Madrid, 5') in the per-match index.
  await env.STATE.put("mcgoalidx:5989893", JSON.stringify([[5, teamCanon("Real Madrid"), "playerx"]]));
  await readGuardLog(); // drain any earlier rows
  // FotMob header carries NO team names, scoreboard 1-0, event list EMPTY:
  // the old code defaulted to "not flipped" and proved a false retraction
  // (header 0 < 1 goal, empty list agrees) — the new code must hold.
  const nameless = det(
    { cancelled: false, started: true, finished: false, liveTime: { short: "30'", long: "", maxTime: 90 }, utcTime: isoAgo(30) },
    [{ name: "", score: 1 }, { name: "", score: 0 }],
    [],
  );
  const out = await mcRetractCheck(env, nameless, { fmId: "5989893" }, "Real Madrid", "FC Barcelona", "LaLiga", {}, true, false, 30, true, false);
  check("Q1 nameless header 1-0 vs posted 0-1 goal -> no retraction", out.length === 0, JSON.stringify(out));
  const rows = await readGuardLog();
  check("Q1 retract_hold logged (orient_unresolved)", rows.some((r) => r.what === "retract_hold" && String(r.text || "").includes("orient_unresolved")), JSON.stringify(rows.map((r) => r.what)));
}

// ================= Q2: truth_not_started = future KO only =================
console.log("== Q2 truth_not_started: future KO only ==");
// Compact MockD1: only the statements phantomAudit + postFixtureRecord +
// trustDec + truthBlockWrite touch (pattern from
// test-fwave-phantom-claims-2026-11-27.mjs, trimmed to this path).
function makeMockD1() {
  const T = { posted_fixtures: [], phantom_flags: [], guard_log: [], blocked_fixtures: [], actor_trust: [] };
  const db = {
    tables: T,
    prepare(sql) {
      return { bind(...p) { return {
        run: async () => db.exec(sql, p),
        all: async () => db.query(sql, p),
        first: async () => { const r = await db.query(sql, p); return (r.results && r.results[0]) || null; },
      }; } };
    },
    async batch(stmts) { const out = []; for (const st of stmts) out.push(await (typeof st.run === "function" ? st.run() : db.exec(st[0], st[1]))); return out; },
    exec(sql, p) {
      const s = String(sql).trim().toUpperCase();
      if (s.startsWith("INSERT OR REPLACE INTO POSTED_FIXTURES")) {
        const [fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at] = p;
        const i = T.posted_fixtures.findIndex((r) => r.fm_id === fm_id && r.day === day && r.kind === kind);
        const row = { fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at };
        if (i >= 0) T.posted_fixtures[i] = row; else T.posted_fixtures.push(row);
        return { success: true };
      }
      if (s.startsWith("INSERT INTO PHANTOM_FLAGS")) {
        const [fm_id, day, kind, post_id, reason, payload, created_at] = p;
        T.phantom_flags.push({ fm_id, day, kind, post_id, reason, payload, created_at });
        return { success: true };
      }
      if (s.startsWith("INSERT INTO GUARD_LOG")) {
        const [ts, what, text, issues] = p;
        T.guard_log.push({ ts, what, text, issues });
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
      if (s.startsWith("SELECT 1 AS ONE")) return { success: true };
      throw new Error("mockD1: unsupported exec: " + sql);
    },
    query(sql, p) {
      const s = String(sql).trim().toUpperCase();
      const out = (results) => ({ success: true, meta: {}, results });
      if (/^SELECT COUNT\(\*\) AS N FROM GUARD_LOG/.test(s)) return out([{ n: T.guard_log.length }]);
      if (s.includes("FROM BLOCKED_FIXTURES")) { const r = T.blocked_fixtures.find((x) => x.fixture_key === p[0] && x.expires_at > p[1]); return out(r ? [{ one: 1 }] : []); }
      if (s.includes("FROM ACTOR_TRUST")) { const r = T.actor_trust.find((x) => x.actor === p[0] && x.expires_at > p[1]); return out(r ? [{ score: r.score, streak: r.streak }] : []); }
      if (/^SELECT 1 AS ONE/.test(s)) return out([{ one: 1 }]);
      if (s.includes("FROM POSTED_FIXTURES")) return out(T.posted_fixtures.filter((r) => r.created_at > p[0]).sort((a, b) => b.created_at - a.created_at).slice(0, 500));
      if (s.includes("FROM GUARD_LOG")) return out([...T.guard_log].sort((a, b) => b.ts - a.ts).slice(0, p[0] || 100));
      throw new Error("mockD1: unsupported query: " + sql);
    },
  };
  return db;
}
{
  const d1 = makeMockD1();
  const env = { STATE: makeEnv().STATE, DB: d1, D1_PRIMARY: "true", ENABLED: "true", SELF_URL: "https://kahwa-goalbot.test.workers.dev", DAILY_CAP: "200", QUOTA_KEY: "test" };
  env.__d1 = d1;
  const sc = { home: "Real Madrid", away: "FC Barcelona", league: "LaLiga" };
  const teams = [{ name: "Real Madrid", score: 0 }, { name: "FC Barcelona", score: 0 }];
  const futDet = det({ cancelled: false, started: false, finished: false, utcTime: isoIn(60) }, teams);
  const staleDet = det({ cancelled: false, started: false, finished: false, utcTime: isoAgo(5) }, teams);
  const noKoDet = det({ cancelled: false, started: false, finished: false }, teams);
  // Reason codes, pure (no env).
  check("Q2 future KO -> U5-not-started:ko_future", fixtureTruthDecide(futDet, sc).why === "U5-not-started:ko_future", fixtureTruthDecide(futDet, sc).why);
  check("Q2 KO 5 min ago -> U5-not-started:stale_prekick", fixtureTruthDecide(staleDet, sc).why === "U5-not-started:stale_prekick", fixtureTruthDecide(staleDet, sc).why);
  check("Q2 no utcTime -> U5-not-started:no_ko", fixtureTruthDecide(noKoDet, sc).why === "U5-not-started:no_ko", fixtureTruthDecide(noKoDet, sc).why);
  // Three-fixture table through the real audit.
  const detById = { 401: futDet, 402: staleDet, 403: noKoDet };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matchDetails")) {
      const id = new URL(u).searchParams.get("matchId");
      const d = detById[id];
      return { ok: !!d, status: d ? 200 : 404, json: async () => d };
    }
    if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
  };
  try {
    const row = (fmId, postId) => ({ fmId, home: "Real Madrid", away: "FC Barcelona", day: DAY, league: "LaLiga", kind: "goal", score: "1-0", postId, actor: "algeria.goalbot.dev", via: "feed" });
    await postFixtureRecord(env, row("401", "fb-q2-1"));
    await postFixtureRecord(env, row("402", "fb-q2-2"));
    await postFixtureRecord(env, row("403", "fb-q2-3"));
    await readGuardLog(); // drain any earlier rows
    const out = await phantomAudit(env);
    check("Q2 audit checked 3 rows", out.checked === 3, JSON.stringify(out));
    check("Q2 exactly one flag", out.flagged === 1, JSON.stringify(out));
    check("Q2 the flag is truth_not_started on the future-KO fixture", d1.tables.phantom_flags.length === 1 && d1.tables.phantom_flags[0].reason === "truth_not_started" && String(d1.tables.phantom_flags[0].fm_id) === "401", JSON.stringify(d1.tables.phantom_flags));
    const rows = await readGuardLog();
    const skips = rows.filter((r) => r.what === "truth_not_started_skip");
    check("Q2 stale + no-KO logged as skips, never flagged", skips.length === 2 && skips.some((r) => String(r.text || "").includes("stale_prekick")) && skips.some((r) => String(r.text || "").includes("no_ko")), JSON.stringify(rows.map((r) => r.what + "::" + r.text)));
  } finally { globalThis.fetch = prevFetch; }
}

// ================= Q3: missing scoringPlay is NOT a goal =================
console.log("== Q3 scoringPlay === true ==");
{
  // ESPN router (subset of test-leipzig-goal-fix-2026-11-24.mjs).
  let espnSb = [], espnSum = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("site.api.espn.com") && u.includes("uefa.champions/scoreboard")) return { ok: true, json: async () => ({ events: espnSb }) };
    if (u.includes("site.api.espn.com") && u.includes("summary?event=")) return { ok: true, json: async () => ({ header: { competitions: [{ details: espnSum }] } }) };
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
  };
  try {
    const sc = { home: "Real Madrid", away: "PSV Eindhoven", hs: "1", as: "0", league: "UEFA Champions League" };
    espnSb = [{ id: "401915298", date: new Date().toISOString(), competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: "Real Madrid" } },
      { homeAway: "away", team: { displayName: "PSV Eindhoven" } },
    ] }] }];
    // CONTROL: scoringPlay present and true -> ESPN block.
    espnSum = [{ scoringPlay: true, clock: { displayValue: "23'" }, team: { displayName: "Real Madrid" }, participants: [{ athlete: { displayName: "Player A" } }] }];
    const fbCtl = await espnScorersFallback(makeEnv(), sc);
    check("Q3 control: scoringPlay:true -> ESPN block", !!fbCtl && !!fbCtl.blk && fbCtl.blk.includes("23'"), fbCtl ? fbCtl.blk : "null");
    // FIX: a detail WITHOUT scoringPlay is not a goal -> FotMob fallback
    // (null here: the FotMob bundle 404s in this router).
    espnSum = [{ clock: { displayValue: "23'" }, team: { displayName: "Real Madrid" }, participants: [{ athlete: { displayName: "Player A" } }] }];
    const fb = await espnScorersFallback(makeEnv(), sc);
    check("Q3 missing scoringPlay -> no ESPN block (FotMob fallback)", fb === null, fb ? JSON.stringify(fb.blk) : "null");
    // scoringPlay:false is likewise not a goal (a card in the details list).
    espnSum = [{ scoringPlay: false, clock: { displayValue: "23'" }, team: { displayName: "Real Madrid" }, participants: [{ athlete: { displayName: "Player A" } }] }];
    const fbF = await espnScorersFallback(makeEnv(), sc);
    check("Q3 scoringPlay:false -> no ESPN block", fbF === null, fbF ? JSON.stringify(fbF.blk) : "null");
  } finally { globalThis.fetch = prevFetch; }
}

// ================= Q4: suspended/abandoned -> unknown (hold) =================
console.log("== Q4 suspended/abandoned -> unknown ==");
{
  const sc = { home: "Real Madrid", away: "FC Barcelona", league: "LaLiga" };
  const teams = [{ name: "Real Madrid", score: 0 }, { name: "FC Barcelona", score: 0 }];
  const table = [
    ["live", { cancelled: false, started: true, finished: false, liveTime: { short: "65'", long: "", maxTime: 90 }, utcTime: isoAgo(65) }, "confirmed"],
    ["finished", { cancelled: false, started: true, finished: true, utcTime: isoAgo(120) }, "contradicted"],
    ["postponed", { cancelled: true, started: false, finished: false, reason: { short: "PP", longKey: "postponed" }, utcTime: isoAgo(1440) }, "contradicted"],
    ["cancelled", { cancelled: true, started: false, finished: false, reason: { short: "CANC", longKey: "cancelled" }, utcTime: isoAgo(1440) }, "contradicted"],
    ["suspended", { cancelled: false, started: true, finished: false, reason: { short: "SUSP", longKey: "suspended" }, utcTime: isoAgo(30) }, "unknown"],
    ["abandoned", { cancelled: false, started: true, finished: false, reason: { short: "ABD", longKey: "abandoned" }, utcTime: isoAgo(30) }, "unknown"],
    ["postponed-late", { cancelled: false, started: false, finished: false, utcTime: isoAgo(120) }, "unknown"],
    ["not-started", { cancelled: false, started: false, finished: false, utcTime: isoIn(60) }, "unknown"],
  ];
  for (const [name, status, want] of table) {
    const v = koVerdict(fixtureTruthDecide(det(status, teams), sc).state);
    check(`Q4 koVerdict ${name} -> ${want}`, v.v === want, JSON.stringify(v));
  }
  check("Q4 koVerdict unknown state -> unknown", koVerdict("nonsense").v === "unknown");
  // verifyKoDecide — the decision the feed loop acts on. The hold path
  // (v.v === "unknown") never writes the ko:drop: marker — only the
  // contradicted branch does — so a goal after the resumption is not lost.
  const suspDet = det({ cancelled: false, started: true, finished: false, reason: { short: "SUSP", longKey: "suspended" }, utcTime: isoAgo(30) }, [{ name: "Real Madrid", score: 1 }, { name: "FC Barcelona", score: 0 }]);
  const abanDet = det({ cancelled: false, started: true, finished: false, reason: { short: "ABD", longKey: "abandoned" }, utcTime: isoAgo(30) }, [{ name: "Real Madrid", score: 1 }, { name: "FC Barcelona", score: 0 }]);
  const postDet = det({ cancelled: true, started: false, finished: false, reason: { short: "PP", longKey: "postponed" }, utcTime: isoAgo(1440) }, teams);
  check("Q4 verifyKoDecide suspended -> unknown (U5-suspended)", JSON.stringify(verifyKoDecide(suspDet, sc)) === JSON.stringify({ v: "unknown", why: "U5-suspended" }), JSON.stringify(verifyKoDecide(suspDet, sc)));
  check("Q4 verifyKoDecide abandoned -> unknown (U5-abandoned)", JSON.stringify(verifyKoDecide(abanDet, sc)) === JSON.stringify({ v: "unknown", why: "U5-abandoned" }), JSON.stringify(verifyKoDecide(abanDet, sc)));
  check("Q4 verifyKoDecide postponed -> contradicted (control)", verifyKoDecide(postDet, sc).v === "contradicted", JSON.stringify(verifyKoDecide(postDet, sc)));
  check("Q4 verifyKoDecide null det -> unknown (U1-fotmob-down)", verifyKoDecide(null, sc).v === "unknown", JSON.stringify(verifyKoDecide(null, sc)));
}

// ================= Q5: per-invocation counters =================
console.log("== Q5 per-invocation counters ==");
{
  if (!runCtx || !runReset) {
    check("Q5 runCtx/runReset exist (patched worker only)", false, "runCtx/runReset undefined — run on the patched branch");
  } else {
    const envA = {}, envB = {};
    runReset(envA); runCtx(envA).subN = 7; // parent invocation already consumed 7
    runReset(envB); // the /?job=feed entry reset
    check("Q5 runReset gives a fresh counter per env", subCount(envB) === 0 && subCount(envA) === 7, `a=${subCount(envA)} b=${subCount(envB)}`);
    check("Q5 the two counters are different objects", runCtx(envA) !== runCtx(envB));
    check("Q5 no-arg counter (RUN_DEFAULT) untouched by env calls", subCount() === 0, String(subCount()));
    const IMG = "https://example.com/a.jpg";
    const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    let resolveGate;
    const gate = new Promise((r) => { resolveGate = r; });
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url) === IMG) return gate;
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
    };
    try {
      const p = firstGoodImage([IMG], envB); // starts, blocks on the deferred fetch
      check("Q5 parent counter never drops while the child runs", subCount(envA) === 7 && subCount(envB) === 1, `a=${subCount(envA)} b=${subCount(envB)}`);
      resolveGate({ ok: true, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, arrayBuffer: async () => JPEG.slice(0).buffer });
      const got = await p;
      check("Q5 child image resolves", got === IMG, String(got));
      check("Q5 counters after the child completes", subCount(envA) === 7 && subCount(envB) === 1, `a=${subCount(envA)} b=${subCount(envB)}`);
      subReset(envB, 44);
      check("Q5 dual-form subReset(env, n) scopes to that env", subCount(envB) === 44 && subCount(envA) === 7, `a=${subCount(envA)} b=${subCount(envB)}`);
    } finally { globalThis.fetch = prevFetch; }
  }
  // Q5 regression pin (2026-11-29 suite A/B): the first env-threading pass
  // put env in xurlBig's baseOverride slot at 10 call sites, so every
  // legacy card base became "[object Object]". The default base stays kahwa_<type>.
  const u1 = await xurlBig("table", ["l_text:hello"], undefined, undefined, {});
  check("Q5 xurlBig default base stays kahwa_table", u1.includes("/kahwa_table.jpg"), u1);
  const u2 = await xurlBig("qual", ["l_text:hello"], undefined, undefined, {});
  check("Q5 xurlBig default base stays kahwa_qual", u2.includes("/kahwa_qual.jpg"), u2);
}

// ================= Q6: Promotion Final stays under the playoff pass =================
console.log("== Q6 Promotion Final stays under the playoff pass ==");
{
  const L = "Argentine Liga Profesional de Fútbol"; // ESPN display name (LG_EN)
  const PO = "Liga Profesional - Clausura - 8th Finals"; // live FotMob name, 26 Nov 2026 (test-arg-playoff-one-big-2026-11-26.mjs)
  const cases = [
    ["Clausura - Final Phase", false],
    ["Torneo Clausura - Fase Final", false],
    ["Apertura - Final Stage", false],
    ["Clausura - Final", true],
    ["Promotion Final", true],
    ["Semi-finals", true],
    ["Clausura - 8th Finals", true],
    ["Quarter-finals", true],
    ["Final Round", true],
    ["Liga Profesional", false],
    ["Liga Profesional - Clausura", false],
    ["Final", true],
    [PO, true],
  ];
  for (const [s, want] of cases) check(`Q6 isArgPlayoffRound ${JSON.stringify(s)} -> ${want}`, isArgPlayoffRound(s) === want);
  check("Q6 Boca is big", isArgBig("Boca Juniors") === true);
  check("Q6 Rivadavia is not big", isArgBig("Independiente Rivadavia") === false);
  check("Q6 Boca-Rivadavia playoff passes on one big (feed)", argImportantMatch("Boca Juniors", "Independiente Rivadavia", PO, "feed") === true);
  check("Q6 Boca-Rivadavia KO gate passes (stage)", koGatePass({ home: "Boca Juniors", away: "Independiente Rivadavia", stage: "Clausura - 8th Finals" }, L) === "");
  check("Q6 stPlayoffKey keeps the group (8th-finals)", stPlayoffKey(PO) === "8th-finals", stPlayoffKey(PO));
  check("Q6 stPlayoffKey Promotion Final -> final", stPlayoffKey("Promotion Final") === "final", stPlayoffKey("Promotion Final"));
  check("Q6 stPlayoffKey Final Phase -> empty (stage label, not a tie)", stPlayoffKey("Clausura - Final Phase") === "", stPlayoffKey("Clausura - Final Phase"));
}

// ================= Q7: fpPlan 400-exhaustion =================
console.log("== Q7 fpPlan 400-exhaustion ==");
{
  // NOTE: under the shipped FP.maxHold=60 the planner breaks after ~1h of
  // delay, so the 400-step branch is unreachable in production — the test
  // raises maxHold (FP is exported and mutable) to exercise the branch.
  // The Ramadan window [150,630] is UNCHANGED by Batch F (decision owed at
  // FEED_PLAN flip time) and is pinned below.
  const READY = 1795864200000; // Sat 2026-11-28 11:10 UTC = 12:10 Algiers (aligned :10)
  const MEGA = Array.from({ length: 601 }, (_, k) => ({ ko: READY + 30 * k * 60000 }));
  const oldMaxHold = FP.maxHold;
  FP.maxHold = 100000;
  try {
    const d = fpPlan({ kind: "table2", ready: READY, key: "q7", lg: "esp.1", sub: "" }, { last: 0, q: [] }, { mega: MEGA, lastReel: 0, ramadan: false });
    check("Q7 forced exhaustion -> exhausted:true, due null", d.exhausted === true && d.due === null, JSON.stringify(d));
    check("Q7 exhausted reasons carry the flag", Array.isArray(d.reasons) && d.reasons.includes("exhausted"), JSON.stringify(d.reasons));
    // Through fpFlush: logged, never queued.
    const env = makeEnv({ FEED_PLAN: "shadow" });
    await env.STATE.put("fp:day:20261128", JSON.stringify({ t: new Date(READY).toISOString(), n: 0, big: false, mega: MEGA }));
    fpNote("table2", "q7-item", { ready: READY, lg: "esp.1", sub: "" });
    const log = await fpFlush(env);
    check("Q7 fpFlush logs act=exhausted, due null", Array.isArray(log) && log.length === 1 && log[0].act === "exhausted" && log[0].due === null, JSON.stringify(log));
    check("Q7 exhausted log why includes the flag", Array.isArray(log) && Array.isArray(log[0].why) && log[0].why.includes("exhausted"), JSON.stringify(log && log[0] && log[0].why));
    const S = JSON.parse((await env.STATE.get("fp:shadow")) || "{}");
    check("Q7 exhausted item is never queued for publish", !((S.v && S.v.q) || []).some((x) => x.key === "q7-item"), JSON.stringify(S.v && S.v.q));
    check("Q7 Ramadan window UNCHANGED [150,630]", JSON.stringify(FP.quietRamadan) === "[150,630]", JSON.stringify(FP.quietRamadan));
  } finally { FP.maxHold = oldMaxHold; }
}

// ================= Q8: capUndo(dayKey) + corrupt seed =================
console.log("== Q8 capUndo(dayKey) + corrupt seed ==");
{
  const env = makeEnv();
  // Freeze at 2026-11-29 23:58 UTC so the day key is pday:2026-11-29.
  freezeDate(Date.parse("2026-11-29T23:58:00Z"));
  try {
    await env.STATE.put("pday:2026-11-29", "abc"); // corrupt seed
    await readGuardLog(); // drain
    const r0 = await dayCap(env);
    check("Q8 corrupt 'abc' seed -> take returns {dayKey, n:1}", !!r0 && r0.dayKey === "pday:2026-11-29" && r0.n === 1, JSON.stringify(r0));
    check("Q8 corrupt value rewritten to clean '1'", (await env.STATE.get("pday:2026-11-29")) === "1", await env.STATE.get("pday:2026-11-29"));
    const grows = await readGuardLog();
    check("Q8 cap_corrupt logged", grows.some((l) => l.what === "cap_corrupt"), JSON.stringify(grows.map((l) => l.what)));
    const rA = await dayCap(env);
    check("Q8 second take same day -> n:2", !!rA && rA.n === 2 && rA.dayKey === "pday:2026-11-29", JSON.stringify(rA));
    // Cross midnight: undo with the DAY-1 key refunds day 1 only.
    freezeDate(Date.parse("2026-11-30T00:02:00Z"));
    await capUndo(env, rA.dayKey);
    check("Q8 midnight undo refunds day 1 (2 -> 1)", (await env.STATE.get("pday:2026-11-29")) === "1", await env.STATE.get("pday:2026-11-29"));
    check("Q8 midnight undo leaves day 2 untouched", (await env.STATE.get("pday:2026-11-30")) === null, await env.STATE.get("pday:2026-11-30"));
    const rB = await dayCap(env);
    check("Q8 first take on the new day -> n:1", !!rB && rB.dayKey === "pday:2026-11-30" && rB.n === 1, JSON.stringify(rB));
    await capUndo(env, undefined); // no dayKey = no-op, never throws
    check("Q8 capUndo with no dayKey is a no-op", (await env.STATE.get("pday:2026-11-30")) === "1", await env.STATE.get("pday:2026-11-30"));
  } finally { unfreezeDate(); }
}

console.log(`\nbatchF-trio: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
