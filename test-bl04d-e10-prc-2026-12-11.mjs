// BL-04D E10 PR-C (2026-12-11): SLO alarm. Adopted: goal/KO p50<=2min
// p95<=5min, HT/FT p95<=7min. Fail-closed: unknown != ok, corrupt store
// alarms, invalid samples never counted; recording never blocks publishing.
import * as W from "./worker.js";
import { readFileSync } from "node:fs";
const { wrapState, guardFlush, SLO_TARGETS, SLO_MIN_N, sloPercentile, sloEvaluate, sloSeen, sloRecord, sloStatus } = W;
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { if (c) { pass++; console.log("  PASS", n); } else { fail++; console.log("  FAIL", n, x); } };
const MIN = 60000, NOW = Date.parse("2026-12-11T20:00:00Z");
const S = (ms, t = NOW) => ({ t, ms, src: "test" });

// ---- adopted targets + pure percentile/evaluate ----
ok("targets goal/ko p50=2 p95=5, ht/ft p95=7 (min)",
  SLO_TARGETS.goal.p50 === 2 * MIN && SLO_TARGETS.goal.p95 === 5 * MIN &&
  SLO_TARGETS.ko.p50 === 2 * MIN && SLO_TARGETS.ko.p95 === 5 * MIN &&
  SLO_TARGETS.ht.p95 === 7 * MIN && SLO_TARGETS.ft.p95 === 7 * MIN && SLO_TARGETS.ht.p50 === undefined);
ok("percentile nearest-rank", sloPercentile([1, 2, 3, 4], 50) === 2 && sloPercentile([1, 2, 3, 4], 95) === 4 && sloPercentile([], 95) === null);
{ const v = sloEvaluate("goal", Array.from({ length: 9 }, () => S(30 * MIN)), NOW);
  ok("n<MIN_N all-slow = unknown, never breach/ok", v.status === "unknown" && v.n === 9 && SLO_MIN_N === 10, JSON.stringify(v)); }
{ const v = sloEvaluate("goal", Array.from({ length: 20 }, () => S(1 * MIN)), NOW);
  ok("fast distribution = ok", v.status === "ok" && v.p50 === MIN && v.p95 === MIN, JSON.stringify(v)); }
{ const v = sloEvaluate("goal", Array.from({ length: 20 }, () => S(3 * MIN)), NOW);
  ok("every goal 3min = p50 breach only (invisible to goal_late_post)", v.status === "breach" && v.breaches.join() === "p50", JSON.stringify(v)); }
{ const v = sloEvaluate("ht", [...Array.from({ length: 18 }, () => S(1 * MIN)), S(8 * MIN), S(8 * MIN)], NOW);
  ok("ht tail = p95 breach", v.status === "breach" && v.breaches.join() === "p95" && v.p95 === 8 * MIN, JSON.stringify(v)); }
{ const v = sloEvaluate("ko", [...Array.from({ length: 20 }, () => S(1 * MIN)), S(30 * MIN, NOW - 25 * 3600e3), S(NaN), { t: NOW, ms: -5 }], NOW);
  ok("expired/invalid samples excluded from n", v.status === "ok" && v.n === 20, JSON.stringify(v)); }
ok("non-SLO kind ignored", sloEvaluate("red", [S(MIN)], NOW).status === "ignored");

// ---- harness (PR-B shape) ----
function makeDo() {
  const st = new Map(); const K = (k) => "kc:" + k; const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) st.set(K(it.k), { v: String(it.v), e: it.ttl ? now() + it.ttl * 1000 : 0 }); return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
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
  return wrapState({ STATE, QUOTA, KV_BUDGET: "false", _store: store, _do, ...extra });
}
const guardRows = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]"); };

