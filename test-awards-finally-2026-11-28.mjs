// 4-2 P0 (Fable chunk 2, F-wave round 2 batch 1-D) — SPLIT VERDICT on re-check
// against current main f0137932 (see D-chunk2b-REPORT.md for the full evidence).
//
// awardsTick's claim->publish span is try/finally — `posted` is set only on
// `bp === true` (POTW L4724, TOTW L4798) or Make-accepted (L4734/L4808). A
// throw AFTER a verified publish leaves `posted === false`, so the finally
// (L4738/L4812) releases the 30-day claim AND refunds the day-cap slot.
//
// The finding named TWO post-publish throw paths. Re-verified live:
//  (1) LEG TAILS — DEAD, no fix. Every publisher's post-publish bookkeeping
//      is `env.STATE.put` / `kcIncr` / `bumpOkDay` — and in production env is
//      ALWAYS the wrapState wrapper (scheduled L13227, fetch L13271), whose
//      S.put NEVER throws (DO path try/catch, kvPut swallows raw-put errors
//      and returns false, KV-budget path try/catch) and whose S.get never
//      throws (fill's every await is try/catch'd). kcIncr/bumpOkDay/coolMark
//      never throw either (all try/catch internally). A leg's post-publish
//      bookkeeping CANNOT throw, so the per-leg catch can never convert a
//      verified publish into a retry. Part (B) below is the tripwire pin for
//      this: a raw-KV put fault is absorbed by the wrapper (true, no double
//      publish) on unpatched AND patched code — if wrapState ever stops
//      absorbing, this pin FAILS and the dead half is live again.
//  (2) FORCE BLOCK — PARTIAL (hardening), fixed here. bufferPost's `force`
//      block (L6979-6980) runs AFTER `published = ok === true` (L6977) and
//      after the send, and its JSON.parse is the ONE unguarded thrower left:
//      it fires only on corrupt JSON in the provider value (sok/hok/x),
//      which the worker only ever writes via JSON.stringify ("x" is never
//      written, so it reads null and parses fine). Not producible by the
//      worker today — and via awardsTick it cannot fire at all (POTW/TOTW
//      images are "" placeholders, so the force block's `image &&` guard
//      skips it). The fix guards the block (diagnostic-only: FORCE_LAST +
//      force_log write) so a verified publish can never be lost to a
//      bookkeeping throw, for ANY caller. Part (A) below discriminates on
//      exactly this: a corrupt "x" value makes bufferPost THROW pre-fix.
//
// Parts: (A) bufferPost level, force block with corrupt provider JSON
// (discriminating — fails pre-fix); (B) bufferPost level, leg tail with a
// raw-KV put fault (tripwire pin — passes pre- and post-fix by design);
// (C) awardsTick happy path (pin — the fix must not break the awards path).
// No network: fetch is stubbed per host; KV is an in-memory store.
import { bufferPost, awardsTick, claimOnce, wrapState } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

