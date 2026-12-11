// test-fix-everything-g10-g37-F02-2026-12-01.mjs — ESPN lineup XI groups by position.
// Brief: kahwa-goalbot-g37-F02.md. Base: goalbot main 911a0d54.
// The ESPN path passed athlete.position.abbreviation through raw ("GK/DF/MF/FW"),
// but POSRANK only knows single letters — so every ESPN-path player sorted as ?? 9
// and grouped as ?? 3 ("هجوم"), goalkeeper included. The builder now normalizes
// via ESPN_POS; the renderers then group حراسة / دفاع / وسط / هجوم as documented.
// Run: node test-fix-everything-g10-g37-F02-2026-12-01.mjs
import { ESPN_POS, POSRANK, emeraldLineupLayers, groupedLines } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// (a) the normalization map itself
check("GK -> G", ESPN_POS.GK === "G", JSON.stringify(ESPN_POS));
check("DF -> D", ESPN_POS.DF === "D", JSON.stringify(ESPN_POS));
check("MF -> M", ESPN_POS.MF === "M", JSON.stringify(ESPN_POS));
check("FW -> F", ESPN_POS.FW === "F", JSON.stringify(ESPN_POS));
check("single letters pass through POSRANK unchanged", POSRANK.G === 0 && POSRANK.D === 1 && POSRANK.M === 2 && POSRANK.F === 3);

// (b) the ESPN builder in lineupRun normalizes through ESPN_POS (source pin — the
// builder runs inside the full lineup pipeline, not directly callable here).
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
check("lineupRun builder uses ESPN_POS", src.includes("const pos = ESPN_POS[ab]") && src.includes('pos: pos || "M"'), "builder line not normalized");

// (c) a normalized ESPN-shaped XI groups into 4 groups per side in the emerald card.
const espnXI = ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"]
  .map((pos, i) => ({ n: `لاعب ${i + 1}`, j: i + 1, pos: ESPN_POS[pos] || pos }));
const mkSide = (en, ar) => ({ en, ar, formation: "4-3-3", coach: "مدرب", hcr: null, xi: espnXI });
const layers = emeraldLineupLayers({ lg: "الدوري", home: mkSide("Real Madrid", "ريال مدريد"), away: mkSide("Barcelona", "برشلونة"), date: "2026-12-01" });
const dec = layers.map((l) => { try { return decodeURIComponent(l); } catch { return l; } });
// Group labels render at size 20, not 19: emT's csz floor (min 20) lifts the 19px
// request to 20px. Identify them by their exact text instead of the size.
const labels = dec.map((l) => { const m = /l_text:[^:]+:([^,]+)/.exec(l); return m ? m[1] : ""; }).filter((t) => ["حراسة", "دفاع", "وسط", "هجوم"].includes(t));
const counts = {};
for (const t of labels) counts[t] = (counts[t] || 0) + 1;
check("8 group labels (4 groups x 2 sides)", labels.length === 8, JSON.stringify(labels));
check("each group appears once per side", counts["حراسة"] === 2 && counts["دفاع"] === 2 && counts["وسط"] === 2 && counts["هجوم"] === 2, JSON.stringify(counts));

// (d) the legacy card groups the same way.
const lines = espnXI.map((p) => `${p.j}. ${p.n}`);
const grouped = groupedLines(lines, espnXI);
check("groupedLines emits all 4 group headers", ["حراسة", "دفاع", "وسط", "هجوم"].every((g) => grouped.includes(`— ${g} —`)), grouped.slice(0, 200));
check("goalkeeper is NOT under هجوم", !grouped.startsWith("— هجوم —"), grouped.slice(0, 120));

// (e) un-normalized two-letter codes group as midfield since BL-06 (2026-12-11:
// unknown position defaults to وسط, never هجوم).
const rawXI = ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"].map((pos, i) => ({ n: `لاعب ${i + 1}`, j: i + 1, pos }));
const rawGrouped = groupedLines(lines, rawXI);
check("raw two-letter codes collapse to a single وسط header (BL-06 midfield default)", (rawGrouped.match(/— وسط —/g) || []).length === 1 && !rawGrouped.includes("— هجوم —"), rawGrouped.slice(0, 200));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
