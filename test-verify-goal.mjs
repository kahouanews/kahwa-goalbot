// test-verify-goal.mjs — pre-publish goal verifier (2026-11-20, Sétif false goal).
// Pure decision tests use canned FotMob matchDetails JSON (no live calls); the
// end-to-end tests stub global fetch (bundle + details). Run: node test-verify-goal.mjs
import { verifyFeedGoal, verifyGoalDecide, parseScore } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got.v === want.v && (want.why === undefined || got.why === want.why);
  if (ok) { pass++; console.log("  PASS", name, "->", got.v, got.why); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};

// --- Canned FotMob matchDetails for ES Sétif vs US Biskra (match 5989885), as fetched live 20 Nov 2026 ---
// Events carry PRE-goal homeScore/awayScore (32' Belkhadem pre [0,0] -> post [0,1];
// 55' Zerrouki pre [0,1] -> post [1,1]). There is NO newScore field.
const goalEv = (time, isHome, player, hs, as, extra = {}) => ({
  time, timeStr: time, type: "Goal", isHome, player: { id: 1, name: player },
  homeScore: hs, awayScore: as, ...extra,
});
const setifDet = (clockShort, finished = false, events = null) => {
  // 2026-11-29 (Deportivo T7 re-pin): the header is computed from the
  // events actually listed (default included) — a real FotMob det's header
  // always reflects its events. The old builder defaulted the header to
  // [0,0] when events was null while the content got the default events,
  // modelling a header 0-0 vs event 0-1 payload that FotMob never sends —
  // and T7 (live header vs goal event) correctly holds on exactly that.
  const evs = events ?? [
    goalEv(32, false, "Mohammed Belkhadem", 0, 0),
    goalEv(55, true, "Merouane Zerrouki", 0, 1),
  ];
  return {
    header: {
      status: { finished, started: true, ongoing: !finished, liveTime: { short: clockShort, long: "", maxTime: 90 } },
      teams: [{ name: "ES Setif", score: evs.filter((g) => g.isHome).length },
              { name: "US Biskra", score: evs.filter((g) => !g.isHome).length }],
    },
    content: { matchFacts: { events: { events: evs } } },
  };
};
const scSetif = parseScore("GOAL! 9' — S. Akkal scores for ES Setif. ES Setif 1–0 US Biskra. Ligue 1");
const scBiskra = parseScore("M. Belkhadem 32' — Goal for US Biskra. ES Setif 0–1 US Biskra. Ligue 1");

