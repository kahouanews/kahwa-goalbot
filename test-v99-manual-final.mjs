// v99 — Final enforcement for the Amputee World Cup (2026-11-20, follow-up
// to v98 before the Final, Sun 22 Nov).
//
// POST /manual with round "Final" (or "F") must produce FULL coverage —
// kickoff + goal + FT — reusing the normal leg chain exactly like
// mustCoverTick: the same raw formats, the same toArabic text builder, the
// same mcPublish (koPublish legs), the same exactly-once manual:ft:<key>
// claim, the same DAILY_CAP accounting. SF ("SF"/"Semi-final") now
// also has FULL coverage (Momo 2026-11-20); QF stays FT only. A Final ko/goal entry is NEVER reported as
// skipped (the v98 "ko/goal not built yet" path is gone).
//
// Goal entries need: player (+ min + team = the side credited with the
// goal) and hs/as AFTER the goal; each goal needs its OWN key (the key is
// the exactly-once guard). Optional: pen (penalty), og (own goal).
// KO entries need only home/away — the entry itself is the trigger,
// written at kickoff. FT entries keep the v98 rule (status "FT" + scores).
import { manualFtTick, toArabic, manualRound, AMPUTEE_WC } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TODAY = new Date().toISOString().slice(0, 10);
const realFetch = globalThis.fetch;

// Mock env: same pattern as test-v98 (Map KV; KV_BUDGET "false" skips the
// KV-budget gate in claimOnce).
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
const pday = async (env) => parseInt((await env.STATE.get("pday:" + TODAY)) || "0");

const FINAL_KO = { key: "amputee-final-ko-2026-11-22", home: "Egypt", away: "Ghana", comp: "Amputee World Cup", round: "Final", date: "2026-11-22", kind: "ko", status: "KO" };
const FINAL_GOAL = { key: "amputee-final-goal1-2026-11-22", home: "Egypt", away: "Ghana", hs: 1, as: 0, comp: "Amputee World Cup", round: "Final", date: "2026-11-22", kind: "goal", status: "LIVE", player: "Ahmed Ali", min: "23", team: "Egypt" };
const FINAL_FT = { key: "amputee-final-ft-2026-11-22", home: "Egypt", away: "Ghana", hs: 2, as: 1, comp: "Amputee World Cup", round: "Final", date: "2026-11-22", kind: "ft", status: "FT" };
const SF_FT = { ...FINAL_FT, key: "amputee-sf-ft-2026-11-21", round: "SF", date: "2026-11-21" };
const Z_OK = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };

// ---------- (a) round-name normalisation ----------
check("manualRound('Final') -> F", manualRound("Final") === "F", manualRound("Final"));
check("manualRound('F') -> F", manualRound("F") === "F");
check("manualRound('Semi-final') -> SF", manualRound("Semi-final") === "SF", manualRound("Semi-final"));
check("manualRound('SF') -> SF", manualRound("SF") === "SF");
check("manualRound('Quarter-final') -> QF", manualRound("Quarter-final") === "QF");
check("manualRound('QF') -> QF", manualRound("QF") === "QF");
check("manualRound(undefined) -> QF (default)", manualRound(undefined) === "QF");

// ---------- (b) Final KO: dry-run builds correct Arabic, claims nothing ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([FINAL_KO]));
  const out = await manualFtTick(env, true);
  check("Final ko dry-run returns one ko result", out.length === 1 && out[0].kind === "ko", JSON.stringify(out));
  check("Final ko dry-run reports posted:true (NOT skipped)", out[0].posted === true && !out[0].skip, JSON.stringify(out));
  check("Final ko dry-run does NOT set the claim key", (await env.STATE.get("manual:ft:amputee-final-ko-2026-11-22")) === null);
  check("Final ko dry-run is repeatable (no claim set)", (await manualFtTick(env, true))[0].posted === true);
  // same entry written with round "F" behaves identically
  const env2 = makeEnv({ KV_BUDGET: "false" });
  await env2.STATE.put("manual:ft", JSON.stringify([{ ...FINAL_KO, round: "F" }]));
  const out2 = await manualFtTick(env2, true);
  check("round 'F' ko also posts (dry-run)", out2.length === 1 && out2[0].posted === true, JSON.stringify(out2));
}
{
  const ar = toArabic("⚽ KICKOFF. Egypt 0–0 Ghana. Amputee World Cup", "manual");
  check("KO Arabic text: انطلاق المباراة", ar && ar.includes("انطلاق المباراة"), String(ar));
  check("KO Arabic text: مصر + غانا", ar && ar.includes("مصر") && ar.includes("غانا"), String(ar));
  check("KO Arabic text: competition line", ar && ar.includes("كأس العالم لكرة القدم للمبتورين"), String(ar));
  check("KO Arabic text: no 'المصدر:' line", ar && !ar.includes("المصدر"), String(ar));
}

