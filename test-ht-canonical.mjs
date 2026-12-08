// test-ht-canonical.mjs — stable HT identity (canonical fixture key),
// 21 Nov 2026. Companion to test-ht-dedupe.mjs (the sibling's text-key
// fix, 25/25) — this file proves the SECOND layer added on top of it.
//
// Why a second layer: the text key ev:sha16(evKey("ht", ar)) is only as
// stable as the caption rendering. It closes the Nice–PSG incident
// (both paths render identical 🔸 lines — test-ht-dedupe D1), but it
// cannot survive (a) a team spelling the name table renders
// differently on the two paths (the FT Troyes precedent, 20 Nov 2026:
// ESTAC Troyes -> إستاك ترويس vs Troyes -> تروا; latent today:
// tr("PSV") = آيندهوفن vs tr("PSV Eindhoven") = بي إس في آيندهوفن),
// or (b) a UTC-day-boundary split (the text key embeds the UTC day).
//
// Fix (this change — stable HT identity, mirroring v138 goals + the FT
// canonical key):
//   1. mustCover (mcPublish): for ht, evK2 is the CANONICAL key
//      ev:ht:fm<fmId> (fixture id — no caption text, no day), and evK3
//      is the text key as well (the feed path falls back to it when
//      fmFindMatch finds no match). Both released on publish failure.
//   2. Feed path (run__0): htMid via fmFindMatch (identity lookup
//      ONLY, not verification — an unresolvable HT still posts via the
//      text key, so a FotMob outage can never swallow an HT); evK is
//      ev:ht:fm<htMid> when known, else the text key (the FT pattern).
//   3. Tick lock: already serializes mustCoverTick -> run in one chain
//      (test-ht-dedupe E / F8); unchanged here.
//
// Run: node test-ht-canonical.mjs
import { mustCoverTick, run as runFeed, mcGoalKey, goalEvKey, evKey, sha16, toArabic, tr, fmFindMatch, parseScore, kvFlush, guardFlush, wrapState } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const LIGUE1 = "ligue1.goalbot.dev";

// Mock env: same pattern as test-dup-goal-fix.mjs (Map KV; KV_BUDGET
// "false" skips the KV-budget gate in claimOnce). put() records [key,
// opts] so the TTL policy can be asserted.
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
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make" }; // MAKE_WEBHOOK must be set: run__0 only calls bufferPost when ENABLED + MAKE_WEBHOOK are present (without it out.push records the item but nothing is sent — the sibling's test-ht-dedupe sets the same dummy)
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();

