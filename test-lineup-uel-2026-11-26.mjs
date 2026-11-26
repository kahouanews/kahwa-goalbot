// test-lineup-uel-2026-11-26.mjs — radical fix for the MISSING UEL lineups
// (Momo 26 Nov 2026 19:17 CET: "حل المشكل جذريا بعد بحث عميق").
//
// Symptom (verified from the Sports page, 50 latest posts): exactly ONE lineup
// post (Boca–Rivadavia 25 Nov 23:16Z); the 3 covered UEL ties on 26 Nov 17:45Z
// (Plzeň–Benfica, Olympiacos–Milan, Marseille–Levski) got KO + goals but NO
// lineup, and the 2 covered 20:00Z ties (Torreense–Celtic, Juventus–Omonia)
// missed too. KO/goals/FT post fine for the same matches.
//
// Root causes fixed here (see REPORT.md in the work folder for the full proof):
//  (1) fmLineupsFrom accepted ANY lineupType except "predicted" — FotMob's
//      "lastStarting11" (the PREVIOUS match's XI, seen live 26 Nov on
//      Torreense–Celtic at T-91: a full 11 per side) passed every guard and
//      would post as "التشكيلة الرسمية". Now ONLY "standard" is accepted.
//  (2) lineupRun was a cups-slot fallback: it only ran on the :00/:15/:30/:45
//      ticks when cupsTick was idle, so on a day with active cup work it was
//      starved (CAF group windows opened 26 Nov). The scheduler now runs the
//      lineup slot FIRST, cupsTick after.
//  (3) Every lineupRun skip was a silent `continue` — the 26 Nov miss left
//      zero trace anywhere. Every in-window skip now pushes an out entry
//      (gated / no_eid / espn_fetch / no_xi / fm_hold / cap) and the scheduler
//      wires logTickSkips for lineupRun, like ko/mc.
//  (4) The 45-min window was tight against the ~T-60 announcement and the
//      UEFA sources land late (ESPN rosters 0 starters at T-91). The window is
//      60 min now, with the ESPN path cross-checked against FotMob's lineupType
//      (hold while FotMob says "predicted"/"lastStarting11"; post when FotMob
//      says "standard" or cannot be resolved — fail-open).
//
// Every case below builds the event THE WAY espnEvents DOES (mocked FotMob day
// bundle + mocked ESPN scoreboard/summary + mocked FotMob matchDetails) and
// proves the PATCHED lineupRun path posts or skips. Live values used: FotMob
// bundle league "Europa League" (ccode INT -> uefa.europa); the real 26 Nov
// ties (Torreense–Celtic fm6112359 / ESPN 401915512, Juventus–Omonia
// fm6112252 / ESPN 401915502); the T-91 live readings (ESPN 0 starters,
// FotMob "lastStarting11" for Celtic, "unavailable" for Juventus).
//
// Run: node test-lineup-uel-2026-11-26.mjs (exit 1 on any FAIL)
import {
  lineupRun, fmLineupsFrom, fmLineupType,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const CELTIC = "Celtic", TORREENSE = "Torreense";
const JUVE = "Juventus", OMONIA = "Omonia Nicosia";
const BENFICA = "Benfica", PLZEN = "Viktoria Plzeň";
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

// ---------- mocked network ----------
// Scenario state: one match at a time (lineupRun dry returns after the first
// posted lineup; a skipped tie continues the scan — a single event per
// scenario keeps the assertion exact).
let scen = null; // { home, away, fmId, espnId, koMs, fmType, espnXi: "full"|"empty", fmXi: "full"|"none", postponed }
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
const fmLineupBlock = (home, away, type) => ({
  lineupType: type,
  homeTeam: { name: home, formation: "4-3-3", coach: { name: "Home Coach" }, starters: fmStarters("Home"), unavailable: [] },
  awayTeam: { name: away, formation: "4-4-2", coach: { name: "Away Coach" }, starters: fmStarters("Away"), unavailable: [] },
});
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    const m = { id: scen.fmId, home: { name: scen.home }, away: { name: scen.away },
      status: { utcTime: new Date(scen.koMs).toISOString(), started: false, ongoing: false, finished: false } };
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "Europa League", ccode: "INT", primaryId: 73, matches: [m] }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (!scen || String(scen.fmId) !== String(id)) return { ok: false, status: 404, json: async () => ({}) };
    const det = { general: { matchRound: "5", leagueName: "Europa League" },
      header: { teams: [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }],
        status: scen.postponed
          ? { utcTime: new Date(scen.koMs).toISOString(), started: false, finished: false, cancelled: true, reason: { long: "Postponed", longKey: "postponed" } }
          : { utcTime: new Date(scen.koMs).toISOString(), started: false, finished: false, cancelled: false } },
      content: {} };
    if (scen.fmXi === "full") det.content.lineup = fmLineupBlock(scen.home, scen.away, scen.fmType);
    if (scen.fmXi === "unavailable") det.content.lineup = { lineupType: "unavailable",
      homeTeam: { name: scen.home, formation: "", starters: [], unavailable: [] },
      awayTeam: { name: scen.away, formation: "", starters: [], unavailable: [] } };
    return { ok: true, status: 200, json: async () => det };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg !== "uefa.europa") return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: [{ id: scen.espnId, date: new Date(scen.koMs).toISOString(),
      status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } },
      competitions: [{ competitors: [
        { homeAway: "home", team: { displayName: scen.home } },
        { homeAway: "away", team: { displayName: scen.away } },
      ] }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (!scen) return { ok: false, status: 404, json: async () => ({}) };
    if (scen.espnXi === "full") return { ok: true, status: 200, json: async () => rostersFor(scen.home, scen.away) };
    return { ok: true, status: 200, json: async () => ({ rosters: [] }) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

// ---------- mock env (same shape as test-lineup-both-big) ----------
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const captured = [];
  return {
    captured,
    CARD_TEMPLATE: "legacy", // legacy card path: pure URL building, no render fetch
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
    },
  };
}
const lineupCount = (out) => out.filter((x) => x.kind === "lineup").length; // posts only — skip entries are kind "lineup_skip" (a skip must never count as a post)
const skipOf = (out) => out.filter((x) => x.skip).map((x) => x.skip);
async function runLineup(s) {
  scen = s;
  const env = fakeEnv();
  const out = await lineupRun(env, true);
  scen = null;
  return out;
}
const mkScen = (o) => ({ home: TORREENSE, away: CELTIC, fmId: 6112359, espnId: "401915512",
  koMs: Date.now() + 30 * 60000, fmType: "standard", espnXi: "full", fmXi: "full", postponed: false, ...o });

