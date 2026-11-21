// test-af-verify.mjs — API-Football second verifier (2026-11-21, Momo "اربطو").
// Pure decision tests use canned API-Football /fixtures/events JSON (no live
// calls); the end-to-end tests stub global fetch (fixtures + events + FotMob
// bundle). Run: node test-af-verify.mjs
import { verifyAfGoal, afGoalDecide, afFindFixture, afLeagueForFm, afTeamMatch } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got && got.v === want.v && (want.why === undefined || got.why === want.why);
  if (ok) { pass++; console.log("  PASS", name, "->", got.v, got.why); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};

// --- Canned API-Football shapes (as returned live 21 Nov 2026, fixture 1631815) ---
const afEv = (elapsed, team, detail = "Normal Goal", extra = 0, player = "P. Sanchez") => ({
  time: { elapsed, extra }, team: { id: 1, name: team },
  player: { id: 9, name: player }, type: "Goal", detail,
});
const afFixture = (home, away, gh, ga, short = "2H") => ({
  fixture: { id: 1234567, status: { short } },
  league: { id: 233, name: "Premier League" },
  teams: { home: { id: 1, name: home }, away: { id: 2, name: away } },
  goals: { home: gh, away: ga },
});
const scAhly = { home: "Al Ahly", away: "El Gouna", hs: "1", as: "0", league: "Egyptian Premier League" };
const fxLive = afFixture("Al Ahly", "El Gouna", 1, 0, "2H");

console.log("== afGoalDecide (pure, canned API-Football data) ==");
// 1. True goal: AF has the 23' Normal Goal for Al Ahly, claimed 23' 1-0 -> confirmed.
check("true-goal-C-AF1", afGoalDecide([afEv(23, "Al Ahly")], fxLive, scAhly, 23, "Al Ahly"), { v: "confirmed", why: "C-AF1-minute-team" });
// 2. Minute ±1: claimed 24' vs AF 23' -> confirmed.
check("minute-plus-one", afGoalDecide([afEv(23, "Al Ahly")], fxLive, scAhly, 24, "Al Ahly"), { v: "confirmed", why: "C-AF1-minute-team" });
// 3. Scorer name differs between sources (AF "P. Sanchez" vs feed "P. Sanches"):
//    the decision never sees a player name — team + minute only -> confirmed.
check("name-never-compared", afGoalDecide([afEv(23, "Al Ahly", "Normal Goal", 0, "P. Sanchez")], fxLive, scAhly, 23, "Al Ahly"), { v: "confirmed", why: "C-AF1-minute-team" });
// 4. Stoppage time: AF elapsed 90 + extra 4 -> true 94; claimed 94' -> confirmed.
check("stoppage-true-minute", afGoalDecide([afEv(90, "Al Ahly", "Normal Goal", 4)], fxLive, scAhly, 94, "Al Ahly"), { v: "confirmed", why: "C-AF1-minute-team" });
// 5. Finished match, final 0-0, claimed 1-0 goal at 23' -> contradicted (P-AF1).
check("finished-contradiction-P-AF1", afGoalDecide([afEv(70, "El Gouna")], afFixture("Al Ahly", "El Gouna", 0, 0, "FT"), scAhly, 23, "Al Ahly"), { v: "contradicted", why: "P-AF1-finished" });
// 6. Swapped orientation: AF home is El Gouna, final 0-0, claimed Al Ahly 1-0 -> contradicted.
check("swapped-orientation-P-AF1", afGoalDecide([afEv(70, "El Gouna")], afFixture("El Gouna", "Al Ahly", 0, 0, "FT"), scAhly, 23, "Al Ahly"), { v: "contradicted", why: "P-AF1-finished" });
// 7. S-AF: AF has a LATER goal (70' El Gouna) and no goal at 23' for Al Ahly;
//    reconstructed 0-0 != claimed 1-0 -> contradicted.
check("absence-plus-later-S-AF", afGoalDecide([afEv(70, "El Gouna")], fxLive, scAhly, 23, "Al Ahly"), { v: "contradicted", why: "S-AF-absence-later" });
// 8. Too early: AF has no goals at all yet, claimed 23' -> unknown, posts.
check("too-early-unknown", afGoalDecide([], fxLive, scAhly, 23, "Al Ahly"), { v: "unknown", why: "U2-af-too-early" });
// 9. Missed Penalty is type Goal but NOT a goal: only a 23' missed pen in AF,
//    claimed 23' -> unknown (not confirmed, not contradicted — no later event).
check("missed-penalty-not-a-goal", afGoalDecide([afEv(23, "Al Ahly", "Missed Penalty")], fxLive, scAhly, 23, "Al Ahly"), { v: "unknown", why: "U2-af-too-early" });
// 10. Own Goal: AF has a 23' OG for Al Ahly + a later 70' goal; the OG is never
//     used to confirm, and it blocks the S-AF reconstruction -> unknown.
check("own-goal-unknown", afGoalDecide([afEv(23, "Al Ahly", "Own Goal"), afEv(70, "El Gouna")], fxLive, scAhly, 23, "Al Ahly"), { v: "unknown", why: "U2-af-too-early" });
// 11. AF down (null events) -> unknown, posts.
check("af-down-unknown", afGoalDecide(null, fxLive, scAhly, 23, "Al Ahly"), { v: "unknown", why: "U1-af-down" });
// 12. Real goal with a stale scoreline is NOT dropped by S-AF: AF has the 23'
//     Al Ahly goal AND a 5' El Gouna goal the feed missed (reconstructed 1-1
//     != claimed 1-0) -> confirmed (C-AF1 wins; S-AF is guarded by !hasMatch).
check("stale-scoreline-not-dropped", afGoalDecide([afEv(5, "El Gouna"), afEv(23, "Al Ahly")], fxLive, scAhly, 23, "Al Ahly"), { v: "confirmed", why: "C-AF1-minute-team" });
// 13. Finished and consistent: final 1-0, AF has the 23' goal -> confirmed.
check("finished-consistent-confirmed", afGoalDecide([afEv(23, "Al Ahly")], afFixture("Al Ahly", "El Gouna", 1, 0, "FT"), scAhly, 23, "Al Ahly"), { v: "confirmed", why: "C-AF1-minute-team" });