// ---------- mock Durable Object (same shape as test-subrequest-budget-2026-11-25) ----------
function makeDo() {
  const st = new Map();
  async function handle(b) {
    if (b.op === "kc_mget") {
      const m = {};
      for (const k of (b.keys || []).slice(0, 128)) { const e = st.get("kc:" + k); if (e && (!e.e || e.e > Date.now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; }
      return { ok: true, m };
    }
    if (b.op === "kc_put") { st.set("kc:" + b.k, { v: String(b.v), e: b.ttl ? Date.now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") {
      for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set("kc:" + k, { v: String(v), e: ttl ? Date.now() + ttl * 1000 : 0 }); }
      return { ok: true, n: (b.items || []).length };
    }
    if (b.op === "kc_claim") {
      const e = st.get("kc:" + b.k);
      if (e && !e.tomb && (!e.e || e.e > Date.now())) return { ok: false, v: e.v };
      st.set("kc:" + b.k, { v: String(b.v || "1"), e: Date.now() + (b.ttl || 43200) * 1000 });
      return { ok: true };
    }
    if (b.op === "kc_claims") {
      const results = [];
      for (const it of (b.items || []).slice(0, 128)) {
        const e = st.get("kc:" + it.k);
        if (e && !e.tomb && (!e.e || e.e > Date.now())) results.push({ ok: false, v: e.v });
        else { st.set("kc:" + it.k, { v: String(it.v || "1"), e: Date.now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); }
      }
      return { ok: true, results };
    }
    if (b.op === "kc_del") { st.set("kc:" + b.k, { tomb: 1, e: Date.now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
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

function makeEnv(vars = {}, throwPut = null) {
  const store = new Map();
  const putLog = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { putLog.push(k); if (throwPut && throwPut(k)) throw new Error("KV put failed: " + k); store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ...vars, STATE, QUOTA };
  return { env: wrapState(raw), store, doStore: _st, putLog };
}

// ---------- counting fetch stub ----------
const counts = {};
const resetCounts = () => { for (const k of Object.keys(counts)) delete counts[k]; };
const bump = (b) => { counts[b] = (counts[b] || 0) + 1; };
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const textResp = (t, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "text/html" }, text: async () => t, json: async () => ({}) });
const UEFA_HTML = "<h3>Matchday 5</h3><p>Kylian Mbappé (<b>Real Madrid</b> 4-1 FC Barcelona)</p>";
const fmLeague = () => ({
  fixtures: {
    fixtureInfo: { activeRound: { roundId: 6 } },
    allMatches: Array.from({ length: 18 }, (_, i) => ({ id: 6105001 + i, round: 5, status: { finished: true } })),
  },
});
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("uefa.com/uefachampionsleague/news/")) { bump("uefa"); return textResp(UEFA_HTML); }
  if (u.includes("fotmob.com/api/data/leagues?id=42")) { bump("fmLeague"); return jsonResp(fmLeague()); }
  if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) { bump("fmDetails"); return jsonResp({}); }
  if (u.includes("api.buffer.com")) {
    bump("buffer");
    return jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } });
  }
  if (u.includes("zernio.com/api/v1/posts")) {
    bump("zernio");
    if (opts && opts.method === "POST") return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }, 201);
    return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } });
  }
  if (u.includes("make.example.com/hook")) {
    bump("make");
    return { ok: false, status: 500, headers: { get: () => "text/plain" }, text: async () => "make down", json: async () => ({}) };
  }
  throw new Error("unexpected fetch: " + u);
};

const KO_TEXT = "🔔 انطلاق المباراة: ريال مدريد ضد آيندهوفن — 🏆 دوري أبطال أوروبا";
const SIMPLE_IMG = "https://res.cloudinary.com/l7scqr2u/image/upload/q_87/kahwa_goal.jpg";
const POTW_KEY = "awards:potw:2026-27:5";
const today = () => new Date().toISOString().slice(0, 10);

// ---- (A) DISCRIMINATING: force block with corrupt provider JSON ----
// force_pub=buffer, Buffer publishes, then the force block reads key "x"
// (the provider slot for non-shapeless/hermoso forces), which holds corrupt
// JSON "{". Pre-fix: JSON.parse throws out of bufferPost AFTER the send, so
// the caller sees a failure for a verified publish. Post-fix: the diagnostic
// block is guarded — bufferPost returns true.
{
  resetCounts();
  const { env, putLog, store } = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "k" });
  store.set("force_pub", "buffer");
  store.set("x", "{"); // corrupt JSON in the provider slot (worker never writes this; operator data)
  let threw = null, result = undefined;
  try { result = await bufferPost(env, KO_TEXT, SIMPLE_IMG); }
  catch (e) { threw = e; }
  check("(A) force block corrupt JSON: bufferPost does NOT throw after the send", threw === null, threw ? String(threw && threw.message || threw) : "");
  check("(A) force block corrupt JSON: bufferPost returns true (verified publish)", result === true, String(result));
  check("(A) force block corrupt JSON: Buffer published exactly once", counts.buffer === 1, JSON.stringify(counts));
  check("(A) force block corrupt JSON: no second leg tried (Zernio 0)", (counts.zernio || 0) === 0, JSON.stringify(counts));
  // NOTE: with corrupt JSON the force_log put is never reached (FORCE_LAST was
  // never built) — the publish surviving is the fix; the log write is proven
  // by the valid-JSON case below.
}

