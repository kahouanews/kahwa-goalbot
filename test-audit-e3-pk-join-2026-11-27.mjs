// Audit E3 (27 Nov 2026 sports audit) — tolerant pk join for posted minutes.
//
// Gouiri penalty: the goal post said 29', the HT/FT said 28'. The goal post
// was written by the feed path: feedGoalMark recorded pk from the actor's
// surname-only rendering ("Gouiri" -> "ggouiri"). The FT path reads FotMob's
// full name ("Amine Gouiri" -> "agouiri") and looked the posted minute up
// with postedGoalKey — exact pk only, so the lookup missed and the FT fell
// back to the feed minute 28', contradicting the page's own post. The fix:
// applyPostedMinutes now falls back to a surname match on the SAME team when
// the exact pk misses, still guarded by the ±2' window + one-to-one
// consumption. The posted minute is the page's single source of truth within
// a match; the FT must not silently diverge from it. (The underlying 28' vs
// 29' source split — FotMob vs the majority — is a minute-convention
// question, not a bot bug; this fix is internal consistency only.)
// Run: node test-audit-e3-pk-join-2026-11-27.mjs
import { fmScorersFrom, postedGoalMinutes, mcGoalIdxAppend, mcGoalKey, applyPostedMinutes, postedGoalKey } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix, limit }) => ({ keys: [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)).slice(0, limit || 1000).map((name) => ({ name })) }),
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ...vars, STATE, _store: store };
}

// ---------- (a) Gouiri audit repro, end to end through the index ----------
// The feed path posted the goal at 29' with the actor's surname-only rendering.
{
  const env = makeEnv();
  const FM_ID = "6112277";
  const key = mcGoalKey(FM_ID, { timeStr: "29", time: 29, isHome: true, player: { name: "Gouiri" } }, "Marseille", "Levski Sofia", null);
  check("Gouiri: feed marker key carries the surname-only pk ggouiri", key === `mcgoal:${FM_ID}:29:مارسيليا:ggouiri`, key); // 2026-11-27 (P2-29): the team component is canonical Arabic now; the pk ggouiri is what this check pins
  await mcGoalIdxAppend(env, key, 86400);
  const pm = await postedGoalMinutes(env, FM_ID);
  check("Gouiri: posted index holds مارسيليا:ggouiri -> [29]", JSON.stringify(pm.get("مارسيليا:ggouiri")) === JSON.stringify(["29"]), JSON.stringify([...pm])); // 2026-11-27 (P2-29): Arabic team component
  // The FT path reads FotMob: full name, feed minute 28', penalty.
  const det = { content: { matchFacts: { events: { events: [
    { type: "Goal", time: 28, timeStr: 28, suffix: "Pen", player: { name: "Amine Gouiri" }, isHome: true, overloadTime: 28 },
  ] } } } };
  const fb = fmScorersFrom(det, { home: "Marseille", away: "Levski Sofia", hs: 1, as: 0 }, pm);
  check("Gouiri: FT reuses the posted 29' (was 28')", fb && fb.blk.includes("29'") && !fb.blk.includes("28'"), String(fb && fb.blk));
  check("Gouiri: penalty marker survives the override", fb && fb.blk.includes("ركلة جزاء"), String(fb && fb.blk));
}

// ---------- (b) reverse direction: posted full-name, feed surname-only ----------
{
  const pm = new Map([["marseille:agouiri", ["29"]]]);
  const goals = [{ team: "Marseille", p: "Gouiri", min: "28" }];
  applyPostedMinutes(goals, pm);
  check("reverse: surname-only feed goal joins the full-name posting (28'->29')", goals[0].min === "29", JSON.stringify(goals));
}

