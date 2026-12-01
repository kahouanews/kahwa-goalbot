// test-cup-final.mjs — cup-final always-pass rule, STEP 2 (owner 2026-11-20, Momo:
// "الجداد فقط" — NEW LEAGUES ONLY, not all domestic cups).
//
// Rule: a new-league cup FINAL always posts, whatever the two teams (Saudi King
// Cup, Brazil Copa do Brasil, Argentina Copa Argentina, Egypt Cup). Other cup
// rounds stay big-vs-big. Algeria Cup is UNCHANGED (Tier B big-vs-big, final
// covered by the CX champion card). FA Cup etc. are out of scope (blocked).
//
// Detection: FotMob matchDetails general.matchRound === 'final' (verified live
// 2026-11-20: King Cup final 30 May 2025, Al Ittihad 3–1 Al Qadasiya, id
// 4766080 -> 'final'; Egypt Cup R16 same day, id 6622719 -> '1/8').
// Fail CLOSED on unknown (FotMob down / no match): the item is blocked and
// the tick retries it (high-water mark held) — never fail open.
// Run: node test-cup-final.mjs
import { toArabic, isCupFinal, cupFinalRound, isNewLeagueCup, isBraDomestic, braImportantMatch, isArgDomestic, argImportantMatch, isEgyDomestic, egyImportantMatch, isSauDomestic, sauImportantMatch, koGatePass, parseScore, manualFtTick, run as runFeed } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "  PASS " : "  FAIL ") + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));

const MC = "mustcover"; // FotMob path carries actor "mustcover"
const SA = "saudi-pro-league.goalbot.dev";
const BR = "brasil.goalbot.dev";
const ALG = "algeria.goalbot.dev";
const EPL = "epl.goalbot.dev";
const realFetch = globalThis.fetch;

// Mock env: same pattern as test-v98 (Map KV + raw self-reference;
// KV_BUDGET "false" skips the KV-budget gate in claimOnce).
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}

// --- Canned FotMob details (shape as fetched live 20 Nov 2026) ---
const goalEv = (time, isHome, player, hs, as) => ({ time, timeStr: time, type: "Goal", isHome, player: { id: 1, name: player }, homeScore: hs, awayScore: as });
const detFor = (round, home, away, events, clockShort = "55'") => ({
  general: { matchRound: round, leagueRoundName: round, leagueName: "King's Cup", leagueId: 9942, countryCode: "KSA" },
  header: {
    status: { finished: true, started: true, ongoing: false, liveTime: { short: "FT", long: "", maxTime: 90 } },
    teams: [{ name: home, score: events.filter((g) => g.isHome).length }, { name: away, score: events.filter((g) => !g.isHome).length }],
  },
  content: { matchFacts: { events: { events } } },
});
// Real 2025 King Cup final, id 4766080 (Al Ittihad 3–1 Al Qadasiya), replayed
// with a SYNTHETIC 0-big pair (Al Fayha vs Al Khaleej) so the test proves the
// final rule lifts the both-big gate — the real finalists were both big and
// would have posted anyway. Round + id are the real values.
const KING_FINAL_BUNDLE = { leagues: [{ name: "King's Cup", ccode: "KSA", matches: [
  { id: 4766080, home: { name: "Al Fayha" }, away: { name: "Al Khaleej" }, status: { started: true, finished: false } },
] }] };
const KING_FINAL_DET = detFor("final", "Al Fayha", "Al Khaleej", [
  goalEv(50, true, "A. Player", 0, 0), goalEv(70, false, "B. Player", 1, 0), goalEv(85, true, "A. Player", 1, 1),
]);
// Egypt Cup R16 today, id 6622719 (Kahrbaa Ismailia vs Ceramica Cleopatra) —
// real round '1/8', the negative control.
const EGY_R16_BUNDLE = { leagues: [{ name: "Cup", ccode: "EGY", matches: [
  { id: 6622719, home: { name: "Kahrbaa Ismailia" }, away: { name: "Ceramica Cleopatra" }, status: { started: true, finished: false } },
] }] };
const EGY_R16_DET = { general: { matchRound: "1/8", leagueRoundName: "1/8", leagueName: "Cup", leagueId: 9941, countryCode: "EGY" }, header: { status: { finished: false, started: true, liveTime: { short: "30'" } }, teams: [{ name: "Kahrbaa Ismailia", score: 0 }, { name: "Ceramica Cleopatra", score: 0 }] }, content: { matchFacts: { events: { events: [] } } } };

