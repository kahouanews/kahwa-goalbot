// test-audit-e3-weekly-scorers-otd-2026-11-29.mjs — e3 trio fixes (goalbot deep audit,
// chunk 5 Pass 2b, 27 Nov 2026; implemented 29 Nov 2026 on Momo's go-ahead).
// Three fixes, one file:
//
//   Fix 1 (P0) scorersRun weekly key: wk is now "sc:w" + an Algiers-week
//     bucket (Monday 00:00 UTC+1 boundary) instead of "sc:" + ymd(d), so the
//     STATE seal blocks every later run that week. Opus's Algiers week.
//   Fix 2 (P1) partial scorers card: an HTTP error (r.ok check throwing
//     new Error("scorers " + L.k + " " + r.status)) or a fetch/JSON throw
//     now counts bad and the gate `if (!blocks.length || bad) return out`
//     aborts before send2 and before the seal, so the next tick retries
//     the full card. Fable's bad-counter structure + Opus's error.
//     `if (!top.length) continue;` is UNCHANGED on purpose: a league with
//     genuinely no leaders is a normal off-season skip, not a failure.
//   Fix 3 (P1) onThisDayRun year carry: year resets at every section
//     header AND on a year-less top-level bullet, so a ** sub-bullet can
//     only take the year of the * line directly above it. Opus/Fable
//     double reset. `best.year` line unchanged.
//
// No live network: global fetch is stubbed. Harness shapes are the proven
// ones from test-fwave-seals-2026-11-27.mjs (wrapState env + DO stub,
// Zernio leg, frozen-Date pattern).
// Run: node test-audit-e3-weekly-scorers-otd-2026-11-29.mjs
import * as W from "./worker.js";
const { scorersRun, onThisDayRun, wrapState, guardFlush } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const RealDate = globalThis.Date;

// ---------- harness (from test-fwave-seals-2026-11-27.mjs) ----------
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") {
      const m = {};
      for (const k of (b.keys || []).slice(0, 128)) {
        const e = st.get(K(k));
        if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v };
      }
      return { ok: true, m };
    }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") {
      for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); }
      return { ok: true, n: (b.items || []).length };
    }
    if (b.op === "kc_claim") {
      const e = st.get(K(b.k));
      if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v };
      st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 });
      return { ok: true };
    }
    if (b.op === "kc_claims") {
      const results = [];
      for (const it of (b.items || []).slice(0, 128)) {
        const e = st.get(K(it.k));
        if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v });
        else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); }
      }
      return { ok: true, results };
    }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") {
      return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _st: st };
}
function makeEnv(vars = {}, seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}
const drainGuard = async (env) => { await guardFlush(env); };
const zernioOk = () => new Response(JSON.stringify({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }), { status: 200, headers: { "content-type": "application/json" } });
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
function freeze(ms) {
  globalThis.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [ms])); }
    static now() { return ms; }
  };
}
function unfreeze() { globalThis.Date = RealDate; }
const bucket = (ms) => Math.floor((ms + 262800000) / 604800000); // same expression as the Fix 1 key

// ---------- Fix 1: the Algiers-week bucket flips at Monday 00:00 UTC+1 ----------
{
  const A = Date.UTC(2026, 10, 29, 22, 59, 0); // Sun 23:59 Algiers — last minute of the old week
  const B = Date.UTC(2026, 10, 29, 23, 0, 0);  // Mon 00:00 Algiers — first minute of the new week
  const C = Date.UTC(2026, 11, 6, 22, 59, 0);  // Sun 23:59 Algiers — last minute of the new week
  const D = Date.UTC(2026, 11, 6, 23, 0, 0);   // Mon 00:00 Algiers — next week
  check("E3-F1-B1 bucket flips at Algiers Monday 00:00 (Sun 23:59 Algiers != Mon 00:00 Algiers)", bucket(A) !== bucket(B), `${bucket(A)} vs ${bucket(B)}`);
  check("E3-F1-B2 same Algiers week spans Mon 00:00 to Sun 23:59 Algiers", bucket(B) === bucket(C), `${bucket(B)} vs ${bucket(C)}`);
  check("E3-F1-B3 next Algiers Monday is a new bucket", bucket(C) !== bucket(D), `${bucket(C)} vs ${bucket(D)}`);
  // A UTC-Monday bucket would NOT flip at 23:00Z Sunday — this pins the +1h offset, not just "weekly".
  check("E3-F1-B4 boundary is Algiers, not UTC (23:30Z Sun and 00:30Z Mon share the bucket)", bucket(Date.UTC(2026, 10, 29, 23, 30, 0)) === bucket(Date.UTC(2026, 10, 30, 0, 30, 0)), `${bucket(Date.UTC(2026, 10, 29, 23, 30, 0))} vs ${bucket(Date.UTC(2026, 10, 30, 0, 30, 0))}`);
}

