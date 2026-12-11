// BL-04D E10 PR-B (2026-12-11): lease+deadline admission + detach race +
// honest counting. Fail-closed: nothing posts unverified; lineup untouched.
import * as W from "./worker.js";
import { readFileSync } from "node:fs";
const { run, wrapState, guardFlush, feedJob, feedSplitStart, feedSplitFinish, feedCallSelf, tickAdmitDecide, tickAdmitStep, TICK_DEADLINE_MS, TICK_ADMIT_MS, subCount, subReset } = W;
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { if (c) { pass++; console.log("  PASS", n); } else { fail++; console.log("  FAIL", n, x); } };

// ---- pure admission decide ----
ok("deadline constants 42s/33.6s", TICK_DEADLINE_MS === 42000 && TICK_ADMIT_MS === 33600);
ok("critical admits past cutoff", tickAdmitDecide({ nowMs: 99999, admitMs: 33600, deadlineMs: 42000, critical: true }).admit === true);
ok("non-critical admits inside cutoff", tickAdmitDecide({ nowMs: 33600, admitMs: 33600, deadlineMs: 42000 }).admit === true);
{ const d = tickAdmitDecide({ nowMs: 33601, admitMs: 33600, deadlineMs: 42000 }); ok("non-critical skipped past admit, before deadline", d.admit === false && d.pastDeadline === false); }
{ const d = tickAdmitDecide({ nowMs: 50000, admitMs: 33600, deadlineMs: 42000 }); ok("past deadline flagged", d.admit === false && d.pastDeadline === true); }
ok("no deadline context admits (manual/dry)", tickAdmitDecide({ nowMs: 1 }).admit === true);

// ---- harness (PR-A shape) ----
function makeDo() {
  const st = new Map(); const K = (k) => "kc:" + k; const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) st.set(K(it.k), { v: String(it.v), e: it.ttl ? now() + it.ttl * 1000 : 0 }); return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_renew") { const e = st.get(K(b.k)); if (!e || e.tomb || (e.e && e.e <= now()) || String(e.v) !== String(b.v)) return { ok: false }; e.e = now() + (b.ttl || 90) * 1000; return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: () => "page", get: () => stub }, _do: st };
}
function makeEnv(extra = {}) {
  const store = new Map();
  const STATE = { get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; }, put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA, _do } = makeDo();
  const env = wrapState({ STATE, QUOTA, KV_BUDGET: "false", _store: store, _do, ...extra });
  return env;
}
const jsonRes = (body, status = 200) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body, text: async () => "" });
const guardRows = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]"); };

// ---- admission step: deadline skip logged; critical runs; lease loss throws ----
{
  const env = makeEnv(); env.__tickAdmitMs = Date.now() - 1000; env.__tickDeadlineMs = Date.now() + 8000;
  ok("admitStep: non-critical past cutoff skipped", (await tickAdmitStep(env, "manualFtTick")) === false);
  ok("admitStep: critical past cutoff admitted", (await tickAdmitStep(env, "mustCoverTick", { critical: true })) === true);
  const rows = await guardRows(env);
  ok("admitStep: skip guard-logged tick_deadline", rows.some((r) => r.what === "tick_deadline"));
  const env2 = makeEnv(); env2.__tickAdmitMs = Date.now() + 60000;
  await env2.STATE.put("tick:lock", "tick-other");
  let code = null; try { await tickAdmitStep(env2, "nbaGameTick", { token: "tick-mine" }); } catch (e) { code = e.code; }
  ok("admitStep: confirmed lease loss throws LEASE_LOST (stale owner starts nothing)", code === "LEASE_LOST", String(code));
}

// ---- honest counting: all-429 = degraded, no lastrun, no throw/retry storm ----
{
  globalThis.fetch = async (url) => String(url).includes("public.api.bsky.app") ? jsonRes({}, 429) : jsonRes({}, 404);
  const env = makeEnv();
  const out = await run(env, false);
  ok("all-429: run resolves (no retry storm)", Array.isArray(out));
  ok("all-429: honest counts ok=0 responded=15 tried=15", out.actorsOk === 0 && out.actorsResponded === 15 && out.actorsTried === 15, JSON.stringify([out.actorsOk, out.actorsResponded, out.actorsTried]));
  const env2 = makeEnv();
  const j = await feedJob(env2, {});
  ok("all-429: feedJob degraded, ok true", j.ok === true && j.degraded === true && j.actorsOk === 0, JSON.stringify(j));
  ok("all-429: lastrun NOT written (watchdog not blinded)", (await env2.STATE.get("feed:lastrun")) === null);
  const rows = await guardRows(env2);
  ok("all-429: feed_job_degraded logged, no feed_job_ok", rows.some((r) => r.what === "feed_job_degraded") && !rows.some((r) => r.what === "feed_job_ok"));
}
{
  globalThis.fetch = async (url) => String(url).includes("public.api.bsky.app") ? jsonRes({ feed: [] }) : jsonRes({}, 404);
  const env = makeEnv();
  const j = await feedJob(env, {});
  ok("healthy: feedJob not degraded, actors_ok=15/15", j.ok === true && j.degraded === false && j.actorsOk === 15 && j.actorsTried === 15, JSON.stringify(j));
  ok("healthy: lastrun written", (await env.STATE.get("feed:lastrun")) !== null);
}
{
  globalThis.fetch = async () => { throw new Error("net down"); };
  const env = makeEnv();
  let threw = false; try { await run(env, false); } catch { threw = true; }
  ok("zero responses: still throws feed-dead (fail-closed)", threw);
}

