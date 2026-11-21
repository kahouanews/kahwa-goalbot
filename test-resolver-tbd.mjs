// test-resolver-tbd.mjs — 2026-11-20 (Sétif false goal + CSC 18 Nov): both goal posts
// rendered the scorer as "تبد" — an invented name. Root cause, traced exactly:
//   1. the feed emits "<TBD>" as the scorer when it is unknown (live review log
//      2026-11-16: "<TBD>" resolved via Gemini, rejected by phonOK);
//   2. toArabic's "scores for" branch has no placeholder check, so "<TBD>" flowed
//      through pl() -> resolveNames -> translitName, and translitName("<TBD>") === "تبد";
//   3. the named post ("S. Akkal" -> "أكال", logged live 2026-11-20T16:11:44Z) was then
//      dup-blocked against the already-posted "<TBD>" goal (same minute key).
// Fix: placeholder scorers are bare alerts in substance — toArabic skips them (the named
// post follows); resolveNames no longer trusts a cached name that fails phonOK, and the
// enwiki save path gains the same phonetic check as the other save paths.
import { toArabic, resolveNames, translitName, isBadScorer } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };
const A = "algeria.goalbot.dev"; // both-big fixtures so the Tier B gate never interferes

// ---- mechanism (documents WHY the guard exists) ----
ok("translitName TBD is تبد", translitName("TBD") === "تبد", translitName("TBD"));
ok("translitName <TBD> is تبد", translitName("<TBD>") === "تبد", translitName("<TBD>"));
ok("isBadScorer <TBD>", isBadScorer("<TBD>"));
ok("isBadScorer TBD", isBadScorer("TBD"));
ok("isBadScorer Unknown", isBadScorer("Unknown"));
ok("isBadScorer N/A", isBadScorer("N/A"));
ok("isBadScorer real name passes", !isBadScorer("S. Akkal") && !isBadScorer("M. Belkhadem"));

// ---- toArabic: placeholder scorers are skipped (named post follows) ----
let ar = toArabic("GOAL! 9' — <TBD> scores for ES Setif. ES Setif 1–0 MC Alger. Ligue 1", A, false, null);
ok("TBD scores-for goal skipped", ar === null, ar);
ar = toArabic("GOAL! 9' — TBD scores for ES Setif. ES Setif 1–0 MC Alger. Ligue 1", A, false, null);
ok("bare TBD scores-for goal skipped", ar === null, ar);
ar = toArabic("<TBD> 39' — Goal for ES Setif. ES Setif 1–0 MC Alger. Ligue 1", A, false, null);
ok("TBD Goal-for skipped", ar === null, ar);
ar = toArabic("<TBD> 55' — Own goal, for MC Alger. ES Setif 0–1 MC Alger. Ligue 1", A, false, null);
ok("TBD own-goal skipped", ar === null, ar);
ar = toArabic("PENALTY MISSED! 70' — <TBD>'s penalty is missed for ES Setif. ES Setif 0–0 MC Alger. Ligue 1", A, false, null);
ok("TBD penalty-missed skipped", ar === null, ar);
ar = toArabic("🟥 Red Card 50' — <TBD> (ES Setif). ES Setif 1–0 MC Alger. Ligue 1", A, false, null);
ok("TBD red card skipped", ar === null, ar);

// ---- toArabic: real scorers still post (the trace, locked in) ----
ar = toArabic("GOAL! 9' — S. Akkal scores for ES Setif. ES Setif 1–0 MC Alger. Ligue 1", A, false, null);
ok("named S. Akkal goal posts", !!ar && ar.includes("{{P:S. Akkal@@ES Setif}}"), ar);
ar = toArabic("M. Belkhadem 32' — Goal for ES Setif. ES Setif 1–0 MC Alger. Ligue 1", A, false, null);
ok("named Goal-for posts", !!ar, ar);
ar = toArabic("🟥 Red Card 50' — A. Benali (ES Setif). ES Setif 1–0 MC Alger. Ligue 1", A, false, null);
ok("named red card posts", !!ar, ar);

// ---- resolveNames: a poisoned cache entry is never served ----
const poisonedEnv = { STATE: { get: async (k) => (String(k).includes("akkal") ? "تبد" : null), put: async () => {} } };
const r1 = await resolveNames(["PS. Akkal@@ES Setif"], poisonedEnv, 6);
ok("poisoned cache not served (تبد rejected)", r1.got["PS. Akkal@@ES Setif"] === "أكال", JSON.stringify(r1.got));
ok("poisoned cache falls back to translit", r1.how["PS. Akkal@@ES Setif"] === "translit", JSON.stringify(r1.how));

// ---- resolveNames: a good cache entry is still trusted (no regression) ----
const goodEnv = { STATE: { get: async (k) => (String(k).includes("akkal") ? "أكال" : null), put: async () => {} } };
const r2 = await resolveNames(["PS. Akkal@@ES Setif"], goodEnv, 6);
ok("good cache still trusted", r2.got["PS. Akkal@@ES Setif"] === "أكال" && r2.how["PS. Akkal@@ES Setif"] === "cache", JSON.stringify(r2));

// ---- resolveNames: empty cache falls back to plain transliteration ----
const emptyEnv = { STATE: { get: async () => null, put: async () => {} } };
const r3 = await resolveNames(["PS. Akkal@@ES Setif"], emptyEnv, 6);
ok("empty cache -> أكال via translit", r3.got["PS. Akkal@@ES Setif"] === "أكال" && r3.how["PS. Akkal@@ES Setif"] === "translit", JSON.stringify(r3));

console.log(`resolver-tbd: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
