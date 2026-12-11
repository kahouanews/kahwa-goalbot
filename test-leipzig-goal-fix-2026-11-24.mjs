// test-leipzig-goal-fix-2026-11-24.mjs — Leipzig late-goal fix (UCL night 24 Nov 2026).
// Incidents (EVIDENCE.md, live-verified 25 Nov ~00:30 CET):
//  1. Leipzig: feed path posted Nusa 90+4' as "90", 6 min AFTER the FT post (21:58:35Z vs FT 21:52:48Z).
//  2. Porto FT: feed scorersBlock trusted one unverified actor post ("ناكهو 88'"); real Targhalline OG 2' absent.
//  3. Card: ONLY the Nusa post was text-only (Mbappé 84'/Cherki 86'/Vinícius 87' HAVE cards).
// Fix (worker.js, 2026-11-25): FT-posted suppression (both paths), stoppage-alias confirm
// (FotMob C1 / ESPN C4) + verified-minute rewrite, verify-cap hold, structured FT/HT
// scorers verification, CARD.goal/red resolve, loud text-only, card-build throw -> "".
// Every fix-proving check FAILS on pristine main and PASSES on patched worker.js
// (verified by running this file in ab-pristine/ too). Guard checks (B2, B3, C3, C4,
// A5, E2) pin behaviour that is identical on both — see IMPLEMENTATION.md.
// Run: node test-leipzig-goal-fix-2026-11-24.mjs
import * as W from "./worker.js";
import { readFileSync } from "node:fs";

const { verifyGoalDecide, verifyEspnGoal, parseScore, toArabic, getCard, guardFlush, wrapState,
  run: runFeed, mustCoverTick, mcPublish, fmScorersFrom, espnScorersFallback, firstGoodImage,
  emeraldCardUrl, resolve, koSharedKey, koFmKey } = W;

// 2026-11-29 (Auxerre KO-order fix): seed the KO directly in raw KV — the
// production precondition (the detector posted the KO at kickoff). Written
// DIRECTLY to env.STATE (not via claimOnce): with D1 off, claimOnce writes
// the mock DO while claimHeld (the gate's probe) reads ONLY raw KV — a
// claimOnce seed is invisible to the gate in this harness. Day = the feed
// item day (today) + the day before it.
const seedKo = async (env, home, away, fmId) => {
  const today = ymdOf(new Date()), prev = ymdOf(new Date(Date.now() - 86400000));
  for (const d of [today, prev]) {
    await env.STATE.put(koSharedKey(home, away, d), "1", { expirationTtl: 6 * 3600 });
    if (fmId) await env.STATE.put(koFmKey(d, fmId), "1", { expirationTtl: 6 * 3600 });
  }
};
const fmMinStr = W.fmMinStr, fmEventTime = W.fmEventTime;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

const UCL = "ucl.goalbot.dev";
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true" };
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };

// ---------- mock env (Map KV + list, as in test-sadd-goal-fix) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "", limit = 1000 } = {}) => [...store.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit),
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const seedMcDay = async (env, fmId, lg) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fmId, fmId, lg }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};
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
let guardWhats = [];
const drainGuard = async () => { const lines = await readGuardLog(); for (const l of lines) guardWhats.push(l.what); return lines.map((l) => l.what); };

// ---------- canned FotMob details ----------
const goalEv = (time, isHome, player, hs, as, extra = {}) => ({
  time, timeStr: String(time), type: "Goal", isHome, player: { id: 1, name: player },
  homeScore: hs, awayScore: as, ...extra,
});
const detFor = (events, clockShort, hs, as, home, away, finished = false) => ({
  header: {
    status: { finished, started: true, ongoing: !finished, liveTime: { short: clockShort, long: clockShort } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
// Leipzig 6106325 (live): Raum 6', Nusa 9', Udol 58', Nusa 90+4' (pre [2,1])
const LEIPZIG_DET = detFor([
  goalEv(6, true, "David Raum", 0, 0),
  goalEv(9, true, "Antonio Nusa", 1, 0),
  goalEv(58, false, "Matthieu Udol", 2, 0),
  goalEv(90, true, "Antonio Nusa", 2, 1, { timeStr: "90 + 4", overloadTime: 4 }),
], "90+4'", 3, 1, "RB Leipzig", "Lens");
const LEIPZIG_BUNDLE = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
  { id: 6106325, home: { name: "RB Leipzig" }, away: { name: "Lens" }, status: { started: true, finished: false } },
] }] };
const NUSA_GOAL_TEXT = "GOAL! 90' — Antonio Nusa scores for RB Leipzig. RB Leipzig 3–1 Lens. UEFA Champions League";
const scNusa = parseScore(NUSA_GOAL_TEXT);