// ---- (A2) force block, valid provider JSON: the diagnostic log still lands ----
// Same path, store "x" = "null" (valid). The guarded block must still write
// force_log:buffer — the fix must not neuter the diagnostics.
{
  resetCounts();
  const { env, putLog, store } = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "k" });
  store.set("force_pub", "buffer");
  store.set("x", "null");
  const result = await bufferPost(env, KO_TEXT, SIMPLE_IMG);
  check("(A2) force block valid JSON: bufferPost returns true", result === true, String(result));
  check("(A2) force block valid JSON: Buffer published exactly once", counts.buffer === 1, JSON.stringify(counts));
  check("(A2) force block valid JSON: the force_log write was attempted", putLog.includes("force_log:buffer"), JSON.stringify(putLog));
}

// ---- (B) TRIPWIRE PIN (passes pre- AND post-fix by design): leg tail ----
// Buffer publishes, then the raw-KV put for "bok" throws. The wrapState
// wrapper absorbs it (kvPut swallows raw errors; S.put never throws), so
// bufferPost returns true and Zernio never runs — on unpatched code too.
// This pins the DEAD half of 4-2: if wrapState ever stops absorbing, this
// pin FAILS and the leg-tail double-post is live again. It is NOT a test of
// the force-block fix.
{
  resetCounts();
  const { env, store } = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "k", ZERNIO_ON: "true", ZERNIO_KEY: "k" }, (k) => k === "bok");
  const result = await bufferPost(env, KO_TEXT, SIMPLE_IMG);
  check("(B) leg-tail pin: bufferPost returns true (verified publish)", result === true, String(result));
  check("(B) leg-tail pin: Buffer published exactly once", counts.buffer === 1, JSON.stringify(counts));
  check("(B) leg-tail pin: Zernio NOT called — no double publish", (counts.zernio || 0) === 0, JSON.stringify(counts));
  check("(B) leg-tail pin: no zok marker (the duplicate leg never ran)", !store.has("zok"), JSON.stringify([...store.keys()]));
}

// ---- (C) PIN: awardsTick happy path still posts + holds claim + keeps cap ----
{
  resetCounts();
  const { env } = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "k", MAKE_WEBHOOK2: "https://make.example.com/hook" });
  const out = await awardsTick(env);
  check("(C) awardsTick: POTW posted", out.potw && out.potw.posted === true, JSON.stringify(out.potw));
  check("(C) awardsTick: POTW via the Buffer chain", typeof (out.potw && out.potw.via) === "string" && out.potw.via.startsWith("buffer:"), JSON.stringify(out.potw));
  check("(C) awardsTick: Buffer published exactly once", counts.buffer === 1, JSON.stringify(counts));
  check("(C) awardsTick: Make fallback NEVER called", (counts.make || 0) === 0, JSON.stringify(counts));
  check("(C) awardsTick: TOTW did not publish (slot-short, no details)", out.totw && out.totw.err === "totw_slot_short_GK", JSON.stringify(out.totw));
  const reprobe = await claimOnce(env, POTW_KEY, 30 * 86400, "awards");
  check("(C) awardsTick: 30-day claim HELD (re-probe loses the claim)", reprobe === false, String(reprobe));
  check("(C) awardsTick: day-cap slot KEPT (pday == 1, no refund)", (await env.STATE.get("pday:" + today())) === "1", JSON.stringify(await env.STATE.get("pday:" + today())));
}

console.log(`\nAWARDS-FINALLY: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
