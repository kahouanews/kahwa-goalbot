// test-sadd-goal-fix-2026-11-24.mjs — Al-Sadd equalizer skipped + phantom Ronaldo 35' posted.
// Match: Al-Nassr FC vs Al-Sadd, AFC Champions League Elite MD5, Tue 24 Nov 2026.
// Verified live 24 Nov ~20:02 CET: FotMob (match 6050103) lists ONLY Ronaldo 13'
// (pen) and Mohammed Waad 22' (assist Akram Afif), 1-1 — NO Ronaldo 35' goal;
// ESPN + Sportradar agree. The 2-1 post on the page is a PHANTOM.
// Root cause (code-analysis.md): the goal pipeline trusted a single upstream
// event list with zero confirmation delay and a 15-min freshness window, so the
// real Waad 22' goal — invisible to both paths inside its window (FotMob lag)
// — was discarded permanently (mustCover stale guard / feed S1), while a false
// 35' event inside its window posted immediately (feed C2 clock-only confirm,
// mustCover unverified Goal events).
//
// The fix (worker.js, 2026-11-24):
//  1. mustCover LATE RECOVERY: a stale goal neither path posted now posts live
//     (ev: claim proves "already posted"); only stale-posted goals skip.
//  2. Feed verifier: C2 clock-only confirm is DEAD (U3-settle: hold + re-check
//     next tick); S1/S2 absence no longer contradicts (U4-late-unconfirmed:
//     hold + re-check while fresh, age out unposted). Only P1/P2 (positive
//     arithmetic proof) still drop a goal. C1 (FotMob has the goal) still
//     posts immediately — the fast path is unchanged.
//  3. Retraction: a mustCover-posted goal FotMob later proves false (P1-style
//     later-goal proof, or scoreboard+event-list agreement) gets a VARX
//     correction post — never a silent delete.
// Run: node test-sadd-goal-fix-2026-11-24.mjs
import { mustCoverTick, run as runFeed, verifyGoalDecide, parseScore, toArabic, guardFlush, wrapState, koFmKey, koSharedKey } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const SA = "saudi-pro-league.goalbot.dev";
const AFC = "afc.goalbot.dev";

// Mock env: Map KV + list() (kept for shape-compat; the retraction check
// now reads the per-match index mcgoalidx:<fmId> with one GET — KV LIST
// FIX 2026-11-26 retired the raw.list() enumeration, so list() is no
// longer on the retraction path).
function makeEnv(vars = {}) {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "", limit = 1000 } = {}) => [...store.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit),
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true" };
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const seedMcDay = async (env, fmId, lg) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fmId, fmId, lg }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};
// Guard-log reader (same shape as test-dup-goal-fix / test-kv-burn): flushes the
// module-level guard buffer through a DO-backed wrapped env.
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

// --- Canned FotMob matchDetails: Al Nassr FC (home) vs Al-Sadd, match 6050103 ---
const RON13 = { type: "Goal", time: 13, timeStr: "13", isHome: true, isGoal: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 };
const WAAD22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, isGoal: true, player: { name: "Mohammed Waad" }, homeScore: 1, awayScore: 0 };
const RON35 = { type: "Goal", time: 35, timeStr: "35", isHome: true, isGoal: true, player: { name: "Cristiano Ronaldo" }, homeScore: 1, awayScore: 1 };
const detFor = (events, clockShort, hs, as, home = "Al Nassr FC", away = "Al-Sadd") => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: clockShort, long: clockShort } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
const SADD_BUNDLE = { leagues: [{ name: "AFC Champions League Elite West", ccode: "INT", matches: [{ id: 6050103, home: { name: "Al Nassr FC" }, away: { name: "Al-Sadd" }, status: { started: true, finished: false } }] }] };
const DAW30 = { type: "Goal", time: 30, timeStr: "30", isHome: true, isGoal: true, player: { name: "Salem Al-Dawsari" }, homeScore: 0, awayScore: 0 };
const MAL13 = { type: "Goal", time: 13, timeStr: "13", isHome: true, isGoal: true, player: { name: "Malcom" }, homeScore: 0, awayScore: 0 };
const NEV12 = { type: "Goal", time: 12, timeStr: "12", isHome: true, isGoal: true, player: { name: "Ruben Neves" }, homeScore: 0, awayScore: 0 };
const NEV35 = { type: "Goal", time: 35, timeStr: "35", isHome: true, isGoal: true, player: { name: "Ruben Neves" }, homeScore: 1, awayScore: 1 };
const BEN22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, isGoal: true, player: { name: "Karim Benzema" }, homeScore: 1, awayScore: 0 };
const HILAL_BUNDLE = { leagues: [{ name: "Saudi Pro League", ccode: "KSA", matches: [{ id: 6050200, home: { name: "Al Hilal" }, away: { name: "Al Ittihad" }, status: { started: true, finished: false } }] }] };

