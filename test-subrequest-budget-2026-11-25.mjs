// test-subrequest-budget-2026-11-25 — the goalbot's recurring Cloudflare
// subrequest-budget exhaustion ("Too many subrequests by single Worker
// invocation"), implicated in the cardless Nusa goal post (Leipzig, PR #23)
// and in the 2026-11-25 05:28-05:54Z feed incident (reconciler report:
// feed_inline_fallback 05:28:45Z + 05:42:40Z, feed_watchdog_stale 05:53:47Z,
// feed_inline_err 05:53:49Z "Too many subrequests", split self-recovered
// 05:54:40Z, zero posts lost).
//
// What is measured here (counting fetch stub, real exported functions):
//  M1  firstGoodImage: 1 fetch for a valid card.
//  M2  fmLiveRecs: 9 live UCL matches -> 9 records, 1 bundle fetch.
//  M3  fmFinishedRecs: 6 finished matches -> 6 records, 1 bundle fetch.
//  M4  kickoffTick cold (empty caches): 30 ESPN scoreboards + 2 FotMob
//      bundles + 2 365Scores lists (the Algeria prefix) = 34 fetches.
//      30 = 15 leagues x 2 days — the lane plan slices two leagues (4 boards):
//      prefix 4 + 30 = subN 34, room 11 (FIX 1 PR A, 2026-12-06; was 32 boards
//      before the plan, when the burst ran unplanned to the per-fetch trip.
//      17 leagues since the Copa arm, 2026-12-06 — 15 included, 2 deferred).
//  M5  kickoffTick warm (same env, 2nd call): 30 ESPN refetches (the stub
//      boards are EMPTY, and koFetchDay never caches an empty day —
//      worker.js: "if (ev.length) { put(...expirationTtl: 120) }"; FotMob
//      bundles + 365Scores lists memo-hit, so 0 of those). 2026-12-08
//      (Q-071 fix round): the old "0 fetches (all memo hits)" pin predates
//      the never-cache-empty-day rule.
//  M6  zernioPost fast success: 1 fetch (POST, published immediately).
//  M7  zernioPost slow (pending -> published on poll 2): 3 fetches.
//  M8  woopPost with image: 3 fetches (media download + upload + POST).
//  M9  bufferPost chain, Buffer 429 + Zernio success: post 1 = 2 fetches
//      (Buffer 1 + Zernio 1); post 2 (same env) = 1 fetch (Zernio only —
//      Buffer is cooling, so the chain tries it last and never reaches it).
//      This pins that Buffer's dead leg costs ~0 in steady state.
//  M10 feedSplitTick stale + healthy split: "split", 1 self-fetch, 0 feed
//      fetches (the split is ATTEMPTED despite the stale lastrun).
//
// What the fix asserts (fails on pristine, passes on patched):
//  F1  feedSplitTick stale + split throws -> "skipped", 0 feed fetches,
//      lastrun UNCHANGED, logs feed_watchdog_stale + feed_split_fail +
//      feed_split_skip, NO feed_inline_fallback. The split is attempted
//      TWICE (2026-12-04 feed-outage fix F2: feedSplitFinish retries once
//      via the other transport before giving up — worker.js:15867-15899).
//  F2  feedSplitTick fresh lastrun + split throws -> "skipped", 0 feed
//      fetches, logs feed_split_fail + feed_split_skip.
//  F3  feedSplitTick fresh lastrun + callee ok:false -> "skipped".
//  F4  feedSplitTick no transport (SELF_URL unset) -> UNCHANGED:
//      "inline-nouserlf", feed runs inline (the only feed there is).
//  F5  feedSplitTick split success -> "split", 1 self-fetch, 0 feed fetches.
//  F6  firstGoodImage: a budget error on the FIRST validation attempt
//      THROWS subrequest-budget (an unrun check, not a failed image).
//  F7  firstGoodImage broken 4-URL chain: 8 attempts (measurement — the
//      chain is what cardImageFor builds today; F9 asserts the fix there).
//  F8  cardImageFor budget error -> returns the emerald URL (post WITH the
//      card) + logs card_validate_budget, NOT emerald_card_fail.
//  F9  cardImageFor broken card -> "", at most 4 fetches, emerald_card_fail.
//  F10 koFetchDay cache TTL is 120 s (source pin): the 60 s TTL vs the
//      60 s tick interval made the 28-fetch ESPN burst borderline-every-tick.
//  F11 the tick path uses the existing fmBundleCached per-invocation memo
//      (source pin): the same 2 day-bundles were fetched ~8x per tick by
//      fmLiveRecs + fmFinishedRecs + fmStartedSet + fotmobDay + the lineup /
//      scorers helpers. The memo (env.__fmBundle) dies with the invocation —
//      it is NOT the 17 Nov 900 s DO cache that served 12 h-stale bundles.
//  F12 feedSplitTick never returns inline-stale / inline-fail (source pin).
//
// Busy-tick budget table (50-fetch cap), from these probes + the code caps
// (mustCover details 12 live + 6 finished, per-post card 1 + publish ~4):
//   warm caches, 1 goal post: kickoff 2 + mustCover 20 + post 5 = 27 (< 50)
//   cold caches, 1 goal post: kickoff 32 + mustCover 20 + post 5 = 57
//     (cold needs a >2-min tick gap now that the TTL is 120 s; was 70+)
//   + inline feed (REMOVED by this fix): +15 floor, realistically +20-30.
//   The fix removes the two proven incident classes and cuts the
//   steady-state cost from ~42 to ~25; the rare cold-compound tick is a
//   documented residual (the chain's per-step .catch contains it to one
//   tick, posts retry next tick via the "budget" sentinel).
import { firstGoodImage, cardImageFor, fmLiveRecs, fmFinishedRecs, kickoffTick, feedSplitTick, feedJob, bufferPost, zernioPost, woopPost, guardFlush, wrapState } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

