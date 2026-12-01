// test-fix-g06-g11-f01-2026-12-01.mjs — kahwa-goalbot-g11-F01:
// d1Reconcile's 10-min per-isolate throttle leaves a DO/KV-only fallback
// claim invisible to claimHeld: the D1-only probe returns "not held" until
// the reconciler replays the d1:fb marker into D1, so a mustCoverTick probe
// inside the window re-posts (duplicate). Fix: the D1-on arm also consults
// the d1:fb marker list by direct raw read — the marker is queued BEFORE
// the DO/KV fallback attempt, so a marker for the key proves the fallback
// claim exists even when D1 and the wrapped store both miss it.
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g11-f01-2026-12-01.mjs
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
const mapState = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  const s = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
  s.raw = s; return { s, m };
};
// STATE.get returns null for the claim key but THROWS for the d1:fb list read
// (a raw-KV read failure the wrapped probe cannot see).
const selectiveThrowState = () => {
  const s = {
    get: async (k) => { if (k === "d1:fb") throw new Error("kv list read down"); return null; },
    put: async () => {}, delete: async () => {},
  };
  s.raw = s; return s;
};
const marker = (k) => ({ k, v: "1", exp: Date.now() + 3600e3 });

// THE fix pins
{
  const db = new MockD1(), { s } = mapState({ "d1:fb": JSON.stringify([marker("ev:fb1")]) });
  const env = d1env(db, { STATE: s });
  ok("F01: D1-null + STATE-null + d1:fb marker present -> held", eq(await claimHeld(env, "ev:fb1"), { held: true, unknown: false }), JSON.stringify(await claimHeld(env, "ev:fb1")));
}
{
  const db = new MockD1();
  const env = d1env(db, { STATE: selectiveThrowState() });
  ok("F01: D1-null + STATE-null + d1:fb read throws -> unknown (fail closed)", eq(await claimHeld(env, "ev:fb2"), { held: false, unknown: true }), JSON.stringify(await claimHeld(env, "ev:fb2")));
}
{
  const db = new MockD1(), { s } = mapState({ "d1:fb": "{}" });
  const env = d1env(db, { STATE: s });
  ok("F01: D1-null + STATE-null + d1:fb list is not an array -> unknown", eq(await claimHeld(env, "ev:fb3"), { held: false, unknown: true }), JSON.stringify(await claimHeld(env, "ev:fb3")));
}
// Controls (must not change vs pristine)
{
  const db = new MockD1();
  db.claims.set("ev:d1row", { value: "mustcover", created_at: Date.now(), expires_at: Date.now() + 3600e3 });
  const { s } = mapState({ "d1:fb": JSON.stringify([marker("ev:other")]) });
  const env = d1env(db, { STATE: s });
  ok("F01 control: D1 row present -> held (marker list never consulted)", eq(await claimHeld(env, "ev:d1row"), { held: true, unknown: false }));
}
{
  const db = new MockD1(), { s } = mapState();
  const env = d1env(db, { STATE: s });
  ok("F01 control: D1-null + STATE-null + no marker -> not held", eq(await claimHeld(env, "ev:absent"), { held: false, unknown: false }));
}
{
  const db = new MockD1(), { s } = mapState({ "d1:fb": JSON.stringify([marker("ev:other")]) });
  const env = d1env(db, { STATE: s });
  ok("F01 control: marker for a DIFFERENT key -> not held", eq(await claimHeld(env, "ev:mine"), { held: false, unknown: false }));
}
{
  const db = new MockD1(); db.failAll = true;
  const { s } = mapState({ "d1:fb": JSON.stringify([marker("ev:down")]) });
  const env = d1env(db, { STATE: s });
  ok("F01 control: D1 throws -> unknown (marker list never consulted)", eq(await claimHeld(env, "ev:down"), { held: false, unknown: true }));
}
{
  const { s } = mapState({ "ev:off": "1" });
  const env = { STATE: s };
  ok("F01 control: D1-off + STATE holds key -> held", eq(await claimHeld(env, "ev:off"), { held: true, unknown: false }));
}
{
  const db = new MockD1();
  const env = d1env(db);
  ok("F01 control: D1-null + no STATE binding -> not held", eq(await claimHeld(env, "ev:nobind"), { held: false, unknown: false }));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
