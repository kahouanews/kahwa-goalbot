// test-g54-ft-truth-block-day-2026-11-30.mjs — g54-resume: FT truth-block
// write/read day skew (kahwa-goalbot worker.js L5763).
//
// Defect: the FT truth-drop branch wrote the block under the ITEM's day
// (ymd(indexedAt)) while the hook's isBlocked read looks under the
// FIXTURE's scheduled day (tF.day). When a fixture kicks off late and its
// FT item is indexed after midnight UTC, the write and the read land under
// different keys and the block is missed.
//
// Fix: one token — day: tF.day || ymd(new Date(p.indexedAt)) at L5763,
// mirroring the read side (null tF.day falls back to current behavior).
//
// This test FAILS on the pre-fix worker.js and PASSES with the fix.
// Run: node test-g54-ft-truth-block-day-2026-11-30.mjs (exit 1 on any FAIL)
//
// Scenario (fixture day D = today-2, late KO 23:30 UTC; items indexed
// today, i.e. 2 days after the fixture day — the stub returns the fixture
// in every day bundle, as fmFindMatch only searches today+yesterday):
//   Pass 1: FT item, FotMob says the fixture postponed (utcTime day D)
//           -> dropped, block written. The block MUST be under D.
//   Pass 2a: same-day fresh FT item, FotMob now says finished -> with the
//           2-day gap the pair gate (item day + previous day) cannot see a
//           block written under D, so the item reaches the FT hook and the
//           hook's day-scoped fmId read drops it (post-fix). Pre-fix the
//           pair gate DOES catch it (block under TODAY), so 2a passes on
//           both — the discriminator is 1c/1d/1e + 2b, not 2a.
//   Pass 2b: FT item indexed 2 days in the future (fresh by age, but its
//           day and the previous day both miss the pair key) -> only the
//           hook's day-scoped fmId read stands between it and a post.
//           Pre-fix it POSTS (out.length === 1); post-fix the hook drops
//           it (out.length === 0 + truth_blocked "fm5989893").
//   Pass 2c (control, empty store): the same future-dated FT item with
//           nothing blocklisted POSTS — proves the harness can post an FT
//           end to end, so 2b's 0 is the block, not a harness artifact.
import { run as runFeed, isBlocked, truthBlockKeyFm, wrapState, guardFlush, claimOnce, koSharedKey, koFmKey } from "./worker.js";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdOf = (ms) => ymd(new Date(ms));
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const TODAY = ymd(new Date());
const D = ymdShift(TODAY, -2); // fixture scheduled day (2 days ago)
const KO_UTC = new Date(Date.UTC(+D.slice(0, 4), +D.slice(4, 6) - 1, +D.slice(6, 8), 23, 30)).toISOString();
const ACTOR = "algeria.goalbot.dev";
const FT_TEXT = "🏁 FULLTIME. CR Belouizdad 1–1 CS Constantine. Ligue 1";