const realFetch = globalThis.fetch;

// ---------- mock Durable Object (same shape as test-feed-split.mjs) ----------
function makeDo() {
  const st = new Map();
  const ops = {};
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    ops[b.op] = (ops[b.op] || 0) + 1;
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _ops: ops, _st: st };
}

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _ops, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ...vars, STATE, QUOTA, _store: store, _doStore: _st, _doOps: _ops };
  return wrapState(raw);
}
const drainGuard = async () => { await guardFlush(makeEnv()); };
const guardWhats = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]").map((l) => l.what); };

// ---------- counting fetch stub ----------
const counts = {};
const resetCounts = () => { for (const k of Object.keys(counts)) delete counts[k]; };
const totalFetches = () => Object.values(counts).reduce((a, b) => a + b, 0);
const bump = (b) => { counts[b] = (counts[b] || 0) + 1; };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const imgResp = (ok = true) => ({ ok, status: ok ? 200 : 404, headers: { get: (h) => h.toLowerCase() === "content-type" ? "image/jpeg" : null }, arrayBuffer: async () => JPEG, json: async () => ({}) });
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });

// Stub modes (set per probe)
let cloudinaryMode = "ok"; // ok | bad | budget
let bufferMode = "429"; // 429 | ok
let zernioMode = "published"; // published | slow
let zernioPolls = 0;
let bskyMode = "empty"; // empty | throw
let jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: false, posted: 0, ms: 5 }) });
let jobCalls = [];
let fmBundleMode = "empty"; // empty | live9 | finished6
const todayYmd = () => new Date().toISOString().slice(0, 10).replace(/-/g, "");
const koIso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const fmBundle = () => {
  if (fmBundleMode === "live9") {
    return { leagues: [{ name: "UEFA Champions League", ccode: "INT", matches: Array.from({ length: 9 }, (_, i) => ({ id: 6106001 + i, status: { started: true, finished: false, ongoing: true, utcTime: koIso(30) }, home: { name: "Real Madrid" }, away: { name: "PSV Eindhoven" } })) }] };
  }
  if (fmBundleMode === "finished6") {
    return { leagues: [{ name: "UEFA Champions League", ccode: "INT", matches: Array.from({ length: 6 }, (_, i) => ({ id: 6107001 + i, status: { started: true, finished: true, ongoing: false, utcTime: koIso(30) }, home: { name: "Real Madrid" }, away: { name: "PSV Eindhoven" } })) }] };
  }
  return { leagues: [] };
};

globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches?date=")) { bump("fotmob-bundle"); return jsonResp(fmBundle()); }
  if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) { bump("fotmob-details"); return jsonResp({ header: { status: { started: true, finished: false } }, content: {} }); }
  if (u.includes("365scores.com/web/games/current")) { bump("s365list"); return jsonResp({ games: [] }); } // 2026-12-06 (FIX 1 PR A): the Algeria prefix fetches the 365Scores current-list (comp 560); empty day here so M4 measures the production happy path (365 wins, no failover legs)
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) { bump("espn-scoreboard"); return jsonResp({ leagues: [{ name: "UEFA Champions League" }], events: [] }); }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) { bump("espn-summary"); return jsonResp({ header: { competitions: [{ details: [] }] } }); }
  if (u.includes("res.cloudinary.com")) {
    bump("cloudinary");
    if (cloudinaryMode === "budget") throw new Error("Too many subrequests by single Worker invocation");
    return imgResp(cloudinaryMode === "ok");
  }
  if (/\/img\/[a-z]+\.jpg$/.test(u)) { // the /img/*.jpg static fallbacks (monobb host + SELF_URL): proven corrupt, can never validate — counted, never hidden
    bump("static-img");
    return imgResp(false);
  }
  if (u.includes("api.buffer.com")) {
    bump("buffer");
    if (bufferMode === "429") return jsonResp({ message: "Rate limit exceeded: 429 Too Many Requests" }, 429);
    return jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } });
  }
  if (u.includes("zernio.com/api/v1/posts")) {
    bump("zernio");
    if (opts && opts.method === "POST") {
      if (zernioMode === "slow") return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "pending" }] } }, 201);
      return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }, 201);
    }
    zernioPolls++;
    if (zernioMode === "slow" && zernioPolls < 2) return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "pending" }] } });
    return jsonResp({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } });
  }
  if (u.includes("api.woopsocial.com")) {
    bump("woop");
    if (u.includes("/media?")) return jsonResp({ mediaId: "m1" });
    return jsonResp({ id: "w1", socialAccountPosts: [{ socialAccountId: "188444449943060480", platform: "FACEBOOK", deliveryStatus: "PUBLISHED" }] });
  }
  if (u.includes("bsky.app") || u.includes("bsky.social")) {
    bump("bsky");
    if (bskyMode === "throw") throw new Error("bsky down");
    return jsonResp({ feed: [] });
  }
  if (u.includes("/?job=feed")) {
    bump("self-feed");
    jobCalls.push(u);
    return jobBehavior(u);
  }
  throw new Error("unexpected fetch: " + u);
};

const CARD = { home: "Real Madrid", away: "PSV Eindhoven", hs: "5", as: "1", lg: "UEFA Champions League", goal: { min: "90+4", player: "أنطونيو نوسا", team: "لايبزيغ", side: "left" } }; // the Nusa 90+4' Leipzig goal (PR #23 incident) as test data
const GOAL_URL = "https://res.cloudinary.com/l7scqr2u/image/upload/l_text:Cairo@google_64_700:Test/co_rgb:FFD400/q_87/kahwa_goal.jpg";

// ---------- M1: firstGoodImage, valid card = 1 fetch ----------
{
  await drainGuard();
  cloudinaryMode = "ok"; resetCounts();
  const good = await firstGoodImage([GOAL_URL]);
  check("M1 firstGoodImage valid card: returns the URL", good === GOAL_URL, String(good));
  check("M1 firstGoodImage valid card: exactly 1 fetch", totalFetches() === 1, JSON.stringify(counts));
}

// ---------- M2/M3: fmLiveRecs / fmFinishedRecs record + bundle cost ----------
{
  await drainGuard();
  fmBundleMode = "live9"; resetCounts();
  const env = makeEnv();
  const recs = await fmLiveRecs(env, [todayYmd()]);
  check("M2 fmLiveRecs 9 live UCL matches: 9 records", recs.length === 9, String(recs.length));
  check("M2 fmLiveRecs 9 live: 1 bundle fetch", counts["fotmob-bundle"] === 1, JSON.stringify(counts));
}
{
  await drainGuard();
  fmBundleMode = "finished6"; resetCounts();
  const env = makeEnv();
  const recs = await fmFinishedRecs(env, [todayYmd()]);
  check("M3 fmFinishedRecs 6 finished: 6 records", recs.length === 6, String(recs.length));
  check("M3 fmFinishedRecs 6 finished: 1 bundle fetch", counts["fotmob-bundle"] === 1, JSON.stringify(counts));
  fmBundleMode = "empty";
}