// --- Fixtures: every one has PSG (bigTeam + top), so toArabic passes
// and the feed HT gate passes. Goals carry pre-goal scores
// (fmScorersFrom requires the goal count to equal hs+as). ---
const G = (time, isHome, name, hs, as) => ({ type: "Goal", time, timeStr: String(time), isHome, isGoal: true, player: { name }, homeScore: hs, awayScore: as });
const FIX = {
  nice: { fmId: "6000001", home: "Nice", away: "Paris Saint-Germain", hs: 1, as: 2, text: "⏸️ HALFTIME. Nice 1–2 Paris Saint-Germain. Ligue 1",
    goals: [G(12, true, "Evann Guessand", 0, 0), G(23, false, "Ousmane Dembélé", 1, 0), G(38, false, "Bradley Barcola", 1, 1)] },
  psgMar: { fmId: "6000002", home: "Paris Saint-Germain", away: "Marseille", hs: 2, as: 0, text: "⏸️ HALFTIME. Paris Saint-Germain 2–0 Marseille. Ligue 1",
    goals: [G(18, true, "Ousmane Dembélé", 0, 0), G(33, true, "Bradley Barcola", 1, 0)] },
  psgLyon: { fmId: "6000003", home: "Paris Saint-Germain", away: "Lyon", hs: 1, as: 0, text: "⏸️ HALFTIME. Paris Saint-Germain 1–0 Lyon. Ligue 1",
    goals: [G(41, true, "Ousmane Dembélé", 0, 0)] },
  psgMon: { fmId: "6000004", home: "Paris Saint-Germain", away: "Monaco", hs: 3, as: 1, text: "⏸️ HALFTIME. Paris Saint-Germain 3–1 Monaco. Ligue 1",
    goals: [G(9, true, "Bradley Barcola", 0, 0), G(21, false, "Mika Biereth", 1, 0), G(30, true, "Ousmane Dembélé", 1, 1), G(44, true, "Khvicha Kvaratskhelia", 2, 1)] },
  // Own fixture for section F: CLAIM_MEM is module-level, so reusing
  // section B's PSG-Marseille fixture would make the feed's text-key
  // claim collide with section B's already-claimed key in this process.
  psgRen: { fmId: "6000005", home: "Paris Saint-Germain", away: "Rennes", hs: 2, as: 1, text: "⏸️ HALFTIME. Paris Saint-Germain 2–1 Rennes. Ligue 1",
    goals: [G(10, false, "Arnaud Kalimuendo", 0, 0), G(25, true, "Ousmane Dembélé", 0, 1), G(40, true, "Bradley Barcola", 1, 1)] },
  // Own fixture for the E4 control, for the same CLAIM_MEM reason:
  // section C posts nothing on the fixed file but DOES post the
  // PSG-Lyon HT on the pre-fix file, which would poison E4's premise.
  psgLil: { fmId: "6000006", home: "Paris Saint-Germain", away: "Lille", hs: 2, as: 0, text: "⏸️ HALFTIME. Paris Saint-Germain 2–0 Lille. Ligue 1",
    goals: [G(20, true, "Ousmane Dembélé", 0, 0), G(35, true, "Bradley Barcola", 1, 0)] },
};
const detFor = (fix) => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "HT", long: "HT" } },
    teams: [{ name: fix.home, score: fix.hs }, { name: fix.away, score: fix.as }],
  },
  content: { matchFacts: { events: { events: [...fix.goals].reverse() } } }, // FotMob is NEWEST-FIRST
});
const seedMcDay = async (env, fix) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fix.fmId, fmId: fix.fmId, lg: "fra.1" }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};
// Production state at HT: the first-half goals already posted (their
// stable mcgoal markers are set), so the goals loop must skip them and
// only the HT branch can post. 2026-11-29 (audit Pass A, E2/E6): "already
// posted" also means their SCORE keys (ev:goal:fm<id>:<h>-<a>, claimed by
// the feed/mustCover goal posts) are held — the HT gate counts those keys,
// so a seed with markers only would hold every HT up to 8 min. Post-goal
// scores are running counts in fixture order (the goals array is
// chronological; each goal's pre-goal homeScore/awayScore + 1 on the
// credited side gives the same score).
const seedGoalMarkers = async (env, fix) => {
  let h = 0, a = 0;
  for (let i = 0; i < fix.goals.length; i++) {
    const g = fix.goals[i];
    await env.STATE.put(mcGoalKey(fix.fmId, g, fix.home, fix.away, i), "1");
    if (g.isHome) h++; else a++;
    await env.STATE.put(goalEvKey(fix.fmId, h + "-" + a), "feed:" + g.time);
  }
};

