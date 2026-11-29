// test-ht-dedupe.mjs — duplicate Nice–PSG HT, 21 Nov 2026.
//
// Incident (verified live via CLI, 18:37 CET 21 Nov 2026): Nice 1–2 PSG
// half-time was posted TWICE on Sports:
//   18:09:46 CET object 122113215285518080 — CARD version (standard card,
//     short caption, no league line) — the mustCover/FotMob path.
//   18:12:50 CET object 122113216095518080 — TEXT+STATS version (merged
//     stats card, caption with "🏆 الدوري الفرنسي") — the feed/Bluesky path.
//
// Proven mechanism (code evidence in worker.js):
//  1. mcPublish's cross-path ev: claim covered ft/goal ONLY —
//     `if ((kind === "ft" || kind === "goal") && !dry)` — never ht. The
//     feed path DOES claim ev:sha16(evKey("ht", ar)) for HT; mustCover
//     never did, so a feed HT 3 min after a mustCover HT posted twice.
//  2. The minute-claim is a NO-OP for HT: evMinKey needs "في الدقيقة N"
//     in line 0 and HT captions carry no minute, so claimMinKeys returns
//     [] on BOTH paths. The comment at the mustCover HT branch claiming
//     "the minute-claim in mcPublish shares keys with the feed path's HT,
//     so the two paths cannot double-post" was FALSE.
//  3. The mustCover HT branch fires every 1-min tick while
//     liveTime.short === "HT" (~15 min window) with only its own
//     mcht:<fmId> guard — a key the feed path never writes.
//  4. Even the last-resort pub: claim (bufferPost, text+image hash) could
//     not collide: the two posts have different images (standard card vs
//     merged stats card) and different captions.
//
// Fix (this change):
//  1. mcPublish claims ev:sha16(evKey("ht", ar)) for ht too — the SAME
//     score-lines key the feed path claims, 30-min TTL (the HT window is
//     ~15 min). Same pattern as ft/goal; the claim is released on publish
//     failure exactly like ft/goal.
//  2. The false comment at the mustCover HT branch is corrected.
//
// Run: node test-ht-dedupe.mjs
import { mustCoverTick, run as runFeed, mcGoalKey, goalEvKey, evKey, evMinKey, claimMinKeys, sha16, kvFlush, guardFlush, wrapState } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const LIGUE1 = "ligue1.goalbot.dev";

// Mock env: same pattern as test-dup-goal-fix.mjs (Map KV; KV_BUDGET "false"
// skips the KV-budget gate in claimOnce). put() records [key, opts] so the
// TTL policy can be asserted.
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

// ---------- mock Durable Object (healthy) + guard-log reader ----------
// KV BURN FIX (2026-11-23): the guard log is diagnostics persisted to the DO
// (live: kvFlush runs on a wrapped env). A raw env drops the batch now —
// guardFlush must never raw-put diagnostics (that was the 1,084 raw puts/day
// burn) — so guard:log can no longer be read off the raw store. This helper
// flushes the module-level guard buffer through a DO-backed wrapped env (the
// live path) and returns the recorded lines. Same mock shape as
// test-feed-split.mjs / test-kv-burn-2026-11-23.mjs.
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
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make" };
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const seedMcDay = async (env, fmId, lg = "fra.1") => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fmId, fmId, lg }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};
const seedGoalsDone = async (env, fmId, goals, home, away) => {
  // Production state at HT (2026-11-29 audit Pass A, E2/E6): the goals
  // already posted — their stable mcgoal markers AND their score keys
  // (ev:goal:fm<id>:<h>-<a>) — the HT gate counts the score keys, so a
  // seed with markers only would hold every HT up to 8 min. The goals
  // arrays are chronological, so running per-side counts are the
  // post-goal scores.
  let h = 0, a = 0;
  for (const g of goals) {
    await env.STATE.put(mcGoalKey(fmId, g, home, away), "1");
    if (g.isHome) h++; else a++;
    await env.STATE.put(goalEvKey(fmId, h + "-" + a), "feed:" + g.time);
  }
};