// ---------- (c) Final GOAL: dry-run, all variants ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    FINAL_GOAL,
    { ...FINAL_GOAL, key: "amputee-final-goal-pen", min: "67", player: "Kwame Mensah", team: "Ghana", hs: 1, as: 1, pen: true },
    { ...FINAL_GOAL, key: "amputee-final-goal-og", min: "41", player: "Mehmet Yilmaz", team: "Ghana", hs: 1, as: 0, og: true },
  ]));
  const out = await manualFtTick(env, true);
  check("Final goal dry-run returns 3 goal results", out.length === 3 && out.every((o) => o.kind === "goal" && o.posted === true), JSON.stringify(out));
  check("Final goal dry-run sets NO claim keys", (await env.STATE.get("manual:ft:amputee-final-goal1-2026-11-22")) === null
    && (await env.STATE.get("manual:ft:amputee-final-goal-pen")) === null
    && (await env.STATE.get("manual:ft:amputee-final-goal-og")) === null);
  const ar = toArabic("GOAL! 23' — Ahmed Ali scores for Egypt. Egypt 1–0 Ghana. Amputee World Cup", "manual");
  check("goal Arabic text: هدف + scorer + minute", ar && ar.includes("هدف") && ar.includes("الدقيقة 23"), String(ar));
  check("goal Arabic text: score 1-0", ar && ar.includes("مصر: 1") && ar.includes("غانا: 0"), String(ar));
  check("goal Arabic text: competition line", ar && ar.includes("كأس العالم لكرة القدم للمبتورين"), String(ar));
  const arPen = toArabic("GOAL! 67' — Kwame Mensah scores for Ghana. Ghana 1–1 Egypt. Amputee World Cup (pen)", "manual");
  check("penalty goal text marks ركلة جزاء", arPen && arPen.includes("ركلة جزاء"), String(arPen));
  const arOg = toArabic("Mehmet Yilmaz 41' — Own goal, for Ghana. Ghana 1–0 Egypt. Amputee World Cup", "manual");
  check("own-goal text marks هدف عكسي", arOg && arOg.includes("هدف عكسي"), String(arOg));
}

// ---------- (d) Final FT + SF FT + QF FT all still post (dry-run) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    FINAL_FT,
    SF_FT,
    { ...FINAL_FT, key: "amputee-qf-ft-2026-11-19", round: "QF", date: "2026-11-19" },
  ]));
  const out = await manualFtTick(env, true);
  check("FT dry-run: Final + SF + QF all post", out.length === 3 && out.every((o) => o.kind === "ft" && o.posted === true), JSON.stringify(out));
}

// ---------- (e) SF ko + goal now POST (Momo 2026-11-20: full SF coverage); QF ko + goal stay FT-only (visible skip, never silent) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    { ...FINAL_KO, key: "sf-ko", round: "SF" },
    { ...FINAL_GOAL, key: "sf-goal", round: "Semi-final" },
    { ...FINAL_KO, key: "qf-ko", round: "QF" },
    { ...FINAL_GOAL, key: "qf-goal", round: "Quarter-final" },
  ]));
  const out = await manualFtTick(env, true);
  check("SF ko posts (full SF coverage)", out.some((o) => o.key === "sf-ko" && o.posted === true && !o.skip), JSON.stringify(out));
  check("SF goal posts (full SF coverage)", out.some((o) => o.key === "sf-goal" && o.posted === true && !o.skip), JSON.stringify(out));
  check("QF ko skipped (round allows ft only)", out.some((o) => o.key === "qf-ko" && o.skip === "round allows ft only"), JSON.stringify(out));
  check("QF goal skipped (round allows ft only)", out.some((o) => o.key === "qf-goal" && o.skip === "round allows ft only"), JSON.stringify(out));
  check("no Final-style skip remains for SF/QF", !out.some((o) => o.skip === "ko/goal not built yet"), JSON.stringify(out));
}

