// test-fix-everything-r3-wg03-f02.mjs — wg03-F02: PLAYERS_AR value conflicts.
// Press-verified 1 Dec 2026 (Kooora, Al-Ahram, Reuters, Al Jazeera, Asharq,
// Arriyadiyah): Esposito (both brothers) is إسبوزيتو (ز) — goalbot carried
// the إسبوسيتو (س) misspelling; Samú Costa is the press mononym سامو كوستا
// and Himad Abdelli is حيماد عبدلي (both already correct in goalbot, guarded).
// Run: node test-fix-everything-r3-wg03-f02.mjs (exit 0 = all pass)
import { playerLookup } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

check("Sebastiano Esposito uses press-correct ز", playerLookup("Sebastiano Esposito") === "سيباستيانو إسبوزيتو", JSON.stringify(playerLookup("Sebastiano Esposito")));
check("Pio Esposito uses press-correct ز", playerLookup("Pio Esposito") === "بيو إسبوزيتو", JSON.stringify(playerLookup("Pio Esposito")));
check("Samu Costa uses the press mononym", playerLookup("Samú Costa") === "سامو كوستا", JSON.stringify(playerLookup("Samú Costa")));
check("Himad Abdelli uses the press spelling", playerLookup("Himad Abdelli") === "حيماد عبدلي", JSON.stringify(playerLookup("Himad Abdelli")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
