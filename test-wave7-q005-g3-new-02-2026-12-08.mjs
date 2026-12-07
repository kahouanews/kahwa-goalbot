// test-wave7-q005-g3-new-02-2026-12-08.mjs — Wave 7 Round 2 Q-005 (G3-NEW-02):
// the score grid cost one D1 SELECT per cell: countHeldGoalKeys looped
// per-cell claimHeld (-> d1ClaimGet), and hasInMatchPost re-probed the same
// grid cell by cell — 19 sequential D1 SELECTs for a 4-3 HT grid in
// htGoalGate alone (+1 minute-index triples read), 22 in hasInMatchPost
// (1 triples + 19 grid + 2 ev), 42 worst-case in a tick that runs both
// (measured 25 with 2 grid cells held), against the Worker's 50-subrequest
// budget. The prefetch (F6) warmed only the wrapped-store arm.
// Fix (batched D1 read + per-tick sharing)://   1. d1ClaimGetMany — one `SELECT key, value FROM claims WHERE key IN (...)
//      AND expires_at > ?` per chunk of <=20 keys (same chunk size as the
//      write-side d1ClaimMany; a 19-cell grid fits in one batch).
//   2. claimHeldMany — claimHeld for a SET with claimHeld's EXACT per-key
//      semantics (D1 row -> held; D1 null -> wrapped-store probe; still null
//      -> the d1:fb list read ONCE; a D1 read error is unknown for the failed
//      chunk only; D1-off path unchanged, no D1 call). Never throws.
//   3. Per-tick D1 memo on env.__claimHeldBatch (invocation-scoped, same
//      pattern as env.__koSealMemo): hasInMatchPost reuses the D1 rows
//      htGoalGate already probed, re-querying only keys the first call never
//      probed (ev:ht/ev:ft). The wrapped-store + d1:fb arms are re-probed
//      per call (memo-warm), so only the D1 SELECTs are shared.
//   4. countHeldGoalKeys + hasInMatchPost use claimHeldMany; the triples
//      probe (d1PostedTriplesAll) and the fail-closed contracts are
//      unchanged: unknown still counts as NOT held in the gate (bounded by
//      the 8-min cap); any store error still reads as "no prior post" in
//      hasInMatchPost (the caller holds).
// Budget sections (§3/§4) FAIL on unpatched main 019cc02e (19 grid
// SELECTs / 42 worst-case tick statements) and PASS fixed (1 batch / 4
// tick statements, worst case included). Verdict sections pass on both —
// the fix changes the statement count, never a verdict.
// No live network, no remote D1: MockD1 implements prepare/bind/all/first
// in memory + counts D1 statements (one query()/batch() call = one
// statement, matching the D1 cap accounting).
// Run: node test-wave7-q005-g3-new-02-2026-12-08.mjs
import {
  d1ClaimGet, d1ClaimGetMany, claimHeld, claimHeldMany,
  countHeldGoalKeys, htGoalGate, hasInMatchPost, goalEvKey,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, extra === undefined ? "" : ":: " + String(extra)); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- Mock D1: in-memory claims + posted_goals, counts statements ----------