// Fetch router: FotMob details (phase-dependent) + day bundle (mode-dependent)
// + Buffer (captures posted texts) + Cloudinary (image OK) + Bluesky.
let detSadd = detFor([RON13], "38'", 1, 0);
let detRetract = detFor([NEV12, NEV35], "36'", 2, 1, "Al Hilal", "Al Ittihad");
let detFast = detFor([MAL13], "14'", 1, 0, "Al Hilal", "Al Ittihad");
let detHilal = detFor([DAW30], "31'", 1, 0, "Al Hilal", "Al Ittihad");
let bundleMode = "empty"; // "empty" | "sadd" | "hilal"
let bskyMode = "empty"; // "empty" | "phantom" | "dawsari"
const posted = [];
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: p.actor }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=6050103")) return { ok: true, json: async () => detSadd };
  if (u.includes("matchDetails?matchId=6050107")) return { ok: true, json: async () => detRetract };
  if (u.includes("matchDetails?matchId=6050108")) return { ok: true, json: async () => detFast };
  if (u.includes("matchDetails?matchId=6050200")) return { ok: true, json: async () => detHilal };
  if (u.includes("matches?date=")) return { ok: true, json: async () => (bundleMode === "sadd" ? SADD_BUNDLE : bundleMode === "hilal" ? HILAL_BUNDLE : { leagues: [] }) };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("afc.goalbot.dev") && bskyMode === "phantom") return { ok: true, json: async () => bskyFeed([{ uri: "ph1", actor: AFC, at: iso(5), text: "GOAL! 35' — Cristiano Ronaldo scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite" }]) };
    if (u.includes("saudi-pro-league.goalbot.dev") && bskyMode === "dawsari") return { ok: true, json: async () => bskyFeed([{ uri: "dw1", actor: SA, at: iso(2), text: "GOAL! 30' — Salem Al-Dawsari scores for Al Hilal. Al Hilal 1–0 Al Ittihad. Saudi Pro League" }]) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

// ---------- (A) Opponent-team goal posts: Waad 22' via late recovery ----------
// FotMob lags Waad: phase 1 (clock 38') lists only Ronaldo 13'; phase 2 (clock
// 49') lists Waad 22' too. The old code skipped Waad as "stale" forever.
console.log("== A. Al-Sadd equalizer (Waad 22') recovers live ==");
{
  bundleMode = "empty";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "6050103", "afc.champions");
  detSadd = detFor([RON13], "38'", 1, 0);
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env);
  check("A1 Ronaldo 13' posts at 38' (stale but never posted -> recovery)", posted.length - mark0 === 1 && out1.some((o) => o.player === "Cristiano Ronaldo" && o.posted === true), JSON.stringify(out1.map((o) => [o.player, o.posted, o.skip])));
  delete env.__fmDetails;
  detSadd = detFor([RON13, WAAD22], "49'", 1, 1);
  const out2 = await mustCoverTick(env);
  check("A2 Waad 22' posts at 49' (late recovery, 27 min after the goal)", posted.length - mark0 === 2 && out2.some((o) => o.player === "Mohammed Waad" && o.posted === true), JSON.stringify(out2.map((o) => [o.player, o.posted, o.skip])));
  const tWaad = posted[mark0 + 1] || "";
  // 2026-11-24 (radical fix): "Mohammed Waad" and "Al-Sadd" are now in the
  // name table (PLAYERS_AR / TEAMS_EXTRA), so the post carries the CORRECT
  // محمد وعد / السد — the old transliteration fallback (محمد واد / الساد)
  // is gone. An unresolvable name still never skips a post (fallback).
  check("A3 Waad post names the scorer correctly (محمد وعد, from the name table)", tWaad.includes("وعد"), tWaad.slice(0, 120));
  check("A4 Waad post is the equalizer for Al-Sadd, 1-1", tWaad.includes("السد") && tWaad.includes("🔸 النصر: 1") && tWaad.includes("🔸 السد: 1"), tWaad.slice(0, 200));
  check("A5 Waad post carries no unresolved placeholder", !tWaad.includes("{{P:") && !tWaad.includes("TBD"), tWaad.slice(0, 120));
  check("A6 no 'stale' skip for Waad in the tick output", !out2.some((o) => o.player === "Mohammed Waad" && o.skip), JSON.stringify(out2));
  check("A7 Ronaldo is NOT re-posted on the second tick (mcgoal marker)", !posted.slice(mark0 + 1).some((t) => t.startsWith("⚽") && t.includes("رونالدو")), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 40))));
  globalThis.__envSadd = env; // kept for section D's already-posted check pattern (not reused across fixtures)
}

