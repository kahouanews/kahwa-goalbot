// test-fix-g06-g11-f05-2026-12-01.mjs — kahwa-goalbot-g11-F05 (misreport, C):
// d1Reconcile's final guardLog was unguarded and its "reconciled N" counted
// list.length — including entries skipped as expired (dropped, never
// replayed). Fix: guard the final log, and report the number actually
// replayed (entries passing the expiry filter).
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g11-f05-2026-12-01.mjs
import { d1Reconcile, wrapState, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };

class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { this.db.recorded.push([this.sql, this.params]); return { success: true, meta: { changes: 1 } }; }
  async first() { return { one: 1 }; }
  async all() { return { success: true, results: [] }; }
}
class MockD1 {
  constructor() { this.recorded = []; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) { for (const s of stmts) await s.run(); return stmts.map(() => ({ success: true })); }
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
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w = wrapState({ STATE, QUOTA: { idFromName: (_n) => "page", get: (_id) => ({ fetch: async () => ({ json: async () => ({ ok: true }) }) }) } });
  await guardFlush(w);
  const lines = JSON.parse((await w.STATE.get("guard:log")) || "[]");
  return lines.map((l) => l.what + "::" + l.text);
};

// THE fix pins: 2 live + 1 expired markers -> replayed = 2 (not 3).
// NOTE: D1_FB_CHECK_AT / D1_FB_DIRTY are module-level per process, so this
// block runs FIRST (a fresh process always passes the throttle check once).
{
  const db = new MockD1(), { s } = fakeState();
  const env = { DB: db, D1_PRIMARY: "true", STATE: s };
  const now = Date.now();
  await s.put("d1:fb", JSON.stringify([
    { k: "ev:live1", v: "1", exp: now + 3600e3 },
    { k: "ev:live2", v: "1", exp: now + 3600e3 },
    { k: "ev:expired", v: "1", exp: now - 1000 },
  ]));
  const n = await d1Reconcile(env);
  ok("F05: d1Reconcile returns the actually-replayed count (2, not 3)", n === 2, String(n));
  const gl = await readGuardLog();
  const rec = gl.filter((l) => l.startsWith("d1_recovered::"));
  ok("F05: d1_recovered line reports 2 reconciled", rec.length === 1 && rec[0].includes("reconciled 2 KV-fallback markers"), JSON.stringify(rec));
  const sqls = db.recorded.map(([sql, params]) => sql + " :: " + JSON.stringify(params));
  ok("F05: live markers replayed into claims (INSERTs present)", sqls.some((x) => x.includes("INSERT OR IGNORE INTO claims") && x.includes("ev:live1")) && sqls.some((x) => x.includes("INSERT OR IGNORE INTO claims") && x.includes("ev:live2")), JSON.stringify(sqls));
  ok("F05: expired marker never replayed (no INSERT for it)", !sqls.some((x) => x.includes("ev:expired")), JSON.stringify(sqls));
}
// Control: D1-off -> 0 (independent of the throttle state: D1-off returns
// before the throttle check).
{
  const db = new MockD1(), { s } = fakeState();
  const env = { DB: db, D1_PRIMARY: "false", STATE: s };
  await s.put("d1:fb", JSON.stringify([{ k: "ev:x", v: "1", exp: Date.now() + 3600e3 }]));
  const n = await d1Reconcile(env);
  ok("F05 control: D1-off -> 0", n === 0, String(n));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
