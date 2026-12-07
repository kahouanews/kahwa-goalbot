// test-wave7-q004-g3-f04-2026-12-08.mjs — Wave 7 Round 2 Q-004 (G3-F04):
// Monthly-counter refunds wrote back a STALE pre-increment value (String(n)/String(c)),
// clobbering a concurrent tick's increment. The brief's 3 sites (foPost, POTW, TOTW)
// plus 3 more found by millimetre analysis (send2 x2, ytRun) are fixed, the missing
// run__0 AP refund is added, and the ytRun throw-path refund is added.
// DEEP-RESEARCH FINDINGS (decide the brief's a/b/c):
//   (1) The PR #386 re-read "fix" (run__0/koPublish, 3 Dec) is itself a NO-OP under
//       wrapState: the per-invocation memo serves this tick's own increment, so a
//       concurrent tick's increment is STILL clobbered (node-proven in
//       repro-q004-memo.mjs: A 10->11, B 11->12, A's "re-read" returns 11, refund
//       writes 10). Every refund — including the 5 "already fixed" sites — is
//       therefore routed through the single refundMonthly() helper, which re-reads
//       the LIVE value bypassing the memo via env.STATE.raw.
//   (2) Option (a) atomic kcIncr is REJECTED with proof: kc_incr writes only the
//       DO's bare kc:<key> row; monthly keys are KV_ONLY, so every cap gate reads
//       raw KV (or the kvm: mirror) and would NEVER see a kcIncr write — the cap
//       would never trip. Section B pins this: kcIncr moves the DO value, the gate
//       still reads the old KV value. True atomicity needs a cross-repo migration
//       (DO as source of truth + every reader moved) — follow-up, not shipped.
//   (3) The residual read-then-write window (a tick landing between the live
//       re-read and the write) is accepted as bounded (P2, a few posts/month).
// Every interleave section below must FAIL on unpatched main 019cc02e and PASS fixed.
// No live network: global fetch is stubbed per section. No Facebook publishing.
import * as W from "./worker.js";
import { readFileSync } from "node:fs";
const { wrapState, kcIncr, refundMonthly, send2, foPost, ytRun, guardFlush } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };

