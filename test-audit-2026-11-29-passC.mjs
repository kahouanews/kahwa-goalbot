// test-audit-2026-11-29-passC.mjs — Pass C E11: FT stats final verifier (L0–L5).
//
// INCIDENT (28 Nov 2026): Brentford's FT card rendered FotMob's FirstHalf block
// as final (All == FirstHalf exactly, onT 3 vs 4 goals). The old guard only
// rejected All == FirstHalf when the EVENT list showed 2nd-half goals — the
// goals arrived late (goal_late_post Ajer 82' 16:50Z, dup_event x2 16:53Z, FT
// post 17:03Z), so the guard never fired (Q4: UNDECIDABLE from the log, design
// ships cause-independent). The new verifier is goal-free: L0 floor + L1
// preconditions + L2 scoreline consistency + L3 additivity + L4 KV stability
// (ftstat:<fmid>, identical hash >=120s) + L5 ESPN at the deadline only.
// The FT post is NEVER delayed past the deadline: hold is bounded (attempt>=3
// or FT+12min from firstSeen), then the plain FT card ships.
//
// FIX (worker.js): verifyFtStats(det, st, kind, ctx) is DUAL-MODE — no ctx
// keeps the legacy sync contract (HT path + test-ft-stats-period-2026-11-24
// pins it); with ctx it runs the async L0–L5 path. ftAllNotLanded stays
// behind the legacy path only; the FT path uses the goal-free ftStatsHoldable.
// Sampling hooks in verifyFeedFt + mustCoverTick record the All-block hash on
// every finished fetch, so firstSeen predates compose in the normal case.
//
// Run: node test-audit-2026-11-29-passC.mjs
import { espnStatsFor, fmStatsFrom, verifyFtStats } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- canned FotMob matchDetails (same builders as test-ft-stats-period-2026-11-24) ----------
const mkItem = (key, h, a) => ({ title: key, key, stats: [h, a], rawStats: [{ value: h }, { value: a }], format: "integer", type: "text" });
const mkPeriod = ({ poss, shots, onT, corners, passes, acc }) => ({ stats: [{ stats: [
  mkItem("BallPossesion", poss[0], poss[1]),
  mkItem("total_shots", shots[0], shots[1]),
  mkItem("ShotsOnTarget", onT[0], onT[1]),
  mkItem("corners", corners[0], corners[1]),
  { title: "Accurate passes", key: "accurate_passes", stats: [`${acc[0][0]} (${Math.round((acc[0][0] / acc[0][1]) * 100)}%)`, `${acc[1][0]} (${Math.round((acc[1][0] / acc[1][1]) * 100)}%)`], rawStats: [{ value: acc[0][0], total: acc[0][1] }, { value: acc[1][0], total: acc[1][1] }], format: "integerWithPercentage", type: "text" },
  { title: "Passes", key: "passes", stats: [null, null], rawStats: [null, null], type: "title" },
  mkItem("passes", passes[0], passes[1]),
] }] });
const P = (poss, shots, onT, corners) => mkPeriod({ poss, shots, onT, corners, passes: [300, 250], acc: [[270, 300], [200, 250]] });
const mkDet = ({ finished = true, periods, goals = [], home = "Brentford", away = "Manchester United", hs = 4, as = 0 } = {}) => ({
  header: { status: { finished, started: true, scoreStr: `${hs} - ${as}` }, teams: [{ name: home, score: hs }, { name: away, score: as }] },
  content: { stats: { Periods: periods }, matchFacts: { events: { events: goals.map((g) => ({ ...g, type: "Goal", timeStr: `${g.time}'` })) } } },
});
const T0 = new Date("2026-11-28T17:00:00Z").getTime();

// ---------- mock env (Map KV, same shape as test-ft-stats-period-2026-11-24) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  return { ...vars, STATE, _store: store };
}

