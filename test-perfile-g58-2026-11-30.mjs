// test-perfile-g58-2026-11-30.mjs — per-file fix wave, goalbot part 58
// (run__0 publish section, live L6015–L6050 @ eb7ff1bd).
//
// G58-1 (A, LIVE): the ENABLED=false gate holds items for retry WITHOUT
// refunding the dayCap slot taken at L5999 — every other hold/refusal path
// in the loop refunds via capUndo (FT hold, dup_ko_shared, dup_event,
// dup_min, bufferPost non-true, AP/Make failure, monthly cap, Bellingham
// catch). While Sports is stopped, each held item leaks ~1 slot per tick
// (HWM held => the same items re-run every tick) and the 45-slot tier-C
// daily cap (DAILY_CAP=45 in settings) exhausts — so on re-enable, regular
// goals are day_cap-blocked until midnight UTC while top FTs/KOs (tier A/B
// exempt) still post. Fix: capUndo in the gate, like every sibling path.
//
// G58-2 (C, INVESTIGATED AND DELIBERATELY NOT FIXED): with MAKE_WEBHOOK
// unset (non-dry), the publish block is skipped and the item is recorded in
// out[] but nothing is sent. A hold-before-out.push guard was implemented
// and then REVERTED (2026-11-30): test-leipzig-goal-fix-2026-11-24.mjs and
// test-sadd-goal-fix-2026-11-24.mjs RELY on this compose-only mode — the
// sadd file documents it explicitly ("runFeed without MAKE_WEBHOOK in the
// env records the post in out[] (Buffer is only called inside the
// MAKE_WEBHOOK branch, as in production)"). The guard broke 13 checks in
// leipzig and 1 in sadd. So the no-webhook compose-only mode is intended
// behaviour, not a defect; no guard, no test for it here.
//
// G58-3 (control): ENABLED=true + MAKE_WEBHOOK set — the same KO posts via
// Buffer and the dayCap slot STAYS consumed (the refund must not fire on
// the success path).
//
// Harness copied from test-luna-g6-enabled.mjs (same mock DO + fetch stubs).
// Run: node test-perfile-g58-2026-11-30.mjs
import { run as runFeed, koSharedKey, resolve, tagify, sha16, evKey, guardFlush, wrapState, claimOnce, toArabic } from "./worker.js";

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
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};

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

// ---------- shared KO data (copied from test-luna-g6-enabled.mjs) ----------
const FM_ID = 6106001;
const KO_ISO = new Date(Date.now() - 2 * 60000).toISOString();
const SA = "saudi-pro-league.goalbot.dev";
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const RONALDO = { type: "Goal", time: 14, timeStr: "14", isHome: false, isGoal: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 };
const DET_AHLI = { header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "14'", long: "14'" } }, teams: [{ name: "Al Ahli", score: 0 }, { name: "Al Nassr FC", score: 1 }] }, content: { matchFacts: { events: { events: [RONALDO] } } } };
const BENZEMA14 = { type: "Goal", time: 14, timeStr: "14", isHome: false, isGoal: true, player: { name: "Karim Benzema" }, homeScore: 0, awayScore: 0 };
const DAWSARI40 = { type: "Goal", time: 40, timeStr: "40", isHome: true, isGoal: true, player: { name: "Salem Al-Dawsari" }, homeScore: 0, awayScore: 1 };
const DET_HILAL = { header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "HT", long: "HT" } }, teams: [{ name: "Al Hilal", score: 1 }, { name: "Al Ittihad", score: 1 }] }, content: { matchFacts: { events: { events: [DAWSARI40, BENZEMA14] } } } };
const SAUDI_BUNDLE = { leagues: [{ name: "Saudi Pro League", ccode: "KSA", matches: [
  { id: 5970153, home: { name: "Al Ahli" }, away: { name: "Al Nassr FC" }, status: { started: true, finished: false, utcTime: iso(14) } },
  { id: 5970154, home: { name: "Al Hilal" }, away: { name: "Al Ittihad" }, status: { started: true, finished: false, utcTime: iso(50) } },
] }] };
const fmBundleUcl = () => ({
  leagues: [{ name: "UEFA Champions League", ccode: "INT", matches: [{ id: FM_ID, status: { started: true, finished: false, ongoing: true, utcTime: KO_ISO }, home: { name: "Real Madrid" }, away: { name: "PSV Eindhoven" } }] }],
});
const fmDetailsUcl = () => ({
  header: { status: { started: true, finished: false, utcTime: KO_ISO, liveTime: { short: "2'" } }, teams: [{ name: "Real Madrid", score: 0 }, { name: "PSV Eindhoven", score: 0 }] },
  content: { matchFacts: { events: { events: [] } } },
});
const espnSoccerEvent = () => ({
  id: "704021", date: KO_ISO,
  status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "2'" } },
  competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Real Madrid" } }, { homeAway: "away", team: { displayName: "PSV Eindhoven" } }] }],
});
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const imgResp = (ok = true) => ({ ok, status: ok ? 200 : 404, headers: { get: (h) => h.toLowerCase() === "content-type" ? "image/jpeg" : null }, arrayBuffer: async () => JPEG, json: async () => ({}) });
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const posted = [];
let makeCalls = 0;
let koText = "";
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: SA }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=5970153")) return jsonResp(DET_AHLI);
  if (u.includes("matchDetails?matchId=5970154")) return jsonResp(DET_HILAL);
  if (u.includes("matchDetails?matchId=")) return jsonResp(fmDetailsUcl());
  if (u.includes("fotmob.com/api/data/matches?date=")) return jsonResp(u.includes("date=") ? { leagues: [...SAUDI_BUNDLE.leagues, ...fmBundleUcl().leagues] } : { leagues: [] });
  if (u.includes("site.api.espn.com/apis/site/v2/sports/soccer/") && u.includes("/scoreboard")) {
    const m = u.match(/\/soccer\/([^/]+)\/scoreboard/);
    return jsonResp({ leagues: [{ name: "UEFA Champions League" }], events: m && m[1] === "uefa.champions" ? [espnSoccerEvent()] : [] });
  }
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return imgResp(true);
  if (u.includes("make.test/hook")) { makeCalls++; return jsonResp({ ok: true }); }
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("saudi-pro-league") && koText) return jsonResp(bskyFeed([{ uri: "ko1", at: iso(5), text: koText }]));
    return jsonResp({ feed: [] });
  }
  throw new Error("unexpected fetch: " + u);
};

