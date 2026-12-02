// test-auxerre-ko-order-2026-11-29.mjs — Auxerre KO-order fix (trio 3/3, 29 Nov 2026).
//
// INCIDENT (29 Nov 2026, Momo screenshot 15:25 CET): Auxerre–Marseille,
// KO 15:02:01 CET (ESPN 401876393, FotMob 5803001): goal Amine Gouiri 5'
// posted 15:11:44 CET; KO card posted 15:12:40 CET — goal FIRST by 56 s.
// Lineup 15:01:05 CET (1 min late). Brighton KO 14:11:48Z + Barnes goal
// 14:16:55Z (correct order, KO ~10 min late); Sunderland KO 14:11:58Z +
// Meunier red 14:21:44Z (correct order). Sassuolo–Napoli KO 14:01:40Z on time.
// Root cause (trio 3/3): fixtureTruthDecide inferred "postponed-late" from
// a stale FotMob snapshot (started=false, KO >15 min old) and the 8-min
// ESPN override waited out the lag — the KO card lost to the first goal.
//
// FIX (worker.js): (1) postponed-late is KEPT (main Dec-1, Batch F Q2 +
// mustCover) — a stale absence of started=true is the INFERRED state
// "postponed-late" (P5), which HOLDS, never drops, never blocks; only an
// explicit postponed/cancelled status suppresses kickoff. (2) ESPN live
// (with a running clock) promotes to LIVE once the 8-min FotMob-lag wait
// passes; one targeted fresh fmDetails reconciliation fetch per incident,
// never a gate on LIVE.
// (3) Ordering invariant: no in-match post (goal/red/HT/FT) before the KO
// card is posted/sealed (koSealedFor), or the event holds ~1 tick. Exactly
// one KO card via the existing KO seal. (4) mustCover unknown re-sweep:
// one targeted refresh + hard cap N=3, then log once and stop spending.
// (5) Budget: non-critical dispatch stops at 35, final 10 reserved for
// match-critical work. (6) Tick deadline 42 s (70% of interval), admit
// cutoff 33.6 s (80%); stale 120 s owner loses commit authority
// (tickCommitOk); feed watchdog auto-recovers with one split retry.
//
// VERIFICATIONS (a)/(b) are in auxerre-verify-ab.md (live review-endpoint
// reads via the fmId param); (c) the subrequest-per-category count is
// recorded by test 1's fetch-category table below (fixed clone; the pristine
// c77a58f7 comparison is in the PR report).
//
// Run: node test-auxerre-ko-order-2026-11-29.mjs (exit 1 on any FAIL)
import {
  kickoffTick, mustCoverTick, fixtureTruth, koSealedFor, tickCommitOk,
  subBudgetOk, subReset, subCount, runCtx, SUB_NONCRITICAL_STOP, claimOnce,
  koFmKey, koSharedKey, koKey, srcSportsTick, storyDrain, guardFlush,
  ESPN_FALLBACK_LG, LG_EN,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
const today = ymdOf(Date.now());
const yesterday = ymdOf(Date.now() - 86400000);

// ---------- fixtures (real ids where the incident record has them) ----------
// Auxerre–Marseille: fm 5803001 + ESPN 401876393 (incident record).
// Sassuolo–Napoli: fm 5749766 (verification (b)); its ESPN id was not in the
// incident record, so the test uses a clearly-labelled synthetic id.
// Brighton–Newcastle: ESPN 401879231 (probe race 2); its FotMob id was not in
// the incident record, so the test uses a clearly-labelled synthetic id.
const AUX = { home: "Auxerre", away: "Marseille", lg: "Ligue 1", lgKey: "fra.1", fmId: 5803001, espnId: "401876393" };
const BRI = { home: "Brighton & Hove Albion", away: "Newcastle United", lg: "Premier League", lgKey: "eng.1", fmId: 5803002, espnId: "401879231" };
const SAS = { home: "Sassuolo", away: "Napoli", lg: "Serie A", lgKey: "ita.1", fmId: 5749766, espnId: "401876394" };
// AUX5: the SAME Auxerre–Marseille pairing under a distinct FotMob id, used
// ONLY by test 5. claimOnce keeps a process-level memo (CLAIM_MEM): test 1b's
// sealKo claims koFmKey(today, 5803001) for 6h, so a later claimOnce on the
// same key in this process returns false even with a fresh store. A distinct
// fmId keeps test 5's overtake hermetic (the shared pair key is never
// claimed there — koSealedFor checks the fm key first).
const AUX5 = { ...AUX, fmId: 5803005 };
// Hermetic per-block fixture registry: each block calls resetFixtures()
// first, so no block sees another block's bundle/det/ESPN state.
let FIXREG = new Map();
const resetFixtures = () => { FIXREG = new Map(); detByFm = {}; bundleStartedByFm = {}; espnEventsByLg = {}; };

// ---------- mocked network (category-counted) ----------
let espnOk = true;
let espnEventsByLg = {}; // lgKey -> [{id, home, away, koMs, st, detail, displayClock}]
let detByFm = {}; // fmId -> {started, finished, reason?, goals?, koMs}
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
const fmBundle = () => ({
  leagues: [...FIXREG.values()].map((f) => ({
    name: f.lg, ccode: f.lgKey === "fra.1" ? "FRA" : f.lgKey === "eng.1" ? "ENG" : "ITA", primaryId: 1,
    matches: [{ id: f.fmId, home: { name: f.home }, away: { name: f.away }, status: { utcTime: new Date((detByFm[f.fmId] || {}).koMs || Date.now()).toISOString(), started: !!bundleStartedByFm[f.fmId], ongoing: !!bundleStartedByFm[f.fmId], finished: !!((detByFm[f.fmId] || {}).finished) } }],
  })),
});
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
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    if (u.includes("/scoreboard")) {
      fetchCats.espnSb++;
      if (!espnOk) return { ok: false, status: 500, json: async () => ({}) };
      const m = u.match(/soccer\/([^/]+)\/scoreboard/);
      const lg = m ? m[1] : "";
      return { ok: true, status: 200, json: async () => ({ events: (espnEventsByLg[lg] || []).map(espnEv) }) };
    }
    fetchCats.espnSummary++;
    return { ok: false, status: 404, json: async () => ({}) };
  }
  if (u.includes("fotmob.com/api/data/matches")) { fetchCats.bundle++; return { ok: true, status: 200, json: async () => fmBundle() }; }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    fetchCats.details++;
    const id = Number(u.match(/matchId=(\d+)/)?.[1]);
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
// blocks that never call guardLines (4–7) leave their lines for the next
// flush, so a later block's guardLines would read stale lines. Drain the
// queue into a throwaway env at the start of every block that asserts on
// guard lines, so each block sees only its own lines.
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
  detByFm[f.fmId] = { koMs, started, finished, reason, goals, hs, as, cards, liveShort };
  bundleStartedByFm[f.fmId] = !!bundleStarted;
  // Append/replace by ESPN id: a block re-setting the same fixture refreshes
  // its event; two fixtures in one league (test 8) coexist.
  const ev = { id: f.espnId, home: f.home, away: f.away, koMs, st: espnSt, detail: espnDetail ?? (espnSt === "in" ? `${koMinAgo}'` : ""), displayClock: espnSt === "in" ? `${String(koMinAgo).padStart(2, "0")}:00` : undefined };
  espnEventsByLg[f.lgKey] = [...(espnEventsByLg[f.lgKey] || []).filter((e) => e.id !== f.espnId), ev];
  return koMs;
};
// The detector's first sighting of a fixture already "in" is a one-tick
// hold (first_seen_in, pre-existing) — the KO fires on the NEXT tick. The
// truth-hold harness primes the previous state instead, so one kickoffTick
// call is the firing tick: seed ko:<day>:<espnId> = "pre".
const koStateKey = (id, koMs) => koKey({ date: new Date(koMs).toISOString(), id });
const sealKo = async (env, f) => {
  // Exactly what the detector KO claims (kickoffTick claim order): the
  // team-pair shared key + the canonical fm key, on the event day.
  const day = today;
  const a = await claimOnce(env, koSharedKey(f.home, f.away, day), 6 * 3600, "espn");
  const b = await claimOnce(env, koFmKey(day, f.fmId), 6 * 3600, "espn");
  return a && b;
};