const scKing = parseScore("GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King Cup");
const scEgyR16 = parseScore("GOAL! 30' — A. Player scores for Kahrbaa Ismailia. Kahrbaa Ismailia 1–0 Ceramica Cleopatra. Egypt Cup");

console.log("== A. cupFinalRound (pure) ==");
checkEq("round-final", cupFinalRound({ general: { matchRound: "final" } }), "final");
checkEq("round-final-case-insensitive", cupFinalRound({ general: { matchRound: "Final" } }), "final");
checkEq("round-leagueRoundName-fallback", cupFinalRound({ general: { leagueRoundName: "final" } }), "final");
checkEq("round-semi-final", cupFinalRound({ general: { matchRound: "semi-final" } }), "semi-final");
checkEq("round-quarter-final", cupFinalRound({ general: { matchRound: "quarter-final" } }), "quarter-final");
checkEq("round-1/8", cupFinalRound({ general: { matchRound: "1/8" } }), "1/8");
checkEq("round-null-details", cupFinalRound(null), null);
checkEq("round-missing-general", cupFinalRound({}), null);

console.log("== B. isCupFinal (stubbed fetch) ==");
// Helper: stub fetch with a bundle + a details map; count matchDetails calls.
function stubFotmob(bundle, detById) {
  let detCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    if (u.includes("matchDetails?matchId=")) { detCalls++; const id = u.split("matchId=")[1]; return { ok: true, json: async () => detById[id] ?? null }; }
    return { ok: false, json: async () => null };
  };
  return () => detCalls;
}
{
  const calls = stubFotmob(KING_FINAL_BUNDLE, { 4766080: KING_FINAL_DET });
  checkEq("king-final-replay-is-final", await isCupFinal(makeEnv(), scKing), "final");
  checkEq("king-final-one-details-fetch", calls(), 1);
  globalThis.fetch = realFetch;
}
{
  // Cache: second call for the same pair (either orientation) reuses the result.
  const calls = stubFotmob(KING_FINAL_BUNDLE, { 4766080: KING_FINAL_DET });
  const env = makeEnv();
  checkEq("cache-first-final", await isCupFinal(env, scKing), "final");
  checkEq("cache-swapped-orientation-final", await isCupFinal(env, parseScore("GOAL! 85' — A. Player scores for Al Khaleej. Al Khaleej 1–2 Al Fayha. King Cup")), "final");
  checkEq("cache-one-details-fetch-total", calls(), 1);
  globalThis.fetch = realFetch;
}
{
  const calls = stubFotmob(KING_FINAL_BUNDLE, { 4766080: detFor("semi-final", "Al Fayha", "Al Khaleej", [goalEv(50, true, "A. Player", 0, 0)]) });
  checkEq("king-semi-is-not-final", await isCupFinal(makeEnv(), scKing), "not-final");
  checkEq("king-semi-still-fetched-once", calls(), 1);
  globalThis.fetch = realFetch;
}
{
  const calls = stubFotmob(KING_FINAL_BUNDLE, { 4766080: detFor("quarter-final", "Al Fayha", "Al Khaleej", []) });
  checkEq("king-quarter-is-not-final", await isCupFinal(makeEnv(), scKing), "not-final");
  globalThis.fetch = realFetch;
}
{
  const calls = stubFotmob(EGY_R16_BUNDLE, { 6622719: EGY_R16_DET });
  checkEq("egypt-cup-r16-is-not-final", await isCupFinal(makeEnv(), scEgyR16), "not-final");
  globalThis.fetch = realFetch;
}
{
  // No match in the bundle -> unknown (fail closed).
  const calls = stubFotmob({ leagues: [] }, {});
  checkEq("no-match-is-unknown", await isCupFinal(makeEnv(), scKing), "unknown");
  checkEq("no-match-no-details-fetch", calls(), 0);
  globalThis.fetch = realFetch;
}
{
  // FotMob down entirely -> unknown (fail closed).
  globalThis.fetch = async () => { throw new Error("down"); };
  checkEq("fotmob-down-is-unknown", await isCupFinal(makeEnv(), scKing), "unknown");
  globalThis.fetch = realFetch;
}
{
  // Details null (match found, details fetch failed) -> unknown.
  const calls = stubFotmob(KING_FINAL_BUNDLE, {});
  checkEq("details-null-is-unknown", await isCupFinal(makeEnv(), scKing), "unknown");
  globalThis.fetch = realFetch;
}