console.log("== afTeamMatch ==");
check("suffix-sc-dropped", { v: afTeamMatch("Zamalek SC", "Zamalek") ? "yes" : "no" }, { v: "yes" });
check("suffix-fc-dropped", { v: afTeamMatch("Pyramids FC", "Pyramids") ? "yes" : "no" }, { v: "yes" });
check("alias-national-bank", { v: afTeamMatch("National Bank", "National Bank of Egypt") ? "yes" : "no" }, { v: "yes" });
check("alias-mokawloon", { v: afTeamMatch("El Mokawloon", "Arab Contractors") ? "yes" : "no" }, { v: "yes" });
check("different-teams", { v: afTeamMatch("Al Ahly", "Zamalek") ? "yes" : "no" }, { v: "no" });
check("ahly-vs-ahli-tripoli", { v: afTeamMatch("Al Ahly", "Al Ahli Tripoli") ? "yes" : "no" }, { v: "no" });

// --- End-to-end verifyAfGoal with stubbed fetch ---
console.log("== verifyAfGoal (stubbed fetch) ==");
const realFetch = globalThis.fetch;
const afList = [afFixture("Al Ahly", "El Gouna", 1, 0, "2H")];
const mkStub = (events, list = afList, errors = null) => async (url) => {
  const u = String(url);
  if (u.includes("v3.football.api-sports.io/fixtures?")) return { ok: true, json: async () => ({ errors: errors || [], results: list.length, response: list }) };
  if (u.includes("v3.football.api-sports.io/fixtures/events")) return { ok: true, json: async () => ({ errors: errors || [], results: events.length, response: events }) };
  return { ok: false, json: async () => null };
};
// No key at all -> skip (posts exactly as today).
check("no-key-skip", await verifyAfGoal({}, scAhly, 23, "Al Ahly", 233), { v: "skip", why: "af-no-key" });
check("empty-key-skip", await verifyAfGoal({ API_FOOTBALL_KEY: "" }, scAhly, 23, "Al Ahly", 233), { v: "skip", why: "af-no-key" });
// Key + fixture + confirming events -> confirmed.
globalThis.fetch = mkStub([afEv(23, "Al Ahly")]);
check("e2e-confirmed", await verifyAfGoal({ API_FOOTBALL_KEY: "test-key" }, scAhly, 23, "Al Ahly", 233), { v: "confirmed", why: "C-AF1-minute-team" });
// Key + finished fixture whose final score contradicts -> contradicted.
globalThis.fetch = mkStub([afEv(70, "El Gouna")], [afFixture("Al Ahly", "El Gouna", 0, 0, "FT")]);
check("e2e-contradicted-P-AF1", await verifyAfGoal({ API_FOOTBALL_KEY: "test-key" }, scAhly, 23, "Al Ahly", 233), { v: "contradicted", why: "P-AF1-finished" });
// Suspended account: the API answers errors.access -> unknown, posts (never a drop).
globalThis.fetch = mkStub([], afList, { access: "Your account is suspended, check on https://dashboard.api-football.com." });
check("e2e-suspended-unknown", await verifyAfGoal({ API_FOOTBALL_KEY: "test-key" }, scAhly, 23, "Al Ahly", 233), { v: "unknown", why: "U1-af-error" });
// No fixture for the match -> unknown, posts.
globalThis.fetch = mkStub([afEv(23, "Al Ahly")], []);
check("e2e-no-fixture-unknown", await verifyAfGoal({ API_FOOTBALL_KEY: "test-key" }, scAhly, 23, "Al Ahly", 233), { v: "unknown", why: "U1-af-nofixture" });
// Fetch throws entirely -> unknown, posts.
globalThis.fetch = async () => { throw new Error("down"); };
check("e2e-fetch-down-unknown", await verifyAfGoal({ API_FOOTBALL_KEY: "test-key" }, scAhly, 23, "Al Ahly", 233), { v: "unknown" });