// ---------- (B) Fast path preserved: a goal FotMob has on time posts at once ----------
// Different fixture from section A on purpose: the module-level CLAIM_MEM
// (ev:/minute claims) survives across sections in one process, so re-using
// Nassr–Sadd/Ronaldo 13' here would collide with section A's claims and the
// post would (correctly) dedupe — the mechanism, not the fast path, would be
// what the test measured. Al Hilal vs Al Ittihad, Malcom 13', clock 14'.
console.log("== B. fast path: on-time goal posts immediately, no settle delay ==");
{
  bundleMode = "empty";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "6050108", "sau.1");
  detFast = detFor([MAL13], "14'", 1, 0, "Al Hilal", "Al Ittihad");
  const mark0 = posted.length;
  const out = await mustCoverTick(env);
  check("B1 Malcom 13' posts in the same tick it first appears (clock 14')", posted.length - mark0 === 1 && out.some((o) => o.player === "Malcom" && o.posted === true), JSON.stringify(out.map((o) => [o.player, o.posted, o.skip])));
  check("B2 fast-path post is a goal post with the frozen 1-0 score", (posted[mark0] || "").startsWith("⚽") && (posted[mark0] || "").includes("🔸 الهلال: 1") && (posted[mark0] || "").includes("🔸 الاتحاد: 0"), (posted[mark0] || "").slice(0, 120));
}

