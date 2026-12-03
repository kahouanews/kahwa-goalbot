// test-ht-ft-dedupe-ttl-2026-11-25.mjs — duplicate Sabah–Barcelona HT, 25 Nov 2026.
//
// Incident (verified by the parent agent via its own CLI `post read`):
//   Sabah–Barcelona HT posted TWICE — original 19:32 CET (122114394927518080)
//   + duplicate 20:13 CET (122114403189518080), byte-identical caption + the
//   same 0–1 card, published in the 72nd minute when the live score was 1–4.
//   The duplicate is still live (no deletion ordered).
//   The Bluesky actor ucl.goalbot.dev has EXACTLY ONE HALFTIME item for this
//   match (indexedAt 2026-11-25T18:32:32Z) — so the duplicate is a
//   RE-PROCESSING of the same item, not a second event.
//   The guard log showed the dedupe blocking re-attempts (feed `dup_event`
//   18:41:38Z, mustCover `mc_skip` 18:41/18:42/18:44/18:54Z) and then NOTHING
//   blocking the 19:13:36Z re-post.
//
// Root cause (repo main fb6b8c18): HT/FT/RED dedupe claims use a 30-min TTL —
//   feed path worker.js L2695 (`kind === "goal" ? 6*3600 : 30*60`) and
//   mustCover path L5471 (same ternary). The original HT claim (~18:32Z)
//   expired ~19:02Z; the feed keeps re-firing the same HT actor item while
//   it stays in the actor window, so the next re-attempt after expiry
//   (19:13Z, 41 min after the original) sailed through claimOnce. Same
//   lesson as the 24 Nov Ronaldo goal duplicate (37 min -> goals got 6h,
//   comment at L2695) — HT never got the same treatment. FT and RED share
//   the hole (same ternary, same re-fire shape) and are fixed in the same PR.
//
// Fix: one helper `evClaimTtl(kind)` — 6h for goal/ht/ft/red, 30 min for
//   the rest (KO keeps 30 min here: it is already covered by the 6h
//   ko:shared: key) — used at all five call sites (feed ev: + minute
//   claims, mustCover evK2 + evK3 + minute claims). The v89 orphan
//   rationale does not re-open: publish happens in the same tick as the
//   claim, and the Bellingham try/catch releases every claim on any throw
//   between claim and publish — a held claim can only block a retry of the
//   same single-instance event (one HT and one FT per match; reds are
//   per-player/minute keys), never a different legitimate post.
//
// What this file proves (FAILS on old code, PASSES on new code):
//   (A) evClaimTtl values per kind.
//   (B) Feed path: the HT ev: claim is written with a 6h TTL (21600).
//   (C) mustCover path: HT/FT/RED ev: (+ minute) claims are written with
//       a 6h TTL (21600) — the raw-KV _puts record, same standard as the
//       goal fix (test-dup-goal-fix A5).
//   (D) Time-travel replay of the incident shape through the REAL publish
//       function (mcPublish): HT claimed at T, the IDENTICAL event
//       re-attempted at T+41 min — old code posts twice, new code blocks
//       the second. Same for FT. The replay goes through the Make
//       fallback on purpose: live, the original HT went out via Make
//       (that is the only way a byte-identical re-post could pass the
//       1h pub: claim, which a Buffer post would still hold at 41 min),
//       so the mock Buffer leg fails and Make accepts — the pub: claim
//       is released, and the ev: claim is the only guard left, exactly
//       as live. A feed-path literal T+41 replay is NOT faithful here:
//       run__0's MAX_AGE/HWM filters drop a 41-min-old item before it
//       reaches claimOnce, so the claim layer is replayed through
//       mcPublish, which shares the ev: claim with the feed path.
//   (E) Source-level: all five call sites use evClaimTtl; no bare
//       goal-only conditional remains; the in-flight mc claimKey stays
//       30 min (it is re-written with 1 day after a successful publish)
//       and pub: stays 1h (deliberate, unchanged).
//
// Run: node test-ht-ft-dedupe-ttl-2026-11-25.mjs
import { mustCoverTick, run as runFeed, mcPublish, mcGoalKey, goalEvKey, evKey, sha16, claimOnce, setDoQPct, getDoQPct, koFmKey, koSharedKey } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// evClaimTtl is NEW in this fix: resolve it dynamically so the file fails
// with clear per-check messages on old code (instead of an import error)
// and sections B–E still run and fail on their own TTL assertions.
const mod = await import("./worker.js");
const evClaimTtl = mod.evClaimTtl;

