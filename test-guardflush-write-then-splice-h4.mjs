// H-4 (B) guardFlush write-then-splice + throwing timeout (2026-11-30).
// Regression test for Hermes finding H-4, picked design (B) (Fable, trio 2-vs-1):
// guardFlush snapshots GUARD_BUF (slice, never splice-first) and removes lines
// by identity (guardBufRemove) only after d1GuardInsert resolves or putBatched
// returns; kvFlushInner races guardFlush + kc_stats with a local
// withTimeoutOrThrow and records a guard_flush_timeout row on a guard timeout.
// Renamed from Fable's tests/guardflush_write_then_splice_h4.test.js: repo
// convention is top-level test-*.mjs (run_suite2.sh picks up test*.mjs).
//
// Harness (existing test style): fake env.STATE with programmable get /
// putBatched / flushBatched (resolve, reject, or hang on a deferred the test
// controls), a programmable QUOTA DO stub, a minimal DB stub (batch only) for
// the D1 cases, fixed line objects seeded straight into GUARD_BUF via the
// getGuardBuf()/resetGuardBuf() test hooks (no clock pinning needed: no
// assertion depends on a timestamp), real timers for the 5000 ms races
// (same style as test-tick-timeouts-2026-11-28.mjs — a real ~5.1 s wait per
// timeout case). GUARD_BUF / GUARD_OVERFLOW_N / KV_STATS / KV_FLUSH_AT reset
// between cases. 19 asserts, one per spec case; PASS/FAIL lines
// "PASS — name" / "FAIL — name :: detail", exit 1 on any FAIL.
import {
  kvFlush, kvFlushInner, guardFlush, guardLog, resetKvFlushAt,
  getKvLvl, getDoQPct, getGuardBuf, getGuardOverflowN, resetGuardBuf,
  getKvStats, setKvStats, getKvFlushAt, getKvLvlAt, getKvLvlDay,
  getDoQAt, resetKvLevel,
} from "./worker.js";