// ---------- (C) Phantom: a feed goal FotMob never lists does NOT post ----------
// The actor posts Ronaldo 35' (2-1); FotMob at clock 49' lists only 13' + 22'.
// Old code: C2 clock-arithmetic confirmed it and it posted. New code: U4 hold.
console.log("== C. phantom Ronaldo 35' (feed) is held, never posted ==");
{
  bundleMode = "sadd"; bskyMode = "phantom";
  const env = makeEnv(BASE_ENV);
  const lastVal = iso(60);
  await env.STATE.put("last:" + AFC, lastVal);
  detSadd = detFor([RON13, WAAD22], "49'", 1, 1);
  const mark0 = posted.length;
  const outC = await runFeed(env, false);
  check("C1 phantom 35' posts nothing", posted.length === mark0, JSON.stringify(outC.map((o) => (o.message || "").slice(0, 60))));
  check("C2 feed run reports no post", outC.length === 0, JSON.stringify(outC));
  check("C3 high-water mark NOT advanced (item held for re-check, not consumed)", (await env.STATE.get("last:" + AFC)) === lastVal, JSON.stringify(await env.STATE.get("last:" + AFC)));
  // Second tick, same FotMob state: still nothing — the hold retries, it does
  // not silently drop (HWM held) and does not post (unconfirmed).
  delete env.__fmDetails;
  const outC2 = await runFeed(env, false);
  check("C4 second tick still posts nothing", posted.length === mark0 && outC2.length === 0, JSON.stringify(outC2));
  check("C5 high-water mark STILL held after the second tick", (await env.STATE.get("last:" + AFC)) === lastVal, JSON.stringify(await env.STATE.get("last:" + AFC)));
  // Units: the verdicts behind the hold.
  const scPhantom = parseScore("GOAL! 35' — Cristiano Ronaldo scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite");
  check("C6 verifyGoalDecide: phantom at clock 49' -> unknown U4 (not contradicted, not confirmed)", (() => { const d = verifyGoalDecide(detFor([RON13, WAAD22], "49'", 1, 1), scPhantom, 35, "Al Nassr FC"); return d.v === "unknown" && d.why === "U4-late-unconfirmed"; })(), JSON.stringify(verifyGoalDecide(detFor([RON13, WAAD22], "49'", 1, 1), scPhantom, 35, "Al Nassr FC")));
  check("C7 verifyGoalDecide: phantom at clock 36' (too early) -> unknown U3-settle, NOT C2-confirmed", (() => { const d = verifyGoalDecide(detFor([RON13], "36'", 1, 0), scPhantom, 35, "Al Nassr FC"); return d.v === "unknown" && d.why === "U3-settle"; })(), JSON.stringify(verifyGoalDecide(detFor([RON13], "36'", 1, 0), scPhantom, 35, "Al Nassr FC")));
  // A false goal WITH positive arithmetic proof is still dropped outright (P1),
  // not held forever: claimed 32' Al Ahli goal disproved by a later goal's
  // pre-score (Demiral class — the Sétif protection survives the fix).
  const scDemiral = parseScore("GOAL! 32' — M. Demiral scores for Al Ahli. Al Ahli 1–1 Al Nassr FC. Saudi Pro League");
  const detDemiral = { header: { status: { finished: false, started: true, ongoing: true, liveTime: { short: "55'", long: "55'" } }, teams: [{ name: "Al Ahli", score: 1 }, { name: "Al Nassr FC", score: 1 }] }, content: { matchFacts: { events: { events: [
    { type: "Goal", time: 14, timeStr: "14", isHome: false, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 },
    { type: "Goal", time: 45, timeStr: "45+1", isHome: true, player: { name: "Galeno" }, homeScore: 0, awayScore: 1 },
  ] } } } };
  check("C8 Demiral-class false goal still contradicted via P1 (not merely held)", (() => { const d = verifyGoalDecide(detDemiral, scDemiral, 32, "Al Ahli"); return d.v === "contradicted" && d.why === "P1-arithmetic"; })(), JSON.stringify(verifyGoalDecide(detDemiral, scDemiral, 32, "Al Ahli")));
  // And a real goal FotMob HAS still confirms via C1 (names never compared —
  // the unresolvable "Mohammed Waad" confirms exactly like a known scorer).
  const scWaad = parseScore("GOAL! 22' — Mohammed Waad scores for Al-Sadd. Al Nassr FC 1–1 Al-Sadd. AFC Champions League Elite");
  check("C9 Waad 22' with FotMob listing it -> confirmed C1", (() => { const d = verifyGoalDecide(detFor([RON13, WAAD22], "49'", 1, 1), scWaad, 22, "Al-Sadd"); return d.v === "confirmed" && d.why === "C1-minute-team"; })(), JSON.stringify(verifyGoalDecide(detFor([RON13, WAAD22], "49'", 1, 1), scWaad, 22, "Al-Sadd")));
  // C10 — the live 19:51 CET phantom, replayed end-to-end: the actor posts
  // Ronaldo 35' while the FotMob clock is still 36' (inside the old C2
  // window, clock < min+10). Old code C2-confirmed it and it posted (the
  // 2-1 post on the page). New code holds it (U3-settle): no post, mark held.
  {
    const env10 = makeEnv(BASE_ENV);
    const last10 = iso(60);
    await env10.STATE.put("last:" + AFC, last10);
    detSadd = detFor([RON13], "36'", 1, 0);
    const mark10 = posted.length;
    const out10 = await runFeed(env10, false);
    check("C10 phantom at clock 36' (C2 window) posts nothing on the feed path", posted.length === mark10 && out10.length === 0, JSON.stringify(out10.map((o) => (o.message || "").slice(0, 60))));
    check("C11 phantom at clock 36' holds the high-water mark", (await env10.STATE.get("last:" + AFC)) === last10, JSON.stringify(await env10.STATE.get("last:" + AFC)));
  }
  bskyMode = "empty";
}