console.log("== C. toArabic with {isFinal} ==");
const F = { isFinal: true };
// King Cup final, 0-big teams: KO + goal + FT all post with the flag, blocked without it.
check("king-cup-final-goal-posts", (toArabic("GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King Cup", MC, F) || "").startsWith("⚽"));
check("king-cup-final-goal-blocked-without-flag", toArabic("GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King Cup", MC) === null);
check("king-cup-final-ft-posts", (toArabic("🏁 FULLTIME — Al Fayha 2–1 Al Khaleej. King Cup", MC, F) || "").startsWith("🏁"));
check("king-cup-final-ko-posts", (toArabic("⚽ KICKOFF — Al Fayha 0–0 Al Khaleej. King Cup", MC, F) || "").includes("انطلاق"));
check("king-cup-final-ko-blocked-without-flag", toArabic("⚽ KICKOFF — Al Fayha 0–0 Al Khaleej. King Cup", MC) === null);
check("king-cup-final-ht-posts", (toArabic("⏸️ HALFTIME — Al Fayha 1–0 Al Khaleej. King Cup", MC, F) || "").includes("نهاية الشوط الأول"));
// "King's Cup" spelling (apostrophe) works the same way.
check("kings-cup-apostrophe-final-posts", (toArabic("GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King's Cup", MC, F) || "").startsWith("⚽"));
check("kings-cup-caption-names-the-cup", (toArabic("GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King's Cup", MC, F) || "").includes("كأس الملك"));
// One-big King Cup tie WITHOUT the flag stays blocked — the final rule must NOT leak into non-finals.
check("king-cup-one-big-blocked-no-flag", toArabic("GOAL! 50' — C. Ronaldo scores for Al Nassr. Al Nassr 2–0 Al Fateh. King Cup", MC) === null);
// One-big WITH the flag posts — the flag IS the final declaration (a final with one big team).
check("king-cup-one-big-final-posts", (toArabic("GOAL! 50' — C. Ronaldo scores for Al Nassr. Al Nassr 2–0 Al Fateh. King Cup", MC, F) || "").startsWith("⚽"));
// 2026-12-01 (phase2 g52-F01): the cup-final re-run must carry the per-item
// UAE relaxation. A new-league cup final whose text carries a UAE-banned
// token (second line stands in for the uaeLive-true case) fails the FIRST
// parse on the 0-big sync gates even with allowUaeNt, so only the re-run can
// rescue it — and the old re-run literal { isFinal: true } re-applied the
// strict ban and dropped it. (A pure Asian Cup item never reaches the re-run:
// isNewLeagueCup excludes it, so the live class is new-league cup finals.)
const kingUaeTxt = "GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King Cup\nUAE Asian Cup note";
check("king-cup-final-uae-note-first-call-blocked", toArabic(kingUaeTxt, MC, { allowUaeNt: true }) === null);
check("king-cup-final-uae-note-old-rerun-literal-drops", toArabic(kingUaeTxt, MC, { isFinal: true }) === null);
check("king-cup-final-uae-note-rerun-carries-relaxation", (toArabic(kingUaeTxt, MC, { isFinal: true, allowUaeNt: true }) || "").startsWith("⚽"));
// Both-big King Cup without the flag still posts (regression: the flag is not required for normal ties).
check("king-cup-both-big-still-posts", (toArabic("GOAL! 50' — K. Benzema scores for Al-Ittihad FC. Al-Ittihad FC 1–0 Al Hilal. King Cup", MC) || "").startsWith("⚽"));
// Copa do Brasil final (0-big, brasil actor) + Copa Argentina final (0-big, mustcover).
check("copa-brasil-final-goal-posts", (toArabic("GOAL! 50' — A. Player scores for Mirassol. Mirassol 1–0 Remo. Copa do Brasil", BR, F) || "").startsWith("⚽"));
check("copa-brasil-final-ft-posts", (toArabic("🏁 FULLTIME — Mirassol 2–1 Remo. Copa do Brasil", BR, F) || "").startsWith("🏁"));
check("copa-brasil-final-blocked-without-flag", toArabic("GOAL! 50' — A. Player scores for Mirassol. Mirassol 1–0 Remo. Copa do Brasil", BR) === null);
check("copa-brasil-u20-still-not-a-cup", toArabic("GOAL! 50' — A. Player scores for Mirassol. Mirassol 1–0 Remo. Copa do Brasil U20", BR, F) === null);
check("copa-arg-final-goal-posts", (toArabic("GOAL! 50' — A. Player scores for Argentinos Juniors. Argentinos Juniors 1–0 Belgrano. Copa Argentina", MC, F) || "").startsWith("⚽"));
check("copa-arg-final-ft-posts", (toArabic("🏁 FULLTIME — Argentinos Juniors 2–1 Belgrano. Copa Argentina", MC, F) || "").startsWith("🏁"));
check("copa-arg-final-blocked-without-flag", toArabic("GOAL! 50' — A. Player scores for Argentinos Juniors. Argentinos Juniors 1–0 Belgrano. Copa Argentina", MC) === null);
// Egypt Cup final (0-big, mustcover) + the El Ahly SC trap + other rounds big-vs-big.
check("egypt-cup-final-goal-posts", (toArabic("GOAL! 50' — A. Player scores for Ceramica Cleopatra. Ceramica Cleopatra 1–0 Kahrbaa Ismailia. Egypt Cup", MC, F) || "").startsWith("⚽"));
check("egypt-cup-final-blocked-without-flag", toArabic("GOAL! 50' — A. Player scores for Ceramica Cleopatra. Ceramica Cleopatra 1–0 Kahrbaa Ismailia. Egypt Cup", MC) === null);
check("egypt-cup-one-big-blocked-no-flag", toArabic("GOAL! 50' — A. Player scores for Al Ahly. Al Ahly 1–0 Ceramica Cleopatra. Egypt Cup", MC) === null);
check("egypt-cup-both-big-still-posts", (toArabic("GOAL! 50' — A. Player scores for Al Ahly. Al Ahly 1–0 Zamalek. Egypt Cup", MC) || "").startsWith("⚽"));
check("egypt-cup-el-ahly-sc-is-big", egyImportantMatch("El Ahly SC", "Zamalek", "Egypt Cup", MC, {}) === true);
check("egypt-cup-pyramids-is-big", egyImportantMatch("Pyramids FC", "Zamalek", "Egypt Cup", MC, {}) === true);
// Algeria Cup final: UNCHANGED — still big-vs-big even WITH the flag (Tier B; CX champion card covers the final).
check("algeria-cup-final-still-blocked", toArabic("GOAL! 50' — A. Player scores for US Biskra. US Biskra 1–0 ASO Chlef. Algerian Cup", ALG, F) === null);
check("algeria-cup-final-ft-still-blocked", toArabic("🏁 FULLTIME — US Biskra 2–1 ASO Chlef. Algerian Cup", ALG, F) === null);
check("algeria-cup-both-big-still-posts", (toArabic("GOAL! 50' — A. Player scores for ES Setif. ES Setif 1–0 MC Alger. Algerian Cup", ALG) || "").startsWith("⚽"));
// FA Cup final: out of scope — blocked even WITH the flag.
check("fa-cup-final-blocked", toArabic("GOAL! 50' — A. Player scores for Crystal Palace. Crystal Palace 1–0 Millwall. FA Cup", EPL, F) === null);
check("fa-cup-final-ft-blocked", toArabic("🏁 FULLTIME — Crystal Palace 2–1 Millwall. FA Cup", EPL, F) === null);
// League matches are untouched by the flag (a 0-big league match with isFinal:true still blocks).
check("league-flag-does-not-leak", toArabic("GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. Saudi Pro League", MC, F) === null);

