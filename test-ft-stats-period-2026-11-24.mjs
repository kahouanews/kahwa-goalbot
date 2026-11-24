// test-ft-stats-period-2026-11-24.mjs — stale FT stats card (Real Madrid 5-1 PSV, 24 Nov 2026).
//
// INCIDENT: the FT post 122114187981518080 carried the FINAL score (5-1) with HALFTIME
// stats (poss 56-44, shots 4-8, onTarget 0-1, corners 0-0). Those four rows are
// byte-identical to FotMob match 6106243 Periods.FirstHalf; Periods.All is 62/38,
// 24/10, 9/1, 4/1. ROOT CAUSE: fmStatsFrom read FirstHalf ?? All unconditionally.
//
// FIX (worker.js): fmStatsFrom(det, kind) is period-aware — FT (kind==="ft") OR a
// finished match reads Periods.All ONLY; HT/live reads FirstHalf ?? All. It returns
// {home, away, _period} (internal; call sites strip _period before any renderer).
// verifyFtStats(det, st, kind) is a pure guard next to verifyFtDecide: an FT card
// whose stats cannot be proven full-time must post plain, never with stale rows.
// espnStatsFor(env, sc, kind) threads kind through; the ESPN-summary branch
// (non-fm ids) is cumulative by construction and untouched.
//
// FIXTURE: a SMALL canned FotMob matchDetails built from the REAL 6106243 Periods
// blocks only (FirstHalf 56/44/4/8/0/1/0/0, All 62/38/24/10/9/1/4/1, SecondHalf
// 67/33/20/2/9/0/4/1, finished=true, 2nd-half goals at 50'/60'/64'/84'/87') —
// NOT the 303KB live payload. Second-match confirmation (live, 24 Nov 2026):
// Arsenal–Borussia Dortmund, FotMob match 6106259, finished 1-1: All = 63/37,
// 30/13, 4/4, 8/5 vs FirstHalf = 61/39, 14/8, 3/1, 3/4 (cumulative: shots
// 14+16=30, onTarget 3+1=4, corners 3+5=8) — Periods.All is the full-match block.
//
// Run: node test-ft-stats-period-2026-11-24.mjs
import { espnStatsFor, fmStatsFrom, verifyFtStats } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- canned FotMob matchDetails (real 6106243 Periods blocks) ----------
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
const PERIODS_6106243 = {
  FirstHalf: mkPeriod({ poss: [56, 44], shots: [4, 8], onT: [0, 1], corners: [0, 0], passes: [296, 223], acc: [[262, 296], [184, 223]] }),
  All: mkPeriod({ poss: [62, 38], shots: [24, 10], onT: [9, 1], corners: [4, 1], passes: [632, 388], acc: [[571, 632], [318, 388]] }),
  SecondHalf: mkPeriod({ poss: [67, 33], shots: [20, 2], onT: [9, 0], corners: [4, 1], passes: [336, 165], acc: [[309, 336], [134, 165]] }),
};
const GOALS_6106243 = [
  { time: 32, isHome: false, player: { name: "Ivan Perišić" } },
  { time: 50, isHome: true, player: { name: "Federico Valverde" } },
  { time: 60, isHome: true, player: { name: "Jude Bellingham" } },
  { time: 64, isHome: true, player: { name: "Kylian Mbappé" } },
  { time: 84, isHome: true, player: { name: "Kylian Mbappé" } },
  { time: 87, isHome: true, player: { name: "Vinícius Júnior" } },
].map((g) => ({ ...g, type: "Goal", timeStr: `${g.time}'` }));
const mkDet = ({ finished = true, periods = PERIODS_6106243, goals = GOALS_6106243 } = {}) => ({
  header: { status: { finished, started: true, scoreStr: "5 - 1" }, teams: [{ name: "Real Madrid", score: 5 }, { name: "PSV Eindhoven", score: 1 }] },
  content: { stats: { Periods: periods }, matchFacts: { events: { events: goals } } },
});
const DET_6106243 = mkDet();
// The HT card is rendered while the match is LIVE (finished=false) — the same
// Periods blocks, but the finished flag off, the score 0-1, and only the 32' goal.
// fmStatsFrom's finished-rule means a finished det always yields All, so the HT
// path must be exercised against this live det, not the finished one.
const DET_HT_LIVE = mkDet({ finished: false, goals: GOALS_6106243.filter((g) => g.time <= 45) });
DET_HT_LIVE.header.teams = [{ name: "Real Madrid", score: 0 }, { name: "PSV Eindhoven", score: 1 }];
DET_HT_LIVE.header.status.scoreStr = "0 - 1";

// ---------- mock env (Map KV, same shape as test-ht-canonical.mjs) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  return { ...vars, STATE, _store: store };
}