// ---------- fetch router (modes set per section) ----------
let bundle = { leagues: [] };
let detById = {};
let bskyMain = {}; // actor -> [{uri, at, text}]
let bskyScorers = []; // texts for the limit=100 scorers fetch
let cloudMode = "good"; // "good" = JPEG magic bytes, "bad" = non-image
let espnSb = []; // ESPN scoreboard events (uefa.champions)
let espnSum = []; // ESPN summary details
const postedTexts = [];
const bufferBodies = [];
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).buffer;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  const mid = (u.match(/matchDetails\?matchId=(\d+)/) || [])[1];
  if (mid && detById[mid]) return { ok: true, json: async () => detById[mid] };
  if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) postedTexts.push(t); bufferBodies.push(b); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) {
    if (cloudMode === "good") return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, arrayBuffer: async () => JPEG.slice(0), json: async () => ({}), text: async () => "" };
    return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "text/html" : null) }, arrayBuffer: async () => new ArrayBuffer(0), json: async () => ({}), text: async () => "" };
  }
  if (u.includes("public.api.bsky.app")) {
    const actor = (u.match(/actor=([^&]+)/) || [])[1] || "";
    if (u.includes("limit=100")) return { ok: true, json: async () => ({ feed: bskyScorers.map((t, i) => ({ post: { uri: "at://x/sc" + i, author: { handle: actor }, indexedAt: iso(30 + i), record: { text: t } } })), cursor: undefined }) };
    const items = bskyMain[actor] || [];
    return { ok: true, json: async () => ({ feed: items.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: actor }, indexedAt: p.at, record: { text: p.text } } })) }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("uefa.champions/scoreboard")) return { ok: true, json: async () => ({ events: espnSb }) };
  if (u.includes("site.api.espn.com") && u.includes("summary?event=")) return { ok: true, json: async () => ({ header: { competitions: [{ details: espnSum }] } }) };
  if (u.includes("wikipedia.org") || u.includes("wikidata.org") || u.includes("thesportsdb.com") || u.includes("translate.googleapis.com") || u.includes("mymemory.translated.net") || u.includes("generativelanguage.googleapis.com")) return { ok: true, json: async () => ({}) };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const resetRouter = () => { bundle = { leagues: [] }; detById = {}; bskyMain = {}; bskyScorers = []; cloudMode = "good"; espnSb = []; espnSum = []; };

// ================= A. FT suppression =================
console.log("== A. FT suppression ==");
{
  // A1: feed goal + ev:ft:fm held -> dropped + goal_after_ft, HWM advances
  resetRouter();
  bundle = LEIPZIG_BUNDLE; detById = { 6106325: LEIPZIG_DET };
  bskyMain = { [UCL]: [{ uri: "n1", at: iso(5), text: NUSA_GOAL_TEXT }] };
  const env = makeEnv(BASE_ENV);
  const lastVal = iso(60);
  await env.STATE.put("last:" + UCL, lastVal);
  await env.STATE.put("ev:ft:fm6106325", "1");
  const m0 = guardWhats.length;
  const out = await runFeed(env, false);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  check("A1 feed goal after FT (ev:ft:fm held) posts nothing", out.length === 0, JSON.stringify(out.map((o) => (o.message || "").slice(0, 50))));
  check("A1 goal_after_ft logged", fresh.includes("goal_after_ft"), JSON.stringify(fresh));
  check("A1 HWM advances (item consumed, never retried)", (await env.STATE.get("last:" + UCL)) !== lastVal, JSON.stringify(await env.STATE.get("last:" + UCL)));
}
{
  // A2: same with mcft: held
  resetRouter();
  bundle = LEIPZIG_BUNDLE; detById = { 6106325: LEIPZIG_DET };
  bskyMain = { [UCL]: [{ uri: "n1", at: iso(5), text: NUSA_GOAL_TEXT }] };
  const env = makeEnv(BASE_ENV);
  const lastVal = iso(60);
  await env.STATE.put("last:" + UCL, lastVal);
  await env.STATE.put("mcft:6106325", "1");
  const m0 = guardWhats.length;
  const out = await runFeed(env, false);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  check("A2 feed goal after FT (mcft: held) posts nothing", out.length === 0, JSON.stringify(out.map((o) => (o.message || "").slice(0, 50))));
  check("A2 goal_after_ft logged", fresh.includes("goal_after_ft"), JSON.stringify(fresh));
  check("A2 HWM advances (item consumed, never retried)", (await env.STATE.get("last:" + UCL)) !== lastVal, JSON.stringify(await env.STATE.get("last:" + UCL)));
}
{
  // A4: mustCover live-goal loop + FT claim -> skip goal-after-ft, no post.
  // (A3 lives with the B6 drive below: same fixture, no FT claim -> goal proceeds.)
  resetRouter();
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "6106325", "uefa.champions");
  detById = { 6106325: detFor([
    goalEv(6, true, "David Raum", 0, 0),
    goalEv(9, true, "Antonio Nusa", 1, 0),
    goalEv(58, false, "Matthieu Udol", 2, 0),
    goalEv(90, true, "Antonio Nusa", 2, 1, { timeStr: "90 + 4", overloadTime: 4 }),
  ], "95'", 3, 1, "RB Leipzig", "Lens") };
  await env.STATE.put("ev:ft:fm6106325", "1");
  const m0 = guardWhats.length;
  const out = await mustCoverTick(env);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  const goals = out.filter((o) => o.kind === "goal");
  check("A4 mustCover live goal after FT posts nothing", !goals.some((o) => o.posted), JSON.stringify(goals));
  check("A4 all 4 live goals skip goal-after-ft", goals.length === 4 && goals.every((o) => o.skip === "goal-after-ft"), JSON.stringify(goals.map((o) => [o.min, o.skip])));
  check("A4 goal_after_ft logged (mustcover)", fresh.includes("goal_after_ft"), JSON.stringify(fresh));
}
{
  // A5: mustCover, no FT claim -> the late Nusa 90+4' goal posts (no over-suppression).
  // Different fixture from A4 (Arsenal–Dortmund) so A4's claims cannot interfere.
  resetRouter();
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "7100014", "uefa.champions");
  detById = { 7100014: detFor([
    goalEv(10, true, "Viktor Gyökeres", 0, 0),
    goalEv(55, false, "Maximilian Beier", 1, 0),
    goalEv(90, true, "Viktor Gyökeres", 1, 1, { timeStr: "90 + 4", overloadTime: 4 }),
  ], "96'", 2, 1, "Arsenal", "Borussia Dortmund") };
  const mark0 = postedTexts.length;
  const out = await mustCoverTick(env);
  check("A5 mustCover, no FT claim: Gyökeres 90+4' posts", out.some((o) => o.kind === "goal" && o.player === "Viktor Gyökeres" && o.min === "90+4" && o.posted === true), JSON.stringify(out.map((o) => [o.kind, o.player, o.min, o.posted, o.skip])));
  check("A5 posted caption carries the true minute 90+4", postedTexts.slice(mark0).some((t) => t.includes("في الدقيقة 90+4")), JSON.stringify(postedTexts.slice(mark0).map((t) => t.slice(0, 60))));
}