// Fetch router. bundleFixtures is set per section so mustCoverTick only
// sees that section's fixture (fmLiveRecs would otherwise pull every
// live match in the bundle into the tick).
let bundleFixtures = [], ligue1Posts = [];
const posted = []; // captured Buffer post texts, in order
const bundleFor = () => ({ leagues: [{ name: "Ligue 1", ccode: "FRA", matches: bundleFixtures.map((f) => ({ id: +f.fmId, home: { name: f.home }, away: { name: f.away }, status: { started: true, finished: false } })) }] });
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: LIGUE1 }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  const mDet = u.match(/matchDetails\?matchId=(\d+)/);
  if (mDet) { const f = Object.values(FIX).find((x) => x.fmId === mDet[1]); return { ok: true, json: async () => (f ? detFor(f) : null) }; }
  if (u.includes("matches?date=")) return { ok: true, json: async () => bundleFor() };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes(LIGUE1)) return { ok: true, json: async () => bskyFeed(ligue1Posts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const htPosts = (from) => posted.slice(from).filter((t) => t.includes("نهاية الشوط الأول"));

// ---------- (A) Incident replay, must-cover first: canonical key claimed ----------
// mustCover posts the HT; the feed replay (which resolves htMid) must be
// blocked on the CANONICAL key, not just the text key.
console.log("== A. must-cover first: canonical key claimed, feed blocked ==");
{
  const fix = FIX.nice; bundleFixtures = [fix]; ligue1Posts = [{ uri: "ht1", at: iso(5), text: fix.text }];
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, fix); await seedGoalMarkers(env, fix);
  await env.STATE.put("last:" + LIGUE1, iso(10));
  const mark0 = posted.length;
  const out1 = await mustCoverTick(env);
  check("A1 must-cover tick posts exactly 1 HT", htPosts(mark0).length === 1, JSON.stringify(out1.map((o) => [o.kind, o.posted, o.skip])));
  check("A2 canonical key ev:ht:fm6000001 claimed in STATE", (await env.STATE.get("ev:ht:fm6000001")) != null);
  const textK = "ev:" + (await sha16(evKey("ht", htPosts(mark0)[0])));
  check("A3 text key claimed in STATE too (feed-fallback bridge)", (await env.STATE.get(textK)) != null, textK);
  const canonPuts = env._puts.filter(([k, o]) => k === "ev:ht:fm6000001" && o && o.expirationTtl === 21600);
  check("A4 canonical HT claim written with 6h TTL (21600) — 2026-11-25 Sabah-Barcelona HT duplicate (41 min)", canonPuts.length >= 1, JSON.stringify(env._puts.filter(([k]) => k.startsWith("ev:ht")).map(([k, o]) => [k, o && o.expirationTtl])));
  const out2 = await runFeed(env, false);
  check("A5 feed replay posts nothing new (1 HT total)", htPosts(mark0).length === 1, JSON.stringify(out2.map((o) => (o.message || "").slice(0, 60))));
  const guard = await readGuardLog();
  check("A6 guard log records dup_event on the feed replay", guard.map((g) => g.what).includes("dup_event"), JSON.stringify(guard.map((g) => g.what).slice(-8)));
}

// ---------- (B) Incident replay, feed first: feed uses the canonical key ----------
console.log("== B. feed first: canonical key, must-cover blocked ==");
{
  const fix = FIX.psgMar; bundleFixtures = [fix]; ligue1Posts = [{ uri: "ht2", at: iso(5), text: fix.text }];
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, fix); await seedGoalMarkers(env, fix);
  await env.STATE.put("last:" + LIGUE1, iso(10));
  const mark0 = posted.length;
  const out1 = await runFeed(env, false);
  check("B1 feed posts exactly 1 HT", htPosts(mark0).length === 1, JSON.stringify(out1.map((o) => (o.message || "").slice(0, 60))));
  check("B2 feed HT claimed the canonical key ev:ht:fm6000002", (await env.STATE.get("ev:ht:fm6000002")) != null);
  const out2 = await mustCoverTick(env);
  check("B3 must-cover tick posts nothing new (1 HT total)", htPosts(mark0).length === 1, JSON.stringify(out2.map((o) => [o.kind, o.posted, o.skip])));
  check("B4 must-cover HT entry reports posted:false (blocked, not skipped)", out2.some((o) => o.kind === "ht" && o.posted === false), JSON.stringify(out2.map((o) => [o.kind, o.posted, o.skip])));
}

