// test-mustcover-outage-rescue-2026-12-01.mjs — must-cover outage fix (1 Dec 2026).
//
// The outage (preflight HIGH-2, 29 Nov 2026): FotMob matchDetails returned
// started=false for live fixtures -> postponed-late holds + subrequest-budget
// saturation, and must-cover fixtures (Rosario/Dortmund/Como/Corinthians/
// Atlético-MG/Boca) silently never published. Two silent halves:
//   (a) a null det skipped the record with NO guard log and NO out entry;
//   (b) the postponed-late ESPN-live override flipped truth to live but the
//       goals loop still read the STALE det's empty event list, so a goal ESPN
//       already listed never posted (the Zamalek class).
// The fix: mcCountedFetch (counted + logged exhaustion signal; hard refusal
// for the SECONDARY rescue leg only — the PRIMARY fmDetails path never refuses,
// see block A2), fmDetails through it, MC_BUDGET_RESERVE = 10 held back from the kickoff burst,
// and espnGoalFtRescue (ESPN goal/FT rescue on the same mcPublish + claim chain).
//
// Stubbed fetch (FotMob bundle + matchDetails + ESPN scoreboard/summary) +
// in-memory STATE, dry mode throughout (mcPublish returns true without claiming,
// so "posted" here is a rehearsal — the dedupe assertions use the claimHeld
// pre-checks, which run in dry mode too; in production mcPublish's atomic claim
// is the second guard). No live calls. Run: node test-mustcover-outage-rescue-2026-12-01.mjs
import { mustCoverTick, kickoffTick, mcGoalKey, mcGoalKeyParts, mcCountedFetch, mcBudgetLeft, subReset, subCount, getGuardBuf, resetGuardBuf, SUB_LIM, MC_BUDGET_RESERVE, espnGoalFtRescue, fmDetails } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log("  PASS", name, "->", JSON.stringify(got)); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const today = ymd(new Date());
const yesterday = ymd(new Date(Date.now() - 86400000));
const agoMin = (m) => new Date(Date.now() - m * 60000).toISOString();
const FMID = 6530902;

// ---------- canned payloads (real shapes) ----------
const staleDet = (utcTime, hs = 0, as = 0) => ({
  header: {
    status: { utcTime, cancelled: false, started: false, finished: false },
    teams: [{ name: "Zamalek SC", score: hs }, { name: "Club Africain", score: as }],
  },
  general: { matchTimeUTCDate: utcTime },
  content: { matchFacts: { events: { events: [] } } },
});
const EMPTY_BUNDLE = { leagues: [] };

// ESPN state, varied per block. Scoreboard and summary agree by construction.
let espnState = "in", espnHs = "1", espnAs = "0", espnOk = true;
let espnGoals = [{ min: "67", team: "Zamalek", player: "Ahmed Sayed Zizo" }];
const espnBoard = () => espnOk ? { events: [{ id: 401932182, date: agoMin(70), status: { type: { state: espnState, detail: espnState === "in" ? "Second Half" : espnState === "post" ? "Full Time" : "12:00", shortDetail: espnState === "in" ? "Second Half" : espnState === "post" ? "Full Time" : "12:00" } }, competitions: [{ competitors: [
  { homeAway: "home", team: { displayName: "Zamalek" }, score: espnHs },
  { homeAway: "away", team: { displayName: "Club Africain" }, score: espnAs },
] }] }] } : null;
const espnSummary = () => espnOk ? { header: { competitions: [{ date: agoMin(70), status: { type: { state: espnState, detail: espnState === "in" ? "Second Half" : espnState === "post" ? "Full Time" : "12:00", shortDetail: espnState === "in" ? "Second Half" : espnState === "post" ? "Full Time" : "12:00" } }, competitors: [
  { homeAway: "home", team: { displayName: "Zamalek" }, score: espnHs },
  { homeAway: "away", team: { displayName: "Club Africain" }, score: espnAs },
], details: espnGoals.map((g) => ({ clock: { displayValue: g.min + "'" }, team: { displayName: g.team }, scoringPlay: true, ownGoal: !!g.og, penaltyKick: !!g.pen, participants: [{ athlete: { displayName: g.player } }] })) }] } } : null;