// --- Canned FotMob matchDetails (HT, newest-first events with PRE-goal scores) ---
const goalEv = (time, timeStr, isHome, name, hs, as, extra = {}) => ({ type: "Goal", time, timeStr, isHome, isGoal: true, player: { name }, homeScore: hs, awayScore: as, ...extra });
const detHT = (home, away, hs, as, events) => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "HT", long: "HT" } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  general: { matchTimeUTCDate: new Date(Date.now() - 50 * 60000).toISOString() },
  content: { matchFacts: { events: { events } } },
});
const AMOURA = goalEv(8, "8", true, "Mohamed Amine Amoura", 0, 0);
const MAYULU = goalEv(31, "31", false, "Senny Mayulu", 1, 0, { goalDescription: "Penalty" });
const DOUE = goalEv(32, "32", false, "Désiré Doué", 1, 1);
const DET_A = detHT("Nice", "Paris Saint-Germain", 1, 2, [DOUE, MAYULU, AMOURA]); // incident match
const DEMBELE_B = goalEv(19, "19", false, "Ousmane Dembélé", 0, 0);
const DET_B = detHT("Monaco", "Paris Saint-Germain", 0, 1, [DEMBELE_B]);
const DEMBELE_C = goalEv(12, "12", true, "Ousmane Dembélé", 0, 0);
const HAKIMI_C = goalEv(38, "38", true, "Achraf Hakimi", 1, 0);
const DET_C = detHT("Paris Saint-Germain", "Marseille", 2, 0, [HAKIMI_C, DEMBELE_C]);
const DETS = { "5970155": DET_A, "5970156": DET_B, "5970157": DET_C };

// Fetch router: FotMob details per fixture + day bundle (empty) + Buffer
// (captures the posted text) + Cloudinary (image OK) + Bluesky (the
// ligue1 actor's posts for the current section; empty otherwise).
// Everything else fails closed.
const posted = []; // captured Buffer post texts, in order
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
let feedPosts = []; // [{uri, at, text}] for the ligue1 actor, newest first
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: LIGUE1 }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) { const id = u.match(/matchId=(\d+)/)?.[1]; return { ok: true, json: async () => DETS[id] || null }; }
  if (u.includes("matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes(LIGUE1)) return { ok: true, json: async () => bskyFeed(feedPosts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

// Verbatim incident captions (from the live CLI reads, 18:37 CET 21 Nov):
// feed (18:12, stats version) HAS the 🏆 league line; mustCover (18:09,
// standard card) does NOT — yet the 🔸 score lines are identical.
const FEED_CAPTION = "⏸️ نهاية الشوط الأول\n\n🔸 نيس: 1\n🔸 باريس سان جيرمان: 2\n\n⚽ الأهداف:\nنيس: محمد الأمين عمورة 8'\nباريس سان جيرمان: سيني مايولو 31' (ركلة جزاء) - ديزيريه دويه 32'\n\n🏆 الدوري الفرنسي\n\n#الدوري_الفرنسي #باريس_سان_جيرمان #نيس #مع_قهوة_سبور";
const MC_CAPTION = "⏸️ نهاية الشوط الأول\n\n🔸 نيس: 1\n🔸 باريس سان جيرمان: 2\n\n⚽ الأهداف:\nنيس: محمد الأمين عمورة 8'\nباريس سان جيرمان: سيني مايولو 31' (ركلة جزاء) - ديزيريه دويه 32'\n\n#باريس_سان_جيرمان #نيس #مع_قهوة_سبور";

// ---------- (A) Incident replay, mustCover side: one HT posts once ----------
// A second HT tick for the same match (the ~15-min HT window) posts nothing.
console.log("== A. mustCover HT posts once; second tick posts nothing ==");
{
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "5970155");
  await seedGoalsDone(env, "5970155", [AMOURA, MAYULU, DOUE], "Nice", "Paris Saint-Germain");
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env);
  check("A1 tick-1 posts exactly 1 (the HT)", posted.length - mark0 === 1, JSON.stringify(out1.map((o) => [o.kind, o.posted, o.skip])));
  const t1 = posted[mark0] || "";
  check("A2 tick-1 text is the HT, score 1-2", t1.includes("نهاية الشوط الأول") && t1.includes("🔸 نيس: 1") && t1.includes("🔸 باريس سان جيرمان: 2"), t1.slice(0, 120));
  check("A3 out has one ht entry, posted", out1.filter((o) => o.kind === "ht").length === 1 && out1.find((o) => o.kind === "ht").posted === true, JSON.stringify(out1));
  check("A4 mcht marker set in STATE", (await env.STATE.get("mcht:5970155")) != null);
  const evK = "ev:" + (await sha16(evKey("ht", t1)));
  check("A5 feed ev: key claimed in STATE after the HT", (await env.STATE.get(evK)) != null, evK);
  const evPuts = env._puts.filter(([k, o]) => k === evK && o && o.expirationTtl === 21600);
  check("A6 HT ev: claim written with 6h TTL (21600) — 2026-11-25 Sabah-Barcelona HT duplicate (41 min)", evPuts.length >= 1, JSON.stringify(env._puts.filter(([k]) => k.startsWith("ev:")).map(([k, o]) => [k.slice(0, 12), o && o.expirationTtl])));

  const out2 = await mustCoverTick(env);
  check("A7 tick-2 (same HT window) posts nothing new", posted.length - mark0 === 1, JSON.stringify(out2.map((o) => [o.kind, o.posted, o.skip])));
  check("A8 tick-2 out has no ht entry (fast-path skip)", !out2.some((o) => o.kind === "ht"), JSON.stringify(out2));
}

