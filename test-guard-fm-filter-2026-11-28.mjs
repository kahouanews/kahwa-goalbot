// PR #10 (cards radical fix, 2026-11-28): per-fixture guard read + tick summary.
// (1) ?review=1&fmId=6530902 returns that fixture's guard lines from D1
// (30-day retention) + KV, newest-first, capped at 200 — the 28 Nov Zamalek
// lines (15:45–16:05Z) were unrecoverable because the endpoint returned
// only the last 100 rows. The fixture id lives in the issues JSON array
// (existing structured slot, no schema migration — same precedent as
// d1GuardReadSkipped). LIKE on the quoted id is exact.
// (2) One tick_summary line per completed tick: subreq_used=N/45 + ms.
// Run: node test-guard-fm-filter-2026-11-28.mjs
import GOALBOT, { d1GuardReadFm, guardFilterFm, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

function makeEnv(vars = {}, seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, KV_BUDGET: "false", STATE, _store: store };
}
async function readGuardLog(env) {
  try { await guardFlush(env); } catch {}
  return JSON.parse((await env.STATE.get("guard:log")) || "[]");
}

// Fake D1: implements the WHERE issues LIKE '%"fm<ID>"%' clause honestly
// (filters the canned rows by exact issues-array membership), records calls.
const D1_ROWS = [
  { ts: Date.parse("2026-11-28T16:17:39Z"), what: "truth_postponed-late", text: "Zamalek held", issues: '["fm6530902"]' },
  { ts: Date.parse("2026-11-28T16:15:26Z"), what: "goal_late_post", text: "Banze 5", issues: '["fm6530902"]' },
  { ts: Date.parse("2026-11-28T16:14:46Z"), what: "ko_truth_override", text: "Pyramids", issues: '["fm6530926"]' },
  { ts: Date.parse("2026-11-28T16:02:55Z"), what: "ko_posted", text: "Esperance", issues: '["fm6530889"]' },
  { ts: Date.parse("2026-11-28T16:00:57Z"), what: "collision-trap", text: "fm65309021 must not match", issues: '["fm65309021"]' },
];
function fakeDb() {
  const calls = [];
  const db = {
    prepare: (sql) => ({
      bind: (...params) => ({
        all: async () => {
          calls.push({ sql, params });
          const m = params.length && typeof params[0] === "string" ? /^%"fm(\d+)"%$/.exec(params[0]) : null;
          const rows = m ? D1_ROWS.filter((r) => { try { return JSON.parse(r.issues).includes("fm" + m[1]); } catch { return false; } }) : D1_ROWS;
          return { results: rows };
        },
        first: async () => { calls.push({ sql, params, first: true }); return null; },
      }),
    }),
    _calls: calls,
  };
  return db;
}

