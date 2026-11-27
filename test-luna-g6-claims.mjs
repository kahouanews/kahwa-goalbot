// test-luna-g6-claims.mjs — Luna wave, group G6 (27 Nov 2026):
//   N-P1-1 feed vs detector KO claim-order deadlock (detector half below,
//     feed half in the P1d/P1e sections — run() with a Saudi KICKOFF item)
//   N-P2-1 different scorers, same minute collide on the scorerless alias
//
// N-P1-1: the detector used to claim ev: FIRST and koSharedKey second (the
// feed claims them the other way round), and NEITHER chain released its first
// key when the second claim failed — feed holding koSharedKey + detector
// holding ev: stalled the KO until the 6h shared-key TTL expired. The fix is
// ONE canonical order (koSharedKey -> koFmKey -> ev: -> ko:fire:) with a
// release of every already-held key on each later failure, on BOTH chains.
//   P1a  koSharedKey pre-held (feed holds it) -> detector skips dup_shared
//        and the ev: key stays FREE (old code claimed ev: first, so the
//        detector itself held ev: for 30 min while the feed held the pair).
//   P1b  ev: pre-held (feed holds it) -> detector skips dup_event and the
//        koSharedKey + koFmKey it already claimed are RELEASED (old code
//        never reached this branch with anything held — it failed at ev:
//        first — so this pins the new release, not the old order).
//   P1c  clean run: the KO still posts (the reorder did not break the happy
//        path) and all four claims stay held after a post.
//   P1d  FEED half: ev: pre-held (detector holds it) -> the feed's KO hits
//        dup_event and releases koSharedKey + koFmKey (old code kept them
//        held for 6h while the detector waited on ev: — the deadlock).
//   P1e  FEED control: the same KO with nothing pre-held posts via Buffer.
// N-P2-1: a named event ALSO claimed its exact-minute scorer-less key, so two
// DIFFERENT scorers in the same minute collided on that one alias key and the
// second goal was suppressed. The alias is now claimed LAST, on its own,
// carrying the scorer as its owner value ("scorer:<sk>"); a different
// "scorer:" holder is a different scorer's goal (proceed WITHOUT the alias).
//   P2a  two different scorers, same minute, no score -> BOTH succeed.
//   P2b  two different scorers, same minute, with scores -> BOTH succeed.
//   P2c  same scorer re-reported at the same minute -> null (dup).
//   P2d  nameless first, then the same event named -> named returns null
//        (fail closed: the alias holder is a nameless rendering).
//   P2e  named first, then a nameless re-render -> nameless returns null.
//   P2f  the first named success returns [scorer keys..., alias] in order.
//   P2g  same scorer twice in the SAME minute (even with a different
//        post-goal score) -> null: indistinguishable from a re-report.
//
// Run: node test-luna-g6-claims.mjs
import { run as runFeed, kickoffTick, koPublish, koCaption, koKey, koSharedKey, koFmKey, resolve, tagify, sha16, evKey, guardFlush, wrapState, claimOnce, claimMinKeys, toArabic } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;

// ---------- mock Durable Object (same shape as test-p0-9-budget-ko-nba-2026-11-27.mjs) ----------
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _st: st };
}

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", MAKE_WEBHOOK: "https://make.test/hook", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}

