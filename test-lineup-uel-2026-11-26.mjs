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
//      (N-P1-8, 2026-11-28: hold while FotMob HAS the fixture and says anything
//      other than "standard"; post on "standard" or when FotMob cannot speak at
//      all — fail-open only where FotMob cannot speak).
//
//  (5) N-P1-8 (2026-11-28) lands A+B+C+C2+D+E+F+G in one commit: the probe is
//      fmLineupTypeEx ("" preserved, trimmed, with a reason code); D is a
//      deadline hedged post, dark behind LU_HEDGE; E splits the null family
//      (league_mismatch is OUR mapping bug, logged once per league per day);
//      F lets the affirmed FotMob XI win, shadow behind LU_FM_WINS; C2 is the
//      loss ledger (luh:). §14–§21 pin them; the A+B+C vs D/E/F §14–§19
//      numbering conflict is resolved by merging both tables into one
//      sequence (§14 A-holds, §15 A fail-open, §16 D, §17 E, §18 F-shadow,
//      §19 F-live, §20 E2E, §21 rollback).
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
  lineupRun, fmLineupsFrom, fmLineupType, fmLineupTypeEx, fmFindByTeams,
  sameXi, xiDelta, guardFlush, translitName,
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
let scen = null; // { home, away, fmId, espnId, koMs, fmType, espnXi: "full"|"empty", fmXi: "full"|"none", postponed, fmLeague, fmTwin, fmBundlesDown, fmBundleFailFirst, fmBundleEmpty, fmDetailsDown, fmPrefix, fmHomePrefix, fmAwayPrefix, fmXi10, fmUnav }
let fmFailUsed = false; // one-shot: only the FIRST FotMob day-bundle fetch of a run fails (partial outage), the rest answer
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
const fmLineupBlock = (home, away, type) => {
  // fmHomePrefix/fmAwayPrefix (default "Home"/"Away") let Part F tests give
  // FotMob names that differ from ESPN's without being token-supersets of them
  // (a superset would trip the surname-compat second net — see §19(c)).
  const blk = {
    lineupType: type,
    homeTeam: { name: home, formation: "4-3-3", coach: { name: "Home Coach" }, starters: fmStarters(scen?.fmHomePrefix || scen?.fmPrefix || "Home"), unavailable: [] },
    awayTeam: { name: away, formation: "4-4-2", coach: { name: "Away Coach" }, starters: fmStarters(scen?.fmAwayPrefix || scen?.fmPrefix || "Away"), unavailable: [] },
  };
  if (scen?.fmXi10 === "home") blk.homeTeam.starters = blk.homeTeam.starters.slice(0, 10);
  if (scen?.fmXi10 === "away") blk.awayTeam.starters = blk.awayTeam.starters.slice(0, 10);
  if (scen?.fmUnav) blk.homeTeam.unavailable = [{ name: scen.fmUnav }]; // a starter on the unavailable list — fmLineupsFrom drops the whole XI
  return blk;
};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    if (scen.fmBundlesDown) return { ok: false, status: 500, json: async () => ({}) };
    if (scen.fmBundleFailFirst && !fmFailUsed) { fmFailUsed = true; return { ok: false, status: 500, json: async () => ({}) }; }
    if (scen.fmBundleEmpty) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    const m = { id: scen.fmId, home: { name: scen.home }, away: { name: scen.away },
      status: { utcTime: new Date(scen.koMs).toISOString(), started: false, ongoing: false, finished: false } };
    const matches = [m];
    if (scen.fmTwin) matches.push({ ...m, id: scen.fmId + 1 }); // same teams, a second fixture in the window (league + cup) — fmFindByTeams must stay ambiguous, never guess
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: scen.fmLeague?.name || "Europa League", ccode: scen.fmLeague?.ccode || "INT", primaryId: 73, matches }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (scen?.fmDetailsDown) return { ok: false, status: 500, json: async () => ({}) };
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
// store is exposed on the env so tests can assert markers (lu:, luh:, lgmiss:,
// lucnt:) directly; opts.store lets several runs share ONE backing store with a
// FRESH env each (true tick simulation: per-invocation caches reset, KV persists).
function fakeEnv(initial = {}, extra = {}, sharedStore = null) {
  const store = sharedStore || new Map(Object.entries(initial));
  const captured = [];
  return {
    captured,
    store,
    CARD_TEMPLATE: "legacy", // legacy card path: pure URL building, no render fetch
    ENABLED: "true", // B1 (2026-11-30): send2 gate STRICT — live publishes need ENABLED==="true"
    ...extra,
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
const lineupCount = (out) => out.filter((x) => x.kind === "lineup").length; // posts only — skip entries are kind "lineup_skip" (a skip must never count as a post)
const skipOf = (out) => out.filter((x) => x.skip).map((x) => x.skip);
const passOf = (out) => out.filter((x) => x.kind === "lineup_fm_pass"); // Part C pass-side mirror entries
const guardWhats = (env) => env.captured.filter(([k]) => k === "guard:log").flatMap(([, v]) => { try { return JSON.parse(v).map((l) => l.what); } catch { return []; } });
const guardTexts = (env, what) => env.captured.filter(([k]) => k === "guard:log").flatMap(([, v]) => { try { return JSON.parse(v).filter((l) => l.what === what).map((l) => l.text); } catch { return []; } });
async function runLineup(s) {
  const { out } = await runLineupEnv(s);
  return out;
}
async function runLineupEnv(s, envExtra = {}, opts = {}) { // -> { out, env } ; dry by default; opts.env reuses an env, opts.store shares a backing store across fresh envs
  scen = s; fmFailUsed = false;
  const env = opts.env || fakeEnv({}, envExtra, opts.store || null);
  const out = await lineupRun(env, opts.dry === false ? false : true);
  await guardFlush(env); // drain GUARD_BUF so guard entries land in env.captured
  scen = null;
  return { out, env };
}
const mkScen = (o) => ({ home: TORREENSE, away: CELTIC, fmId: 6112359, espnId: "401915512",
  koMs: Date.now() + 30 * 60000, fmType: "standard", espnXi: "full", fmXi: "full", postponed: false, ...o });
// Player names reach the caption only as Arabic transliterations (pl() ->
// resolveCheap), and the number is dropped — so the XI-source assertions
// compare the transliterated forms, computed by the worker's own
// translitName (not hardcoded Arabic): ESPN "Home Player 1" -> "هومي بلاير",
// FotMob "Zed Player 1" -> "زيد بلاير", ESPN "Away Player 1" -> "أواي بلاير",
// FotMob "Yed Player 1" -> "يد بلاير".
const AR_HOME = translitName("Home Player 1"), AR_ZED = translitName("Zed Player 1");
const AR_AWAY = translitName("Away Player 1"), AR_YED = translitName("Yed Player 1");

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

// ---------- (14) Part A: the hold fires on ANY non-standard affirmed type ----------
// NOTE: dry mode asserts the post/message/tag/image; the lu: marker write and
// the luh: delete cannot be asserted in dry mode (both are `!dry`-gated and the
// mock send2 never returns send2Ok) — those are verified by code-reading.
{
  const day = ymdOf(Date.now());
  const { out, env } = await runLineupEnv(mkScen({ fmType: "unavailable" }));
  ok("(14a) unavailable: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
  ok("(14a) unavailable: fm_hold with fmType + why", skipOf(out).includes("fm_hold") && out.some((x) => x.skip === "fm_hold" && x.fmType === "unavailable" && x.why === "ok"), JSON.stringify(out.filter((x) => x.skip)));
  const luh = JSON.parse(env.store.get("luh:fm6112359") || "null"); // the ledger key is "luh:" + e.id — e.id is the fm-prefixed id ("fm6112359"), not the ESPN id
  ok("(14a) unavailable: C2 loss ledger written", !!luh && luh.n === 1 && luh.last === "unavailable", JSON.stringify(luh));
  ok("(14a) unavailable: daily tally written", env.store.get(`lucnt:${day}:unavailable`) === "1", env.store.get(`lucnt:${day}:unavailable`));
  const out2 = await runLineup(mkScen({ fmType: "provisional" }));
  ok("(14b) unknown type 'provisional': NO lineup", lineupCount(out2) === 0 && skipOf(out2).includes("fm_hold"), JSON.stringify(skipOf(out2)));
  const out3 = await runLineup(mkScen({ fmType: "" }));
  ok("(14c) empty type '': NO lineup (empty is NOT null)", lineupCount(out3) === 0 && skipOf(out3).includes("fm_hold"), JSON.stringify(skipOf(out3)));
}

// ---------- (15) Part A fail-open + standard + wrapper units (the §12 pins, extended) ----------
{
  const { out: oA } = await runLineupEnv(mkScen({ fmBundleEmpty: true }));
  ok("(15a) unresolvable fixture: posts (fail-open)", lineupCount(oA) === 1, JSON.stringify(skipOf(oA)));
  const { out: oB } = await runLineupEnv(mkScen({ fmDetailsDown: true }));
  ok("(15b) details fetch failed: posts (fail-open)", lineupCount(oB) === 1, JSON.stringify(skipOf(oB)));
  const { out: oC, env: eC } = await runLineupEnv(mkScen({ fmXi: "none" }));
  ok("(15c) no lineup block: posts", lineupCount(oC) === 1, JSON.stringify(skipOf(oC)));
  ok("(15c) no lineup block: pass entry fmType null, why no_lineup_block", passOf(oC).length === 1 && passOf(oC)[0].fmType === null && passOf(oC)[0].why === "no_lineup_block", JSON.stringify(passOf(oC)));
  ok("(15c) no lineup block: tally for null", eC.store.get(`lucnt:${ymdOf(Date.now())}:null`) === "1", eC.store.get(`lucnt:${ymdOf(Date.now())}:null`));
  const { out: oD } = await runLineupEnv(mkScen({ fmType: "Standard " }));
  ok("(15d) 'Standard ' (trailing space): posts (trim)", lineupCount(oD) === 1 && passOf(oD)[0]?.fmType === "standard", JSON.stringify(passOf(oD)));
  // unit calls: ONE fresh env per scenario (fmDetails is cached per env — a
  // reused env would pin the first scenario's lineupType, §12's rule).
  const exProbe = async (s) => { scen = mkScen(s); const e = fakeEnv(); return { t: await fmLineupType(e, TORREENSE, CELTIC, ymdOf(Date.now()), "uefa.europa"), ex: await fmLineupTypeEx(e, TORREENSE, CELTIC, ymdOf(Date.now()), "uefa.europa") }; };
  const pNoBlock = await exProbe({ fmXi: "none" });
  ok("(15e) wrapper: no-block -> null", pNoBlock.t === null, JSON.stringify(pNoBlock.t));
  ok("(15e) Ex: no-block -> { type: null, reason: no_lineup_block }", JSON.stringify(pNoBlock.ex) === JSON.stringify({ type: null, reason: "no_lineup_block" }), JSON.stringify(pNoBlock.ex));
  const pEmpty = await exProbe({ fmType: "" });
  ok("(15e) wrapper: empty -> null", pEmpty.t === null, JSON.stringify(pEmpty.t));
  ok("(15e) Ex: empty -> { type: '', reason: 'ok' }", JSON.stringify(pEmpty.ex) === JSON.stringify({ type: "", reason: "ok" }), JSON.stringify(pEmpty.ex));
  const pStd = await exProbe({ fmType: "Standard " });
  ok("(15e) wrapper: 'Standard ' -> 'standard'", pStd.t === "standard", JSON.stringify(pStd.t));
  ok("(15e) Ex: 'Standard ' -> { type: 'standard', reason: 'ok' }", JSON.stringify(pStd.ex) === JSON.stringify({ type: "standard", reason: "ok" }), JSON.stringify(pStd.ex));
  scen = null;
}

// ---------- (16) Part D: the hedged post at the deadline (dark by default) ----------
{
  const { out, env } = await runLineupEnv(mkScen({ fmType: "unavailable", koMs: Date.now() + 10 * 60000 }), { LU_HEDGE: "1" });
  const post = out.find((x) => x.kind === "lineup");
  ok("(16a) D1: LU_HEDGE=1 at T-10 -> 1 post", lineupCount(out) === 1, JSON.stringify(skipOf(out)));
  ok("(16a) D1: expected title, no official title", !!post && post.message.includes("📋 التشكيلة المتوقعة") && !post.message.includes("📋 التشكيلة الرسمية"), post?.message?.split("\n")[0]);
  ok("(16a) D1: disclaimer line (no hashtag — tgChoose drops it, see the worker comment)", !!post && post.message.includes("لم يصدر الإعلان الرسمي بعد") && !post.message.includes("#التشكيلة_المتوقعة"), post?.message?.split("\n")[0]);
  ok("(16a) D1: text-only while the template is unproven", !!post && post.image === "", JSON.stringify(post?.image));
  ok("(16a) D1: pass entry hedged:true", passOf(out).length === 1 && passOf(out)[0].hedged === true && passOf(out)[0].fmType === "unavailable", JSON.stringify(passOf(out)));
  const o40 = await runLineup(mkScen({ fmType: "unavailable", koMs: Date.now() + 40 * 60000 }));
  ok("(16b) D2: T-40 -> NO post (before the deadline)", lineupCount(o40) === 0 && skipOf(o40).includes("fm_hold"), JSON.stringify(skipOf(o40)));
  const oNow = await runLineup(mkScen({ fmType: "unavailable", koMs: Date.now() + 45 * 1000 }));
  ok("(16c) D3: T+0.75 -> NO post (after KO)", lineupCount(oNow) === 0 && skipOf(oNow).includes("fm_hold"), JSON.stringify(skipOf(oNow)));
  const { out: oPred } = await runLineupEnv(mkScen({ fmType: "predicted", koMs: Date.now() + 10 * 60000 }), { LU_HEDGE: "1" });
  ok("(16d) D4: 'predicted' at T-10, hedge ON -> NO post (hedge is unavailable/empty only)", lineupCount(oPred) === 0 && skipOf(oPred).includes("fm_hold"), JSON.stringify(skipOf(oPred)));
  const oDark = await runLineup(mkScen({ fmType: "unavailable", koMs: Date.now() + 10 * 60000 }));
  ok("(16e) D dark: LU_HEDGE unset at T-10 -> NO post", lineupCount(oDark) === 0 && skipOf(oDark).includes("fm_hold"), JSON.stringify(skipOf(oDark)));
  const { out: oGuard } = await runLineupEnv(mkScen({ fmType: "unavailable", koMs: Date.now() + 10 * 60000, fmUnav: "Home Player 1" }), { LU_HEDGE: "1" });
  ok("(16f) D does NOT bypass the unavailable-names net", lineupCount(oGuard) === 0 && skipOf(oGuard).includes("unavailable"), JSON.stringify(skipOf(oGuard)));
  const { out: oTruth } = await runLineupEnv(mkScen({ fmType: "unavailable", koMs: Date.now() + 10 * 60000, postponed: true }), { LU_HEDGE: "1" });
  ok("(16f) D does NOT bypass fixture-truth", lineupCount(oTruth) === 0 && skipOf(oTruth).includes("truth_postponed"), JSON.stringify(skipOf(oTruth)));
}

// ---------- (17) Part E: the reason field + fmFindByTeams diagnosis ----------
{
  const day = ymdOf(Date.now());
  // one fresh env per call: the day bundle is cached per env (fmBundleCached),
  // so a reused env would answer every later call with the first call's bundle.
  const fProbe = async (s, home = TORREENSE, away = CELTIC) => { scen = mkScen(s); fmFailUsed = false; return fmFindByTeams(fakeEnv(), home, away, day, "uefa.europa"); };
  const fOk = await fProbe({});
  ok("(17a) E unit: ok returns the fixture id", fOk.mid === "6112359" && fOk.ambiguous === false && fOk.reason === "ok", JSON.stringify(fOk));
  const fNf = await fProbe({}, "AC Milan", "Olympiacos");
  ok("(17a) E unit: not_found", fNf.mid === null && fNf.ambiguous === false && fNf.reason === "not_found", JSON.stringify(fNf));
  const fLg = await fProbe({ fmLeague: { name: "Premier League", ccode: "ENG" } });
  ok("(17a) E unit: league_mismatch + seen", fLg.mid === null && fLg.ambiguous === false && fLg.reason === "league_mismatch" && JSON.stringify(fLg.seen) === JSON.stringify(["eng.1"]), JSON.stringify(fLg));
  const fAmb = await fProbe({ fmTwin: true });
  ok("(17a) E unit: ambiguous stays fail-closed", fAmb.mid === null && fAmb.ambiguous === true && fAmb.reason === "ambiguous", JSON.stringify(fAmb));
  const fNb = await fProbe({ fmBundlesDown: true });
  ok("(17a) E unit: no_bundle (outage, not a gap)", fNb.mid === null && fNb.ambiguous === false && fNb.reason === "no_bundle", JSON.stringify(fNb));
  const fPa = await fProbe({ fmBundleFailFirst: true }, "AC Milan", "Olympiacos");
  ok("(17a) E unit: partial (one bundle failed)", fPa.mid === null && fPa.ambiguous === false && fPa.reason === "partial", JSON.stringify(fPa));
  scen = null;
  // (17b) the probe/wrapper units are pinned in §15e (empty/standard/no-block).
  // (17c) league_mismatch integration: the marker fires once per league per day.
  // The fixture is filed under "Belgian Pro League" (unmapped — fmLgKey has no
  // entry for it, so seen carries the raw FotMob name). An ESPN_LG league name
  // (e.g. "Premier League") would double-process the fixture in this mock
  // (fm-sourced under eng.1 + ESPN under uefa.europa) — a pre-existing quirk
  // where the mock bundle is league-agnostic; the mapped-key case is pinned
  // at unit level in §17a. The marker counts are read per run (each run's
  // captured holds only its own flush; the shared store holds the marker).
  const storeC = new Map();
  const { out: oDry, env: eDry } = await runLineupEnv(mkScen({ fmLeague: { name: "Belgian Pro League", ccode: "BEL" } }), {}, { store: storeC });
  ok("(17c) mismatch, dry: posts + NO marker + NO guard entry", lineupCount(oDry) === 1 && !storeC.has(`lgmiss:${day}:uefa.europa`) && guardWhats(eDry).filter((w) => w === "fm_lgkey_miss").length === 0, JSON.stringify(skipOf(oDry)));
  const { out: o1, env: e1 } = await runLineupEnv(mkScen({ fmLeague: { name: "Belgian Pro League", ccode: "BEL" } }), {}, { store: storeC, dry: false });
  ok("(17c) mismatch, non-dry #1: posts + exactly 1 fm_lgkey_miss", lineupCount(o1) === 1 && guardWhats(e1).filter((w) => w === "fm_lgkey_miss").length === 1 && storeC.has(`lgmiss:${day}:uefa.europa`), JSON.stringify(guardWhats(e1)));
  const { out: o2, env: e2 } = await runLineupEnv(mkScen({ fmLeague: { name: "Belgian Pro League", ccode: "BEL" } }), {}, { store: storeC, dry: false });
  // Run #1's diagnostic send2 seals the fixture (send2Ok("disabled") is true,
  // pre-existing), so run #2 dups BEFORE the gate — the point is the gate
  // never runs again, so no second marker is written.
  ok("(17c) mismatch, non-dry #2: dup + NO second marker", skipOf(o2).includes("dup") && guardWhats(e2).filter((w) => w === "fm_lgkey_miss").length === 0, JSON.stringify(skipOf(o2)));
}

// ---------- (18) Part F: shadow — FotMob's affirmed XI is compared, never used ----------
{
  const { out, env } = await runLineupEnv(mkScen({ fmHomePrefix: "Zed", fmAwayPrefix: "Yed" }), {}, { dry: false });
  const post = out.find((x) => x.kind === "lineup");
  ok("(18a) F shadow: posts the ESPN names", lineupCount(out) === 1 && !!post && post.message.includes(AR_HOME) && !post.message.includes(AR_ZED), post?.message?.split("\n")[0]);
  ok("(18a) F shadow: one divergence entry", guardWhats(env).filter((w) => w === "lineup_xi_divergence").length === 1, JSON.stringify(guardWhats(env)));
  ok("(18a) F shadow: divergence text counts the gap", guardTexts(env, "lineup_xi_divergence").some((t) => t.includes("11/11 differ")), JSON.stringify(guardTexts(env, "lineup_xi_divergence")));
  ok("(18a) F shadow: pass entry xiSrc espn", passOf(out).length === 1 && passOf(out)[0].xiSrc === "espn", JSON.stringify(passOf(out)));
  // (18b) sameXi / xiDelta units: names only — jersey numbers, order, formation are ignored.
  const roA = [{ team: "Torreense", xi: [{ n: "John Smith", j: 1 }, { n: "Paul Jones", j: 2 }] }, { team: "Celtic", xi: [{ n: "Mike Brown", j: 3 }] }];
  const roB = [{ team: "Torreense", xi: [{ n: "John Smith", j: 9 }, { n: "Paul Jones", j: 10 }] }, { team: "Celtic", xi: [{ n: "Mike Brown", j: 11 }] }];
  const roC = [{ team: "Torreense", xi: [{ n: "John Smith", j: 1 }, { n: "Paul Smyth", j: 2 }] }, { team: "Celtic", xi: [{ n: "Mike Brown", j: 3 }] }];
  const roD = [{ team: "Torreense", xi: [{ n: "John Smith", j: 1 }] }];
  ok("(18b) sameXi: identical names -> true", sameXi(roA, roA) === true);
  ok("(18b) sameXi: same names, different numbers/order -> true", sameXi(roA, roB) === true);
  ok("(18b) sameXi: one name differs -> false", sameXi(roA, roC) === false);
  ok("(18b) sameXi: missing team -> false", sameXi(roA, roD) === false);
  ok("(18b) xiDelta: counts the gap", xiDelta(roA, roC).includes("1/2 differ"), xiDelta(roA, roC));
}

// ---------- (19) Part F live: LU_FM_WINS=1 — the affirmed source wins ----------
{
  const { out } = await runLineupEnv(mkScen({ fmHomePrefix: "Zed", fmAwayPrefix: "Yed" }), { LU_FM_WINS: "1" });
  const post = out.find((x) => x.kind === "lineup");
  ok("(19a) F live: posts the FOTMOB names", lineupCount(out) === 1 && !!post && post.message.includes(AR_ZED) && !post.message.includes(AR_HOME) && !post.message.includes(AR_AWAY), post?.message?.split("\n")[0]);
  ok("(19a) F live: pass entry xiSrc fm_std", passOf(out).length === 1 && passOf(out)[0].xiSrc === "fm_std", JSON.stringify(passOf(out)));
  const { out: oB, env: eB } = await runLineupEnv(mkScen({ fmXi10: "home" }), { LU_FM_WINS: "1" }, { dry: false });
  const postB = oB.find((x) => x.kind === "lineup");
  ok("(19b) F live, FotMob 10 starters: posts the ESPN names", lineupCount(oB) === 1 && !!postB && postB.message.includes(AR_HOME), postB?.message?.split("\n")[0]);
  ok("(19b) F live, FotMob 10 starters: one noxi entry", guardWhats(eB).filter((w) => w === "lineup_fm_std_noxi").length === 1, JSON.stringify(guardWhats(eB)));
  const { out: oC, env: eC } = await runLineupEnv(mkScen({ fmHomePrefix: "Zed", fmAwayPrefix: "Yed", fmUnav: "Zed Player 1" }), { LU_FM_WINS: "1" }, { dry: false });
  const postC = oC.find((x) => x.kind === "lineup");
  ok("(19c) F live, FotMob starter unavailable: posts the ESPN names", lineupCount(oC) === 1 && !!postC && postC.message.includes(AR_HOME) && !postC.message.includes(AR_ZED), postC?.message?.split("\n")[0]);
  ok("(19c) F live, FotMob starter unavailable: one noxi entry", guardWhats(eC).filter((w) => w === "lineup_fm_std_noxi").length === 1, JSON.stringify(guardWhats(eC)));
}

// ---------- (20) E2E: the whole flow, tick after tick ----------
// NOTE: the lu: marker write and the luh: delete cannot be asserted in dry
// mode (both are `!dry`-gated and the mock send2 never returns send2Ok) —
// those are verified by code-reading (worker.js: the `lu:` put and the
// `STATE.delete("luh:" + e.id)` sit directly behind `send2Ok(luRes)`).
{
  const day = ymdOf(Date.now());
  const { out: o1 } = await runLineupEnv(mkScen({ fmType: "standard" }));
  ok("(E2E-1) standard: posts, pass entry standard/ok/espn/not hedged", lineupCount(o1) === 1 && passOf(o1).length === 1 && passOf(o1)[0].fmType === "standard" && passOf(o1)[0].why === "ok" && passOf(o1)[0].xiSrc === "espn" && passOf(o1)[0].hedged === false, JSON.stringify(passOf(o1)));
  const store2 = new Map();
  const { out: oH1, env: eH1 } = await runLineupEnv(mkScen({ fmType: "unavailable" }), {}, { store: store2 });
  ok("(E2E-2) tick 1 (unavailable): hold + ledger n=1", lineupCount(oH1) === 0 && skipOf(oH1).includes("fm_hold") && JSON.parse(eH1.store.get("luh:fm6112359") || "null")?.n === 1, JSON.stringify(skipOf(oH1)));
  const { out: oH2 } = await runLineupEnv(mkScen({ fmType: "standard" }), {}, { store: store2 });
  ok("(E2E-2) tick 2 (standard): posts", lineupCount(oH2) === 1, JSON.stringify(skipOf(oH2)));
  const { out: oH3, env: eH3 } = await runLineupEnv(mkScen({ fmType: "unavailable" }), {}, { store: store2 });
  ok("(E2E-2) tick 3 (unavailable again): hold + ledger n=2", lineupCount(oH3) === 0 && skipOf(oH3).includes("fm_hold") && JSON.parse(eH3.store.get("luh:fm6112359") || "null")?.n === 2, JSON.stringify(skipOf(oH3)));
  const { out: oE3, env: eE3 } = await runLineupEnv(mkScen({ fmType: "unavailable", koMs: Date.now() + 10 * 60000 }), { LU_HEDGE: "1" });
  ok("(E2E-3) hedged: posts expected + tally", lineupCount(oE3) === 1 && passOf(oE3)[0]?.hedged === true && eE3.store.get(`lucnt:${day}:unavailable`) === "1", JSON.stringify(passOf(oE3)));
  const { out: oE4 } = await runLineupEnv(mkScen({ fmHomePrefix: "Zed", fmAwayPrefix: "Yed" }), { LU_FM_WINS: "1" });
  ok("(E2E-4) F live: posts FotMob names + xiSrc fm_std", lineupCount(oE4) === 1 && oE4.find((x) => x.kind === "lineup")?.message.includes(AR_ZED) && passOf(oE4)[0]?.xiSrc === "fm_std", JSON.stringify(passOf(oE4)));
}

// ---------- (21) Rollback R: the flags ARE the rollback — unset them and D/F go inert ----------
{
  const sH = mkScen({ fmType: "unavailable", koMs: Date.now() + 10 * 60000 });
  const { out: oOn } = await runLineupEnv(sH, { LU_HEDGE: "1" });
  const { out: oOff } = await runLineupEnv(sH, {});
  ok("(R1) LU_HEDGE=1 posts expected; unset -> holds", lineupCount(oOn) === 1 && passOf(oOn)[0]?.hedged === true && lineupCount(oOff) === 0 && skipOf(oOff).includes("fm_hold"), `${lineupCount(oOn)}/${lineupCount(oOff)}`);
  const sF = mkScen({ fmHomePrefix: "Zed", fmAwayPrefix: "Yed" });
  const { out: oFOn } = await runLineupEnv(sF, { LU_FM_WINS: "1" });
  const { out: oFOff } = await runLineupEnv(sF, {});
  ok("(R2) LU_FM_WINS=1 posts FotMob names; unset -> ESPN names", oFOn.find((x) => x.kind === "lineup")?.message.includes(AR_ZED) && oFOff.find((x) => x.kind === "lineup")?.message.includes(AR_HOME), "flag flip");
  const { out: oR3, env: eR3 } = await runLineupEnv(mkScen({ fmType: "standard" }), {});
  const postR3 = oR3.find((x) => x.kind === "lineup");
  ok("(R3) flags unset: official post, no 'expected' anywhere", lineupCount(oR3) === 1 && passOf(oR3)[0]?.hedged === false && passOf(oR3)[0]?.xiSrc === "espn" && !!postR3 && postR3.message.includes("📋 التشكيلة الرسمية") && !postR3.message.includes("متوقعة") && !eR3.store.has("luh:fm6112359"), postR3?.message?.split("\n")[0]);
}

console.log(`\nlineup-uel: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
