// test-fix-g06-g09-f01-2026-12-01.mjs — kahwa-goalbot-g09-F01:
// d1RoundPosted: a KV-read exception while D1 is on must fail CLOSED (skip the
// standings post), even when the D1 read succeeded with no row. On pristine
// main the KV catch only acted `if (d1err)`, so D1-healthy-but-empty + KV-throw
// fell through to `return false` ("round not posted") and the standings table
// posted a second time (29 Nov 2026 duplicate).
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g09-f01-2026-12-01.mjs
import { d1RoundPosted, getGuardBuf, resetGuardBuf } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };

// ---------- Minimal MockD1: only the SQL d1RoundPosted exercises ----------
// d1RoundGet -> d1First (SELECT sig, settled_at FROM round_posts ...)
// guardLog only buffers (never touches D1), so no guard_log SQL is needed.
class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { return this.db.exec(this.sql, this.params); }
  async all() { return this.db.query(this.sql, this.params); }
  async first() { const r = await this.db.query(this.sql, this.params); return (r.results && r.results[0]) || null; }
}
class MockD1 {
  constructor() { this.rounds = new Map(); this.failAll = false; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) { if (this.failAll) throw new Error("D1 simulated failure"); return stmts.map((s) => s.run()); }
  exec(sql) { if (this.failAll) throw new Error("D1 simulated failure"); return { success: true, meta: { changes: 0 }, results: [] }; }
  query(sql, p) {
    if (this.failAll) throw new Error("D1 simulated failure");
    if (/^SELECT sig, settled_at FROM round_posts/.test(sql)) {
      const r = this.rounds.get(p[0] + "|" + p[1] + "|" + p[2] + "|" + p[3]);
      return { success: true, meta: {}, results: r && r.expires_at > p[4] ? [{ sig: r.sig, settled_at: r.settled_at }] : [] };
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

// THE fix pin: D1 healthy-but-empty + KV read throws -> skip (true)
{
  resetGuardBuf();
  const db = new MockD1(), env = d1env(db, { STATE: throwingState() });
  const r = await d1RoundPosted(env, "eng.1", "", 11);
  ok("F01: D1-empty + KV-throw -> true (fail closed, skip the table)", r === true, String(r));
  ok("F01: d1_read_fail guard-logged", getGuardBuf().some((l) => l.what === "d1_read_fail" && String(l.text || "").includes("skipped=1")), JSON.stringify(getGuardBuf().map((l) => l.what)));
}
// Controls (must not change vs pristine)
{
  resetGuardBuf();
  const db = new MockD1();
  db.rounds.set("eng.1||11|round", { sig: "s", settled_at: 1, expires_at: Date.now() + 3600e3 });
  const env = d1env(db, { STATE: throwingState() });
  ok("F01 control: D1 row present -> true even with KV down", (await d1RoundPosted(env, "eng.1", "", 11)) === true);
}
{
  const db = new MockD1(), { s } = mapState();
  const env = d1env(db, { STATE: s });
  ok("F01 control: D1-empty + KV-empty -> false (round not posted)", (await d1RoundPosted(env, "eng.1", "", 11)) === false);
}
{
  const db = new MockD1(), { s } = mapState({ "st:round:eng.1:11": "1" });
  const env = d1env(db, { STATE: s });
  ok("F01 control: D1-empty + KV mirror present -> true", (await d1RoundPosted(env, "eng.1", "", 11)) === true);
}
{
  // No STATE binding at all: no KV mirror can exist, so still "not posted"
  // (test-d1-primary §11 pins this shape).
  const db = new MockD1();
  const env = d1env(db);
  ok("F01 control: no STATE binding -> false (nothing hidden to be unknown about)", (await d1RoundPosted(env, "eng.1", "", 11)) === false);
}
{
  // D1-off legacy tail intentionally unchanged: KV throw still reads as not-posted.
  const { s } = mapState();
  const env = { STATE: throwingState() };
  ok("F01 control: D1-off + KV-throw -> false (legacy tail unchanged)", (await d1RoundPosted(env, "eng.1", "", 11)) === false);
}
{
  // Both-fail shape unchanged: D1 throws + KV throws -> true.
  resetGuardBuf();
  const db = new MockD1(); db.failAll = true;
  const env = d1env(db, { STATE: throwingState() });
  ok("F01 control: D1-throw + KV-throw -> true", (await d1RoundPosted(env, "eng.1", "", 11)) === true);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
