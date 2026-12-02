// test-audit-e1-score-keys-2026-11-27.mjs — Audit E1 (27 Nov 2026 sports morning audit):
// score-aware scorer keys (Kabongo brace, Plzeň–Benfica 26 Nov).
//
// Incident: Kabongo scored at 44' and 46'. The 44' goal was posted as 45'
// (minute drift, E1a — separate fix), and the 46' goal NEVER got its own
// post. Root cause, proven in code (main 1b69bd70): claimMinKeys' scorer-key
// window {gm, gm-1}. The 45' post claimed scorer keys {45,44}; the 46'
// goal wants {46,45} -> collision at 45 -> dropped as a duplicate in the
// live loop AND in the FT missed-goal sweep (mcPublish -> same claimMinKeys).
// The code comment documented the residual: "the same scorer twice in
// adjacent minutes still collides".
//
// Fix (this change): thread the FotMob-verified post-goal scoreline ("H-A")
// into claimMinKeys as an optional param — feed path: verifyFeedGoal's
// matched FotMob goal post-score (verifyGoalDecide now returns `score` on
// its C1 / C1-stoppage-alias confirms); sweep + live mustCover path:
// mcGoalScore [sh,sa] via mcPublish's new optional `score` param. Scorer
// keys become sk|gm|score, sk|gm-1|score; the scorer-less exact-minute key
// stays score-less. Distinct goals always change the scoreline (monotonic),
// so a 1'-apart brace never collides; a re-report of the same goal carries
// the same post-goal score and still collides. Callers that cannot supply a
// score keep today's behaviour (fail-open).
//
// Run: node test-audit-e1-score-keys-2026-11-27.mjs
import { claimMinKeys, verifyGoalDecide, mcGoalScore, parseScore } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// Mock env: same pattern as test-dup-goal-fix.mjs (Map KV; KV_BUDGET "false"
// skips the KV-budget gate in claimOnce). claimMinKeys -> claimMany falls
// back to per-key claimOnce on this env (no DO/D1 bindings).
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const TTL = 21600; // goals use 6h (evClaimTtl("goal"))

// Arabic goal caption in the shape toArabic renders (first line carries the
// scorer + minute, 🔸 lines carry the scoreline). evMinKey reads the minute
// + sorted team names from it; minScorerKey reads the surname.
const goalAr = (scorer, min, home, hs, away, as) =>
  `⚽ هدف! ${scorer} يسجل لـ${home} في الدقيقة ${min}'\n🔸 ${home}: ${hs}\n🔸 ${away}: ${as}`;
const namelessAr = (min, home, hs, away, as) =>
  `⚽ هدف! في الدقيقة ${min}'\n🔸 ${home}: ${hs}\n🔸 ${away}: ${as}`;

