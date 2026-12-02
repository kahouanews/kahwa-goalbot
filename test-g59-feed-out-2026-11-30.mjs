// test-g59-feed-out-2026-11-30.mjs — g59 (goalbot worker.js L6042–6092, feed publish tail).
//
// F1 (CONFIRMED, live): a refused feed post stayed in run__0's `out` — feedJob
// logs "posted=" + out.length and answers posted=out.length, so every failed
// item (guard_block / quota_skip / budget / make_cap / make_failed / ap_failed
// / item throw) inflated the posted count. send2 already had the fix (P1-10:
// identity-based unpush on every refusal, dup_block kept as settled); the feed
// loop never had it. Fix: myEntry/unpush declared before the try (the catch
// needs it too), unpush() on every failure exit; dup_block keeps its entry
// (content already out = settled, same as send2).
// F2 (CONFIRMED, live): the ActivePieces overflow leg was the only publish leg
// that queued no story (Buffer + Make both push STORY_AFTER). Fix: same push
// on ap_accepted, mirroring the Make leg.
// Harness: same as test-p0-345-feed-verification-2026-11-27.mjs (Map KV, mock
// DO, Buffer + Cloudinary stubs, Bluesky feed stub). No live network.
// Each scenario FAILS on main eb7ff1bd and PASSES with the fix (verified by
// stash round-trip). Run: node test-g59-feed-out-2026-11-30.mjs
import { run as runFeed, guardFlush, wrapState, koSharedKey, koFmKey } from "./worker.js";
import { readFileSync } from "node:fs";

// 2026-11-29 (Auxerre KO-order fix): seed the KO directly in raw KV — the
// production precondition (the detector posted the KO at kickoff). Written
// DIRECTLY to env.STATE (not via claimOnce): with D1 off, claimOnce writes
// the mock DO while claimHeld (the gate's probe) reads ONLY raw KV — a
// claimOnce seed is invisible to the gate in this harness. Day = the feed
// item day (today) + the day before it.
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
const seedKo = async (env, home, away, fmId) => {
  const today = ymdOf(Date.now()), prev = ymdOf(Date.now() - 86400000);
  for (const d of [today, prev]) {
    await env.STATE.put(koSharedKey(home, away, d), "1", { expirationTtl: 6 * 3600 });
    if (fmId) await env.STATE.put(koFmKey(d, fmId), "1", { expirationTtl: 6 * 3600 });
  }
};

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

const det = (status, teams, events) => ({ header: { status, teams }, content: { matchFacts: { events: { events: events || [] } } } });
const goalEv = (time, player, isHome) => ({ type: "Goal", time, overloadTime: 0, isHome, homeScore: 0, awayScore: 0, player: { name: player } });
const MCA44_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "46'", long: "", maxTime: 90 } },
  [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }],
  [goalEv(44, "E. Player", true)]
);
const CLASICO44_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "46'", long: "", maxTime: 90 } },
  [{ name: "Real Madrid", score: 1 }, { name: "Barcelona", score: 0 }],
  [goalEv(44, "K. Mbappé", true)]
);
const CLASICO60_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "61'", long: "", maxTime: 90 } },
  [{ name: "Real Madrid", score: 2 }, { name: "Barcelona", score: 0 }],
  // FotMob event scores are PRE-goal: the 60' goal (post-goal 2-0) rides on 1-0.
  [goalEv(44, "K. Mbappé", true), { ...goalEv(60, "K. Mbappé", true), homeScore: 1, awayScore: 0 }]
);
const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: true, finished: false } },
  { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
] }] };
const LALIGA_BUNDLE = { leagues: [{ name: "La Liga", ccode: "ESP", matches: [
  { id: 7000001, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { started: true, finished: false } },
] }] };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
function makeDo(spCalls) {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op && String(b.op).startsWith("sp_")) spCalls.push([b.op, b.kind || "", String((b.item && b.item.text) || "").slice(0, 40)]);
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
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const monthKey = () => new Date().toISOString().slice(0, 7);
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: p.actor }, indexedAt: p.at, record: { text: p.text } } })) };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.com/make" };
const GOAL44_MCA = "GOAL! 44' — E. Player scores for MC Alger. MC Alger 1–0 JS Kabylie. Ligue 1";
const GOAL44_CLASICO = "GOAL! 44' — K. Mbappé scores for Real Madrid. Real Madrid 1–0 Barcelona. La Liga";
const GOAL60_CLASICO = "GOAL! 60' — K. Mbappé scores for Real Madrid. Real Madrid 2–0 Barcelona. La Liga";