// ---- detach race: lease lost -> no retry, no inline; subN counts self-call ----
{
  let calls = 0;
  const env = makeEnv({ QUOTA_KEY: "k", FEED_SELF: { fetch: async () => { calls++; throw new Error("binding down"); } } });
  env.__tickToken = "tick-mine";
  await env.STATE.put("tick:lock", "tick-successor");
  subReset(env);
  const started = await feedSplitStart(env);
  const out = await feedSplitFinish(env, started);
  ok("detach: failed detached call + lease lost = skipped-lease-lost", out === "skipped-lease-lost", out);
  ok("detach: NO retry against successor (1 call only)", calls === 1, "calls=" + calls);
  ok("honest subN: self-call counted", subCount(env) === 1, "subN=" + subCount(env));
  const rows = await guardRows(env);
  ok("detach: feed_detached_no_retry logged", rows.some((r) => r.what === "feed_detached_no_retry"));
}
{
  const env = makeEnv(); // no transport -> inline mode
  env.__tickToken = "tick-mine";
  await env.STATE.put("tick:lock", "tick-successor");
  let fetched = 0; globalThis.fetch = async () => { fetched++; return jsonRes({ feed: [] }); };
  const started = await feedSplitStart(env);
  const out = await feedSplitFinish(env, started);
  ok("detach: inline feed NOT run by stale owner", out === "skipped-lease-lost" && fetched === 0, out + " fetched=" + fetched);
}
{
  // lease intact: retry still happens (existing F2 behaviour preserved)
  let calls = 0;
  const env = makeEnv({ QUOTA_KEY: "k", SELF_URL: "https://self.example", FEED_SELF: { fetch: async () => { calls++; throw new Error("binding down"); } } });
  env.__tickToken = "tick-mine";
  await env.STATE.put("tick:lock", "tick-mine");
  globalThis.fetch = async () => { calls++; return jsonRes({ ok: true, posted: 0, actorsOk: 15, actorsTried: 15, ms: 5 }); };
  const started = await feedSplitStart(env);
  const out = await feedSplitFinish(env, started);
  ok("detach: lease intact -> retry recovers as before", out === "split-recovered" && calls === 2, out + " calls=" + calls);
}

// ---- source pins ----
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const chainLine = src.split("\n").find((l) => l.includes("kickoffTick(env, false, tickToken)") && l.includes("storyDrain(env)"));
ok("pin: deadline from handler start before feedSplitStart", chainLine.indexOf("__tickDeadlineMs = tickStartMs + TICK_DEADLINE_MS") < chainLine.indexOf("feedSplitStart(env)") && chainLine.includes("const tickStartMs = tickT0"));
ok("pin: abort settles detached feed before release (catch -> feedSplitFinish -> finally)", chainLine.indexOf("chainAborted = true") < chainLine.indexOf(".then(() => feedSplitFinish(env, feedStarted)") && chainLine.indexOf("feedSplitFinish(env, feedStarted)") < chainLine.indexOf(".finally("));
ok("pin: admission gates lineup/manual/nba", chainLine.includes('tickAdmitStep(env, "lineupKoWatch")') && chainLine.includes('tickAdmitStep(env, "manualFtTick")') && chainLine.includes('tickAdmitStep(env, "nbaGameTick", { token: tickToken })'));
ok("pin: counters awaited + abort counted honestly", chainLine.includes('await kcIncr(env, "tick:cnt:" + tickDay + ":start")') && chainLine.includes('chainAborted ? ":abort" : ":done"') && !chainLine.includes('kcIncr(env, "tick:cnt:" + tickDay + ":done").catch'));
ok("pin: scorers fetch counted in subN", src.includes("runCtx(env).subN++; const j2 = await (await fetch(`https://public.api.bsky.app"));
ok("pin: detached call rejection side-handled", src.includes("call.catch(() => null); // BL-04D E10 PR-B detach race"));

console.log(`\nbl04d-e10-prb: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