console.log("== D. isNewLeagueCup scope ==");
checkEq("scope-king-cup", isNewLeagueCup("King's Cup", MC), true);
checkEq("scope-king-cup-no-apostrophe", isNewLeagueCup("King Cup", SA), true);
checkEq("scope-copa-brasil", isNewLeagueCup("Copa do Brasil", BR), true);
checkEq("scope-copa-argentina", isNewLeagueCup("Copa Argentina", MC), true);
checkEq("scope-egypt-cup", isNewLeagueCup("Egypt Cup", MC), true);
checkEq("scope-egyptian-cup", isNewLeagueCup("Egyptian Cup", MC), true);
checkEq("scope-algerian-cup-false", isNewLeagueCup("Algerian Cup", ALG), false);
checkEq("scope-fa-cup-false", isNewLeagueCup("FA Cup", EPL), false);
checkEq("scope-copa-del-rey-false", isNewLeagueCup("Copa del Rey", "laliga.goalbot.dev"), false);
checkEq("scope-spl-false", isNewLeagueCup("Saudi Pro League", MC), false);
checkEq("scope-serie-a-brasil-false", isNewLeagueCup("Serie A", BR), false);
checkEq("scope-bare-cup-false", isNewLeagueCup("Cup", MC), false);
checkEq("scope-empty-false", isNewLeagueCup("", MC), false);

