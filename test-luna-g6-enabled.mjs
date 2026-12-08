// test-luna-g6-enabled.mjs — Luna wave, group G6 (27 Nov 2026):
//   N-P1-14 Make/AP fallback publish paths ignore the ENABLED master switch.
//
// With ENABLED=false and MAKE_WEBHOOK set, the feed still posted via Make.
// The fix checks ENABLED ONCE at the top of every publish path — the feed's
// per-item gate (run__0, before any claim), the detector's publish step
// (kickoffTick, after koGatePass — detection bookkeeping still runs, so the
// rescue re-fires the KO on re-enable), koPublish's top guard, and
// mcPublish's top gate — never per-branch, and never by gating the whole
// detector run (the v76 removal's reason — the Togo-Algeria KO lost while
// ENABLED='false' — is preserved: only the publish calls are gated).
//   E1  koPublish with ENABLED "false" -> {via:"disabled"} (no publish).
//   E1b koPublish with ENABLED unset -> posts via the chain: only an
//       EXPLICIT "false" disables (production always sets ENABLED; unset =
//       allowed is the de facto contract test-audit-2026-11-24 pins for
//       mcPublish — the four G6 gates share it).
//   E2  mcPublish with ENABLED "false" -> false (no publish, retryable).
//   E3  koPublish with ENABLED "true" -> posts via the chain (guard passes
//       enabled calls through; via is "chain:...", never "disabled").
//   E4  kickoffTick with ENABLED "false" -> skip "disabled", NO claims
//       taken, ko state stays "in" (rescue_no_ko is the retry route).
//   E5  kickoffTick with ENABLED unset -> POSTS (unset = allowed, same
//       contract as E1b).
//   E6  feed run() with ENABLED "false" + MAKE_WEBHOOK set -> the KO item
//       is HELD: nothing posted, Make never called, no claims taken, the
//       high-water mark does not move, one "publish_disabled" guard line.
//   E7  feed run() control with ENABLED "true" -> the same KO posts via
//       Buffer (the gate, not the KO path, was the difference).
//
// Run: node test-luna-g6-enabled.mjs
import { run as runFeed, koPublish, mcPublish, kickoffTick, koCaption, koKey, koSharedKey, koFmKey, resolve, tagify, sha16, evKey, guardFlush, wrapState, claimOnce, toArabic } from "./worker.js";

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

// ---------- shared KO data (detector sections) ----------
const KO_ID = "704021";
const FM_ID = 6106001;
const KO_ISO = new Date(Date.now() - 2 * 60000).toISOString();
const KO_DAY = KO_ISO.slice(0, 10).replace(/-/g, "");
const koStateKey = koKey({ id: KO_ID, date: KO_ISO });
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

// ---------- feed KO data (E6/E7): Saudi both-big fixtures ----------
// FotMob details: Al Ahli–Al Nassr (5970153, started 14', 0-1) and Al Hilal–
// Al Ittihad (5970154, HT, 1-1) — canned shapes from test-dup-goal-fix.mjs.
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
  id: KO_ID, date: KO_ISO,
  status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "2'" } },
  competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Real Madrid" } }, { homeAway: "away", team: { displayName: "PSV Eindhoven" } }] }],
});
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const imgResp = (ok = true) => ({ ok, status: ok ? 200 : 404, headers: { get: (h) => h.toLowerCase() === "content-type" ? "image/jpeg" : null }, arrayBuffer: async () => JPEG, json: async () => ({}) });
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const posted = [];
let makeCalls = 0;
let koText = ""; // the current section's Saudi KICKOFF item ("" = no Saudi item)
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