// ---------- (f) incomplete entries are visible, never silent ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    { ...FINAL_GOAL, key: "goal-no-player", player: undefined },
    { ...FINAL_GOAL, key: "goal-no-player-other-comp", comp: "Premier League", player: undefined },
    { ...FINAL_GOAL, key: "goal-no-min", min: undefined },
    { ...FINAL_GOAL, key: "goal-no-team", team: undefined },
    { ...FINAL_KO, key: "ko-no-away", away: undefined },
    { ...FINAL_GOAL, key: "goal-var-kind", kind: "var" },
  ]));
  const out = await manualFtTick(env, true);
  // 2026-11-23 (Momo order: Amputee WC no-scorer exception) — a scorer-less
  // Amputee WC goal now POSTS (see test-v100); only a scorer-less goal for
  // another comp is still skipped as incomplete.
  check("goal without player POSTS for Amputee WC (no-scorer exception)", out.some((o) => o.key === "goal-no-player" && o.posted === true && !o.skip), JSON.stringify(out));
  check("goal without player skipped as incomplete for another comp", out.some((o) => o.key === "goal-no-player-other-comp" && o.skip === "incomplete"), JSON.stringify(out));
  check("goal without minute skipped as incomplete", out.some((o) => o.key === "goal-no-min" && o.skip === "incomplete"), JSON.stringify(out));
  check("goal without credited team skipped as incomplete", out.some((o) => o.key === "goal-no-team" && o.skip === "incomplete"), JSON.stringify(out));
  check("ko without away team skipped as incomplete", out.some((o) => o.key === "ko-no-away" && o.skip === "incomplete"), JSON.stringify(out));
  check("unknown kind rejected by the round gate (visible, not silent)", out.some((o) => o.key === "goal-var-kind" && o.skip === "round allows ft only"), JSON.stringify(out));
}

// ---------- (g) non-dry Final ko+goal+ft via stubbed Zernio: exactly-once ----------
// NOTE: each section uses a FRESH env (fresh CLAIM_MEM): claimOnce consults
// the in-memory cache first, so reusing one env across sections would make
// a re-posted key look "already claimed" even after unclaim — v98 §(i).
{
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([FINAL_KO, FINAL_GOAL, FINAL_FT]));
  globalThis.fetch = async () => Z_OK;
  const before = await pday(env);
  const out = await manualFtTick(env, false);
  check("live run posts ko+goal+ft (3 results)", out.length === 3 && out.every((o) => o.posted === true), JSON.stringify(out));
  check("live run sets all 3 claim keys", (await env.STATE.get("manual:ft:amputee-final-ko-2026-11-22")) === "1"
    && (await env.STATE.get("manual:ft:amputee-final-goal1-2026-11-22")) === "1"
    && (await env.STATE.get("manual:ft:amputee-final-ft-2026-11-22")) === "1");
  check("live run increments zokday by 3", (await env.STATE.get("zokday:" + TODAY)) === "3", await env.STATE.get("zokday:" + TODAY));
  check("DAILY_CAP accounting: pday +3", (await pday(env)) === before + 3, String(await pday(env)));
  const out2 = await manualFtTick(env, false);
  // 2026-11-24 (sports audit, duplicate Amputee final FT): posted entries
  // are now PRUNED from the manual:ft list, so the second tick finds an
  // empty list and returns [] — the "already posted" marker path is still
  // the guard for an entry re-added concurrently (see test-audit-2026-11-24).
  check("second tick finds the list pruned (posted entries removed, no double post)", out2.length === 0 && (await env.STATE.get("manual:ft", "json")).length === 0, JSON.stringify(out2));
  check("second tick does NOT increment pday again", (await pday(env)) === before + 3, String(await pday(env)));
}