const pdayKey = () => "pday:" + new Date().toISOString().slice(0, 10);
const pdayN = async (env) => parseInt((await env.STATE.get(pdayKey())) || "0", 10);
const feedEvKey = async (env, text) => {
  const ar = tagify(await resolve(await toArabic(text, SA, {}), env));
  return "ev:" + (await sha16(evKey("ko", ar)));
};

// ---------- G58-1: ENABLED=false must refund the dayCap slot ----------
console.log("== G58-1 ENABLED=false dayCap refund ==");
{
  koText = "⚽ KICKOFF. Al Ahli 0–0 Al Nassr FC. Saudi Pro League";
  const env = makeEnv({ ENABLED: "false" });
  const hwm = iso(10);
  await env.STATE.put("last:" + SA, hwm);
  const before = await pdayN(env);
  const mark0 = posted.length, make0 = makeCalls;
  const out = await runFeed(env, false);
  const after = await pdayN(env);
  check("G58-1 held tick consumes NO dayCap slot (refund)", after === before, `pday ${before} -> ${after}`);
  check("G58-1 nothing posted", posted.length === mark0, JSON.stringify(posted.slice(mark0)));
  check("G58-1 Make webhook never called", makeCalls === make0, "makeCalls=" + (makeCalls - make0));
  check("G58-1 high-water mark does not move", (await env.STATE.get("last:" + SA)) === hwm, String(await env.STATE.get("last:" + SA)));
  const g = await readGuardLog();
  check("G58-1 one publish_disabled guard line", g.filter((x) => x.what === "publish_disabled").length >= 1, JSON.stringify(g.map((x) => x.what).slice(-8)));
  await guardFlush(env);
}

// ---------- G58-3: control — ENABLED=true + webhook set posts and consumes one slot ----------
console.log("== G58-3 control posts via Buffer ==");
{
  koText = "⚽ KICKOFF. Al Hilal 0–0 Al Ittihad. Saudi Pro League";
  const env = makeEnv(); // ENABLED "true", MAKE_WEBHOOK set
  await env.STATE.put("last:" + SA, iso(10));
  const before = await pdayN(env);
  const mark0 = posted.length;
  const out = await runFeed(env, false);
  const after = await pdayN(env);
  check("G58-3 control: the same KO posts via Buffer", posted.length - mark0 === 1 && posted[mark0].includes("انطلاق المباراة") && posted[mark0].includes("الهلال"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 80))) + " out=" + JSON.stringify(out.map((o) => (o.message || "").slice(0, 40))));
  check("G58-3 control: posted item consumes exactly one dayCap slot", after === before + 1, `pday ${before} -> ${after}`);
  await guardFlush(env);
}

globalThis.fetch = realFetch;
console.log(`\nperfile-g58: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