// Fresh env per block: fmDetails/fmBundleCached memoise per invocation on the
// env object, so a shared env would serve a STALE det to later blocks (the
// worker creates a fresh env per tick; the test must do the same).
function freshEnv() {
  const st = new Map();
  return { env: { STATE: {
    get: async (k) => (st.has(k) ? st.get(k) : null),
    put: async (k, v) => { st.set(k, v); },
    delete: async (k) => { st.delete(k); },
  } }, store: st };
}
let fetchCalls = 0;
let fmMode = "down"; // down | stale | stale0 | staleHT
function stubAll() {
  fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    const u = String(url);
    if (u.includes("matchDetails?matchId=" + FMID)) {
      if (fmMode === "down") throw new Error("fotmob down");
      if (fmMode === "stale") return { ok: true, json: async () => staleDet(agoMin(20), 1, 0) };
      if (fmMode === "stale0") return { ok: true, json: async () => staleDet(agoMin(25), 0, 0) };
      if (fmMode === "staleHT") { const d = staleDet(agoMin(25), 0, 0); d.header.status.liveTime = { short: "HT", long: "Half Time" }; return { ok: true, json: async () => d }; }
    }
    if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => EMPTY_BUNDLE };
    if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) { const b = espnBoard(); return b ? { ok: true, json: async () => b } : { ok: false, status: 404, json: async () => ({}) }; }
    if (u.includes("site.api.espn.com") && u.includes("/summary")) { const b = espnSummary(); return b ? { ok: true, json: async () => b } : { ok: false, status: 404, json: async () => ({}) }; }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}
function seedMcDay(store, rec) {
  store.set("mcday:" + today, JSON.stringify([rec]));
  store.set("mcday:" + yesterday, JSON.stringify([]));
}
const REC = { fmId: FMID, espnId: "401932182", lg: "caf.champions", day: today };
const guardWhats = () => getGuardBuf().map((l) => l.what);

console.log("== A. counted-fetch wrapper: counts once, refuses past the limit, logs once ==");
{
  resetGuardBuf();
  const { env } = freshEnv();
  subReset(env, 0);
  stubAll();
  const r1 = await mcCountedFetch(env, "https://site.api.espn.com/apis/site/v2/sports/soccer/caf.champions/scoreboard?dates=" + today, undefined, "probe");
  check("wrapper ok fetch returns ok + counts 1", [r1.ok, subCount(env)], [true, 1]);
  check("wrapper leaves budget", mcBudgetLeft(env), SUB_LIM - 1);
  subReset(env, SUB_LIM);
  const before = fetchCalls;
  const r2 = await mcCountedFetch(env, "https://site.api.espn.com/apis/site/v2/sports/soccer/caf.champions/scoreboard?dates=" + today, undefined, "probe");
  const r3 = await mcCountedFetch(env, "https://site.api.espn.com/apis/site/v2/sports/soccer/caf.champions/scoreboard?dates=" + today, undefined, "probe");
  check("wrapper past limit refuses without fetching", [r2.ok, r2.reason, r3.ok, r3.reason, fetchCalls - before], [false, "budget_exhausted", false, "budget_exhausted", 0]);
  check("wrapper exhaustion logged once per tick", guardWhats().filter((w) => w === "mc_budget_exhausted").length, 1);
  check("reserve constant", [SUB_LIM, MC_BUDGET_RESERVE, SUB_LIM - MC_BUDGET_RESERVE], [45, 10, 35]);
}

console.log("== A2. PRIMARY path never refuses: fmDetails past the limit still fetches ==");
// F14 (test-fwave-seals-2026-11-27, 2026-12-01): a normal 4-FT must-cover tick
// counts 62 subrequests on PRISTINE main — past SUB_LIM 45. A hard refusal on
// fmDetails starved real FT posts (Y3's FT stats-guard fetch + T1's whole det
// fetch) while every other leg kept spending past the cap anyway, so it could
// never prevent the platform throw. The wrapper logs the crossing once and
// the primary fetch proceeds, exactly like pristine main; only the SECONDARY
// rescue leg refuses (block D).
{
  resetGuardBuf();
  const { env } = freshEnv();
  fmMode = "stale"; stubAll();
  subReset(env, SUB_LIM);
  const before = fetchCalls;
  const det = await fmDetails(env, FMID);
  check("fmDetails past limit still fetches (soft primary)", [!!det, fetchCalls - before, subCount(env)], [true, 1, SUB_LIM + 1]);
  check("soft crossing guard-logged once", guardWhats().filter((w) => w === "mc_budget_exhausted").length, 1);
}