// ---------- (D) Retraction: a posted goal FotMob later removes gets a correction ----------
// Same mechanism as the Sadd phantom, on a different fixture (Al Hilal vs Al
// Ittihad — section A already claimed the Nassr–Sadd ev:/minute keys in this
// process's CLAIM_MEM, so re-using that fixture would dedupe, not retract).
// Phase 1 (clock 36'): FotMob lists Neves 12' AND a 35' goal — both post.
// Phase 2 (clock 51'): FotMob lists 12' + Benzema 22' (1-1) — the 35' goal is gone
// and the scoreboard agrees (header 1-1 == 2 events). Benzema recovers AND the
// false 35' goal is corrected with a VARX post. Phase 3: nothing new.
console.log("== D. retraction: posted 35' goal corrected when FotMob removes it ==");
{
  bundleMode = "empty";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "6050107", "sau.1");
  detRetract = detFor([NEV12, NEV35], "36'", 2, 1, "Al Hilal", "Al Ittihad");
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env);
  check("D1 phase 1 posts both FotMob goals (12' + 35')", posted.length - mark0 === 2 && out1.filter((o) => o.kind === "goal" && o.posted === true).length === 2, JSON.stringify(out1.map((o) => [o.kind, o.player, o.posted, o.skip])));
  check("D2 phase 1 posts NO correction yet (both goals still listed)", !out1.some((o) => o.kind === "var"), JSON.stringify(out1));
  delete env.__fmDetails;
  detRetract = detFor([NEV12, BEN22], "51'", 1, 1, "Al Hilal", "Al Ittihad");
  const out2 = await mustCoverTick(env);
  const newPosts = posted.slice(mark0 + 2);
  check("D3 phase 2 posts the real Benzema 22' (late recovery) + a correction", newPosts.length === 2, JSON.stringify(newPosts.map((t) => t.slice(0, 50))));
  check("D4 Benzema recovery post is a goal post for Al Ittihad", (newPosts[0] || "").startsWith("⚽") && (newPosts[0] || "").includes("الاتحاد"), (newPosts[0] || "").slice(0, 80));
  check("D5 correction post cancels the 35' goal (VARX, never a delete)", (newPosts[1] || "").includes("إلغاء الهدف") && (newPosts[1] || "").includes("الدقيقة 35"), (newPosts[1] || "").slice(0, 120));
  check("D6 correction out entry is kind var, correction:true, posted", out2.some((o) => o.kind === "var" && o.correction === true && o.posted === true && o.min === "35"), JSON.stringify(out2));
  check("D7 correction carries the TRUE current score (1-1)", (newPosts[1] || "").includes("🔸 الهلال: 1") && (newPosts[1] || "").includes("🔸 الاتحاد: 1"), (newPosts[1] || "").slice(0, 200));
  delete env.__fmDetails;
  const out3 = await mustCoverTick(env);
  check("D8 phase 3 posts nothing new (correction is once-only via mccorr:)", posted.length - mark0 === 4, JSON.stringify(out3.map((o) => [o.kind, o.player, o.posted, o.skip])));
  check("D9 no second correction in phase 3", !out3.some((o) => o.kind === "var" && o.posted === true), JSON.stringify(out3));
}

// ---------- (E) Feed fast path: a C1-confirmed feed goal posts immediately ----------
// Al Hilal vs Al Ittihad (both big, Saudi Pro League): the actor posts Dawsari
// 30' and FotMob already lists it at clock 31' -> C1 -> posts in the same tick.
console.log("== E. feed fast path: C1-confirmed goal posts immediately ==");
{
  bundleMode = "hilal"; bskyMode = "dawsari";
  const env = makeEnv(BASE_ENV);
  const lastVal = iso(10);
  await env.STATE.put("last:" + SA, lastVal);
  // 2026-11-29 (Auxerre KO-order fix): seed the KO seal directly in raw KV
  // before the feed tick — in production the detector posted the KO at
  // kickoff, so the seal exists; this test never runs the detector. A
  // claimOnce seed would be invisible to the gate's claimHeld probe when
  // D1 is off (claimOnce writes the mock DO, claimHeld reads raw KV only).
  // Fixture: Al Hilal vs Al Ittihad, fmId 6050200; day = the feed item's
  // indexed day (today) + the day before (koSealedFor checks both).
  for (const d of [ymdOf(new Date()), ymdOf(new Date(Date.now() - 86400000))]) {
    await env.STATE.put(koFmKey(d, 6050200), "1", { expirationTtl: 6 * 3600 });
    await env.STATE.put(koSharedKey("Al Hilal", "Al Ittihad", d), "1", { expirationTtl: 6 * 3600 });
  }
  detHilal = detFor([DAW30], "31'", 1, 0, "Al Hilal", "Al Ittihad");
  const mark0 = posted.length;
  const outE = await runFeed(env, false);
  // NOTE: runFeed without MAKE_WEBHOOK in the env records the post in out[]
  // (Buffer is only called inside the MAKE_WEBHOOK branch, as in production);
  // the post record is outE[0].message, not the Buffer capture.
  check("E1 C1 feed goal posts in the same tick (no settle delay)", outE.length === 1 && (outE[0].message || "").startsWith("⚽"), JSON.stringify(outE.map((o) => (o.message || "").slice(0, 60))));
  check("E2 posted text is the Dawsari 30' goal for Al Hilal", (outE[0].message || "").includes("الهلال") && (outE[0].message || "").includes("الدقيقة 30"), (outE[0].message || "").slice(0, 120));
  // The mark advances to the item's indexedAt (generated inside the fetch
  // router during the run — a fresh iso(2) here would differ by milliseconds,
  // so assert advancement, not equality).
  check("E3 high-water mark advances past the confirmed goal", (await env.STATE.get("last:" + SA)) !== lastVal && Date.parse(await env.STATE.get("last:" + SA)) > Date.parse(lastVal), JSON.stringify(await env.STATE.get("last:" + SA)));
  bskyMode = "empty";
}