// ---------- E1–E3: the shared publish tails ----------
console.log("== N-P1-14 publish tails ==");
{
  const env = makeEnv({ ENABLED: "false" });
  const res = await koPublish(env, "🔔 انطلاق المباراة: ريال مدريد ضد آيندهوفن", "", true, { id: "fm6106001", home: "Real Madrid", away: "PSV Eindhoven", date: KO_ISO, lgName: "UEFA Champions League" }, "ko", "detector");
  check("E1 koPublish with ENABLED false -> {via:\"disabled\"}", !!res && res.via === "disabled", JSON.stringify(res));
  await guardFlush(env);
}
{
  const env = makeEnv();
  delete env.ENABLED; // unset: only an explicit "false" disables
  const ar = tagify(await resolve(koCaption({ home: "Real Madrid", away: "PSV Eindhoven" }, "دوري أبطال أوروبا"), env));
  const mark0 = posted.length;
  const res = await koPublish(env, ar, "", true, { id: "fm" + FM_ID, home: "Real Madrid", away: "PSV Eindhoven", date: KO_ISO, lgName: "UEFA Champions League" }, "ko", "detector");
  check("E1b koPublish with ENABLED unset -> posts via the chain (unset = allowed)", !!res && typeof res.via === "string" && res.via !== "disabled" && res.via.startsWith("chain:"), JSON.stringify(res));
  check("E1b unset koPublish reached Buffer", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  await guardFlush(env);
}
{
  const env = makeEnv({ ENABLED: "false" });
  const res = await mcPublish(env, "⚽ هدف! كريستوف كابونغو يسجل", "goal", false, null, "claimKey", false);
  check("E2 mcPublish with ENABLED false -> false (no publish, retryable)", res === false, JSON.stringify(res));
  await guardFlush(env);
}
{
  const env = makeEnv(); // ENABLED "true"
  const ar = tagify(await resolve(koCaption({ home: "Real Madrid", away: "PSV Eindhoven" }, "دوري أبطال أوروبا"), env));
  const mark0 = posted.length;
  const res = await koPublish(env, ar, "", true, { id: "fm" + FM_ID, home: "Real Madrid", away: "PSV Eindhoven", date: KO_ISO, lgName: "UEFA Champions League" }, "ko", "detector");
  check("E3 koPublish with ENABLED true -> posts via the chain (not disabled)", !!res && typeof res.via === "string" && res.via !== "disabled" && res.via.startsWith("chain:"), JSON.stringify(res));
  check("E3 chain post reached Buffer", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  await guardFlush(env);
}

// ---------- E4–E5: the detector's publish step ----------
console.log("== N-P1-14 detector publish step ==");
{
  const env = makeEnv({ ENABLED: "false" });
  const keys = await koClaimKeys(env);
  await env.STATE.put(koStateKey, "pre");
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === KO_ID);
  check("E4 kickoffTick ENABLED false -> skip \"disabled\"", !!entry && entry.skip === "disabled" && !entry.posted, JSON.stringify(entry));
  const free = [];
  for (const [name, k] of Object.entries(keys)) { if (await claimOnce(env, k, 1800, "test") === true) free.push(name); }
  check("E4 disabled tick takes NO claims (all four free)", free.length === 4, "free: " + free.join(","));
  // 2026-12-08 (Q-071 fix round): ko state stays "pre" — 'in' is written
  // ONLY after a VERIFIED post (worker.js:10215, tick_overlap PR 3, 28 Nov;
  // :10154: 'in' is NOT written when a post is about to be attempted).
  // ENABLED=false -> koPublish returns {via:'disabled'} -> no verified
  // post -> the state never leaves 'pre'. (The old premise — that the
  // disabled tick itself flips the state to 'in' — predates PR 3.)
  check("E4 ko state stays \"pre\" (no verified post while disabled — 'in' needs a verified post)", (await env.STATE.get(koStateKey)) === "pre", String(await env.STATE.get(koStateKey)));
  await guardFlush(env);
}
{
  const env = makeEnv();
  delete env.ENABLED; // unset = allowed (same contract as E1b)
  await env.STATE.put(koStateKey, "pre");
  const mark0 = posted.length;
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === KO_ID);
  check("E5 kickoffTick ENABLED unset -> POSTS (unset = allowed)", !!entry && entry.posted === true, JSON.stringify(entry));
  check("E5 unset tick reached Buffer", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  await guardFlush(env);
}

// ---------- E6–E7: the feed's per-item gate ----------
// The KO's ev: key, computed exactly the way run__0 builds it (toArabic ->
// resolve -> tagify -> evKey -> sha16), so the "no claims taken" assertion
// can probe the exact key.
const feedEvKey = async (env, text) => {
  const ar = tagify(await resolve(await toArabic(text, SA, {}), env));
  return "ev:" + (await sha16(evKey("ko", ar)));
};
console.log("== N-P1-14 feed per-item gate ==");
{
  koText = "⚽ KICKOFF. Al Ahli 0–0 Al Nassr FC. Saudi Pro League";
  const env = makeEnv({ ENABLED: "false" });
  const hwm = iso(10);
  await env.STATE.put("last:" + SA, hwm);
  const evK = await feedEvKey(env, koText);
  const skK = koSharedKey("Al Ahli", "Al Nassr FC", new Date().toISOString().slice(0, 10).replace(/-/g, ""));
  const mark0 = posted.length, make0 = makeCalls;
  const out = await runFeed(env, false);
  check("E6 ENABLED false + MAKE_WEBHOOK: nothing posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))) + " out=" + JSON.stringify(out.map((o) => (o.message || o.skip || "").slice(0, 40))));
  check("E6 Make webhook never called", makeCalls === make0, "makeCalls=" + (makeCalls - make0));
  check("E6 no ev: claim taken for the held KO", await claimOnce(env, evK, 1800, "test") === true, "ev: held");
  check("E6 no koSharedKey claim taken for the held KO", await claimOnce(env, skK, 1800, "test") === true, "shared held");
  check("E6 high-water mark does not move (item held for retry)", (await env.STATE.get("last:" + SA)) === hwm, String(await env.STATE.get("last:" + SA)));
  const g = await readGuardLog();
  check("E6 one publish_disabled guard line", g.filter((x) => x.what === "publish_disabled").length >= 1, JSON.stringify(g.map((x) => x.what).slice(-8)));
  await guardFlush(env);
}
{
  koText = "⚽ KICKOFF. Al Hilal 0–0 Al Ittihad. Saudi Pro League";
  const env = makeEnv(); // ENABLED "true"
  await env.STATE.put("last:" + SA, iso(10));
  const mark0 = posted.length;
  const out = await runFeed(env, false);
  check("E7 ENABLED true control: the same KO posts via Buffer", posted.length - mark0 === 1 && posted[mark0].includes("انطلاق المباراة") && posted[mark0].includes("الهلال"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 80))) + " out=" + JSON.stringify(out.map((o) => (o.message || o.skip || "").slice(0, 40))));
  await guardFlush(env);
}

globalThis.fetch = realFetch;
console.log(`\nluna-g6-enabled: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
