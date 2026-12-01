// test-fix-g06-g09-f02-2026-12-01.mjs — kahwa-goalbot-g09-F02:
// d1ClaimGetAny: D1-on + D1 returns null + KV read throws must THROW
// (d1_store_unreachable) like the both-fail case, not return null ("never
// claimed"). A claim can live KV-only: claimOnce's D1-error path queues the
// d1:fb marker and falls through to the DO -> raw-KV put with no D1 row until
// the reconciler replays it — so in that window null re-posts / re-corrects.
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g09-f02-2026-12-01.mjs
import { d1ClaimGetAny } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };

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
const threw = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

// THE fix pin: D1-null + KV-throw -> throws d1_store_unreachable
{
  const db = new MockD1(), env = d1env(db, { STATE: throwingState() });
  const e = await threw(() => d1ClaimGetAny(env, "ev:fixpin"));
  ok("F02: D1-null + KV-throw -> throws d1_store_unreachable", !!e && /d1_store_unreachable/.test(String(e && e.message)), String(e && e.message));
}
// Controls (must not change vs pristine)
{
  const db = new MockD1(); db.failAll = true;
  const env = d1env(db, { STATE: throwingState() });
  const e = await threw(() => d1ClaimGetAny(env, "ev:bothdown"));
  ok("F02 control: D1-throw + KV-throw -> throws", !!e && /d1_store_unreachable/.test(String(e && e.message)), String(e && e.message));
}
{
  const db = new MockD1(); db.failAll = true;
  const { s } = mapState({ "ev:kvonly": "mustcover" });
  const env = d1env(db, { STATE: s });
  ok("F02 control: D1-throw + KV value -> KV value returned", (await d1ClaimGetAny(env, "ev:kvonly")) === "mustcover");
}
{
  const db = new MockD1();
  db.claims.set("ev:d1row", { value: "mustcover", created_at: Date.now(), expires_at: Date.now() + 3600e3 });
  const env = d1env(db, { STATE: throwingState() });
  ok("F02 control: D1 row present -> D1 value returned (KV never consulted)", (await d1ClaimGetAny(env, "ev:d1row")) === "mustcover");
}
{
  const db = new MockD1(), { s } = mapState();
  const env = d1env(db, { STATE: s });
  ok("F02 control: D1-null + KV-null -> null", (await d1ClaimGetAny(env, "ev:absent")) === null);
}
{
  const { s } = mapState();
  const env = { STATE: throwingState() };
  ok("F02 control: D1-off + KV-throw -> null (fail-open preserved)", (await d1ClaimGetAny(env, "ev:off")) === null);
}
{
  // Malformed env, no STATE binding at all: D1-null + missing binding -> null
  // (a bare TypeError from a missing binding is not a store outage).
  const db = new MockD1();
  const env = d1env(db);
  ok("F02 control: D1-null + no STATE binding -> null", (await d1ClaimGetAny(env, "ev:nobind")) === null);
}
{
  // Malformed env, no STATE binding, D1 throws -> still throws (pristine shape).
  const db = new MockD1(); db.failAll = true;
  const env = d1env(db);
  const e = await threw(() => d1ClaimGetAny(env, "ev:nobind2"));
  ok("F02 control: D1-throw + no STATE binding -> throws", !!e && /d1_store_unreachable/.test(String(e && e.message)), String(e && e.message));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
