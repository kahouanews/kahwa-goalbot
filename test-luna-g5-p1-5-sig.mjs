// test-luna-g5-p1-5-sig.mjs — Luna N-P1-5: the two-hour settle signature must
// fingerprint ALL rendered rows and ALL displayed fields, not just the top 8
// (rank + points). The old stTableSig was rows.slice(0, 8) of `r:p`, so a
// lower-table correction (rank 9+ points, GD, W/D/L) posted without a fresh
// 2h settle. Any change to any part of the published table must restart the
// settle interval (standingsRun re-snapshots when sig differs).
import { stTableSig } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const row = (r, p, g = 16, W = 10, D = 4, L = 2, GF = 30, GA = 10, note = "") =>
  ({ t: "Team " + r, r, p, g, d: GF - GA, W, D, L, GF, GA, GD: GF - GA, PTS: p, note });
const table = () => Array.from({ length: 16 }, (_, i) => row(i + 1, 40 - i * 2));

check("rnd is still max games played", stTableSig(table()).rnd === 16);
check("identical tables have identical sigs",
  stTableSig(table()).sig === stTableSig(table()).sig);
check("top-8 points change still changes sig",
  stTableSig(table()).sig !== stTableSig(table().map((r) => r.r === 1 ? { ...r, p: r.p + 1 } : r)).sig);
check("N-P1-5: 9th-place points change changes sig (was invisible past row 8)",
  stTableSig(table()).sig !== stTableSig(table().map((r) => r.r === 9 ? { ...r, p: r.p + 1 } : r)).sig);
check("N-P1-5: 16th-place points change changes sig",
  stTableSig(table()).sig !== stTableSig(table().map((r) => r.r === 16 ? { ...r, p: r.p + 3 } : r)).sig);
check("N-P1-5: lower-table GD correction changes sig",
  stTableSig(table()).sig !== stTableSig(table().map((r) => r.r === 12 ? { ...r, GF: r.GF + 1, GA: r.GA, d: r.d + 1, GD: r.GD + 1 } : r)).sig);
check("N-P1-5: lower-table W/D/L correction changes sig",
  stTableSig(table()).sig !== stTableSig(table().map((r) => r.r === 11 ? { ...r, W: r.W + 1, D: r.D - 1 } : r)).sig);
check("N-P1-5: rank swap below the top 8 changes sig",
  stTableSig(table()).sig !== stTableSig(table().map((r) => r.r === 10 ? { ...r, r: 11 } : r.r === 11 ? { ...r, r: 10 } : r)).sig);
check("N-P1-5: games-played change (round advance) changes sig",
  stTableSig(table()).sig !== stTableSig(table().map((r) => ({ ...r, g: 17 }))).sig);
check("N-P1-5: note change changes sig",
  stTableSig(table()).sig !== stTableSig(table().map((r) => r.r === 3 ? { ...r, note: "Qualified" } : r)).sig);
check("row count change changes sig",
  stTableSig(table()).sig !== stTableSig(table().slice(0, 15)).sig);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
