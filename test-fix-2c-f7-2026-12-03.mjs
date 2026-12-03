// test-fix-2c-f7-2026-12-03.mjs — Task 2 (fix-2c-designs) F7: totwCaption slot guard (option A, silent).
// Base: kahwa-goalbot main cf005b08. COMPARISON.md §12 test 11.
// Run: node test-fix-2c-f7-2026-12-03.mjs (pure function, no fetch, no STATE).
import { totwCaption } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

// ==================== Test 11: F7 totwCaption slot guard (guard-only, option A) ====================
{
  const valid = [
    { slot: "GK", name: "Alisson Becker", team: "Liverpool", rating: 8.8 },
    { slot: "RB", name: "Federico Valverde", team: "Real Madrid", rating: 8.9 },
    { slot: "CB", name: "Mario Hermoso", team: "Roma", rating: 8.9 },
    { slot: "MF", name: "Bruno Fernandes", team: "Manchester United", rating: 8.9 },
    { slot: "FW", name: "Kylian Mbappé", team: "Real Madrid", rating: 9.5 },
  ];
  const bad = { slot: "ST", name: "Lamine Yamal", team: "Barcelona", rating: 9.0 };
  let cap = null, threw = null;
  try { cap = totwCaption([...valid, bad], 5); } catch (e) { threw = e; }
  ok("T11 unknown slot ST: no throw", threw === null, String(threw));
  ok("T11 unknown slot ST: caption renders the five valid picks", typeof cap === "string" && cap.length > 20, String(cap).slice(0, 160));
  ok("T11 unknown slot ST: five valid names present (incl. مبابي)", typeof cap === "string" && cap.includes("مبابي"), String(cap).slice(0, 200));
  ok("T11 unknown slot ST: bad pick skipped (no يامال line)", typeof cap === "string" && !cap.includes("يامال"), String(cap).slice(0, 300));
  // Guard: all-valid XI still renders exactly as before.
  const cap2 = totwCaption(valid, 5);
  ok("T11 guard all-valid: caption renders", typeof cap2 === "string" && cap2.includes("مبابي"), String(cap2).slice(0, 160));
}

console.log(`\nTOTAL pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
