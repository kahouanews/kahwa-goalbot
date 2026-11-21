// SF gate — Amputee World Cup semi-finals (2026-11-20).
// Momo ordered full SF coverage (ko + goal + ft), same as the Final.
// The one-line change: AMPUTEE_WC.rounds.SF ["ft"] -> ["ko", "goal", "ft"].
// QF stays ft-only; Final unchanged.
// On pristine v139 the SF ko/goal checks FAIL (skipped "round allows ft only")
// — that proves these tests catch the gate. On the gated file all pass.
import { manualFtTick, toArabic, manualRound, AMPUTEE_WC } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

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

const SF1_KO = { key: "amputee-sf1-ko-2026-11-20", home: "Brazil", away: "Morocco", comp: "Amputee World Cup", round: "SF", date: "2026-11-20", kind: "ko", status: "KO" };
const SF1_GOAL = { key: "amputee-sf1-goal1-2026-11-20", home: "Brazil", away: "Morocco", hs: 1, as: 0, comp: "Amputee World Cup", round: "SF", date: "2026-11-20", kind: "goal", status: "LIVE", player: "Raimundo Nonato", min: "18", team: "Brazil" };
const SF1_FT = { key: "amputee-sf1-ft-2026-11-20", home: "Brazil", away: "Morocco", hs: 2, as: 1, comp: "Amputee World Cup", round: "SF", date: "2026-11-20", kind: "ft", status: "FT" };
const SF2_GOAL = { key: "amputee-sf2-goal1-2026-11-21", home: "Ghana", away: "Turkey", hs: 0, as: 1, comp: "Amputee World Cup", round: "Semi-final", date: "2026-11-21", kind: "goal", status: "LIVE", player: "Mehmet Yilmaz", min: "31", team: "Turkey" };
const QF_KO = { ...SF1_KO, key: "amputee-qf-ko-2026-11-19", round: "QF", date: "2026-11-19" };
const QF_GOAL = { ...SF1_GOAL, key: "amputee-qf-goal-2026-11-19", round: "Quarter-final", date: "2026-11-19" };
const FINAL_KO = { ...SF1_KO, key: "amputee-final-ko-2026-11-23", round: "F", date: "2026-11-23" };
const FINAL_GOAL = { ...SF1_GOAL, key: "amputee-final-goal-2026-11-23", round: "Final", date: "2026-11-23" };

// ---------- (a) the gate table ----------
check("AMPUTEE_WC.rounds.SF is [ko, goal, ft]", JSON.stringify(AMPUTEE_WC.rounds.SF) === JSON.stringify(["ko", "goal", "ft"]), JSON.stringify(AMPUTEE_WC.rounds.SF));
check("AMPUTEE_WC.rounds.QF still [ft]", JSON.stringify(AMPUTEE_WC.rounds.QF) === JSON.stringify(["ft"]), JSON.stringify(AMPUTEE_WC.rounds.QF));
check("AMPUTEE_WC.rounds.F still [ko, goal, ft]", JSON.stringify(AMPUTEE_WC.rounds.F) === JSON.stringify(["ko", "goal", "ft"]), JSON.stringify(AMPUTEE_WC.rounds.F));
check("manualRound('Semi-final') -> SF", manualRound("Semi-final") === "SF", manualRound("Semi-final"));
check("manualRound('SF') -> SF", manualRound("SF") === "SF");

// ---------- (b) SF ko + goal + ft all post (dry-run) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([SF1_KO, SF1_GOAL, SF1_FT]));
  const out = await manualFtTick(env, true);
  check("SF dry-run returns 3 results", out.length === 3, JSON.stringify(out));
  check("SF ko posts (NOT skipped)", out.some((o) => o.key === SF1_KO.key && o.posted === true && !o.skip), JSON.stringify(out));
  check("SF goal posts (NOT skipped)", out.some((o) => o.key === SF1_GOAL.key && o.posted === true && !o.skip), JSON.stringify(out));
  check("SF ft posts (NOT skipped)", out.some((o) => o.key === SF1_FT.key && o.posted === true && !o.skip), JSON.stringify(out));
  check("SF dry-run sets NO claim keys", (await env.STATE.get("manual:ft:" + SF1_KO.key)) === null && (await env.STATE.get("manual:ft:" + SF1_GOAL.key)) === null);
  check("SF ko dry-run is repeatable (no claim set)", (await manualFtTick(env, true)).some((o) => o.key === SF1_KO.key && o.posted === true));
}

// ---------- (c) SF2 goal via round name "Semi-final" + pen/og variants ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    SF2_GOAL,
    { ...SF2_GOAL, key: "amputee-sf2-goal-pen", min: "44", player: "Mubarak Mohammed", team: "Ghana", hs: 1, as: 1, pen: true },
    { ...SF2_GOAL, key: "amputee-sf2-goal-og", min: "52", player: "Yusuf Demir", team: "Ghana", hs: 1, as: 0, og: true },
  ]));
  const out = await manualFtTick(env, true);
  check("SF2 goal ('Semi-final' round) posts", out.some((o) => o.key === SF2_GOAL.key && o.posted === true && !o.skip), JSON.stringify(out));
  check("SF pen goal posts", out.some((o) => o.key === "amputee-sf2-goal-pen" && o.posted === true), JSON.stringify(out));
  check("SF own-goal posts", out.some((o) => o.key === "amputee-sf2-goal-og" && o.posted === true), JSON.stringify(out));
}

// ---------- (d) QF ko + goal STILL ft-only (visible skip, never silent) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([QF_KO, QF_GOAL]));
  const out = await manualFtTick(env, true);
  check("QF ko still skipped (round allows ft only)", out.some((o) => o.key === QF_KO.key && o.skip === "round allows ft only"), JSON.stringify(out));
  check("QF goal still skipped (round allows ft only)", out.some((o) => o.key === QF_GOAL.key && o.skip === "round allows ft only"), JSON.stringify(out));
}

// ---------- (e) Final ko + goal unchanged ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([FINAL_KO, FINAL_GOAL]));
  const out = await manualFtTick(env, true);
  check("Final ko still posts", out.some((o) => o.key === FINAL_KO.key && o.posted === true && !o.skip), JSON.stringify(out));
  check("Final goal still posts", out.some((o) => o.key === FINAL_GOAL.key && o.posted === true && !o.skip), JSON.stringify(out));
}

// ---------- (f) Arabic text sanity for an SF goal ----------
{
  const ar = toArabic("GOAL! 18' — Raimundo Nonato scores for Brazil. Brazil 1–0 Morocco. Amputee World Cup", "manual");
  check("SF goal Arabic text: هدف + scorer + minute", ar && ar.includes("هدف") && ar.includes("الدقيقة 18"), String(ar));
  check("SF goal Arabic text: competition line", ar && ar.includes("كأس العالم لكرة القدم للمبتورين"), String(ar));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