// ================= B. Stoppage minutes =================
console.log("== B. stoppage minutes ==");
{
  // B1: verifyGoalDecide claim 90 vs FotMob 90+4 (pre [2,1], claimed [3,1]) -> alias confirmed
  const d = verifyGoalDecide(LEIPZIG_DET, scNusa, 90, "RB Leipzig");
  check("B1 claim 90 vs FotMob 90+4 -> confirmed C1-stoppage-alias, mmin 90+4", d.v === "confirmed" && d.why === "C1-stoppage-alias" && d.mmin === "90+4", JSON.stringify(d));
}
{
  // B2 (GUARD, passes on pristine too — same P1 outcome both sides): score arithmetic
  // disagrees (FotMob pre [2,0] -> post [3,0] != claimed [3,1]) -> NOT alias-confirmed.
  // The alias must not let a phantom at the base minute ride a real stoppage goal.
  const det2 = detFor([
    goalEv(6, true, "David Raum", 0, 0),
    goalEv(9, true, "Antonio Nusa", 1, 0),
    goalEv(90, true, "Antonio Nusa", 2, 0, { timeStr: "90 + 4", overloadTime: 4 }),
  ], "90+4'", 3, 0, "RB Leipzig", "Lens");
  const d = verifyGoalDecide(det2, scNusa, 90, "RB Leipzig");
  check("B2 score arithmetic disagrees -> NOT alias-confirmed", d.v !== "confirmed" || d.why !== "C1-stoppage-alias", JSON.stringify(d));
}
{
  // B3 (GUARD, passes on pristine too): claim 90 vs FotMob 90' no overload -> C1 as before, no alias.
  const det3 = detFor([
    goalEv(6, true, "David Raum", 0, 0),
    goalEv(9, true, "Antonio Nusa", 1, 0),
    goalEv(90, true, "Antonio Nusa", 2, 1),
  ], "91'", 3, 1, "RB Leipzig", "Lens");
  const d = verifyGoalDecide(det3, scNusa, 90, "RB Leipzig");
  check("B3 claim 90 vs FotMob 90' (no overload) -> C1-minute-team, no alias", d.v === "confirmed" && d.why === "C1-minute-team" && !d.mmin, JSON.stringify(d));
}
{
  // B4: verifyEspnGoal ESPN "90'+4'" vs claim 90 -> C4-espn-stoppage-alias, mmin "90+4"
  resetRouter();
  espnSb = [{ id: "401915299", competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "RB Leipzig" } },
    { homeAway: "away", team: { displayName: "Lens" } },
  ] }] }];
  espnSum = [{ scoringPlay: true, clock: { displayValue: "90'+4'" }, team: { displayName: "RB Leipzig" }, participants: [{ athlete: { displayName: "Antonio Nusa" } }] }];
  const d = await verifyEspnGoal(makeEnv(), scNusa, 90, "RB Leipzig");
  check("B4 ESPN 90'+4' vs claim 90 -> confirmed C4-espn-stoppage-alias, mmin 90+4", d.v === "confirmed" && d.why === "C4-espn-stoppage-alias" && d.mmin === "90+4", JSON.stringify(d));
}
{
  // B4b (COORDINATOR, 2026-11-25 E3b): claim at the TRUE minute 94 vs ESPN "90'+4'" ->
  // C4-espn-minute-team. hasMatch now strips ALL apostrophes so it compares true minutes
  // (goalMin("90+4") = 94); before E3b the single-strip truncation made it |90-94| = 4 -> U4 hold.
  // 2026-11-26 (sports audit, Kaiky OG): a plain minute confirm now returns the verified
  // minute in display form (mmin "90+4"), so run__0 rewrites a "94" caption to "90+4".
  resetRouter();
  espnSb = [{ id: "401915299", competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "RB Leipzig" } },
    { homeAway: "away", team: { displayName: "Lens" } },
  ] }] }];
  espnSum = [{ scoringPlay: true, clock: { displayValue: "90'+4'" }, team: { displayName: "RB Leipzig" }, participants: [{ athlete: { displayName: "Antonio Nusa" } }] }];
  const d = await verifyEspnGoal(makeEnv(), scNusa, 94, "RB Leipzig");
  check("B4b ESPN 90'+4' vs claim 94 -> confirmed C4-espn-minute-team (true-minute compare)", d.v === "confirmed" && d.why === "C4-espn-minute-team" && d.mmin === "90+4", JSON.stringify(d));
}
{
  // B5: fmMinStr units
  check("B5 fmMinStr timeStr '90 + 4' -> '90+4'", typeof fmMinStr === "function" && fmMinStr({ timeStr: "90 + 4" }) === "90+4", String(typeof fmMinStr));
  check("B5 fmMinStr no timeStr, time 90 overload 4 -> '90+4'", typeof fmMinStr === "function" && fmMinStr({ time: 90, overloadTime: 4 }) === "90+4", String(typeof fmMinStr));
  check("B5 fmMinStr no overload -> '90'", typeof fmMinStr === "function" && fmMinStr({ time: 90, overloadTime: 0 }) === "90", String(typeof fmMinStr));
  check("B5 fmMinStr empty timeStr, time 45 -> '45'", typeof fmMinStr === "function" && fmMinStr({ time: 45, timeStr: "" }) === "45", String(typeof fmMinStr));
}
{
  // B6: feed e2e — actor "GOAL! 90' — Nusa" + FotMob Nusa 90+4 -> posted caption "في الدقيقة 90+4".
  // A3 is proved by the same drive: with no FT claim the goal proceeds (out has the post).
  resetRouter();
  bundle = LEIPZIG_BUNDLE; detById = { 6106325: LEIPZIG_DET };
  bskyMain = { [UCL]: [{ uri: "n1", at: iso(5), text: NUSA_GOAL_TEXT }] };
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:" + UCL, iso(60));
  await seedKo(env, "RB Leipzig", "Lens", 6106325);
  const out = await runFeed(env, false);
  const msg = (out[0] && out[0].message) || "";
  check("A3 no FT claim -> goal proceeds (out has the post)", out.length === 1 && msg.startsWith("⚽"), JSON.stringify(out.map((o) => (o.message || "").slice(0, 50))));
  check("B6 posted caption contains the VERIFIED minute 90+4", msg.includes("في الدقيقة 90+4"), msg.slice(0, 120));
  check("B6 posted caption does NOT keep the actor's truncated 90", msg.length > 0 && !/في الدقيقة 90[^+]/.test(msg), msg.slice(0, 120));
  globalThis.__b6out = out;
}
{
  // B7: espnScorersFallback ESPN branch — "90'+4'" -> "90+4" (no trailing apostrophe)
  // + true-minute sort (91' before 90+4').
  resetRouter();
  espnSb = [{ id: "401915298", date: new Date().toISOString(), competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Real Madrid" } },
    { homeAway: "away", team: { displayName: "PSV Eindhoven" } },
  ] }] }];
  espnSum = [
    { scoringPlay: true, clock: { displayValue: "91'" }, team: { displayName: "Real Madrid" }, participants: [{ athlete: { displayName: "Player A" } }] },
    { scoringPlay: true, clock: { displayValue: "90'+4'" }, team: { displayName: "Real Madrid" }, participants: [{ athlete: { displayName: "Player B" } }] },
  ];
  const fb = await espnScorersFallback(makeEnv(), { home: "Real Madrid", away: "PSV Eindhoven", hs: "2", as: "0", league: "UEFA Champions League" });
  check("B7 ESPN minute renders 90+4' (no double apostrophe)", !!fb && fb.blk.includes("90+4'") && !fb.blk.includes("90+4''"), fb ? fb.blk : "null");
  check("B7 true-minute sort: 91' before 90+4'", !!fb && fb.blk.indexOf("91'") !== -1 && fb.blk.indexOf("91'") < fb.blk.indexOf("90+4'"), fb ? fb.blk : "null");
}