// --- afLeagueForFm with a stubbed FotMob bundle ---
console.log("== afLeagueForFm (stubbed FotMob bundle) ==");
const mkBundleStub = (leagues) => async (url) => {
  if (String(url).includes("matches?date=")) return { ok: true, json: async () => ({ leagues }) };
  return { ok: false, json: async () => null };
};
const fmMatch = (home, away) => ({ id: 999, home: { name: home }, away: { name: away }, status: { started: true, finished: false } });
globalThis.fetch = mkBundleStub([{ name: "Premier League", ccode: "EGY", matches: [fmMatch("Al Ahly", "El Gouna")] }]);
check("egypt-pl-233", { v: String(await afLeagueForFm({}, scAhly)) }, { v: "233" });
globalThis.fetch = mkBundleStub([{ name: "CAF Champions League", ccode: "INT", matches: [fmMatch("Al Ahly", "Esperance")] }]);
check("caf-cl-12", { v: String(await afLeagueForFm({}, { home: "Al Ahly", away: "Esperance" })) }, { v: "12" });
globalThis.fetch = mkBundleStub([{ name: "English Premier League", ccode: "ENG", matches: [fmMatch("Arsenal", "Chelsea")] }]);
check("epl-null", { v: String(await afLeagueForFm({}, { home: "Arsenal", away: "Chelsea" })) }, { v: "null" });
globalThis.fetch = mkBundleStub([]);
check("empty-bundle-null", { v: String(await afLeagueForFm({}, scAhly)) }, { v: "null" });
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