// ---------- test data (same fixture as test-p0-9-budget-ko-nba-2026-11-27.mjs) ----------
const KO_ID = "704021";
const FM_ID = 6106001;
const KO_ISO = new Date(Date.now() - 2 * 60000).toISOString();
const KO_DAY = KO_ISO.slice(0, 10).replace(/-/g, "");
const fmBundle = () => ({
  leagues: [{ name: "UEFA Champions League", ccode: "INT", matches: [{ id: FM_ID, status: { started: true, finished: false, ongoing: true, utcTime: KO_ISO }, home: { name: "Real Madrid" }, away: { name: "PSV Eindhoven" } }] }],
});
const fmDetails = () => ({
  header: { status: { started: true, finished: false, utcTime: KO_ISO, liveTime: { short: "2'" } }, teams: [{ name: "Real Madrid", score: 0 }, { name: "PSV Eindhoven", score: 0 }] },
  content: { matchFacts: { events: { events: [] } } },
});
const espnSoccerEvent = () => ({
  id: KO_ID, date: KO_ISO,
  status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "2'" } },
  competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Real Madrid" } }, { homeAway: "away", team: { displayName: "PSV Eindhoven" } }] }],
});
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const imgResp = (ok = true) => ({ ok, status: ok ? 200 : 404, headers: { get: (h) => h.toLowerCase() === "content-type" ? "image/jpeg" : null }, arrayBuffer: async () => JPEG, json: async () => ({}) });
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const posted = [];
// ---------- feed KO data (P1d/P1e): Saudi both-big fixture ----------
// Canned FotMob details for Al Ahli vs Al Nassr FC (5970153), same shape as
// test-dup-goal-fix.mjs (started 14', Ronaldo goal, 0-1).
const SA = "saudi-pro-league.goalbot.dev";
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const KO_TEXT = "⚽ KICKOFF. Al Ahli 0–0 Al Nassr FC. Saudi Pro League";
const RONALDO = { type: "Goal", time: 14, timeStr: "14", isHome: false, isGoal: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 };
const DET_AHLI = { header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "14'", long: "14'" } }, teams: [{ name: "Al Ahli", score: 0 }, { name: "Al Nassr FC", score: 1 }] }, content: { matchFacts: { events: { events: [RONALDO] } } } };
const SAUDI_BUNDLE = { leagues: [{ name: "Saudi Pro League", ccode: "KSA", matches: [{ id: 5970153, home: { name: "Al Ahli" }, away: { name: "Al Nassr FC" }, status: { started: true, finished: false, utcTime: iso(14) } }] }] };
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: SA }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, _opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=5970153")) return jsonResp(DET_AHLI);
  if (u.includes("fotmob.com/api/data/matches?date=")) return jsonResp({ leagues: [...SAUDI_BUNDLE.leagues, ...fmBundle().leagues] });
  if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) return jsonResp(fmDetails());
  if (u.includes("site.api.espn.com/apis/site/v2/sports/soccer/") && u.includes("/scoreboard")) {
    const m = u.match(/\/soccer\/([^/]+)\/scoreboard/);
    return jsonResp({ leagues: [{ name: "UEFA Champions League" }], events: m && m[1] === "uefa.champions" ? [espnSoccerEvent()] : [] });
  }
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(_opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return imgResp(true);
  if (u.includes("make.test/hook")) return jsonResp({ ok: true });
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("saudi-pro-league")) return jsonResp(bskyFeed([{ uri: "ko1", at: iso(5), text: KO_TEXT }]));
    return jsonResp({ feed: [] });
  }
  throw new Error("unexpected fetch: " + u);
};

// The four KO claim keys kickoffTick takes (recomputed exactly the way the
// worker builds them, from the same caption).
const koClaimKeys = async (env) => {
  const ev = { home: "Real Madrid", away: "PSV Eindhoven", lgName: "UEFA Champions League" };
  const ar = tagify(await resolve(koCaption(ev, "دوري أبطال أوروبا"), env));
  return {
    evK: "ev:" + (await sha16(evKey("ko", ar))),
    shared: koSharedKey("Real Madrid", "PSV Eindhoven", KO_DAY),
    fm: koFmKey(KO_DAY, FM_ID),
    fire: "ko:fire:" + KO_DAY + ":" + KO_ID,
  };
};
const koStateKey = koKey({ id: KO_ID, date: KO_ISO });

