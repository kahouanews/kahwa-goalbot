// test-fix-everything-g10-g34-F02-2026-12-01.mjs — cardUrl renders no score digits for scoreless kinds.
// Brief: kahwa-goalbot-g34-F02.md. Base: goalbot main 911a0d54.
// Legacy cardUrl rendered String(c.hs)/String(c.as) unconditionally for any non-"ko"
// type, so POTW/TOTW cards (no hs/as) carried the literal text "undefined" as 120px
// gold digits. A kind with no scoreline must render no score digits.
// Run: node test-fix-everything-g10-g34-F02-2026-12-01.mjs
import { cardUrl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };

// POTW card shape (live L4927): no hs/as, no home/away.
const potw = cardUrl("potw", { name: "Lamine Yamal", club: "Barcelona", round: "round 1" });
check("POTW card has no 'undefined' text", !dec(potw).includes("undefined"), dec(potw).slice(0, 300));
// TOTW card shape (live L5008): no hs/as, no home/away.
const totw = cardUrl("totw", { xi: [], round: "round 1" });
check("TOTW card has no 'undefined' text", !dec(totw).includes("undefined"), dec(totw).slice(0, 300));
// No 120px gold score digits on a scoreless card.
check("POTW card has no 120px gold digit layer", !dec(potw).includes("google_120_700"), dec(potw).slice(0, 300));

// Controls: scored cards still render their digits, including 0-0.
const ft = cardUrl("ft", { home: "Real Madrid", away: "Barcelona", hs: 2, as: 1, lg: "La Liga" });
check("FT 2-1 still renders score digits", dec(ft).includes("google_120_700:2,") && dec(ft).includes("google_120_700:1,"), dec(ft).slice(0, 400));
const nil = cardUrl("ft", { home: "Real Madrid", away: "Barcelona", hs: 0, as: 0, lg: "La Liga" });
check("FT 0-0 still renders zero digits (0 is a score, not absent)", dec(nil).includes("google_120_700:0,"), dec(nil).slice(0, 400));
const ko = cardUrl("ko", { home: "Real Madrid", away: "Barcelona", lg: "La Liga", dt: "1 Dec" });
check("KO card still renders no score digits", !dec(ko).includes("google_120_700"), dec(ko).slice(0, 300));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