// ---------- (B) Cross-path, feed first: mustCover is blocked ----------
// The ligue1 actor posts the HT; the feed path claims the ev: key. A
// mustCover tick 3 min later for the same match must post NOTHING.
console.log("== B. feed HT held (absent), mustCover posts it (PR B) ==");
// CHANGED in the radical fix, PR B: the feed HT's fixture is not in FotMob's
// bundle (the stub returns {leagues: []}), so the fixture-truth gate HOLDS it
// (truth_absent) and it never claims the ev key. mustCoverTick — the designated
// HT publisher (design §6), which resolves the fixture from FotMob's details
// via the seeded mcDay entry, not the bundle — posts it instead. The old
// contract ("feed HT first, mustCover 3 min later posts nothing") assumed the
// feed HT posted; the dedupe itself is still covered by section C (mustCover
// first, feed replay posts nothing).
{
  const env = makeEnv(BASE_ENV);
  feedPosts = [
    { uri: "ht-b", at: iso(2), text: "⏸️ HALFTIME. Monaco 0–1 Paris Saint-Germain. Ligue 1" },
    { uri: "g-b", at: iso(40), text: "GOAL! 19' — Ousmane Dembélé scores for Paris Saint-Germain. Monaco 0–1 Paris Saint-Germain. Ligue 1" },
  ];
  const seededLast = iso(10);
  await env.STATE.put("last:" + LIGUE1, seededLast);
  const mark0 = posted.length;
  const outF = await runFeed(env, false);
  check("B1 feed posts nothing (the HT is held: truth_absent)", posted.length - mark0 === 0, JSON.stringify(outF.map((o) => (o.message || o.skip || "").slice(0, 60))));
  const guardB = await readGuardLog();
  check("B2 guard log records truth_absent (the HT is held, not posted)", guardB.map((g) => g.what).includes("truth_absent"), JSON.stringify(guardB.map((g) => g.what).slice(-6)));
  await kvFlush(env);

  await seedMcDay(env, "5970156");
  await seedGoalsDone(env, "5970156", [DEMBELE_B], "Monaco", "Paris Saint-Germain");
  const outM = await mustCoverTick(env);
  check("B3 mustCover tick posts the HT (1 new post — it is the designated publisher)", posted.length - mark0 === 1, JSON.stringify(outM.map((o) => [o.kind, o.posted, o.skip])));
  check("B4 mustCover out has ht posted:true", outM.some((o) => o.kind === "ht" && o.posted === true), JSON.stringify(outM));
  check("B5 mcht marker IS set (the HT posted)", (await env.STATE.get("mcht:5970156")) != null);
}