console.log("== verifyGoalDecide (pure, canned details) ==");
// 1. Sétif case verbatim: claimed 9' Sétif goal 1-0, checked at 54' -> contradicted (P1: the
//    32' Biskra goal's pre-score [0,0] is below the claimed post-goal score [1,0]).
check("setif-false-goal-P1", verifyGoalDecide(setifDet("54'"), scSetif, 9, "ES Setif"), { v: "contradicted", why: "P1-arithmetic" });
// 2. True goal: claimed 32' Belkhadem Biskra 0-1, same details, clock 54' -> confirmed (C1).
check("biskra-true-goal-C1", verifyGoalDecide(setifDet("54'"), scBiskra, 32, "US Biskra"), { v: "confirmed", why: "C1-minute-team" });
// 3. Too early: claimed 9' goal, clock 10', no goals yet -> NOT confirmed any
//    more (2026-11-24, Al-Sadd phantom Ronaldo 35': C2 clock-arithmetic
//    confirmation is DEAD — a goal FotMob does not list is unconfirmed, never
//    confirmed on arithmetic alone). Unknown/U3-settle: run__0 holds the item
//    and re-checks it on the next tick; it posts the moment FotMob lists it
//    (C1). The fast path is C1 only.
check("too-early-settles", verifyGoalDecide(setifDet("10'", false, []), scSetif, 9, "ES Setif"), { v: "unknown", why: "U3-settle" });
// 4. FotMob down (null details) -> unknown, posts.
check("fotmob-down-unknown", verifyGoalDecide(null, scSetif, 9, "ES Setif"), { v: "unknown", why: "U1-fotmob-down" });
// 5. Minute ±1: claimed 33' Belkhadem vs FotMob 32' -> confirmed.
check("minute-plus-one", verifyGoalDecide(setifDet("54'"), scBiskra, 33, "US Biskra"), { v: "confirmed", why: "C1-minute-team" });
// 6. Own goal: FotMob event is an OG credited to Sétif (isHome true), player name differs
//    from the feed's OG player -> confirmed (names are never compared).
check("own-goal-credited", verifyGoalDecide(setifDet("70'", false, [
  goalEv(32, false, "Mohammed Belkhadem", 0, 0),
  goalEv(55, true, "Some Defender", 0, 1, { ownGoal: true }),
]), scSetif, 55, "ES Setif"), { v: "confirmed", why: "C1-minute-team" });
// 7. Same-minute two goals: both sides score at 32'; a 32' home claim matches the home one.
check("same-minute-two-goals", verifyGoalDecide(setifDet("54'", false, [
  goalEv(32, false, "Mohammed Belkhadem", 0, 0),
  goalEv(32, true, "Merouane Zerrouki", 0, 1),
]), scSetif, 32, "ES Setif"), { v: "confirmed", why: "C1-minute-team" });
// 8. Finished match: final 0-1, claimed home goal 1-0 at 9' -> contradicted (P2).
check("finished-contradiction-P2", verifyGoalDecide(setifDet("FT", true, [
  goalEv(32, false, "Mohammed Belkhadem", 0, 0),
]), scSetif, 9, "ES Setif"), { v: "contradicted", why: "P2-finished" });
// 9. Name mismatch only: claimed "S. Akkal" 32' for Biskra vs FotMob "Belkhadem" 32' Biskra
//    -> confirmed (the name is never compared; the event is).
check("name-mismatch-only", verifyGoalDecide(setifDet("54'"), scBiskra, 32, "US Biskra"), { v: "confirmed", why: "C1-minute-team" });
// 10. S1 standalone, DEFERRED not dropped (2026-11-24, Al-Sadd Waad 22'):
//     no goals at all in FotMob, clock 54', claimed 9' Sétif goal -> unknown
//     U4-late-unconfirmed. Absence in FotMob's list is FotMob lag until proven
//     otherwise; only P1/P2 (positive arithmetic proof) contradict. run__0
//     holds the item and retries while it is fresh; a false goal is held until
//     the 30-min freshness filter ages it out — never posted.
check("absence-plus-clock-S1-deferred", verifyGoalDecide(setifDet("54'", false, []), scSetif, 9, "ES Setif"), { v: "unknown", why: "U4-late-unconfirmed" });
// 11. Real goal with a stale scoreline is NOT dropped by S2: FotMob has the Sétif 9' goal
//     AND a Biskra goal at 5' the feed's score line missed (reconstructed 1-1 != claimed 1-0)
//     -> confirmed (C1 wins; S2 is guarded by !hasMatch).
check("stale-scoreline-not-dropped", verifyGoalDecide(setifDet("54'", false, [
  goalEv(5, false, "Mohammed Belkhadem", 0, 0),
  goalEv(9, true, "Merouane Zerrouki", 0, 1),
]), scSetif, 9, "ES Setif"), { v: "confirmed", why: "C1-minute-team" });
// 12. Swapped orientation: FotMob's home is Biskra (header teams reversed, isHome flipped);
//     claimed 32' Belkhadem Biskra still confirms.
const swapped = setifDet("54'");
swapped.header.teams = [{ name: "US Biskra", score: 1 }, { name: "ES Setif", score: 1 }];
swapped.content.matchFacts.events.events = [
  goalEv(32, true, "Mohammed Belkhadem", 0, 0),   // isHome=true here means Biskra (FotMob home)
  goalEv(55, false, "Merouane Zerrouki", 1, 0),   // pre [1,0] in FotMob orientation = [0,1] in sc orientation
];
check("swapped-orientation", verifyGoalDecide(swapped, scBiskra, 32, "US Biskra"), { v: "confirmed", why: "C1-minute-team" });
// 13. P1 with a later goal for the SAME team: claimed 9' Sétif 1-0; FotMob's 20' Sétif goal
//     has pre-score [0,0] -> the 9' goal cannot have existed -> contradicted.
check("later-same-team-goal-P1", verifyGoalDecide(setifDet("54'", false, [
  goalEv(20, true, "Merouane Zerrouki", 0, 0),
]), scSetif, 9, "ES Setif"), { v: "contradicted", why: "P1-arithmetic" });
// 13b. Espi 85' (Real Madrid 2-1 Celta Vigo, 21 Nov 2026): the actor says 85', FotMob
//      records the SAME goal at 86' (pre [1,1]). P1 must NOT fire on FotMob's own
//      goal — the ±1 tolerance matches C1. Before the fix this dropped a real goal.
const espiDet = {
  header: {
    status: { finished: false, started: true, ongoing: true, liveTime: { short: "86'", long: "", maxTime: 90 } },
    teams: [{ name: "Real Madrid", score: 2 }, { name: "Celta Vigo", score: 1 }],
  },
  content: { matchFacts: { events: { events: [
    goalEv(6, false, "Pablo Duran", 0, 0),
    goalEv(66, true, "Jude Bellingham", 0, 1),
    goalEv(86, true, "Carlos Espi", 1, 1),
  ] } } },
};
check("espi-85-vs-fotmob-86-P1-no-fire", verifyGoalDecide(espiDet, { home: "Real Madrid", away: "Celta Vigo", hs: "2", as: "1" }, 85, "Real Madrid"), { v: "confirmed", why: "C1-minute-team" });
// 14. Clock from events when liveTime is absent (e.g. "HT"): the fallback clock is the latest
//     event minute (55). The 55' Sétif goal's pre-score [1,0] is CONSISTENT with the claimed
//     9' goal (P1 does not fire), but no FotMob goal sits at 9'±1 and the clock is past 9+10,
//     so the verdict is now DEFERRED (U4, 2026-11-24 — S1 no longer contradicts
//     on absence alone), proving the events-fallback clock is used.
const noClock = setifDet("", false, [goalEv(55, true, "Merouane Zerrouki", 1, 0)]);
noClock.header.status.liveTime = {};
check("clock-from-events", verifyGoalDecide(noClock, scSetif, 9, "ES Setif"), { v: "unknown", why: "U4-late-unconfirmed" });

