// test-deportivo-live-truth-2026-11-29.mjs — Deportivo–Barcelona truth_absent fix (trio 3/3, 29 Nov 2026).
//
// INCIDENT (29 Nov 2026, LaLiga, ESPN 401882794, FotMob 5868143): real KO
// 15:16:43Z; Yamal 2' (15:18:08Z) 0-1, Aubameyang 9' (15:25:25Z) 1-1.
// Our KO card 15:19:47Z; the guard log held BOTH goals behind truth_absent
// (15:24:37Z, 15:27:35Z + ko_status_fail) — FotMob live had both goals, the
// source was fine, the truth lookup found nothing. Goals published 13m52s /
// 6m45s late. The Auxerre fix does NOT cover this (trio 3/3): the truth
// lookup itself missed the fixture, so no ordering gate could help.
//
// FIX (worker.js): a goal from a live feed is its own proof.
// (1) liveTruthFor(sc, bundles, nowMs, opts): PURE — reuses the FotMob live
// payload ALREADY in memory (zero extra requests). Exact fmId when given,
// else a loose space-stripped pair-prefix on BOTH teams, either orientation,
// unique fmId only, league filter via fmLgKey when wantKey is set.
// Freshness <=120s. Returns live/finished/reason-postponed verdicts via
// fixtureTruthDecide on a synthesised det (the bundle entry only proves
// liveness — started/ongoing; the det's events carry the goal evidence).
// (2) Truth ladder: fixtureTruth = durable (fmFindMatch) || liveTruthFor,
// evaluated from the already-loaded poll BEFORE awaiting ESPN/bundle/
// re-sweep; a missing truth record never blocks a post — only a fresh,
// positive contradiction can hold one. (3) T6: a det that lists a Goal
// while its reason says postponed/cancelled is live — the bundle entry
// being live (started+ongoing, <=120s) beats the stale reason.
// (4) KO seal from the same live evidence: koSealSource "live_fotmob"
// fires ONLY when truth.source === "live" (the rescue/T6 override), never
// on an ordinary FotMob-live decide. (5) T7: a score contradiction holds
// the goal — the det header (live score) below the claimed post-goal total,
// with a 2-min clock grace — re-check N=3, then DROP (never publish on a
// contradiction). (6) truth_miss: a throttled (1 row/fixture/slot)
// diagnostic when the durable lookup misses AND the rescue finds nothing.
// (7) T9: every ESPN fetch on the truth path is capped at 4s
// (AbortSignal.timeout) — a hung ESPN can never eat the 60s slot.
// (8) D5: poll_entry_latency is logged in run__0 when a feed item is >5
// min old on first sight (NOT covered here — run__0 is not driven by any
// test in this repo; see the report).
//
// CLOCK: every fixture in this file is UTC (Date.now() offsets). The D3
// replay limits are incident-clock CET: KO <=16:17:45, Yamal <=16:19:45
// (corrected from 16:19:00 — the real poll cadence is 60s, wrangler.toml
// cron `* * * * *`), Aubameyang <=16:26:00. The replay ticks map to the
// incident clock as: tick 1 = KO+1min (16:17:43), tick 2 = KO+3min
// (16:19:43), tick 3 = KO+9min (16:25:43) — all inside the D3 limits.
//
// Run: node test-deportivo-live-truth-2026-11-29.mjs (exit 1 on any FAIL)
import {
  kickoffTick, mustCoverTick, fixtureTruth, liveTruthFor, koSealedFor,
  koSealSource, verifyFeedGoal, verifyGoalDecide, claimOnce,
  koFmKey, koSharedKey, koKey, subReset, subCount, guardFlush,
  ESPN_FALLBACK_LG, LG_EN, goalEvKey, fmFindMatch,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
const today = ymdOf(Date.now());
const yesterday = ymdOf(Date.now() - 86400000);

// ---------- fixtures (real ids from the incident record) ----------
// Deportivo La Coruña–Barcelona: fm 5868143 + ESPN 401882794.
// DEP2 (Deportivo Alavés–Barcelona, synthetic fm id) exists ONLY for the
// liveTruthFor ambiguity test: two live fixtures matching the same loose
// pair must resolve to null, never to a guess.
const DEP = { home: "Deportivo La Coruña", away: "Barcelona", lg: "LaLiga", lgKey: "esp.1", fmId: 5868143, espnId: "401882794" };
const DEP2 = { home: "Deportivo Alavés", away: "Barcelona", lg: "LaLiga", lgKey: "esp.1", fmId: 5868144, espnId: "401882795" };
const YAMAL = { time: 2, isHome: false, player: { name: "Lamine Yamal" }, homeScore: 0, awayScore: 0 };
const AUBA = { time: 9, isHome: true, player: { name: "Pierre-Emerick Aubameyang" }, homeScore: 0, awayScore: 1 };
let FIXREG = new Map();
const resetFixtures = () => { FIXREG = new Map(); detByFm = {}; bundleStartedByFm = {}; espnEventsByLg = {}; espnSummaries = {}; };

// ---------- mocked network (category-counted) ----------
let espnOk = true;
let detFail = false; // matchDetails -> 500 (ESPN-only test)
let fmBundleOk = true; // matches -> 500 (outage control)
let espnHang = false; // ESPN fetches never resolve (slot-budget test)
let espnEventsByLg = {}; // lgKey -> [{id, home, away, koMs, st, detail, displayClock}]
let espnSummaries = {}; // espn event id -> details[] (scoringPlay entries)
let detByFm = {}; // fmId -> {started, finished, reason?, goals?, koMs, hs, as, liveShort}
let bundleStartedByFm = {}; // fmId -> started flag in the day bundle
const fetchCats = { bundle: 0, details: 0, espnSb: 0, espnSummary: 0, other: 0 };
const resetCats = () => { for (const k of Object.keys(fetchCats)) fetchCats[k] = 0; };
const espnEv = (e) => ({
  id: e.id, date: new Date(e.koMs).toISOString(),
  status: { type: { state: e.st, name: e.st === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED", detail: e.detail || "" }, ...(e.displayClock ? { displayClock: e.displayClock } : {}) },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
});
// The day bundle is DATE-SCOPED (production: a bundle for a date lists
// only that date's fixtures). The mock filters FIXREG by the fixture's KO
// day, so a record is processed once per tick — not once per day-iteration
// (the Auxerre mock is date-agnostic and its tests match loosely around the
// double-processing; here the T7 counter makes it observable, so the mock
// must match production).
const fmBundle = (dateStr) => {
  const matches = [...FIXREG.values()].filter((f) => { const d = detByFm[f.fmId]; return d && (!dateStr || ymdOf(d.koMs) === dateStr); }).map((f) => {
    const d = detByFm[f.fmId] || {};
    const started = !!bundleStartedByFm[f.fmId];
    return { id: f.fmId, home: { name: f.home }, away: { name: f.away }, status: {
      utcTime: new Date(d.koMs || Date.now()).toISOString(),
      started, ongoing: started, finished: !!d.finished,
      ...(d.reason ? { reason: d.reason } : {}),
      ...(started && d.liveShort ? { liveTime: { short: d.liveShort } } : {}),
    } };
  });
  return { leagues: matches.length ? [{ name: "LaLiga", ccode: "ESP", primaryId: 1, matches }] : [] };
};
const fmDetails = (fmId) => {
  const d = detByFm[fmId] || {};
  const f = FIXREG.get(fmId);
  return {
    header: {
      teams: [{ name: f.home, score: d.hs ?? 0 }, { name: f.away, score: d.as ?? 0 }],
      status: { started: !!d.started, finished: !!d.finished, ongoing: !!d.started && !d.finished, utcTime: new Date(d.koMs || Date.now()).toISOString(), ...(d.reason ? { reason: d.reason } : {}), ...(d.liveShort ? { liveTime: { short: d.liveShort } } : {}) },
    },
    general: { matchTimeUTCDate: new Date(d.koMs || Date.now()).toISOString() },
    content: { matchFacts: { events: { events: [...(d.goals || []).map((g) => ({ ...g, type: "Goal" })), ...(d.cards || []).map((c) => ({ ...c, type: "Card" }))] } } },
  };
};
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    if (espnHang) {
      // Never resolves — unless the caller's AbortSignal fires (T9: the
      // 4s AbortSignal.timeout must cut it off). Counted like a normal
      // fetch, so the test can assert the attempt count.
      if (u.includes("/scoreboard")) fetchCats.espnSb++;
      else fetchCats.espnSummary++;
      return new Promise((_, reject) => {
        const sig = init && init.signal;
        const onAbort = () => reject(new Error("aborted"));
        if (!sig) return; // no signal: hangs forever (the test always passes one)
        if (sig.aborted) onAbort();
        else sig.addEventListener("abort", onAbort, { once: true });
      });
    }
    if (u.includes("/scoreboard")) {
      fetchCats.espnSb++;
      if (!espnOk) return { ok: false, status: 500, json: async () => ({}) };
      const m = u.match(/soccer\/([^/]+)\/scoreboard/);
      const lg = m ? m[1] : "";
      return { ok: true, status: 200, json: async () => ({ events: (espnEventsByLg[lg] || []).map(espnEv) }) };
    }
    fetchCats.espnSummary++;
    const eid = u.match(/event=(\d+)/)?.[1];
    if (eid && espnSummaries[eid]) return { ok: true, status: 200, json: async () => ({ header: { competitions: [{ details: espnSummaries[eid] }] } }) };
    return { ok: false, status: 404, json: async () => ({}) };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    fetchCats.bundle++;
    if (!fmBundleOk) return { ok: false, status: 500, json: async () => ({}) };
    const dm = u.match(/date=(\d{8})/);
    return { ok: true, status: 200, json: async () => fmBundle(dm ? dm[1] : null) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    fetchCats.details++;
    const id = Number(u.match(/matchId=(\d+)/)?.[1]);
    if (detFail) return { ok: false, status: 500, json: async () => ({}) };
    if (!FIXREG.has(id)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => fmDetails(id) };
  }
  fetchCats.other++;
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

// ---------- mock env (truth-hold harness shape + delete) ----------
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const captured = [];
  return {
    captured, _store: store,
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
async function guardLines(env) {
  await guardFlush(env);
  const put = env.captured.find(([k]) => k === "guard:log");
  return put ? JSON.parse(put[1]) : [];
}
// guardLog buffers into a PROCESS-GLOBAL queue drained only by guardFlush:
// drain the queue into a throwaway env at the start of every block that
// asserts on guard lines, so each block sees only its own lines.
async function drainGuard() {
  const sink = fakeEnv();
  await guardFlush(sink);
}
const seedMcday = (store, recs) => {
  store.set("mcday:" + today, JSON.stringify(recs));
  store.set("mcday:" + yesterday, JSON.stringify([]));
};
const mcRec = (f) => ({ fmId: f.fmId, espnId: f.espnId, lg: f.lgKey, day: today });
const setFixture = (f, { koMinAgo, started, bundleStarted, espnSt = "in", espnDetail = null, goals = null, hs = 0, as = 0, finished = false, reason = null, cards = null, liveShort = null }) => {
  const koMs = Date.now() - koMinAgo * 60000;
  FIXREG.set(f.fmId, f);
  detByFm[f.fmId] = { koMs, started, finished, reason, goals, hs, as, cards, liveShort: liveShort ?? (started ? `${koMinAgo}'` : null) };
  bundleStartedByFm[f.fmId] = !!bundleStarted;
  const ev = { id: f.espnId, home: f.home, away: f.away, koMs, st: espnSt, detail: espnDetail ?? (espnSt === "in" ? `${koMinAgo}'` : ""), displayClock: espnSt === "in" ? `${String(koMinAgo).padStart(2, "0")}:00` : undefined };
  espnEventsByLg[f.lgKey] = [...(espnEventsByLg[f.lgKey] || []).filter((e) => e.id !== f.espnId), ev];
  return koMs;
};
// The detector's first sighting of a fixture already "in" is a one-tick
// hold (first_seen_in, pre-existing) — prime the previous state instead, so
// one kickoffTick call is the firing tick: seed ko:<day>:<espnId> = "pre".
const koStateKey = (id, koMs) => koKey({ date: new Date(koMs).toISOString(), id });
const sealKo = async (env, f) => {
  const day = today;
  const a = await claimOnce(env, koSharedKey(f.home, f.away, day), 6 * 3600, "espn");
  const b = await claimOnce(env, koFmKey(day, f.fmId), 6 * 3600, "espn");
  return a && b;
};
// The ESPN summary the press-minute arbitration reads (agree: ESPN lists
// both goals at FotMob's minutes, so no correction and no press hold).
const seedEspnSummary = () => {
  espnSummaries[DEP.espnId] = [
    { scoringPlay: true, clock: { displayValue: "2'" }, team: { displayName: "Barcelona" } },
    { scoringPlay: true, clock: { displayValue: "9'" }, team: { displayName: "Deportivo La Coruña" } },
  ];
};

// ---------- 1. INCIDENT REPLAY (Deportivo–Barcelona, 29 Nov 2026) ----------
// Tick times are KO-relative; on the incident clock (real KO 16:16:43 CET):
// tick 1 = KO+1min (16:17:43, D3 KO limit 16:17:45), tick 2 = KO+3min
// (16:19:43, D3 Yamal limit 16:19:45 corrected), tick 3 = KO+9min
// (16:25:43, D3 Aubameyang limit 16:26:00). In the real incident the goals
// published 13m52s / 6m45s late; here both must reach publish on the first
// tick that sees them, in order, with zero truth_absent / ko_status_fail.
{
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  seedEspnSummary();
  const shared = new Map();
  const mkEnv = (extra = {}) => fakeEnv({ ...Object.fromEntries(shared), ...extra });
  const syncBack = (e) => { for (const [k, v] of e._store) shared.set(k, v); };

  // Tick 1 (KO+1min): FotMob live (started) + ESPN in -> the KO fires.
  const koMs = setFixture(DEP, { koMinAgo: 1, started: true, bundleStarted: true, goals: [], hs: 0, as: 0, liveShort: "1'" });
  const env1 = mkEnv({ [koStateKey(DEP.espnId, koMs)]: "pre" });
  const out1 = await kickoffTick(env1, true);
  syncBack(env1);
  const koRow = out1.find((x) => String(x.id) === DEP.espnId);
  ok("1a KO fires on the first tick after kickoff (why=flip, FotMob live + ESPN in)", !!koRow && koRow.why === "flip" && !koRow.skip && !!koRow.message, JSON.stringify(koRow));
  const lines1 = await guardLines(env1);
  ok("1a no truth_absent / ko_status_fail on the KO tick", !lines1.some((l) => l.what === "truth_absent" || l.what === "ko_status_fail"), JSON.stringify(lines1.map((l) => l.what)));
  ok("1a no live_truth_rescue on the KO tick (exact names resolve durably)", !lines1.some((l) => l.what === "live_truth_rescue"), JSON.stringify(lines1.map((l) => l.what)));
  ok("1a subrequests within budget on the KO tick", subCount() <= 45, `subreq=${subCount()}/45 cats=${JSON.stringify(fetchCats)}`);
  // The dry detector claims nothing — seal the KO by hand (exactly what the
  // detector claims), so ticks 2-3 pass the ordering gate.
  const sealed = await sealKo(env1, DEP);
  syncBack(env1);
  ok("1a KO seal claims (shared + fm keys)", sealed === true && (await koSealedFor(env1, { fmId: DEP.fmId, day: today, home: DEP.home, away: DEP.away })) === true, `sealed=${sealed}`);

  // Tick 2 (KO+3min): Yamal 2' is visible; the header has caught up (0-1).
  resetCats(); subReset(0);
  setFixture(DEP, { koMinAgo: 3, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "3'" });
  const env2 = mkEnv();
  seedMcday(env2._store, [mcRec(DEP)]);
  const out2 = await mustCoverTick(env2, true);
  syncBack(env2);
  const yamalRows = out2.filter((x) => x && x.kind === "goal" && String(x.min) === "2" && String(x.player || "").includes("Yamal"));
  ok("1b Yamal 2' reaches publish on the first tick that sees it (posted, no hold skip)", yamalRows.length >= 1 && yamalRows.every((r) => r.posted === true && !r.skip), JSON.stringify(yamalRows));
  ok("1b no hold skip on the Yamal tick", !out2.some((x) => x && x.kind === "goal" && x.skip), JSON.stringify(out2.filter((x) => x && x.kind === "goal")));
  const lines2 = await guardLines(env2);
  ok("1b no truth_absent / ko_status_fail / ko_order_hold on the Yamal tick", !lines2.some((l) => ["truth_absent", "ko_status_fail", "ko_order_hold"].includes(l.what)), JSON.stringify(lines2.map((l) => l.what)));
  ok("1b subrequests within budget on the Yamal tick", subCount() <= 45, `subreq=${subCount()}/45 cats=${JSON.stringify(fetchCats)}`);

  // Tick 3 (KO+9min): Aubameyang 9' is visible; the header has caught up (1-1).
  resetCats(); subReset(0);
  setFixture(DEP, { koMinAgo: 9, started: true, bundleStarted: true, goals: [YAMAL, AUBA], hs: 1, as: 1, liveShort: "9'" });
  const env3 = mkEnv();
  seedMcday(env3._store, [mcRec(DEP)]);
  const out3 = await mustCoverTick(env3, true);
  syncBack(env3);
  const aubaRows = out3.filter((x) => x && x.kind === "goal" && String(x.min) === "9" && String(x.player || "").includes("Aubameyang"));
  ok("1c Aubameyang 9' reaches publish on the first tick that sees it (posted, no hold skip)", aubaRows.length >= 1 && aubaRows.every((r) => r.posted === true && !r.skip), JSON.stringify(aubaRows));
  ok("1c no hold skip on the Aubameyang tick", !out3.some((x) => x && x.kind === "goal" && x.skip), JSON.stringify(out3.filter((x) => x && x.kind === "goal")));
  const lines3 = await guardLines(env3);
  ok("1c no truth_absent / ko_status_fail / ko_order_hold on the Aubameyang tick", !lines3.some((l) => ["truth_absent", "ko_status_fail", "ko_order_hold"].includes(l.what)), JSON.stringify(lines3.map((l) => l.what)));
  // Order + exactly-two-goals across the replay (distinct by minute+player;
  // dry mode re-emits a goal on later ticks because it claims nothing —
  // the production dedupe is the goalEvKey claim, covered by 3e).
  const allGoals = [...out2, ...out3].filter((x) => x && x.kind === "goal" && x.posted === true);
  const distinct = new Set(allGoals.map((r) => `${r.min}:${r.player}`));
  ok("1d exactly two distinct goals reach publish across the replay (Yamal 2', Aubameyang 9')", distinct.size === 2 && distinct.has("2:Lamine Yamal") && distinct.has("9:Pierre-Emerick Aubameyang"), JSON.stringify([...distinct]));
  ok("1d order KO (tick 1) < Yamal (tick 2) < Aubameyang (tick 3)", !!koRow && yamalRows.length >= 1 && aubaRows.length >= 1, "KO tick 1, Yamal tick 2, Aubameyang tick 3");
  ok("1c subrequests within budget on the Aubameyang tick", subCount() <= 45, `subreq=${subCount()}/45 cats=${JSON.stringify(fetchCats)}`);
}

// ---------- 2. liveTruthFor (PURE — the rescue) ----------
// The bundles are built directly in the DAY-BUNDLE shape liveBundles
// returns: [{day, leagues: [{name, ccode, matches}], fetchedAt}].
{
  const bundles = (entries, fetchedAt = Date.now()) => [{ day: today, leagues: [{ name: "LaLiga", ccode: "ESP", matches: entries }], fetchedAt }];
  const entry = (f, { started = true, finished = false, reason = null, liveShort = "10'", utcMinAgo = 10 } = {}) => ({
    id: f.fmId, home: { name: f.home }, away: { name: f.away },
    status: { utcTime: new Date(Date.now() - utcMinAgo * 60000).toISOString(), started, ongoing: started && !finished, finished, ...(reason ? { reason } : {}), ...(started && liveShort ? { liveTime: { short: liveShort } } : {}) },
  });
  const sc = { home: "Depor", away: "Barcelona", league: "LaLiga" };

  // 2a. The incident shape, at the pure level: the feed's short name
  // ("Depor") misses the durable matcher but the loose pair-prefix finds
  // the live fixture — unique fmId, LaLiga filter on.
  const r2a = liveTruthFor(sc, bundles([entry(DEP)]), Date.now(), { wantKey: "esp.1" });
  ok("2a liveTruthFor rescues the map-missing pair (Depor vs Barcelona -> live, fm5868143)", !!r2a && r2a.state === "live" && r2a.fmId === 5868143 && r2a.source === "live", JSON.stringify(r2a));
  // 2a2. The durable matcher itself misses this pair (the gap the rescue
  // closes) — fmFindMatch returns null for the same names + bundle.
  // (fmFindMatch is async and fetches the bundles itself via the mock.)
  resetFixtures();
  setFixture(DEP, { koMinAgo: 10, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "10'" });
  const m2a = await fmFindMatch(fakeEnv(), sc, "esp.1");
  ok("2a2 fmFindMatch returns null for the same pair (the gap)", m2a === null, JSON.stringify(m2a));
  // 2b. Exact fmId wins over names (the caller that already knows the id).
  const r2b = liveTruthFor(sc, bundles([entry(DEP)]), Date.now(), { fmId: 5868143, wantKey: "esp.1" });
  ok("2b liveTruthFor with an exact fmId returns live", !!r2b && r2b.state === "live" && r2b.fmId === 5868143, JSON.stringify(r2b));
  const r2b2 = liveTruthFor(sc, bundles([entry(DEP)]), Date.now(), { fmId: 9999999, wantKey: "esp.1" });
  ok("2b2 liveTruthFor with a wrong fmId returns null (no guess)", r2b2 === null, JSON.stringify(r2b2));
  // 2c. Two live fixtures match the loose pair -> ambiguous -> null.
  const r2c = liveTruthFor(sc, bundles([entry(DEP), entry(DEP2)]), Date.now(), { wantKey: "esp.1" });
  ok("2c liveTruthFor with two loose matches returns null (ambiguity guard)", r2c === null, JSON.stringify(r2c));
  // 2d. Not started yet (KO in 60 min) -> null (the durable not-started stands).
  const r2d = liveTruthFor(sc, bundles([entry(DEP, { started: false, liveShort: null, utcMinAgo: -60 })]), Date.now(), { wantKey: "esp.1" });
  ok("2d liveTruthFor returns null for a not-started fixture", r2d === null, JSON.stringify(r2d));
  // 2e. Stale bundle (>120s) -> null (Q4 freshness).
  const r2e = liveTruthFor(sc, bundles([entry(DEP)], Date.now() - 121000), Date.now(), { wantKey: "esp.1", bundleFetchedAt: Date.now() - 121000 });
  ok("2e liveTruthFor returns null for a stale bundle (>120s)", r2e === null, JSON.stringify(r2e));
  // 2f. Explicit postponed reason -> postponed (the T5 suppression shape).
  const r2f = liveTruthFor(sc, bundles([entry(DEP, { started: false, liveShort: null, reason: { longKey: "postponed", long: "Postponed", short: "PP" } })]), Date.now(), { wantKey: "esp.1" });
  ok("2f liveTruthFor returns postponed for an explicit postponed entry", !!r2f && r2f.state === "postponed" && r2f.fmId === 5868143, JSON.stringify(r2f));
  // 2g. Finished entry -> finished (the feed FT gate can use it).
  const r2g = liveTruthFor(sc, bundles([entry(DEP, { started: false, finished: true, liveShort: null })]), Date.now(), { wantKey: "esp.1" });
  ok("2g liveTruthFor returns finished for a finished entry", !!r2g && r2g.state === "finished", JSON.stringify(r2g));
}

// ---------- 3. fixtureTruth (the ladder) ----------
{
  // 3a. Real postponement, map-missing feed names: the rescue finds the
  // postponed entry and SUPPRESSES (never a live rescue, never a post).
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(DEP, { koMinAgo: 20, started: false, bundleStarted: false, reason: { longKey: "postponed", long: "Postponed", short: "PP" } });
  const env3a = fakeEnv();
  const t3a = await fixtureTruth(env3a, { home: "Depor", away: "Barcelona", league: "LaLiga", actor: "laliga" });
  ok("3a real-postponed + map-missing names -> postponed (suppressed, not live)", !!t3a && t3a.state === "postponed", JSON.stringify(t3a));
  const lines3a = await guardLines(env3a);
  ok("3a the rescue line is live_truth_postponed (not live_truth_rescue)", lines3a.some((l) => l.what === "live_truth_postponed") && !lines3a.some((l) => l.what === "live_truth_rescue"), JSON.stringify(lines3a.map((l) => l.what)));

  // 3b. T6: the det lists a Goal while its reason says postponed, and the
  // bundle entry is live -> LIVE (the goal is its own proof).
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(DEP, { koMinAgo: 10, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "10'", reason: { longKey: "postponed", long: "Postponed", short: "PP" } });
  const env3b = fakeEnv();
  const t3b = await fixtureTruth(env3b, { home: "Deportivo La Coruña", away: "Barcelona", league: "LaLiga", actor: "laliga" });
  ok("3b T6 det-goal + live bundle beats a stale postponed reason (live, source live)", !!t3b && t3b.state === "live" && t3b.source === "live" && t3b.why === "live-beats-postponed", JSON.stringify(t3b));
  const lines3b = await guardLines(env3b);
  ok("3b live_beats_postponed line is logged", lines3b.some((l) => l.what === "live_beats_postponed"), JSON.stringify(lines3b.map((l) => l.what)));
  // 3b2. The negative: same det reason, bundle NOT live -> suppression stands.
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(DEP, { koMinAgo: 10, started: true, bundleStarted: false, goals: [YAMAL], hs: 0, as: 1, liveShort: "10'", reason: { longKey: "postponed", long: "Postponed", short: "PP" } });
  const env3b2 = fakeEnv();
  const t3b2 = await fixtureTruth(env3b2, { home: "Deportivo La Coruña", away: "Barcelona", league: "LaLiga", actor: "laliga" });
  ok("3b2 T6 negative: det-goal + bundle NOT live -> postponed (suppression stands)", !!t3b2 && t3b2.state === "postponed", JSON.stringify(t3b2));

  // 3c. No-source hold: "Pontevedra" matches NEITHER matcher (exact,
  // prefix, loose, or BL-04D teamSame — "La Coruña" now DOES match
  // Deportivo La Coruña via the teamSame choke point, E7 PR-1)
  // -> absent + exactly ONE truth_miss row per slot.
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(DEP, { koMinAgo: 10, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "10'" });
  const env3c = fakeEnv();
  const sc3c = { home: "Pontevedra", away: "Barcelona", league: "LaLiga", actor: "laliga" };
  const t3c1 = await fixtureTruth(env3c, sc3c);
  const t3c2 = await fixtureTruth(env3c, sc3c);
  ok("3c no-source shape -> absent (held, never guessed)", !!t3c1 && t3c1.state === "absent" && !!t3c2 && t3c2.state === "absent", JSON.stringify([t3c1, t3c2]));
  const lines3c = await guardLines(env3c);
  const miss3c = lines3c.filter((l) => l.what === "truth_miss");
  ok("3c truth_miss is logged exactly once per fixture per slot (2 calls, 1 row)", miss3c.length === 1, JSON.stringify(miss3c.map((l) => l.text)));
  const missText = miss3c.length ? miss3c[0].text : "";
  ok("3c truth_miss row carries every diagnostic field", ["loopDay=", "bundle_day=", "bundleLoaded=", "bundleHasFmId=", "bundleFetchedAt=", "store=n/a-no-durable-truth-store", "map_hit=false"].every((f) => missText.includes(f)), missText);
  ok("3c truth_miss text fits the 200-char guardLog cap (nothing truncated)", missText.length <= 200, `len=${missText.length} text=${missText}`);
  ok("3c truth_miss tags carry the four store field names (grep-able, untruncated)", ["store_key=n/a", "truthKey=n/a", "truthStoreHit=n/a", "storeKeysPresent=n/a"].every((f) => (miss3c[0].issues || []).includes(f)), JSON.stringify(miss3c[0].issues));
  // A second slot (fresh env) logs its own single row — the throttle is
  // per-slot, not global.
  const env3c2 = fakeEnv();
  await fixtureTruth(env3c2, sc3c);
  const lines3c2 = await guardLines(env3c2);
  ok("3c2 a fresh slot logs its own single truth_miss row", lines3c2.filter((l) => l.what === "truth_miss").length === 1, JSON.stringify(lines3c2.map((l) => l.what)));

  // 3d. FotMob-down: FotMob details 5xx + ESPN in -> fixtureTruth HOLDS
  // unknown (main Dec-1: with no det there is no KO time to check, so the
  // central override stays with the detector-local branches — the KO does
  // not seal from ESPN here).
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  detFail = true;
  setFixture(DEP, { koMinAgo: 10, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "10'" });
  const env3d = fakeEnv();
  const t3d = await fixtureTruth(env3d, { home: "Deportivo La Coruña", away: "Barcelona", league: "LaLiga", actor: "laliga" });
  detFail = false;
  ok("3d FotMob details 5xx + ESPN in -> fixtureTruth HOLDS unknown (no det, no KO time for the 8-min gate)", !!t3d && t3d.state === "unknown" && t3d.why === "U1-fotmob-down", JSON.stringify(t3d));
  const seal3d = await koSealSource(env3d, { fmId: String(DEP.fmId), day: today, home: DEP.home, away: DEP.away }, t3d, {});
  ok("3d KO does NOT seal from ESPN when FotMob is down (koSealSource null)", seal3d === null, JSON.stringify(seal3d));
  // 3d2. The rescue seal: a truth with source "live" seals as live_fotmob.
  const seal3d2 = await koSealSource(fakeEnv(), { fmId: String(DEP.fmId), day: today, home: DEP.home, away: DEP.away }, { state: "live", source: "live", fmId: DEP.fmId }, {});
  ok("3d2 KO seals from the live rescue (koSealSource live_fotmob)", seal3d2 === "live_fotmob", JSON.stringify(seal3d2));

  // 3e. Store-arrives-late: the rescue (tick 1) and the durable path
  // (tick 2, names fixed) agree on the SAME fixture — and the score-based
  // goalEvKey dedupes regardless of which path posted the goal.
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(DEP, { koMinAgo: 10, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "10'" });
  const env3e = fakeEnv();
  const t3e1 = await fixtureTruth(env3e, { home: "Depor", away: "Barcelona", league: "LaLiga", actor: "laliga" });
  const t3e2 = await fixtureTruth(env3e, { home: "Deportivo La Coruña", away: "Barcelona", league: "LaLiga", actor: "laliga" });
  ok("3e rescue then durable agree on the same fixture (same fmId, same state)", !!t3e1 && !!t3e2 && t3e1.fmId === 5868143 && t3e2.fmId === 5868143 && t3e1.state === "live" && t3e2.state === "live", JSON.stringify([t3e1, t3e2]));
  ok("3e the durable call needs no rescue (source fotmob, no second live_truth_rescue)", t3e2.source !== "live" && (await guardLines(env3e)).filter((l) => l.what === "live_truth_rescue").length === 1, JSON.stringify((await guardLines(env3e)).map((l) => l.what)));
  const gk = goalEvKey(DEP.fmId, "0-1");
  const c1 = await claimOnce(env3e, gk, 48 * 3600, "deportivo");
  const c2 = await claimOnce(env3e, gk, 48 * 3600, "deportivo");
  ok("3e score-based goalEvKey dedupes: first claim wins, second refuses (0 new posts)", c1 === true && c2 === false, `key=${gk} c1=${c1} c2=${c2}`);
}

// ---------- 4. verifyFeedGoal (the feed-level rescue) ----------
{
  // 4a. The feed goal ("Depor" names) verifies through the rescue — the
  // same call that returned U1-no-match before this fix.
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  seedEspnSummary();
  setFixture(DEP, { koMinAgo: 5, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "5'" });
  const env4a = fakeEnv();
  const v4a = await verifyFeedGoal(env4a, { home: "Depor", away: "Barcelona", league: "LaLiga", hs: 0, as: 1 }, "2", "Barcelona", "laliga", "Lamine Yamal");
  ok("4a verifyFeedGoal rescues the map-missing goal (confirmed, mid fm5868143)", !!v4a && v4a.v === "confirmed" && String(v4a.mid) === "5868143", JSON.stringify(v4a));
  // 4b. The no-source shape still holds (never a guessed confirmation).
  // BL-04D E7: "La Coruña" now matches Deportivo La Coruña via teamSame,
  // so the no-source shape is Pontevedra (no fixture in the bundle).
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(DEP, { koMinAgo: 5, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "5'" });
  const env4b = fakeEnv();
  const v4b = await verifyFeedGoal(env4b, { home: "Pontevedra", away: "Barcelona", league: "LaLiga", hs: 0, as: 1 }, "2", "Barcelona", "laliga", "Lamine Yamal");
  ok("4b verifyFeedGoal with no matching fixture holds U1-no-match", !!v4b && v4b.v === "unknown" && v4b.why === "U1-no-match", JSON.stringify(v4b));
}

// ---------- 5. verifyGoalDecide T7 (score-contradiction hold) ----------
{
  // A det whose EVENTS list the Yamal goal but whose HEADER (live score)
  // still reads 0-0: the feed claims a goal the live score does not show.
  const detT7 = (hs, as, liveShort) => ({
    header: {
      teams: [{ name: "Deportivo La Coruña", score: hs }, { name: "Barcelona", score: as }],
      status: { started: true, finished: false, ongoing: true, liveTime: { short: liveShort } },
    },
    content: { matchFacts: { events: { events: [{ type: "Goal", time: 2, isHome: false, player: { name: "Lamine Yamal" }, homeScore: 0, awayScore: 0 }] } } },
  });
  const sc5 = { home: "Deportivo La Coruña", away: "Barcelona", hs: 0, as: 1 };
  // 5a. Header 0-0, clock 12' (well past the 2-min grace) -> HOLD.
  const v5a = verifyGoalDecide(detT7(0, 0, "12'"), sc5, "2", "Barcelona", "Lamine Yamal");
  ok("5a T7 header 0-0 vs goal event 0-1, clock 12' -> hold U6-score-mismatch", !!v5a && v5a.v === "unknown" && v5a.why === "U6-score-mismatch", JSON.stringify(v5a));
  // 5b. Same contradiction, clock 3' (inside the 2-min grace) -> confirms.
  const v5b = verifyGoalDecide(detT7(0, 0, "3'"), sc5, "2", "Barcelona", "Lamine Yamal");
  ok("5b T7 grace: header one tick behind the events (clock 3') -> confirms", !!v5b && v5b.v === "confirmed", JSON.stringify(v5b));
  // 5c. Header caught up (0-1) -> confirms.
  const v5c = verifyGoalDecide(detT7(0, 1, "12'"), sc5, "2", "Barcelona", "Lamine Yamal");
  ok("5c T7 header caught up (0-1) -> confirms", !!v5c && v5c.v === "confirmed", JSON.stringify(v5c));
  // 5d. Header AHEAD of the claim (0-2: the feed missed a goal) -> confirms.
  const v5d = verifyGoalDecide(detT7(0, 2, "12'"), sc5, "2", "Barcelona", "Lamine Yamal");
  ok("5d T7 header ahead of the claim (0-2) -> confirms (earlier goal allowed)", !!v5d && v5d.v === "confirmed", JSON.stringify(v5d));
}

// ---------- 6. mustCover T7: hold N=3, then DROP (never publish) ----------
// Non-dry ticks on a SHARED store: the scmm counter writes are !dry-gated,
// so dry ticks cannot prove the drop. The KO is sealed first, so the goal
// reaches the T7 check (not the ordering gate).
// DEP6: the SAME pairing under a distinct FotMob id — claimOnce keeps a
// process-level memo (CLAIM_MEM), and section 1 already claimed the DEP
// ko keys in this process, so a second sealKo on fm5868143 would return
// false without writing to this block's store (the Auxerre AUX5 pattern).
{
  const DEP6 = { ...DEP, fmId: 5868146, espnId: "401882796" };
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(DEP6, { koMinAgo: 12, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 0, liveShort: "12'" });
  const shared = new Map();
  const mkEnv = () => fakeEnv(Object.fromEntries(shared));
  const syncBack = (e) => { for (const [k, v] of e._store) shared.set(k, v); };
  const seedEnv = mkEnv();
  await sealKo(seedEnv, DEP6);
  syncBack(seedEnv);
  const holds = [];
  let dropTick = 0;
  for (let tick = 1; tick <= 4; tick++) {
    const env = mkEnv();
    seedMcday(env._store, [mcRec(DEP6)]);
    const out = await mustCoverTick(env, false);
    syncBack(env);
    const yamal = out.filter((x) => x && x.kind === "goal" && String(x.min) === "2" && String(x.player || "").includes("Yamal"));
    if (tick <= 3) holds.push(yamal.length >= 1 && yamal.every((r) => r.skip === "score_mismatch"));
    if (tick === 4) dropTick = yamal.length >= 1 && yamal.every((r) => r.skip === "score-mismatch-drop") ? 4 : 0;
    const lines = await guardLines(env);
    if (tick <= 3) ok(`6 tick ${tick}: glitch goal holds (skip score_mismatch)`, yamal.length >= 1 && yamal.every((r) => r.skip === "score_mismatch"), JSON.stringify(yamal));
    if (tick === 4) ok("6 tick 4: glitch goal DROPS after N=3 (skip score-mismatch-drop)", yamal.length >= 1 && yamal.every((r) => r.skip === "score-mismatch-drop"), JSON.stringify(yamal));
    if (tick === 4) ok("6 tick 4: score_mismatch_drop line is logged", lines.some((l) => l.what === "score_mismatch_drop"), JSON.stringify(lines.map((l) => l.what)));
  }
  ok("6 ticks 1-3 all held (no publish, no drop before N=3)", holds.length === 3 && holds.every(Boolean), JSON.stringify(holds));
  ok("6 the drop happened exactly on tick 4", dropTick === 4, `dropTick=${dropTick}`);
  // The dropped goal's marker is claimed, so a later tick cannot resurrect it.
  const markers = [...shared.keys()].filter((k) => String(k).startsWith("mcgoal:5868146:"));
  ok("6 the dropped goal's mcgoal marker is claimed (no resurrection)", markers.length >= 1, JSON.stringify(markers));
}

// ---------- 7. Slot budget T9 (ESPN hang cut at 4s) ----------
{
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(DEP, { koMinAgo: 12, started: false, bundleStarted: false, espnSt: "in", espnDetail: "12'" }); // KO 12 min ago: inside P5's 15-min window (not-started, soft-hold) and past the 8-min gate, so espnLiveCheck runs and hangs
  espnHang = true;
  // Node's AbortSignal.timeout timer is unref'd: with nothing else pending
  // the process exits before the abort fires. Hold the loop open with a
  // keep-alive interval while the hung fetches are cut (production Workers
  // do not have this problem — the request itself keeps the isolate alive).
  const keepAlive = setInterval(() => {}, 1000);
  const t0 = Date.now();
  const env7 = fakeEnv();
  const t7 = await fixtureTruth(env7, { home: "Deportivo La Coruña", away: "Barcelona", league: "LaLiga", actor: "laliga" });
  const elapsed = Date.now() - t0;
  clearInterval(keepAlive);
  espnHang = false;
  ok("7 ESPN hang -> the FotMob verdict stands (not-started, no ESPN override)", !!t7 && t7.state === "not-started", JSON.stringify(t7));
  // espnLiveCheck tries BOTH days (today + yesterday), each cut at 4s:
  // ~8s total for the two attempts, never the 60s slot.
  ok("7 the hung ESPN fetches are cut at ~4s each (elapsed 7s-15s, never the 60s slot)", elapsed >= 7000 && elapsed < 15000, `elapsed=${elapsed}ms`);
  ok("7 exactly two ESPN attempts were made (one per day, no retry loop)", fetchCats.espnSb === 2, `espnSb=${fetchCats.espnSb} cats=${JSON.stringify(fetchCats)}`);
}

// ---------- 8. Outage control (bundle 500 -> unknown, never absent, no truth_miss) ----------
{
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  fmBundleOk = false;
  setFixture(DEP, { koMinAgo: 10, started: true, bundleStarted: true, goals: [YAMAL], hs: 0, as: 1, liveShort: "10'" });
  const env8 = fakeEnv();
  const t8 = await fixtureTruth(env8, { home: "Depor", away: "Barcelona", league: "LaLiga", actor: "laliga" });
  fmBundleOk = true;
  ok("8 FotMob bundle 500 -> unknown+outage (never absent, never a guess)", !!t8 && t8.state === "unknown" && !!t8.outage, JSON.stringify(t8));
  const lines8 = await guardLines(env8);
  ok("8 no truth_miss row on an outage (the miss log is for a loaded bundle only)", !lines8.some((l) => l.what === "truth_miss"), JSON.stringify(lines8.map((l) => l.what)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
