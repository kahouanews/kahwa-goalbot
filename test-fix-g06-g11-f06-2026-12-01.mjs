// test-fix-g06-g11-f06-2026-12-01.mjs — kahwa-goalbot-g11-F06:
// d1Reconcile cleared by KEY: a same-key replacement landing between the
// list read and the clear was replayed STALE and the NEW marker deleted —
// the new value was lost (never replayed, no longer queued). Fix: the
// clear is key-version-aware when the reconciler passes the replayed
// entries as a snapshot — an entry is removed only when its stored
// (k, v, exp) triple still matches the snapshot.
// The D1 batch is gated on a deferred, so the replacement lands
// deterministically between the read and the clear.
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g11-f06-2026-12-01.mjs
import { d1Reconcile, d1FbAdd, d1FbList, d1FbClear } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { this.db.recorded.push([this.sql, this.params]); return { success: true, meta: { changes: 1 } }; }
  async first() { return { one: 1 }; }
  async all() { return { success: true, results: [] }; }
}
class MockD1 {
  constructor() { this.recorded = []; this.gateResolve = null; this.gated = false; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    if (!this.gated) { this.gated = true; await new Promise((res) => { this.gateResolve = res; }); }
    for (const s of stmts) await s.run();
    return stmts.map(() => ({ success: true }));
  }
}
function fakeState() {
  const m = new Map();
  const s = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
  s.raw = s; return { s, m };
}
const claimsInserts = (db) => db.recorded.filter(([sql]) => sql.includes("INSERT OR IGNORE INTO claims")).map(([, params]) => ({ k: params[0], v: params[1] }));

// THE fix pins (must run FIRST in this process: the reconcile throttle is
// module-level, so the first call always passes it once).
{
  const db = new MockD1(), { s } = fakeState();
  const env = { DB: db, D1_PRIMARY: "true", STATE: s };
  const now = Date.now();
  await s.put("d1:fb", JSON.stringify([{ k: "ev:x", v: "v1", exp: now + 3600e3 }]));
  const p = d1Reconcile(env);
  // Wait until the reconcile is gated inside its D1 batch (read done, clear
  // not yet run), then land the same-key replacement.
  for (let i = 0; i < 100 && !db.gated; i++) await sleep(50);
  ok("F06: reconcile reached the gated batch (read done, clear pending)", db.gated);
  await s.put("d1:fb", JSON.stringify([{ k: "ev:x", v: "v2", exp: now + 7200e3 }]));
  if (db.gateResolve) db.gateResolve();
  const n = await p;
  ok("F06: first reconcile replayed the snapshot value (v1, stale-but-read)", n === 1 && claimsInserts(db).some((r) => r.k === "ev:x" && r.v === "v1"), `n=${n} inserts=${JSON.stringify(claimsInserts(db))}`);
  const after = await d1FbList(env);
  ok("F06: same-key replacement SURVIVES the clear (v2 still queued)", after.length === 1 && after[0].k === "ev:x" && after[0].v === "v2", JSON.stringify(after));
  // Second reconcile replays the replacement (round/snap INSERT OR REPLACE
  // would apply the new sig; for a claim the INSERT carries v2).
  await d1FbAdd(env, { k: "ev:probe", v: "1", exp: now + 3600e3 }); // sets D1_FB_DIRTY so the throttle is bypassed
  const n2 = await d1Reconcile(env);
  ok("F06: second reconcile replays the replacement (v2)", claimsInserts(db).some((r) => r.k === "ev:x" && r.v === "v2"), `n2=${n2} inserts=${JSON.stringify(claimsInserts(db))}`);
}
// Controls
{
  // Key-only callers are unaffected: d1FbClear(env, [keys]) still removes
  // by key (the shape test-fwave-phantom-claims uses).
  const { s } = fakeState();
  const env = { STATE: s };
  await s.put("d1:fb", JSON.stringify([{ k: "fb:a", v: "1", exp: Date.now() + 3600e3 }, { k: "fb:b", v: "1", exp: Date.now() + 3600e3 }]));
  await d1FbClear(env, ["fb:a"]);
  const list = await d1FbList(env);
  ok("F06 control: key-only d1FbClear (no snapshot) still removes by key", list.length === 1 && list[0].k === "fb:b", JSON.stringify(list.map((e) => e.k)));
}
{
  // A NEW key appended mid-reconcile survives on both versions (P2-R's
  // existing guarantee — the clear only removes wanted keys).
  // (Runs in the same process after the pin block; D1_FB_DIRTY is set by
  // queueing a seed marker first, so the throttle is bypassed.)
  const db = new MockD1(), { s } = fakeState();
  const env = { DB: db, D1_PRIMARY: "true", STATE: s };
  const now = Date.now();
  await s.put("d1:fb", JSON.stringify([{ k: "ev:old", v: "1", exp: now + 3600e3 }]));
  await d1FbAdd(env, { k: "ev:seed", v: "1", exp: now + 3600e3 }); // sets D1_FB_DIRTY; list is now [ev:old, ev:seed]
  const p = d1Reconcile(env);
  for (let i = 0; i < 100 && !db.gated; i++) await sleep(50);
  ok("F06 control: reconcile reached the gated batch", db.gated);
  await s.put("d1:fb", JSON.stringify([{ k: "ev:old", v: "1", exp: now + 3600e3 }, { k: "ev:seed", v: "1", exp: now + 3600e3 }, { k: "ev:new", v: "1", exp: now + 3600e3 }]));
  if (db.gateResolve) db.gateResolve();
  await p;
  const list = await d1FbList(env);
  ok("F06 control: a NEW key appended mid-reconcile survives (P2-R guarantee)", list.length === 1 && list[0].k === "ev:new", JSON.stringify(list.map((e) => e.k)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