// ---------- scorers fetch stub (shared by Fix 1 + Fix 2) ----------
const LEADERS = { stats: [{ name: "goalsLeaders", leaders: [
  { athlete: { displayName: "Erling Haaland", team: { displayName: "Manchester City" } }, value: 12 },
  { athlete: { displayName: "Mohamed Salah", team: { displayName: "Liverpool" } }, value: 11 },
  { athlete: { displayName: "Harry Kane", team: { displayName: "Bayern Munich" } }, value: 10 },
  { athlete: { displayName: "Robert Lewandowski", team: { displayName: "Barcelona" } }, value: 9 },
  { athlete: { displayName: "Viktor Gyokeres", team: { displayName: "Arsenal" } }, value: 8 },
] }] };
const MON1 = Date.UTC(2026, 10, 29, 23, 30, 0); // Mon 2026-11-30 00:30 Algiers
const MON2 = Date.UTC(2026, 11, 6, 23, 30, 0);  // Mon 2026-12-07 00:30 Algiers
const wkKey = (ms) => "sc:w" + bucket(ms);
function scorersFetch(mode = "ok", seen = []) {
  let n = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    seen.push(u);
    if (u.includes("zernio.com/api/v1/posts")) return zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("/statistics")) {
      n++;
      if (mode === "first500" && n === 1) return new Response("err", { status: 500 });
      if (mode === "firstThrow" && n === 1) throw new Error("boom");
      if (mode === "firstEmpty" && n === 1) return jsonResp({ stats: [] });
      return jsonResp(LEADERS);
    }
    return new Response("{}", { status: 404 });
  };
}

// ---------- Fix 1: one post per Algiers week, sealed under sc:w<bucket> ----------
{
  const seen = [];
  freeze(MON1);
  scorersFetch("ok", seen);
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out1 = await scorersRun(env, false);
  check("E3-F1-S1 first run of the week posts the scorers card", out1.some((e) => e.kind === "scorers"), JSON.stringify(out1.map((e) => e.kind || e.skip)));
  check("E3-F1-S2 week key sealed '1' on confirmed publish", (await env.STATE.get(wkKey(MON1))) === "1", wkKey(MON1) + "=" + JSON.stringify(await env.STATE.get(wkKey(MON1))));
  check("E3-F1-S3 no old day key (sc:<ymd>) is sealed", [...env._store.keys()].filter((k) => /^sc:\d{8}$/.test(k)).length === 0, [...env._store.keys()].filter((k) => k.startsWith("sc:")).join(","));
  const statsBefore = seen.filter((u) => u.includes("/statistics")).length;
  const out2 = await scorersRun(env, false);
  check("E3-F1-S4 second run in the same week posts nothing (seal hit)", out2.length === 0, JSON.stringify(out2));
  check("E3-F1-S5 second run in the same week fetches no league (early return)", seen.filter((u) => u.includes("/statistics")).length === statsBefore, "stats fetches: " + statsBefore + " -> " + seen.filter((u) => u.includes("/statistics")).length);
  await drainGuard(env);
  globalThis.fetch = realFetch;
  unfreeze();
}
{
  // Next Algiers Monday: a new bucket, so the card posts again.
  freeze(MON2);
  const seen = [];
  scorersFetch("ok", seen);
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, { [wkKey(MON1)]: "1" });
  const out = await scorersRun(env, false);
  check("E3-F1-S6 next Algiers Monday posts again (new bucket)", out.some((e) => e.kind === "scorers"), JSON.stringify(out.map((e) => e.kind || e.skip)));
  check("E3-F1-S7 next week's key sealed, last week's key untouched", (await env.STATE.get(wkKey(MON2))) === "1" && (await env.STATE.get(wkKey(MON1))) === "1", wkKey(MON2) + "=" + JSON.stringify(await env.STATE.get(wkKey(MON2))));
  await drainGuard(env);
  globalThis.fetch = realFetch;
  unfreeze();
}