// == A. d1GuardReadFm unit ==
{
  const db = fakeDb();
  const env = makeEnv({ DB: db, D1_PRIMARY: "true" });
  const rows = await d1GuardReadFm(env, "6530902");
  check("d1GuardReadFm: only the fixture's rows (2)", rows.length === 2 && rows.every((r) => (r.issues || []).includes("fm6530902")), JSON.stringify(rows.map((r) => r.what)));
  check("d1GuardReadFm: newest-first", rows[0].what === "truth_postponed-late" && rows[1].what === "goal_late_post", JSON.stringify(rows.map((r) => r.what)));
  check("d1GuardReadFm: collision id fm65309021 NOT matched", !rows.some((r) => r.what === "collision-trap"), JSON.stringify(rows.map((r) => r.what)));
  const likeCall = db._calls.find((c) => c.sql.includes("LIKE"));
  check("d1GuardReadFm: SQL filters on issues LIKE with the quoted id", !!likeCall && likeCall.params[0] === '%"fm6530902"%' && likeCall.params[1] === 200, JSON.stringify(likeCall));
  const rows5 = await d1GuardReadFm(env, "6530902", 5);
  check("d1GuardReadFm: limit passes through", db._calls.find((c) => c.sql.includes("LIKE") && c.params[1] === 5) !== undefined, JSON.stringify(db._calls.map((c) => c.params)));
  const before = db._calls.length;
  const bad = await d1GuardReadFm(env, "abc");
  check("d1GuardReadFm: non-numeric fmId returns [] without touching D1", bad.length === 0 && db._calls.length === before, JSON.stringify({ bad, before, after: db._calls.length }));
}
// == B. guardFilterFm unit (KV path, pure) ==
{
  const guard = [
    { t: "2026-11-28T16:17:39Z", what: "a", text: "x", issues: ["fm6530902"] },
    { t: "2026-11-28T16:17:40Z", what: "b", text: "y", issues: ["fm6530901"] },
    { t: "2026-11-28T16:17:41Z", what: "c", text: "z", issues: ["espn", "fm6530902"] },
    { t: "2026-11-28T16:17:42Z", what: "d", text: "w", issues: ["fm65309021"] },
    { t: "2026-11-28T16:17:43Z", what: "e", text: "v", issues: [] },
  ];
  const out = guardFilterFm(guard, "6530902");
  check("guardFilterFm: exact id only (2 rows)", out.length === 2 && out[0].what === "a" && out[1].what === "c", JSON.stringify(out.map((r) => r.what)));
  check("guardFilterFm: non-numeric fmId returns []", guardFilterFm(guard, "abc").length === 0, "");
}
// == C. Review endpoint end-to-end ==
{
  const kvGuard = [
    { t: "2026-11-28T16:17:39.000Z", what: "truth_postponed-late", text: "Zamalek held", issues: ["fm6530902"] }, // dup of a D1 row (dedupe check — same toISOString millis format guardLog writes)
    { t: "2026-11-28T16:03:07Z", what: "ko_posted", text: "Zamalek KO", issues: ["fm6530902"] },
    { t: "2026-11-28T16:05:00Z", what: "other-fixture", text: "not Zamalek", issues: ["fm6530901"] },
  ];
  const db = fakeDb();
  const env = makeEnv({ QUOTA_KEY: "test-key", DB: db, D1_PRIMARY: "true" }, { "guard:log": JSON.stringify(kvGuard), "rev:names": "[]" });
  const ctx0 = { waitUntil: (p) => {} };
  const call = async (url, headers) => {
    const res = await GOALBOT.fetch(new Request(url, { headers: headers || { "x-kahwa-key": "test-key" } }), env, ctx0);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const f = await call("https://goalbot.test/?review=1&fmId=6530902");
  check("review fmId: 200 + guard_filtered + fmId echo", f.status === 200 && f.body.guard_filtered === true && f.body.fmId === "6530902", JSON.stringify({ status: f.status, gf: f.body && f.body.guard_filtered, fmId: f.body && f.body.fmId }));
  check("review fmId: only the fixture's rows", Array.isArray(f.body.guard) && f.body.guard.length === 3 && f.body.guard.every((r) => (r.issues || []).includes("fm6530902")), JSON.stringify(f.body.guard.map((r) => r.what + "@" + r.t)));
  check("review fmId: KV+D1 dup deduped to one line", f.body.guard.filter((r) => r.what === "truth_postponed-late").length === 1, JSON.stringify(f.body.guard.map((r) => r.what)));
  check("review fmId: newest-first", f.body.guard[0].t >= f.body.guard[1].t && f.body.guard[1].t >= f.body.guard[2].t, JSON.stringify(f.body.guard.map((r) => r.t)));
  const u = await call("https://goalbot.test/?review=1");
  check("review no-fmId: unfiltered behaviour kept (all rows, no flag)", u.status === 200 && u.body.guard_filtered === undefined && u.body.guard.length === 7, JSON.stringify({ n: u.body.guard && u.body.guard.length, gf: u.body.guard_filtered }));
  const bad = await call("https://goalbot.test/?review=1&fmId=abc");
  check("review bad fmId: empty filtered set, fail-closed", bad.status === 200 && bad.body.guard_filtered === true && bad.body.guard.length === 0, JSON.stringify({ n: bad.body.guard && bad.body.guard.length, gf: bad.body.guard_filtered }));
  const noAuth = await call("https://goalbot.test/?review=1&fmId=6530902", {});
  check("review fmId: unauthenticated still 403", noAuth.status === 403, JSON.stringify({ status: noAuth.status }));
  // KV-only (no D1 binding): the filter still works on the KV array alone
  const envKv = makeEnv({ QUOTA_KEY: "test-key" }, { "guard:log": JSON.stringify(kvGuard), "rev:names": "[]" });
  const resKv = await GOALBOT.fetch(new Request("https://goalbot.test/?review=1&fmId=6530902", { headers: { "x-kahwa-key": "test-key" } }), envKv, ctx0);
  const bodyKv = await resKv.json();
  check("review fmId KV-only: 2 KV rows, no D1", resKv.status === 200 && bodyKv.guard.length === 2 && bodyKv.guard.every((r) => (r.issues || []).includes("fm6530902")), JSON.stringify(bodyKv.guard.map((r) => r.what)));
}
// == D. Tick summary: one line per completed tick ==
{
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  const env = makeEnv({ QUOTA_KEY: "test-key", FEED_SELF: { fetch: async () => jsonResp({ ok: true, posted: 0, ms: 5 }) } });
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  await GOALBOT.scheduled({ cron: "* * * * *", scheduledTime: Date.UTC(2026, 10, 28, 16, 1, 0) }, env, ctx0);
  await Promise.allSettled(pending);
  globalThis.fetch = realFetch;
  const log = await readGuardLog(env);
  const sum = log.filter((l) => l.what === "tick_summary");
  check("tick_summary: exactly one line this tick", sum.length === 1, JSON.stringify(log.map((l) => l.what).slice(0, 12)));
  check("tick_summary: subreq_used=N/45 + ms=M shape", sum.length === 1 && /subreq_used=\d+\/45 ms=\d+/.test(String(sum[0].text || "")), JSON.stringify(sum[0]));
}

globalThis.fetch = realFetch;
console.log(`\nguard-fm-filter-2026-11-28: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