// ---------- (A) verifyGoalDecide returns the FotMob-verified post-goal score ----------
// FotMob NOW for Plzeň–Benfica 26 Nov (audit E1): Kabongo 44' (pre [2,0])
// + 46' (pre [3,0]). Events newest-first, as FotMob sends them.
console.log("== A. verifyGoalDecide returns the post-goal score ==");
{
  const KAB44 = { type: "Goal", time: 44, timeStr: "44", isHome: true, isGoal: true, player: { name: "Kristof Kabongo" }, homeScore: 2, awayScore: 0 };
  const KAB46 = { type: "Goal", time: 46, timeStr: "46", isHome: true, isGoal: true, player: { name: "Kristof Kabongo" }, homeScore: 3, awayScore: 0 };
  const det = {
    header: {
      status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "47'", long: "47'" } },
      teams: [{ name: "Viktoria Plzen", score: 4 }, { name: "Benfica", score: 0 }],
    },
    content: { matchFacts: { events: { events: [KAB46, KAB44] } } },
  };
  const sc44 = parseScore("GOAL! 44' — Kristof Kabongo scores for Viktoria Plzen. Viktoria Plzen 3–0 Benfica. UEFA Europa League");
  const d44 = verifyGoalDecide(det, sc44, 44, "Viktoria Plzen");
  check("A1 44' claim -> confirmed C1 with score 3-0", d44.v === "confirmed" && d44.why === "C1-minute-team" && d44.score === "3-0", JSON.stringify(d44));
  // The real incident's wrong minute: the actor claimed 45' (post-goal 3-0)
  // for the FotMob 44' goal — verification confirms it against the 44'
  // goal (mmin "44") and returns THAT goal's post-score.
  const sc45 = parseScore("GOAL! 45' — Kristof Kabongo scores for Viktoria Plzen. Viktoria Plzen 3–0 Benfica. UEFA Europa League");
  const d45 = verifyGoalDecide(det, sc45, 45, "Viktoria Plzen");
  check("A2 45' claim (wrong minute) -> confirmed, mmin 44, score 3-0", d45.v === "confirmed" && d45.mmin === "44" && d45.score === "3-0", JSON.stringify(d45));
  const sc46 = parseScore("GOAL! 46' — Kristof Kabongo scores for Viktoria Plzen. Viktoria Plzen 4–0 Benfica. UEFA Europa League");
  const d46 = verifyGoalDecide(det, sc46, 46, "Viktoria Plzen");
  check("A3 46' claim -> confirmed C1 with score 4-0", d46.v === "confirmed" && d46.why === "C1-minute-team" && d46.score === "4-0", JSON.stringify(d46));
  // Stoppage alias also carries the score (base-minute claim, 90' vs 90+4').
  const NUSA = { type: "Goal", time: 90, timeStr: "90+4", overloadTime: 4, isHome: true, isGoal: true, player: { name: "Antonio Nusa" }, homeScore: 0, awayScore: 0 };
  const detNusa = {
    header: {
      status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "90+4'", long: "90+4'" } },
      teams: [{ name: "RB Leipzig", score: 1 }, { name: "Real Madrid", score: 0 }],
    },
    content: { matchFacts: { events: { events: [NUSA] } } },
  };
  const sc90 = parseScore("GOAL! 90' — Antonio Nusa scores for RB Leipzig. RB Leipzig 1–0 Real Madrid. UEFA Champions League");
  const d90 = verifyGoalDecide(detNusa, sc90, 90, "RB Leipzig");
  check("A4 stoppage alias (90' vs 90+4') -> confirmed, mmin 90+4, score 1-0", d90.v === "confirmed" && d90.why === "C1-stoppage-alias" && d90.mmin === "90+4" && d90.score === "1-0", JSON.stringify(d90));
  // Cross-path agreement (B): mcGoalScore's frozen score must equal the
  // verifyGoalDecide score for the SAME goal — otherwise the feed path and
  // the mustCover path would claim different scorer keys for one goal and
  // the cross-path dedupe would break.
  const evsAsc = [KAB44, KAB46]; // chronological, as mustCoverTick sorts them
  check("B1 mcGoalScore 44' == verifyGoalDecide 44' score (3-0)", mcGoalScore(KAB44, evsAsc, 0).join("-") === "3-0" && mcGoalScore(KAB44, evsAsc, 0).join("-") === d44.score, JSON.stringify(mcGoalScore(KAB44, evsAsc, 0)));
  check("B2 mcGoalScore 46' == verifyGoalDecide 46' score (4-0)", mcGoalScore(KAB46, evsAsc, 1).join("-") === "4-0" && mcGoalScore(KAB46, evsAsc, 1).join("-") === d46.score, JSON.stringify(mcGoalScore(KAB46, evsAsc, 1)));
}

// ---------- (C) claimMinKeys: the brace posts BOTH ----------
// NOTE: every sub-case uses DIFFERENT teams — the claim store is
// module-level (CLAIM_MEM) as well as per-env, so reusing a team pair
// across sub-cases would collide on the scorer-less exact-minute key.
console.log("== C. brace posts both ==");
{
  // C1 — CONTROL (old behaviour, no score): the 46' goal is dropped.
  // This is the bug as it shipped: it must fail on main WITHOUT the fix
  // (second claim null) and is kept here as the regression anchor.
  const env = makeEnv({ KV_BUDGET: "false" });
  const c1a = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "سبارتا براغ", 3, "بنفيكا", 0), "test", TTL);
  const c1b = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 46, "سبارتا براغ", 4, "بنفيكا", 0), "test", TTL);
  check("C1 control, no score: 45' posts, 46' collides (null) — the shipped bug", c1a !== null && c1b === null, JSON.stringify({ a: !!c1a, b: c1b }));
  // C2 — Kabongo 44'/46' with the first mis-minuted 45' (the incident):
  // both post once each carries its verified post-goal score.
  const env2 = makeEnv({ KV_BUDGET: "false" });
  const c2a = await claimMinKeys(env2, "goal", goalAr("كريستوف كابونغو", 45, "سلافيا براغ", 3, "بنفيكا", 0), "test", TTL, "3-0");
  const c2b = await claimMinKeys(env2, "goal", goalAr("كريستوف كابونغو", 46, "سلافيا براغ", 4, "بنفيكا", 0), "test", TTL, "4-0");
  check("C2 Kabongo 45'(wrong, 3-0) + 46'(4-0): BOTH post", c2a !== null && c2b !== null, JSON.stringify({ a: !!c2a, b: !!c2b }));
  // C3 — Fernandes 48'/50' (the 26 Nov window-fix case): still posts both
  // with scores — the fix must not regress the {gm, gm-1} window.
  const env3 = makeEnv({ KV_BUDGET: "false" });
  const c3a = await claimMinKeys(env3, "goal", goalAr("برونو فيرنانديز", 48, "مانشستر يونايتد", 1, "ريال مدريد", 0), "test", TTL, "1-0");
  const c3b = await claimMinKeys(env3, "goal", goalAr("برونو فيرنانديز", 50, "مانشستر يونايتد", 2, "ريال مدريد", 0), "test", TTL, "2-0");
  check("C3 Fernandes 48'(1-0) + 50'(2-0): BOTH post", c3a !== null && c3b !== null, JSON.stringify({ a: !!c3a, b: !!c3b }));
  // C4 — Fernandes without scores: still both (the window fix alone).
  const env4 = makeEnv({ KV_BUDGET: "false" });
  const c4a = await claimMinKeys(env4, "goal", goalAr("برونو فيرنانديز", 48, "أرسنال", 1, "بايرن ميونخ", 0), "test", TTL);
  const c4b = await claimMinKeys(env4, "goal", goalAr("برونو فيرنانديز", 50, "أرسنال", 2, "بايرن ميونخ", 0), "test", TTL);
  check("C4 Fernandes 48' + 50' without scores: BOTH post (window fix intact)", c4a !== null && c4b !== null, JSON.stringify({ a: !!c4a, b: !!c4b }));
}