let fails = 0;
function ok(name, cond, detail = "") {
  if (cond) console.log(`PASS — ${name}`);
  else { fails++; console.log(`FAIL — ${name} :: ${detail}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const never = () => new Promise(() => {});
function deferred() { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return { p, res, rej }; }
const ticks = async (n = 5) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const line = (n) => ({ t: "2026-11-30T03:00:00.000Z", what: "g" + n, issues: ["guard"], text: "line " + n });
const seed = (n) => { const ls = []; for (let i = 1; i <= n; i++) ls.push(line(i)); getGuardBuf().push(...ls); return ls; };
const GOLDEN3 = '[{"t":"2026-11-30T03:00:00.000Z","what":"g1","issues":["guard"],"text":"line 1"},{"t":"2026-11-30T03:00:00.000Z","what":"g2","issues":["guard"],"text":"line 2"},{"t":"2026-11-30T03:00:00.000Z","what":"g3","issues":["guard"],"text":"line 3"}]'; // pre-patch main 8588ac77 golden: get "[]" + putBatched of 3 seeded lines, buffer order preserved (unshift keeps argument order) — verified by running the same 3 lines through pristine 8588ac77 guardFlush

// Fake STATE: Map-backed guard:log + programmable ops + call counters.
function fakeState() {
  const m = new Map();
  const st = {
    m, getCalls: [], putCalls: [], putPayloads: [], flushCalls: 0,
    getImpl: async (k) => (m.has(k) ? m.get(k) : null),
    putImpl: async (k, v) => { m.set(k, String(v)); },
    flushImpl: async () => {},
    get: async (k) => { st.getCalls.push(k); return st.getImpl(k); },
    putBatched: async (k, v) => { st.putCalls.push(k); st.putPayloads.push(String(v)); return st.putImpl(k, v); },
    flushBatched: async () => { st.flushCalls++; return st.flushImpl(); },
  };
  return st;
}
// Fake QUOTA DO stub: fetch programmable per case; counts calls.
function fakeQuota() {
  const q = {
    fetchCalls: [], fetchImpl: async () => ({ json: async () => ({ lvl: 0, day: "", pct: { q: 0 } }) }),
    idFromName: () => "page",
    get: () => ({ fetch: async (...a) => { q.fetchCalls.push(a); return q.fetchImpl(...a); } }),
  };
  return q;
}
// Minimal DB stub: d1Batch prepares each statement first (db.prepare(sql).bind(...params))
// and then calls db.batch(preparedStmts); records inserted guard whats.
function fakeDb() {
  const db = { batchCalls: [], inserted: [], batchImpl: async (stmts) => [] };
  db.prepare = (sql) => { const s = { sql, params: [], bind(...p) { s.params = p; return s; } }; return s; };
  db.batch = async (stmts) => {
    db.batchCalls.push(stmts);
    for (const s of stmts) if (s && s.params && s.params[1] !== undefined) db.inserted.push(s.params[1]);
    return db.batchImpl(stmts);
  };
  return db;
}
function resetAll() { resetGuardBuf(); resetKvFlushAt(); setKvStats({}); resetKvLevel(); }
const noD1 = (st, q) => ({ STATE: st, QUOTA: q });
const d1Env = (st, q, db) => ({ STATE: st, QUOTA: q, DB: db, D1_PRIMARY: "true" });

// ---------- 1+2. Hang keeps the batch; the timeout is visible ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota();
  st.putImpl = () => never(); // putBatched hangs forever
  const ls = seed(3);
  const g0 = st.getCalls.length, p0 = st.putCalls.length, f0 = q.fetchCalls.length;
  const t0 = Date.now();
  await kvFlushInner(noD1(st, q)); // ~5 s race releases it
  const ms = Date.now() - t0;
  ok("1. hang keeps the batch: 3 lines survive a 5 s putBatched hang",
    ms >= 4500 && getGuardBuf().slice(0, 3).every((l, i) => l === ls[i]),
    `ms=${ms} buf=${JSON.stringify(getGuardBuf().map((l) => l.what))}`);
  const timeoutRows = getGuardBuf().filter((l) => l.what === "guard_flush_timeout");
  ok("2. timeout is visible: exactly one guard_flush_timeout row, no KV/DO op recorded it",
    timeoutRows.length === 1 && timeoutRows[0].text.includes("5000 ms")
      && st.getCalls.length - g0 === 1 && st.putCalls.length - p0 === 1 && q.fetchCalls.length - f0 === 0,
    `rows=${timeoutRows.length} text=${timeoutRows[0] && timeoutRows[0].text} get+${st.getCalls.length - g0} put+${st.putCalls.length - p0} fetch+${q.fetchCalls.length - f0}`);
}

// ---------- 3. Cut-off parity: abandon the flush, lines survive ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota();
  const put = deferred();
  st.putImpl = () => put.p;
  const ls = seed(3);
  const p = kvFlushInner(noD1(st, q)); // NOT awaited yet: invocation "ends" here
  await ticks(10); // let the flush reach the hanging putBatched
  const survived = getGuardBuf().length === 3 && getGuardBuf()[0] === ls[0] && getGuardBuf()[2] === ls[2];
  put.res(); // let the abandoned flush finish cleanly
  await p;
  ok("3. cut-off parity: lines survive an abandoned flush (no timer needed)",
    survived && getGuardBuf().length === 0, `survived=${survived} bufAfter=${getGuardBuf().length}`);
}

// ---------- 4. Happy-path KV golden ----------
{
  resetAll();
  const st = fakeState();
  const ls = seed(3);
  await guardFlush({ STATE: st });
  ok("4. happy path KV unchanged: golden payload, buffer drained",
    getGuardBuf().length === 0 && st.getCalls.length === 1 && st.getCalls[0] === "guard:log"
      && st.putCalls.length === 1 && st.putPayloads[0] === GOLDEN3,
    `get=${JSON.stringify(st.getCalls)} put=${JSON.stringify(st.putPayloads)}`);
}

// ---------- 5. Lines pushed mid-write survive ----------
{
  resetAll();
  const st = fakeState();
  const put = deferred();
  st.putImpl = () => put.p;
  const ls = seed(3);
  const p = guardFlush({ STATE: st });
  await ticks(10); // putBatched in flight
  await guardLog({}, "x1", "mid-write line", ["guard"]); // pushed during the await
  const x = getGuardBuf().find((l) => l.what === "x1");
  put.res();
  await p;
  ok("5. lines pushed mid-write survive: buffer is [X], X absent from payload",
    getGuardBuf().length === 1 && getGuardBuf()[0] === x && !st.putPayloads[0].includes("mid-write line"),
    `buf=${JSON.stringify(getGuardBuf().map((l) => l.what))} payloadHasX=${st.putPayloads[0].includes("mid-write line")}`);
}

// ---------- 6. D1 success ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota(), db = fakeDb();
  seed(3);
  await guardFlush(d1Env(st, q, db));
  ok("6. D1 success: buffer drained, no KV get/putBatched",
    getGuardBuf().length === 0 && st.getCalls.length === 0 && st.putCalls.length === 0 && db.batchCalls.length === 1 && db.inserted.length === 3,
    `buf=${getGuardBuf().length} get=${st.getCalls.length} put=${st.putCalls.length} batch=${db.batchCalls.length} inserted=${db.inserted.length}`);
}

// ---------- 7. D1 failure falls back to KV ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota(), db = fakeDb();
  db.batchImpl = async () => { throw new Error("d1 down"); };
  seed(3);
  await guardFlush(d1Env(st, q, db));
  const buf = getGuardBuf();
  ok("7. D1 failure fallback: KV writes exactly the original lines; buffer is [d1_fallback] only",
    st.putCalls.length === 1 && st.putPayloads[0] === GOLDEN3
      && buf.length === 1 && buf[0].what === "d1_fallback",
    `payload=${st.putPayloads[0]} buf=${JSON.stringify(buf.map((l) => l.what))}`);
}

// ---------- 8. D1 hang: batch survives, second flush writes it once ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota(), db = fakeDb();
  db.batchImpl = () => never(); // d1GuardInsert hangs forever
  const ls = seed(3);
  const t0 = Date.now();
  await kvFlushInner(d1Env(st, q, db)); // ~5 s race releases it
  const ms = Date.now() - t0;
  const survived = ms >= 4500 && getGuardBuf().slice(0, 3).every((l, i) => l === ls[i]);
  db.batchImpl = async (stmts) => []; // D1 healthy again
  db.inserted.length = 0;
  await kvFlushInner(d1Env(st, q, db)); // second flush: same lines, once
  const counts = {};
  for (const w of db.inserted) counts[w] = (counts[w] || 0) + 1;
  ok("8. D1 hang: lines survive the timeout; healthy second flush writes them once and drains",
    survived && getGuardBuf().length === 0 && counts.g1 === 1 && counts.g2 === 1 && counts.g3 === 1,
    `ms=${ms} survived=${survived} bufAfter=${getGuardBuf().length} inserted=${JSON.stringify(counts)}`);
}

// ---------- 9. Re-queue cap parity (60 lines -> 0..49 + overflow 10) ----------
{
  resetAll();
  const st = fakeState();
  st.getImpl = async () => { throw new Error("kv down"); };
  const ls = seed(60);
  const n0 = getGuardOverflowN();
  await guardFlush({ STATE: st });
  const buf = getGuardBuf();
  const markers = buf.filter((l) => l.what === "guard_overflow");
  const rest = buf.filter((l) => l.what !== "guard_overflow");
  ok("9. re-queue cap parity: [lines 0..49], overflow +10, one marker with the total",
    rest.length === 50 && rest.every((l, i) => l === ls[i]) && getGuardOverflowN() - n0 === 10
      && markers.length === 1 && markers[0].text.includes(String(getGuardOverflowN())),
    `rest=${rest.length} overflow+${getGuardOverflowN() - n0} markers=${markers.length} text=${markers[0] && markers[0].text}`);
}

// ---------- 10. Re-queue ordering with concurrent pushes ----------
{
  resetAll();
  const st = fakeState();
  const get = deferred();
  st.getImpl = () => get.p;
  const ls = seed(60);
  const p = guardFlush({ STATE: st });
  await ticks(10); // get in flight
  // Pushed straight into the buffer (not via guardLog): guardLog's own 50-row
  // cap would fire while the 60-line batch is still buffered and shift the
  // oldest line — that cap interaction is separate from the re-queue logic
  // pinned here, which must match the old unshift(...lines.slice(0, 50)).
  const new1 = line(61), new2 = line(62);
  getGuardBuf().push(new1, new2);
  get.rej(new Error("kv down"));
  await p;
  const buf = getGuardBuf();
  const rest = buf.filter((l) => l.what !== "guard_overflow");
  ok("10. concurrent-push ordering: [lines 0..49, new1, new2] like the old unshift",
    rest.length === 52 && rest.slice(0, 50).every((l, i) => l === ls[i]) && rest[50] === new1 && rest[51] === new2,
    `rest=${rest.length} buf=${JSON.stringify(buf.map((l) => l.what))}`);
}

// ---------- 11. Second failure updates, never duplicates, the marker ----------
{
  resetAll();
  const st = fakeState();
  st.getImpl = async () => { throw new Error("kv down"); };
  seed(60);
  await guardFlush({ STATE: st }); // overflow 10, marker created
  getGuardBuf().length = 0; // clear the buffer only; OVERFLOW_N keeps counting
  seed(60);
  await guardFlush({ STATE: st }); // overflow 20 total
  const markers = getGuardBuf().filter((l) => l.what === "guard_overflow");
  ok("11. second failure updates, never duplicates: one marker, running total 20",
    getGuardOverflowN() === 20 && markers.length === 1 && markers[0].text.includes("20"),
    `overflowN=${getGuardOverflowN()} markers=${markers.length} text=${markers[0] && markers[0].text}`);
}

// ---------- 12. Raw env: early return, buffer untouched ----------
{
  resetAll();
  const ls = seed(3);
  await guardFlush({ STATE: {} }); // no putBatched: raw env
  ok("12. raw env: early return, buffer untouched, no timeout row",
    getGuardBuf().length === 3 && getGuardBuf().every((l, i) => l === ls[i])
      && !getGuardBuf().some((l) => l.what === "guard_flush_timeout"),
    `buf=${JSON.stringify(getGuardBuf().map((l) => l.what))}`);
}

// ---------- 13. Empty buffer: no ops ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota();
  await kvFlushInner(noD1(st, q));
  ok("13. empty buffer: no get, no putBatched, no DO call, resolves",
    st.getCalls.length === 0 && st.putCalls.length === 0 && q.fetchCalls.length === 0,
    `get=${st.getCalls.length} put=${st.putCalls.length} fetch=${q.fetchCalls.length}`);
}

// ---------- 14. Stats delta survives a hang (merge-back) ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota();
  q.fetchImpl = () => never(); // quotaDO hangs forever
  setKvStats({ r: 1, w: 2, d: 3, l: 4, err: 5, q: 6, lastErr: "boom" });
  resetKvFlushAt();
  const t0 = Date.now();
  await kvFlushInner(noD1(st, q)); // ~5 s race releases the kc_stats call
  const ms = Date.now() - t0;
  const s = getKvStats();
  const f0 = q.fetchCalls.length;
  await kvFlushInner(noD1(st, q)); // throttled: no second DO call
  ok("14. stats delta survives a hang: full merge-back, throttle still applies",
    ms >= 4500 && s.r === 1 && s.w === 2 && s.d === 3 && s.l === 4 && s.err === 5 && s.q === 8 && s.lastErr === "boom"
      && getKvFlushAt() > 0 && q.fetchCalls.length === f0,
    `ms=${ms} stats=${JSON.stringify(s)} flushAt=${getKvFlushAt()} fetch=${q.fetchCalls.length - f0}`);
}

// ---------- 15. Stats success unchanged ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota();
  q.fetchImpl = async () => ({ json: async () => ({ lvl: 1, day: "2026-11-30", pct: { q: 42 } }) });
  setKvStats({ r: 1, w: 1, d: 0, l: 0, err: 0, q: 0, lastErr: "" });
  resetKvFlushAt();
  await kvFlushInner(noD1(st, q));
  const s = getKvStats();
  ok("15. stats success unchanged: level/day/pct refresh, no merge-back",
    getKvLvl() === 1 && getKvLvlAt() > 0 && getKvLvlDay() === "2026-11-30"
      && getDoQPct() === 42 && getDoQAt() > 0
      && s.r === 0 && s.w === 0 && s.d === 0 && s.l === 0 && s.err === 0 && s.lastErr === "",
    `lvl=${getKvLvl()} day=${getKvLvlDay()} pct=${getDoQPct()} stats=${JSON.stringify(s)}`);
}

// ---------- 16. Non-timeout throw still merges back ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota();
  q.fetchImpl = async () => { throw new Error("do down"); };
  setKvStats({ r: 1, w: 2, d: 3, l: 4, err: 5, q: 6, lastErr: "boom" });
  resetKvFlushAt();
  const t0 = Date.now();
  await kvFlushInner(noD1(st, q));
  const ms = Date.now() - t0;
  const s = getKvStats();
  ok("16. non-timeout throw still merges back (N-P2-7 path untouched)",
    ms < 4000 && s.r === 1 && s.w === 2 && s.d === 3 && s.l === 4 && s.err === 5 && s.q === 8 && s.lastErr === "boom",
    `ms=${ms} stats=${JSON.stringify(s)}`);
}

// ---------- 17. Other ops keep the silent race ----------
// Fresh module instance: D1_FB_CHECK_AT is module-level and case 8's flush
// already armed its 10-min throttle, so d1Reconcile would return early in
// this module and never hang. (Same ?query trick as test-fwave-misc.)
{
  const M = await import("./worker.js?h4-case17");
  const st = fakeState(), q = fakeQuota();
  st.getImpl = () => never(); // d1Reconcile hangs in d1FbList -> raw STATE.get (d1RawKv falls back to STATE)
  st.flushImpl = () => never(); // flushBatched hangs forever
  const db = fakeDb();
  M.resetGuardBuf(); M.resetKvFlushAt(); M.setKvStats({});
  const t0 = Date.now();
  await M.kvFlushInner({ STATE: st, QUOTA: q, DB: db, D1_PRIMARY: "true" }); // d1Reconcile 5 s + flushBatched 5 s
  const ms = Date.now() - t0;
  ok("17. other ops keep the silent race: d1Reconcile + flushBatched hang, no timeout row",
    ms >= 9000 && M.getGuardBuf().length === 0 && !M.getGuardBuf().some((l) => l.what === "guard_flush_timeout"),
    `ms=${ms} buf=${M.getGuardBuf().length}`);
}

// ---------- 18. kvFlushInner never rejects; the chain stays usable ----------
{
  resetAll();
  const st = fakeState(), q = fakeQuota();
  seed(1);
  await kvFlush(noD1(st, q)); // chained wrapper: must resolve and drain
  ok("18. kvFlushInner never rejects: chained kvFlush resolves and drains",
    getGuardBuf().length === 0 && st.putCalls.length === 1, `buf=${getGuardBuf().length} put=${st.putCalls.length}`);
}

// ---------- 19. At-least-once is the pinned trade-off ----------
{
  resetAll();
  const st = fakeState();
  const put = deferred();
  st.putImpl = (k, v) => { st.m.set(k, String(v)); return put.p; }; // record the write in the map at call time (the second flush's get reads it), then hang on the deferred; the second call reuses it
  const ls = seed(3);
  const p1 = guardFlush({ STATE: st });
  await ticks(10); // first write in flight (payload already recorded in the map)
  put.res(); // write #1 lands...
  const p2 = guardFlush({ STATE: st }); // ...but a second flush starts before the removal microtask runs
  await Promise.all([p1, p2]);
  const hasAll = (payload) => ls.every((l) => payload.includes(`"text":"${l.text}"`));
  const stored = JSON.parse(st.m.get("guard:log") || "[]");
  ok("19. at-least-once pinned: same lines written twice, nothing missing",
    st.putCalls.length === 2 && hasAll(st.putPayloads[0]) && hasAll(st.putPayloads[1])
      && getGuardBuf().length === 0 && ls.every((l) => stored.some((r) => r.text === l.text)),
    `put=${st.putCalls.length} buf=${getGuardBuf().length} stored=${stored.length}`);
}

console.log(fails === 0 ? "ALL PASS (19/19)" : `FAILURES: ${fails}`);
process.exit(fails ? 1 : 0);