// ---------- N-P1-1 (detector half) ----------
console.log("== N-P1-1 detector: canonical claim order + release ==");
{
  const env = makeEnv();
  const keys = await koClaimKeys(env);
  await claimOnce(env, keys.shared, 6 * 3600, "feed"); // the feed holds koSharedKey
  await env.STATE.put(koStateKey, "pre");
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === KO_ID);
  check("P1a feed holds koSharedKey -> detector skips dup_shared", !!entry && entry.skip === "dup_shared" && !entry.posted, JSON.stringify(entry));
  check("P1a detector did NOT grab ev: first (it is free to claim)", await claimOnce(env, keys.evK, 1800, "test") === true, "ev: still held");
  await guardFlush(env);
}
{
  const env = makeEnv();
  const keys = await koClaimKeys(env);
  await claimOnce(env, keys.evK, 1800, "feed"); // the feed holds ev:
  await env.STATE.put(koStateKey, "pre");
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === KO_ID);
  check("P1b feed holds ev: -> detector skips dup_event", !!entry && entry.skip === "dup_event" && !entry.posted, JSON.stringify(entry));
  check("P1b detector released koSharedKey on the ev: failure", await claimOnce(env, keys.shared, 1800, "test") === true, "shared still held");
  check("P1b detector released koFmKey on the ev: failure", await claimOnce(env, keys.fm, 1800, "test") === true, "fm still held");
  await guardFlush(env);
}
{
  const env = makeEnv();
  const keys = await koClaimKeys(env);
  await env.STATE.put(koStateKey, "pre");
  const mark0 = posted.length;
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === KO_ID);
  check("P1c clean run: KO posts (happy path intact)", !!entry && entry.posted === true, JSON.stringify(entry));
  check("P1c clean run: Buffer got the KO text", posted.length - mark0 === 1 && posted[mark0].includes("انطلاق المباراة"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const held = [];
  for (const [name, k] of Object.entries(keys)) { const v = await env.STATE.get(k); if (v !== null && v !== undefined) held.push(name); }
  check("P1c posted KO keeps all four claims held", held.length === 4, "held: " + held.join(","));
  await guardFlush(env);
}

// ---------- N-P1-1 (feed half): the ev: claim lost releases the shared keys ----------
// The feed KO's ev: key, computed exactly the way run__0 builds it (toArabic
// -> resolve -> tagify -> evKey -> sha16).
const feedEvKey = async (env, text) => {
  const ar = tagify(await resolve(await toArabic(text, SA, {}), env));
  return "ev:" + (await sha16(evKey("ko", ar)));
};
console.log("== N-P1-1 feed: ev: failure releases koSharedKey + koFmKey ==");
{
  const env = makeEnv();
  await env.STATE.put("last:" + SA, iso(10));
  const evK = await feedEvKey(env, KO_TEXT);
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const skK = koSharedKey("Al Ahli", "Al Nassr FC", day);
  const skFmK = koFmKey(day, 5970153);
  await claimOnce(env, evK, 1800, "espn"); // the detector holds ev:
  const mark0 = posted.length;
  const out = await runFeed(env, false);
  check("P1d feed KO with ev: held -> nothing posted (dup_event)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))) + " out=" + JSON.stringify(out.map((o) => (o.message || o.skip || "").slice(0, 40))));
  check("P1d feed released koSharedKey on the ev: failure", await claimOnce(env, skK, 1800, "test") === true, "shared still held");
  check("P1d feed released koFmKey on the ev: failure", await claimOnce(env, skFmK, 1800, "test") === true, "fm still held");
  await guardFlush(env);
}
{
  const env = makeEnv();
  await env.STATE.put("last:" + SA, iso(10));
  const mark0 = posted.length;
  const out = await runFeed(env, false);
  check("P1e feed control: the same KO with nothing pre-held posts via Buffer", posted.length - mark0 === 1 && posted[mark0].includes("انطلاق المباراة") && posted[mark0].includes("الأهلي"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 80))) + " out=" + JSON.stringify(out.map((o) => (o.message || o.skip || "").slice(0, 40))));
  await guardFlush(env);
}

// ---------- N-P2-1 (claimMinKeys) ----------
// Plain Map env (same pattern as test-audit-e1-score-keys-2026-11-27.mjs):
// claimMinKeys -> claimMany falls back to per-key claimOnce on this env
// (no DO/D1 bindings); the alias holder is read back from the same store.
function makeClaimEnv() {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", STATE, _store: store };
}
const TTL = 21600; // goals use 6h (evClaimTtl("goal"))
const goalAr = (scorer, min, home, hs, away, as) =>
  `⚽ هدف! ${scorer} يسجل لـ${home} في الدقيقة ${min}'\n🔸 ${home}: ${hs}\n🔸 ${away}: ${as}`;