// ---------- (D) Same-goal re-report, same score: still collides ----------
console.log("== D. same-goal re-report still collides ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  const d1a = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "ليفربول", 3, "تشيلسي", 0), "test", TTL, "3-0");
  const d1b = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 44, "ليفربول", 3, "تشيلسي", 0), "test", TTL, "3-0");
  check("D1 re-report 1' early, same score 3-0: collides (null)", d1a !== null && d1b === null, JSON.stringify({ a: !!d1a, b: d1b }));
  const env2 = makeEnv({ KV_BUDGET: "false" });
  const d2a = await claimMinKeys(env2, "goal", goalAr("كريستوف كابونغو", 45, "يوفنتوس", 3, "إنتر", 0), "test", TTL, "3-0");
  const d2b = await claimMinKeys(env2, "goal", goalAr("كريستوف كابونغو", 46, "يوفنتوس", 3, "إنتر", 0), "test", TTL, "3-0");
  check("D2 re-report 1' late, same score 3-0: collides (null)", d2a !== null && d2b === null, JSON.stringify({ a: !!d2a, b: d2b }));
  const env3 = makeEnv({ KV_BUDGET: "false" });
  const d3a = await claimMinKeys(env3, "goal", goalAr("كريستوف كابونغو", 45, "برشلونة", 3, "أتلتيكو مدريد", 0), "test", TTL, "3-0");
  const d3b = await claimMinKeys(env3, "goal", goalAr("كريستوف كابونغو", 45, "برشلونة", 3, "أتلتيكو مدريد", 0), "test", TTL, "3-0");
  check("D3 exact re-report, same score 3-0: collides (null)", d3a !== null && d3b === null, JSON.stringify({ a: !!d3a, b: d3b }));
  // A re-report carrying a DIFFERENT score is a different FotMob goal by
  // construction (the score comes from the verified matched goal, never
  // from the claim) — it must not collide.
  const env4 = makeEnv({ KV_BUDGET: "false" });
  const d4a = await claimMinKeys(env4, "goal", goalAr("كريستوف كابونغو", 45, "دورتموند", 3, "لايبزيغ", 0), "test", TTL, "3-0");
  const d4b = await claimMinKeys(env4, "goal", goalAr("كريستوف كابونغو", 44, "دورتموند", 2, "لايبزيغ", 0), "test", TTL, "2-0");
  check("D4 same minute, DIFFERENT score 2-0: posts (different goal)", d4a !== null && d4b !== null, JSON.stringify({ a: !!d4a, b: !!d4b }));
  // A malformed score fails open to today's keys (the 46' goal collides
  // exactly as it did before the fix).
  const env5 = makeEnv({ KV_BUDGET: "false" });
  const d5a = await claimMinKeys(env5, "goal", goalAr("كريستوف كابونغو", 45, "نابولي", 3, "روما", 0), "test", TTL, "bogus");
  const d5b = await claimMinKeys(env5, "goal", goalAr("كريستوف كابونغو", 46, "نابولي", 4, "روما", 0), "test", TTL, "bogus");
  check("D5 malformed score: fails open (46' collides, as before)", d5a !== null && d5b === null, JSON.stringify({ a: !!d5a, b: d5b }));
}