let currentDet = MCA44_DET, currentBundle = ALG_BUNDLE, feedByActor = {};
let bufferCalls = 0, bufferMode = "ok"; // ok | fail | fail-first
const posted = [];
const spCalls = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) return { ok: true, json: async () => currentDet };
  if (u.includes("matches?date=")) return { ok: true, json: async () => currentBundle };
  if (u.includes("api.buffer.com")) {
    bufferCalls++;
    if (bufferMode === "fail" || (bufferMode === "fail-first" && bufferCalls === 1)) return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("api.cloudinary.com")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ public_id: "kahwa_br/t2c_test" }), text: async () => "" };
  if (u.includes("example.com/make")) return new Response("refused", { status: 500 });
  if (u.includes("example.com/ap")) return new Response("ok", { status: 200 });
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    const m = u.match(/actor=([^&]+)/); const actor = m ? decodeURIComponent(m[1]) : "";
    return { ok: true, json: async () => bskyFeed(feedByActor[actor] || []) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo([]);
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};

// ---------- F1a: Make refusal must not count as posted ----------
console.log("== F1a make_failed: refused post leaves out ==");
{
  currentDet = MCA44_DET; currentBundle = ALG_BUNDLE; bufferMode = "fail"; bufferCalls = 0; posted.length = 0; spCalls.length = 0;
  feedByActor = { "algeria.goalbot.dev": [{ uri: "g59a", at: iso(5), text: GOAL44_MCA, actor: "algeria.goalbot.dev" }] };
  const env = makeEnv(BASE_ENV); env.QUOTA = makeDo(spCalls).QUOTA;
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  await seedKo(env, "MC Alger", "JS Kabylie", 5989900);
  const out = await runFeed(env, false);
  const g = await readGuardLog();
  check("F1a refused post is NOT in out (posted count stays honest)", out.length === 0, JSON.stringify(out).slice(0, 200));
  check("F1a guard log records make_failed_release", g.some((x) => x.what === "make_failed_release"), JSON.stringify(g.map((x) => x.what)));
  check("F1a high-water mark held (item retries next tick)", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, await env.STATE.get("last:algeria.goalbot.dev"));
  check("F1a nothing reached Buffer", posted.length === 0, JSON.stringify(posted));
}

// ---------- F1b: monthly-cap block must not count as posted ----------
console.log("== F1b make_cap: capped post leaves out ==");
{
  currentDet = MCA44_DET; currentBundle = ALG_BUNDLE; bufferMode = "fail"; bufferCalls = 0; posted.length = 0; spCalls.length = 0;
  feedByActor = { "algeria.goalbot.dev": [{ uri: "g59b", at: iso(5), text: GOAL44_MCA, actor: "algeria.goalbot.dev" }] };
  const env = makeEnv(BASE_ENV); env.QUOTA = makeDo(spCalls).QUOTA;
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  await env.STATE.put("count:" + monthKey(), "480");
  await seedKo(env, "MC Alger", "JS Kabylie", 5989900);
  const out = await runFeed(env, false);
  const g = await readGuardLog();
  check("F1b capped post is NOT in out", out.length === 0, JSON.stringify(out).slice(0, 200));
  check("F1b guard log records make_cap_release", g.some((x) => x.what === "make_cap_release"), JSON.stringify(g.map((x) => x.what)));
  check("F1b high-water mark held", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, await env.STATE.get("last:algeria.goalbot.dev"));
}

