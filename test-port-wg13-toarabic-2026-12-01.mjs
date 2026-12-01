// test-port-wg13-toarabic-2026-12-01.mjs — Port of kahwa-worker PR #107
// fix wg13-F02 (toArabic dead-branch removal) to kahwa-goalbot.
// Momo's go-ahead 1 Dec 2026 08:48 CET: "كمّل، افتح الـ 8 PRs".
//
// The defect: toArabic has a `if (GOALS_ONLY) return null;` gate
// (GOALS_ONLY is a module const, true since 2026-10-25) with FOUR live
// branches duplicated BELOW it — missed-penalty, HT, FT, KO — that can
// never run. The live branches ABOVE the gate (HT, KO, penalty-missed,
// red card) do the real work; the copies below are dead weight, and the
// HT copy even self-labels "dead branch after GOALS_ONLY, kept in sync".
// The fix deletes the four dead branches and corrects the two stale
// "(was dead code after GOALS_ONLY)" comments on the live branches
// above the gate (they are live: they sit BEFORE the gate).
//
// Run: node test-port-wg13-toarabic-2026-12-01.mjs
import { toArabic } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const taStart = src.indexOf("function toArabic(raw, actor");
const taEnd = src.indexOf("return null; // skip substitutions, yellow cards, lineups, ratings, 2nd half", taStart);
const taBody = src.slice(taStart, taEnd);
const GATE = "if (GOALS_ONLY) return null;";
const gateIdx = taBody.indexOf(GATE);
const afterGate = gateIdx >= 0 ? taBody.slice(gateIdx + GATE.length) : null;

// ---------- (a) source pins: the dead branches are gone ----------
// These MUST fail on pristine main (the dead branches are still there)
// and pass with the fix.
console.log("== (a) dead branches gone after the GOALS_ONLY gate ==");
check("a1 GOALS_ONLY gate found in toArabic", gateIdx >= 0);
check("a2 no missed-penalty branch after the gate", afterGate !== null && !/missed penalty|penalty missed|penalty saved/i.test(afterGate), JSON.stringify((afterGate || "").slice(0, 200)));
check("a3 no HALFTIME branch after the gate", afterGate !== null && !afterGate.includes("⏸️ HALFTIME"), JSON.stringify((afterGate || "").slice(0, 200)));
check("a4 no FULLTIME branch after the gate", afterGate !== null && !afterGate.includes("🏁 FULLTIME"), JSON.stringify((afterGate || "").slice(0, 200)));
check("a5 no KICKOFF branch after the gate", afterGate !== null && !afterGate.includes("⚽ KICKOFF"), JSON.stringify((afterGate || "").slice(0, 200)));
check("a6 no '(was dead code after GOALS_ONLY)' comment left in toArabic", !taBody.includes("(was dead code after GOALS_ONLY)"));
check("a7 no 'dead branch after GOALS_ONLY' comment left in toArabic", !taBody.includes("dead branch after GOALS_ONLY"));
const liveNotes = (taBody.match(/\(live branch: before the GOALS_ONLY gate\)/g) || []).length;
check("a8 both live-branch comments say '(live branch: before the GOALS_ONLY gate)' (HT + red card)", liveNotes === 2, "found " + liveNotes);

// ---------- (b) live branches still render (same shapes as the existing toArabic tests) ----------
console.log("== (b) live branches still render ==");
const ht = toArabic("⏸️ HALFTIME. Paris Saint-Germain 2–0 Marseille. Ligue 1", "mustcover");
check("b1 HT renders", typeof ht === "string" && ht.includes("نهاية الشوط الأول"), JSON.stringify(ht));
const ko = toArabic("⚽ KICKOFF — Paris Saint-Germain 0–0 Marseille. Ligue 1", "mustcover");
check("b2 KO renders", typeof ko === "string" && ko.includes("انطلاق المباراة"), JSON.stringify(ko));
const pen = toArabic("PENALTY MISSED! 67' — Omar Marmoush's penalty is missed for Egypt. Egypt 0–0 Morocco. Friendlies", "mustcover");
check("b3 penalty-missed renders", typeof pen === "string" && pen.includes("ضربة جزاء ضائعة"), JSON.stringify(pen));
const red = toArabic("🟥 Red Card 51' — Achraf Hakimi (Paris Saint-Germain). Paris Saint-Germain 1–0 Marseille. Ligue 1", "mustcover");
check("b4 red card renders", typeof red === "string" && red.includes("بطاقة حمراء"), JSON.stringify(red));

// ---------- (c) non-goal events still return null ----------
console.log("== (c) non-goal events still return null ==");
check("c1 substitution returns null", toArabic("Substitution 60' — Bradley Barcola for Ousmane Dembélé. Paris Saint-Germain 2–0 Marseille. Ligue 1", "mustcover") === null);
check("c2 yellow card returns null", toArabic("🟨 Yellow Card 30' — Achraf Hakimi (Paris Saint-Germain). Paris Saint-Germain 2–0 Marseille. Ligue 1", "mustcover") === null);

console.log(`\nport-wg13-toarabic: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
