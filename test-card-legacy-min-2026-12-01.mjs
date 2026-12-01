// 2026-12-01 (phase2 go05-F01): legacy cardUrl team names passed no min to
// csz, so the 28px default floor pinned long names wide: a 20-char name at
// 28px renders ~392px against the 330px no-crest budget and spills past the
// score digit. The stats card already passes min 20 (L3643-44 precedent);
// the legacy card now does the same. Behavioural check via exported csz +
// source pins on the two legacy lines.
import { csz, CARD_AR_F } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log("  PASS", name, detail); }
  else { fail++; console.log("  FAIL", name, detail); }
}
const NAME = "النادي الرياضي القسنطيني"; // the 24-char precedent name from the stats-card comment
const NAME18 = "شباب رياضي بلوزداد"; // real club name, 18 chars
console.log("   name lengths:", [...NAME].length, [...NAME18].length);
// An 18-char name, no-crest budget 330, max 64, CARD_AR_F 0.7:
const oldSize = csz(NAME18, 330, 64, CARD_AR_F);          // default min 28
const newSize = csz(NAME18, 330, 64, CARD_AR_F, 20);      // patched min 20
const estW = (s, n) => s * CARD_AR_F * n;
check("old-floor-pins-28", oldSize === 28, `size=${oldSize} est-width=${Math.round(estW(oldSize, [...NAME18].length))}px > 330px budget`);
check("new-floor-shrinks-to-26", newSize === 26, `size=${newSize} est-width=${Math.round(estW(newSize, [...NAME18].length))}px <= 330px budget`);
check("new-width-fits-budget", Math.round(estW(newSize, [...NAME18].length)) <= 330);
// The brief's 20-char class, arithmetically: floor(330/(0.7*20)) = 23px
// (fits ~322px), where the old 28 floor rendered ~392px — past the budget.
check("twenty-char-shrinks-to-23", csz("x".repeat(20), 330, 64, CARD_AR_F, 20) === 23);
check("twenty-char-old-floor-overflows", csz("x".repeat(20), 330, 64, CARD_AR_F) === 28 && Math.round(28 * CARD_AR_F * 20) > 330);
// Crest budget 245: an 18-char name at min 20 -> floor(245/12.6)=19 -> clamped to 20.
check("crest-budget-min-20", csz(NAME18, 245, 56, CARD_AR_F, 20) === 20);
// Short names are untouched by the new floor (max still binds first).
check("short-name-unchanged", csz("وفاق سطيف", 330, 64, CARD_AR_F, 20) === csz("وفاق سطيف", 330, 64, CARD_AR_F));
// Source pins: both legacy lines pass min 20 now.
const src = readFileSync("./worker.js", "utf8");
check("legacy-home-min-20", src.includes("csz(c.home, 245, 56, CARD_AR_F, 20)") && src.includes("csz(c.home, 330, 64, CARD_AR_F, 20)"));
check("legacy-away-min-20", src.includes("csz(c.away, 245, 56, CARD_AR_F, 20)") && src.includes("csz(c.away, 330, 64, CARD_AR_F, 20)"));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