// ---------- M4/M5: kickoffTick cold vs warm ----------
{
  await drainGuard();
  resetCounts();
  const env = makeEnv();
  const out = await kickoffTick(env);
  check("M4 kickoffTick cold: no KO posts on empty boards", out.length === 0, JSON.stringify(out).slice(0, 200));
  check("M4 kickoffTick cold: 30 ESPN scoreboard fetches (15 leagues x 2 days — lane plan slices 2 leagues of 17)", counts["espn-scoreboard"] === 30, JSON.stringify(counts));
  check("M4 kickoffTick cold: 2 FotMob bundle fetches (fmStartedSet; fotmob loop memo-hits)", counts["fotmob-bundle"] === 2, JSON.stringify(counts));
  check("M4 kickoffTick cold: 2 365Scores list fetches (Algeria prefix, dz + dzPrev)", counts["s365list"] === 2, JSON.stringify(counts));
  check("M4 kickoffTick cold: 34 fetches total", totalFetches() === 34, JSON.stringify(counts));
  resetCounts();
  const out2 = await kickoffTick(env);
  check("M5 kickoffTick warm (same env, 2nd call): no KO posts", out2.length === 0, JSON.stringify(out2).slice(0, 200));
  check("M5 kickoffTick warm: 30 ESPN refetches (empty days are never cached — koFetchDay only caches non-empty days)", counts["espn-scoreboard"] === 30 && (counts["fotmob-bundle"] || 0) === 0 && (counts["s365list"] || 0) === 0, JSON.stringify(counts));
}

// ---------- M6/M7: zernioPost fast vs slow ----------
{
  await drainGuard();
  zernioMode = "published"; resetCounts();
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "k" });
  const r = await zernioPost(env, "test post", GOAL_URL);
  check("M6 zernioPost fast success: returns true", r === true, String(r));
  check("M6 zernioPost fast success: 1 fetch (POST, published immediately)", totalFetches() === 1, JSON.stringify(counts));
}
{
  await drainGuard();
  zernioMode = "slow"; zernioPolls = 0; resetCounts();
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "k" });
  const r = await zernioPost(env, "test post", GOAL_URL);
  check("M7 zernioPost slow (pending -> published on poll 2): returns true", r === true, String(r));
  check("M7 zernioPost slow: 3 fetches (POST + 2 polls)", totalFetches() === 3, JSON.stringify(counts));
  zernioMode = "published";
}

// ---------- M8: woopPost with image ----------
{
  await drainGuard();
  cloudinaryMode = "ok"; resetCounts();
  const env = makeEnv({ WOOP_ON: "true", WOOP_KEY: "k", WOOP_ACCOUNT: "188444449943060480", WOOP_PROJECT: "188444136934735872" });
  const r = await woopPost(env, "test post", GOAL_URL);
  check("M8 woopPost with image: returns true", r === true, String(r));
  check("M8 woopPost with image: 3 fetches (media download + upload + POST)", totalFetches() === 3, JSON.stringify(counts));
}

// ---------- M9: bufferPost chain, Buffer 429 + Zernio success ----------
{
  await drainGuard();
  bufferMode = "429"; zernioMode = "published"; resetCounts();
  const env = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "k", ZERNIO_ON: "true", ZERNIO_KEY: "k" });
  const KO_TEXT = "🔔 انطلاق المباراة: ريال مدريد ضد آيندهوفن — 🏆 دوري أبطال أوروبا";
  const SIMPLE_IMG = "https://res.cloudinary.com/l7scqr2u/image/upload/q_87/kahwa_goal.jpg";
  const r1 = await bufferPost(env, KO_TEXT, SIMPLE_IMG);
  check("M9 bufferPost chain post 1 (Buffer 429, Zernio ok): publishes", r1 === true, String(r1));
  check("M9 bufferPost chain post 1: 2 fetches (Buffer 1 + Zernio 1)", totalFetches() === 2, JSON.stringify(counts));
  check("M9 Buffer 429 sets cool:buffer", (await env.STATE.get("cool:buffer")) !== null);
  resetCounts();
  const r2 = await bufferPost(env, "🔔 انطلاق المباراة: برشلونة ضد بايرن ميونخ — 🏆 دوري أبطال أوروبا", SIMPLE_IMG);
  check("M9 bufferPost chain post 2 (same env): publishes", r2 === true, String(r2));
  check("M9 bufferPost chain post 2: 1 fetch (Zernio only — Buffer cooling goes last, never reached)", totalFetches() === 1 && (counts["buffer"] || 0) === 0, JSON.stringify(counts));
}