console.log("== B. det null (FotMob down) + ESPN live goal -> rescue posts the goal ==");
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "down"; espnState = "in"; espnHs = "1"; espnAs = "0"; espnOk = true;
  espnGoals = [{ min: "67", team: "Zamalek", player: "Ahmed Sayed Zizo" }];
  stubAll(); seedMcDay(store, REC);
  const out = await mustCoverTick(env, true);
  const goal = out.find((o) => o && o.fmId === FMID && o.kind === "goal");
  check("rescue goal posts (dry rehearsal)", goal ? { posted: goal.posted, rescue: goal.rescue, min: goal.min, player: goal.player } : null, { posted: true, rescue: true, min: "67", player: "Ahmed Sayed Zizo" });
  checkBool("no silent skip for the record", !out.some((o) => o && o.fmId === FMID && o.skip === undefined && o.kind === "gate"), JSON.stringify(out));
}

console.log("== C. det null + ESPN final 2-1 with scorers -> rescue posts the FT ==");
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "down"; espnState = "post"; espnHs = "2"; espnAs = "1"; espnOk = true;
  espnGoals = [
    { min: "23", team: "Zamalek", player: "Ahmed Sayed Zizo" },
    { min: "55", team: "Club Africain", player: "Anice Badri" },
    { min: "78", team: "Zamalek", player: "Mostafa Shalaby" },
  ];
  stubAll(); seedMcDay(store, REC);
  const out = await mustCoverTick(env, true);
  const ft = out.find((o) => o && o.fmId === FMID && o.kind === "ft");
  check("rescue FT posts (dry rehearsal)", ft ? { posted: ft.posted, rescue: ft.rescue } : null, { posted: true, rescue: true });
}

console.log("== D. budget exhausted -> rescue refuses LOUDLY, nothing posts, nothing silent ==");
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "down"; espnState = "in"; espnHs = "1"; espnAs = "0"; espnOk = true;
  espnGoals = [{ min: "67", team: "Zamalek", player: "Ahmed Sayed Zizo" }];
  stubAll(); seedMcDay(store, REC);
  subReset(env, SUB_LIM);
  const out = await mustCoverTick(env, true);
  const held = out.find((o) => o && o.fmId === FMID);
  check("budget hold is a visible out entry", held ? held.skip : null, "mc-budget-exhausted");
  checkBool("budget exhaustion guard-logged", guardWhats().includes("mc_budget_exhausted"), guardWhats().join(","));
  checkBool("nothing posts under exhaustion", !out.some((o) => o && o.posted), JSON.stringify(out));
}

console.log("== E. duplicate guards: pre-held goal key / FT claim -> rescue skips, no post ==");
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "down"; espnState = "in"; espnHs = "1"; espnAs = "0"; espnOk = true;
  espnGoals = [{ min: "67", team: "Zamalek", player: "Ahmed Sayed Zizo" }];
  stubAll(); seedMcDay(store, REC);
  // the SAME key the rescue builds (minute + credited team + scorer)
  const key = mcGoalKey(FMID, { timeStr: "67", isHome: true, player: { name: "Ahmed Sayed Zizo" }, homeScore: 0, awayScore: 0 }, "Zamalek", "Club Africain", 0);
  store.set(key, "1");
  const out = await mustCoverTick(env, true);
  const goal = out.find((o) => o && o.fmId === FMID && o.kind === "goal");
  check("pre-held goal key -> rescue-dup, no post", goal ? { skip: goal.skip, posted: goal.posted } : null, { skip: "rescue-dup", posted: undefined });
  // cross-path key equality: the FotMob spelling (Zamalek SC) must key the SAME
  // goal as the ESPN spelling (Zamalek), or a feed-posted goal could re-post
  // through the rescue. teamCanon collapses both to the Arabic name.
  const fmKey = mcGoalKey(FMID, { timeStr: "67", isHome: true, player: { name: "Ahmed Sayed Zizo" }, homeScore: 0, awayScore: 0 }, "Zamalek SC", "Club Africain", 0);
  check("FotMob spelling keys the same goal as ESPN spelling", fmKey, key);
}
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "down"; espnState = "post"; espnHs = "2"; espnAs = "1"; espnOk = true;
  espnGoals = [
    { min: "23", team: "Zamalek", player: "Ahmed Sayed Zizo" },
    { min: "55", team: "Club Africain", player: "Anice Badri" },
    { min: "78", team: "Zamalek", player: "Mostafa Shalaby" },
  ];
  stubAll(); seedMcDay(store, REC);
  store.set("ev:ft:fm" + FMID, "1"); // feed already posted this FT
  const out = await mustCoverTick(env, true);
  const ft = out.find((o) => o && o.fmId === FMID && o.kind === "ft");
  check("feed-FT claim held -> rescue skips FT, no post", ft ? { skip: ft.skip, posted: ft.posted } : null, { skip: "feed-ft", posted: undefined });
}
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "down"; espnState = "post"; espnHs = "2"; espnAs = "1"; espnOk = true;
  espnGoals = [
    { min: "23", team: "Zamalek", player: "Ahmed Sayed Zizo" },
    { min: "55", team: "Club Africain", player: "Anice Badri" },
    { min: "78", team: "Zamalek", player: "Mostafa Shalaby" },
  ];
  stubAll(); seedMcDay(store, REC);
  store.set("mcft:" + FMID, "1"); // must-cover already posted this FT
  const out = await mustCoverTick(env, true);
  const ft = out.find((o) => o && o.fmId === FMID && o.kind === "ft");
  check("mcft marker held -> rescue-ft-dup, no post", ft ? { skip: ft.skip, posted: ft.posted } : null, { skip: "rescue-ft-dup", posted: undefined });
}

