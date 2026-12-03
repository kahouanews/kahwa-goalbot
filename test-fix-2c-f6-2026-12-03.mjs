// test-fix-2c-f6-2026-12-03.mjs — Task 2 (fix-2c-designs) F6: endround true ranks (P1).
// Base: kahwa-goalbot main cf005b08. COMPARISON.md §12 test 10.
// Run: node test-fix-2c-f6-2026-12-03.mjs (no live calls; guardLog drained via guardFlush).
import { endroundPayloadFromT2, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const eq = (name, got, want) => ok(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", ...vars, STATE, _store: store };
}
async function drainGuards() {
  const env = makeEnv({});
  await guardFlush(env);
  try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; }
}
const hasGuard = (rows, what) => rows.some((r) => r && r.what === what);

// ==================== Test 10: F6 endround true ranks (rank 4 dropped upstream) ====================
{
  const env = makeEnv({ ENDROUND_RENDER_KEY: "test-key" });
  const C = { lg: "uefa.champions", key: "ucl", ar: "دوري أبطال أوروبا", uefa: 1 };
  // 20 rows as t2Standings would hand them over AFTER the name filter dropped
  // true rank 4: ranks present are 1,2,3,5..20 (19 rows in the array).
  const mkRow = (rank, note) => ({ id: String(100 + rank), en: "Team" + rank, ar: "Team" + rank, logo: "", rank, P: 5, W: 3, D: 1, L: 1, GF: 10, GA: 5, GD: 5, PTS: 10, note });
  const rows20 = [];
  for (let r = 1; r <= 20; r++) {
    if (r === 4) continue; // dropped upstream by the t2Standings name filter
    rows20.push(mkRow(r, r <= 8 ? "Qualifies for round of 16" : r <= 16 ? "Knockout phase playoffs - seeded" : "Eliminated"));
  }
  const T = { n: 5, sig: "s", psig: "p", rows: rows20, form: {} };
  await drainGuards();
  const pl = await endroundPayloadFromT2(env, C, T);
  eq("T10 dropped rank 4: 11 rows posted (not 12, no rank-13 backfill)", pl.rows.length, 11);
  eq("T10 dropped rank 4: ranks are true ranks 1,2,3,5..12",
    JSON.stringify(pl.rows.map((r) => r.rank)), JSON.stringify([1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12]));
  ok("T10 dropped rank 4: no rank 13 pulled into the slice", !pl.rows.some((r) => r.rank === 13), JSON.stringify(pl.rows.map((r) => r.rank)));
  ok("T10 zones use true ranks: R16 band is 1-8", pl.zones.length >= 1 && pl.zones[0].start === 1 && pl.zones[0].end === 8, JSON.stringify(pl.zones));
  ok("T10 zones use true ranks: playoff band is 9-12", pl.zones.length >= 2 && pl.zones[1].start === 9 && pl.zones[1].end === 12, JSON.stringify(pl.zones));
  const rows10 = await drainGuards();
  ok("T10 dropped rank 4: endround_rank_gap logged", hasGuard(rows10, "endround_rank_gap"), JSON.stringify(rows10.map((r) => r.what)));
  // Guard: no drop -> 12 rows, zones unchanged, no gap log.
  const rowsFull = [];
  for (let r = 1; r <= 20; r++) rowsFull.push(mkRow(r, r <= 8 ? "Qualifies for round of 16" : r <= 16 ? "Knockout phase playoffs - seeded" : "Eliminated"));
  await drainGuards();
  const plFull = await endroundPayloadFromT2(env, C, { n: 5, sig: "s", psig: "p", rows: rowsFull, form: {} });
  eq("T10 guard no-drop: 12 rows", plFull.rows.length, 12);
  ok("T10 guard no-drop: zones 1-8 + 9-12", plFull.zones[0].end === 8 && plFull.zones[1].start === 9 && plFull.zones[1].end === 12, JSON.stringify(plFull.zones));
  const rowsFull2 = await drainGuards();
  ok("T10 guard no-drop: no endround_rank_gap log", !hasGuard(rowsFull2, "endround_rank_gap"), JSON.stringify(rowsFull2.map((r) => r.what)));
}


console.log(`\nTOTAL pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
