// v98 — manual FT results for tournaments no source covers (2026-11-19, Momo
// 23:46 CET: "قول للربو ينشر خبر نهاية هذه المباراة" — Egypt x Ghana, Amputee
// World Cup QF, Mexico 2026).
//
// FotMob does NOT cover this tournament (verified live: FotMob matches
// 2026-11-19/20 has no amputee league); the WAFF site is a static archive
// with no Mexico 2026 results page; Flashscore has news only. So the FT
// result is written by Jenny (verified live score) to KV "manual:ft" via
// POST /manual (QUOTA_KEY auth), and the minute tick (manualFtTick)
// publishes it once through the normal must-cover FT path (mcPublish ->
// koPublish legs). Coverage rules (Momo): QF + SF = FT only; Final =
// kickoff + goals + FT (v99, 2026-11-20: Final ko/goal now BUILT in
// manualFtTick — same mustCover raw + mcPublish chain; a QF/SF ko/goal
// entry is still reported as skipped, never silently dropped).
import { manualFtTick, toArabic, leagueAr, AMPUTEE_WC, claimOnce, unclaim } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TODAY = new Date().toISOString().slice(0, 10);
const realFetch = globalThis.fetch;

// Mock env: same pattern as test-v97 (Map KV + raw self-reference;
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

const EGY_GHA_FT = { key: "amputee-egy-gha-qf-2026-11-19", home: "Egypt", away: "Ghana", hs: 2, as: 1, comp: "Amputee World Cup", round: "QF", date: "2026-11-19", kind: "ft", status: "FT" };

// ---------- (a) competition name + coverage rules ----------
check("leagueAr('Amputee World Cup') is Arabic, no Latin", leagueAr("Amputee World Cup") === "كأس العالم لكرة القدم للمبتورين", leagueAr("Amputee World Cup"));
check("AMPUTEE_WC: QF allows ft only", JSON.stringify(AMPUTEE_WC.rounds.QF) === JSON.stringify(["ft"]));
check("AMPUTEE_WC: SF allows ko+goal+ft (Momo 2026-11-20: full SF coverage)", JSON.stringify(AMPUTEE_WC.rounds.SF) === JSON.stringify(["ko", "goal", "ft"]));
check("AMPUTEE_WC: Final allows ko+goal+ft", JSON.stringify(AMPUTEE_WC.rounds.F) === JSON.stringify(["ko", "goal", "ft"]));

// ---------- (b) the FT raw parses to correct Arabic ----------
{
  const ar = toArabic("🏁 FULLTIME. Egypt 2–1 Ghana. Amputee World Cup", "manual");
  check("toArabic returns text for the amputee FT", !!ar, String(ar));
  check("Arabic text has مصر", ar && ar.includes("مصر"), String(ar));
  check("Arabic text has غانا", ar && ar.includes("غانا"), String(ar));
  check("Arabic text has the 2-1 score", ar && ar.includes("مصر: 2") && ar.includes("غانا: 1"), String(ar));
  check("Arabic text has the competition line", ar && ar.includes("كأس العالم لكرة القدم للمبتورين"), String(ar));
  check("Arabic text has no 'المصدر:' line", ar && !ar.includes("المصدر"), String(ar));
}

// ---------- (c) dry-run: builds, posts nothing, claims nothing ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([EGY_GHA_FT]));
  const out = await manualFtTick(env, true);
  check("dry-run returns one ft result", out.length === 1 && out[0].kind === "ft", JSON.stringify(out));
  check("dry-run reports posted:true", out[0].posted === true, JSON.stringify(out));
  check("dry-run does NOT set the claim key", (await env.STATE.get("manual:ft:amputee-egy-gha-qf-2026-11-19")) === null);
  check("dry-run is repeatable (no claim set)", (await manualFtTick(env, true))[0].posted === true);
}

// ---------- (d) not-final entries are left alone ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([{ ...EGY_GHA_FT, status: "LIVE" }]));
  const out = await manualFtTick(env, true);
  check("LIVE entry produces no result", out.length === 0, JSON.stringify(out));
}

// ---------- (e) round rules are enforced, visibly ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    { ...EGY_GHA_FT, key: "amputee-egy-gha-qf-ko", kind: "ko", status: "KO" },
    { ...EGY_GHA_FT, key: "amputee-final-ko", round: "F", kind: "ko", status: "KO" },
  ]));
  const out = await manualFtTick(env, true);
  check("QF ko entry skipped (round allows ft only)", out.some((o) => o.key === "amputee-egy-gha-qf-ko" && o.skip === "round allows ft only"), JSON.stringify(out));
  check("Final ko entry now POSTS (v99: ko built, dry-run)", out.some((o) => o.key === "amputee-final-ko" && o.kind === "ko" && o.posted === true), JSON.stringify(out));
}

