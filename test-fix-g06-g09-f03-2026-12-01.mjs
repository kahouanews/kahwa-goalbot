// test-fix-g06-g09-f03-2026-12-01.mjs — kahwa-goalbot-g09-F03:
// claimHeld (D1 on) must also probe the wrapped store when the D1 read
// returns null: a D1-outage fallback claim lives in DO/raw KV with no D1 row
// until the reconciler replays it, and the old D1-only probe read it as
// "not held", so every caller re-posted (duplicate goal / FT / red).
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g09-f03-2026-12-01.mjs
import { claimHeld } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { return this.db.exec(this.sql, this.params); }
  async all() { return this.db.query(this.sql, this.params); }
  async first() { const r = await this.db.query(this.sql, this.params); return (r.results && r.results[0]) || null; }
}
class MockD1 {
  constructor() { this.claims = new Map(); this.failAll = false; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) { if (this.failAll) throw new Error("D1 simulated failure"); return stmts.map((s) => s.run()); }
  exec(sql) { if (this.failAll) throw new Error("D1 simulated failure"); return { success: true, meta: { changes: 0 }, results: [] }; }
  query(sql, p) {
    if (this.failAll) throw new Error("D1 simulated failure");
    if (/^SELECT value FROM claims/.test(sql)) {
      const e = this.claims.get(p[0]);
      return { success: true, meta: {}, results: e && e.expires_at > p[1] ? [{ value: e.value }] : [] };
    }
    throw new Error("mock: unsupported query: " + sql);
  }
}
const d1env = (db, extra = {}) => ({ DB: db, D1_PRIMARY: "true", ...extra });
const throwingState = () => ({
  get: async () => { throw new Error("kv down"); },
  put: async () => { throw new Error("kv down"); },
  delete: async () => { throw new Error("kv down"); },
});
const mapState = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  const s = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
  s.raw = s; return { s, m };
};

// THE fix pins
{
  const db = new MockD1(), { s } = mapState({ "ev:fallback": "mustcover" });
  const env = d1env(db, { STATE: s });
  ok("F03: D1-null + STATE holds key -> held (fallback claim visible)", eq(await claimHeld(env, "ev:fallback"), { held: true, unknown: false }), JSON.stringify(await claimHeld(env, "ev:fallback")));
}
{
  const db = new MockD1();
  const env = d1env(db, { STATE: throwingState() });
  ok("F03: D1-null + STATE throws -> unknown (fail closed)", eq(await claimHeld(env, "ev:throw"), { held: false, unknown: true }), JSON.stringify(await claimHeld(env, "ev:throw")));
}
// Controls (must not change vs pristine)
{
  const db = new MockD1();
  db.claims.set("ev:d1row", { value: "mustcover", created_at: Date.now(), expires_at: Date.now() + 3600e3 });
  const env = d1env(db, { STATE: throwingState() });
  ok("F03 control: D1 row present -> held (STATE never consulted)", eq(await claimHeld(env, "ev:d1row"), { held: true, unknown: false }));
}
{
  const db = new MockD1(), { s } = mapState();
  const env = d1env(db, { STATE: s });
  ok("F03 control: D1-null + STATE-null -> not held", eq(await claimHeld(env, "ev:absent"), { held: false, unknown: false }));
}
{
  const db = new MockD1(); db.failAll = true;
  const env = d1env(db, { STATE: throwingState() });
  ok("F03 control: D1 throws -> unknown", eq(await claimHeld(env, "ev:down"), { held: false, unknown: true }));
}
{
  const db = new MockD1();
  const env = d1env(db);
  ok("F03 control: D1-null + no STATE binding -> not held", eq(await claimHeld(env, "ev:nobind"), { held: false, unknown: false }));
}
{
  const { s } = mapState({ "ev:off": "1" });
  const env = { STATE: s };
  ok("F03 control: D1-off + STATE holds key -> held", eq(await claimHeld(env, "ev:off"), { held: true, unknown: false }));
}
{
  const env = { STATE: throwingState() };
  ok("F03 control: D1-off + STATE throws -> unknown", eq(await claimHeld(env, "ev:off2"), { held: false, unknown: true }));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