// --- End-to-end verifyFeedGoal with stubbed fetch (bundle + details) ---
console.log("== verifyFeedGoal (stubbed fetch) ==");
const bundle = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989885, home: { name: "ES Setif" }, away: { name: "US Biskra" }, status: { started: true, finished: false } },
] }] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (String(url).includes("matches?date=")) return { ok: true, json: async () => bundle };
  if (String(url).includes("matchDetails?matchId=5989885")) return { ok: true, json: async () => setifDet("54'") };
  return { ok: false, json: async () => null };
};
const envStub = {};
// 2026-11-24 (radical fix): verifyFeedGoal now takes the feed actor (5th arg)
// and league-filters via feedLeagueKey — bare "Ligue 1" is shared with France,
// so the algeria actor is what disambiguates ALG from FRA (without it the
// filter defaults to fra.1 and the Algerian match is missed). Production
// (run__0) always passes the actor; these e2e calls do the same.
check("e2e-setif-dropped", await verifyFeedGoal(envStub, scSetif, 9, "ES Setif", "algeria.goalbot.dev"), { v: "contradicted", why: "P1-arithmetic" });
check("e2e-biskra-confirmed", await verifyFeedGoal(envStub, scBiskra, 32, "US Biskra", "algeria.goalbot.dev"), { v: "confirmed", why: "C1-minute-team" });
// No match in the bundle -> unknown (U1-no-match). The FUNCTION still returns unknown (unchanged); run__0 now HOLDS such a goal via the fixture-truth gate (PR B, 2026-11-26) instead of posting it — the old "posts" behaviour was the CRB–CSC hole.
globalThis.fetch = async (url) => {
  if (String(url).includes("matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
  return { ok: false, json: async () => null };
};
check("e2e-no-match-unknown", await verifyFeedGoal({}, scSetif, 9, "ES Setif"), { v: "unknown", why: "U1-no-match" });
// FotMob down entirely -> unknown (U1-no-match). Same as above: the function is unchanged; run__0 holds it on a partial failure, or posts it TEXT-ONLY on a total FotMob outage (PR B).
globalThis.fetch = async () => { throw new Error("down"); };
check("e2e-fotmob-down-unknown", await verifyFeedGoal({}, scSetif, 9, "ES Setif"), { v: "unknown", why: "U1-no-match" });
// 2026-12-01 (phase2 g53-F01): U3-press-pending — the Lautaro case. FotMob
// CONFIRMS the 32' Biskra goal at clock 33', but ESPN's summary lists no
// scoring play for it yet (not_listed) and the goal is <3 min old, so
// verifyFeedGoal holds it instead of posting the FotMob minute.
globalThis.fetch = async (url) => {
  if (String(url).includes("matches?date=")) return { ok: true, json: async () => bundle };
  if (String(url).includes("matchDetails?matchId=5989885")) return { ok: true, json: async () => setifDet("33'") };
  if (String(url).includes("site.api.espn.com") && String(url).includes("/scoreboard?")) return { ok: true, json: async () => ({ events: [{ id: "123", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "ES Setif" } }, { homeAway: "away", team: { displayName: "US Biskra" } }] }] }] }) };
  if (String(url).includes("site.api.espn.com") && String(url).includes("/summary?event=123")) return { ok: true, json: async () => ({ header: { competitions: [{ details: [] }] } }) };
  return { ok: false, json: async () => null };
};
check("e2e-press-pending-held", await verifyFeedGoal({}, scBiskra, 32, "US Biskra", "algeria.goalbot.dev"), { v: "unknown", why: "U3-press-pending" });
// The run__0 goal hook's hold list must include U3-press-pending, or the
// verdict above falls through to resolve()/publish. Source pin (the hook
// itself is only reachable via a full run__0 drive).
{
  const src = readFileSync("./worker.js", "utf8");
  const ok = src.includes('v.why === "U3-settle" || v.why === "U3-press-pending"');
  if (ok) { pass++; console.log("  PASS", "run__0-holds-U3-press-pending"); }
  else { fail++; console.log("  FAIL", "run__0-holds-U3-press-pending"); }
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
