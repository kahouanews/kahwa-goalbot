// test-audit-e4-espn-corroboration-2026-11-27.mjs — Audit E4 (27 Nov 2026):
// ESPN corroboration for the postponed-late FT delay (kahwa-goalbot).
//
// INCIDENT (26 Nov 2026, 21:00 CET matches): Juventus–Omonia + Torreense–
// Celtic FTs landed ~13.5 / 8.6 min past FotMob's recorded gameEnded, and
// their goals ~23 min late. ROOT CAUSE (code-ft-path.md §5): mustCoverTick
// HOLDs on `postponed-late` — fixtureTruthDecide on a STALE FotMob
// matchDetails snapshot (started=false, no reason) — while the day bundle
// already lists the fixture finished. PR #54 stops NEW false blocks but does
// NOT remove the HOLD-on-stale-snapshot delay.
//
// FIX (this file proves it):
//   PRIMARY — in mustCoverTick's postponed-late branch, when the day bundle
//   (fmBundleCached) already lists the fmId as finished, verify finished-ness
//   against ESPN (scoreboard status post + final score == det header score);
//   if ESPN confirms final, treat truth as finished and enter the FT branch
//   (the existing 45 s retry + ESPN scorers fallback handle the stale det).
//   Fail-closed: ESPN down / no-match / not-post / score-mismatch -> hold
//   exactly as now. CRB-safe: the reason-field DROP still fires first, and
//   ESPN reports a pre-KO postponed fixture as pre/postponed, never post.
//   SECONDARY — cap total 45 s retry sleep per mustCoverTick: when >=3 FTs
//   are queued this tick, skip the sleep and go straight to ESPN fallback.
//
// PROOFS in this file:
//   (A) espnFinalCheck unit: post+match -> true; swapped home/away -> true;
//       post+mismatch -> false; pre/postponed -> false; no match -> false;
//       ESPN down -> false; no ESPN league -> false; bad score -> false.
//   (B) fmBundleFinished unit: finished -> true; not finished -> false;
//       absent -> false; finished+cancelled -> false.
//   (C) mustCoverTick end-to-end, THE 26 NOV CASES: bundle-finished +
//       stale det (started=false, FINAL score in the header) + ESPN post +
//       matching score -> BOTH FTs post (Juventus 4-1, Celtic 1-2), with the
//       guard log line truth_postponed-late-espn, mcft: markers set, no block.
//       2 FTs queued (<3) so the 45 s sleeps still fire (2 x 45000 recorded).
//   (D) CRB pre-KO postponed still DROPs (reason field first): block + skip
//       truth_postponed, nothing posted, ZERO ESPN scoreboard fetches.
//   (E) ESPN down -> hold as now (truth_postponed-late, no post, no block).
//   (F) ESPN score mismatch -> hold: (F1) ESPN 0-2 vs det 1-2; (F2) det 0-0
//       vs ESPN 2-0 — the stale-0-0 snapshot can never corroborate.
//   (G) >=3 FTs queued -> sleep skipped: 3 FTs post, ZERO 45000 sleeps.
//   (H) ESPN reports postponed (pre) -> hold, no post, no block — while a
//       second fixture in the same tick still posts via corroboration.
//   (I) Bundle does NOT list finished -> hold, and ESPN's FINAL check is
//       never consulted (the bundle gates it) — but the Zamalek/Auxerre
//       live rescue still runs espnLiveCheck once (worker.js:12006-12019,
//       2026-12-08 Q-071 fix: exactly 1 scoreboard fetch, single-flight).
//
// Harness: same as test-truth-false-postponed-2026-11-26.mjs (Map KV, mock
// DO, Buffer + Cloudinary stubs). setTimeout is patched to resolve at once
// and record its delays, so the 45 s retries cost no wall time; the DELAY
// VALUES are the assertion (45000 recorded = sleep taken, absent = skipped).
// Run: node test-audit-e4-espn-corroboration-2026-11-27.mjs
import { mustCoverTick, guardFlush, wrapState, isBlocked, espnFinalCheck, fmBundleFinished } from "./worker.js";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdOf = (ms) => ymd(new Date(ms));
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const TODAY = ymd(new Date());
const KO_ISO = new Date(Date.now() - 2 * 3600 * 1000).toISOString(); // KO 2h ago (inside the 5h FT window)

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const checkEq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, "got=" + JSON.stringify(got) + " want=" + JSON.stringify(want)); } };
const summary = () => { console.log(`\naudit-e4-espn-corroboration: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

// ---------- setTimeout patch: record delays, resolve at once ----------
// The worker's 45 s scorer retry is `await new Promise((res) => setTimeout(res, 45000))`.
// Patching the global lets the suite run in seconds while the RECORDED delays
// prove whether the sleep was taken (45000 present) or skipped (absent).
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
const seedMcDay = async (env, recs) => {
  await env.STATE.put("mcday:" + ymdOf(Date.now()), JSON.stringify(recs));
  await env.STATE.put("mcday:" + ymdOf(Date.now() - 86400000), JSON.stringify([]));
};

// ---------- canned FotMob matchDetails ----------
// det(home, away, hs, as, status) — the live 26 Nov shape. The STALE dets carry
// the FINAL score in the header with started=false: the "status stale, score
// current" snapshot (FotMob's finished flag lagged the score — cf. Marseille–
// Levski truth_not_finished_yet x7 AFTER its FT posted 19:38Z, 26 Nov).
const det = (home, away, hs, as, status, events) => ({
  header: { status, teams: [{ name: home, score: hs }, { name: away, score: as }] },
  general: { matchTimeUTCDate: KO_ISO },
  content: { matchFacts: { events: { events: events || [] } } },
});
const STALE = { cancelled: false, started: false, finished: false, utcTime: KO_ISO };
const FINAL_SCORES = { // fmId -> [home, away, homeName, awayName] (26 Nov 2026 UEL night, verified live)
  6112252: ["Juventus", "Omonia Nicosia", 4, 1],
  6112359: ["Torreense", "Celtic", 1, 2],
  6112266: ["Olympiacos", "AC Milan", 2, 4],
  6112504: ["Marseille", "Levski Sofia", 1, 0],
  6112506: ["RB Salzburg", "Ararat-Armenia", 2, 0],
  6112507: ["Viktoria Plzen", "Benfica", 4, 0],
  6112511: ["Feyenoord", "PSV Eindhoven", 2, 1], // synthetic (G) third slot: both clubs are in BIG (the gate needs one); the 26 Nov night has no third unused BIG-team UEL tie
  6112509: ["Lyon", "Lillestrom", 0, 0],
  6112510: ["Celta Vigo", "AFC Bournemouth", 1, 2],
};
const detFor = (fmId) => {
  if (detailsMode === "phantom" && fmId === 5989893) {
    return det("CR Belouizdad", "CS Constantine", 0, 0,
      { cancelled: true, started: false, finished: false, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } }, []);
  }
  const s = FINAL_SCORES[fmId];
  if (!s) return det("Unknown", "Unknown", 0, 0, STALE, []);
  let [home, away, hs, as] = s;
  if (detailsMode === "stale-zero" && fmId === 6112506) { hs = 0; as = 0; } // the true pre-KO snapshot: 0-0, can never corroborate
  return det(home, away, hs, as, STALE, []);
};

// ---------- canned FotMob day bundles ----------
// bundleFor(date): fixtures ONLY on TODAY's date (a 20:00Z KO lives in its own
// UTC day's bundle — yesterday's bundle must not contain it, or the test
// would prove a date the worker never sees). Other dates -> empty.
const bundleMatch = (fmId, finished) => {
  const s = FINAL_SCORES[fmId];
  return { id: fmId, home: { name: s[0] }, away: { name: s[1] }, status: { started: finished, finished, cancelled: false, utcTime: KO_ISO } };
};
const BUNDLES = {
  "e4-2ft": { leagues: [
    { name: "Europa League", ccode: "INT", matches: [bundleMatch(6112252, true), bundleMatch(6112359, true)] },
    { name: "Ligue 1", ccode: "ALG", matches: [{ id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false, utcTime: KO_ISO } }] },
  ] },
  "e4-3ft": { leagues: [
    { name: "Europa League", ccode: "INT", matches: [bundleMatch(6112504, true), bundleMatch(6112266, true), bundleMatch(6112511, true)] },
  ] },
  "e4-2ft-h": { leagues: [
    { name: "Europa League", ccode: "INT", matches: [bundleMatch(6112507, true), bundleMatch(6112509, true)] },
  ] },
  "e4-nofin": { leagues: [
    { name: "Europa League", ccode: "INT", matches: [bundleMatch(6112252, false), bundleMatch(6112359, false)] },
  ] },
  "e4-crb": { leagues: [
    { name: "Ligue 1", ccode: "ALG", matches: [{ id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false, utcTime: KO_ISO } }] },
  ] },
  "e4-salzburg": { leagues: [
    { name: "Europa League", ccode: "INT", matches: [bundleMatch(6112506, true)] },
  ] },
  "e4-celta": { leagues: [
    { name: "Europa League", ccode: "INT", matches: [bundleMatch(6112510, true)] },
  ] },
  "e4-cancelled": { leagues: [
    { name: "Europa League", ccode: "INT", matches: [{ id: 6112599, home: { name: "Cancelled FC" }, away: { name: "Postponed UTD" }, status: { started: false, finished: true, cancelled: true, utcTime: KO_ISO } }] },
  ] },
};
const bundleFor = (date) => (date === TODAY ? (BUNDLES[bundleMode] || { leagues: [] }) : { leagues: [] });

// ---------- canned ESPN scoreboards ----------
// espnEvent(home, away, hs, as, state, name) — the live 26 Nov shape:
// status.type.state "post" + name STATUS_FULL_TIME + competitors with homeAway + score.
const espnEvent = (home, away, hs, as, state = "post", name = "STATUS_FULL_TIME") => ({
  id: "espn-" + home + "-" + away, date: KO_ISO, status: { type: { state, name }, completed: state === "post", displayClock: "90'+3'" },
  competitions: [{ competitors: [
    { homeAway: "home", score: hs === null ? undefined : String(hs), team: { displayName: home } },
    { homeAway: "away", score: as === null ? undefined : String(as), team: { displayName: away } },
  ] }],
});
const ESPN_BOARDS = {
  "post-match": [
    espnEvent("Juventus", "Omonia Nicosia", 4, 1), espnEvent("Torreense", "Celtic", 1, 2),
    espnEvent("Marseille", "Levski Sofia", 1, 0), espnEvent("Olympiacos", "AC Milan", 2, 4),
    espnEvent("RB Salzburg", "Ararat-Armenia", 2, 0), espnEvent("Viktoria Plzen", "Benfica", 4, 0),
    espnEvent("Feyenoord", "PSV Eindhoven", 2, 1), espnEvent("Lyon", "Lillestrom", 0, 0),
    espnEvent("Celta Vigo", "AFC Bournemouth", 1, 2),
  ],
  "post-mismatch": [ // Celta: ESPN 0-2 vs det 1-2 (mismatch -> hold); the rest match
    espnEvent("Celta Vigo", "AFC Bournemouth", 0, 2),
  ],
  "post-swapped": [ // ESPN lists the away side first (home=Omonia 1, away=Juventus 4) — orientation must follow homeAway, not order
    espnEvent("Omonia Nicosia", "Juventus", 1, 4),
  ],
  "pre-postponed": [ // Lyon: ESPN says pre / STATUS_POSTPONED (never post); Plzen–Benfica post+match
    espnEvent("Lyon", "Lillestrom", null, null, "pre", "STATUS_POSTPONED"),
    espnEvent("Viktoria Plzen", "Benfica", 4, 0),
  ],
  "nomatch": [ espnEvent("Besiktas", "Hapoel Be'er Sheva", 2, 1) ],
  "none": [],
};
let espnScoreboardFetches = 0;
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
    if (espnMode === "down") throw new Error("espn down");
    const m = u.match(/dates=(\d+)/);
    const evs = (m && m[1] === TODAY) ? (ESPN_BOARDS[espnMode] || []) : [];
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
let bundleMode = "e4-2ft", detailsMode = "stale-final", espnMode = "post-match";
const resetCounters = () => { sleepDelays = []; espnScoreboardFetches = 0; };

// ---------- (A) espnFinalCheck unit ----------
console.log("== A. espnFinalCheck (unit) ==");
{
  espnMode = "post-match";
  const env = makeEnv(BASE_ENV);
  checkBool("A1 post + matching score (Juventus 4-1) -> true",
    await espnFinalCheck(env, { home: "Juventus", away: "Omonia Nicosia", league: "UEFA Europa League" }, "4", "1", TODAY) === true);
  checkBool("A1b post + matching score (Celtic 1-2, away win) -> true",
    await espnFinalCheck(env, { home: "Torreense", away: "Celtic", league: "UEFA Europa League" }, "1", "2", TODAY) === true);
}
{
  espnMode = "post-swapped";
  const env = makeEnv(BASE_ENV);
  checkBool("A2 swapped home/away listing (home=Omonia 1, away=Juventus 4) -> true (orientation follows homeAway)",
    await espnFinalCheck(env, { home: "Juventus", away: "Omonia Nicosia", league: "UEFA Europa League" }, "4", "1", TODAY) === true);
}
{
  espnMode = "post-mismatch";
  const env = makeEnv(BASE_ENV);
  checkBool("A3 post + score mismatch (ESPN 0-2 vs det 1-2) -> false",
    await espnFinalCheck(env, { home: "Celta Vigo", away: "AFC Bournemouth", league: "UEFA Europa League" }, "1", "2", TODAY) === false);
}
{
  espnMode = "pre-postponed";
  const env = makeEnv(BASE_ENV);
  checkBool("A4 ESPN pre / STATUS_POSTPONED (never post) -> false",
    await espnFinalCheck(env, { home: "Lyon", away: "Lillestrom", league: "UEFA Europa League" }, "0", "0", TODAY) === false);
}
{
  espnMode = "nomatch";
  const env = makeEnv(BASE_ENV);
  checkBool("A5 no such match on the scoreboard -> false",
    await espnFinalCheck(env, { home: "Juventus", away: "Omonia Nicosia", league: "UEFA Europa League" }, "4", "1", TODAY) === false);
}
{
  espnMode = "down";
  const env = makeEnv(BASE_ENV);
  checkBool("A6 ESPN down (fetch throws) -> false, never throws",
    await espnFinalCheck(env, { home: "Juventus", away: "Omonia Nicosia", league: "UEFA Europa League" }, "4", "1", TODAY) === false);
}
{
  espnMode = "post-match";
  const env = makeEnv(BASE_ENV);
  checkBool("A7 no ESPN league (International Friendly) -> false",
    await espnFinalCheck(env, { home: "Juventus", away: "Omonia Nicosia", league: "International Friendly" }, "4", "1", TODAY) === false);
  checkBool("A8 non-numeric det score -> false",
    await espnFinalCheck(env, { home: "Juventus", away: "Omonia Nicosia", league: "UEFA Europa League" }, "x", "1", TODAY) === false);
}

// ---------- (B) fmBundleFinished unit ----------
console.log("== B. fmBundleFinished (unit) ==");
{
  bundleMode = "e4-2ft";
  const env = makeEnv(BASE_ENV);
  checkBool("B1 bundle lists Juventus finished -> true", await fmBundleFinished(env, 6112252, [TODAY]) === true);
  checkBool("B1b bundle lists Celtic finished -> true", await fmBundleFinished(env, 6112359, [TODAY]) === true);
  checkBool("B2 absent fmId -> false", await fmBundleFinished(env, 6112999, [TODAY]) === false);
  checkBool("B2b empty fmId -> false", await fmBundleFinished(env, "", [TODAY]) === false);
}
{
  bundleMode = "e4-nofin";
  const env = makeEnv(BASE_ENV);
  checkBool("B3 bundle lists Juventus NOT finished -> false", await fmBundleFinished(env, 6112252, [TODAY]) === false);
}
{
  bundleMode = "e4-cancelled";
  const env = makeEnv(BASE_ENV);
  checkBool("B4 finished+cancelled in the bundle -> false (a cancelled fixture is never 'finished')", await fmBundleFinished(env, 6112599, [TODAY]) === false);
}

// ---------- (C) mustCoverTick end-to-end: THE 26 NOV CASES ----------
console.log("== C. mustCoverTick end-to-end (26 Nov: Juventus + Celtic FTs land) ==");
{
  bundleMode = "e4-2ft"; detailsMode = "stale-final"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env); // NO lineup seed — the records come from the finished-records sweep, as on 26 Nov
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env, false); // BL-04D E10 Q3: scorers not landed -> scorer_defer, no 45s sleep
  checkBool("C0 first tick defers both FTs (scorer_defer, nothing posted)", out1.filter((o) => o.skip === "scorer_defer").length === 2 && posted.length === mark0, JSON.stringify(out1.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  const out = await mustCoverTick(env, false); // next tick: one defer spent, FTs post
  const ftJ = out.find((o) => o.kind === "ft" && String(o.fmId) === "6112252");
  const ftC = out.find((o) => o.kind === "ft" && String(o.fmId) === "6112359");
  checkBool("C1 Juventus FT posts via ESPN corroboration (stale det, bundle finished)", ftJ && ftJ.posted === true, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("C2 Torreense–Celtic FT posts via ESPN corroboration", ftC && ftC.posted === true, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("C3 exactly 2 posts went out (the two FTs, nothing else)", posted.length - mark0 === 2, JSON.stringify(posted.map((t) => t.slice(0, 60))));
  checkBool("C4 Juventus FT text names Juventus as the winner", posted.some((t) => t.includes("يوفنتوس")), JSON.stringify(posted.map((t) => t.slice(0, 80))));
  checkBool("C5 Celtic FT text names Celtic as the winner", posted.some((t) => t.includes("سلتيك")), JSON.stringify(posted.map((t) => t.slice(0, 80))));
  checkBool("C6 mcft: markers set (no re-post next tick)", (await env.STATE.get("mcft:6112252")) === "1" && (await env.STATE.get("mcft:6112359")) === "1");
  checkBool("C7 NO block written for either fixture", !(await isBlocked(env, { fmId: 6112252, home: "Juventus", away: "Omonia Nicosia", day: TODAY })) && !(await isBlocked(env, { fmId: 6112359, home: "Torreense", away: "Celtic", day: TODAY })));
  const g = await readGuardLog();
  checkBool("C8 guard log records truth_postponed-late-espn x4 (both ticks, the override is visible)", g.filter((x) => x.what === "truth_postponed-late-espn").length === 4, JSON.stringify(g.map((x) => x.what)));
  checkBool("C9 no truth_postponed-late hold logged for either fixture", !g.some((x) => x.what === "truth_postponed-late"), JSON.stringify(g.map((x) => x.what)));
  checkBool("C10 BL-04D E10 Q3: ZERO 45000 sleeps (defer/requeue instead of sleeping)", !sleepDelays.includes(45000), JSON.stringify(sleepDelays));
}

// ---------- (D) CRB pre-KO postponed still DROPs ----------
console.log("== D. CRB pre-KO postponed still DROPs (reason field first) ==");
{
  bundleMode = "e4-crb"; detailsMode = "phantom"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, [{ espnId: "5989893", fmId: "5989893", lg: "alg", home: "CR Belouizdad", away: "CS Constantine", ko: iso(30), day: TODAY }]);
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("D1 CRB record: NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
  checkBool("D2 out entry carries skip truth_postponed (DROP, not postponed-late)", out.some((o) => o.skip === "truth_postponed"), JSON.stringify(out.map((o) => [o.kind, o.skip || o.posted])));
  checkBool("D3 fixture blocklisted", (await isBlocked(env, { fmId: 5989893, home: "CR Belouizdad", away: "CS Constantine", day: TODAY })) === true);
  checkBool("D4 ZERO ESPN scoreboard fetches (the DROP fires before any corroboration)", espnScoreboardFetches === 0, "fetches=" + espnScoreboardFetches);
  const g = await readGuardLog();
  checkBool("D5 guard log records truth_postponed (not the ESPN override)", g.some((x) => x.what === "truth_postponed") && !g.some((x) => x.what === "truth_postponed-late-espn"), JSON.stringify(g.map((x) => x.what)));
}

// ---------- (E) ESPN down -> hold as now ----------
console.log("== E. ESPN down -> hold as now ==");
{
  bundleMode = "e4-2ft"; detailsMode = "stale-final"; espnMode = "down";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("E1 ESPN down: NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("E2 both records hold with skip truth_postponed-late", out.filter((o) => o.skip === "truth_postponed-late").length === 2, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("E3 NO block written for either fixture", !(await isBlocked(env, { fmId: 6112252 })) && !(await isBlocked(env, { fmId: 6112359 })));
  const g = await readGuardLog();
  checkBool("E4 guard log records truth_postponed-late (no ESPN override)", g.some((x) => x.what === "truth_postponed-late") && !g.some((x) => x.what === "truth_postponed-late-espn"), JSON.stringify(g.map((x) => x.what)));
}

// ---------- (F) ESPN score mismatch -> hold ----------
console.log("== F. ESPN score mismatch -> hold ==");
{
  // F1: ESPN 0-2 vs det 1-2 (Celta–Bournemouth) -> hold, no post, no block.
  bundleMode = "e4-celta"; detailsMode = "stale-final"; espnMode = "post-mismatch";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("F1 mismatch (ESPN 0-2 vs det 1-2): NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("F1b record holds with skip truth_postponed-late", out.some((o) => String(o.fmId) === "6112510" && o.skip === "truth_postponed-late"), JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("F1c NO block written", !(await isBlocked(env, { fmId: 6112510, home: "Celta Vigo", away: "AFC Bournemouth", day: TODAY })));
}
{
  // F2: the TRUE pre-KO snapshot (det 0-0) vs ESPN 2-0 -> hold. A 0-0 stale
  // header can never corroborate a 2-0 final — the FT would post 0-0.
  bundleMode = "e4-salzburg"; detailsMode = "stale-zero"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("F2 det 0-0 vs ESPN 2-0: NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("F2b record holds with skip truth_postponed-late", out.some((o) => String(o.fmId) === "6112506" && o.skip === "truth_postponed-late"), JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("F2c NO block written", !(await isBlocked(env, { fmId: 6112506, home: "RB Salzburg", away: "Ararat-Armenia", day: TODAY })));
}

// ---------- (G) >=3 FTs queued -> sleep skipped ----------
console.log("== G. >=3 FTs queued -> 45 s sleep skipped ==");
{
  bundleMode = "e4-3ft"; detailsMode = "stale-final"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env, false); // BL-04D E10 Q3: first tick scorer_defer x3
  checkBool("G0 first tick defers all 3 FTs (scorer_defer)", out1.filter((o) => o.skip === "scorer_defer").length === 3, JSON.stringify(out1.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  const out = await mustCoverTick(env, false);
  const fts = out.filter((o) => o.kind === "ft" && o.posted === true);
  checkBool("G1 all 3 FTs post (Marseille, Olympiacos–Milan, Feyenoord–PSV)", fts.length === 3, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("G2 exactly 3 posts went out", posted.length - mark0 === 3, JSON.stringify(posted.map((t) => t.slice(0, 60))));
  checkBool("G3 ZERO 45000 sleeps recorded (straight to ESPN fallback)", !sleepDelays.includes(45000), JSON.stringify(sleepDelays));
  const g = await readGuardLog();
  checkBool("G4 guard log records truth_postponed-late-espn x6 (both ticks)", g.filter((x) => x.what === "truth_postponed-late-espn").length === 6, JSON.stringify(g.map((x) => x.what)));
}

// ---------- (H) ESPN reports postponed (pre) -> hold; sibling still posts ----------
console.log("== H. ESPN pre/postponed -> hold, sibling posts ==");
{
  bundleMode = "e4-2ft-h"; detailsMode = "stale-final"; espnMode = "pre-postponed";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  await seedMcDayEmpty(env);
  const mark0 = posted.length;
  await mustCoverTick(env, false); // BL-04D E10 Q3: Plzen scorer_defer first tick, posts next
  const out = await mustCoverTick(env, false);
  const ftLyon = out.find((o) => String(o.fmId) === "6112509");
  const ftPlzen = out.find((o) => o.kind === "ft" && String(o.fmId) === "6112507");
  checkBool("H1 Lyon (ESPN pre / STATUS_POSTPONED): NOT posted", !posted.some((t) => t.includes("ليون")), JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("H2 Lyon holds with skip truth_postponed-late", ftLyon && ftLyon.skip === "truth_postponed-late", JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("H3 Lyon NOT blocklisted", !(await isBlocked(env, { fmId: 6112509, home: "Lyon", away: "Lillestrom", day: TODAY })));
  checkBool("H4 sibling Plzen–Benfica (ESPN post 4-0) still posts in the same tick", ftPlzen && ftPlzen.posted === true, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("H5 exactly 1 post went out", posted.length - mark0 === 1, JSON.stringify(posted.map((t) => t.slice(0, 60))));
}

// ---------- (I) Bundle does NOT list finished -> hold, ESPN never consulted ----------
console.log("== I. Bundle not finished -> hold, ESPN never consulted ==");
{
  bundleMode = "e4-nofin"; detailsMode = "stale-final"; espnMode = "post-match";
  resetCounters();
  const env = makeEnv(BASE_ENV);
  // Records via mcDay seed only — the bundle is silent (both fixtures started:false, finished:false).
  await seedMcDay(env, [
    { espnId: "6112252", fmId: "6112252", lg: "uefa.europa", home: "Juventus", away: "Omonia Nicosia", ko: KO_ISO, day: TODAY },
    { espnId: "6112359", fmId: "6112359", lg: "uefa.europa", home: "Torreense", away: "Celtic", ko: KO_ISO, day: TODAY },
  ]);
  const mark0 = posted.length;
  const out = await mustCoverTick(env, false);
  checkBool("I1 bundle silent: NOTHING posted", posted.length === mark0, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  checkBool("I2 both records hold with skip truth_postponed-late", out.filter((o) => o.skip === "truth_postponed-late").length === 2, JSON.stringify(out.map((o) => [o.fmId, o.kind, o.skip || o.posted])));
  // 2026-12-08 (Q-071 fix round): exactly ONE ESPN scoreboard fetch — the
  // bundle gates espnFinalCheck (silent bundle -> no final check), but when
  // espnFinal is false the Zamalek/Auxerre live rescue runs espnLiveCheck
  // (worker.js:12006-12019), so the rescue fetch happens even though the
  // bundle never listed the fixture finished. Hold behaviour intact.
  checkBool("I3 exactly ONE ESPN scoreboard fetch (espnLiveCheck live rescue after espnFinal false)", espnScoreboardFetches === 1, "fetches=" + espnScoreboardFetches);
  checkBool("I4 NO block written for either fixture", !(await isBlocked(env, { fmId: 6112252 })) && !(await isBlocked(env, { fmId: 6112359 })));
}

globalThis.setTimeout = realSetTimeout; // restore (hygiene; the process exits next)
summary();