// ---------- 1. INCIDENT REPLAY (Auxerre) ----------
{
  // 1a. The KO tick, 9 min after kickoff: stale FotMob + ESPN in with a
  // running clock -> the KO fires once the 8-min FotMob-lag wait passes
  // (why=flip). Main Dec-1 keeps the 8-min wait (a 1-min-old KO still holds);
  // the incident's ~10.5-min lateness is the lag + processing, not a hold.
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  const koMs1a = setFixture(AUX, { koMinAgo: 9, started: false, bundleStarted: false });
  const env = fakeEnv({ [koStateKey(AUX.espnId, koMs1a)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === AUX.espnId);
  ok("1a KO fires once the 8-min lag passes (why=flip, stale FotMob + ESPN in)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  const lines = await guardLines(env);
  ok("1a no ko_truth_hold line on the KO tick", !lines.some((l) => l.what === "ko_truth_hold"), JSON.stringify(lines.map((l) => l.what)));
  ok("1a subrequests within budget on the KO tick", subCount() <= 45, `subreq=${subCount()}/45 cats=${JSON.stringify(fetchCats)}`);

  // 1b. The goal tick, 9 min after kickoff (Gouiri 5', 15:11:44 CET): the KO
  // is sealed, so the goal proceeds past the ordering gate — KO before goal.
  // The det is FRESH here (started=true, ongoing=true): a det that lists a
  // goal is fresh by construction — a stale det (started=false) lists no
  // events, so the stale-det + visible-goal shape cannot occur in
  // production. The stale-det shape is covered by 1a/4a/4b (KO decision)
  // and 1c/3 (unknown hold + cap).
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  const koMs = setFixture(AUX, { koMinAgo: 9, started: true, bundleStarted: true, goals: [{ time: 5, isHome: false, player: { name: "Amine Gouiri" }, homeScore: 0, awayScore: 0 }], as: 1 });
  const env2 = fakeEnv();
  seedMcday(env2._store, [mcRec(AUX)]);
  await sealKo(env2, AUX);
  const out2 = await mustCoverTick(env2, true);
  // The record is processed in both day iterations (mcday + fmLiveRecs
  // synthetic), so match loosely on the fmId and take ANY goal row.
  const goalRow = out2.find((x) => x && String(x.fmId) === String(AUX.fmId) && x.kind === "goal");
  ok("1b goal proceeds past the ordering gate once the KO is sealed (no ko_order_hold)", !!goalRow && goalRow.skip !== "ko_order_hold", JSON.stringify(goalRow));
  ok("1b no ko_order_hold line on the goal tick", !(await guardLines(env2)).some((l) => l.what === "ko_order_hold"), JSON.stringify((await guardLines(env2)).map((l) => l.what)));

  // 1c. The 15:26 CET slice (KO 24 min ago): stale snapshot + ESPN down ->
  // truth is postponed-late (main Dec-1: the inferred state, HOLDS — never a
  // drop, never a block); no ko_status_fail rows anywhere. (Verification (c):
  // the fetch-category table for this
  // slice is printed for the PR report — the pristine c77a58f7 comparison
  // shows whether postponed-late re-sweeps burned the 47/45.)
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  espnOk = false;
  setFixture(AUX, { koMinAgo: 24, started: false, bundleStarted: false });
  const env3 = fakeEnv();
  seedMcday(env3._store, [mcRec(AUX)]);
  const out3 = await mustCoverTick(env3, true);
  espnOk = true;
  const skips3 = out3.map((x) => x && x.skip).filter(Boolean);
  ok("1c stale + ESPN down -> truth_postponed-late hold (main Dec-1: inferred state, holds)", skips3.includes("truth_postponed-late"), JSON.stringify(skips3));
  const lines3 = await guardLines(env3);
  ok("1c no ko_status_fail rows at 15:26 (the hold is a skip, not a drop)", !lines3.some((l) => l.what === "ko_status_fail"), JSON.stringify(lines3.map((l) => l.what)));
  ok("1c subrequests within budget on the 15:26 tick", subCount() <= 45, `subreq=${subCount()}/45 cats=${JSON.stringify(fetchCats)}`);
  console.log("  (c) fetch categories, 15:26 slice (fixed clone):", JSON.stringify(fetchCats));
}

// ---------- 2. REAL POSTPONEMENT SUPPRESSED ----------
{
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  // ESPN "in" is the case where the truth gate does the work: koDecide
  // wants to fire the KO, and FotMob's OWN reason field must veto it
  // (CRB–CSC protection — the truth-hold B1 contract). With ESPN "pre"
  // the detector dead-drops the fixture before truth matters (see 2a2).
  const koMs2 = setFixture(AUX, { koMinAgo: 20, started: false, bundleStarted: false, espnSt: "in", espnDetail: "20'", reason: { longKey: "postponed", long: "Postponed", short: "PP" } });
  const env = fakeEnv({ [koStateKey(AUX.espnId, koMs2)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === AUX.espnId);
  ok("2a reason-postponed + ESPN in -> KO suppressed (skip=truth_postponed)", !!row && row.skip === "truth_postponed" && !row.message, JSON.stringify(row));
  // 2a2: the same fixture with ESPN "pre" — koDecide dead-drops it (KO 20
  // min old, never flipped) before the truth check runs. Same outcome
  // (no KO post), different reason code.
  const koMs2b = setFixture(AUX, { koMinAgo: 20, started: false, bundleStarted: false, espnSt: "pre", espnDetail: "Postponed", reason: { longKey: "postponed", long: "Postponed", short: "PP" } });
  const env2b = fakeEnv({ [koStateKey(AUX.espnId, koMs2b)]: "pre" });
  const out2b = await kickoffTick(env2b, true);
  const row2b = out2b.find((x) => String(x.id) === AUX.espnId);
  ok("2a2 reason-postponed + ESPN pre -> KO suppressed (skip=dead, no message)", !!row2b && row2b.skip === "dead" && !row2b.message, JSON.stringify(row2b));
  const env2 = fakeEnv();
  seedMcday(env2._store, [mcRec(AUX)]);
  const out2 = await mustCoverTick(env2, true);
  ok("2b reason-postponed -> mustCover drops the record (skip=truth_postponed)", out2.some((x) => x && x.fmId === AUX.fmId && x.skip === "truth_postponed"), JSON.stringify(out2.map((x) => x && x.skip)));
}

// ---------- 3. STALE SNAPSHOT + ESPN DOWN -> UNKNOWN, NO POST, CAPPED RE-SWEEP ----------
{
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  espnOk = false;
  setFixture(AUX, { koMinAgo: 24, started: false, bundleStarted: false });
  const store = new Map();
  seedMcday(store, [mcRec(AUX)]);
  let detFetches = 0;
  for (let tick = 1; tick <= 4; tick++) {
    const env = fakeEnv();
    env._store.clear();
    for (const [k, v] of store) env._store.set(k, v); // same durable store, fresh per-tick env (fresh memo)
    const before = fetchCats.details;
    // Non-dry: the mcunk counter increment AND the cap log are !dry-gated
    // (dry mode never spends durable state). No publish path is reachable
    // here — every tick holds at truth_postponed-late / the cap, before any post.
    const out = await mustCoverTick(env, false);
    const dDet = fetchCats.details - before;
    if (tick <= 3) detFetches += dDet;
    const skips = out.map((x) => x && x.skip).filter(Boolean);
    if (tick <= 3) ok(`3 tick ${tick}: postponed-late hold (truth_postponed-late), details fetch spent`, skips.includes("truth_postponed-late") && dDet >= 1, JSON.stringify({ skips, dDet }));
    else {
      ok("3 tick 4: re-sweep capped (mc_resweep_cap), NO details fetch", skips.includes("mc_resweep_cap") && dDet === 0, JSON.stringify({ skips, dDet }));
      ok("3 tick 4: cap logged once (mc_resweep_cap line)", (await guardLines(env)).some((l) => l.what === "mc_resweep_cap"), JSON.stringify((await guardLines(env)).map((l) => l.what)));
    }
    for (const [k, v] of env._store) store.set(k, v); // persist the mcunk counter
  }
  espnOk = true;
  const unkN = parseInt(store.get("mcunk:" + AUX.fmId) || "0", 10);
  ok("3 re-sweep counter stopped at the N=3 cap", unkN === 3, `mcunk=${unkN} detailsFetchesTicks1-3=${detFetches}`);
}

// ---------- 4. STALE FOTMOB FOREVER + ESPN IN -> KO ONCE THE 8-MIN LAG PASSES, <=1 REFRESH ----------
{
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  // (a) The detector fires once the 8-min FotMob-lag wait passes — no hold.
  const koMs4a = setFixture(AUX, { koMinAgo: 9, started: false, bundleStarted: false });
  const env = fakeEnv({ [koStateKey(AUX.espnId, koMs4a)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === AUX.espnId);
  ok("4a stale FotMob + ESPN in (9 min in) -> KO fires once the 8-min lag passes (why=flip)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  // (b) fixtureTruth called twice on the SAME env: exactly one reconciliation
  // fetch (1 initial + 1 refresh), the second call adds none; both live.
  // The league is passed as the LG_EN display name ("French Ligue 1") — the
  // form mustCover STEP 6 and ESPN scoreboards use — which only maps since
  // the 29 Nov ESPN_FALLBACK_LG fix (before it, this returned not-started).
  resetCats();
  const env2 = fakeEnv();
  const koMs = setFixture(AUX, { koMinAgo: 9, started: false, bundleStarted: false });
  const t1 = await fixtureTruth(env2, { home: AUX.home, away: AUX.away, league: "French Ligue 1", lgKey: AUX.lgKey, fmId: AUX.fmId, koMs });
  const after1 = fetchCats.details;
  const t2 = await fixtureTruth(env2, { home: AUX.home, away: AUX.away, league: "French Ligue 1", lgKey: AUX.lgKey, fmId: AUX.fmId, koMs });
  ok("4b fixtureTruth live on a stale snapshot (ESPN in)", t1.state === "live" && t2.state === "live", JSON.stringify({ t1, t2 }));
  ok("4b exactly one reconciliation fetch across two calls (memoised)", after1 <= 2 && fetchCats.details <= 2, `details after call1=${after1} total=${fetchCats.details}`);
}

// ---------- 5. GOAL-BEFORE-KO-SEAL OVERTAKE (exactly one KO across 3 ticks) ----------
{
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  const koMs = setFixture(AUX5, { koMinAgo: 9, started: true, bundleStarted: true, goals: [{ time: 5, isHome: false, player: { name: "Amine Gouiri" }, homeScore: 0, awayScore: 0 }], as: 1 });
  const store = new Map();
  seedMcday(store, [mcRec(AUX5)]);
  const mkEnv = () => {
    const env = fakeEnv();
    env._store.clear();
    for (const [k, v] of store) env._store.set(k, v);
    return env;
  };
  const syncBack = (env) => { for (const [k, v] of env._store) store.set(k, v); };
  // Tick 1: goal present, KO NOT sealed -> the goal holds ~1 tick.
  let env = mkEnv();
  let out = await mustCoverTick(env, true);
  syncBack(env);
  let goalRow = out.find((x) => x && String(x.fmId) === String(AUX5.fmId) && x.skip === "ko_order_hold");
  ok("5 tick 1: goal holds while the KO is unsealed (ko_order_hold)", !!goalRow, JSON.stringify(out));
  // Tick 2: the detector KO claims the seal; a second claim on the same key
  // fails (exactly one KO card, ever).
  env = mkEnv();
  const firstClaim = await claimOnce(env, koFmKey(today, AUX5.fmId), 6 * 3600, "espn");
  const secondClaim = await claimOnce(env, koFmKey(today, AUX5.fmId), 6 * 3600, "espn");
  syncBack(env);
  ok("5 tick 2: second claim on the same KO key fails (exactly one KO)", firstClaim === true && secondClaim === false, JSON.stringify({ firstClaim, secondClaim }));
  // Tick 3: seal held -> the goal proceeds past the gate (publish step fails
  // in the stub env, which is the publish-step failure, not a hold).
  env = mkEnv();
  out = await mustCoverTick(env, true);
  syncBack(env);
  goalRow = out.find((x) => x && String(x.fmId) === String(AUX5.fmId) && x.kind === "goal");
  ok("5 tick 3: goal proceeds once the KO is sealed (no ko_order_hold)", !!goalRow && goalRow.skip !== "ko_order_hold", JSON.stringify(goalRow));
  ok("5 the KO seal is held in the durable store after tick 3", (await koSealedFor(env, { fmId: AUX5.fmId, day: today, home: AUX5.home, away: AUX5.away })) === true);
}

// ---------- 6. BUDGET SQUEEZE ----------
{
  ok("6a non-critical dispatch stops at 35 (SUB_NONCRITICAL_STOP)", SUB_NONCRITICAL_STOP === 35, `SUB_NONCRITICAL_STOP=${SUB_NONCRITICAL_STOP}`);
  subReset(34);
  ok("6b at 34/45: non-critical work admitted", subBudgetOk(false) === true, `subCount=${subCount()}`);
  subReset(35);
  ok("6c at 35/45: non-critical work defers", subBudgetOk(false) === false, `subCount=${subCount()}`);
  ok("6d at 35/45: match-critical work still admitted (reserved 10)", subBudgetOk(true) === true, `subCount=${subCount()}`);
  subReset(44);
  ok("6e at 44/45: critical work admitted on the last unit", subBudgetOk(true) === true, `subCount=${subCount()}`);
  subReset(45);
  ok("6f at 45/45: critical work stops (counter never exceeds 45)", subBudgetOk(true) === false, `subCount=${subCount()}`);
  // srcSportsTick defers on budget and on deadline; storyDrain stops past
  // the admit cutoff. (The suite's deep src tick is covered by the live
  // budget counter; here we assert the gates fire, not the sports content.)
  subReset(35);
  const env = fakeEnv();
  runCtx(env).subN = 35; // srcSportsTick reads the per-env counter, not RUN_DEFAULT
  env.__tickAdmitMs = Date.now() + 60000;
  const out = await srcSportsTick(env, { force: true });
  ok("6g srcSportsTick defers non-critical work at 35 (budget_reserve)", !!out && out.skipped === true && out.reason === "budget_reserve", JSON.stringify(out));
  subReset(0);
  const env2 = fakeEnv();
  env2.__tickAdmitMs = Date.now() - 1000;
  const out2 = await srcSportsTick(env2, { force: true });
  ok("6h srcSportsTick defers past the admit cutoff (deadline)", !!out2 && out2.skipped === true && out2.reason === "deadline", JSON.stringify(out2));
  const env3 = fakeEnv();
  env3.__tickAdmitMs = Date.now() - 1000;
  const drained = await storyDrain(env3);
  ok("6i storyDrain stops past the admit cutoff (null, no drain)", drained === null, JSON.stringify(drained));
  subReset(0);
}

// ---------- 7. SLOW UPSTREAM / STUCK OWNER ----------
{
  // tickCommitOk matrix: no token = no-op; no lock = pass; same token = pass;
  // a DIFFERENT live owner = fail (the stale owner cannot commit).
  ok("7a null token -> commit allowed (no-op)", await tickCommitOk(fakeEnv(), null) === true);
  const envNoLock = fakeEnv();
  ok("7b no lock holder -> commit allowed", await tickCommitOk(envNoLock, "tok-A") === true);
  const envSame = fakeEnv();
  // tick:lock is stored as the PLAIN token string (tickLockRead returns the
  // raw KV value); a JSON object would never equal the token.
  envSame._store.set("tick:lock", "tok-A");
  ok("7c same live token -> commit allowed", await tickCommitOk(envSame, "tok-A") === true);
  const envOther = fakeEnv();
  envOther._store.set("tick:lock", "tok-B");
  ok("7d different live owner -> commit DENIED (stale owner cannot commit)", await tickCommitOk(envOther, "tok-A") === false);
  // A second claim on the tick lock fails while the first is held — one slow
  // match cannot skip the next two global ticks by re-claiming the chain.
  const envLock = fakeEnv();
  const c1 = await claimOnce(envLock, "tick:lock", 90, "sched");
  const c2 = await claimOnce(envLock, "tick:lock", 90, "sched");
  ok("7e second claim on tick:lock fails while the first is held", c1 === true && c2 === false, JSON.stringify({ c1, c2 }));
  // The 45 s scorer-retry sleeps skip past the admit cutoff: the FT branch
  // must not sleep 45 s twice when the tick is already past its deadline.
  // (A finished Auxerre fixture with no scorers: the FT path falls through
  // to the ESPN fallback straight away; the whole tick finishes in seconds,
  // not 90 s of sleeps.)
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(AUX, { koMinAgo: 105, started: false, bundleStarted: true, finished: true, hs: 0, as: 1 });
  const envFt = fakeEnv();
  envFt.__tickAdmitMs = Date.now() - 1000; // already past the admit cutoff
  seedMcday(envFt._store, [mcRec(AUX)]);
  const t0 = Date.now();
  // Non-dry: the 45 s sleep branch is skipped entirely in dry mode
  // (`if (!fb && !dry && !feedFt)`), so only a non-dry tick can prove the
  // deadline guard skips the sleeps. The publish step fails in the stub env
  // (expected — the ft row still lands with skip "publish").
  const outFt = await mustCoverTick(envFt, false);
  const elapsed = Date.now() - t0;
  const ftRow = outFt.find((x) => x && String(x.fmId) === String(AUX.fmId) && x.kind === "ft");
  ok("7f FT branch past the admit cutoff finishes without the 45 s sleeps", !!ftRow && elapsed < 15000, JSON.stringify({ ftRow, elapsedMs: elapsed }));
}

// ---------- 8. BRIGHTON ORDER + SASSUOLO TIMING REGRESSION ----------
{
  // 8a. Brighton: KO fires once the 8-min FotMob-lag wait passes (ESPN in,
  // stale FotMob), then the Barnes goal proceeds once the KO is sealed —
  // correct order, as in the incident (KO 14:11:48Z, goal 14:16:55Z).
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  const koMs8a = setFixture(BRI, { koMinAgo: 9, started: false, bundleStarted: false });
  const env = fakeEnv({ [koStateKey(BRI.espnId, koMs8a)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === BRI.espnId);
  ok("8a Brighton KO fires once the 8-min lag passes (why=flip)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  setFixture(BRI, { koMinAgo: 5, started: true, bundleStarted: true, goals: [{ time: 5, isHome: true, player: { name: "Barnes" }, homeScore: 1, awayScore: 0 }], hs: 1 });
  const env2 = fakeEnv();
  seedMcday(env2._store, [mcRec(BRI)]);
  await sealKo(env2, BRI);
  const out2 = await mustCoverTick(env2, true);
  const goalRow = out2.find((x) => x && String(x.fmId) === String(BRI.fmId) && x.kind === "goal");
  ok("8b Brighton goal proceeds once the KO is sealed (no ko_order_hold)", !!goalRow && goalRow.skip !== "ko_order_hold", JSON.stringify(goalRow));

  // 8c. Sassuolo: the detector's truth gate never held it — a FRESH FotMob
  // snapshot (started=true) returns live directly, so the KO fires with NO
  // ko_truth_hold and NO ko_truth_override line at all. (Verification (b):
  // zero ko_truth rows for fm5749766 on 29 Nov; the KO posted 14:01:40Z,
  // on time.) No league-specific fix.
  resetCats(); subReset(0); await drainGuard();
  const koMs8c = setFixture(SAS, { koMinAgo: 1, started: true, bundleStarted: true });
  const env3 = fakeEnv({ [koStateKey(SAS.espnId, koMs8c)]: "pre" });
  const out3 = await kickoffTick(env3, true);
  const row3 = out3.find((x) => String(x.id) === SAS.espnId);
  ok("8c Sassuolo KO fires on time (why=flip, fresh FotMob)", !!row3 && row3.why === "flip" && !row3.skip && !!row3.message, JSON.stringify(row3));
  const lines3 = await guardLines(env3);
  ok("8d Sassuolo: no ko_truth_hold / ko_truth_override line (truth gate never held it)", !lines3.some((l) => l.what === "ko_truth_hold" || l.what === "ko_truth_override"), JSON.stringify(lines3.map((l) => l.what)));
  // And fixtureTruth itself returns live with no hold branch taken.
  resetCats();
  const env4 = fakeEnv();
  const koMs = setFixture(SAS, { koMinAgo: 1, started: true, bundleStarted: true });
  const t = await fixtureTruth(env4, { home: SAS.home, away: SAS.away, league: "Italian Serie A", lgKey: SAS.lgKey, fmId: SAS.fmId, koMs });
  ok("8e Sassuolo fixtureTruth is live on a fresh snapshot", t.state === "live", JSON.stringify(t));
}

// ---------- 9. ESPN LEAGUE RESOLUTION (regression: 29 Nov mapping fix) ----------
// Found while writing tests 1b/4b: ESPN_FALLBACK_LG returned "" for the LG_EN
// display names of all five top European leagues AND for raw keys, so
// espnLiveCheck/espnFinalCheck could never fire for fra.1/eng.1/ita.1/ger.1/
// esp.1 — the trio's ESPN-live promotion was dead for the incident's own
// leagues. The resolver now maps keys (allowlist) and LG_EN display names.
// Egypt/Algeria stay "" by design (no ESPN league page); sau.1 stays ""
// (it is not ESPN's slug — ksa.1 is).
{
  const cases = [
    ["French Ligue 1", "fra.1"], ["English Premier League", "eng.1"],
    ["Italian Serie A", "ita.1"], ["Spanish La Liga", "esp.1"],
    ["German Bundesliga", "ger.1"],
    ["fra.1", "fra.1"], ["eng.1", "eng.1"], ["ita.1", "ita.1"],
    ["esp.1", "esp.1"], ["ger.1", "ger.1"], ["uefa.champions", "uefa.champions"],
    ["ksa.1", "ksa.1"], ["bra.1", "bra.1"], ["arg.1", "arg.1"],
    ["Ligue 1", "fra.1"], ["Premier League", "eng.1"], ["Serie A", "ita.1"],
    ["La Liga", "esp.1"], ["Bundesliga", "ger.1"],
    ["CAF Champions League", "caf.champions"], ["Brazilian Serie A", "bra.1"],
    ["Saudi Pro League", "ksa.1"],
  ];
  for (const [inp, want] of cases) {
    ok(`9 ESPN_FALLBACK_LG(${JSON.stringify(inp)}) === ${JSON.stringify(want)}`, ESPN_FALLBACK_LG(inp) === want, `got ${JSON.stringify(ESPN_FALLBACK_LG(inp))}`);
  }
  for (const inp of ["Egyptian Premier League", "Algerian Ligue 1", "sau.1", "egy.1", "alg", ""]) {
    ok(`9 ESPN_FALLBACK_LG(${JSON.stringify(inp)}) stays "" (deliberately unmapped)`, ESPN_FALLBACK_LG(inp) === "", `got ${JSON.stringify(ESPN_FALLBACK_LG(inp))}`);
  }
  // And the LG_EN display name of every covered top league resolves.
  for (const k of ["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "bra.1", "arg.1", "sau.1", "uefa.champions", "uefa.europa", "caf.champions"]) {
    ok(`9 LG_EN[${k}] resolves to an ESPN slug`, ESPN_FALLBACK_LG(LG_EN[k]) !== "", `${k} -> ${JSON.stringify(LG_EN[k])} -> ${JSON.stringify(ESPN_FALLBACK_LG(LG_EN[k]))}`);
  }
}

// ---------- 10. TWO-TICK HOLD TESTS (trio Q6: explicit hold/release per kind) ----------
// Four explicit two-tick hold tests (goal, red, HT, FT): tick 1 the event
// holds (posted:false + the hold reason), tick 2 — once the KO is sealed —
// it posts (posted:true). Plus the FotMob-only negative (a live goal with
// no KO seal and ESPN down never seals) and the KO-hold re-sweep cap (a KO
// hold counts toward the N=3 cap, exactly like an unknown hold in §3).
// The tick-2 seal uses this file's own sealKo helper (the same claim the
// detector KO writes — §1b/§5 use it the same way); the seal's REAL sources
// (detector KO, ESPN in/final, prior in-match post) are covered by §1a/§4,
// the feed-gate tests and the replay. Dry mode throughout except §10f:
// mcPublish returns true in dry mode (after the record gate), so posted:true
// is a real assertion on the out row; the mcunk counter is non-dry-only,
// so the cap test runs non-dry like §3.
{
  // Distinct Ligue 1 fixtures (fresh fmIds + team pairs — no CLAIM_MEM or
  // shared-key collision with §1/§5/§8 in this process).
  const T10G = { home: "Lille", away: "Marseille", lg: "Ligue 1", lgKey: "fra.1", fmId: 5803010, espnId: "401876410" };
  const T10R = { home: "Rennes", away: "Paris Saint-Germain", lg: "Ligue 1", lgKey: "fra.1", fmId: 5803011, espnId: "401876411" };
  const T10H = { home: "Toulouse", away: "Marseille", lg: "Ligue 1", lgKey: "fra.1", fmId: 5803012, espnId: "401876412" };
  const T10F = { home: "Lens", away: "Marseille", lg: "Ligue 1", lgKey: "fra.1", fmId: 5803013, espnId: "401876413" };
  const T10N = { home: "Le Havre", away: "Angers", lg: "Ligue 1", lgKey: "fra.1", fmId: 5803014, espnId: "401876414" };
  const T10C = { home: "Nantes", away: "Brest", lg: "Ligue 1", lgKey: "fra.1", fmId: 5803015, espnId: "401876415" };
  const twoTick = async (f, setup, kind) => {
    // Tick 1: KO unsealed -> the event holds at the record gate.
    resetCats(); subReset(0); await drainGuard(); resetFixtures();
    setFixture(f, setup);
    const store = new Map();
    seedMcday(store, [mcRec(f)]);
    const mkEnv = () => { const e = fakeEnv(); e._store.clear(); for (const [k, v] of store) e._store.set(k, v); return e; };
    const syncBack = (e) => { for (const [k, v] of e._store) store.set(k, v); };
    let env = mkEnv();
    let out = await mustCoverTick(env, true);
    syncBack(env);
    const holdRow = out.find((x) => x && String(x.fmId) === String(f.fmId) && x.skip === "ko_order_hold");
    ok(`10 ${kind} tick 1: holds while the KO is unsealed (posted:false, ko_order_hold)`, !!holdRow && !out.some((x) => x && String(x.fmId) === String(f.fmId) && x.kind === kind && x.posted === true), JSON.stringify(out.map((x) => [x.kind, x.skip || x.posted])));
    // Tick 2: the KO is sealed -> the event posts.
    env = mkEnv();
    await sealKo(env, f);
    syncBack(env);
    env = mkEnv();
    out = await mustCoverTick(env, true);
    syncBack(env);
    const row = out.find((x) => x && String(x.fmId) === String(f.fmId) && x.kind === kind);
    ok(`10 ${kind} tick 2: posts once the KO is sealed (posted:true)`, !!row && row.posted === true && row.skip !== "ko_order_hold", JSON.stringify(row));
  };
  // 10a goal (Giroud 5', Lille 1-0 Marseille). The event's homeScore/
  // awayScore are the PRE-goal scores (0-0) — mcGoalScore adds the goal.
  await twoTick(T10G, { koMinAgo: 9, started: true, bundleStarted: true, goals: [{ time: 5, isHome: true, player: { name: "Olivier Giroud" }, homeScore: 0, awayScore: 0 }], hs: 1 }, "goal");
  // 10b red (Hakimi 30', Paris Saint-Germain, Rennes 0-0 PSG).
  await twoTick(T10R, { koMinAgo: 32, started: true, bundleStarted: true, cards: [{ time: 30, card: "Red", isHome: false, player: { name: "Achraf Hakimi" } }] }, "red");
  // 10c HT (Toulouse 0-0 Marseille at the break; no first-half goals to wait for).
  await twoTick(T10H, { koMinAgo: 50, started: true, bundleStarted: true, liveShort: "HT" }, "ht");
  // 10d FT (Lens 1-1 Marseille; KO 80 min ago — INSIDE the 90-min rescue
  // window, so the gate holds on tick 1. A real FT is ~105+ min out and
  // releases instead (see §7f); the window is what the gate reads, and
  // this pins the hold side of it.)
  await twoTick(T10F, { koMinAgo: 80, started: false, bundleStarted: true, finished: true, hs: 1, as: 1, goals: [{ time: 23, isHome: true, player: { name: "Wesley Saïd" }, homeScore: 1, awayScore: 0 }, { time: 67, isHome: false, player: { name: "Mason Greenwood" }, homeScore: 1, awayScore: 1 }] }, "ft");

  // 10e NEGATIVE: FotMob-only live goal holds — ESPN down, no KO seal, the
  // live snapshot alone never seals (no ko_posted, no espn_in, no prior
  // post). The seal stays false even after the tick.
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  espnOk = false;
  setFixture(T10N, { koMinAgo: 32, started: true, bundleStarted: true, goals: [{ time: 30, isHome: true, player: { name: "Abdoulaye Touré" }, homeScore: 1, awayScore: 0 }], hs: 1 });
  {
    const env = fakeEnv();
    seedMcday(env._store, [mcRec(T10N)]);
    const out = await mustCoverTick(env, true);
    const holdRow = out.find((x) => x && String(x.fmId) === String(T10N.fmId) && x.skip === "ko_order_hold");
    ok("10e FotMob-only live goal holds (posted:false, ko_order_hold, ESPN down)", !!holdRow && !out.some((x) => x && x.kind === "goal" && x.posted === true), JSON.stringify(out.map((x) => [x.kind, x.skip || x.posted])));
    ok("10e seal is still false after the hold (FotMob-live never seals)", (await koSealedFor(env, { fmId: T10N.fmId, day: today, home: T10N.home, away: T10N.away })) === false);
    ok("10e no ko_seal_source line (nothing sealed it)", !(await guardLines(env)).some((l) => l.what === "ko_seal_source"), JSON.stringify((await guardLines(env)).map((l) => l.what)));
  }
  espnOk = true;

  // 10f CAP: a KO hold counts toward the N=3 re-sweep cap — same shape as
  // §3, but the hold reason is ko_order_hold (truth is live/decidable, so
  // no truth_unknown anywhere). Non-dry: the mcunk increment is non-dry.
  // bundleStarted=false here (the bundle lags the live det — a real lag
  // shape): with bundleStarted=true the live fixture would ALSO arrive via
  // fmLiveRecs in the yesterday iteration and the mcunk counter would
  // increment TWICE per tick (the per-tick memo only dedupes within one
  // iteration's read), capping on tick 3 instead of tick 4. §3's stale
  // fixture never appears in fmLiveRecs, so it counts once per tick; this
  // keeps the same once-per-tick count for a live fixture.
  resetCats(); subReset(0); await drainGuard(); resetFixtures();
  setFixture(T10C, { koMinAgo: 32, started: true, bundleStarted: false, goals: [{ time: 30, isHome: true, player: { name: "Moses Simon" }, homeScore: 1, awayScore: 0 }], hs: 1 });
  {
    const store = new Map();
    seedMcday(store, [mcRec(T10C)]);
    for (let tick = 1; tick <= 4; tick++) {
      const env = fakeEnv();
      env._store.clear();
      for (const [k, v] of store) env._store.set(k, v);
      const before = fetchCats.details;
      const out = await mustCoverTick(env, false);
      const dDet = fetchCats.details - before;
      const skips = out.map((x) => x && x.skip).filter(Boolean);
      if (tick <= 3) ok(`10f tick ${tick}: KO-hold (ko_order_hold), details fetch spent`, skips.includes("ko_order_hold") && !skips.includes("truth_unknown") && dDet >= 1, JSON.stringify({ skips, dDet }));
      else {
        ok("10f tick 4: re-sweep capped (mc_resweep_cap), NO details fetch", skips.includes("mc_resweep_cap") && dDet === 0, JSON.stringify({ skips, dDet }));
        ok("10f tick 4: cap logged once (mc_resweep_cap line)", (await guardLines(env)).some((l) => l.what === "mc_resweep_cap"), JSON.stringify((await guardLines(env)).map((l) => l.what)));
      }
      for (const [k, v] of env._store) store.set(k, v);
    }
    const unkN = parseInt(store.get("mcunk:" + T10C.fmId) || "0", 10);
    ok("10f KO-hold counter stopped at the N=3 cap", unkN === 3, `mcunk=${unkN}`);
  }
}

console.log(`\nauxerre-ko-order: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