console.log("== E. koGatePass ==");
checkEq("kogate-king-cup-final-passes", koGatePass({ home: "Al Fayha", away: "Al Khaleej" }, "King's Cup", true), "");
checkEq("kogate-copa-brasil-final-passes", koGatePass({ home: "Mirassol", away: "Remo" }, "Copa do Brasil", true), "");
checkEq("kogate-copa-arg-final-passes", koGatePass({ home: "Argentinos Juniors", away: "Belgrano" }, "Copa Argentina", true), "");
checkEq("kogate-egypt-cup-final-passes", koGatePass({ home: "Ceramica Cleopatra", away: "Kahrbaa Ismailia" }, "Egypt Cup", true), "");
checkEq("kogate-king-cup-no-flag-blocked", koGatePass({ home: "Al Fayha", away: "Al Khaleej" }, "King's Cup"), "small");
checkEq("kogate-fa-cup-final-blocked", koGatePass({ home: "Crystal Palace", away: "Millwall" }, "FA Cup", true), "small");
checkEq("kogate-algerian-cup-final-blocked", koGatePass({ home: "US Biskra", away: "ASO Chlef" }, "Algerian Cup", true), "small");
checkEq("kogate-spl-league-not-rescued-by-final", koGatePass({ home: "Al Fayha", away: "Al Khaleej" }, "Saudi Pro League", true), "saudi"); // WIRING 2026-11-21: renamed (was kogate-spl-both-big-still-small, expected "small") — the Saudi both-big branch now owns this case, consistent with Brazil "brazil" / Argentina "argentina". The point stands: isFinal does NOT rescue a league match (still blocked, reason "saudi", not "").