// ---------- (C) Cross-path, mustCover first: feed is blocked ----------
// mustCover posts the HT; the feed path replaying the actor's identical HT
// post must post NOTHING (dup_event on the shared ev: key).
console.log("== C. mustCover HT first, feed replay posts nothing ==");
{
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "5970157");
  await seedGoalsDone(env, "5970157", [DEMBELE_C, HAKIMI_C], "Paris Saint-Germain", "Marseille");
  const mark0 = posted.length;
  const outM = await mustCoverTick(env);
  check("C1 mustCover posts exactly 1 (the HT)", posted.length - mark0 === 1, JSON.stringify(outM.map((o) => [o.kind, o.posted, o.skip])));

  feedPosts = [
    { uri: "ht-c", at: iso(2), text: "⏸️ HALFTIME. Paris Saint-Germain 2–0 Marseille. Ligue 1" },
    { uri: "g-c1", at: iso(45), text: "GOAL! 12' — Ousmane Dembélé scores for Paris Saint-Germain. Paris Saint-Germain 1–0 Marseille. Ligue 1" },
    { uri: "g-c2", at: iso(25), text: "GOAL! 38' — Achraf Hakimi scores for Paris Saint-Germain. Paris Saint-Germain 2–0 Marseille. Ligue 1" },
  ];
  await env.STATE.put("last:" + LIGUE1, iso(10));
  const outF = await runFeed(env, false);
  check("C2 feed replay posts nothing new", posted.length - mark0 === 1, JSON.stringify(outF.map((o) => (o.message || o.skip || "").slice(0, 60))));
  check("C3 feed run reports no post", outF.length === 0, JSON.stringify(outF));
  const guard = await readGuardLog();
  check("C4 guard log records truth_absent (CHANGED in the radical fix, PR B: the feed replay's fixture is not in FotMob's bundle, so the fixture-truth gate holds it BEFORE the dedupe claim runs. The outcome is the same as dup_event: nothing posts. dup_event remains the mechanism when the fixture IS resolvable — see test-truth-feed-gate F11)", guard.map((g) => g.what).includes("truth_absent"), JSON.stringify(guard.map((g) => g.what).slice(-8)));
}

// ---------- (D) Units: the shared key, the no-op minute claim, FT suppression ----------
console.log("== D. units ==");
{
  check("D1 evKey(ht): feed caption == mustCover caption (same score lines)", evKey("ht", FEED_CAPTION) === evKey("ht", MC_CAPTION), evKey("ht", FEED_CAPTION) + " vs " + evKey("ht", MC_CAPTION));
  check("D2 evMinKey(ht): no minute in an HT caption -> empty", evMinKey("ht", FEED_CAPTION) === "", JSON.stringify(evMinKey("ht", FEED_CAPTION)));
  const env = makeEnv(BASE_ENV);
  check("D3 claimMinKeys(ht): returns [] (minute claim is a no-op for HT)", JSON.stringify(await claimMinKeys(env, "ht", FEED_CAPTION, "feed")) === "[]");
  // HT after FT stays suppressed: a finished match yields an FT entry and no HT entry.
  const envF = makeEnv(BASE_ENV);
  await seedMcDay(envF, "5970155");
  await seedGoalsDone(envF, "5970155", [AMOURA, MAYULU, DOUE], "Nice", "Paris Saint-Germain");
  const detF = { ...DET_A, header: { ...DET_A.header, status: { started: true, ongoing: false, finished: true, cancelled: false, liveTime: { short: "FT", long: "FT" } } } };
  DETS["5970155"] = detF;
  const markF = posted.length;
  const outF = await mustCoverTick(envF);
  check("D4 finished match: FT posts, no HT entry", outF.some((o) => o.kind === "ft" && o.posted === true) && !outF.some((o) => o.kind === "ht"), JSON.stringify(outF.map((o) => [o.kind, o.posted, o.skip])) + " posted+" + (posted.length - markF));
  DETS["5970155"] = DET_A;
}

// ---------- (E) Source-level: the fix is present, the false claim gone ----------
console.log("== E. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("E1 mcPublish evK2 covers ht", src.includes('(kind === "ft" || kind === "goal" || kind === "ht" || kind === "red")')); // 2026-11-24 (radical fix): evK2 extended to red — a feed red and a mustCover red can never double-post
  check("E2 the false minute-claim comment is gone", !src.includes("the minute-claim in mcPublish shares keys"));
  check("E3 the HT extension is documented", src.includes("extended to HT"));
  check("E4 mcht fast-path still present", src.includes("const key = `mcht:${rec.fmId}`"));
}

globalThis.fetch = realFetch;
console.log(`\nht-dedupe: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