// ---------- shared harness (proven shape: test-wave7-q002-g4-seals-2026-12-07.mjs) ----------
// ONE raw KV namespace shared by every env in a section (concurrent ticks share KV);
// each wrapState(env) call is one invocation with its OWN memo — exactly like live.
const SHARED_RAW = new Map();
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "kc_incr") { const e = st.get(K(b.k)); const live = e && !e.tomb && (!e.e || e.e > now()); const cur = live && e.v != null ? parseInt(e.v) || 0 : 0; const nv = cur + (b.by || 1); st.set(K(b.k), { v: String(nv), e: now() + (b.ttl || 172800) * 1000 }); return { ok: true, v: nv }; }
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _st: st };
}
function makeEnv(vars = {}, seeds = {}) {
  for (const [k, v] of Object.entries(seeds)) SHARED_RAW.set(k, v);
  const STATE = {
    get: async (k, _t) => { const v = SHARED_RAW.has(k) ? SHARED_RAW.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { SHARED_RAW.set(k, String(v)); },
    putBatched: async (k, v) => { SHARED_RAW.set(k, String(v)); },
    delete: async (k) => { SHARED_RAW.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, QUOTA, _store: SHARED_RAW, _doStore: _st };
  return wrapState(raw);
}
const drainGuard = async (env) => { try { await guardFlush(env); } catch {} };
const realFetch = globalThis.fetch;
const withFetch = async (stub, fn) => { globalThis.fetch = stub; try { return await fn(); } finally { globalThis.fetch = realFetch; } };
const resp = (status, body = "") => new Response(body, { status, headers: { "content-type": "application/json" } });
const MO = new Date().toISOString().slice(0, 7);
const MON = "count2:" + MO, MON1 = "count:" + MO, APK = "apcount:" + MO;

// ---------- A. refundMonthly() unit: the interleave repro from the brief ----------
// Tick A reads n, tick B increments, tick A refunds — the count must NOT drop B's increment.
{
  SHARED_RAW.clear();
  SHARED_RAW.set(MON, "10");
  const envA = makeEnv(), envB = makeEnv();
  const nA = parseInt((await envA.STATE.get(MON)) || "0") || 0;
  await envA.STATE.put(MON, String(nA + 1), { expirationTtl: 3456000 }); // A: 10 -> 11
  const nB = parseInt((await envB.STATE.get(MON)) || "0") || 0;
  await envB.STATE.put(MON, String(nB + 1), { expirationTtl: 3456000 }); // B: 11 -> 12
  await refundMonthly(envA, MON); // A refunds: live re-read must see 12, write 11
  check("A1 refundMonthly interleave: B's increment survives (12 -> 11)", SHARED_RAW.get(MON) === "11", "raw=" + SHARED_RAW.get(MON));
  // Floor at zero: refunding a 0 counter never goes negative.
  SHARED_RAW.set(MON, "0");
  await refundMonthly(envA, MON);
  check("A2 refundMonthly floor: 0 stays 0 (never negative)", SHARED_RAW.get(MON) === "0", "raw=" + SHARED_RAW.get(MON));
  // Corrupt value self-heals to 0 instead of persisting "NaN".
  SHARED_RAW.set(MON, "NaN");
  await refundMonthly(envA, MON);
  check("A3 refundMonthly corrupt: 'NaN' heals to 0", SHARED_RAW.get(MON) === "0", "raw=" + SHARED_RAW.get(MON));
  // Unwrapped env (no .raw, no memo): plain get() is already live.
  const plainStore = new Map([[MON, "5"]]);
  const plainEnv = { STATE: { get: async (k) => plainStore.get(k) ?? null, put: async (k, v) => { plainStore.set(k, String(v)); } } };
  await refundMonthly(plainEnv, MON);
  check("A4 refundMonthly unwrapped env: 5 -> 4", plainStore.get(MON) === "4", "raw=" + plainStore.get(MON));
  // Never throws, even when the store is down.
  const deadEnv = { STATE: { get: async () => { throw new Error("KV down"); }, put: async () => { throw new Error("KV down"); } } };
  let threw = false;
  try { await refundMonthly(deadEnv, MON); } catch { threw = true; }
  check("A5 refundMonthly store-down: never throws", threw === false);
}

// ---------- B. kcIncr invisibility pin — why option (a) was REJECTED ----------
// kcIncr writes the DO bare key only. Monthly keys are KV_ONLY, so the cap gate
// (STATE.get) reads raw KV / the kvm: mirror and NEVER sees the DO value.
{
  SHARED_RAW.clear();
  SHARED_RAW.set(MON, "10");
  const env = makeEnv();
  const v = await kcIncr(env, MON, 3456000);
  check("B1 kcIncr starts its OWN counter at 1 — it does not even continue the KV value (10)", v === 1, "v=" + v);
  check("B2 kcIncr is INVISIBLE to the cap gate: STATE.get still reads 10", (await env.STATE.get(MON)) === "10", "gate=" + (await env.STATE.get(MON)));
  check("B3 kcIncr must never be used for monthly counters (design pin)", SHARED_RAW.get(MON) === "10", "raw=" + SHARED_RAW.get(MON));
}

// ---------- C. send2 interleave: Make refusal must not clobber a concurrent tick ----------
{
  SHARED_RAW.clear();
  SHARED_RAW.set(MON, "10");
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://make.test/hook2" });
  const out = [];
  const r = await withFetch(async (url) => {
    if (String(url).startsWith("https://make.test/hook2")) {
      SHARED_RAW.set(MON, "12"); // tick B's increment lands between A's increment and A's refund
      return resp(500, "webhook refused");
    }
    return resp(404, "");
  }, () => send2(env, "test", "هذا منشور اختبار", false, out, ""));
  check("C1 send2 make_failed: refused (not delivered)", r.delivered === false && r.why === "make_failed", JSON.stringify(r));
  check("C2 send2 make_failed interleave: counter is 11, not 10", SHARED_RAW.get(MON) === "11", "raw=" + SHARED_RAW.get(MON));
  await drainGuard(env);
  // Success control: an accepted webhook keeps the increment (no refund at all).
  SHARED_RAW.clear();
  SHARED_RAW.set(MON, "10");
  const env2 = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://make.test/hook2" });
  const r2 = await withFetch(async (url) => (String(url).startsWith("https://make.test/hook2") ? resp(200, "{}") : resp(404, "")), () => send2(env2, "test", "هذا منشور اختبار", false, [], ""));
  check("C3 send2 accepted: delivered via make", r2.delivered === true && r2.via === "make", JSON.stringify(r2));
  check("C4 send2 accepted: counter stays 11 (increment kept)", SHARED_RAW.get(MON) === "11", "raw=" + SHARED_RAW.get(MON));
  await drainGuard(env2);
}

// ---------- D. foPost interleave: the worst surviving site (failover vs recovering worker) ----------
{
  SHARED_RAW.clear();
  SHARED_RAW.set(MON1, "10");
  const env = makeEnv({ MAKE_WEBHOOK: "https://make.test/hook" });
  const ev = { kind: "goal", actor: "test", eventTime: new Date().toISOString(), uri: "test://q004-ev1", message: "هدف تجريبي", full: "هدف تجريبي" };
  const r = await withFetch(async (url) => {
    if (String(url).startsWith("https://make.test/hook")) {
      SHARED_RAW.set(MON1, "12"); // recovering worker's tick increments between foPost's increment and refund
      return resp(500, "webhook refused");
    }
    return resp(404, "");
  }, () => foPost(env, ev));
  check("D1 foPost make_failed: returns 'failed' (retryable)", r === "failed", "r=" + r);
  check("D2 foPost make_failed interleave: counter is 11, not 10", SHARED_RAW.get(MON1) === "11", "raw=" + SHARED_RAW.get(MON1));
  await drainGuard(env);
}

// ---------- E. ytRun interleave (dormant HIGHLIGHTS path — verify by test only) ----------
{
  SHARED_RAW.clear();
  const CH = "UCTv-XvfzLX3i4IGWAm4sbmA";
  SHARED_RAW.set(MON, "10");
  SHARED_RAW.set("ytinit:" + CH, "1");
  const env = makeEnv({ HIGHLIGHTS: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://make.test/hook2" });
  const nowIso = new Date().toISOString();
  const rss = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:videoId>vidq004</yt:videoId><title>Real Madrid vs Barcelona | Highlights</title><link rel="alternate" href="https://www.youtube.com/watch?v=vidq004"/><published>${nowIso}</published></entry></feed>`;
  const out = await withFetch(async (url) => {
    const u = String(url);
    if (u.includes("youtube.com/feeds/videos.xml?channel_id=" + CH)) return new Response(rss, { status: 200, headers: { "content-type": "application/xml" } });
    if (u.startsWith("https://make.test/hook2")) { SHARED_RAW.set(MON, "12"); return resp(500, "webhook refused"); }
    return resp(404, "");
  }, () => ytRun(env, false));
  check("E1 ytRun make_fail: video offered (out has 1 entry) but NOT posted", out.length === 1 && SHARED_RAW.get("yt:vidq004") == null, "out=" + out.length + " yt:=" + SHARED_RAW.get("yt:vidq004"));
  check("E2 ytRun make_fail interleave: counter is 11, not 10", SHARED_RAW.get(MON) === "11", "raw=" + SHARED_RAW.get(MON));
  check("E3 ytRun make_fail: no ytm: marker sealed (retryable next tick)", SHARED_RAW.get("ytm:h:realmadrid|barcelona") == null, "marker=" + SHARED_RAW.get("ytm:h:realmadrid|barcelona"));
  await drainGuard(env);
}

// ---------- F. Static source checks: the whole refund class, not one site ----------
// (POTW/TOTW live inside awardsTick and run__0's AP branch needs a full feed loop:
//  both are covered by the identical helper behaviour in A + these wiring checks.)
{
  const src = readFileSync("./worker.js", "utf8");
  const stale = (src.match(/env\.STATE\.put\((mon|apk), String\((n|c)\)/g) || []);
  check("F1 no stale monthly write-back remains anywhere (String(n)/String(c) refunds)", stale.length === 0, JSON.stringify(stale));
  const calls = (src.match(/await refundMonthly\(env, (mon|apk|monYt)\);/g) || []);
  check("F2 all 13 refund sites call refundMonthly (POTW/TOTW/foPost x2/run__0 x2/ytRun x2/koPublish x2/send2 x2/album)", calls.length === 13, "calls=" + calls.length);
  check("F3 run__0 AP refusal refunds apk (the missing refund)", src.includes('if (!apRes.accepted) { await refundMonthly(env, apk); await capUndo(env, capRes && capRes.dayKey);'), "run__0 AP branch");
  check("F4 ytRun throw path refunds only what it incremented (counted2 guard)", src.includes("if (counted2 && monYt) { try { await refundMonthly(env, monYt); } catch {} }"), "ytRun catch");
  check("F5 no monthly increment was routed through kcIncr (cap-gate visibility)", !/kcIncr\(env, "(count2?:|apcount:)/.test(src), "kcIncr on a monthly key");
  const rmw = (src.match(/env\.STATE\.put\((mon|apk), String\((n|c|apn) \+ 1\)/g) || []);
  check("F6 increments stay RMW by design (residual race accepted, bounded P2 — see header)", rmw.length >= 9, "rmw increments=" + rmw.length);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