console.log("== F. manualFtTick backstop (dry-run) ==");
// A manual round-"F" entry IS the final declaration: a 0-big King Cup final
// posts even though the gates would block it. Before this fix the backstop
// only worked for both-big finals (the case that never needed the rule).
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    { key: "king-cup-final-ft-2025", home: "Al Fayha", away: "Al Khaleej", hs: 2, as: 1, comp: "King's Cup", round: "F", date: "2025-05-30", kind: "ft", status: "FT" },
  ]));
  const out = await manualFtTick(env, true);
  check("manual-final-ft-posts-dry", out.length === 1 && out[0].posted === true, JSON.stringify(out));
}
{
  // Same teams, round SF (not a final) -> gated.
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    { key: "king-cup-sf-ft-2025", home: "Al Fayha", away: "Al Khaleej", hs: 2, as: 1, comp: "King's Cup", round: "SF", date: "2025-04-01", kind: "ft", status: "FT" },
  ]));
  const out = await manualFtTick(env, true);
  check("manual-semi-ft-gated", out.length === 1 && out[0].skip === "gated", JSON.stringify(out));
}
{
  // Manual King Cup final KO + goal (round F) post in dry-run too.
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    { key: "king-cup-final-ko-2025", home: "Al Fayha", away: "Al Khaleej", comp: "King's Cup", round: "F", date: "2025-05-30", kind: "ko" },
    { key: "king-cup-final-goal-2025", home: "Al Fayha", away: "Al Khaleej", hs: 1, as: 0, comp: "King's Cup", round: "F", date: "2025-05-30", kind: "goal", player: "A. Player", min: 50, team: "Al Fayha" },
  ]));
  const out = await manualFtTick(env, true);
  check("manual-final-ko-posts-dry", out.some((o) => o.key === "king-cup-final-ko-2025" && o.posted === true), JSON.stringify(out));
  check("manual-final-goal-posts-dry", out.some((o) => o.key === "king-cup-final-goal-2025" && o.posted === true), JSON.stringify(out));
}
{
  // Amputee WC is unaffected by the flag (its comp is not a new-league cup).
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    { key: "amputee-test-ft", home: "Egypt", away: "Ghana", hs: 2, as: 1, comp: "Amputee World Cup", round: "QF", date: "2026-11-19", kind: "ft", status: "FT" },
  ]));
  const out = await manualFtTick(env, true);
  check("manual-amputee-qf-still-posts", out.length === 1 && out[0].posted === true, JSON.stringify(out));
}