const realFetch = globalThis.fetch;
const realNow = Date.now;
const LIGUE1 = "ligue1.goalbot.dev";

// Mock env: same pattern as test-ht-dedupe.mjs / test-ht-canonical.mjs
// (Map KV; KV_BUDGET "false" skips the KV-budget gate in claimOnce).
// put() records [key, opts] so the TTL policy can be asserted.
function makeEnv(vars = {}) {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}

// Mock Durable Object (healthy): same shape as test-ht-dedupe.mjs.
// Its clock is Date.now(), so a fake Date.now drives claim expiry.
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
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make" };
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();

// ---------- (A) Units: the TTL decision ----------
console.log("== A. evClaimTtl values ==");
{
  check("A1 evClaimTtl is exported", typeof evClaimTtl === "function", typeof evClaimTtl);
  check("A2 ht -> 6h (21600)", typeof evClaimTtl === "function" && evClaimTtl("ht") === 21600, String(typeof evClaimTtl === "function" && evClaimTtl("ht")));
  check("A3 ft -> 6h (21600)", typeof evClaimTtl === "function" && evClaimTtl("ft") === 21600, String(typeof evClaimTtl === "function" && evClaimTtl("ft")));
  check("A4 red -> 6h (21600)", typeof evClaimTtl === "function" && evClaimTtl("red") === 21600, String(typeof evClaimTtl === "function" && evClaimTtl("red")));
  check("A5 goal -> 48h (172800, Pass A 2026-11-29: the seal must outlive midnight)", typeof evClaimTtl === "function" && evClaimTtl("goal") === 172800, String(typeof evClaimTtl === "function" && evClaimTtl("goal")));
  check("A6 ko -> 30 min (1800, unchanged: 6h ko:shared: key covers it)", typeof evClaimTtl === "function" && evClaimTtl("ko") === 1800, String(typeof evClaimTtl === "function" && evClaimTtl("ko")));
  check("A7 var/pen -> 6h (21600, P2-28)", typeof evClaimTtl === "function" && evClaimTtl("var") === 21600 && evClaimTtl("pen") === 21600, String(typeof evClaimTtl === "function" && evClaimTtl("var"))); // 2026-11-27 (P2-28): var/pen join the 6h set (same single-instance-per-match rationale as reds)
}

// ---------- (B) Feed path: HT claim TTL (Ligue 1 Nice fixture, proven harness) ----------
const G = (time, isHome, name, hs, as) => ({ type: "Goal", time, timeStr: String(time), isHome, isGoal: true, player: { name }, homeScore: hs, awayScore: as });
const FIX_NICE = { fmId: "6000001", home: "Nice", away: "Paris Saint-Germain", hs: 1, as: 2, text: "⏸️ HALFTIME. Nice 1–2 Paris Saint-Germain. Ligue 1",
  goals: [G(12, true, "Evann Guessand", 0, 0), G(23, false, "Ousmane Dembélé", 1, 0), G(38, false, "Bradley Barcola", 1, 1)] };