// ================= C. FT scorers =================
console.log("== C. FT scorers ==");
{
  // C1: feed blk (Nacho 88' Feyenoord) vs structured (Targhalline OG 2' Porto) -> structured wins
  resetRouter();
  bundle = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
    { id: 6106307, home: { name: "Feyenoord" }, away: { name: "FC Porto" }, status: { started: true, finished: true } },
  ] }] };
  detById = { 6106307: detFor([
    { time: 2, timeStr: "2", type: "Goal", isHome: false, ownGoal: true, goalDescription: "Own goal", player: { name: "Oussama Targhalline" }, homeScore: 0, awayScore: 0 },
  ], "FT", 0, 1, "Feyenoord", "FC Porto", true) };
  bskyMain = { [UCL]: [{ uri: "ft1", at: iso(3), text: "🏁 FULLTIME. Feyenoord 0–1 FC Porto. UEFA Champions League" }] };
  bskyScorers = ["GOAL! 88' — Nacho Ferri scores for Feyenoord. Feyenoord 0–1 FC Porto. UEFA Champions League"];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:" + UCL, iso(60));
  await seedKo(env, "Feyenoord", "FC Porto", 6106307);
  const m0 = guardWhats.length;
  const out = await runFeed(env, false);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  const msg = (out[0] && out[0].message) || "";
  check("C1 FT caption has the real scorer: Targhalline 2' (ضد مرماه) for Porto", msg.includes("(ضد مرماه)") && msg.includes("2'") && msg.includes("بورتو"), msg.slice(0, 300));
  check("C1 FT caption does NOT carry the phantom ناكهو 88'", !msg.includes("ناكهو") && !msg.includes("88'"), msg.slice(0, 300));
  check("C1 ft_scorers_feed_mismatch logged", fresh.includes("ft_scorers_feed_mismatch"), JSON.stringify(fresh));
}
{
  // C2: feed blk agrees with structured -> feed blk kept, NO mismatch log (portrait path intact)
  resetRouter();
  bundle = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
    { id: 6106243, home: { name: "Real Madrid" }, away: { name: "PSV Eindhoven" }, status: { started: true, finished: true } },
  ] }] };
  detById = { 6106243: detFor([goalEv(30, true, "Kylian Mbappé", 0, 0)], "FT", 1, 0, "Real Madrid", "PSV Eindhoven", true) };
  bskyMain = { [UCL]: [{ uri: "ft2", at: iso(3), text: "🏁 FULLTIME. Real Madrid 1–0 PSV Eindhoven. UEFA Champions League" }] };
  bskyScorers = ["GOAL! 30' — Kylian Mbappé scores for Real Madrid. Real Madrid 1–0 PSV Eindhoven. UEFA Champions League"];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:" + UCL, iso(60));
  await seedKo(env, "Real Madrid", "PSV Eindhoven", 6106243);
  const m0 = guardWhats.length;
  const out = await runFeed(env, false);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  const msg = (out[0] && out[0].message) || "";
  check("C2 agreeing feed blk kept: caption has مبابي 30'", msg.includes("مبابي") && msg.includes("30'"), msg.slice(0, 300));
  check("C2 NO ft_scorers_feed_mismatch when feed agrees", !fresh.includes("ft_scorers_feed_mismatch"), JSON.stringify(fresh));
}
{
  // C3 (GUARD, passes on pristine too): structured incomplete (FotMob 0 goals, score 0-1)
  // -> feed blk kept (fail open).
  resetRouter();
  bundle = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
    { id: 6106339, home: { name: "Galatasaray" }, away: { name: "Aston Villa" }, status: { started: true, finished: true } },
  ] }] };
  detById = { 6106339: detFor([], "FT", 1, 0, "Galatasaray", "Aston Villa", true) };
  espnSb = []; // ESPN has no such event either -> structured stays null
  bskyMain = { [UCL]: [{ uri: "ft3", at: iso(3), text: "🏁 FULLTIME. Galatasaray 1–0 Aston Villa. UEFA Champions League" }] };
  bskyScorers = ["GOAL! 88' — Ollie Watkins scores for Aston Villa. Galatasaray 1–0 Aston Villa. UEFA Champions League"];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:" + UCL, iso(60));
  await seedKo(env, "Galatasaray", "Aston Villa", 6106339);
  const m0 = guardWhats.length;
  await runFeed(env, false); // BL-04D E10 Q3: unchecked feed blk -> scorer_defer first tick
  const out = await runFeed(env, false); // next tick: structured still missing, feed blk kept (fail open)
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  const msg = (out[0] && out[0].message) || "";
  check("C3 incomplete structured list -> feed blk kept after one scorer_defer tick (88' present)", msg.includes("88'"), msg.slice(0, 300));
  check("C3 NO ft_scorers_feed_mismatch when structured is missing", !fresh.includes("ft_scorers_feed_mismatch"), JSON.stringify(fresh));
}
{
  // C4 (GUARD, passes on pristine too): feed blk empty -> existing fallback unchanged
  // (FotMob scorers via the ESPN fallback's fm branch).
  resetRouter();
  bundle = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
    { id: 6106259, home: { name: "Arsenal" }, away: { name: "Borussia Dortmund" }, status: { started: true, finished: true } },
  ] }] };
  detById = { 6106259: detFor([
    goalEv(10, true, "Viktor Gyökeres", 0, 0),
    goalEv(55, false, "Maximilian Beier", 1, 0),
  ], "FT", 1, 1, "Arsenal", "Borussia Dortmund", true) };
  bskyMain = { [UCL]: [{ uri: "ft4", at: iso(3), text: "🏁 FULLTIME. Arsenal 1–1 Borussia Dortmund. UEFA Champions League" }] };
  bskyScorers = [];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:" + UCL, iso(60));
  await seedKo(env, "Arsenal", "Borussia Dortmund", 6106259);
  const out = await runFeed(env, false);
  const msg = (out[0] && out[0].message) || "";
  check("C4 empty feed blk -> fallback scorers present (Gyökeres 10', Beier 55')", msg.includes("10'") && msg.includes("55'") && msg.includes("غيوكيريس"), msg.slice(0, 300));
}

