// v100 — Amputee WC no-scorer exception (Momo order 2026-11-23 00:39 CET).
//
// The WAFF broadcast rarely shows a scorer graphic (proven twice on the
// 3rd-place match: no graphic in a 5-min watch + no name in the halftime
// replay or live chat), so a verified score+minute now posts WITHOUT a name
// for Amputee World Cup rounds 3P/F only. Every other competition keeps
// the scorer requirement: a scorer-less entry for any other comp is still
// skipped as "incomplete", and the bare-GOAL! branch in toArabic still
// returns null for them.
//
// The exception covers the live case: Türkiye 14', Brazil 0–1 Turkey,
// 3rd-place play-off, Sun 22 Nov 2026 (key amp-3p-goal-turkiye-14).
import { manualFtTick, toArabic, cardUrl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TODAY = new Date().toISOString().slice(0, 10);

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

// The live 3rd-place goal: scorer never shown, minute + score verified
// from the on-screen scoreboard.
const TURKIYE_GOAL_3P = { key: "amp-3p-goal-turkiye-14", home: "Brazil", away: "Turkey", hs: 0, as: 1, comp: "Amputee World Cup", round: "3P", date: "2026-11-22", kind: "goal", min: 14, team: "Turkey" };
const NOSCORER_GOAL_F = { key: "amp-f-goal-noscorer-2026-11-23", home: "Morocco", away: "Ghana", hs: 1, as: 0, comp: "Amputee World Cup", round: "F", date: "2026-11-23", kind: "goal", min: 31, team: "Morocco" };
const OTHER_COMP_GOAL = { ...TURKIYE_GOAL_3P, key: "other-comp-goal-noscorer", comp: "Premier League" };
const NAMED_GOAL_3P = { ...TURKIYE_GOAL_3P, key: "amp-3p-goal-named-14", player: "Ahmet Demir", team: "Turkey" };

// ---------- (a) 3P scorer-less goal posts (dry-run) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([TURKIYE_GOAL_3P]));
  const out = await manualFtTick(env, true);
  check("3P scorer-less goal posts (dry-run)", out.length === 1 && out[0].kind === "goal" && out[0].posted === true && !out[0].skip, JSON.stringify(out));
  check("3P scorer-less goal sets NO claim key in dry-run", (await env.STATE.get("manual:ft:amp-3p-goal-turkiye-14")) === null);
  check("3P scorer-less goal dry-run is repeatable", (await manualFtTick(env, true))[0].posted === true);
}

// ---------- (b) F scorer-less goal posts (dry-run) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([NOSCORER_GOAL_F]));
  const out = await manualFtTick(env, true);
  check("F scorer-less goal posts (dry-run)", out.length === 1 && out[0].kind === "goal" && out[0].posted === true && !out[0].skip, JSON.stringify(out));
}

// ---------- (c) scorer-less goal for another comp is STILL skipped ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([
    OTHER_COMP_GOAL,
    { ...OTHER_COMP_GOAL, key: "other-comp-goal-noscorer-sf", comp: "LaLiga", round: "SF" },
  ]));
  const out = await manualFtTick(env, true);
  check("scorer-less Premier League goal skipped as incomplete", out.some((o) => o.key === "other-comp-goal-noscorer" && o.skip === "incomplete"), JSON.stringify(out));
  check("scorer-less LaLiga goal skipped as incomplete", out.some((o) => o.key === "other-comp-goal-noscorer-sf" && o.skip === "incomplete"), JSON.stringify(out));
}