// ---------- (c) different-player same-surname guard ----------
{
  const pm = new Map([["marseille:agouiri", ["29"]]]);
  // Another Gouiri scores at 35' — outside the ±2' window: must NOT steal 29'.
  const goals = [{ team: "Marseille", p: "Karim Gouiri", min: "35" }];
  applyPostedMinutes(goals, pm);
  check("guard: same-surname goal outside ±2' keeps its own minute (35')", goals[0].min === "35", JSON.stringify(goals));
  // Same surname on the OTHER team must not join either.
  const goals2 = [{ team: "Levski Sofia", p: "Amine Gouiri", min: "28" }];
  applyPostedMinutes(goals2, pm);
  check("guard: same surname on the other team keeps its own minute (28')", goals2[0].min === "28", JSON.stringify(goals2));
  // One posted minute, two same-surname feed goals inside the window:
  // the closest (exact) takes it, the other keeps its feed minute.
  const pm2 = new Map([["marseille:agouiri", ["29"]]]);
  const goals3 = [
    { team: "Marseille", p: "Amine Gouiri", min: "28" },
    { team: "Marseille", p: "Karim Gouiri", min: "30" },
  ];
  applyPostedMinutes(goals3, pm2);
  check("guard: one posted minute is consumed once (28'->29', 30' kept)", goals3[0].min === "29" && goals3[1].min === "30", JSON.stringify(goals3));
}

// ---------- (d) ±2' window boundary ----------
{
  const pm = new Map([["marseille:agouiri", ["29"]]]);
  const at31 = [{ team: "Marseille", p: "Gouiri", min: "31" }];
  applyPostedMinutes(at31, pm);
  check("window: 2' away still joins (31'->29')", at31[0].min === "29", JSON.stringify(at31));
  const at32 = [{ team: "Marseille", p: "Gouiri", min: "32" }];
  applyPostedMinutes(at32, pm);
  check("window: 3' away does not join (32' kept)", at32[0].min === "32", JSON.stringify(at32));
}

// ---------- (e) stoppage-time form + unnamed scorers never join ----------
{
  const pm = new Map([["marseille:agouiri", ["90+1"]]]);
  const goals = [{ team: "Marseille", p: "Gouiri", min: "90+2" }];
  applyPostedMinutes(goals, pm);
  check("stoppage: surname join keeps the 90+1' form (never 91')", goals[0].min === "90+1", JSON.stringify(goals));
  const unnamed = [{ team: "Marseille", p: "", min: "45" }];
  applyPostedMinutes(unnamed, new Map([["marseille:?", ["44"]]]));
  check("unnamed scorer never joins", unnamed[0].min === "45", JSON.stringify(unnamed));
  // Unnamed-marker pks (u<score>) in the index must not match a named goal.
  const goals2 = [{ team: "Marseille", p: "Gouiri", min: "28" }];
  applyPostedMinutes(goals2, new Map([["marseille:u0-0", ["29"]]]));
  check("unnamed-marker pk never matches a named goal", goals2[0].min === "28", JSON.stringify(goals2));
}

// ---------- (f) exact-match behaviour unchanged (regression anchor) ----------
{
  check("postedGoalKey canonical (P2-29): full name -> agouiri, surname-only -> ggouiri",
    postedGoalKey("Marseille", "Amine Gouiri") === "مارسيليا:agouiri" &&
    postedGoalKey("Marseille", "Gouiri") === "مارسيليا:ggouiri",
    postedGoalKey("Marseille", "Amine Gouiri") + " / " + postedGoalKey("Marseille", "Gouiri")); // 2026-11-27 (P2-29): postedGoalKey is canonicalised through teamCanon now — the pk (agouiri/ggouiri) is unchanged, only the team component is Arabic. The hand-built Latin maps below still pass: applyPostedMinutes accepts the legacy Latin form for 24h.
  const pm = new Map([["inter:fesposito", ["32", "16"]]]);
  const goals = [
    { team: "Inter", p: "Francesco Pio Esposito", min: "33" },
    { team: "Inter", p: "Francesco Pio Esposito", min: "16" },
  ];
  applyPostedMinutes(goals, pm);
  check("exact: brace still joins its own posted minutes (33'->32', 16' kept)", goals[0].min === "32" && goals[1].min === "16", JSON.stringify(goals));
  // A far posted minute still does not override (fail open, as before).
  const far = [{ team: "Inter", p: "Francesco Pio Esposito", min: "33" }];
  applyPostedMinutes(far, new Map([["inter:fesposito", ["45"]]]));
  check("exact: far posted minute does not override (33' kept)", far[0].min === "33", JSON.stringify(far));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
