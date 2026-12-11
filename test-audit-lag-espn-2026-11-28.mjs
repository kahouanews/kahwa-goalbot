// test-audit-lag-espn-2026-11-28.mjs — LAG deep research (28 Nov 2026):
// the residual 10–17 min lags, #68's proven coverage gap (kahwa-goalbot).
//
// GAP (proven in code, G1-LAG-REPORT.md §4): espnFinalCheck() — the E4
// rescue for a stale-FotMob postponed-late HOLD — starts with
// ESPN_FALLBACK_LG(sc.league) and returns false when the mapping is empty.
// The mapping covered only eng.1/esp.1/ita.1/ger.1/fra.1, UCL/UEL, CAF,
// AFC CL Elite, AFCON, Nations League, World Cup qualifiers. "Saudi Pro
// League" / "Brazilian Serie A" / "Argentine Liga Profesional de Fútbol"
// all mapped to "" — so if Ittihad–Neom's FT (27 Nov, 10–17 min late)
// hit the HOLD, #68 could not rescue it. Same for every Brazil/Argentina
// FT. Egypt and Algeria stay unmapped (see below).
//
// FIX (this file proves it): extend ESPN_FALLBACK_LG with
//   "Brazilian Serie A" -> "bra.1"
//   "Argentine Liga Profesional de Fútbol" -> "arg.1"
//   "Saudi Pro League" -> "ksa.1"   (NOT "sau.1": ESPN's own league slug
//     for the Saudi Pro League is ksa.1 — espn.com scoreboard pages use
//     /league/KSA.1; the worker's internal key "sau.1" is not ESPN's slug,
//     which is why "Saudi has no ESPN scoreboard" was believed. The API
//     shares the site's league taxonomy — eng.1/esp.1/bra.1/arg.1 are the
//     same slugs on site and API, and koFetchDay already fetches the bra.1
//     and arg.1 scoreboards from site.api.espn.com every tick.)
// Evidence grades: bra.1/arg.1 PROVEN in-worker (koFetchDay fetches those
// scoreboards every tick for kickoff detection; crest comment 2026-11-20:
// "ESPN works for them (probed 200)"). ksa.1: ESPN-site-verified slug;
// the API response itself is not directly fetchable from this workspace
// (site.api.espn.com is policy-blocked for the browser tool) — but the
// code is fail-closed, so a wrong slug degrades to today's behaviour
// (fetch 404 -> false -> hold). Egypt/Algeria: NO ESPN league page found
// (Egypt wiring comment "ESPN dead" stands) — deliberately NOT mapped;
// section G pins that Egypt still holds without an ESPN fetch.
//
// SCOPE: the mapping also feeds verifyEspnGoal / espnPressMinute /
// espnScorersFallback / espnStatsFor. All are confirm/additive/fail-closed
// consumers (verifyEspnGoal can only CONFIRM or return unknown, never
// drop; scorers fall back to FotMob on any ESPN miss; stats return null).
// No consumer can newly drop, contradict, or misattribute on a mapping
// miss — so the extension cannot post a phantom or drop a real post.
//
// PROOFS in this file:
//   (A) espnFinalCheck unit: post+match -> true for Saudi (ksa.1),
//       Brazil (bra.1), Argentina (arg.1); swapped orientation -> true;
//       mismatch / pre / nomatch / down -> false; Egypt + Algeria ->
//       false with ZERO ESPN fetches; England still true (regression pin).
//   (B) fmBundleFinished unit for the three new leagues.
//   (C–E) mustCoverTick end-to-end replays of the 27 Nov shape:
//       bundle-finished + stale det (final score in header, started=false)
//       + ESPN post + matching score -> the FT POSTS (Ittihad–Neom 1-0,
//       Fluminense–Cruzeiro 0-1, Boca–River 2-1), with the guard line
//       truth_postponed-late-espn, mcft: marker set, exactly 1 post, and
//       the fetch log proving the worker requested ksa.1/bra.1/arg.1
//       (never sau.1). The 45 s scorer-retry sleep still fires once
//       (<3 FTs queued) — no scorer-quality trade.
//   (F) Saudi mismatch -> hold, no post, no block.
//   (G) Egypt end-to-end: still holds with ZERO ESPN fetches (gap left
//       open deliberately; API-Football corroboration is the separate
//       follow-up track, NOT built here).
//
// Harness: copied from test-audit-e4-espn-corroboration-2026-11-27.mjs
// (Map KV, mock DO, Buffer + Cloudinary stubs). setTimeout is patched to
// resolve at once and record its delays, so the 45 s retries cost no wall
// time; the DELAY VALUES are the assertion.
// Run: node test-audit-lag-espn-2026-11-28.mjs
import { mustCoverTick, guardFlush, wrapState, isBlocked, espnFinalCheck, fmBundleFinished } from "./worker.js";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdOf = (ms) => ymd(new Date(ms));
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const TODAY = ymd(new Date());
const KO_ISO = new Date(Date.now() - 2 * 3600 * 1000).toISOString(); // KO 2h ago (inside the 5h FT window)

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const summary = () => { console.log(`\naudit-lag-espn: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

// ---------- setTimeout patch: record delays, resolve at once ----------
const realSetTimeout = globalThis.setTimeout;
let sleepDelays = [];
globalThis.setTimeout = (fn, ms, ...args) => { sleepDelays.push(ms); return realSetTimeout(() => fn(...args), 0); };

// ---------- harness (Map KV, mock DO) ----------
function makeEnv(vars = {}, sharedStore) {
  const store = sharedStore || new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const posted = []; // captured Buffer post texts, in order
const seedMcDayEmpty = async (env) => {
  await env.STATE.put("mcday:" + ymdOf(Date.now()), JSON.stringify([]));
  await env.STATE.put("mcday:" + ymdOf(Date.now() - 86400000), JSON.stringify([]));
};

// ---------- canned FotMob matchDetails ----------
const det = (home, away, hs, as, status, events) => ({
  header: { status, teams: [{ name: home, score: hs }, { name: away, score: as }] },
  general: { matchTimeUTCDate: KO_ISO },
  content: { matchFacts: { events: { events: events || [] } } },
});
const STALE = { cancelled: false, started: false, finished: false, utcTime: KO_ISO };
const LAG_SCORES = { // fmId -> [home, away, hs, as] (27 Nov 2026, verified live)
  6113001: ["Al Ittihad", "Neom SC", 1, 0], // Saudi Pro League, Ittihad 1-0 Neom (27 Nov 17:30 UTC)
  5103724: ["Fluminense", "Cruzeiro", 0, 1], // Brazilian Serie A, real FotMob id (G1 report)
  6113002: ["Boca Juniors", "River Plate", 2, 1], // Argentine Liga Profesional (synthetic score)
  6113003: ["Al Ahly", "Zamalek", 1, 1], // Egyptian Premier League (synthetic; both EgyBig)
};
const detFor = (fmId) => {
  const s = LAG_SCORES[fmId];
  if (!s) return det("Unknown", "Unknown", 0, 0, STALE, []);
  return det(s[0], s[1], s[2], s[3], STALE, []);
};

// ---------- canned FotMob day bundles ----------
const bundleMatch = (fmId, finished, lgName, ccode) => {
  const s = LAG_SCORES[fmId];
  return { id: fmId, home: { name: s[0] }, away: { name: s[1] }, status: { started: finished, finished, cancelled: false, utcTime: KO_ISO } };
};
const BUNDLES = {
  "lag-sau": { leagues: [{ name: "Saudi Pro League", ccode: "KSA", matches: [bundleMatch(6113001, true)] }] },
  "lag-bra": { leagues: [{ name: "Série A", ccode: "BRA", matches: [bundleMatch(5103724, true)] }] },
  "lag-arg": { leagues: [{ name: "Liga Profesional", ccode: "ARG", matches: [bundleMatch(6113002, true)] }] },
  "lag-egy": { leagues: [{ name: "Premier League", ccode: "EGY", matches: [bundleMatch(6113003, true)] }] },
  "lag-nofin": { leagues: [{ name: "Saudi Pro League", ccode: "KSA", matches: [bundleMatch(6113001, false)] }] },
};
const bundleFor = (date) => (date === TODAY ? (BUNDLES[bundleMode] || { leagues: [] }) : { leagues: [] });

// ---------- canned ESPN scoreboards (routed by league slug in the URL) ----------
const espnEvent = (home, away, hs, as, state = "post", name = "STATUS_FULL_TIME") => ({
  id: "espn-" + home + "-" + away, date: KO_ISO, status: { type: { state, name }, completed: state === "post", displayClock: "90'+3'" },
  competitions: [{ competitors: [
    { homeAway: "home", score: hs === null ? undefined : String(hs), team: { displayName: home } },
    { homeAway: "away", score: as === null ? undefined : String(as), team: { displayName: away } },
  ] }],
});
const ESPN_BY_SLUG = {
  "ksa.1": [espnEvent("Al Ittihad", "Neom SC", 1, 0)],
  "bra.1": [espnEvent("Fluminense", "Cruzeiro", 0, 1)],
  "arg.1": [espnEvent("Boca Juniors", "River Plate", 2, 1)],
  "eng.1": [espnEvent("Arsenal", "Chelsea", 2, 0)],
};
const ESPN_MODES = {
  "post-match": ESPN_BY_SLUG,
  "post-mismatch": { "ksa.1": [espnEvent("Al Ittihad", "Neom SC", 2, 0)] },
  "post-swapped": { "ksa.1": [espnEvent("Neom SC", "Al Ittihad", 0, 1)] },
  "pre-postponed": { "ksa.1": [espnEvent("Al Ittihad", "Neom SC", null, null, "pre", "STATUS_POSTPONED")] },
  "nomatch": { "ksa.1": [espnEvent("Al Hilal", "Al Nassr", 2, 1)] },
  "none": {},
};
let espnScoreboardFetches = 0;
let espnFetchesBySlug = {};
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) {
    const m = u.match(/matchId=(\d+)/);
    return { ok: true, json: async () => detFor(m ? +m[1] : 0) };
  }
  if (u.includes("matches?date=")) {
    const m = u.match(/date=(\d+)/);
    return { ok: true, json: async () => bundleFor(m ? m[1] : "") };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard?dates=")) {
    espnScoreboardFetches++;
    const sm = u.match(/soccer\/([^/]+)\/scoreboard/);
    const slug = sm ? sm[1] : "?";
    espnFetchesBySlug[slug] = (espnFetchesBySlug[slug] || 0) + 1;
    if (espnMode === "down") throw new Error("espn down");
    const m = u.match(/dates=(\d+)/);
    const boards = ESPN_MODES[espnMode] || {};
    const evs = (m && m[1] === TODAY) ? (boards[slug] || []) : [];
    return { ok: true, json: async () => ({ events: evs }) };
  }
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) return { ok: true, json: async () => ({ feed: [] }) };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
let bundleMode = "lag-sau", espnMode = "post-match";
const resetCounters = () => { sleepDelays = []; espnScoreboardFetches = 0; espnFetchesBySlug = {}; };

// ---------- (A) espnFinalCheck unit: the three new leagues ----------
console.log("== A. espnFinalCheck (unit) — new leagues ==");
{
  espnMode = "post-match";
  const env = makeEnv(BASE_ENV);
  resetCounters();
  checkBool("A1 Saudi post + matching score (Ittihad 1-0 Neom) -> true",
    await espnFinalCheck(env, { home: "Al Ittihad", away: "Neom SC", league: "Saudi Pro League" }, "1", "0", TODAY) === true);
  checkBool("A1b worker requested ksa.1 (ESPN's slug), never sau.1",
    (espnFetchesBySlug["ksa.1"] || 0) >= 1 && (espnFetchesBySlug["sau.1"] || 0) === 0, JSON.stringify(espnFetchesBySlug));
  checkBool("A2 Brazil post + matching score (Fluminense 0-1 Cruzeiro) -> true",
    await espnFinalCheck(env, { home: "Fluminense", away: "Cruzeiro", league: "Brazilian Serie A" }, "0", "1", TODAY) === true);
  checkBool("A3 Argentina post + matching score (Boca 2-1 River) -> true",
    await espnFinalCheck(env, { home: "Boca Juniors", away: "River Plate", league: "Argentine Liga Profesional de Fútbol" }, "2", "1", TODAY) === true);
  checkBool("A4 England still true (Premier League regression pin)",
    await espnFinalCheck(env, { home: "Arsenal", away: "Chelsea", league: "Premier League" }, "2", "0", TODAY) === true);
}
{
  espnMode = "post-swapped";
  const env = makeEnv(BASE_ENV);
  checkBool("A5 Saudi swapped home/away listing (home=Neom 0, away=Ittihad 1) -> true (orientation follows homeAway)",
    await espnFinalCheck(env, { home: "Al Ittihad", away: "Neom SC", league: "Saudi Pro League" }, "1", "0", TODAY) === true);
}
{
  espnMode = "post-mismatch";
  const env = makeEnv(BASE_ENV);
  checkBool("A6 Saudi post + score mismatch (ESPN 2-0 vs det 1-0) -> false",
    await espnFinalCheck(env, { home: "Al Ittihad", away: "Neom SC", league: "Saudi Pro League" }, "1", "0", TODAY) === false);
}
{
  espnMode = "pre-postponed";
  const env = makeEnv(BASE_ENV);
  checkBool("A7 Saudi ESPN pre / STATUS_POSTPONED (never post) -> false",
    await espnFinalCheck(env, { home: "Al Ittihad", away: "Neom SC", league: "Saudi Pro League" }, "1", "0", TODAY) === false);
}
{
  espnMode = "nomatch";
  const env = makeEnv(BASE_ENV);
  checkBool("A8 Saudi no such match on the scoreboard -> false",
    await espnFinalCheck(env, { home: "Al Ittihad", away: "Neom SC", league: "Saudi Pro League" }, "1", "0", TODAY) === false);
}
{
  espnMode = "down";
  const env = makeEnv(BASE_ENV);
  checkBool("A9 Saudi ESPN down (fetch throws) -> false, never throws",
    await espnFinalCheck(env, { home: "Al Ittihad", away: "Neom SC", league: "Saudi Pro League" }, "1", "0", TODAY) === false);
}
{
  espnMode = "post-match";
  const env = makeEnv(BASE_ENV);
  resetCounters();
  checkBool("A10 Egypt (no ESPN league) -> false",
    await espnFinalCheck(env, { home: "Al Ahly", away: "Zamalek", league: "Egyptian Premier League" }, "1", "1", TODAY) === false);
  checkBool("A10b Egypt: ZERO ESPN scoreboard fetches (mapping returns before any fetch)",
    espnScoreboardFetches === 0, "fetches=" + espnScoreboardFetches);
  checkBool("A11 Algeria (no ESPN league) -> false",
    await espnFinalCheck(env, { home: "CR Belouizdad", away: "MC Alger", league: "Algerian Ligue 1" }, "1", "0", TODAY) === false);
  checkBool("A11b Algeria: ZERO ESPN scoreboard fetches",
    espnScoreboardFetches === 0, "fetches=" + espnScoreboardFetches);
  checkBool("A12 non-numeric det score -> false",
    await espnFinalCheck(env, { home: "Al Ittihad", away: "Neom SC", league: "Saudi Pro League" }, "x", "0", TODAY) === false);
}

// ---------- (B) fmBundleFinished unit for the new leagues ----------
console.log("== B. fmBundleFinished (unit) — new leagues ==");
{
  bundleMode = "lag-sau";
  const env = makeEnv(BASE_ENV);
  checkBool("B1 bundle lists Ittihad–Neom finished -> true", await fmBundleFinished(env, 6113001, [TODAY]) === true);
}
{
  bundleMode = "lag-bra";
  const env = makeEnv(BASE_ENV);
  checkBool("B2 bundle lists Fluminense–Cruzeiro finished -> true", await fmBundleFinished(env, 5103724, [TODAY]) === true);
}
{
  bundleMode = "lag-arg";
  const env = makeEnv(BASE_ENV);
  checkBool("B3 bundle lists Boca–River finished -> true", await fmBundleFinished(env, 6113002, [TODAY]) === true);
}
{
  bundleMode = "lag-nofin";
  const env = makeEnv(BASE_ENV);
  checkBool("B4 bundle lists Ittihad–Neom NOT finished -> false", await fmBundleFinished(env, 6113001, [TODAY]) === false);
}

// ---------- (C) mustCoverTick end-to-end: THE 27 NOV SAUDI CASE ----------
console.log("== C. mustCoverTick end-to-end (27 Nov: Ittihad–Neom FT lands via ksa.1) ==");
{
  bundleMode = "lag-sau"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env); // NO lineup seed — the record comes from the finished-records sweep
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env, false); // BL-04D E10 Q3: scorer_defer first tick
  checkBool("Q3 first tick defers the FT (scorer_defer, no sleep)", out1.some((o) => o.skip === "scorer_defer"), JSON.stringify(out1.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  const out = await mustCoverTick(env, false);
  const ft = out.find((o) => o.kind === "ft" && String(o.fmId) === "6113001");
  checkBool("C1 Ittihad–Neom FT posts via ESPN corroboration (stale det, bundle finished)", ft && ft.posted === true, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("C2 exactly 1 post went out (the FT, nothing else)", posted.length - mark0 === 1, JSON.stringify(posted.map((t) => t.slice(0, 60))));
  checkBool("C3 FT text names Ittihad (الاتحاد) as the winner", posted.some((t) => t.includes("الاتحاد")), JSON.stringify(posted.map((t) => t.slice(0, 80))));
  checkBool("C4 mcft: marker set (no re-post next tick)", (await env.STATE.get("mcft:6113001")) === "1");
  checkBool("C5 NO block written for the fixture", !(await isBlocked(env, { fmId: 6113001, home: "Al Ittihad", away: "Neom SC", day: TODAY })));
  const g = await readGuardLog();
  checkBool("C6 guard log records truth_postponed-late-espn x2 (both ticks, the override is visible)", g.filter((x) => x.what === "truth_postponed-late-espn").length === 2, JSON.stringify(g.map((x) => x.what)));
  checkBool("C7 no truth_postponed-late hold logged", !g.some((x) => x.what === "truth_postponed-late"), JSON.stringify(g.map((x) => x.what)));
  checkBool("C8 worker fetched the ksa.1 scoreboard (never sau.1)", (espnFetchesBySlug["ksa.1"] || 0) >= 1 && (espnFetchesBySlug["sau.1"] || 0) === 0, JSON.stringify(espnFetchesBySlug));
  checkBool("C9 BL-04D E10 Q3: ZERO 45000 sleeps (defer/requeue instead)", !sleepDelays.includes(45000), JSON.stringify(sleepDelays));
}

// ---------- (D) mustCoverTick end-to-end: BRAZIL ----------
console.log("== D. mustCoverTick end-to-end (Fluminense–Cruzeiro FT lands via bra.1) ==");
{
  bundleMode = "lag-bra"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env, false); // BL-04D E10 Q3: scorer_defer first tick
  checkBool("Q3 first tick defers the FT (scorer_defer, no sleep)", out1.some((o) => o.skip === "scorer_defer"), JSON.stringify(out1.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  const out = await mustCoverTick(env, false);
  const ft = out.find((o) => o.kind === "ft" && String(o.fmId) === "5103724");
  checkBool("D1 Fluminense–Cruzeiro FT posts via ESPN corroboration", ft && ft.posted === true, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("D2 exactly 1 post went out", posted.length - mark0 === 1, JSON.stringify(posted.map((t) => t.slice(0, 60))));
  checkBool("D3 mcft: marker set", (await env.STATE.get("mcft:5103724")) === "1");
  checkBool("D4 NO block written", !(await isBlocked(env, { fmId: 5103724, home: "Fluminense", away: "Cruzeiro", day: TODAY })));
  const g = await readGuardLog();
  checkBool("D5 guard log records truth_postponed-late-espn x2 (both ticks)", g.filter((x) => x.what === "truth_postponed-late-espn").length === 2, JSON.stringify(g.map((x) => x.what)));
  checkBool("D6 worker fetched the bra.1 scoreboard", (espnFetchesBySlug["bra.1"] || 0) >= 1, JSON.stringify(espnFetchesBySlug));
}

// ---------- (E) mustCoverTick end-to-end: ARGENTINA ----------
console.log("== E. mustCoverTick end-to-end (Boca–River FT lands via arg.1) ==");
{
  bundleMode = "lag-arg"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env, false); // BL-04D E10 Q3: scorer_defer first tick
  checkBool("Q3 first tick defers the FT (scorer_defer, no sleep)", out1.some((o) => o.skip === "scorer_defer"), JSON.stringify(out1.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  const out = await mustCoverTick(env, false);
  const ft = out.find((o) => o.kind === "ft" && String(o.fmId) === "6113002");
  checkBool("E1 Boca–River FT posts via ESPN corroboration", ft && ft.posted === true, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("E2 exactly 1 post went out", posted.length - mark0 === 1, JSON.stringify(posted.map((t) => t.slice(0, 60))));
  checkBool("E3 mcft: marker set", (await env.STATE.get("mcft:6113002")) === "1");
  checkBool("E4 NO block written", !(await isBlocked(env, { fmId: 6113002, home: "Boca Juniors", away: "River Plate", day: TODAY })));
  const g = await readGuardLog();
  checkBool("E5 guard log records truth_postponed-late-espn x2 (both ticks)", g.filter((x) => x.what === "truth_postponed-late-espn").length === 2, JSON.stringify(g.map((x) => x.what)));
  checkBool("E6 worker fetched the arg.1 scoreboard", (espnFetchesBySlug["arg.1"] || 0) >= 1, JSON.stringify(espnFetchesBySlug));
}

// ---------- (F) Saudi mismatch -> hold ----------
console.log("== F. Saudi ESPN score mismatch -> hold ==");
{
  bundleMode = "lag-sau"; espnMode = "post-mismatch";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("F1 mismatch (ESPN 2-0 vs det 1-0): NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("F2 record holds with skip truth_postponed-late", out.some((o) => String(o.fmId) === "6113001" && o.skip === "truth_postponed-late"), JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("F3 NO block written", !(await isBlocked(env, { fmId: 6113001, home: "Al Ittihad", away: "Neom SC", day: TODAY })));
}

// ---------- (G) Egypt still holds, ZERO ESPN fetches (gap left open) ----------
console.log("== G. Egypt end-to-end: still holds, no ESPN fetch (documented gap) ==");
{
  bundleMode = "lag-egy"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("G1 Egypt (Al Ahly–Zamalek): NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("G2 record holds with skip truth_postponed-late", out.some((o) => String(o.fmId) === "6113003" && o.skip === "truth_postponed-late"), JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("G3 ZERO ESPN scoreboard fetches (no mapping for Egypt)", espnScoreboardFetches === 0, "fetches=" + espnScoreboardFetches);
  checkBool("G4 NO block written", !(await isBlocked(env, { fmId: 6113003, home: "Al Ahly", away: "Zamalek", day: TODAY })));
}

globalThis.setTimeout = realSetTimeout; // restore (hygiene; the process exits next)
summary();