// ---------- stub fetch: ESPN scoreboard + summary only (L5); everything else 404 ----------
const realFetch = globalThis.fetch;
let espnSummary = null; // set per L5 test: {home:{poss,shots,onT,corners}, away:{...}}
const jsonOk = (j) => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => j });
globalThis.fetch = async (u) => {
  const s = String(u);
  if (s.includes("site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard?dates=")) {
    return jsonOk({ events: [{ id: "777001", date: "2026-11-28T15:00:00Z", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Arsenal" } }, { homeAway: "away", team: { displayName: "Chelsea" } }] }] }] });
  }
  if (s.includes("site.api.espn.com/apis/site/v2/sports/soccer/eng.1/summary?event=777001") && espnSummary) {
    const team = (homeAway, name, o) => ({ homeAway, team: { displayName: name }, statistics: [
      { name: "possessionPct", displayValue: String(o.poss) }, { name: "passPct", displayValue: "0.85" },
      { name: "totalShots", displayValue: String(o.shots) }, { name: "shotsOnTarget", displayValue: String(o.onT) },
      { name: "totalPasses", displayValue: "500" }, { name: "wonCorners", displayValue: String(o.corners) } ] });
    return jsonOk({ boxscore: { teams: [team("home", "Arsenal", espnSummary.home), team("away", "Chelsea", espnSummary.away)] } });
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
};

// ---------- call helper: the async FT path, always with ctx ----------
const SC_BRE = { home: "Brentford", away: "Manchester United", league: "Premier League", hs: "4", as: "0" };
const vft = (env, det, st, o = {}) => verifyFtStats(det, st, "ft", {
  env, fmid: o.fmid || "5795532", goals: o.goals || { home: 4, away: 0 },
  nowMs: o.nowMs || T0, attempt: o.attempt || 0, day: o.day || "20261128",
  sc: o.sc || SC_BRE, dry: false,
});

// ---------- A. Brentford / Q4 regression: exact-FH det, goals known only via the late path ----------
// The det's event list is EMPTY (the goals arrived via goal_late_post/dup_event,
// never in the det's events at verify time) — the hold must come from L2
// (onT 3 < 4 goals), never from the event list.
const BRENTFORD_PERIODS = {
  FirstHalf: P([48, 52], [7, 5], [3, 1], [2, 1]),
  All: P([48, 52], [7, 5], [3, 1], [2, 1]), // byte-identical to FirstHalf
  SecondHalf: P([50, 50], [4, 3], [2, 0], [1, 1]),
};
const DET_BRENTFORD = mkDet({ periods: BRENTFORD_PERIODS, goals: [] });
const ST_BRENTFORD = fmStatsFrom(DET_BRENTFORD, "ft", SC_BRE);
{
  const env = makeEnv();
  const first = await vft(env, DET_BRENTFORD, ST_BRENTFORD, { goals: { home: 4, away: 0 } });
  check("A1 first sight holds on the L0 floor (too-fresh)", first.ok === false && first.why === "ft-stats-too-fresh" && first.decision === "hold", JSON.stringify(first));
  const second = await vft(env, DET_BRENTFORD, ST_BRENTFORD, { goals: { home: 4, away: 0 }, nowMs: T0 + 181000 });
  check("A1 Q4 regression: Brentford exact-FH det + events empty -> score-inconsistent hold (L2, goal-free)", second.ok === false && second.why === "ft-stats-score-inconsistent" && second.decision === "hold", JSON.stringify(second));
}
{
  // A2: same det, but the 2nd-half goals ARE in the event list — the verdict must not change (the event list is never consulted)
  const env = makeEnv();
  const det2 = mkDet({ periods: BRENTFORD_PERIODS, goals: [{ time: 82, isHome: true, player: { name: "Ajer" } }, { time: 91, isHome: true, player: { name: "Schade" } }] });
  const st2 = fmStatsFrom(det2, "ft", SC_BRE);
  await vft(env, det2, st2, { goals: { home: 4, away: 0 } });
  const second = await vft(env, det2, st2, { goals: { home: 4, away: 0 }, nowMs: T0 + 181000 });
  check("A2 same det with 2H goals listed -> still score-inconsistent hold (event list irrelevant)", second.ok === false && second.why === "ft-stats-score-inconsistent", JSON.stringify(second));
}

// ---------- B. L3 additivity ----------
{
  // B1: SH non-zero + All==FH + consistent scoreline -> stale hold (all_eq_fh)
  const env = makeEnv();
  const periods = { FirstHalf: P([55, 45], [8, 6], [2, 1], [3, 2]), All: P([55, 45], [8, 6], [2, 1], [3, 2]), SecondHalf: P([50, 50], [3, 2], [1, 0], [1, 1]) };
  const det = mkDet({ periods, goals: [], home: "Hamburg", away: "St. Pauli", hs: 0, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Hamburg", away: "St. Pauli" });
  await vft(env, det, st, { goals: { home: 0, away: 0 }, sc: { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" } });
  const second = await vft(env, det, st, { goals: { home: 0, away: 0 }, nowMs: T0 + 181000, sc: { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" } });
  check("B1 SH non-zero + All==FH -> stale-vs-FirstHalf hold", second.ok === false && second.why === "ft-stats-stale-vs-FirstHalf" && second.decision === "hold", JSON.stringify(second));
}
{
  // B2: Hamburg 0-0 mid-2H partial (All < FH+SH) -> partial hold
  const env = makeEnv();
  const periods = { FirstHalf: P([55, 45], [6, 5], [1, 1], [2, 1]), All: P([55, 45], [8, 6], [1, 1], [2, 1]), SecondHalf: P([50, 50], [4, 3], [1, 0], [1, 1]) };
  const det = mkDet({ periods, goals: [], home: "Hamburg", away: "St. Pauli", hs: 0, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Hamburg", away: "St. Pauli" });
  await vft(env, det, st, { goals: { home: 0, away: 0 }, sc: { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" } });
  const second = await vft(env, det, st, { goals: { home: 0, away: 0 }, nowMs: T0 + 181000, sc: { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" } });
  check("B2 Hamburg 0-0 mid-2H partial -> partial hold", second.ok === false && second.why === "ft-stats-partial" && second.decision === "hold", JSON.stringify(second));
}
{
  // B3: Elche late-2H partial -> partial hold (1-0, L2 passes: onT 2 >= 1)
  const env = makeEnv();
  const periods = { FirstHalf: P([58, 42], [7, 5], [2, 1], [3, 1]), All: P([58, 42], [9, 7], [2, 1], [3, 2]), SecondHalf: P([55, 45], [4, 3], [1, 0], [1, 1]) };
  const det = mkDet({ periods, goals: [{ time: 67, isHome: true, player: { name: "Elche scorer" } }], home: "Elche", away: "Getafe", hs: 1, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Elche", away: "Getafe" });
  await vft(env, det, st, { goals: { home: 1, away: 0 }, sc: { home: "Elche", away: "Getafe", league: "La Liga", hs: "1", as: "0" } });
  const second = await vft(env, det, st, { goals: { home: 1, away: 0 }, nowMs: T0 + 181000, sc: { home: "Elche", away: "Getafe", league: "La Liga", hs: "1", as: "0" } });
  check("B3 Elche late-2H partial -> partial hold", second.ok === false && second.why === "ft-stats-partial", JSON.stringify(second));
}
{
  // B4: 0-0 dead second half (All==FH, SH all-zero) -> RENDER (0-0-safe)
  const env = makeEnv();
  const periods = { FirstHalf: P([55, 45], [8, 6], [2, 1], [3, 2]), All: P([55, 45], [8, 6], [2, 1], [3, 2]), SecondHalf: P([50, 50], [0, 0], [0, 0], [0, 0]) };
  const det = mkDet({ periods, goals: [], home: "Hamburg", away: "St. Pauli", hs: 0, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Hamburg", away: "St. Pauli" });
  await vft(env, det, st, { goals: { home: 0, away: 0 }, sc: { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" } });
  const second = await vft(env, det, st, { goals: { home: 0, away: 0 }, nowMs: T0 + 181000, sc: { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" } });
  check("B4 0-0 dead 2H (All==FH, SH all-zero) -> render", second.ok === true && second.decision === "render", JSON.stringify(second));
}
{
  // B5: ET/penalties — All >= FH+SH holds -> RENDER
  const env = makeEnv();
  const periods = { FirstHalf: P([55, 45], [14, 8], [3, 1], [4, 2]), All: P([55, 45], [30, 15], [7, 3], [8, 4]), SecondHalf: P([55, 45], [16, 7], [4, 2], [4, 2]) };
  const det = mkDet({ periods, goals: [{ time: 50, isHome: true, player: { name: "A" } }, { time: 95, isHome: false, player: { name: "B" } }], home: "Real Madrid", away: "PSV Eindhoven", hs: 2, as: 2 });
  const st = fmStatsFrom(det, "ft", { home: "Real Madrid", away: "PSV Eindhoven" });
  await vft(env, det, st, { goals: { home: 2, away: 2 }, sc: { home: "Real Madrid", away: "PSV Eindhoven", league: "UEFA Champions League", hs: "2", as: "2" } });
  const second = await vft(env, det, st, { goals: { home: 2, away: 2 }, nowMs: T0 + 181000, sc: { home: "Real Madrid", away: "PSV Eindhoven", league: "UEFA Champions League", hs: "2", as: "2" } });
  check("B5 ET/penalties All >= FH+SH -> render", second.ok === true && second.decision === "render", JSON.stringify(second));
}

// ---------- C. L4 stability ----------
{
  // C1: Hamburg 0-0 true final, identical hash 181s apart -> RENDER
  const env = makeEnv();
  const periods = { FirstHalf: P([55, 45], [6, 5], [1, 1], [2, 1]), All: P([55, 45], [10, 8], [2, 1], [3, 2]), SecondHalf: P([50, 50], [4, 3], [1, 0], [1, 1]) };
  const det = mkDet({ periods, goals: [], home: "Hamburg", away: "St. Pauli", hs: 0, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Hamburg", away: "St. Pauli" });
  await vft(env, det, st, { goals: { home: 0, away: 0 }, sc: { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" } });
  const second = await vft(env, det, st, { goals: { home: 0, away: 0 }, nowMs: T0 + 181000, sc: { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" } });
  check("C1 Hamburg 0-0 true final, hash stable 181s -> render", second.ok === true && second.why === "ft-stats-final", JSON.stringify(second));
}
{
  // C2: Elche true final stable -> RENDER
  const env = makeEnv();
  const periods = { FirstHalf: P([58, 42], [7, 5], [2, 1], [3, 1]), All: P([58, 42], [11, 8], [3, 1], [4, 2]), SecondHalf: P([55, 45], [4, 3], [1, 0], [1, 1]) };
  const det = mkDet({ periods, goals: [{ time: 67, isHome: true, player: { name: "Elche scorer" } }], home: "Elche", away: "Getafe", hs: 1, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Elche", away: "Getafe" });
  await vft(env, det, st, { goals: { home: 1, away: 0 }, sc: { home: "Elche", away: "Getafe", league: "La Liga", hs: "1", as: "0" } });
  const second = await vft(env, det, st, { goals: { home: 1, away: 0 }, nowMs: T0 + 181000, sc: { home: "Elche", away: "Getafe", league: "La Liga", hs: "1", as: "0" } });
  check("C2 Elche true final stable -> render", second.ok === true && second.decision === "render", JSON.stringify(second));
}
{
  // C3: hash moved recently (All updated between ticks) -> not-stable hold
  const env = makeEnv();
  const periodsV1 = { FirstHalf: P([55, 45], [6, 5], [1, 1], [2, 1]), All: P([55, 45], [10, 8], [2, 1], [3, 2]), SecondHalf: P([50, 50], [4, 3], [1, 0], [1, 1]) };
  const periodsV2 = { FirstHalf: P([55, 45], [6, 5], [1, 1], [2, 1]), All: P([55, 45], [11, 8], [2, 1], [3, 2]), SecondHalf: P([50, 50], [4, 3], [1, 0], [1, 1]) };
  const det1 = mkDet({ periods: periodsV1, goals: [], home: "Hamburg", away: "St. Pauli", hs: 0, as: 0 });
  const det2 = mkDet({ periods: periodsV2, goals: [], home: "Hamburg", away: "St. Pauli", hs: 0, as: 0 });
  const st1 = fmStatsFrom(det1, "ft", { home: "Hamburg", away: "St. Pauli" });
  const st2 = fmStatsFrom(det2, "ft", { home: "Hamburg", away: "St. Pauli" });
  const sc = { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" };
  await vft(env, det1, st1, { goals: { home: 0, away: 0 }, sc });
  // The 2nd observation must be >=180s after firstSeen or L0 (correctly) fires
  // first — the hash-move is what L4 catches once the floor has passed.
  const second = await vft(env, det2, st2, { goals: { home: 0, away: 0 }, nowMs: T0 + 181000, sc });
  check("C3 All hash moved at the 2nd observation -> not-stable hold", second.ok === false && second.why === "ft-stats-not-stable" && second.decision === "hold", JSON.stringify(second));
}

// ---------- D. Deadline + L5 ESPN ----------
{
  // D1: stable-but-partial at attempt 3, no ESPN -> drop (plain FT card, post NOT delayed)
  const env = makeEnv();
  await env.STATE.put("ftstats_hold:5795532", "2");
  const periods = { FirstHalf: P([55, 45], [6, 5], [1, 1], [2, 1]), All: P([55, 45], [8, 6], [1, 1], [2, 1]), SecondHalf: P([50, 50], [4, 3], [1, 0], [1, 1]) };
  const det = mkDet({ periods, goals: [], home: "Hamburg", away: "St. Pauli", hs: 0, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Hamburg", away: "St. Pauli" });
  const sc = { home: "Hamburg", away: "St. Pauli", league: "Bundesliga", hs: "0", as: "0" };
  await vft(env, det, st, { goals: { home: 0, away: 0 }, sc });
  const r = await vft(env, det, st, { goals: { home: 0, away: 0 }, nowMs: T0 + 181000, attempt: 2, sc });
  check("D1 stable-but-partial at attempt 3, no ESPN -> drop (not hold)", r.ok === false && r.decision === "drop" && r.why === "ft-stats-unproven", JSON.stringify(r));
}
{
  // D2: ESPN agrees (poss 52.2 -> 52 vs FM 52) -> espn-proof RENDER
  const env = makeEnv();
  await env.STATE.put("ftstats_hold:5795532", "2");
  espnSummary = { home: { poss: 52.2, shots: 8, onT: 2, corners: 3 }, away: { poss: 47.8, shots: 6, onT: 1, corners: 2 } };
  const periods = { FirstHalf: P([55, 45], [6, 5], [1, 1], [2, 1]), All: P([52, 48], [8, 6], [2, 1], [3, 2]), SecondHalf: P([50, 50], [4, 3], [1, 0], [1, 1]) };
  const det = mkDet({ periods, goals: [{ time: 67, isHome: true, player: { name: "Saka" } }], home: "Arsenal", away: "Chelsea", hs: 1, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Arsenal", away: "Chelsea" });
  const sc = { home: "Arsenal", away: "Chelsea", league: "Premier League", hs: "1", as: "0" };
  await vft(env, det, st, { goals: { home: 1, away: 0 }, sc });
  const r = await vft(env, det, st, { goals: { home: 1, away: 0 }, nowMs: T0 + 181000, attempt: 2, sc });
  check("D2 ESPN agrees at deadline (52.2->52 vs 52) -> espn-proof render", r.ok === true && r.why === "ft-stats-espn-proof" && r.decision === "render", JSON.stringify(r));
  espnSummary = null;
}
{
  // D3: ESPN disagrees (poss 59 vs FM 54) -> espn-veto DROP
  const env = makeEnv();
  await env.STATE.put("ftstats_hold:5795532", "2");
  espnSummary = { home: { poss: 59, shots: 8, onT: 2, corners: 3 }, away: { poss: 41, shots: 6, onT: 1, corners: 2 } };
  const periods = { FirstHalf: P([55, 45], [6, 5], [1, 1], [2, 1]), All: P([54, 46], [8, 6], [2, 1], [3, 2]), SecondHalf: P([50, 50], [4, 3], [1, 0], [1, 1]) };
  const det = mkDet({ periods, goals: [{ time: 67, isHome: true, player: { name: "Saka" } }], home: "Arsenal", away: "Chelsea", hs: 1, as: 0 });
  const st = fmStatsFrom(det, "ft", { home: "Arsenal", away: "Chelsea" });
  const sc = { home: "Arsenal", away: "Chelsea", league: "Premier League", hs: "1", as: "0" };
  await vft(env, det, st, { goals: { home: 1, away: 0 }, sc });
  const r = await vft(env, det, st, { goals: { home: 1, away: 0 }, nowMs: T0 + 181000, attempt: 2, sc });
  check("D3 ESPN disagrees at deadline (59 vs 54) -> espn-veto drop", r.ok === false && r.why === "ft-stats-espn-veto" && r.decision === "drop", JSON.stringify(r));
  espnSummary = null;
}

// ---------- E. L1 / ESPN-only / HT / edge cases ----------
{
  // E1: det null, fm-sourced stats -> no_det hold
  const env = makeEnv();
  const st = fmStatsFrom(DET_BRENTFORD, "ft", SC_BRE);
  const r = await vft(env, null, st, { goals: { home: 4, away: 0 } });
  check("E1 det null, fm-sourced -> no_det hold", r.ok === false && r.why === "ft-stats-nodet" && r.decision === "hold", JSON.stringify(r));
}
{
  // E2: det null, ESPN-sourced stats -> render (L1+L2 only)
  const env = makeEnv();
  const espnSt = { home: { poss: "58", shots: "15", onTarget: "6", passes: "512", passPct: "87", corners: "7" }, away: { poss: "42", shots: "9", onTarget: "3", passes: "401", passPct: "81", corners: "4" } };
  const r = await vft(env, null, espnSt, { goals: { home: 2, away: 1 }, sc: { home: "Arsenal", away: "Chelsea", league: "Premier League", hs: "2", as: "1" } });
  check("E2 det null, ESPN-sourced -> render (L1+L2 only)", r.ok === true && r.decision === "render", JSON.stringify(r));
}
{
  // E3: ESPN-only fixture (det present, ESPN stats) -> L1+L2 only; inconsistent scoreline still holds
  const env = makeEnv();
  const espnSt = { home: { poss: "58", shots: "15", onTarget: "6", passes: "512", passPct: "87", corners: "7" }, away: { poss: "42", shots: "9", onTarget: "3", passes: "401", passPct: "81", corners: "4" } };
  const sc = { home: "Arsenal", away: "Chelsea", league: "Premier League", hs: "2", as: "1" };
  const ok = await vft(env, DET_BRENTFORD, espnSt, { goals: { home: 2, away: 1 }, sc });
  check("E3 ESPN-only fixture, consistent scoreline -> render (no L3/L4 on ESPN stats)", ok.ok === true && ok.decision === "render", JSON.stringify(ok));
  const bad = await vft(env, DET_BRENTFORD, espnSt, { goals: { home: 9, away: 1 }, sc });
  check("E3 ESPN-only fixture, inconsistent scoreline (onT 6 < 9) -> L2 hold", bad.ok === false && bad.why === "ft-stats-score-inconsistent", JSON.stringify(bad));
}
{
  // E4: HT path unchanged (no ctx -> legacy sync) + legacy All==FH-with-no-2H-goals pass is FT-only overturned
  const detHt = mkDet({ finished: false, periods: { FirstHalf: P([56, 44], [4, 8], [0, 1], [0, 0]), All: P([62, 38], [24, 10], [9, 1], [4, 1]) }, goals: [{ time: 32, isHome: false, player: { name: "Perisic" } }], home: "Real Madrid", away: "PSV Eindhoven", hs: 0, as: 1 });
  check("E4 HT path unchanged (legacy sync, live det)", verifyFtStats(detHt, fmStatsFrom(detHt, "ht"), "ht").ok === true);
  const detNo2h = mkDet({ periods: { FirstHalf: P([55, 45], [8, 6], [2, 1], [3, 2]), All: P([55, 45], [8, 6], [2, 1], [3, 2]) }, goals: [], home: "Hamburg", away: "St. Pauli", hs: 0, as: 0 });
  check("E4 legacy FT All==FH with no 2H goals still passes WITHOUT ctx (pinned behaviour)", verifyFtStats(detNo2h, fmStatsFrom(detNo2h, "ft"), "ft").ok === true);
}
{
  // E5: no periods at all -> missing, NOT holdable -> drop at once
  const env = makeEnv();
  const det = mkDet({ periods: {}, goals: [] });
  const r = await vft(env, det, null, { goals: { home: 4, away: 0 } });
  check("E5 no periods at all -> missing, drop (no coverage to wait for)", r.ok === false && r.why === "ft-stats-missing" && r.decision === "drop", JSON.stringify(r));
}
{
  // E6: All missing but FirstHalf present -> missing, holdable -> hold
  const env = makeEnv();
  const det = mkDet({ periods: { FirstHalf: P([48, 52], [7, 5], [3, 1], [2, 1]) }, goals: [] });
  const r = await vft(env, det, null, { goals: { home: 4, away: 0 } });
  check("E6 All missing, FirstHalf present -> missing, hold", r.ok === false && r.why === "ft-stats-missing" && r.decision === "hold", JSON.stringify(r));
}
{
  // E7: not-finished det -> not-finished drop (old behaviour kept)
  const env = makeEnv();
  const det = mkDet({ finished: false, periods: { FirstHalf: P([56, 44], [4, 8], [0, 1], [0, 0]), All: P([62, 38], [24, 10], [9, 1], [4, 1]) }, goals: [], home: "Real Madrid", away: "PSV Eindhoven", hs: 0, as: 1 });
  const st = fmStatsFrom(det, "ft", { home: "Real Madrid", away: "PSV Eindhoven" });
  const r = await vft(env, det, st, { goals: { home: 0, away: 1 }, sc: { home: "Real Madrid", away: "PSV Eindhoven", league: "UEFA Champions League", hs: "0", as: "1" } });
  check("E7 not-finished det -> not-finished drop", r.ok === false && r.why === "ft-stats-not-finished" && r.decision === "drop", JSON.stringify(r));
}
{
  // E8: (g) strip check — the non-enumerable _all/_fh/_sh/_sig/_fetchedAt never leak into a spread or JSON
  const st = fmStatsFrom(DET_BRENTFORD, "ft", SC_BRE);
  const { _period, ...clean } = st;
  check("E8 spread sees exactly {home, away} after stripping _period (no _all/_sig leak)", Object.keys(clean).sort().join(",") === "away,home" && !JSON.stringify(st).includes("_all") && !JSON.stringify(st).includes("_sig"), JSON.stringify(Object.keys(st)));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