// ---------- stub fetch: FotMob day bundle + matchDetails; ESPN scoreboard + summary ----------
const realFetch = globalThis.fetch;
let detMode = "ft"; // the matchDetails stub serves the finished det, or the live-HT det
const jsonOk = (j) => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => j });
globalThis.fetch = async (u) => {
  const s = String(u);
  if (s.includes("fotmob.com/api/data/matches?date=")) return jsonOk({ leagues: [{ name: "Champions League", ccode: "INT", matches: [{ id: 6106243, home: { name: "Real Madrid" }, away: { name: "PSV Eindhoven" }, status: { utcTime: "2026-11-24T20:00:00.000Z", finished: true, started: true } }] }] });
  if (s.includes("fotmob.com/api/data/matchDetails?matchId=6106243")) return jsonOk(detMode === "ht" ? DET_HT_LIVE : DET_6106243);
  if (s.includes("site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard")) return jsonOk({ events: [{ id: "123456", date: "2026-11-24T20:00:00Z", status: { type: { state: "post" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Arsenal" } }, { homeAway: "away", team: { displayName: "Chelsea" } }] }] }] });
  if (s.includes("site.api.espn.com/apis/site/v2/sports/soccer/eng.1/summary?event=123456")) {
    const team = (homeAway, name, poss, passPct, shots, onT, passes, corners) => ({ homeAway, team: { displayName: name }, statistics: [
      { name: "possessionPct", displayValue: String(poss) }, { name: "passPct", displayValue: String(passPct) },
      { name: "totalShots", displayValue: String(shots) }, { name: "shotsOnTarget", displayValue: String(onT) },
      { name: "totalPasses", displayValue: String(passes) }, { name: "wonCorners", displayValue: String(corners) } ] });
    return jsonOk({ boxscore: { teams: [team("home", "Arsenal", 58, 0.87, 15, 6, 512, 7), team("away", "Chelsea", 42, 0.81, 9, 3, 401, 4)] } });
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
};

const SC = { home: "Real Madrid", away: "PSV Eindhoven", league: "UEFA Champions League", hs: "5", as: "1" };

// (a) FT returns the All block — the exact incident replay, via espnStatsFor (fm* id)
const ft = await espnStatsFor(makeEnv(), SC, "ft");
check("(a) FT returns All: poss 62/38", ft && ft.home.poss === "62" && ft.away.poss === "38", JSON.stringify(ft));
check("(a) FT returns All: shots 24/10", ft && ft.home.shots === "24" && ft.away.shots === "10", JSON.stringify(ft));
check("(a) FT returns All: onTarget 9/1", ft && ft.home.onTarget === "9" && ft.away.onTarget === "1", JSON.stringify(ft));
check("(a) FT returns All: corners 4/1", ft && ft.home.corners === "4" && ft.away.corners === "1", JSON.stringify(ft));
check("(a) FT _period is All", ft && ft._period === "All", JSON.stringify(ft && ft._period));

// (b) HT returns the FirstHalf block (regression guard for the correct HT behaviour) —
// served the LIVE det (finished=false): an HT card is rendered at halftime, while live.
detMode = "ht";
const ht = await espnStatsFor(makeEnv(), SC, "ht");
detMode = "ft";
check("(b) HT returns FirstHalf: poss 56/44", ht && ht.home.poss === "56" && ht.away.poss === "44", JSON.stringify(ht));
check("(b) HT returns FirstHalf: shots 4/8, onTarget 0/1, corners 0/0", ht && ht.home.shots === "4" && ht.away.shots === "8" && ht.home.onTarget === "0" && ht.away.onTarget === "1" && ht.home.corners === "0" && ht.away.corners === "0", JSON.stringify(ht));
check("(b) HT _period is FirstHalf", ht && ht._period === "FirstHalf", JSON.stringify(ht && ht._period));

// (c) the result is NEVER the SecondHalf block (poss 67, shots 20, onTarget 9/0)
check("(c) FT is never SecondHalf (poss 67 / shots 20)", ft && ft.home.poss !== "67" && ft.home.shots !== "20", JSON.stringify(ft));
check("(c) direct fmStatsFrom(det, 'ft') is All, not SecondHalf", (() => { const s = fmStatsFrom(DET_6106243, "ft"); return s && s.home.poss === "62" && s.home.shots === "24" && s._period === "All"; })());
check("(c) finished match without kind still reads All (finished rule)", (() => { const s = fmStatsFrom(DET_6106243); return s && s._period === "All" && s.home.poss === "62"; })());
check("(c) unfinished HT det reads FirstHalf even with kind ft absent", (() => { const s = fmStatsFrom(mkDet({ finished: false }), "ht"); return s && s._period === "FirstHalf" && s.home.poss === "56"; })());

// (d) verifyFtStats: rejects stale / not-finished / missing-All for FT, accepts finished+All
const ftSt = fmStatsFrom(DET_6106243, "ft");
check("(d) guard accepts finished + All", verifyFtStats(DET_6106243, ftSt, "ft").ok === true, JSON.stringify(verifyFtStats(DET_6106243, ftSt, "ft")));
check("(d) guard rejects FirstHalf-period stats for FT", (() => { const g = verifyFtStats(DET_6106243, { ...ftSt, _period: "FirstHalf" }, "ft"); return g.ok === false && g.why === "FT-stats-not-All"; })());
check("(d) guard rejects a not-finished det for FT", (() => { const g = verifyFtStats(mkDet({ finished: false }), ftSt, "ft"); return g.ok === false && g.why === "FT-stats-not-finished"; })());
check("(d) guard rejects missing All for FT (holdable: All not landed yet)", (() => { const det = mkDet({ periods: { FirstHalf: PERIODS_6106243.FirstHalf } }); const g = verifyFtStats(det, null, "ft"); return g.ok === false && g.why === "FT-stats-missing" && g.holdable === true; })());
check("(d) fmStatsFrom returns null when All is missing for FT (never FirstHalf as stopgap)", fmStatsFrom(mkDet({ periods: { FirstHalf: PERIODS_6106243.FirstHalf } }), "ft") === null);
const staleDet = mkDet({ periods: { FirstHalf: PERIODS_6106243.FirstHalf, All: PERIODS_6106243.FirstHalf, SecondHalf: PERIODS_6106243.SecondHalf } }); // snapshot predating the 2nd half: All == FirstHalf exactly, but 2nd-half goals exist
check("(d) guard rejects All==FirstHalf with 2nd-half goals as stale (holdable)", (() => { const g = verifyFtStats(staleDet, fmStatsFrom(staleDet, "ft"), "ft"); return g.ok === false && g.why === "FT-stats-stale-vs-FirstHalf" && g.holdable === true; })());
check("(d) guard accepts All==FirstHalf when the 2nd half had NO goals (nothing happened)", (() => { const det = mkDet({ periods: { FirstHalf: PERIODS_6106243.FirstHalf, All: PERIODS_6106243.FirstHalf }, goals: GOALS_6106243.filter((g) => g.time <= 45) }); return verifyFtStats(det, fmStatsFrom(det, "ft"), "ft").ok === true; })());
check("(d) guard accepts HT FirstHalf (live det)", verifyFtStats(DET_HT_LIVE, fmStatsFrom(DET_HT_LIVE, "ht"), "ht").ok === true);
check("(d) guard accepts HT All when FirstHalf is absent", (() => { const det = mkDet({ periods: { All: PERIODS_6106243.All } }); return verifyFtStats(det, fmStatsFrom(det, "ht"), "ht").ok === true; })());
check("(d) guard rejects HT All when FirstHalf exists", (() => { const g = verifyFtStats(DET_6106243, { ...ftSt, _period: "All" }, "ht"); return g.ok === false && g.why === "HT-stats-not-FirstHalf"; })());

// (e) fail-closed to null when All and FirstHalf are both absent
check("(e) no periods at all -> null (FT)", fmStatsFrom(mkDet({ periods: {} }), "ft") === null);
check("(e) no periods at all -> null (HT)", fmStatsFrom(mkDet({ periods: {} }), "ht") === null);
check("(e) no stats block at all -> null", fmStatsFrom({ header: { status: { finished: true } }, content: {} }, "ft") === null);
check("(e) guard rejects null stats for HT too", verifyFtStats(DET_6106243, null, "ht").ok === false);

// (f) ESPN-branch fixture (non-fm id) still returns cumulative ESPN stats
const espn = await espnStatsFor(makeEnv(), { home: "Arsenal", away: "Chelsea", league: "Premier League", hs: "2", as: "1" }, "ft");
check("(f) ESPN branch returns cumulative stats (poss 58/42, shots 15/9)", espn && espn.home.poss === "58" && espn.away.poss === "42" && espn.home.shots === "15" && espn.away.shots === "9", JSON.stringify(espn));
check("(f) ESPN branch carries no _period (cumulative by construction)", espn && !("_period" in espn), JSON.stringify(espn));
check("(f) guard passes ESPN-branch FT stats unchecked (no det, no _period)", verifyFtStats(null, espn, "ft").ok === true);

// (g) both call sites thread kind: the exported espnStatsFor accepts kind and the
// result differs by kind through the SAME function (feed :2625 passes kind, mcPublish :5388 passes "ft")
check("(g) espnStatsFor(ft) != espnStatsFor(ht) on the same fixture (kind threaded)", ft && ht && ft.home.poss !== ht.home.poss && ft.home.shots !== ht.home.shots, `ft=${ft && ft.home.poss}/${ft && ft.home.shots} ht=${ht && ht.home.poss}/${ht && ht.home.shots}`);
check("(g) fmStatsFrom + verifyFtStats are exported", typeof fmStatsFrom === "function" && typeof verifyFtStats === "function");
check("(g) call-site strip: removing _period leaves a clean {home, away} for renderers", (() => { const { _period, ...clean } = ft; return !("_period" in clean) && clean.home && clean.away && Object.keys(clean).sort().join(",") === "away,home"; })());

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
