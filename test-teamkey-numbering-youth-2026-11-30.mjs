// test-teamkey-numbering-youth-2026-11-30.mjs — gL1-R1 (per-file fix wave, 30 Nov 2026).
// teamKey() L84-96, live main 775b0897/eb7ff1b (worker.js 14,564 lines, L1-110
// byte-identical across both heads). Two defects, both proven live with node
// harnesses on verbatim live code before the fix:
//   F1 — the "N." numbering-prefix strip (Bayern–Köln incident, 2026-11-20)
//        only fired for "1. FC Köln" (digit + dot + SPACE). "1.FC Köln"
//        (no space), "1 FC Köln" (no dot) and " 1. FC Köln" (leading space,
//        via direct teamKey callers — teamLookup trims, bigTeam does not)
//        kept the "1" in the key ("1 koln"), missed TEAMS_N, and fell
//        through to Wikipedia/Gemini/transliteration instead of the verified
//        dict — a wrong-name risk under the fateful "never a wrong team
//        name" rule. Fix: trim + accept digit + dot-or-space, keep the
//        single-digit guard (1860 Munich, 12. FC ... untouched) and require
//        more than one token (bare "1" keeps key "1").
//   F2 — "U-21" / "U 21" spellings split into "u","21" tokens, so the youth
//        filter never saw "u21": teamKey("Real Madrid U-21") gave
//        {k:"real madrid u 21", youth:""} — dict miss (teamLookup null) and
//        a different teamCanon key than "Real Madrid U21" ("ريال مدريد تحت
//        21 سنة"), splitting dedupe keys for the same youth side. Fix:
//        rejoin a standalone "u" + recognised youth age (15-23) into one
//        "uNN" token before the youth filter. Gating outcome unchanged
//        (bigTeam stays false for youth sides on every spelling).
// Run: node test-teamkey-numbering-youth-2026-11-30.mjs  (exit 1 on any FAIL)
import { teamKey, teamLookup, teamCanon, bigTeam, tr } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), "got: " + JSON.stringify(got) + " want: " + JSON.stringify(want));

// ---------- F1 — numbering prefix, all spellings collapse to the dict key ----------
eq("F1 teamKey 1.FC Köln (no space)", teamKey("1.FC Köln").k, "koln");
eq("F1 teamKey 1. FC Köln (dot+space)", teamKey("1. FC Köln").k, "koln");
eq("F1 teamKey ' 1. FC Köln' (leading space)", teamKey(" 1. FC Köln").k, "koln");
eq("F1 teamKey 1 FC Köln (no dot)", teamKey("1 FC Köln").k, "koln");
eq("F1 teamKey 1.FSV Mainz 05 (no space)", teamKey("1.FSV Mainz 05").k, "mainz 05");
eq("F1 teamKey 1. FSV Mainz 05", teamKey("1. FSV Mainz 05").k, "mainz 05");
eq("F1 teamLookup 1.FC Köln hits dict", teamLookup("1.FC Köln"), "كولن");
eq("F1 teamLookup 1.FSV Mainz 05 hits dict", teamLookup("1.FSV Mainz 05"), "ماينز");
eq("F1 tr 1.FC Köln renders dict Arabic", tr("1.FC Köln"), "كولن");
eq("F1 teamCanon 1.FC Köln == 1. FC Köln", teamCanon("1.FC Köln"), teamCanon("1. FC Köln"));
ok("F1 bigTeam 1.FC Köln still false (not a BIG club)", bigTeam("1.FC Köln") === false);

// ---------- F1 — guards: multi-digit / bare "1" untouched ----------
eq("F1 pin teamKey 1860 Munich untouched", teamKey("1860 Munich").k, "1860 munich");
eq("F1 pin teamKey 12. FC X keeps 12", teamKey("12. FC X").k, "12 x");
eq("F1 pin teamKey bare 1 keeps key", teamKey("1").k, "1");

// ---------- F2 — U-21 / U 21 / U21 are one youth identity ----------
eq("F2 teamKey Real Madrid U-21", teamKey("Real Madrid U-21"), { k: "real madrid", women: false, youth: "21" });
eq("F2 teamKey Real Madrid U 21", teamKey("Real Madrid U 21"), { k: "real madrid", women: false, youth: "21" });
eq("F2 teamKey Real Madrid U21", teamKey("Real Madrid U21"), { k: "real madrid", women: false, youth: "21" });
eq("F2 teamLookup Real Madrid U-21", teamLookup("Real Madrid U-21"), "ريال مدريد تحت 21 سنة");
eq("F2 teamCanon U-21 == U21", teamCanon("Real Madrid U-21"), teamCanon("Real Madrid U21"));
ok("F2 bigTeam Real Madrid U-21 false", bigTeam("Real Madrid U-21") === false);
ok("F2 bigTeam Real Madrid U 21 false", bigTeam("Real Madrid U 21") === false);
ok("F2 bigTeam Arsenal U-21 false", bigTeam("Arsenal U-21") === false);

// ---------- Pins — neighbouring behaviour unchanged ----------
eq("pin teamKey FC Barcelona", teamKey("FC Barcelona").k, "barcelona");
eq("pin teamKey RB Leipzig", teamKey("RB Leipzig").k, "rb leipzig");
eq("pin teamKey Sporting CP", teamKey("Sporting CP").k, "sporting");
eq("pin teamKey Arsenal W women", teamKey("Arsenal W"), { k: "arsenal", women: true, youth: "" });
eq("pin teamKey St. Pauli", teamKey("St. Pauli").k, "saint pauli");
eq("pin teamKey Newcastle United", teamKey("Newcastle United").k, "newcastle united");
ok("pin bigTeam RB Leipzig true", bigTeam("RB Leipzig") === true);
ok("pin bigTeam Newcastle United true", bigTeam("Newcastle United") === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