class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { return this.db.exec(this.sql, this.params); }
  async all() { return this.db.query(this.sql, this.params); }
  async first() { const r = await this.db.query(this.sql, this.params); return (r.results && r.results[0]) || null; }
}
class MockD1 {
  constructor() {
    this.claims = new Map(); this.posted = new Map();
    this.calls = 0; this.failAll = false; this.failAtCall = 0;
  }
  withSession() { return this; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    this.calls++;
    if (this.failAll) throw new Error("D1 simulated failure");
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
  exec(sql, p) {
    this.calls++;
    if (this.failAll) throw new Error("D1 simulated failure");
    throw new Error("mock: unsupported exec: " + sql);
  }
  query(sql, p) {
    this.calls++;
    if (this.failAll) throw new Error("D1 simulated failure");
    if (this.failAtCall && this.calls === this.failAtCall) throw new Error("D1 simulated failure at call " + this.calls);
    const out = (results) => ({ success: true, meta: {}, results });
    if (/^SELECT key, value FROM claims WHERE key IN/.test(sql)) {
      const keys = p.slice(0, -1), now = p[p.length - 1];
      return out(keys.filter((k) => { const e = this.claims.get(k); return e && e.expires_at > now; })
        .map((k) => ({ key: k, value: this.claims.get(k).value })));
    }
    if (/^SELECT value FROM claims WHERE key = \?/.test(sql)) {
      const e = this.claims.get(p[0]);
      return out(e && e.expires_at > p[1] ? [{ value: e.value }] : []);
    }
    if (/^SELECT min_raw, team_key, pk FROM posted_goals/.test(sql)) {
      return out([...this.posted.values()].filter((r) => r.fm_id === p[0] && r.expires_at > p[1])
        .map((r) => ({ min_raw: r.min_raw, team_key: r.team_key, pk: r.pk })));
    }
    throw new Error("mock: unsupported query: " + sql);
  }
  seedClaim(k, v = "1", ttlMs = 3600000) { this.claims.set(k, { value: v, expires_at: Date.now() + ttlMs }); }
  seedExpired(k) { this.claims.set(k, { value: "1", expires_at: Date.now() - 1000 }); }
  seedTriple(fmId, min, team, pk) { this.posted.set(fmId + "|" + min + "|" + team + "|" + pk, { fm_id: fmId, min_raw: min, team_key: team, pk, expires_at: Date.now() + 3600000 }); }
}

// ---------- Fake STATE: Map-backed get/put/prefetch/raw, counts reads ----------
function fakeState(map = new Map(), { throwOnGet = false } = {}) {
  let gets = 0, prefetches = 0, fbReads = 0;
  const s = {
    get: async (k) => { gets++; if (throwOnGet) throw new Error("kv down"); if (k === "d1:fb") fbReads++; return map.has(k) ? map.get(k) : null; },
    put: async (k, v) => { map.set(k, String(v)); },
    prefetch: async (keys) => { prefetches++; },
    get counts() { return { gets, prefetches, fbReads }; },
  };
  s.raw = s;
  return s;
}
const mkEnv = (db, state) => ({ DB: db, D1_PRIMARY: "true", STATE: state });
const FM = "1234567";
const gridKeys = (h, a) => {
  const ks = [];
  for (let x = 0; x <= h; x++) for (let y = 0; y <= a; y++) { if (x === 0 && y === 0) continue; ks.push(goalEvKey(FM, x + "-" + y)); }
  return ks;
};

console.log("== Q-005 §1 — d1ClaimGetMany: one batch, same rows, same expiry ==");
{
  const db = new MockD1();
  db.seedClaim("ev:goal:fm1234567:1-0", "actor:12");
  db.seedClaim("ev:goal:fm1234567:2-1", "actor:34");
  db.seedExpired("ev:goal:fm1234567:0-1");
  const m = await d1ClaimGetMany({ DB: db, D1_PRIMARY: "true" }, gridKeys(4, 3));
  ok("batch-19-cells-1-statement", db.calls === 1, "calls=" + db.calls);
  ok("batch-live-rows", m.get("ev:goal:fm1234567:1-0") === "actor:12" && m.get("ev:goal:fm1234567:2-1") === "actor:34", JSON.stringify([...m.keys()]));
  ok("batch-expired-row-absent", !m.has("ev:goal:fm1234567:0-1"));
  ok("batch-missing-absent", !m.has("ev:goal:fm1234567:4-3") && m.size === 2, "size=" + m.size);
}
{
  const db = new MockD1();
  ok("batch-empty-no-query", (await d1ClaimGetMany({ DB: db, D1_PRIMARY: "true" }, [])).size === 0 && db.calls === 0, "calls=" + db.calls);
  const m = await d1ClaimGetMany({ DB: db, D1_PRIMARY: "true" }, gridKeys(9, 5));
  ok("batch-59-cells-3-statements", db.calls === 3, "calls=" + db.calls);
}
{
  const db = new MockD1(); db.failAll = true;
  let threw = false;
  try { await d1ClaimGetMany({ DB: db, D1_PRIMARY: "true" }, gridKeys(4, 3)); } catch { threw = true; }
  ok("batch-throws-on-d1-error", threw);
}

console.log("== Q-005 §2 — claimHeldMany verdicts == per-cell claimHeld (D1 on) ==");
{
  // Mixed store: D1-held (1-0, 2-1), STATE-held (1-1), fb-held (0-1),
  // absent (all others), expired D1 row (3-0, must read NOT held).
  const db = new MockD1();
  db.seedClaim("ev:goal:fm1234567:1-0", "actor:12");
  db.seedClaim("ev:goal:fm1234567:2-1", "actor:34");
  db.seedExpired("ev:goal:fm1234567:3-0");
  const sm = new Map([
    ["ev:goal:fm1234567:1-1", "1"],
    ["d1:fb", JSON.stringify([{ k: "ev:goal:fm1234567:0-1", v: "1", exp: Date.now() + 3600000 }])],
  ]);
  const envA = mkEnv(db, fakeState(sm));
  const envB = mkEnv(db, fakeState(sm));
  const keys = gridKeys(4, 3);
  const perCell = new Map();
  for (const k of keys) perCell.set(k, await claimHeld(envA, k));
  const batched = await claimHeldMany(envB, keys);
  let same = true;
  for (const k of keys) if (!eq(perCell.get(k), batched.get(k))) { same = false; console.log("    MISMATCH", k, JSON.stringify(perCell.get(k)), "vs", JSON.stringify(batched.get(k))); }
  ok("parity-19-cells", same);
  ok("parity-d1-held", batched.get("ev:goal:fm1234567:1-0").held && batched.get("ev:goal:fm1234567:2-1").held);
  ok("parity-state-held", batched.get("ev:goal:fm1234567:1-1").held);
  ok("parity-fb-held", batched.get("ev:goal:fm1234567:0-1").held);
  ok("parity-expired-not-held", batched.get("ev:goal:fm1234567:3-0").held === false && batched.get("ev:goal:fm1234567:3-0").unknown === false);
  ok("parity-absent-not-held", batched.get("ev:goal:fm1234567:4-3").held === false && batched.get("ev:goal:fm1234567:4-3").unknown === false);
}
{
  // fb list read ONCE for the whole grid (was once per cell).
  const db = new MockD1();
  const sm = new Map([["d1:fb", JSON.stringify([{ k: "ev:goal:fm1234567:0-1", v: "1", exp: Date.now() + 3600000 }])]]);
  const st = fakeState(sm);
  await claimHeldMany(mkEnv(db, st), gridKeys(4, 3));
  ok("fb-list-read-once", st.counts.fbReads === 1, "fbReads=" + st.counts.fbReads);
  ok("wrapped-prefetch-once", st.counts.prefetches === 1, "prefetches=" + st.counts.prefetches);
}
{
  // fb list unparseable -> unknown (fail-closed), not held, not "not held".
  const db = new MockD1();
  const st = fakeState(new Map([["d1:fb", "{not json"]]));
  const m = await claimHeldMany(mkEnv(db, st), gridKeys(1, 0));
  ok("fb-unparseable-unknown", m.get("ev:goal:fm1234567:1-0").unknown === true && m.get("ev:goal:fm1234567:1-0").held === false, JSON.stringify(m.get("ev:goal:fm1234567:1-0")));
}
{
  // D1 down: every key unknown (hold), wrapped store NOT probed for them.
  const db = new MockD1(); db.failAll = true;
  const sm = new Map([["ev:goal:fm1234567:1-0", "1"]]);
  const st = fakeState(sm);
  const m = await claimHeldMany(mkEnv(db, st), gridKeys(2, 1));
  ok("d1-down-all-unknown", [...m.values()].every((p) => p.unknown === true && p.held === false), JSON.stringify([...m.values()]));
  ok("d1-down-state-not-probed", st.counts.gets === 0, "gets=" + st.counts.gets);
}
{
  // Partial chunk failure (9-5 grid = 59 cells = 3 chunks; 2nd chunk fails):
  // chunk-1 + chunk-3 verdicts stand, chunk-2 keys are unknown only.
  const db = new MockD1();
  db.seedClaim("ev:goal:fm1234567:1-0", "1"); // chunk 1
  db.seedClaim("ev:goal:fm1234567:9-5", "1"); // chunk 3
  db.failAtCall = 2;
  const m = await claimHeldMany(mkEnv(db, fakeState(new Map())), gridKeys(9, 5));
  ok("partial-chunk1-held", m.get("ev:goal:fm1234567:1-0").held === true);
  ok("partial-chunk3-held", m.get("ev:goal:fm1234567:9-5").held === true);
  const chunk2 = gridKeys(9, 5).slice(20, 40);
  ok("partial-chunk2-unknown", chunk2.every((k) => m.get(k).unknown === true && m.get(k).held === false), chunk2.slice(0, 3).map((k) => JSON.stringify(m.get(k))).join(" "));
}
{
  // D1 off: no D1 call, verdicts == per-cell claimHeld.
  const sm = new Map([["ev:goal:fm1234567:2-0", "1"]]);
  const envA = { STATE: fakeState(sm) };
  const envB = { STATE: fakeState(sm) };
  const keys = gridKeys(4, 3);
  const perCell = new Map();
  for (const k of keys) perCell.set(k, await claimHeld(envA, k));
  const batched = await claimHeldMany(envB, keys);
  ok("d1off-parity", keys.every((k) => eq(perCell.get(k), batched.get(k))));
  ok("d1off-state-held", batched.get("ev:goal:fm1234567:2-0").held === true);
  // D1 off + STATE unreadable -> unknown per key.
  const m2 = await claimHeldMany({ STATE: fakeState(new Map(), { throwOnGet: true }) }, keys);
  ok("d1off-kv-throw-unknown", [...m2.values()].every((p) => p.unknown === true));
}

console.log("== Q-005 §3 — countHeldGoalKeys: 4-3 HT in ONE D1 statement ==");
{
  const db = new MockD1();
  db.seedClaim("ev:goal:fm1234567:1-0", "actor:12");
  db.seedClaim("ev:goal:fm1234567:2-1", "actor:34");
  const n = await countHeldGoalKeys(mkEnv(db, fakeState(new Map())), { count: gridKeys(4, 3), warmOnly: [] });
  ok("gate-count-2-held", n === 2, "n=" + n);
  ok("gate-19-cells-1-statement", db.calls === 1, "calls=" + db.calls);
}
{
  const db = new MockD1();
  const n = await countHeldGoalKeys(mkEnv(db, fakeState(new Map())), { count: gridKeys(9, 5), warmOnly: [] });
  ok("gate-59-cells-3-statements", n === 0 && db.calls === 3, "calls=" + db.calls);
}
{
  // Non-goalEvKey member is excluded from the count (G3-NEW-01 invariant kept).
  const db = new MockD1();
  db.seedClaim("ev:goal:fm1234567:1-0", "1");
  const n = await countHeldGoalKeys(mkEnv(db, fakeState(new Map())), { count: [...gridKeys(1, 0), "mcgoalidx:1234567"], warmOnly: [] });
  ok("gate-bad-key-excluded", n === 1, "n=" + n);
}

console.log("== Q-005 §4 — htGoalGate + hasInMatchPost in one tick: 4 D1 statements ==");
{
  const db = new MockD1();
  db.seedClaim("ev:goal:fm1234567:1-0", "actor:12");
  db.seedClaim("ev:goal:fm1234567:2-1", "actor:34");
  const env = mkEnv(db, fakeState(new Map()));
  const gate = await htGoalGate(env, FM, "4-3", 0, true);
  ok("tick-gate-holds (2 of 7 held, age 0)", gate.hold === true && gate.released === false, JSON.stringify(gate));
  ok("tick-gate-2-statements (1 batch + 1 minute-index triples read)", db.calls === 2, "calls=" + db.calls);
  const sealed = await hasInMatchPost(env, FM, 4, 3);
  ok("tick-seal-true (grid key held)", sealed === true);
  ok("tick-both-functions-4-statements", db.calls === 4, "calls=" + db.calls + " (gate 2 + seal triples 1 + ev-keys 1; grid overlap 0 extra)");
}
{
  // Worst case (nothing held anywhere): gate 2 + seal 2 = 4 — the memo
  // shares even the ABSENT grid rows, so the second probe still costs
  // only its triples read + the 2 ev keys (unpatched worst case: 42).
  const db = new MockD1();
  const env = mkEnv(db, fakeState(new Map()));
  const g = await htGoalGate(env, FM, "4-3", 0, true);
  const sealed = await hasInMatchPost(env, FM, 4, 3);
  ok("tick-worst-case-4-statements", g.hold === true && sealed === false && db.calls === 4, "calls=" + db.calls);
}
{
  // hasInMatchPost alone (fresh env): 1 triples + 2 batches (21 keys).
  const db = new MockD1();
  db.seedClaim("ev:ht:fm1234567", "1");
  const sealed = await hasInMatchPost(mkEnv(db, fakeState(new Map())), FM, 4, 3);
  ok("seal-evht-true", sealed === true);
  ok("seal-alone-3-statements", db.calls === 3, "calls=" + db.calls);
}
{
  // Nothing held anywhere -> no seal; triples hit -> seal.
  const db = new MockD1();
  ok("seal-none-false", (await hasInMatchPost(mkEnv(db, fakeState(new Map())), FM, 4, 3)) === false);
  const db2 = new MockD1();
  db2.seedTriple(FM, "12", "home", "pk1");
  ok("seal-triples-true", (await hasInMatchPost(mkEnv(db2, fakeState(new Map())), FM, 4, 3)) === true);
  // D1 down -> "no prior post" (caller holds), never a throw.
  const db3 = new MockD1(); db3.failAll = true;
  ok("seal-d1-down-false", (await hasInMatchPost(mkEnv(db3, fakeState(new Map())), FM, 4, 3)) === false);
}
{
  // htGoalGate release paths, batched probe intact.
  const db = new MockD1();
  for (const k of gridKeys(2, 0)) db.seedClaim(k, "1");
  const env = mkEnv(db, fakeState(new Map()));
  const g1 = await htGoalGate(env, FM, "2-0", 0, true);
  ok("gate-all-held-releases", g1.hold === false && g1.released === false, JSON.stringify(g1));
  const db2 = new MockD1();
  const g2 = await htGoalGate(mkEnv(db2, fakeState(new Map())), FM, "2-0", 9, true);
  ok("gate-age-cap-releases", g2.hold === false && g2.released === true, JSON.stringify(g2));
  const g3 = await htGoalGate(mkEnv(new MockD1(), fakeState(new Map())), FM, "0-0", 0, true);
  ok("gate-0-0-no-probe", g3.hold === false, JSON.stringify(g3));
}

console.log("== Q-005 §5 — source pins: the per-cell loops are gone ==");
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("./worker.js", "utf8");
  ok("pin-count-uses-batched", src.includes("const probed = await claimHeldMany(env, valid);"));
  ok("pin-seal-uses-batched", src.includes("const probed = await claimHeldMany(env, [...scoreGrid, \"ev:ht:fm\" + fmId, \"ev:ft:fm\" + fmId]);"));
  ok("pin-no-per-cell-claimHeld-in-gate", !src.includes("for (const k of valid) { const p = await claimHeld(env, k);"));
  ok("pin-no-per-cell-claimHeld-in-seal", !src.includes("for (const k of scoreGrid) {"));
  ok("pin-batch-sql", src.includes("SELECT key, value FROM claims WHERE key IN ("));
  ok("pin-exports", src.includes("d1ClaimGetMany") && src.includes("claimHeldMany"));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