console.log("== F. stale det (Zamalek class): override flips truth but rescue posts the goal ==");
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "stale"; espnState = "in"; espnHs = "1"; espnAs = "0"; espnOk = true;
  espnGoals = [{ min: "67", team: "Zamalek", player: "Ahmed Sayed Zizo" }];
  stubAll(); seedMcDay(store, REC);
  const out = await mustCoverTick(env, true);
  checkBool("no truth_postponed-late skip", !out.some((o) => o && o.fmId === FMID && o.skip === "truth_postponed-late"), JSON.stringify(out));
  const goal = out.find((o) => o && o.fmId === FMID && o.kind === "goal");
  check("stale-det goal posts via rescue (the old code posted nothing)", goal ? { posted: goal.posted, rescue: goal.rescue, min: goal.min } : null, { posted: true, rescue: true, min: "67" });
  checkBool("no retraction entry on a proven-stale det", !out.some((o) => o && o.fmId === FMID && o.kind === "var"), JSON.stringify(out));
}

console.log("== G. stale det + ALREADY-POSTED goal: rescue dups it, retract must NOT fire ==");
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  // staleHT: the stale det still carries liveTime "HT", so the live-gate lets
  // execution reach mcRetractCheck (a plain stale det exits at the gate first).
  // On PRISTINE main this setup emits a FALSE var retraction for the genuine
  // 20' goal (stale 0-0 header + 0 events "prove" it false via trigger (b)) —
  // verified by a scratch probe against baseline/worker.js. The fix skips
  // retract for a record whose det is proven stale.
  fmMode = "staleHT"; espnState = "in"; espnHs = "1"; espnAs = "0"; espnOk = true;
  espnGoals = [{ min: "20", team: "Zamalek", player: "Ahmed Sayed Zizo" }];
  stubAll(); seedMcDay(store, REC);
  // the bot already posted Zizo 20' (index triple) — the stale 0-0 det + 0 events
  // would "prove" it false via retract trigger (b) if retract ran on this tick.
  const key = mcGoalKey(FMID, { timeStr: "20", isHome: true, player: { name: "Ahmed Sayed Zizo" }, homeScore: 0, awayScore: 0 }, "Zamalek", "Club Africain", 0);
  const parts = mcGoalKeyParts(key);
  store.set(key, "1");
  store.set("mcgoalidx:" + FMID, JSON.stringify([[parts.min, parts.teamK, parts.pk]]));
  const out = await mustCoverTick(env, true);
  const goal = out.find((o) => o && o.fmId === FMID && o.kind === "goal");
  check("already-posted goal is dup-skipped, not re-posted", goal ? { skip: goal.skip, posted: goal.posted } : null, { skip: "rescue-dup", posted: undefined });
  checkBool("no false retraction of a genuine goal on a stale det", !out.some((o) => o && o.fmId === FMID && o.kind === "var"), JSON.stringify(out));
}

console.log("== H. ESPN says pre/postponed -> rescue holds visibly, no post ==");
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "down"; espnState = "pre"; espnHs = ""; espnAs = ""; espnOk = true;
  espnGoals = [];
  stubAll(); seedMcDay(store, REC);
  const out = await mustCoverTick(env, true);
  const held = out.find((o) => o && o.fmId === FMID);
  check("pre fixture -> visible mc-rescue-pre hold", held ? held.skip : null, "mc-rescue-pre");
  checkBool("hold guard-logged", guardWhats().includes("mc_rescue_hold"), guardWhats().join(","));
  checkBool("nothing posts for a pre fixture", !out.some((o) => o && o.posted), JSON.stringify(out));
}