// ---- record -> breach alarm, throttled 1/hour/kind ----
{
  const env = makeEnv(); let v = null;
  for (let i = 0; i < 11; i++) v = await sloRecord(env, "goal", 3 * MIN, "mc-clock", NOW + i * 1000);
  ok("11 samples at 3min: verdict breach p50", v.status === "breach" && v.n === 11 && v.breaches.join() === "p50", JSON.stringify(v));
  const stored = JSON.parse(await env.STATE.get("slo:v1:goal"));
  ok("samples persisted with src labels", stored.length === 11 && stored.every((x) => x.src === "mc-clock" && x.ms === 3 * MIN));
  const rows = await guardRows(env);
  ok("exactly one slo_breach row (hour throttle)", rows.filter((r) => r.what === "slo_breach").length === 1, JSON.stringify(rows.map((r) => r.what)));
  ok("no slo_late at 3min (under p95 target)", !rows.some((r) => r.what === "slo_late"));
  const st = await sloStatus(env, NOW + 11000);
  ok("sloStatus reads breach; untouched kinds unknown (not ok)", st.goal.status === "breach" && st.ko.status === "unknown" && st.ht.status === "unknown" && st.ft.status === "unknown", JSON.stringify(st));
}
// ---- single late sample: slo_late now, verdict still unknown ----
{
  const env = makeEnv();
  const v = await sloRecord(env, "ft", 8 * MIN, "mc-firstseen", NOW);
  ok("one 8min FT: unknown verdict (n=1), not ok/breach", v.status === "unknown" && v.n === 1, JSON.stringify(v));
  const rows = await guardRows(env);
  ok("slo_late logged immediately", rows.some((r) => r.what === "slo_late"));
}
// ---- invalid + non-SLO: never counted, invalid is loud ----
{
  const env = makeEnv();
  ok("NaN latency invalid", (await sloRecord(env, "goal", NaN, "feed-indexed", NOW)).status === "invalid");
  ok("negative latency invalid", (await sloRecord(env, "ko", -1, "detector-scheduled", NOW)).status === "invalid");
  ok("broken-clock latency invalid", (await sloRecord(env, "ht", 7 * 3600e3, "mc-firstseen", NOW)).status === "invalid");
  ok("red ignored silently", (await sloRecord(env, "red", 9 * MIN, "feed-indexed", NOW)).status === "ignored");
  ok("nothing stored for invalid/ignored", (await env.STATE.get("slo:v1:goal")) === null && (await env.STATE.get("slo:v1:red")) === null);
  const rows = await guardRows(env);
  ok("3 slo_sample_invalid rows, no slo_late for red", rows.filter((r) => r.what === "slo_sample_invalid").length === 3 && !rows.some((r) => r.what === "slo_late"), JSON.stringify(rows.map((r) => r.what)));
}
// ---- corrupt store: alarm + visible reset, never silent ok ----
{
  const env = makeEnv();
  await env.STATE.put("slo:v1:ko", "{corrupt");
  const v = await sloRecord(env, "ko", 1 * MIN, "detector-scheduled", NOW);
  ok("corrupt store: verdict unknown n=1 after reset", v.status === "unknown" && v.n === 1, JSON.stringify(v));
  const rows = await guardRows(env);
  ok("slo_alarm logged for corrupt store", rows.some((r) => r.what === "slo_alarm"));
  await env.STATE.put("slo:v1:ht", "42");
  ok("sloStatus corrupt shape = unknown", (await sloStatus(env, NOW)).ht.status === "unknown");
}
// ---- store write failure: unknown + alarm, never throws ----
{
  const env = { STATE: { get: async () => null, put: async () => { throw new Error("kv down"); } } };
  const v = await sloRecord(env, "goal", 1 * MIN, "mc-clock", NOW);
  ok("write failure = unknown (not ok), no throw", v.status === "unknown", JSON.stringify(v));
  ok("no STATE at all = unknown, no throw", (await sloRecord({}, "goal", 1 * MIN, "mc-clock", NOW)).status === "unknown");
}
// ---- sloSeen first-observation stamp ----
{
  const env = makeEnv();
  const a = await sloSeen(env, "ht", 12345, NOW);
  const b = await sloSeen(env, "ht", 12345, NOW + 5 * MIN);
  ok("sloSeen returns FIRST stamp on later ticks", a === NOW && b === NOW, a + "/" + b);
  ok("sloSeen broken store = null (no fabricated sample)", (await sloSeen({ STATE: { get: async () => { throw new Error("x"); } } }, "ft", 1, NOW)) === null);
  ok("sloSeen non-SLO kind = null", (await sloSeen(env, "red", 1, NOW)) === null);
}
// ---- window prune + cap on record ----
{
  const env = makeEnv();
  await env.STATE.put("slo:v1:goal", JSON.stringify([S(1 * MIN, NOW - 25 * 3600e3), ...Array.from({ length: 250 }, () => S(1 * MIN, NOW - 1000))]));
  const v = await sloRecord(env, "goal", 1 * MIN, "mc-clock", NOW);
  const stored = JSON.parse(await env.STATE.get("slo:v1:goal"));
  ok("expired pruned + capped at 200 newest", stored.length === 200 && v.status === "ok", stored.length + " " + JSON.stringify(v));
}
// ---- wiring pins: confirmed-publish sites only, lineup untouched ----
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const count = (re) => (src.match(re) || []).length;
  ok("feed legs sample x3 (chain/AP/Make)", count(/sloRecord\(env, kind, Date\.now\(\) - Date\.parse\(p\.indexedAt/g) === 3);
  ok("KO detector samples verified + hand-off", count(/sloRecord\(env, "ko", Date\.now\(\) - koMs/g) === 2);
  ok("mc goal/ht/ft samples", count(/sloRecord\(env, "goal", \(curMin - gMin\)/g) === 1 && count(/sloRecord\(env, "h?t?f?t?", Date\.now\(\) - (?:ht|ft)SeenMs/g) === 2);
  ok("ht/ft first-seen stamps wired", count(/sloSeen\(env, "(?:ht|ft)", rec\.fmId\)/g) === 2);
  ok("dry never samples on mc paths", /posted && !dry && !isNaN\(curMin\)/.test(src) && /posted && !dry && ftSeenMs/.test(src) && /posted && !dry && htSeenMs/.test(src));
  ok("lineup path carries no SLO wiring", !/lineupKoWatch[\s\S]{0,400}sloRecord/.test(src));
}
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