// ---------- (C) Canonical seed blocks must-cover (synthetic divergent
// rendering: the other path posted this fixture under a different
// caption, so NO text key matches — only the canonical key can stop
// the re-post) ----------
console.log("== C. canonical seed blocks must-cover (PSG 1-0 Lyon) ==");
{
  const fix = FIX.psgLyon; bundleFixtures = [fix];
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, fix); await seedGoalMarkers(env, fix);
  await env.STATE.put("ev:ht:fm6000003", "1"); // the other path's HT, divergent rendering
  const mark0 = posted.length;
  const out = await mustCoverTick(env);
  check("C1 must-cover posts NO HT when the canonical key is held", htPosts(mark0).length === 0, JSON.stringify(out.map((o) => [o.kind, o.posted, o.skip])));
  check("C2 HT entry reports posted:false", out.some((o) => o.kind === "ht" && o.posted === false), JSON.stringify(out));
}

// ---------- (D) Canonical seed blocks feed ----------
console.log("== D. canonical seed blocks feed (PSG 3-1 Monaco) ==");
{
  const fix = FIX.psgMon; bundleFixtures = [fix]; ligue1Posts = [{ uri: "ht4", at: iso(5), text: fix.text }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:" + LIGUE1, iso(10));
  await env.STATE.put("ev:ht:fm6000004", "1"); // the other path's HT, divergent rendering
  // The other path posted the HT, so it posted the first-half goals too —
  // seed their score keys or the HT gate would hold this tick (Pass A E6)
  // and the dup_event check below would see verify_hold_ht instead.
  await seedGoalMarkers(env, fix);
  const mark0 = posted.length;
  const out = await runFeed(env, false);
  check("D1 feed posts NO HT when the canonical key is held", htPosts(mark0).length === 0, JSON.stringify(out.map((o) => (o.message || "").slice(0, 60))));
  const guard = await readGuardLog();
  check("D2 guard log records dup_event", guard.map((g) => g.what).includes("dup_event"), JSON.stringify(guard.map((g) => g.what).slice(-8)));
}

// ---------- (E) Units: identity lookup, latent divergence, the control ----------
// (control: a divergent text key alone does NOT block must-cover — this
// is WHY the canonical key exists; it passes before and after the fix.)
console.log("== E. units ==");
{
  const envF = makeEnv(BASE_ENV); bundleFixtures = [FIX.nice];
  const sc0 = parseScore("⏸️ HALFTIME. Nice 1–2 Paris Saint-Germain. Ligue 1");
  const mid = await fmFindMatch(envF, sc0, "fra.1");
  check("E1 fmFindMatch resolves Nice-PSG to 6000001 (feed htMid)", String(mid) === "6000001", String(mid));
  check("E2 tr('PSV') == tr('PSV Eindhoven') (divergence FIXED — both map to 'بي إس في آيندهوفن', worker.js:60)", tr("PSV") === tr("PSV Eindhoven"), `${tr("PSV")} vs ${tr("PSV Eindhoven")}`);
  // Control: seed ONLY a divergent text key for the PSG-Lille fixture;
  // must-cover must still post (the text key cannot carry this case).
  const fix = FIX.psgLil; bundleFixtures = [fix];
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, fix); await seedGoalMarkers(env, fix);
  const arMc3 = toArabic(fix.text, "mustcover");
  const divAr = arMc3.replace("🔸 باريس سان جيرمان: 2", "🔸 باريس: 2");
  const divK = "ev:" + (await sha16(evKey("ht", divAr)));
  const ownK = "ev:" + (await sha16(evKey("ht", arMc3)));
  check("E3 divergent rendering yields a different text key", divK !== ownK, `${divK} vs ${ownK}`);
  await env.STATE.put(divK, "1");
  const mark0 = posted.length;
  const out = await mustCoverTick(env);
  check("E4 must-cover still posts when only a divergent text key is held (control)", htPosts(mark0).length === 1, JSON.stringify(out.map((o) => [o.kind, o.posted, o.skip])));
}