const detFor = (fix) => ({
  header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "HT", long: "HT" } },
    teams: [{ name: fix.home, score: fix.hs }, { name: fix.away, score: fix.as }] },
  content: { matchFacts: { events: { events: [...fix.goals].reverse() } } },
});
const seedMcDay = async (env, fix) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fix.fmId, fmId: fix.fmId, lg: "fra.1" }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};
const seedGoalMarkers = async (env, fix) => {
  // Production state at HT (2026-11-29 audit Pass A, E2/E6): markers AND
  // score keys — see test-ht-canonical.mjs seedGoalMarkers. The goals
  // array is chronological, so running per-side counts are the post-goal
  // scores.
  let h = 0, a = 0;
  for (let i = 0; i < fix.goals.length; i++) {
    const g = fix.goals[i];
    await env.STATE.put(mcGoalKey(fix.fmId, g, fix.home, fix.away, i), "1");
    if (g.isHome) h++; else a++;
    await env.STATE.put(goalEvKey(fix.fmId, h + "-" + a), "feed:" + g.time);
  }
};
let ligue1Posts = [];
const posted = []; // captured Buffer post texts, in order
let makeCalls = 0; // accepted Make handoffs, in order
let fetchMode = "buffer-ok"; // "buffer-ok" | "make-only"
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: LIGUE1 }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  const mDet = u.match(/matchDetails\?matchId=(\d+)/);
  if (mDet) return { ok: true, json: async () => (mDet[1] === FIX_NICE.fmId ? detFor(FIX_NICE) : null) };
  if (u.includes("matches?date=")) return { ok: true, json: async () => ({ leagues: [{ name: "Ligue 1", ccode: "FRA", matches: [{ id: +FIX_NICE.fmId, home: { name: FIX_NICE.home }, away: { name: FIX_NICE.away }, status: { started: true, finished: false } }] }] }) };
  if (u.includes("api.buffer.com")) {
    if (fetchMode === "make-only") return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("hook.example")) { makeCalls++; return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '{"post_id":"122114394927518080"}' }; }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes(LIGUE1)) return { ok: true, json: async () => bskyFeed(ligue1Posts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const htPosts = (from) => posted.slice(from).filter((t) => t.includes("نهاية الشوط الأول"));

console.log("== B. feed path: HT ev: claim TTL ==");
{
  fetchMode = "buffer-ok";
  ligue1Posts = [{ uri: "ht-b", at: iso(5), text: FIX_NICE.text }];
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, FIX_NICE); await seedGoalMarkers(env, FIX_NICE);
  await env.STATE.put("last:" + LIGUE1, iso(10));
  // 2026-11-29 (Auxerre KO-order fix): seed the KO seal directly in raw KV
  // before the feed HT tick — in production the detector posted the KO at
  // kickoff, so the seal exists; this test never runs the detector. A
  // claimOnce seed would be invisible to the gate's claimHeld probe when
  // D1 is off (claimOnce writes the mock DO, claimHeld reads raw KV only).
  // Fixture: Nice vs Paris Saint-Germain, fmId 6000001; day = the feed
  // item's indexed day (today) + the day before (koSealedFor checks both).
  for (const d of [ymdOf(new Date()), ymdOf(new Date(Date.now() - 86400000))]) {
    await env.STATE.put(koFmKey(d, FIX_NICE.fmId), "1", { expirationTtl: 6 * 3600 });
    await env.STATE.put(koSharedKey(FIX_NICE.home, FIX_NICE.away, d), "1", { expirationTtl: 6 * 3600 });
  }
  const mark0 = posted.length;
  const out = await runFeed(env, false);
  check("B1 feed posts exactly 1 HT", htPosts(mark0).length === 1, JSON.stringify(out.map((o) => (o.message || "").slice(0, 60))));
  check("B2 canonical key ev:ht:fm6000001 claimed", (await env.STATE.get("ev:ht:fm6000001")) != null);
  const canonPuts = env._puts.filter(([k, o]) => k === "ev:ht:fm6000001" && o && o.expirationTtl === 21600);
  check("B3 feed HT ev: claim written with 6h TTL (21600)", canonPuts.length >= 1, JSON.stringify(env._puts.filter(([k]) => k.startsWith("ev:ht")).map(([k, o]) => [k, o && o.expirationTtl])));
  const shortPuts = env._puts.filter(([k, o]) => k === "ev:ht:fm6000001" && o && o.expirationTtl === 1800);
  check("B4 no 30-min write for the HT ev: claim", shortPuts.length === 0, JSON.stringify(shortPuts));
}

// ---------- (C) mustCover path: HT/FT/RED claim TTLs (raw-KV _puts) ----------
// Direct mcPublish calls (no FotMob/ESPN needed): the ev: claims happen
// before publish, so the TTL written is the production policy.
const CARD_SABAH = { home: "صباح", away: "برشلونة", homeEn: "Sabah FA", awayEn: "Barcelona", hs: 0, as: 1, lgEn: "UEFA Champions League" };
const HT_SABAH = "⏸️ نهاية الشوط الأول\n\n🔸 صباح: 0\n🔸 برشلونة: 1\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور";
const FT_SABAH = "🏁 نهاية المباراة بفوز برشلونة على صباح\n\n🔸 صباح: 0\n🔸 برشلونة: 1\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور"; // scoreline is a test fixture, not the live result
const RED_SABAH = "🟥 بطاقة حمراء في الدقيقة 50\n\n🔸 صباح: 0\n🔸 برشلونة: 1\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور";

console.log("== C. mustCover path: HT/FT/RED claim TTLs ==");
{
  fetchMode = "buffer-ok";
  // C1: HT — canonical key + text key, both 6h.
  const env = makeEnv(BASE_ENV);
  const r = await mcPublish(env, HT_SABAH, "ht", true, { id: "fm9000001" }, "mcht:9000001", false, { ...CARD_SABAH });
  check("C1 HT mcPublish posts", r === true, String(r));
  const ht6 = env._puts.filter(([k, o]) => k === "ev:ht:fm9000001" && o && o.expirationTtl === 21600);
  check("C2 HT evK2 (canonical) written with 6h TTL (21600)", ht6.length >= 1, JSON.stringify(env._puts.filter(([k]) => k.startsWith("ev:ht")).map(([k, o]) => [k, o && o.expirationTtl])));
  const htTextK = "ev:" + (await sha16(evKey("ht", HT_SABAH)));
  const ht3 = env._puts.filter(([k, o]) => k === htTextK && o && o.expirationTtl === 21600);
  check("C3 HT evK3 (text key) written with 6h TTL (21600)", ht3.length >= 1, htTextK);
  // C4: FT — canonical key 6h.
  const envF = makeEnv(BASE_ENV);
  const rF = await mcPublish(envF, FT_SABAH, "ft", true, { id: "fm9000002" }, "mcft:9000002", false, { ...CARD_SABAH });
  check("C4 FT mcPublish posts", rF === true, String(rF));
  const ft6 = envF._puts.filter(([k, o]) => k === "ev:ft:fm9000002" && o && o.expirationTtl === 21600);
  check("C5 FT evK2 (canonical) written with 6h TTL (21600)", ft6.length >= 1, JSON.stringify(envF._puts.filter(([k]) => k.startsWith("ev:ft")).map(([k, o]) => [k, o && o.expirationTtl])));
  // C6: RED — ev: + minute keys, all 6h.
  const envR = makeEnv(BASE_ENV);
  const rR = await mcPublish(envR, RED_SABAH, "red", true, { id: "fm9000003" }, "mcred:9000003", false, { ...CARD_SABAH });
  check("C6 RED mcPublish posts", rR === true, String(rR));
  const redEvK = "ev:" + (await sha16(evKey("red", RED_SABAH)));
  const red6 = envR._puts.filter(([k, o]) => k === redEvK && o && o.expirationTtl === 21600);
  check("C7 RED evK2 written with 6h TTL (21600)", red6.length >= 1, redEvK);
  const redMin6 = envR._puts.filter(([k, o]) => k !== redEvK && k.startsWith("ev:") && o && o.expirationTtl === 21600);
  check("C8 RED minute keys written with 6h TTL (21600)", redMin6.length >= 1, JSON.stringify(envR._puts.filter(([k]) => k.startsWith("ev:")).map(([k, o]) => [k.slice(0, 12), o && o.expirationTtl])));

  // C9: claimOnce honours the TTL through the DO: a 6h claim is still
  // held 41 min later, a 30-min claim is not. (Direct proof of the
  // expiry math behind the incident: 18:32Z + 30 min = ~19:02Z expiry,
  // re-attempt 19:13Z = 41 min.)
  setDoQPct(0);
  const envD = makeEnv(BASE_ENV); envD.QUOTA = makeDo().QUOTA;
  const T0 = Date.parse("2026-11-25T18:32:32Z");
  Date.now = () => T0;
  try {
    check("C9a claimOnce takes the 6h HT claim at T0", (await claimOnce(envD, "ev:ht:fm9000009", typeof evClaimTtl === "function" ? evClaimTtl("ht") : 1800, "mustcover")) === true);
    Date.now = () => T0 + 41 * 60000;
    check("C9b same claim refused at T0+41 min (6h TTL still alive)", (await claimOnce(envD, "ev:ht:fm9000009", 21600, "mustcover")) === false);
    check("C9c a 30-min claim would be free at T0+41 min (old policy)", (await claimOnce(envD, "ev:ht:fm9000019", 1800, "mustcover")) === true);
  } finally { Date.now = realNow; }
}

// ---------- (D) Time-travel replay: identical HT/FT at T and T+41 min ----------
console.log("== D. incident replay: T+41 min re-attempt posts once ==");
{
  fetchMode = "make-only";
  setDoQPct(0);
  check("D0 DO usage signal is 0 (DO claim path live)", getDoQPct() === 0, String(getDoQPct()));
  const T0 = Date.parse("2026-11-25T18:32:32Z"); // the real HT indexedAt
  // D1–D3: HT. First post via Make (pub: released, as live); re-attempt
  // 41 min later must NOT post again.
  const env = makeEnv(BASE_ENV); env.QUOTA = makeDo().QUOTA;
  Date.now = () => T0;
  try {
    const m0 = makeCalls;
    const r1 = await mcPublish(env, HT_SABAH, "ht", true, { id: "fm9000011" }, "mcht:9000011", false, { ...CARD_SABAH });
    check("D1 HT posts at T0 (via Make)", r1 === true && makeCalls - m0 === 1, `r=${r1} makeCalls+${makeCalls - m0}`);
    Date.now = () => T0 + 41 * 60000; // 19:13:36Z, the live duplicate's time
    const r2 = await mcPublish(env, HT_SABAH, "ht", true, { id: "fm9000011" }, "mcht:9000011", false, { ...CARD_SABAH });
    check("D2 HT re-attempt at T0+41 min does NOT post (ev: claim alive)", r2 === false && makeCalls - m0 === 1, `r=${r2} makeCalls+${makeCalls - m0}`);
    check("D3 HT re-attempt reports posted:false", r2 === false);
  } finally { Date.now = realNow; }
  // D4–D5: FT, same shape (the same hole, same fix).
  const envF = makeEnv(BASE_ENV); envF.QUOTA = makeDo().QUOTA;
  Date.now = () => T0;
  try {
    const m0 = makeCalls;
    const r1 = await mcPublish(envF, FT_SABAH, "ft", true, { id: "fm9000012" }, "mcft:9000012", false, { ...CARD_SABAH });
    check("D4 FT posts at T0 (via Make)", r1 === true && makeCalls - m0 === 1, `r=${r1} makeCalls+${makeCalls - m0}`);
    Date.now = () => T0 + 41 * 60000;
    const r2 = await mcPublish(envF, FT_SABAH, "ft", true, { id: "fm9000012" }, "mcft:9000012", false, { ...CARD_SABAH });
    check("D5 FT re-attempt at T0+41 min does NOT post (ev: claim alive)", r2 === false && makeCalls - m0 === 1, `r=${r2} makeCalls+${makeCalls - m0}`);
  } finally { Date.now = realNow; }
}

// ---------- (E) Source-level: one TTL decision, no leftovers ----------
console.log("== E. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("E1 feed ev: claim uses evClaimTtl", src.includes("claimOnce(env, evK, evClaimTtl(kind)"));
  check("E2 feed minute claims use evClaimTtl", src.includes("claimMinKeys(env, kind, ar, actor, evClaimTtl(kind), kind === \"goal\" ? goalScore : \"\", new Date(p.indexedAt).toISOString().slice(0, 10))")); // 2026-11-27 (audit E1): + verified post-goal score for goals; 2026-11-29 (audit Pass A, E2): + fixture event day
  check("E3 mustCover evK2 uses evClaimTtl", src.includes("claimOnce(env, evK2, evClaimTtl(kind)"));
  check("E4 mustCover evK3 (HT text key) uses evClaimTtl", src.includes("claimOnce(env, evK3, evClaimTtl(kind)"));
  check("E5 mustCover minute claims use evClaimTtl", src.includes('claimMinKeys(env, kind, ar, "mustcover", evClaimTtl(kind), score, evDay)')); // 2026-11-27 (audit E1): + post-goal score; 2026-11-29 (audit Pass A, E2): + fixture event day
  check("E6 no bare goal-only TTL conditional remains", !src.includes('kind === "goal" ? 6 * 3600 : 30 * 60'));
  check("E7 evClaimTtl is exported", src.includes("evClaimTtl") && (mod.evClaimTtl !== undefined || src.includes("evKey, evClaimTtl,")));
  check("E8 mc claimKey stays 30 min (in-flight guard only; 1-day marker after publish)", src.includes("claimOnce(env, claimKey, 30 * 60"));
  check("E9 pub: stays 1h (deliberate, unchanged) for the text-derived key", src.includes("claimOnce(env, pubK, dedupKey ? 12 * 3600 : 3600)")); // G4-01 (2026-12-03): the 1h text-derived key is UNCHANGED (else branch) — the 12h applies ONLY when a caller passes an explicit dedupKey (the NBA canonical cid). The 2026-11-25 Sabah-Barcelona lesson still holds for the caption-hash key.
  check("E10 the fix is dated 2026-11-25 in the code", src.includes("2026-11-25 (duplicate Sabah-Barcelona HT)"));
}

Date.now = realNow;
globalThis.fetch = realFetch;
console.log(`\nht-ft-dedupe-ttl-2026-11-25: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
