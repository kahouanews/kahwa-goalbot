// PR #4 (cards radical fix, 2026-11-28): lineup instrumentation.
// (1) send2's three "refused" returns now carry refusedKind (banned /
//     three_clock / day_cap) while `why` stays exactly "refused", so the six
//     call sites that test `why !== "refused"` keep working.
// (2) lineupSkipOf: a "refused" is no longer mislabelled "cap" — the skip
//     names the kind, and luFailWhy rides along.
// (3) mcWrite/mcDay round-trip: luFailWhy survives the JSON record, so the
//     next lineup-card failure's stage is persisted, not guessed.
// The stage classification itself (chain_fail / budget / validate_fail /
// validate_empty / hedged_template) lives in lineupRun__0's emerald try;
// it is exercised end-to-end by the existing lineup suites (no new
// failures) — a direct unit test would need the full lineup harness.
// Run: node test-lineup-instrumentation-2026-11-28.mjs
import { send2, lineupSkipOf, mcWrite, mcDay, capAllowed } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function makeEnv(seeds = {}) {
  const store = new Map(Object.entries(seeds));
  return { ENABLED: "true", STATE: {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  }, _store: store };
}
const todayDash = new Date().toISOString().slice(0, 10);
const todayYmd = todayDash.replace(/-/g, "");

// == A. send2 refusedKind (dry=false; the refused paths return before any provider) ==
console.log("== A. send2 refusedKind ==");
{
  const env = makeEnv();
  const out = [];
  const r1 = await send2(env, "lineup", "Test Israel post", false, out);
  check("banned -> why refused + refusedKind banned", eq({ why: r1.why, refusedKind: r1.refusedKind, delivered: r1.delivered, settled: r1.settled }, { why: "refused", refusedKind: "banned", delivered: false, settled: false }), JSON.stringify(r1));
}
{
  const env = makeEnv();
  const out = [];
  const r2 = await send2(env, "lineup", "Kickoff at 17:00 today", false, out);
  check("three-clock missing -> why refused + refusedKind three_clock", eq({ why: r2.why, refusedKind: r2.refusedKind }, { why: "refused", refusedKind: "three_clock" }), JSON.stringify(r2));
}
{
  const env = makeEnv({ ["pday:" + todayDash]: "99999" });
  check("premise: capAllowed tier '' n=99999 is false", capAllowed(env, "", 99999, false) === false);
  const out = [];
  const r3 = await send2(env, "lineup", "Match\nالجزائر 17:00 | غرينتش 16:00 | السعودية 19:00", false, out);
  check("day cap -> why refused + refusedKind day_cap", eq({ why: r3.why, refusedKind: r3.refusedKind }, { why: "refused", refusedKind: "day_cap" }), JSON.stringify(r3));
  check("day-cap refusal pushes nothing to out", out.length === 0, JSON.stringify(out));
}

// == B. lineupSkipOf ==
console.log("== B. lineupSkipOf ==");
check("refused banned -> refused:banned", eq(lineupSkipOf({ why: "refused", refusedKind: "banned" }, ""), { skip: "refused:banned", luFailWhy: "" }));
check("refused day_cap + validate_empty stage", eq(lineupSkipOf({ why: "refused", refusedKind: "day_cap" }, "validate_empty"), { skip: "refused:day_cap", luFailWhy: "validate_empty" }));
check("budget stays send2:budget", eq(lineupSkipOf({ why: "budget" }, "budget"), { skip: "send2:budget", luFailWhy: "budget" }));
check("refused without kind -> refused:unknown", eq(lineupSkipOf({ why: "refused" }, ""), { skip: "refused:unknown", luFailWhy: "" }));
check("no why -> cap (belt-and-braces fallback)", eq(lineupSkipOf({}, "chain_fail"), { skip: "cap", luFailWhy: "chain_fail" }));

// == C. mcWrite/mcDay round-trip preserves luFailWhy ==
console.log("== C. mcWrite/mcDay round-trip ==");
{
  const env = makeEnv();
  const rec = { day: todayYmd, espnId: "401932182", fmId: "6530902", home: "Zamalek SC", away: "Club Africain", lg: "caf.champions", lgAr: "دوري أبطال إفريقيا", ko: new Date().toISOString(), luPosted: false, luFailWhy: "validate_empty" };
  await mcWrite(env, rec);
  const arr = await mcDay(env, todayYmd);
  const back = (arr || []).find((r) => r.espnId === "401932182");
  check("luFailWhy survives the round-trip", !!back && back.luFailWhy === "validate_empty", JSON.stringify(back));
  check("luPosted survives alongside it", !!back && back.luPosted === false, JSON.stringify(back));
}

console.log(`\nlineup-instrumentation-2026-11-28: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