// ---------- (d) toArabic: scorer-less Amputee WC raw renders correctly ----------
{
  const ar = toArabic("GOAL! 14' — Turkey scores. Brazil 0–1 Turkey. Amputee World Cup", "manual");
  check("scorer-less Arabic: هدف + minute", ar && ar.includes("هدف") && ar.includes("الدقيقة 14"), String(ar));
  check("scorer-less Arabic: team تركيا, no scorer name", ar && ar.includes("تركيا"), String(ar));
  check("scorer-less Arabic: score 0-1", ar && ar.includes("البرازيل: 0") && ar.includes("تركيا: 1"), String(ar));
  check("scorer-less Arabic: competition line", ar && ar.includes("كأس العالم لكرة القدم للمبتورين"), String(ar));
  check("scorer-less Arabic: no 'المصدر:' line", ar && !ar.includes("المصدر"), String(ar));
  const arPen = toArabic("GOAL! 31' — Morocco scores. Morocco 1–0 Ghana. Amputee World Cup (pen)", "manual");
  check("scorer-less penalty goal marks ركلة جزاء", arPen && arPen.includes("ركلة جزاء"), String(arPen));
  const arOg = toArabic("GOAL! 14' — Own goal, for Turkey. Brazil 0–1 Turkey. Amputee World Cup", "manual");
  check("scorer-less own-goal text marks هدف عكسي", arOg && arOg.includes("هدف عكسي") && arOg.includes("تركيا"), String(arOg));
}

// ---------- (e) toArabic: scorer-less raw for another comp still returns null ----------
{
  check("scorer-less Premier League raw returns null", toArabic("GOAL! 14' — Turkey scores. Brazil 0–1 Turkey. Premier League", "manual") === null);
  check("scorer-less OG Premier League raw returns null", toArabic("GOAL! 14' — Own goal, for Turkey. Brazil 0–1 Turkey. Premier League", "manual") === null);
}

// ---------- (f) named goals unchanged (regression) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([NAMED_GOAL_3P]));
  const out = await manualFtTick(env, true);
  check("named 3P goal still posts (dry-run)", out.length === 1 && out[0].posted === true && !out[0].skip, JSON.stringify(out));
  const ar = toArabic("GOAL! 14' — Ahmet Demir scores for Turkey. Brazil 0–1 Turkey. Amputee World Cup", "manual");
  check("named goal Arabic still carries the scorer", ar && ar.includes("الدقيقة 14") && ar.includes("تركيا"), String(ar));
}

// ---------- (g) card renders cleanly with no scorer ----------
{
  // The card shape toArabic builds for a scorer-less goal: teams + score +
  // sub (team + minute), no hsc/asc scorer lines.
  const card = { home: "البرازيل", away: "تركيا", hs: 0, as: 1, sub: "تركيا في الدقيقة 14", lg: "كأس العالم لكرة القدم للمبتورين" };
  let url = null, urlNoSub = null;
  try { url = cardUrl("goal", card); urlNoSub = cardUrl("goal", { ...card, sub: undefined }); } catch (e) { url = null; }
  check("scorer-less goal cardUrl returns a URL (no crash)", typeof url === "string" && url.startsWith("https://res.cloudinary.com/"), String(url));
  check("scorer-less goal card carries the sub layer (longer than no-sub card)", typeof url === "string" && typeof urlNoSub === "string" && url.length > urlNoSub.length, `${String(url || "").length} vs ${String(urlNoSub || "").length}`);
}

// ---------- (h) source-level wiring ----------
import { readFileSync } from "node:fs";
const src = readFileSync("./worker.js", "utf8");
check("manualFtTick has the Amputee-only noScorerOK guard", src.includes("noScorerOK") && src.includes('lgEn === AMPUTEE_WC.comp') && src.includes('(rn === "3P" || rn === "F")'));
check("manualFtTick builds the scorer-less goal raw", src.includes("scores. ${e.home}"));
check("manualFtTick builds the scorer-less own-goal raw", src.includes("Own goal, for ${credited}. ${e.home}"));
check("toArabic has the scorer-less goal branch (Amputee-only)", src.includes("scores\\.\\s/") && src.includes('sc.league !== "Amputee World Cup"'));
check("toArabic scorer-less branch sets CARD.sub (team + minute)", src.includes("CARD.sub = `${tr(m[2])} في الدقيقة ${m[1]}"));
check("named-goal raw builder unchanged", src.includes("scores for ${credited}"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
