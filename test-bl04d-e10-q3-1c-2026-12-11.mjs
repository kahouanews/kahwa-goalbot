// BL-04D E10 step Q3+1c (2026-12-11): Q3 remove 45s scorer-retry sleeps from
// the publish tick (defer/requeue one tick instead); 1c verification cap
// VERIFY_CAP=12 with VERIFY_RESERVE=6 for priority kinds (goal/KO).
import { readFileSync } from "node:fs";
import { VERIFY_CAP, VERIFY_RESERVE, verifyCapAllows, scorerDeferDecide, scorerDeferOnce } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { if (c) { pass++; console.log("  PASS", n); } else { fail++; console.log("  FAIL", n, x); } };

// 1c constants + admission
ok("VERIFY_CAP=12", VERIFY_CAP === 12, String(VERIFY_CAP));
ok("VERIFY_RESERVE=6", VERIFY_RESERVE === 6, String(VERIFY_RESERVE));
ok("goal admitted at verified=11", verifyCapAllows("goal", 11) === true);
ok("goal held at verified=12", verifyCapAllows("goal", 12) === false);
ok("ko admitted at verified=11", verifyCapAllows("ko", 11) === true);
ok("ko held at verified=12", verifyCapAllows("ko", 12) === false);
ok("ft admitted at verified=5", verifyCapAllows("ft", 5) === true);
ok("ft held at verified=6 (reserve kept for goal/KO)", verifyCapAllows("ft", 6) === false);
ok("ht admitted at verified=5", verifyCapAllows("ht", 5) === true);
ok("ht held at verified=6 (reserve kept for goal/KO)", verifyCapAllows("ht", 6) === false);
ok("ft held at verified=11 too", verifyCapAllows("ft", 11) === false);

// Q3 pure decision
const base = { dry: false, totalGoals: 2, hasScorers: false, structuredMissing: false, ageMin: 3 };
ok("missing scorers, goals>0 -> defer", scorerDeferDecide(base) === true);
ok("scorers present -> publish", scorerDeferDecide({ ...base, hasScorers: true }) === false);
ok("feed blk unchecked (structuredMissing) -> defer", scorerDeferDecide({ ...base, hasScorers: true, structuredMissing: true }) === true);
ok("0-0 never defers", scorerDeferDecide({ ...base, totalGoals: 0 }) === false);
ok("dry never defers", scorerDeferDecide({ ...base, dry: true }) === false);
ok("already deferred -> publish regardless", scorerDeferDecide({ ...base, alreadyDeferred: true }) === false);
ok("old feed item (>=12min) publishes now", scorerDeferDecide({ ...base, ageMin: 12 }) === false);
ok("young feed item (11min) defers", scorerDeferDecide({ ...base, ageMin: 11 }) === true);
ok("mustCover ageMin=null defers", scorerDeferDecide({ ...base, ageMin: null }) === true);

// Q3 one-shot marker
{
  const store = new Map();
  const env = { STATE: { get: async (k) => store.get(k) ?? null, put: async (k, v) => store.set(k, String(v)) } };
  ok("first tick defers", await scorerDeferOnce(env, "mc:ft:fm1", base) === true);
  ok("marker written", store.has("scdefer:mc:ft:fm1"));
  ok("second tick publishes (one defer only)", await scorerDeferOnce(env, "mc:ft:fm1", base) === false);
  ok("different fixture still defers", await scorerDeferOnce(env, "mc:ft:fm2", base) === true);
  const down = { STATE: { get: async () => { throw new Error("kv down"); }, put: async () => {} } };
  ok("marker store down -> publish now, never unbounded hold", await scorerDeferOnce(down, "mc:ft:fm3", base) === false);
}

// source pins: no 45s sleep anywhere, cap gates routed, defer wired both paths
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
ok("no setTimeout(res, 45000) scorer sleep remains", !src.includes("setTimeout(res, 45000)"));
ok("no verified < 8 cap gate remains", !/verified < 8/.test(src));
for (const k of ["goal", "ft", "ht", "ko"]) ok(`verifyCapAllows("${k}") gate wired`, src.includes(`verifyCapAllows("${k}", verified)`));
ok("feed scorer_defer requeue wired", src.includes('"scorer_defer"') && src.includes("blockedAny = true; continue; } // BL-04D E10 Q3"));
ok("mustCover FT scorer_defer wired", src.includes('kind: "ft", skip: "scorer_defer"'));
ok("mustCover HT scorer_defer wired", src.includes('kind: "ht", skip: "scorer_defer"'));
ok("mcSkipRetrySleep machinery gone", !src.includes("mcSkipRetrySleep =") && !src.includes("!mcSkipRetrySleep"));

console.log(`\nbl04d-e10-q3-1c: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