// ---------- M10/F5: feedSplitTick stale + healthy split ----------
{
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 600000).toISOString());
  jobCalls = []; bskyMode = "empty"; resetCounts();
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, dry: false, posted: 0, ms: 5 }) });
  const r = await feedSplitTick(env);
  check("M10/F5 feedSplitTick stale + healthy split: returns 'split' (split ATTEMPTED despite stale lastrun)", r === "split", String(r));
  check("M10/F5 feedSplitTick stale + healthy split: exactly 1 self-fetch", jobCalls.length === 1, JSON.stringify(jobCalls));
  check("M10/F5 feedSplitTick stale + healthy split: 0 feed fetches (no inline run)", (counts["bsky"] || 0) === 0, JSON.stringify(counts));
}

// ---------- F1: feedSplitTick stale + split throws -> skipped ----------
{
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 600000).toISOString());
  const before = await env.STATE.get("feed:lastrun");
  jobCalls = []; bskyMode = "empty"; resetCounts();
  jobBehavior = async () => { throw new Error("self-fetch blocked"); };
  const r = await feedSplitTick(env);
  check("F1 feedSplitTick stale + split throws: returns 'skipped' (never inline)", r === "skipped", String(r));
  check("F1 feedSplitTick stale + split throws: 2 split attempts (retry once via the other transport), 0 feed fetches", jobCalls.length === 2 && (counts["bsky"] || 0) === 0, JSON.stringify({ jobCalls, counts }));
  check("F1 feedSplitTick stale + split throws: lastrun UNCHANGED (HWM held, next tick retries split)", (await env.STATE.get("feed:lastrun")) === before);
  const whats = await guardWhats(env);
  check("F1 feedSplitTick stale + split throws: logs feed_watchdog_stale + feed_split_fail + feed_split_skip, NO feed_inline_fallback", whats.includes("feed_watchdog_stale") && whats.includes("feed_split_fail") && whats.includes("feed_split_skip") && !whats.includes("feed_inline_fallback"), JSON.stringify(whats));
}

// ---------- F2: feedSplitTick fresh lastrun + split throws -> skipped ----------
{
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  jobCalls = []; bskyMode = "empty"; resetCounts();
  jobBehavior = async () => { throw new Error("self-fetch blocked"); };
  const r = await feedSplitTick(env);
  check("F2 feedSplitTick fresh lastrun + split throws: returns 'skipped'", r === "skipped", String(r));
  check("F2 feedSplitTick fresh lastrun + split throws: 0 feed fetches", (counts["bsky"] || 0) === 0, JSON.stringify(counts));
  const whats = await guardWhats(env);
  check("F2 feedSplitTick fresh lastrun + split throws: logs feed_split_fail + feed_split_skip", whats.includes("feed_split_fail") && whats.includes("feed_split_skip"), JSON.stringify(whats));
}

// ---------- F3: feedSplitTick fresh lastrun + callee ok:false -> skipped ----------
{
  await drainGuard();
  const env = makeEnv();
  await env.STATE.put("feed:lastrun", new Date(Date.now() - 30000).toISOString());
  jobCalls = []; bskyMode = "empty"; resetCounts();
  jobBehavior = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, err: "boom" }) });
  const r = await feedSplitTick(env);
  check("F3 feedSplitTick callee ok:false: returns 'skipped'", r === "skipped", String(r));
  check("F3 feedSplitTick callee ok:false: 0 feed fetches", (counts["bsky"] || 0) === 0, JSON.stringify(counts));
}

// ---------- F4: feedSplitTick no transport -> inline UNCHANGED ----------
{
  await drainGuard();
  const env = makeEnv({ SELF_URL: "" });
  jobCalls = []; bskyMode = "empty"; resetCounts();
  jobBehavior = async () => { throw new Error("must not be called"); };
  const r = await feedSplitTick(env);
  check("F4 feedSplitTick no transport: returns 'inline-nouserlf' (inline is the ONLY feed there)", r === "inline-nouserlf", String(r));
  check("F4 feedSplitTick no transport: feed runs inline (15 actor feeds)", (counts["bsky"] || 0) === 15, JSON.stringify(counts));
  check("F4 feedSplitTick no transport: lastrun written by inline run", !isNaN(Date.parse(await env.STATE.get("feed:lastrun") || "")));
}