// ================= D. Verify cap =================
console.log("== D. verify cap ==");
{
  // D1 (BL-04D E10 1c): VERIFY_CAP raised 8 -> 12, so 9 verifiable goals in
  // one tick ALL verify+post now (the 9th was verify_cap_hold under cap 8;
  // the cap-12 boundary itself is pinned in test-bl04d-e10-q3-1c)
  resetRouter();
  const teams9 = [
    ["Real Madrid", "PSV Eindhoven", "Kylian Mbappé", 7100001],
    ["Arsenal", "Borussia Dortmund", "Viktor Gyökeres", 7100002],
    ["Manchester City", "Napoli", "Rayan Cherki", 7100003],
    ["Galatasaray", "Aston Villa", "Deniz Gül", 7100004],
    ["Slovan Bratislava", "Real Betis", "Cucho Hernández", 7100005],
    ["RB Leipzig", "Lens", "Antonio Nusa", 7100006],
    ["Feyenoord", "FC Porto", "Ayase Ueda", 7100007],
    ["Liverpool", "Chelsea", "Mohamed Salah", 7100008],
    ["Juventus", "Benfica", "Dušan Vlahović", 7100009],
  ];
  bundle = { leagues: [{ name: "Champions League", ccode: "INT", matches: teams9.map(([h, a, , id]) => ({ id, home: { name: h }, away: { name: a }, status: { started: true, finished: false } })) }] };
  for (const [h, a, p, id] of teams9) detById[id] = detFor([goalEv(30, true, p, 0, 0)], "31'", 1, 0, h, a);
  // feed newest-first; run__0 reverses -> oldest (9 min ago) processed first
  bskyMain = { [UCL]: teams9.map(([h, a, p], i) => ({ uri: "d1-" + i, at: iso(9 - i), text: `GOAL! 30' — ${p} scores for ${h}. ${h} 1–0 ${a}. UEFA Champions League` })).reverse() };
  const env = makeEnv(BASE_ENV);
  const lastVal = iso(60);
  await env.STATE.put("last:" + UCL, lastVal);
  for (const [h, a, , id] of teams9) await seedKo(env, h, a, id);
  const m0 = guardWhats.length;
  const out = await runFeed(env, false);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  check("D1 9 verifiable goals in one tick -> all 9 post (VERIFY_CAP=12)", out.length === 9 && out.every((o) => (o.message || "").startsWith("⚽")), JSON.stringify(out.map((o) => (o.message || "").slice(0, 40))));
  check("D1 9th goal (Vlahović, newest) POSTED under the raised cap", out.some((o) => (o.message || "").includes("فلاهوفيتش") || (o.message || "").includes("Vlahović")), JSON.stringify(out.map((o) => (o.message || "").slice(0, 40))));
  check("D1 NO verify_cap_hold under cap 12", !fresh.includes("verify_cap_hold"), JSON.stringify(fresh));
}
{
  // D2 (BL-04D E10 1c): FT is non-priority — VERIFY_RESERVE=6 holds it once
  // verified >= 6, so 8 goals + 1 FT still holds the FT (reserve for goal/KO)
  resetRouter();
  const teams8 = [
    ["Inter", "Barcelona", "Lautaro Martínez", 7100016],
    ["Bayern Munich", "Paris Saint-Germain", "Harry Kane", 7100017],
    ["AC Milan", "Ajax", "Rafael Leão", 7100018],
    ["Atlético Madrid", "Sevilla", "Julián Álvarez", 7100019],
    ["Napoli", "Atalanta", "Romelu Lukaku", 7100022],
    ["Sporting CP", "Marseille", "Viktor Gyökeres", 7100023],
    ["PSV Eindhoven", "Feyenoord", "Noa Lang", 7100024],
    ["Benfica", "FC Porto", "Samu Aghehowa", 7100025],
  ];
  bundle = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
    ...teams8.map(([h, a, , id]) => ({ id, home: { name: h }, away: { name: a }, status: { started: true, finished: false } })),
    { id: 7100010, home: { name: "Juventus" }, away: { name: "Benfica" }, status: { started: true, finished: true } },
  ] }] };
  for (const [h, a, p, id] of teams8) detById[id] = detFor([goalEv(30, true, p, 0, 0)], "31'", 1, 0, h, a);
  detById[7100010] = detFor([goalEv(30, true, "Dušan Vlahović", 0, 0)], "FT", 1, 0, "Juventus", "Benfica", true);
  const goalItems = teams8.map(([h, a, p], i) => ({ uri: "d2-" + i, at: iso(9 - i), text: `GOAL! 30' — ${p} scores for ${h}. ${h} 1–0 ${a}. UEFA Champions League` }));
  // feed is newest-first: FT (1 min ago) first, then goals newest-first; run__0
  // reverses it, so the FT is processed LAST (after the 8 verifications).
  bskyMain = { [UCL]: [{ uri: "d2-ft", at: iso(1), text: "🏁 FULLTIME. Juventus 1–0 Benfica. UEFA Champions League" }, ...goalItems.slice().reverse()] };
  const env = makeEnv(BASE_ENV);
  const lastVal = iso(60);
  await env.STATE.put("last:" + UCL, lastVal);
  for (const [h, a, , id] of teams8) await seedKo(env, h, a, id);
  await seedKo(env, "Juventus", "Benfica", 7100010);
  const m0 = guardWhats.length;
  const out = await runFeed(env, false);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  check("D2 8 goals + 1 FT in one tick -> only the 8 goals post", out.length === 8 && out.every((o) => (o.message || "").startsWith("⚽")), JSON.stringify(out.map((o) => (o.message || "").slice(0, 40))));
  check("D2 FT item NOT posted when the counter is exhausted", !out.some((o) => (o.message || "").startsWith("🏁")), JSON.stringify(out.map((o) => (o.message || "").slice(0, 40))));
  check("D2 verify_cap_hold logged for the FT", fresh.includes("verify_cap_hold"), JSON.stringify(fresh));
  check("D2 HWM held", (await env.STATE.get("last:" + UCL)) === lastVal, JSON.stringify(await env.STATE.get("last:" + UCL)));
}