console.log("== G. run__0 end-to-end (dry-run, stubbed Bluesky + FotMob) ==");
// Feed stub: one actor (Saudi), fresh items within the last 30 min, `last`
// set 10 min ago so only the fresh items are processed. The limit=100
// scorers fetch re-reads the same feed (goal posts included so the FT
// scorers block finds them and never hits the 45 s retry).
function bskyFeed(posts) {
  // Real Bluesky posts carry author.handle — f_isRepost() drops any post
  // without it (it treats a missing author as a repost).
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "saudi-pro-league.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
function bskyStub(posts) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("public.api.bsky.app")) return { ok: true, json: async () => bskyFeed(posts) };
    if (u.includes("matches?date=")) return { ok: true, json: async () => KING_FINAL_BUNDLE };
    if (u.includes("matchDetails?matchId=4766080")) return { ok: true, json: async () => KING_FINAL_DET };
    return { ok: false, json: async () => null };
  };
}
const nowMs = Date.now();
const iso = (minsAgo) => new Date(nowMs - minsAgo * 60000).toISOString();
{
  // FT final posts via the re-run (0-big, King Cup).
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("last:" + SA, iso(10));
  bskyStub([
    { uri: "ft1", at: iso(5), text: "🏁 FULLTIME — Al Fayha 2–1 Al Khaleej. King Cup" },
    { uri: "g1", at: iso(40), text: "GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King Cup" },
    { uri: "g2", at: iso(25), text: "GOAL! 70' — B. Player scores for Al Khaleej. Al Fayha 1–1 Al Khaleej. King Cup" },
    { uri: "g3", at: iso(15), text: "GOAL! 85' — A. Player scores for Al Fayha. Al Fayha 2–1 Al Khaleej. King Cup" },
  ]);
  const out = await runFeed(env, true);
  check("run-ft-final-posts", out.length === 1 && out[0].message.startsWith("🏁"), JSON.stringify(out.map((o) => o.message.slice(0, 40))));
  check("run-ft-final-caption-has-cup", out.length === 1 && out[0].message.includes("كأس الملك"), JSON.stringify(out.map((o) => o.message.slice(0, 120))));
  globalThis.fetch = realFetch;
}
{
  // Goal final posts via the re-run (verify hook confirms the 50' goal, C1).
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("last:" + SA, iso(10));
  bskyStub([
    { uri: "g1", at: iso(5), text: "GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King Cup" },
  ]);
  const out = await runFeed(env, true);
  check("run-goal-final-posts", out.length === 1 && out[0].message.startsWith("⚽"), JSON.stringify(out.map((o) => o.message.slice(0, 60))));
  globalThis.fetch = realFetch;
}
{
  // FotMob says nothing (empty bundle) -> 'unknown' -> FAIL CLOSED: nothing posts.
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("last:" + SA, iso(10));
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("public.api.bsky.app")) return { ok: true, json: async () => bskyFeed([{ uri: "g1", at: iso(5), text: "GOAL! 50' — A. Player scores for Al Fayha. Al Fayha 1–0 Al Khaleej. King Cup" }]) };
    if (u.includes("matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
    return { ok: false, json: async () => null };
  };
  const out = await runFeed(env, true);
  check("run-unknown-fotmob-posts-nothing", out.length === 0, JSON.stringify(out));
  globalThis.fetch = realFetch;
}
{
  // Cap: 5 fresh 0-big King Cup FTs in one tick -> only 4 final checks, 4 posts.
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("last:" + SA, iso(10));
  const pairs = [["Al Fayha", "Al Khaleej"], ["Al Fateh", "Al Riyadh"], ["Abha", "Al Shabab"], ["Al-Faisaly", "Al Diriyah"], ["Al Kholood", "Al Taawon"]];
  const bundle = { leagues: [{ name: "King's Cup", ccode: "KSA", matches: pairs.map(([h, a], i) => ({ id: 4766080 + i, home: { name: h }, away: { name: a }, status: { started: true, finished: false } })) }] };
  let detCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("public.api.bsky.app")) return { ok: true, json: async () => bskyFeed([
      ...pairs.map(([h, a], i) => ({ uri: "ft" + i, at: iso(1 + i), text: `🏁 FULLTIME — ${h} 1–0 ${a}. King Cup` })),
      ...pairs.map(([h, a], i) => ({ uri: "g" + i, at: iso(40), text: `GOAL! 50' — A. Player scores for ${h}. ${h} 1–0 ${a}. King Cup` })),
    ]) };
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    if (u.includes("matchDetails?matchId=")) { detCalls++; const id = +u.split("matchId=")[1]; const [h, a] = pairs[id - 4766080]; return { ok: true, json: async () => detFor("final", h, a, [goalEv(50, true, "A. Player", 0, 0)], "55'") }; }
    return { ok: false, json: async () => null };
  };
  const out = await runFeed(env, true);
  check("run-cap-4-of-5-post", out.length === 4, "got " + out.length);
  check("run-cap-4-details-fetches", detCalls === 4, "got " + detCalls);
  globalThis.fetch = realFetch;
}

console.log("== H. source-level wiring ==");
const src = readFileSync("./worker.js", "utf8");
check("isCupFinal-defined", src.includes("async function isCupFinal(env, sc)"));
check("cupFinalRound-defined", src.includes("function cupFinalRound(det)"));
check("isNewLeagueCup-defined", src.includes("function isNewLeagueCup(league, actor)"));
check("run-re-runs-toArabic-with-isFinal-allowUaeNt", src.includes("toArabic(p.record?.text || \"\", actor, { isFinal: true, allowUaeNt: uaeNt })"));
check("run-logs-cupfinal_unknown", src.includes('"cupfinal_unknown"'));
check("run-holds-high-water-on-unknown", src.includes("blockedAny = true;") && src.includes("cupfinal_unknown"));
check("kogatepass-has-isFinal-param", src.includes("function koGatePass(ev, leagueName, isFinal)"));
check("manual-passes-isFinal-on-round-F", src.includes('rn === "F" && isNewLeagueCup(lgEn, "manual")'));
check("exports-include-new-symbols", src.includes("isBraDomestic, braImportantMatch, isArgDomestic, argImportantMatch, isEgyDomestic, egyImportantMatch, isNewLeagueCup, isCupFinal, cupFinalRound"));
check("alg-gate-untouched-no-isFinal", !src.includes("algImportantMatch(sc.home, sc.away, sc.league, actor, opts)"));
check("no-competition-agnostic-final", !src.includes("isFinal") || src.includes("isNewLeagueCup"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