// ---------- F6: firstGoodImage budget error on first attempt throws ----------
{
  await drainGuard();
  cloudinaryMode = "budget"; resetCounts();
  let threw = null;
  try { await firstGoodImage([GOAL_URL]); } catch (e) { threw = e; }
  check("F6 firstGoodImage budget error on first attempt: THROWS the budget error (an unrun check, not a failed image)", threw && /too many subrequests/i.test(String(threw.message || threw)), String(threw && (threw.message || threw)));
  check("F6 firstGoodImage budget error: exactly 1 fetch attempt (stops at the wall)", totalFetches() === 1, JSON.stringify(counts));
  cloudinaryMode = "ok";
}

// ---------- F7: firstGoodImage broken 4-URL chain = 8 attempts (measurement) ----------
// The 4-URL chain is what cardImageFor builds today ([image, noCrest, static1,
// static2] x 2 quality variants). The fix is in cardImageFor (F9): it stops
// passing the statics, so the chain shrinks to 2 URLs / 4 attempts.
{
  await drainGuard();
  cloudinaryMode = "bad"; resetCounts();
  const STATIC1 = "https://kahwa-goalbot.monobb558.workers.dev/img/goal.jpg";
  const STATIC2 = "https://kahwa-goalbot.tffhjhfxdguu.workers.dev/img/goal.jpg";
  const good = await firstGoodImage([GOAL_URL, GOAL_URL.replace("/q_87/", "/q_86/"), STATIC1, STATIC2]);
  check("F7 firstGoodImage broken 4-URL chain: returns ''", good === "", String(good));
  check("F7 firstGoodImage broken 4-URL chain: 8 fetch attempts (4 URLs x 2 variants)", totalFetches() === 8, JSON.stringify(counts));
  cloudinaryMode = "ok";
}

// ---------- F8/F9: cardImageFor budget + broken ----------
{
  await drainGuard();
  cloudinaryMode = "budget"; resetCounts();
  const env = makeEnv();
  const image = await cardImageFor(env, "goal", { ...CARD }, "feed", false, "", "test");
  check("F8 cardImageFor budget error: returns the emerald URL (post WITH the card, not text-only)", typeof image === "string" && image.includes("res.cloudinary.com") && image.includes("kahwa_emerald_goal"), String(image).slice(0, 160));
  const whats = await guardWhats(env);
  check("F8 cardImageFor budget error: logs card_validate_budget, NOT emerald_card_fail", whats.includes("card_validate_budget") && !whats.includes("emerald_card_fail"), JSON.stringify(whats));
  cloudinaryMode = "ok";
}
{
  await drainGuard();
  cloudinaryMode = "bad"; resetCounts();
  const env = makeEnv();
  const image = await cardImageFor(env, "goal", { ...CARD }, "feed", false, "", "test");
  check("F9 cardImageFor broken card: returns ''", image === "", String(image));
  check("F9 cardImageFor broken card: at most 4 validation fetches (statics gone)", totalFetches() <= 4, JSON.stringify(counts));
  const whats = await guardWhats(env);
  check("F9 cardImageFor broken card: logs emerald_card_fail", whats.includes("emerald_card_fail"), JSON.stringify(whats));
  cloudinaryMode = "ok";
}

// ---------- F10/F11/F12: source pins ----------
{
  const koFn = src.slice(src.indexOf("async function koFetchDay"), src.indexOf("async function koFetchDay") + 2000); // 2026-12-08 (Q-071): window widened 1200 -> 2000 — `expirationTtl: 120` sits at offset 1639
  check("F10 koFetchDay cache TTL is 120 s (not 60)", koFn.includes("expirationTtl: 120") && !koFn.includes("expirationTtl: 60"), koFn.slice(0, 200));
  const bundleCachedUses = (src.match(/await fmBundleCached\(env, d\)/g) || []).length;
  check("F11 tick path uses fmBundleCached (11 call sites: 3 feed-verifier + 8 migrated)", bundleCachedUses >= 10, String(bundleCachedUses));
  check("F11 no direct fmDayBundle call remains (all callers go through the memo)", !src.includes("await fmDayBundle(env, d)"), "direct fmDayBundle calls remain");
  check("F12 feedSplitTick logs feed_split_skip", src.includes("feed_split_skip"), "no feed_split_skip in worker.js");
  check("F12 feedSplitTick never returns inline-stale / inline-fail", !src.includes('return "inline-stale"') && !src.includes('return "inline-fail"'), "inline returns still present");
}

await drainGuard();
globalThis.fetch = realFetch;
console.log(`\nsubrequest-budget-2026-11-25: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
