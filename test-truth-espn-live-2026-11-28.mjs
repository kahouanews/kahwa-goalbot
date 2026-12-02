// test-truth-espn-live-2026-11-28.mjs — central ESPN-live corroboration
// (cards radical fix #3, 28 Nov 2026). The Zamalek class: FotMob's
// matchDetails regressed live -> pre-KO (started=false, KO 15+ min ago) so
// fixtureTruth said postponed-late and mustCoverTick held the record
// (truth_postponed-late + mc_skip, 16:17:39Z) AFTER the KO had posted.
// The detector's ko_truth_override lived ONLY in the kickoff path — every
// other consumer re-derived the same stale hold every tick.
// Fix: espnLiveCheck() (ESPN "in" + no reason wording, mirroring
// espnFinalCheck) + the override INSIDE fixtureTruth (soft holds only, KO
// 8+ min old) + the same check in mustCoverTick's postponed-late branch
// (which calls fixtureTruthDecide directly, not fixtureTruth).
// Stubbed fetch (FotMob bundle + matchDetails + ESPN scoreboard) + in-memory
// STATE. No live calls. Run: node test-truth-espn-live-2026-11-28.mjs
import { fixtureTruth, espnLiveCheck, ESPN_FALLBACK_LG, mustCoverTick } from "./worker.js";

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