// ---------- (f) already-posted entry is never re-posted ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([EGY_GHA_FT]));
  await env.STATE.put("manual:ft:amputee-egy-gha-qf-2026-11-19", "1");
  const out = await manualFtTick(env, true);
  check("claimed entry skipped as already posted", out.some((o) => o.skip === "already posted"), JSON.stringify(out));
}

// ---------- (g) non-dry, all legs off: fails cleanly and stays retryable ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([EGY_GHA_FT]));
  globalThis.fetch = async () => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
  const out = await manualFtTick(env, false);
  check("legs-off run returns one ft result", out.length === 1 && out[0].kind === "ft", JSON.stringify(out));
  check("legs-off run reports posted:false", out[0].posted === false, JSON.stringify(out));
  check("failed publish does NOT set the claim key (retryable next tick)", (await env.STATE.get("manual:ft:amputee-egy-gha-qf-2026-11-19")) === null);
}

// ---------- (h) non-dry success path: Zernio stubbed published ----------
{
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([EGY_GHA_FT]));
  const zOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };
  globalThis.fetch = async () => zOk;
  const out = await manualFtTick(env, false);
  check("stubbed-Zernio run reports posted:true", out.length === 1 && out[0].posted === true, JSON.stringify(out));
  check("success sets the claim key (exactly-once)", (await env.STATE.get("manual:ft:amputee-egy-gha-qf-2026-11-19")) === "1");
  check("success increments the Zernio success counter (zokday)", (await env.STATE.get("zokday:" + TODAY)) === "1", await env.STATE.get("zokday:" + TODAY));
  const out2 = await manualFtTick(env, false);
  // 2026-11-24 (sports audit, duplicate Amputee final FT): posted entries
  // are now PRUNED from the manual:ft list, so the second tick finds an
  // empty list and returns [] — the "already posted" marker path is still
  // the guard for an entry re-added concurrently (see test-audit-2026-11-24).
  check("second tick finds the list pruned (no double post)", out2.length === 0 && (await env.STATE.get("manual:ft", "json")).length === 0, JSON.stringify(out2));
}

globalThis.fetch = realFetch;

// ---------- (i) unclaim releases the in-memory claim too (v98 fix) ----------
// Pre-existing bug: unclaim deleted the KV/DO key but not the CLAIM_MEM
// entry, so a failed publish's retry was blocked for the full TTL whenever
// the DO was down (claimOnce consults CLAIM_MEM before the store) — this
// is what made section (g) poison section (h) in this file.
{
  const env = makeEnv({ KV_BUDGET: "false" });
  const k = "manual:ft:test-unclaim-" + Date.now();
  check("claimOnce claims a fresh key", (await claimOnce(env, k, 1800)) === true);
  check("claimOnce refuses the same key twice", (await claimOnce(env, k, 1800)) === false);
  await unclaim(env, k);
  check("unclaim releases the key (KV)", (await env.STATE.get(k)) === null);
  check("unclaim releases the key (in-memory) — re-claim succeeds", (await claimOnce(env, k, 1800)) === true);
}

// ---------- (j) source-level wiring ----------
// 2026-11-24 (Botafogo radical fix): the minute-tick chain now captures the
// tick return values (logTickSkips) and runs the lineup-without-KO detector
// (lineupKoWatch) between kickoffTick and mustCoverTick — so the old exact
// chain text no longer exists. The ORDER (mustCoverTick before manualFtTick)
// is what this check guards; assert it by position, not by exact text.
import { readFileSync } from "node:fs";
const src = readFileSync("./worker.js", "utf8");
const chainAt = src.indexOf("kickoffTick(env, false, tickToken).catch(() => null).then(async (ko)"); // 2026-11-28 (tick_overlap PR 1): chain passes the owner token for renewal (a)
check("minute tick calls manualFtTick after mustCoverTick", chainAt >= 0 && src.indexOf("mustCoverTick(env, false, tickToken)", chainAt) !== -1 && src.indexOf("manualFtTick(env)", chainAt) !== -1 && src.indexOf("mustCoverTick(env, false, tickToken)", chainAt) < src.indexOf("manualFtTick(env)", chainAt)); // 2026-11-28 (tick TTL renewal-gap fix, branch (b)): the chain now passes the owner token to mustCoverTick too (renewal before each 45 s sleep) — the pin tracks the new signature; the order it guards is unchanged.
check("dry handler includes manualFtTick", src.includes("manualFtTick(env, true)"));
check("/manual endpoint exists (QUOTA_KEY auth)", src.includes('pathname === "/manual"'));
check("manualFtTick exported", src.includes("manualFtTick, manualRound, AMPUTEE_WC"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