console.log("== I. kickoff cold burst still fits under the new reserve ==");
{
  resetGuardBuf();
  const { env } = freshEnv();
  stubAll();
  const cat = {};
  globalThis.fetch = async (url) => {
    fetchCalls++;
    const u = String(url);
    const b = u.includes("fotmob.com/api/data/matches?date=") ? "bundle" : u.includes("/scoreboard") ? "scoreboard" : u.includes("/summary") ? "summary" : "srcleg";
    cat[b] = (cat[b] || 0) + 1;
    if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => EMPTY_BUNDLE };
    if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) return { ok: true, json: async () => ({ events: [] }) };
    if (u.includes("site.api.espn.com") && u.includes("/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details: [] }] } }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  fetchCalls = 0;
  const out = await kickoffTick(env);
  check("cold kickoff: no KO posts on empty boards", out.length, 0);
  check("cold kickoff: 34 ESPN scoreboards (M4 pin, by category)", cat.scoreboard, 34); // 2026-12-06 (Copa do Brasil coverage): was 32, +2 for the bra.copa_do_brazil ESPN arm (17 leagues x 2 days)
  // 2026-12-02 rebase: midnight straddle — fmStartedSet loads the UTC days
  // [yesterday, today] while fotmobDay loads the Algiers days [today,
  // yesterday] (Africa/Algiers is UTC+1, no DST). When CET and UTC share a
  // calendar day the union is 2 bundles; during 00:00-01:00 CET the Algiers
  // day is one ahead, so the union is 3 (one extra fetch, subN +1, budget
  // -1). The worker.js behaviour is identical to main — only the pins were
  // written for the evening case. straddle is 1 exactly in that window.
  const straddle = ymd(new Date(Date.now() + 3600000)) !== ymd(new Date()) ? 1 : 0;
  check("cold kickoff: 2 FotMob bundles (M4 pin, by category)", cat.bundle, 2 + straddle);
  // True total is 36, the same as the budget test's 36 — because the cold burst
  // (34 scoreboards + 2 bundles) now lands at subN 36, PAST the 35 reserve stop,
  // so the fotmob/tsdb src legs (365Scores/TSDB/FotMob-fixtures for alg/sau/egy
  // KO detection) never run on a cold tick: the fotmob loop's entry check fails
  // at subN 36 and the tsdb loop breaks on burstStopped. They run on the next
  // tick, when the scoreboard caches are warm and the burst is ~0 fetches — a
  // one-tick (60 s) delay for Saudi/Egypt/Algeria KO detection after a cold
  // start, inside the 30-min KO window. mustCover starts a cold tick with 9
  // left (more than base's 7, because the src legs didn't spend), and the
  // wrapper's loud crossing log +
  // the rescue leg's hard refusal are the backstop if a busier tick spends more.
  // No assertion on the reserve here beyond the constant pin in block A + the burst pins above.
  check("cold kickoff: true total fetches incl. src legs", fetchCalls, 36 + straddle);
  check("cold kickoff: subN is 36 (Copa arm +2, src legs skipped: burst lands past the 35 reserve stop)", subCount(env), 36 + straddle);
  check("cold kickoff: budget left is 9", mcBudgetLeft(env), 9 - straddle);
}

console.log("== J. rescue resolves by team names when the record has no real ESPN id ==");
{
  resetGuardBuf();
  const { env, store } = freshEnv();
  fmMode = "down"; espnState = "in"; espnHs = "1"; espnAs = "0"; espnOk = true;
  espnGoals = [{ min: "67", team: "Zamalek", player: "Ahmed Sayed Zizo" }];
  stubAll(); seedMcDay(store, { fmId: FMID, espnId: "fm" + FMID, home: "Zamalek SC", away: "Club Africain", lg: "caf.champions", day: today });
  const out = await mustCoverTick(env, true);
  const goal = out.find((o) => o && o.fmId === FMID && o.kind === "goal");
  check("synthetic record (fm espnId + names) rescues via scoreboard", goal ? { posted: goal.posted, rescue: goal.rescue } : null, { posted: true, rescue: true });
}

console.log(`\nmustcover-outage-rescue-2026-12-01: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
