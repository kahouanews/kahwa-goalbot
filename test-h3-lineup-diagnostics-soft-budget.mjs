// test-h3-lineup-diagnostics-soft-budget.mjs — Hermes H-3 (A #108) regression test.
// Picked design (B): lineup diagnostics (luh: / lgmiss: / lucnt:) leave KVB_CRIT
// and all three writers (luTally, luHoldLedger, lgmiss marker) go through one
// non-critical diagAllow("diag") + in-memory DIAG_DROPPED counter.
// Renamed from Fable's tests/h3_lineup_diagnostics_soft_budget.test.js: the
// repo has no tests/ dir — run_suite2.sh picks up top-level test*.mjs.
// New exports (test-enabling only): KVB_SOFT, KVB_HARD, KVB_CRIT, kvbAllow,
// luTally, luHoldLedger, DIAG_DROPPED (live binding; DIAG_DROPPED is
// cumulative per isolate, so every assert below snapshots it and checks the
// DELTA, never the absolute value).
//
// Two honest deviations from Fable's literal numbers, both forced by the real
// lineupRun shape (verified against worker.js, not assumed):
//  - Asserts 6/7: the pass-side luTally at L11260 fires in the SAME
//    lineupRun as the lgmiss marker block, so under a denied budget a
//    mismatch run drops TWO diagnostics (marker +1, pass tally +1), not one.
//    Assert 6 therefore checks delta 2 with no marker put and no guard row,
//    and assert 7 (marker pre-seeded) checks delta 1 — the DIFFERENCE (2-1)
//    is the marker's own exactly-one increment, and delta 1 in assert 7
//    proves the marker path made NO diagAllow call (any call under a denied
//    budget would have made it 2).
//  - Assert 5: the hold path calls BOTH helpers (L11250), so the lineupRun
//    half drops two; luHoldLedger's own exactly-one is pinned by its direct
//    unit call in the same assert.
// Run: node test-h3-lineup-diagnostics-soft-budget.mjs (exit 1 on any FAIL)
import {
  lineupRun, luTally, luHoldLedger, kvbAllow, kvbReset,
  KVB_SOFT, KVB_HARD, KVB_CRIT, DIAG_DROPPED, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const day = new Date().toISOString().slice(0, 10).replace(/-/g, ""); // ymd, as lineupRun uses
const dayDash = new Date().toISOString().slice(0, 10);

// ---------- counting fake KV (records every get/put incl. put options/TTL) ----------
function countingEnv(seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const gets = [], puts = [], dels = [];
  const STATE = {
    get: async (k) => { gets.push(k); return store.has(k) ? store.get(k) : null; },
    put: async (k, v, o) => { puts.push({ k, v: String(v), o }); store.set(k, String(v)); },
    delete: async (k) => { dels.push(k); store.delete(k); },
  };
  return { STATE, store, gets, puts, dels };
}
// Drive the per-isolate non-critical budget to exactly KVB_SOFT (200) using a
// throwaway env: kvbAllow("diag") succeeds 200 times, then refuses. The
// slice refills (every 25) write kvbw:<date> into the throwaway store only.
async function driveToSoft() {
  const env = countingEnv();
  for (let i = 0; i < 200; i++) if (!(await kvbAllow(env, "diag"))) return false;
  return true;
}
const dropped = () => DIAG_DROPPED; // live binding read

// ---------- mocked network + lineup harness (trimmed from test-lineup-uel-2026-11-26.mjs) ----------
const CELTIC = "Celtic", TORREENSE = "Torreense";
let scen = null;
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
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: scen.fmLeague?.name || "Europa League", ccode: scen.fmLeague?.ccode || "INT", primaryId: 73, matches: [m] }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (!scen || String(scen.fmId) !== String(id)) return { ok: false, status: 404, json: async () => ({}) };
    const det = { general: { matchRound: "5", leagueName: "Europa League" },
      header: { teams: [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }],
        status: { utcTime: new Date(scen.koMs).toISOString(), started: false, finished: false, cancelled: false } },
      content: {} };
    if (scen.fmXi === "full") det.content.lineup = fmLineupBlock(scen.home, scen.away, scen.fmType);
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
function fakeEnv(initial = {}, extra = {}, sharedStore = null) {
  const store = sharedStore || new Map(Object.entries(initial));
  const captured = [];
  return {
    // B1-Q1 (2026-11-30): send2 is a STRICT master stop (unset ENABLED stops
    // too) — the rebase onto post-B1 main needs ENABLED:'true' here, same as
    // the 14 suites B1 updated; test-only, no production behaviour change.
    ENABLED: "true",
    captured, store, CARD_TEMPLATE: "legacy", ...extra,
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v, o) => { store.set(k, String(v)); captured.push([k, v, o]); },
      putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const lineupCount = (out) => out.filter((x) => x.kind === "lineup").length;
const skipOf = (out) => out.filter((x) => x.skip).map((x) => x.skip);
const guardWhats = (env) => env.captured.filter(([k]) => k === "guard:log").flatMap(([, v]) => { try { return JSON.parse(v).map((l) => l.what); } catch { return []; } });
async function runLineupEnv(s, envExtra = {}, opts = {}) {
  scen = s;
  const env = opts.env || fakeEnv({}, envExtra, opts.store || null);
  const out = await lineupRun(env, opts.dry === false ? false : true);
  await guardFlush(env);
  scen = null;
  return { out, env };
}
const mkScen = (o) => ({ home: TORREENSE, away: CELTIC, fmId: 6112359, espnId: "401915512",
  koMs: Date.now() + 30 * 60000, fmType: "standard", espnXi: "full", fmXi: "full", ...o });
const MISMATCH = { fmLeague: { name: "Belgian Pro League", ccode: "BEL" } }; // unmapped: probe returns league_mismatch
const MK = `lgmiss:${day}:uefa.europa`;

// ---------- (1) thresholds unchanged ----------
check("1. KVB_SOFT is 200 and KVB_HARD is 300", KVB_SOFT === 200 && KVB_HARD === 300, `${KVB_SOFT}/${KVB_HARD}`);

// ---------- (2) the three diagnostic prefixes are out of KVB_CRIT ----------
check("2. KVB_CRIT rejects luh:, lgmiss:, lucnt:", !KVB_CRIT.test("luh:fixture") && !KVB_CRIT.test("lgmiss:2026-11-30:league") && !KVB_CRIT.test("lucnt:2026-11-30:standard"));

// ---------- (3) every remaining alternative still matches ----------
{
  const keys = ["last:x", "pday:2026-11-30", "q:x", "yt:x", "lu:x", "luk:x", "ev:x", "pub:x", "bul:x", "count:x", "count2:x", "apcount:x", "cxg:x", "cxf:x", "cxr:x", "cxq:x", "t2hist:x", "t2snap:x", "t2pend:x", "t2seen:x", "t2day:x", "alb:x", "sp:x"];
  const bad = keys.filter((k) => !KVB_CRIT.test(k));
  check("3. all other KVB_CRIT alternatives still match", bad.length === 0, "missed: " + bad.join(","));
}

// ---------- (4) luTally denied: exactly one diagAllow, no state access, DIAG_DROPPED +1 ----------
// Observable translation (kvbAllow is internal, not spied): at b.w=200 a
// non-critical key is refused, so the denial itself proves diagAllow called
// kvbAllow(env, "diag"); DIAG_DROPPED +1 proves it was called exactly once.
{
  kvbReset();
  check("4a. premise: budget drives to exactly 200", await driveToSoft());
  const env = countingEnv();
  const before = dropped();
  await luTally(env, day, "standard");
  check("4. denied luTally: no STATE.get/put, DIAG_DROPPED +1", env.gets.length === 0 && env.puts.length === 0 && dropped() - before === 1, `gets=${env.gets.length} puts=${env.puts.length} delta=${dropped() - before}`);
}

// ---------- (5) luHoldLedger denied: same, plus the hold still emits fm_hold ----------
{
  kvbReset();
  await driveToSoft();
  const env = countingEnv();
  const before = dropped();
  await luHoldLedger(env, { id: "fm6112359", date: new Date().toISOString() }, "unavailable", "uefa.europa");
  check("5a. denied luHoldLedger: no STATE.get/put, DIAG_DROPPED +1", env.gets.length === 0 && env.puts.length === 0 && dropped() - before === 1, `gets=${env.gets.length} puts=${env.puts.length} delta=${dropped() - before}`);
  kvbReset();
  await driveToSoft();
  const beforeRun = dropped();
  const { out, env: e2 } = await runLineupEnv(mkScen({ fmType: "unavailable" }));
  check("5b. denied-budget hold still emits lineup_skip fm_hold", lineupCount(out) === 0 && skipOf(out).includes("fm_hold"), JSON.stringify(skipOf(out)));
  check("5c. denied-budget hold writes no luh:/lucnt: keys", !e2.store.has("luh:fm6112359") && ![...e2.store.keys()].some((k) => k.startsWith("lucnt:")), [...e2.store.keys()].join(","));
  check("5d. denied-budget hold drops exactly two diagnostics (tally + ledger)", dropped() - beforeRun === 2, `delta=${dropped() - beforeRun}`);
}

// ---------- (6) lgmiss marker denied: read occurs, no put, no guard row, marker's share is +1 ----------
{
  kvbReset();
  await driveToSoft();
  const store = new Map();
  const env = fakeEnv({}, {}, store);
  // counting wrapper on the marker key only: record STATE.get calls for MK
  const rawGet = env.STATE.get.bind(env.STATE);
  const markerGets = [];
  env.STATE.get = async (k, fmt) => { if (k === MK) markerGets.push(k); return rawGet(k, fmt); };
  const before = dropped();
  const { out } = await runLineupEnv(mkScen(MISMATCH), {}, { store, dry: false, env });
  const puts = env.captured.filter(([k]) => k === MK);
  check("6a. denied marker: the existing marker read occurs", markerGets.length === 1, `reads=${markerGets.length}`);
  check("6b. denied marker: no lgmiss: put and no fm_lgkey_miss row", puts.length === 0 && guardWhats(env).filter((w) => w === "fm_lgkey_miss").length === 0, `puts=${puts.length} rows=${guardWhats(env).filter((w) => w === "fm_lgkey_miss").length}`);
  check("6c. denied mismatch run: lineup still posts (denial is non-blocking)", lineupCount(out) === 1, JSON.stringify(skipOf(out)));
  // Delta is 2 (marker + pass-side tally at L11260); the marker's own share
  // is exactly 1 — proven by the assert-7 control below (delta 1 with the
  // marker present, tally only). See the file header.
  check("6d. denied mismatch run drops 2 diagnostics (marker + pass tally)", dropped() - before === 2, `delta=${dropped() - before}`);
}

// ---------- (7) marker already exists: no diagAllow for the marker ----------
{
  kvbReset();
  await driveToSoft();
  const store = new Map([[MK, "1"]]);
  const before = dropped();
  const { out, env } = await runLineupEnv(mkScen(MISMATCH), {}, { store, dry: false });
  const markerPuts = env.captured.filter(([k]) => k === MK);
  check("7a. existing marker: no marker put, no fm_lgkey_miss row", markerPuts.length === 0 && guardWhats(env).filter((w) => w === "fm_lgkey_miss").length === 0 && store.get(MK) === "1", `puts=${markerPuts.length} rows=${guardWhats(env).filter((w) => w === "fm_lgkey_miss").length}`);
  check("7b. existing marker: lineup still posts", lineupCount(out) === 1, JSON.stringify(skipOf(out)));
  // Delta is 1 (pass-side tally only). Had the marker path called diagAllow
  // under this denied budget it would have been 2 — so delta 1 proves the
  // marker short-circuit made NO diagAllow call. (Fable's literal "does not
  // change" assumed the marker runs in isolation; the pass tally in the same
  // run contributes the +1. See the file header.)
  check("7c. existing marker: DIAG_DROPPED +1 (pass tally only, marker gated out)", dropped() - before === 1, `delta=${dropped() - before}`);
}

// ---------- (8) luTally allow-path: key/value/TTL preserved ----------
{
  kvbReset();
  const env = countingEnv({ [`lucnt:${day}:standard`]: "3" });
  await luTally(env, day, "standard");
  const put = env.puts.find((p) => p.k === `lucnt:${day}:standard`);
  check("8. allowed luTally: key + incremented value + TTL 172800", !!put && put.v === "4" && put.o && put.o.expirationTtl === 172800, JSON.stringify(put));
}

// ---------- (9) luHoldLedger allow-path: key/n/payload/TTL preserved ----------
{
  kvbReset();
  const ko = new Date().toISOString();
  const env = countingEnv({ "luh:fm6112359": JSON.stringify({ n: 2, last: "predicted", lg: "uefa.europa", ko }) });
  await luHoldLedger(env, { id: "fm6112359", date: ko }, "unavailable", "uefa.europa");
  const put = env.puts.find((p) => p.k === "luh:fm6112359");
  let body = null; try { body = JSON.parse(put ? put.v : "null"); } catch {}
  check("9. allowed luHoldLedger: frozen key, n+1, payload, TTL 21600", !!put && !!body && body.n === 3 && body.last === "unavailable" && body.lg === "uefa.europa" && body.ko === ko && put.o && put.o.expirationTtl === 21600, JSON.stringify(put));
}

// ---------- (10) lgmiss marker allow-path: written "1" + TTL 86400 + unchanged guard row ----------
{
  kvbReset();
  const store = new Map();
  const { out, env } = await runLineupEnv(mkScen(MISMATCH), {}, { store, dry: false });
  const put = env.captured.find(([k]) => k === MK);
  check("10a. allowed marker: lgmiss: written as \"1\" with TTL 86400", !!put && String(put[1]) === "1" && put[2] && put[2].expirationTtl === 86400, JSON.stringify(put));
  check("10b. allowed marker: exactly one unchanged fm_lgkey_miss row", guardWhats(env).filter((w) => w === "fm_lgkey_miss").length === 1, JSON.stringify(guardWhats(env)));
  check("10c. allowed marker: lineup still posts", lineupCount(out) === 1, JSON.stringify(skipOf(out)));
}

// ---------- (11) soft boundary: diag refused at exactly 200, HARD still 300 ----------
{
  kvbReset();
  const env = countingEnv();
  let ok200 = true;
  for (let i = 0; i < 200; i++) if (!(await kvbAllow(env, "diag"))) { ok200 = false; break; }
  const refused201 = (await kvbAllow(env, "diag")) === false;
  const critStillAllowed = (await kvbAllow(env, "lu:x")) === true; // crit class: allowed up to HARD 300
  check("11a. 200 diag writes allowed, 201st refused, crit still allowed (HARD 300)", ok200 && refused201 && critStillAllowed, `ok200=${ok200} refused201=${refused201} crit=${critStillAllowed}`);
  const env2 = countingEnv();
  const before = dropped();
  await luTally(env2, day, "standard");
  await luHoldLedger(env2, { id: "fm6112359", date: new Date().toISOString() }, "unavailable", "uefa.europa");
  check("11b. at the boundary no diagnostic writer reaches its put", env2.puts.length === 0 && dropped() - before === 2, `puts=${env2.puts.length} delta=${dropped() - before}`);
}

// ---------- (12) kvbAllow exception is non-blocking ----------
{
  kvbReset();
  // env whose STATE.raw getter throws: kvbAllow reads env.STATE.raw outside
  // any try, so it rejects; diagAllow rejects; both helpers swallow it.
  // (Dry runs: the lu: claim path that also reads .raw is !dry-gated.)
  const throwingEnv = () => {
    const store = new Map();
    const STATE = {
      get: async (k) => (k === "guard:log" ? "[]" : (store.has(k) ? store.get(k) : null)),
      put: async (k, v, o) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    };
    Object.defineProperty(STATE, "raw", { get() { throw new Error("kvb boom"); } });
    return { STATE, store, CARD_TEMPLATE: "legacy" };
  };
  let threw = false;
  try { await luTally(throwingEnv(), day, "standard"); } catch { threw = true; }
  check("12a. throwing kvbAllow: luTally still resolves", !threw, "luTally rejected");
  threw = false;
  try { await luHoldLedger(throwingEnv(), { id: "fm6112359", date: new Date().toISOString() }, "unavailable", "uefa.europa"); } catch { threw = true; }
  check("12b. throwing kvbAllow: luHoldLedger still resolves", !threw, "luHoldLedger rejected");
  const { out: oHold } = await runLineupEnv(mkScen({ fmType: "unavailable" }), {}, { env: throwingEnv() });
  check("12c. throwing kvbAllow: hold decision unchanged (fm_hold)", lineupCount(oHold) === 0 && skipOf(oHold).includes("fm_hold"), JSON.stringify(skipOf(oHold)));
  const { out: oPass } = await runLineupEnv(mkScen({ fmType: "standard" }), {}, { env: throwingEnv() });
  check("12d. throwing kvbAllow: pass decision unchanged (posts)", lineupCount(oPass) === 1, JSON.stringify(skipOf(oPass)));
}

console.log(`\nh3-lineup-diagnostics-soft-budget: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