// ---------- (E) Nameless events unchanged ----------
console.log("== E. nameless events unchanged ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  const e1a = await claimMinKeys(env, "goal", namelessAr(30, "مارسيليا", 1, "ليفسكي", 0), "test", TTL, "1-0");
  const e1b = await claimMinKeys(env, "goal", namelessAr(31, "مارسيليا", 2, "ليفسكي", 0), "test", TTL, "2-0");
  check("E1 nameless 30' + 31' (scores supplied): 31' still collides — score ignored, ±1 window intact", e1a !== null && e1b === null, JSON.stringify({ a: !!e1a, b: e1b }));
  const env2 = makeEnv({ KV_BUDGET: "false" });
  const e2a = await claimMinKeys(env2, "goal", namelessAr(30, "أولمبياكوس", 1, "ميلان", 0), "test", TTL, "1-0");
  const e2b = await claimMinKeys(env2, "goal", namelessAr(30, "أولمبياكوس", 1, "ميلان", 0), "test", TTL, "1-0");
  check("E2 nameless exact duplicate: still collides", e2a !== null && e2b === null, JSON.stringify({ a: !!e2a, b: e2b }));
}

// ---------- (G) Incident replay at the claim layer: feed + mustCover ----------
// Feed posts the 44' goal as 45' (score 3-0). mustCover then tries the 44'
// goal (mcGoalScore 3-0) — same goal, must be blocked — and the 46' goal
// (mcGoalScore 4-0) — the missing post, must go through. One env: the
// claim store is shared across paths, as in production.
console.log("== G. incident replay (feed + mustCover, shared store) ==");
{
  const env = makeEnv({ KV_BUDGET: "false" });
  const g1 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "فيكتوريا بلزن", 3, "بنفيكا", 0), "feed", TTL, "3-0");
  check("G1 feed posts 45' (wrong minute, 3-0)", g1 !== null, JSON.stringify(g1));
  const g2 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 44, "فيكتوريا بلزن", 3, "بنفيكا", 0), "mustcover", TTL, "3-0");
  check("G2 mustCover 44' (same goal, 3-0): blocked as dup", g2 === null, JSON.stringify(g2));
  const g3 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 46, "فيكتوريا بلزن", 4, "بنفيكا", 0), "mustcover", TTL, "4-0");
  check("G3 mustCover 46' (the missing goal, 4-0): POSTS", g3 !== null, JSON.stringify(g3));
}

// ---------- (F) Source-level: the wiring is present ----------
console.log("== F. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("F1 claimMinKeys takes an optional score param", src.includes("async function claimMinKeys(env, kind, ar, actor, ttl = 30 * 60, score = \"\", eventDay = \"\")")); // 2026-11-29 (audit Pass A, E2): + optional event day (day-scoped minute keys)
  check("F2 scorer keys carry the score (sk|gm|score)", src.includes('want.push(basePrefix + sk + "|" + r + (sc ? "|" + sc : ""))'));
  check("F3 scorer-less exact-minute key stays score-less", src.includes('want.push(basePrefix + String(gm)); // exact-minute scorer-less key: stays score-less'));
  check("F4 verifyGoalDecide C1 returns score", src.includes('score: ph + "-" + pa'));
  check("F5 feed path sets goalScore from v.score", src.includes('if (v.v === "confirmed" && v.score) goalScore = v.score;'));
  check("F6 feed path passes goalScore to claimMinKeys", src.includes('claimMinKeys(env, kind, ar, actor, evClaimTtl(kind), kind === "goal" ? goalScore : "", new Date(p.indexedAt).toISOString().slice(0, 10))')); // 2026-11-29 (audit Pass A, E2): + fixture event day
  check("F7 mcPublish takes an optional score param + tick token", src.includes("async function mcPublish(env, ar, kind, top, ev, claimKey, dry, cardObj, score = \"\", goalMinStr = \"\", token = null)")); // 2026-11-27 (G4 P1-18): + goalMinStr after score; 2026-11-29 (Auxerre fix): + token for the stale-owner commit check
  check("F8 mcPublish passes score to claimMinKeys", src.includes('claimMinKeys(env, kind, ar, "mustcover", evClaimTtl(kind), score, evDay)')); // 2026-11-29 (audit Pass A, E2): + fixture event day
  check("F9 missed-goal sweep passes the frozen post-goal score", src.includes('mcPublish(env, sar, "goal", top, ev, skey, dry, scard, sh + "-" + sa, smin, token)')); // 2026-11-27 (G4 P1-18): + smin after the score; 2026-11-29 (Auxerre fix): + token
  check("F10 live goal loop passes the frozen post-goal score", src.includes('mcPublish(env, ar, "goal", top, ev, key, dry, gcard, h + "-" + a, min, token)')); // 2026-11-27 (G4 P1-18): + min after the score; 2026-11-29 (Auxerre fix): + token
}

console.log(`\naudit-e1-score-keys: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
