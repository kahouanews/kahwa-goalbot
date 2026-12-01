// test-fix-everything-slice14-wg01-f01.mjs — wg01-F01: duplicate keys in TEAMS
// (one conflicting: PSV — already fixed on goalbot main, single PSV).
// Object literals silently let the later duplicate win. Fix: drop the FIRST
// occurrence of each same-value duplicate (the fork PR #200 convention);
// PSV keeps its single live value, matching kahwa-goalbot main.
// Ported from the kahwa-worker fork PR #200 test (goalbot-worker.js -> worker.js;
// 170 entries there -> 192 here: goalbot's TEAMS literal has 198 pairs / 192 unique).
// Run: node test-fix-everything-slice14-wg01-f01.mjs (exit 0 = all pass)
import { readFileSync } from "node:fs";
import { teamLookup } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const start = src.indexOf("const TEAMS = {");
const end = src.indexOf("};", start);
const lit = src.slice(src.indexOf("{", start), end + 1);
const pairs = [...lit.matchAll(/"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => [m[1], m[2]]);
const keys = pairs.map(([k]) => k);

check("TEAMS has no duplicate keys", new Set(keys).size === keys.length, `raw=${pairs.length} unique=${new Set(keys).size}`);
check("TEAMS still has 192 entries", pairs.length === 192, `got ${pairs.length}`);
check("PSV renders the canonical name", teamLookup("PSV") === "بي إس في آيندهوفن", JSON.stringify(teamLookup("PSV")));
check("PSV and PSV Eindhoven agree", teamLookup("PSV") === teamLookup("PSV Eindhoven"), `${teamLookup("PSV")} vs ${teamLookup("PSV Eindhoven")}`);
for (const k of ["Algeria", "ASO Chlef", "Olympique Akbou", "USM Khenchela", "NC Magra", "MC El Bayadh"]) {
  check(`same-value dup ${k} still resolves`, typeof teamLookup(k) === "string" && teamLookup(k).length > 0, JSON.stringify(teamLookup(k)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