// ---------- (F) Source-level: the old holes are gone, the new code is present ----------
console.log("== F. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("F1 no C2-arithmetic confirm remains", !src.includes("C2-arithmetic"), "C2-arithmetic still present");
  check("F2 no S1-absence-clock contradiction remains", !src.includes("S1-absence-clock"), "S1-absence-clock still present");
  check("F3 no S2-score-disagree contradiction remains", !src.includes("S2-score-disagree"), "S2-score-disagree still present");
  check("F4 no blanket stale skip remains in the goal loop (kickoffTick's own stale skip at 4403 is untouched)", !src.includes('kind: "goal", idx: i, min, player, skip: "stale"'), "goal-loop stale skip still present");
  check("F5 U3-settle verdict present", src.includes('"U3-settle"'), "U3-settle missing");
  check("F6 U4-late-unconfirmed verdict present", src.includes('"U4-late-unconfirmed"'), "U4-late-unconfirmed missing");
  check("F7 late_goal_recovery guard log present", src.includes('"late_goal_recovery"'), "late_goal_recovery missing");
  check("F8 stale-posted skip present (already-posted stale goals still skip)", src.includes('skip: "stale-posted"'), "stale-posted missing");
  check("F9 verify_hold_goal guard log present", src.includes('"verify_hold_goal"'), "verify_hold_goal missing");
  check("F10 goal verify window is the full 30-min fresh window", src.includes("ageMin < 30"), "ageMin < 30 missing");
  check("F11 retraction helper present (mccorr: once-only key)", src.includes("mccorr:"), "mccorr: missing");
  check("F12 goal_retracted guard log present", src.includes('"goal_retracted"'), "goal_retracted missing");
  // 2026-11-24 (radical fix): Waad IS in PLAYERS_AR now, so toArabic renders
  // محمد وعد directly — no placeholder. The never-skip property is pinned
  // with a genuinely unresolvable name instead.
  check("F13 toArabic renders the Waad goal with the resolved name (محمد وعد, from the name table)", (() => { const ar = toArabic("GOAL! 22' — Mohammed Waad scores for Al-Sadd. Al Nassr FC 1–1 Al-Sadd. AFC Champions League Elite", AFC); return !!ar && ar.includes("محمد وعد") && !ar.includes("{{P:"); })(), "toArabic Waad not resolved to محمد وعد");
  check("F13b an unresolvable name is still kept as a placeholder for resolve(), never skipped", (() => { const ar = toArabic("GOAL! 22' — Zzqx Unknownname scores for Al-Sadd. Al Nassr FC 1–1 Al-Sadd. AFC Champions League Elite", AFC); return !!ar && ar.includes("{{P:Zzqx Unknownname@@Al-Sadd}}"); })(), "toArabic unknown name null or placeholder missing");
}

// ---------- (G) Guard log carries the three new traces ----------
console.log("== G. guard log traces ==");
{
  const guard = await readGuardLog();
  const whats = guard.map((g) => g.what);
  check("G1 guard log records late_goal_recovery", whats.includes("late_goal_recovery"), JSON.stringify(whats.slice(-10)));
  check("G2 guard log records verify_hold_goal", whats.includes("verify_hold_goal"), JSON.stringify(whats.slice(-10)));
  check("G3 guard log records goal_retracted", whats.includes("goal_retracted"), JSON.stringify(whats.slice(-10)));
}

globalThis.fetch = realFetch;
console.log(`\nsadd-goal-fix: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