const namelessAr = (min, home, hs, away, as) =>
  `⚽ هدف! في الدقيقة ${min}'\n🔸 ${home}: ${hs}\n🔸 ${away}: ${as}`;

console.log("== N-P2-1 claimMinKeys: scorer-aware alias ==");
{
  const env = makeClaimEnv();
  const c1 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "سبارتا براغ", 1, "بنفيكا", 0), "test", TTL);
  const c2 = await claimMinKeys(env, "goal", goalAr("برونو فيرنانديز", 45, "سبارتا براغ", 2, "بنفيكا", 0), "test", TTL);
  check("P2a two different scorers, same minute, no score -> BOTH succeed", Array.isArray(c1) && c1.length > 0 && Array.isArray(c2) && c2.length > 0, JSON.stringify({ c1: c1 && c1.length, c2: c2 && c2.length }));
  check("P2a second goal proceeds WITHOUT the alias (2 scorer keys only)", Array.isArray(c2) && c2.length === 2, JSON.stringify(c2));
}
{
  const env = makeClaimEnv();
  const c1 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "سلافيا براغ", 1, "بنفيكا", 0), "test", TTL, "1-0");
  const c2 = await claimMinKeys(env, "goal", goalAr("برونو فيرنانديز", 45, "سلافيا براغ", 2, "بنفيكا", 0), "test", TTL, "2-0");
  check("P2b two different scorers, same minute, with scores -> BOTH succeed", Array.isArray(c1) && Array.isArray(c2), JSON.stringify({ c1: c1 && c1.length, c2: c2 && c2.length }));
}
{
  const env = makeClaimEnv();
  const c1 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "ليفربول", 1, "تشيلسي", 0), "test", TTL, "1-0");
  const c2 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "ليفربول", 1, "تشيلسي", 0), "test", TTL, "1-0");
  check("P2c same scorer re-reported at the same minute -> null (dup)", Array.isArray(c1) && c2 === null, JSON.stringify({ c1: c1 && c1.length, c2 }));
}
{
  const env = makeClaimEnv();
  const c1 = await claimMinKeys(env, "goal", namelessAr(50, "يوفنتوس", 1, "إنتر", 0), "test", TTL);
  const c2 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 51, "يوفنتوس", 1, "إنتر", 0), "test", TTL);
  check("P2d nameless first, then the same event named (51') -> named returns null (fail closed)", Array.isArray(c1) && c2 === null, JSON.stringify({ c1: c1 && c1.length, c2 }));
}
{
  const env = makeClaimEnv();
  const c1 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 51, "برشلونة", 1, "أتلتيكو مدريد", 0), "test", TTL);
  const c2 = await claimMinKeys(env, "goal", namelessAr(51, "برشلونة", 1, "أتلتيكو مدريد", 0), "test", TTL);
  check("P2e named first, then a nameless re-render -> nameless returns null", Array.isArray(c1) && c2 === null, JSON.stringify({ c1: c1 && c1.length, c2 }));
}
{
  const env = makeClaimEnv();
  const c1 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "أرسنال", 1, "بايرن ميونخ", 0), "test", TTL);
  check("P2f first named success returns [scorer keys..., alias] (alias last)", Array.isArray(c1) && c1.length === 3, JSON.stringify(c1 && c1.length));
}
{
  const env = makeClaimEnv();
  const c1 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "مانشستر يونايتد", 1, "ريال مدريد", 0), "test", TTL, "1-0");
  const c2 = await claimMinKeys(env, "goal", goalAr("كريستوف كابونغو", 45, "مانشستر يونايتد", 2, "ريال مدريد", 0), "test", TTL, "2-0");
  check("P2g same scorer twice in the SAME minute (different score) -> null: indistinguishable from a re-report", Array.isArray(c1) && c2 === null, JSON.stringify({ c1: c1 && c1.length, c2 }));
}

globalThis.fetch = realFetch;
console.log(`\nluna-g6-claims: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