// ---------- canned FotMob matchDetails (real shapes) ----------
const staleDet = (utcTime, reason) => ({
  header: {
    status: { utcTime, cancelled: false, started: false, finished: false, ...(reason ? { reason } : {}) },
    teams: [{ name: "Zamalek SC", score: 1 }, { name: "Club Africain", score: 0 }],
  },
  general: { matchTimeUTCDate: utcTime },
  content: { matchFacts: { events: { events: [] } } },
});
const ZAMALEK_STALE_20 = staleDet(agoMin(20)); // the incident: KO 20 min ago, FotMob still pre-KO
const ZAMALEK_NOTSTARTED_5 = staleDet(agoMin(5));
const ZAMALEK_NOTSTARTED_10 = staleDet(agoMin(10));
const ZAMALEK_POSTPONED = staleDet(agoMin(20), { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" });

const CAF_BUNDLE = { leagues: [{ name: "CAF Champions League", ccode: "CAF", matches: [
  { id: 6530902, home: { name: "Zamalek SC" }, away: { name: "Club Africain" }, status: { started: false, finished: false } },
] }] };
const EMPTY_BUNDLE = { leagues: [] };

// ESPN scoreboard for caf.champions — the state/detail are varied per test.
let espnState = "in", espnDetail = "Second Half", espnHasMatch = true, espnOk = true;
const espnBoard = () => espnOk ? { events: espnHasMatch ? [{ id: 123456, status: { type: { state: espnState, detail: espnDetail, shortDetail: espnDetail } }, competitions: [{ competitors: [
  { homeAway: "home", team: { displayName: "Zamalek" }, score: "1" },
  { homeAway: "away", team: { displayName: "Club Africain" }, score: "0" },
] }] }] : [] } : null;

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
function stubAll({ bundle = CAF_BUNDLE, details = ZAMALEK_STALE_20 } = {}) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matchDetails?matchId=6530902")) return { ok: true, json: async () => details };
    if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => bundle };
    if (u.includes("site.api.espn.com")) { const b = espnBoard(); return b ? { ok: true, json: async () => b } : { ok: false, status: 404, json: async () => ({}) }; }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

const SC_ZAM = { home: "Zamalek SC", away: "Club Africain", league: "CAF Champions League" };

console.log("== A. ESPN_FALLBACK_LG — CAF lines before the generic Champions League line ==");
check("caf cl name", ESPN_FALLBACK_LG("CAF Champions League"), "caf.champions");
check("caf confed name", ESPN_FALLBACK_LG("CAF Confederation Cup"), "caf.confed");
check("caf.champions key", ESPN_FALLBACK_LG("caf.champions"), "caf.champions");
check("caf.confed key", ESPN_FALLBACK_LG("caf.confed"), "caf.confed");
check("uefa cl unchanged", ESPN_FALLBACK_LG("UEFA Champions League"), "uefa.champions");
check("afc cl elite unchanged", ESPN_FALLBACK_LG("AFC Champions League Elite"), "afc.champions");
check("eng.1 unchanged", ESPN_FALLBACK_LG("Premier League"), "eng.1");

console.log("== B. espnLiveCheck (mirrors espnFinalCheck, state in, no score equality) ==");
stubAll();
espnState = "in"; espnDetail = "Second Half"; espnHasMatch = true; espnOk = true;
check("espn in -> true", await espnLiveCheck(freshEnv().env, SC_ZAM, today), true);
espnState = "pre"; espnDetail = "12:00";
check("espn pre -> false", await espnLiveCheck(freshEnv().env, SC_ZAM, today), false);
espnState = "in"; espnDetail = "Suspended";
check("espn in + Suspended detail -> false", await espnLiveCheck(freshEnv().env, SC_ZAM, today), false);
espnState = "in"; espnDetail = "Second Half"; espnHasMatch = false;
check("espn no match -> false", await espnLiveCheck(freshEnv().env, SC_ZAM, today), false);
espnHasMatch = true;
check("espn unknown league -> false", await espnLiveCheck(freshEnv().env, { home: "Zamalek SC", away: "Club Africain", league: "No Such League" }, today), false);
espnOk = false;
check("espn down -> false", await espnLiveCheck(freshEnv().env, SC_ZAM, today), false);
espnOk = true;

console.log("== C. fixtureTruth — central override (soft holds only, KO 8+ min, ESPN in) ==");
stubAll({ details: ZAMALEK_STALE_20 });
espnState = "in"; espnDetail = "Second Half"; espnHasMatch = true; espnOk = true;
{
  const t = await fixtureTruth(freshEnv().env, { ...SC_ZAM, actor: "espn", lgKey: "caf.champions" });
  check("stale postponed-late + espn in -> live", { state: t.state, why: t.why, source: t.source, fmId: t.fmId }, { state: "live", why: "ko_truth_override", source: "espn-live", fmId: 6530902 });
}
espnState = "pre"; espnDetail = "12:00";
{
  const t = await fixtureTruth(freshEnv().env, { ...SC_ZAM, actor: "espn", lgKey: "caf.champions" });
  check("stale postponed-late + espn pre -> stays postponed-late", t.state, "postponed-late");
}
espnState = "in"; espnDetail = "Second Half";
stubAll({ details: ZAMALEK_POSTPONED });
{
  const t = await fixtureTruth(freshEnv().env, { ...SC_ZAM, actor: "espn", lgKey: "caf.champions" });
  check("reason-postponed + espn in -> stays postponed (never overridden)", t.state, "postponed");
}
stubAll({ details: ZAMALEK_NOTSTARTED_5 });
{
  const t = await fixtureTruth(freshEnv().env, { ...SC_ZAM, actor: "espn", lgKey: "caf.champions" });
  check("not-started KO 5 min ago + espn in -> stays not-started (under the 8-min lag)", t.state, "not-started");
}
stubAll({ details: ZAMALEK_NOTSTARTED_10 });
{
  const t = await fixtureTruth(freshEnv().env, { ...SC_ZAM, actor: "espn", lgKey: "caf.champions" });
  check("not-started KO 10 min ago + espn in -> live", t.state, "live");
}

console.log("== D. mustCoverTick — postponed-late branch, ESPN live beats the stale hold ==");
async function runMustCover(espnIn) {
  const { env: e2, store: st2 } = freshEnv();
  espnState = espnIn ? "in" : "pre"; espnDetail = espnIn ? "Second Half" : "12:00"; espnHasMatch = true; espnOk = true;
  stubAll({ details: ZAMALEK_STALE_20 });
  st2.set("mcday:" + today, JSON.stringify([{ fmId: 6530902, espnId: "401932182", lg: "caf.champions", day: today }]));
  st2.set("mcday:" + yesterday, JSON.stringify([]));
  const out = await mustCoverTick(e2, true);
  return out;
}
{
  const out = await runMustCover(true);
  checkBool("espn in -> NO truth_postponed-late skip for fm6530902", !out.some((o) => o && o.fmId === 6530902 && o.skip === "truth_postponed-late"), JSON.stringify(out));
}
{
  const out = await runMustCover(false);
  checkBool("espn pre -> truth_postponed-late skip present for fm6530902", out.some((o) => o && o.fmId === 6530902 && o.skip === "truth_postponed-late"), JSON.stringify(out));
}

console.log(`\ntruth-espn-live-2026-11-28: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