// ================= E. Cards =================
console.log("== E. cards ==");
{
  // E1: CARD.goal.player placeholder resolved before emeraldCardUrl (Nusa case).
  // Uses the B6 drive's posted image: no {{P: in the URL; player renders "نوسا".
  const img = (globalThis.__b6out && globalThis.__b6out[0] && globalThis.__b6out[0].image) || "";
  check("E1 goal card URL has no {{P: placeholder", !!img && !img.includes("{{P:") && !img.includes("%7B%7BP"), img.slice(0, 200));
  check("E1 goal card URL renders the resolved scorer (نوسا)", !!img && dec(img).includes("نوسا"), dec(img).slice(0, 400));
}
{
  // E2 (REGRESSION PIN, passes on pristine too): firstGoodImage accepts the Nusa URL —
  // the placeholder does NOT break validation (the incident was silent text-only, not a block).
  resetRouter();
  cloudMode = "good";
  toArabic(NUSA_GOAL_TEXT, UCL);
  const card = getCard();
  check("E2 toArabic keeps the unresolvable Nusa placeholder in CARD.goal.player", !!(card && card.goal && card.goal.player && card.goal.player.includes("{{P:Antonio Nusa@@RB Leipzig}}")), JSON.stringify(card && card.goal));
  const u = emeraldCardUrl("goal", card);
  const good = await firstGoodImage([u]);
  check("E2 firstGoodImage accepts the Nusa card URL (placeholder does not break validation)", good === u && !!good, String(good).slice(0, 120));
  check("E2 the accepted URL still carries the raw placeholder pre-resolve", dec(u).includes("{{P:Antonio Nusa@@RB Leipzig}}"), dec(u).slice(0, 300));
}
{
  // E3 (feed): cardImageFor empty -> post_text_only logged at the feed hand-off.
  resetRouter();
  cloudMode = "bad";
  bundle = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
    { id: 7100026, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { started: true, finished: false } },
  ] }] };
  detById = { 7100026: detFor([goalEv(30, true, "Kylian Mbappé", 0, 0)], "31'", 1, 0, "Real Madrid", "Barcelona") };
  bskyMain = { [UCL]: [{ uri: "e3f", at: iso(2), text: "GOAL! 30' — Kylian Mbappé scores for Real Madrid. Real Madrid 1–0 Barcelona. UEFA Champions League" }] };
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:" + UCL, iso(60));
  await seedKo(env, "Real Madrid", "Barcelona", 7100026);
  const m0 = guardWhats.length;
  const out = await runFeed(env, false);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  check("E3 feed: goal still posts when the card fails", out.length === 1 && (out[0].message || "").startsWith("⚽"), JSON.stringify(out.map((o) => (o.message || "").slice(0, 40))));
  check("E3 feed: post goes out text-only (image '')", out.length === 1 && out[0].image === "", JSON.stringify(out.map((o) => o.image)));
  check("E3 feed: post_text_only logged", fresh.includes("post_text_only"), JSON.stringify(fresh));
}
{
  // E3 (mustCover): cardImageFor empty -> post_text_only logged at the mustCover hand-off.
  resetRouter();
  cloudMode = "bad";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "7100021", "uefa.champions");
  detById = { 7100021: detFor([goalEv(30, true, "Son Heung-min", 0, 0)], "31'", 1, 0, "Tottenham Hotspur", "Newcastle United") };
  const m0 = guardWhats.length;
  const out = await mustCoverTick(env);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  check("E3 mustCover: goal still posts when the card fails", out.some((o) => o.kind === "goal" && o.posted === true), JSON.stringify(out));
  check("E3 mustCover: post_text_only logged", fresh.includes("post_text_only"), JSON.stringify(fresh));
}
{
  // E4: card-build throw in mcPublish -> image "" + card_build_throw, never /img/*.jpg.
  resetRouter();
  cloudMode = "good";
  const env = makeEnv(BASE_ENV);
  const badCard = { home: "ريال مدريد", away: "آيندهوفن", hs: "5", as: "1", get sub() { throw new Error("boom-sub"); } };
  const ar = "⚽ هدف! مبابي يسجل لريال مدريد في الدقيقة 30\n🔸 ريال مدريد: 1\n🔸 آيندهوفن: 0";
  const m0 = guardWhats.length;
  const b0 = bufferBodies.length;
  const ok = await mcPublish(env, ar, "goal", true, { id: "fm7100013", home: "Real Madrid", away: "PSV Eindhoven", lgName: "UEFA Champions League" }, "mctest:throw:1", false, badCard);
  await drainGuard();
  const fresh = guardWhats.slice(m0);
  const bodies = bufferBodies.slice(b0);
  const assets = bodies.flatMap((b) => b?.variables?.i?.assets || []);
  check("E4 card-build throw still publishes (text-only, never kills the post)", ok === true, JSON.stringify(ok));
  check("E4 card-build throw -> card_build_throw logged", fresh.includes("card_build_throw"), JSON.stringify(fresh));
  check("E4 no /img/*.jpg URL reaches the publisher", bodies.length > 0 && !JSON.stringify(bodies).includes("/img/"), JSON.stringify(bodies).slice(0, 300));
  check("E4 published assets are empty (text-only)", assets.length === 0, JSON.stringify(assets));
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("E4 kickoffTick catch no longer keeps the /img/ko.jpg fallback (source)", !src.includes("card build failure keeps the /img/ko.jpg fallback"), "old ko fallback comment still present");
}