// ---------- F2: AP-accepted leg queues the story like Make does ----------
console.log("== F2 ap_accepted: story queued (sp_check) ==");
{
  currentDet = CLASICO44_DET; currentBundle = LALIGA_BUNDLE; bufferMode = "fail-first"; bufferCalls = 0; posted.length = 0; spCalls.length = 0;
  feedByActor = { "laliga.goalbot.dev": [{ uri: "g59c", at: iso(5), text: GOAL44_CLASICO, actor: "laliga.goalbot.dev" }] };
  const env = makeEnv({ ...BASE_ENV, AP_WEBHOOK: "https://example.com/ap", AP_OVERFLOW: "true" });
  env.QUOTA = makeDo(spCalls).QUOTA;
  await env.STATE.put("last:laliga.goalbot.dev", iso(10));
  await env.STATE.put("count:" + monthKey(), "480"); // monthly cap spent -> AP overflow fires
  await seedKo(env, "Real Madrid", "Barcelona", 7000001);
  const out = await runFeed(env, false);
  const g = await readGuardLog();
  check("F2 AP-accepted post IS in out (consumed, like Make)", out.length === 1, JSON.stringify(out).slice(0, 200));
  check("F2 guard log records ap_accepted_unverified", g.some((x) => x.what === "ap_accepted_unverified"), JSON.stringify(g.map((x) => x.what)));
  // The story itself cannot complete in this harness (text-only post: no story
  // image, storyPublish releases the slot) — the observable boundary is the
  // queue: postStory must be called for the goal, exactly as the Buffer/Make
  // legs do. Before the fix no sp_check fires at all on this path.
  check("F2 story queued for the goal (postStory sp_check fired)", spCalls.some(([op, kind]) => op === "sp_check" && kind === "goal"), JSON.stringify(spCalls));
}

// ---------- Control: Buffer-accepted goal still posts + queues its story ----------
console.log("== Control: Buffer leg unchanged ==");
{
  currentDet = CLASICO60_DET; currentBundle = LALIGA_BUNDLE; bufferMode = "ok"; bufferCalls = 0; posted.length = 0; spCalls.length = 0;
  feedByActor = { "laliga.goalbot.dev": [{ uri: "g59d", at: iso(5), text: GOAL60_CLASICO, actor: "laliga.goalbot.dev" }] };
  const env = makeEnv(BASE_ENV); env.QUOTA = makeDo(spCalls).QUOTA;
  await env.STATE.put("last:laliga.goalbot.dev", iso(10));
  await seedKo(env, "Real Madrid", "Barcelona", 7000001);
  const out = await runFeed(env, false);
  check("CTRL Buffer-accepted goal IS in out", out.length === 1, JSON.stringify(out).slice(0, 200));
  check("CTRL main post reached Buffer", posted.length === 1 && posted[0].startsWith("⚽"), JSON.stringify(posted.map((t) => t.slice(0, 40))));
  check("CTRL story queued for the goal", spCalls.some(([op, kind]) => op === "sp_check" && kind === "goal"), JSON.stringify(spCalls));
}

// ---------- Source-level: the fix shape ----------
console.log("== Source-level ==");
{
  check("S1 unpush helper declared before the try (catch can use it)", /let myEntry = null; const unpush = \(\) => \{[^}]*out\.indexOf\(myEntry\)[^}]*out\.splice\(i, 1\)[^}]*\};/.test(src) && src.indexOf("let myEntry = null") < src.indexOf("try { // 2026-11-22 (Bellingham orphan)"));
  check("S2 dup_block keeps its out entry (settled, like send2)", src.includes('if (okb !== "dup_block") unpush();'));
  check("S3 AP-accepted leg pushes STORY_AFTER like Make", src.includes('// 2026-11-30 (g59 F2)') && (src.match(/if \(storyable\) STORY_AFTER\.push\(\{ kind, text: ar\.split\("\\n"\)\[0\], card: image \}\);/g) || []).length === 2); // AP + Make (the Buffer leg's push carries the okb === true && prefix)
  check("S4 all failure exits unpush (guard_block leg, ap_failed, make_cap, make_failed, catch)", ['/* g59 F1: nothing went out', 'blockedAny = true; unpush(); continue;', "try { unpush(); await capUndo"].every((s) => src.includes(s)));
}

globalThis.fetch = realFetch;
console.log(`\ng59-feed-out: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