let pass = 0, fail = 0;
const checkBool = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const checkEq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, "got=" + JSON.stringify(got) + " want=" + JSON.stringify(want)); } };
const summary = () => { console.log(`\ntest-g54-ft-truth-block-day: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); };

// 2026-11-27 (P2-37): stub the 45 s scorer-retry sleeps.
const _realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => _realSetTimeout(fn, (ms ?? 0) >= 45000 ? 0 : ms, ...a);

// ---------- harness (Map KV, mock DO — same as test-p1p2-feed-truth) ----------
function makeEnv(vars = {}, sharedStore) {
  const store = sharedStore || new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const env = { ...vars, STATE, _store: store, _puts: putCalls };
  const _do = makeDo();
  env.QUOTA = _do.QUOTA;
  env._doStore = _do._store;
  return env;
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", CARD_TEMPLATE: "legacy", QUOTA_KEY: "test-key", BULLETIN_TOKEN: "bul-token" };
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _store: st };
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
const posted = [];
let feedPosts = [];
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: ACTOR }, indexedAt: p.at, record: { text: p.text } } })) };
}

// ---------- canned FotMob data ----------
const det = (status, teams, events) => ({
  header: { status, teams },
  content: { matchFacts: { events: { events: events || [] } } },
});
// Late KO 23:30 UTC on day D; the FT item is indexed 2 days later.
const PP_DET = det(
  { cancelled: true, started: false, finished: false, utcTime: KO_UTC, reason: { short: "PP", shortKey: "postponed_short", long: "Postponed", longKey: "postponed" } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  []
);
const FIN_DET = det(
  { cancelled: false, started: true, finished: true, utcTime: KO_UTC },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  []
);
const BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { utcTime: KO_UTC, started: false, finished: false } },
] }] };
let detailsMode = "postponed"; // 5989893: postponed | finished

globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (String(id) === "5989893") return { ok: true, json: async () => (detailsMode === "finished" ? FIN_DET : PP_DET) };
    return { ok: false, status: 404, json: async () => ({}) };
  }
  if (u.includes("matches?date=")) return { ok: true, json: async () => BUNDLE };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes(ACTOR)) return { ok: true, json: async () => bskyFeed(feedPosts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

// ---------- shared store across passes (fresh env per pass: per-env
// FotMob/DO caches must not leak the postponed snapshot into pass 2) ----------
const store = new Map();
const envFor = async () => {
  const env = makeEnv(BASE_ENV, store);
  if (!store.has("last:" + ACTOR)) await env.STATE.put("last:" + ACTOR, iso(10));
  return env;
};

// ---------- Pass 1: postponed FT drops + writes the block ----------
console.log("== G54 pass 1. Postponed FT drops, block written under the fixture day ==");
{
  detailsMode = "postponed";
  feedPosts = [{ uri: "ft-pp", at: iso(5), text: FT_TEXT }];
  const env = await envFor();
  const out = await runFeed(env, false);
  checkEq("G54-1a postponed FT does NOT post", out.length, 0);
  const g = await readGuardLog();
  checkBool("G54-1b guard log records truth_postponed", g.some((x) => x.what === "truth_postponed"), JSON.stringify(g.map((x) => x.what)));
  // THE defect: pre-fix the block is written under TODAY (the item day);
  // post-fix it is written under D (the fixture's scheduled day), which is
  // the day the hook's isBlocked read looks under.
  checkBool("G54-1c isBlocked(fmId, day=D) finds the block (the hook's read day)",
    (await isBlocked(env, { fmId: 5989893, day: D })) === true);
  checkBool("G54-1d stored fmId key is blocked:<D>:fm5989893",
    [...store.keys()].includes(truthBlockKeyFm(5989893, D)), JSON.stringify([...store.keys()].filter((k) => k.startsWith("blocked:"))));
  checkBool("G54-1e isBlocked(fmId, day=TODAY) does NOT find it (no item-day write)",
    (await isBlocked(env, { fmId: 5989893, day: TODAY })) === false);
}

// ---------- Pass 2a: same-day replay — the hook's fmId read catches it ----------
// (With the 2-day gap in this scenario the pair gate (item day + previous
// day) cannot see a block written under D=today-2, so the item reaches the
// FT hook and the hook's day-scoped fmId read drops it. The 1-day
// midnight-straddle backstop — pair gate catching the replay — is covered
// by the P2-21 test in test-p1p2-feed-truth-2026-11-27.mjs.)
console.log("== G54 pass 2a. Same-day replay drops via the FT hook fmId read ==");
{
  detailsMode = "finished";
  feedPosts = [{ uri: "ft-fin-sameday", at: new Date().toISOString(), text: FT_TEXT }];
  const env = await envFor();
  const out = await runFeed(env, false);
  checkEq("G54-2a same-day finished FT does NOT post", out.length, 0);
  const g = await readGuardLog();
  checkBool("G54-2b guard log records truth_blocked from the FT hook (fm5989893)",
    g.some((x) => x.what === "truth_blocked" && (x.issues || []).includes("fm5989893")),
    JSON.stringify(g.filter((x) => x.what === "truth_blocked").map((x) => x.issues)));
}

// ---------- Pass 2b: future-dated replay — only the hook's fmId read stands ----------
console.log("== G54 pass 2b. Future-dated replay reaches the FT hook (fmId read decides) ==");
{
  detailsMode = "finished";
  // Indexed 2 days ahead: fresh by age (negative age passes the 30-min
  // filter), but its day AND the previous day both miss the pair key, so
  // the item reaches the FT hook. Pre-fix the hook's isBlocked(day=D)
  // misses and verifyFeedFt confirms -> the FT POSTS (out.length 1).
  feedPosts = [{ uri: "ft-fin-future", at: new Date(Date.now() + 2 * 86400000).toISOString(), text: FT_TEXT }];
  const env = await envFor();
  const out = await runFeed(env, false);
  checkEq("G54-2c future-dated finished FT does NOT post (hook fmId block found)", out.length, 0);
  const g = await readGuardLog();
  checkBool("G54-2d guard log records truth_blocked from the FT hook (fm5989893)",
    g.some((x) => x.what === "truth_blocked" && (x.issues || []).includes("fm5989893")),
    JSON.stringify(g.filter((x) => x.what === "truth_blocked").map((x) => x.issues)));
  checkBool("G54-2e no truth_blocked from the top-of-loop pair gate (the item reached the hook)",
    !g.some((x) => x.what === "truth_blocked" && (x.issues || []).includes("CR Belouizdad vs CS Constantine")),
    JSON.stringify(g.filter((x) => x.what === "truth_blocked").map((x) => x.issues)));
}

// ---------- Pass 2c (control): unblocked, the same FT posts ----------
console.log("== G54 pass 2c. Control: unblocked future-dated FT POSTS ==");
{
  detailsMode = "finished";
  feedPosts = [{ uri: "ft-fin-control", at: new Date(Date.now() + 2 * 86400000).toISOString(), text: FT_TEXT }];
  const env = makeEnv(BASE_ENV); // EMPTY store: nothing blocklisted
  await env.STATE.put("last:" + ACTOR, iso(10));
  posted.length = 0;
  // 2026-11-29 (Auxerre KO-order fix): the feed KO gate holds an in-match
  // post with no KO seal — the control models the production precondition
  // (the detector posted the KO at kickoff) by sealing the KO under the
  // ITEM day (today+2, the day the feed gate looks up). Written DIRECTLY
  // to env.STATE (not via claimOnce): with D1 off, claimOnce writes the
  // mock DO while claimHeld (the gate's probe) reads ONLY raw KV — a
  // claimOnce seed is invisible to the gate in this harness.
  await env.STATE.put(koSharedKey("CR Belouizdad", "CS Constantine", ymdShift(TODAY, 2)), "1", { expirationTtl: 6 * 3600 });
  await env.STATE.put(koFmKey(ymdShift(TODAY, 2), 5989893), "1", { expirationTtl: 6 * 3600 });
  await runFeed(env, false); // BL-04D E10 Q3: scorers missing -> scorer_defer first tick
  const out = await runFeed(env, false); // next tick posts
  checkEq("G54-3a unblocked finished FT posts (after one scorer_defer tick)", out.length, 1);
  checkBool("G54-3b the post reached Buffer", posted.length === 1, JSON.stringify(posted));
  await readGuardLog();
}

summary();