// ---------- (1) the 26 Nov miss shape, fixed: UEL tie, ESPN XI + FotMob standard -> posts ----------
{
  const out = await runLineup(mkScen({}));
  ok("(1) torreense-celtic T-30, espn xi + fotmob standard: lineup posts", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
  ok("(1) caption is the official XI", out.some((x) => x.kind === "lineup" && !x.skip && x.message.includes("التشكيلة الرسمية")), (out[0] && out[0].message || "").slice(0, 120));
  ok("(1) no skip entry on the post path", skipOf(out).length === 0, JSON.stringify(skipOf(out)));
}

// ---------- (2) the widened window: T-55 (outside the old 45-min window) posts ----------
{
  const out = await runLineup(mkScen({ koMs: Date.now() + 55 * 60000 }));
  ok("(2) torreense-celtic T-55: lineup posts (60-min window)", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
}

// ---------- (3) ESPN XI + FotMob "predicted" -> HELD, skip fm_hold, no post ----------
{
  const out = await runLineup(mkScen({ fmType: "predicted" }));
  ok("(3) espn xi + fotmob predicted: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
  ok("(3) skip reason is fm_hold", JSON.stringify(skipOf(out)) === JSON.stringify(["fm_hold"]), JSON.stringify(skipOf(out)));
}

// ---------- (4) ESPN XI + FotMob "lastStarting11" (the Torreense–Celtic T-91 shape) -> HELD ----------
{
  const out = await runLineup(mkScen({ fmType: "lastStarting11" }));
  ok("(4) espn xi + fotmob lastStarting11: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
  ok("(4) skip reason is fm_hold", JSON.stringify(skipOf(out)) === JSON.stringify(["fm_hold"]), JSON.stringify(skipOf(out)));
}

// ---------- (5) FotMob fallback with "lastStarting11" (ESPN empty) -> NO post, skip no_xi ----------
{
  const out = await runLineup(mkScen({ espnXi: "empty", fmType: "lastStarting11" }));
  ok("(5) fotmob lastStarting11 fallback: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
  ok("(5) skip reason is no_xi", JSON.stringify(skipOf(out)) === JSON.stringify(["no_xi"]), JSON.stringify(skipOf(out)));
}

// ---------- (6) FotMob fallback with "standard" (ESPN empty) -> posts (Somalia-Ghana shape) ----------
{
  const out = await runLineup(mkScen({ espnXi: "empty", fmType: "standard" }));
  ok("(6) fotmob standard fallback (espn empty): lineup posts", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
}

// ---------- (7) FotMob fallback with "predicted" (ESPN empty) -> NO post (audit behaviour kept) ----------
{
  const out = await runLineup(mkScen({ espnXi: "empty", fmType: "predicted" }));
  ok("(7) fotmob predicted fallback: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
  ok("(7) skip reason is no_xi", JSON.stringify(skipOf(out)) === JSON.stringify(["no_xi"]), JSON.stringify(skipOf(out)));
}

// ---------- (8) fail-open: ESPN XI + FotMob unreachable (no lineup block) -> posts ----------
// (Boca regression guard: a FotMob outage must not kill lineups; the
// unavailable-names check is the second net.)
{
  const out = await runLineup(mkScen({ fmXi: "none" }));
  ok("(8) espn xi + fotmob unreachable: lineup posts (fail-open)", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
}

// ---------- (9) the 26 Nov UEL shape, data absent on both sources -> NO post BUT a trace ----------
// (ESPN 0 starters at T-91 + FotMob "unavailable": the miss must leave a
// no_xi skip entry instead of vanishing silently.)
{
  const out = await runLineup(mkScen({ espnXi: "empty", fmXi: "unavailable" }));
  ok("(9) no xi on either source: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
  ok("(9) skip reason is no_xi (the miss leaves a trace)", JSON.stringify(skipOf(out)) === JSON.stringify(["no_xi"]), JSON.stringify(skipOf(out)));
}

// ---------- (10) second 26 Nov tie: Juventus–Omonia, same shape -> posts ----------
{
  const out = await runLineup(mkScen({ home: JUVE, away: OMONIA, fmId: 6112252, espnId: "401915502" }));
  ok("(10) juventus-omonia T-30, espn xi + fotmob standard: lineup posts", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
}

// ---------- (11) fmLineupsFrom unit: ONLY "standard" is accepted ----------
{
  const detFor = (type) => ({ content: { lineup: fmLineupBlock(TORREENSE, CELTIC, type) } });
  ok("(11) fmLineupsFrom standard accepted", fmLineupsFrom(detFor("standard")).length === 2);
  ok("(11) fmLineupsFrom predicted rejected", fmLineupsFrom(detFor("predicted")).length === 0);
  ok("(11) fmLineupsFrom lastStarting11 rejected", fmLineupsFrom(detFor("lastStarting11")).length === 0);
  ok("(11) fmLineupsFrom unavailable rejected", fmLineupsFrom(detFor("unavailable")).length === 0);
  ok("(11) fmLineupsFrom unknown type rejected", fmLineupsFrom(detFor("something-new")).length === 0);
  ok("(11) fmLineupsFrom empty type rejected", fmLineupsFrom(detFor("")).length === 0);
  ok("(11) fmLineupsFrom no lineup block rejected", fmLineupsFrom({ content: {} }).length === 0);
  // a "standard" XI that still contains an unavailable starter stays rejected
  // (the sports-audit second net is untouched by the standard-only change).
  const stale = detFor("standard");
  stale.content.lineup.homeTeam.unavailable = [{ name: "Home Player 1" }];
  ok("(11) fmLineupsFrom standard + unavailable starter rejected", fmLineupsFrom(stale).length === 0);
}

// ---------- (12) fmLineupType unit (fresh env per call: fmDetails is cached
// per invocation, so one env would pin the first lineupType) ----------
{
  scen = mkScen({ fmType: "lastStarting11" });
  ok("(12) fmLineupType reads lastStarting11", (await fmLineupType(fakeEnv(), TORREENSE, CELTIC, ymdOf(Date.now()))) === "laststarting11");
  scen = mkScen({ fmType: "standard" });
  ok("(12) fmLineupType reads standard", (await fmLineupType(fakeEnv(), TORREENSE, CELTIC, ymdOf(Date.now()))) === "standard");
  scen = mkScen({ fmXi: "none" });
  ok("(12) fmLineupType null when no lineup block (fail-open)", (await fmLineupType(fakeEnv(), TORREENSE, CELTIC, ymdOf(Date.now()))) === null);
  // a fixture that is not in the bundle at all resolves to null, not a guess
  scen = mkScen({});
  ok("(12) fmLineupType null for an unknown fixture", (await fmLineupType(fakeEnv(), "AC Milan", "Olympiacos", ymdOf(Date.now()))) === null);
  scen = null;
}

// ---------- (13) fail-closed: POSTPONED fixture gets no lineup (CRB lesson) ----------
// The bundle still lists the tie pre-KO (FotMob does not flip `st` on
// cancelled), but there is no XI on either source — the post cannot happen.
{
  const out = await runLineup(mkScen({ postponed: true, espnXi: "empty", fmXi: "none" }));
  ok("(13) postponed fixture: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
  ok("(13) postponed fixture leaves a no_xi trace", JSON.stringify(skipOf(out)) === JSON.stringify(["no_xi"]), JSON.stringify(skipOf(out)));
}

console.log(`\nlineup-uel: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