// ---------- (h) duplicate key inside ONE list posts once ----------
{
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  // NOTE: a DIFFERENT goal event from §(g) (different scorer/minute/score):
  // mcPublish's second-level ev:/minute dedupe is headline-based, so
  // re-using §(g)'s Ahmed Ali 23' goal here would be blocked by THAT claim,
  // not by the duplicate manual key — the wrong thing under test.
  const dupGoal = { ...FINAL_GOAL, key: "amputee-final-goal-dup-2026-11-22", player: "Karim Hassan", min: "55", hs: 2, as: 0 };
  await env.STATE.put("manual:ft", JSON.stringify([dupGoal, { ...dupGoal }]));
  globalThis.fetch = async () => Z_OK;
  const before = await pday(env);
  const out = await manualFtTick(env, false);
  check("duplicate key in one list: first posts, second already-posted", out.length === 2 && out[0].posted === true && out[1].skip === "already posted", JSON.stringify(out));
  check("duplicate key: pday +1 only", (await pday(env)) === before + 1, String(await pday(env)));
}

// ---------- (i) legs-off failure stays retryable (no claim, no cap burn) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    { ...FINAL_KO, key: "amputee-final-ko-retry-2026-11-22" },
    { ...FINAL_GOAL, key: "amputee-final-goal-retry-2026-11-22", player: "Omar Fathy", min: "78", hs: 2, as: 1 },
  ]));
  globalThis.fetch = async () => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
  const before = await pday(env);
  const out = await manualFtTick(env, false);
  check("legs-off run reports posted:false for ko+goal", out.length === 2 && out.every((o) => o.posted === false), JSON.stringify(out));
  check("failed ko+goal set NO claim keys (retryable)", (await env.STATE.get("manual:ft:amputee-final-ko-retry-2026-11-22")) === null
    && (await env.STATE.get("manual:ft:amputee-final-goal-retry-2026-11-22")) === null);
  check("failed run does NOT burn the daily cap", (await pday(env)) === before, String(await pday(env)));
}

// ---------- (j) DAILY_CAP blocks a goal at the cap (tier C, non-exempt) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" }); // DAILY_CAP default 30
  await env.STATE.put("manual:ft", JSON.stringify([{ ...FINAL_GOAL, key: "amputee-final-goal-cap-2026-11-22", player: "Youssef Nabil", min: "12", hs: 1, as: 0 }]));
  await env.STATE.put("pday:" + TODAY, "30"); // at the cap already
  globalThis.fetch = async () => Z_OK;
  const out = await manualFtTick(env, false);
  check("goal at the daily cap reports posted:false", out.length === 1 && out[0].posted === false, JSON.stringify(out));
  check("capped goal sets NO claim key (retryable after midnight)", (await env.STATE.get("manual:ft:amputee-final-goal-cap-2026-11-22")) === null);
  check("capped goal does NOT push pday past the cap", (await pday(env)) === 30, String(await pday(env)));
}

globalThis.fetch = realFetch;

// ---------- (k) source-level wiring ----------
import { readFileSync } from "node:fs";
const src = readFileSync("./worker.js", "utf8");
check("no 'ko/goal not built yet' string remains in worker.js", !src.includes("ko/goal not built yet"));
check("manualFtTick builds the KO raw (mustCover format)", src.includes('`⚽ KICKOFF. ${e.home} 0–0 ${e.away}. ${lgEn}`'));
check("manualFtTick builds the goal raw (mustCover format)", src.includes("scores for ${credited}"));
check("manualFtTick builds the own-goal raw", src.includes("Own goal, for ${credited}"));
check("manualFtTick routes all kinds through mcPublish (with the captured card)", src.includes("mcPublish(env, ar, kind, top, ev, key, dry, mcard, kind === \"goal\" ? (e.hs + \"-\" + e.as) : \"\", kind === \"goal\" ? String(e.min ?? e.minute ?? \"\") : \"\")")); // 2026-11-24 (sports audit, JSK–MCA FT card): mcPublish takes the card captured with the caption; 2026-11-27 (P1-20 + E1): manual goals also pass the post-goal score and minute (canonical key)
check("manualRound exported", src.includes("manualRound, AMPUTEE_WC"));
check("/manual endpoint comment documents ko+goal+ft", src.includes("Final: ko+goal+ft"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