// ================= F. Sort =================
console.log("== F. sort ==");
{
  // F-unit: events [90+4, 93'] order to [93', 90+4'] via fmEventTime
  const evs = [{ time: 90, overloadTime: 4 }, { time: 93, overloadTime: 0 }];
  const sorted = typeof fmEventTime === "function" ? [...evs].sort((a, b) => fmEventTime(a) - fmEventTime(b)) : [];
  check("F1 fmEventTime orders [90+4, 93'] as [93', 90+4']", typeof fmEventTime === "function" && sorted[0].time === 93 && sorted[1].time === 90 && sorted[1].overloadTime === 4, JSON.stringify(sorted));
  check("F1 fmEventTime(90+4) = 94, fmEventTime(93) = 93", typeof fmEventTime === "function" && fmEventTime({ time: 90, overloadTime: 4 }) === 94 && fmEventTime({ time: 93 }) === 93, String(typeof fmEventTime));
}
{
  // F-drive: mustCover live goals [90+4', 93'] post in true-minute order [93', 90+4']
  resetRouter();
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "7100015", "uefa.champions");
  detById = { 7100015: detFor([
    { time: 90, timeStr: "90 + 4", type: "Goal", isHome: true, player: { name: "Kylian Mbappé" }, homeScore: 2, awayScore: 0, overloadTime: 4 },
    { time: 93, timeStr: "93", type: "Goal", isHome: true, player: { name: "Vinícius Júnior" }, homeScore: 1, awayScore: 0 },
  ], "95'", 3, 0, "Real Madrid", "PSV Eindhoven") };
  const out = await mustCoverTick(env);
  const mins = out.filter((o) => o.kind === "goal" && o.posted).map((o) => o.min);
  check("F2 mustCover posts late goals in true-minute order [93', 90+4']", JSON.stringify(mins) === JSON.stringify(["93", "90+4"]), JSON.stringify(mins));
}
{
  // F-source: the new code is present, the old holes are gone
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("F3 C1-stoppage-alias present", src.includes("C1-stoppage-alias"), "missing");
  check("F3 C4-espn-stoppage-alias present", src.includes("C4-espn-stoppage-alias"), "missing");
  check("F3 goal_after_ft guard present (both paths)", (src.match(/goal_after_ft/g) || []).length >= 2, "missing");
  check("F3 verify_cap_hold guard present", src.includes("verify_cap_hold"), "missing");
  check("F3 ft_scorers_feed_mismatch guard present", src.includes("ft_scorers_feed_mismatch"), "missing");
  check("F3 post_text_only guard present", src.includes("post_text_only"), "missing");
  check("F3 card_build_throw guard present", src.includes("card_build_throw"), "missing");
  check("F3 fmMinStr/fmEventTime helpers present + exported", src.includes("const fmMinStr") && src.includes("const fmEventTime") && src.includes("fmMinStr, fmEventTime"), "missing");
  check("F3 no bare-time minute fallback remains (mustCover/fmScorersFrom)", !src.includes('?? "?").replace(/\\s+/g, "")'), "bare-time fallback still present");
  check("F3 old sort comparator gone", !src.includes("((+a.time) || (+a.overloadTime) || 0)"), "old comparator still present");
  check("F3 verified-minute rewrite present", src.includes("goalVMin"), "missing");
}

await drainGuard();
globalThis.fetch = realFetch;
console.log(`\nleipzig-goal-fix: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