// ---------- (F) Fail-CLOSED (CHANGED in the radical fix, PR B): an HT whose fixture
// FotMob cannot resolve is HELD (truth_absent), never posted. The old contract
// ("no verify gate on HT, so a FotMob outage can never swallow an HT") is reversed
// by DESIGN.md §5.3: "Never fail open on absent — 'FotMob doesn't list it' is
// exactly what a phantom looks like." The text-key fallback is retained for
// mustCover (which resolves the fixture from FotMob directly), not the feed path.
console.log("== F. fail-closed (PR B): unresolvable HT is held, not posted ==");
{
  const fix = FIX.psgRen; bundleFixtures = []; // empty bundle: fmFindMatch finds nothing
  // Goal posts in the feed so the scorers block finds names without the
  // FotMob fallback (which is also down in this scenario).
  ligue1Posts = [
    { uri: "ht6", at: iso(5), text: fix.text },
    { uri: "g6a", at: iso(20), text: "GOAL! 10' — Arnaud Kalimuendo scores for Rennes. Paris Saint-Germain 0–1 Rennes. Ligue 1" },
    { uri: "g6b", at: iso(21), text: "GOAL! 25' — Ousmane Dembélé scores for Paris Saint-Germain. Paris Saint-Germain 1–1 Rennes. Ligue 1" },
    { uri: "g6c", at: iso(22), text: "GOAL! 40' — Bradley Barcola scores for Paris Saint-Germain. Paris Saint-Germain 2–1 Rennes. Ligue 1" },
  ];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(25);
  await env.STATE.put("last:" + LIGUE1, seededLast);
  const mark0 = posted.length;
  const out = await runFeed(env, false);
  check("F1 feed does NOT post the HT with no fixture resolution (truth_absent hold)", htPosts(mark0).length === 0, JSON.stringify(out.map((o) => (o.message || "").slice(0, 60))));
  check("F2 no canonical key claimed (htMid was null)", (await env.STATE.get("ev:ht:fm6000005")) == null);
  const guard = await readGuardLog();
  check("F3 guard log records truth_absent (the HT is held, not posted)", guard.map((g) => g.what).includes("truth_absent"), JSON.stringify(guard.map((g) => g.what).slice(-6)));
  check("F4 high-water mark did NOT advance past the held HT", (await env.STATE.get("last:" + LIGUE1)) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:" + LIGUE1)) + " seeded=" + seededLast);
}

// ---------- (G) Source-level: the canonical layer is present ----------
console.log("== G. source-level ==");
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("G1 mcPublish claims the canonical HT key (ev:ht: + ev.id)", src.includes('"ev:ht:" + ev.id'));
  check("G2 feed path resolves htMid via fmFindMatch", src.includes("htMid") && src.includes("fmFindMatch(env, sc0"));
  check("G3 feed evK uses the canonical HT key when htMid is known", src.includes('"ev:ht:fm" + htMid'));
  check("G4 mcPublish also claims the text key for HT (evK3)", src.includes("evK3"));
  check("G5 evK3 released when the minute keys fail", src.includes("if (evK3) await unclaim(env, evK3); return false;"));
  check("G6 evK3 released on publish failure", src.includes("if (evK3) await unclaim(env, evK3); await unclaimAll(env, evgK2);"));
  check("G7 FT canonical key untouched", src.includes('"ev:ft:" + ev.id'));
  check("G8 goal ev: key is canonical (P1-18 goalEvKey, not the text key)", src.includes('goalEvKey(fmId, goalMinStr)') && !src.includes('evK2 = (kind === "ft" && ev && ev.id) ? ("ev:ft:" + ev.id) : (kind === "ht" && ev && ev.id) ? ("ev:ht:" + ev.id) : ("ev:" + (await sha16(evKey(kind, ar))))'));
}

globalThis.fetch = realFetch;
console.log(`\nht-canonical: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