// ---------- Fix 2: a failed league aborts the card before send2 and before the seal ----------
{
  const seen = [];
  scorersFetch("first500", seen);
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await scorersRun(env, false);
  check("E3-F2-A1 league HTTP 500: no scorers entry goes out", !out.some((e) => e.kind === "scorers"), JSON.stringify(out));
  check("E3-F2-A2 league HTTP 500: week key NOT sealed (retryable next tick)", [...env._store.keys()].filter((k) => k.startsWith("sc:w")).length === 0, [...env._store.keys()].filter((k) => k.startsWith("sc:")).join(","));
  check("E3-F2-A3 league HTTP 500: no post attempt reached Zernio", !seen.some((u) => u.includes("zernio.com")), seen.filter((u) => u.includes("zernio.com")).join(","));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  const seen = [];
  scorersFetch("firstThrow", seen);
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await scorersRun(env, false);
  check("E3-F2-B1 fetch throw: no scorers entry goes out", !out.some((e) => e.kind === "scorers"), JSON.stringify(out));
  check("E3-F2-B2 fetch throw: week key NOT sealed (retryable next tick)", [...env._store.keys()].filter((k) => k.startsWith("sc:w")).length === 0, [...env._store.keys()].filter((k) => k.startsWith("sc:")).join(","));
  check("E3-F2-B3 fetch throw: no post attempt reached Zernio", !seen.some((u) => u.includes("zernio.com")), seen.filter((u) => u.includes("zernio.com")).join(","));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Control: a league with genuinely no leaders is a normal skip, NOT a failure.
  const seen = [];
  scorersFetch("firstEmpty", seen);
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await scorersRun(env, false);
  check("E3-F2-C1 empty leaders list: card still posts (off-season skip, not a failure)", out.some((e) => e.kind === "scorers"), JSON.stringify(out.map((e) => e.kind || e.skip)));
  check("E3-F2-C2 empty leaders list: week key sealed on confirmed publish", (await env.STATE.get(wkKey(Date.now()))) === "1", [...env._store.keys()].filter((k) => k.startsWith("sc:")).join(","));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- Fix 3: year resets at a header and on a year-less top-level bullet ----------
const WIKI_F3A = `== أحداث ==
* [[1990]] – [[لاعب الأول]] فاز بكأس العالم لكرة القدم
** [[لاعب الثاني]] سجل هدفا في كرة القدم
* [[1990|في مثل هذا اليوم]] حدث في كرة القدم
** [[لاعب الثالث]] لعب مباراة في كرة القدم
== مواليد ==
** [[لاعب الرابع]] ولد لاعبا في كرة القدم
`;
const WIKI_F3B = `== أحداث ==
* [[1990]] – [[لاعب الأول]] فاز بكأس العالم لكرة القدم
== مواليد ==
** [[لاعب الخامس]] ولد لاعبا في كرة القدم
`;
function otdFetch(wikitext, views) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("ar.wikipedia.org") && u.includes("action=parse")) return jsonResp({ parse: { wikitext } });
    if (u.includes("ar.wikipedia.org") && u.includes("prop=pageviews")) {
      return jsonResp({ query: { pages: Object.entries(views).map(([title, v]) => ({ title, pageviews: { "2026-11-01": v } })) } });
    }
    return new Response("{}", { status: 404 });
  };
}
{
  // لاعب الثالث has the most views: on baseline it wins with the leaked
  // 1990; fixed, its year is empty after the year-less bullet, so it is
  // dropped and the post is about لاعب الأول / لاعب الثاني (year 1990).
  otdFetch(WIKI_F3A, { "لاعب الثالث": 100000, "لاعب الأول": 0, "لاعب الثاني": 0, "لاعب الرابع": 0 });
  const env = makeEnv({ ENABLED2: "true", OTD_CARD: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await onThisDayRun(env, true); // dry: the out entry IS the product
  const msg = (out.find((e) => e.kind === "otd") || {}).message || "";
  check("E3-F3-A1 year-less bullet resets the year: the stale-year sub-bullet is NOT posted", !msg.includes("لاعب الثالث"), msg.slice(0, 200));
  check("E3-F3-A2 year-less bullet resets the year: the post is about a 1990 candidate", (msg.includes("لاعب الأول") || msg.includes("لاعب الثاني")) && msg.includes("1990"), msg.slice(0, 200));
  check("E3-F3-A3 header resets the year: the مواليد sub-bullet is NOT posted", !msg.includes("لاعب الرابع"), msg.slice(0, 200));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Header-only case: the مواليد sub-bullet has the most views; on baseline
  // it inherits 1990 across the header and wins; fixed, it is dropped.
  otdFetch(WIKI_F3B, { "لاعب الخامس": 100000, "لاعب الأول": 0 });
  const env = makeEnv({ ENABLED2: "true", OTD_CARD: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await onThisDayRun(env, true);
  const msg = (out.find((e) => e.kind === "otd") || {}).message || "";
  check("E3-F3-B1 header resets the year: the cross-section sub-bullet is NOT posted", !msg.includes("لاعب الخامس"), msg.slice(0, 200));
  check("E3-F3-B2 header resets the year: the post is about the 1990 أحداث candidate", msg.includes("لاعب الأول") && msg.includes("1990"), msg.slice(0, 200));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

console.log(`\nE3 SUMMARY pass=${pass} fail=${fail}`);
if (fail) process.exitCode = 1;
