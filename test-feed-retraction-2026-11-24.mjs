// test-feed-retraction-2026-11-24.mjs — feed-path retraction + AFC name tables
// (spec 03, radical fix). Match: Al Nassr vs Al Sadd, AFC CL Elite MD5,
// Tue 24 Nov 2026, FotMob 6050103. Final 2-1: Ronaldo 13' pen, Waad 22',
// Félix 52'. The 35' Ronaldo "goal" was VAR-disallowed for offside, so a
// feed-posted 35' goal must be retracted with a VARX correction post, not
// silently deleted. This file pins:
//   F1  verifyFeedGoal returns mid (6050103) for the Waad 22' feed item
//   F2  league filter (twin FIRST in the bundle -> the AFC id, not the twin's)
//   F3  C1 feed goal writes the mcgoal: marker (+ feed_goal_marked logged)
//   F4  U3-held goal writes NO marker
//   F5  feed phantom retracted ONCE via P1 (VARX correction, second tick silent)
//   F6  feed real goal NOT retracted
//   F7  scoreboard-agreement trigger retracts (no later goal needed)
//   F8  NO retraction before clock min+15
//   F9  mustCover skips a feed-posted goal (exact key — no duplicate post)
//   F10 feedGoalMark unit cases (null mid/sc/gt -> "", own-goal, stoppage 45+2)
//   F11 dry mode writes NO marker
//   N1-N7 name tables: Waad/Afif/Khoukhi/Sadd, no transliteration fallback,
//       Samu Costa fix, all 32 Elite clubs, Sadd squad + Saudi stars
//       (diacritic-insensitive), no regressions, caption end-to-end.
// Harness copied from test-felix-lateness-2026-11-24.mjs (makeEnv/fetch stub/
// Buffer capture/setFeedItems + last:<actor> pre-seed) and the retraction
// pattern from test-sadd-goal-fix-2026-11-24.mjs section D. Run:
//   node test-feed-retraction-2026-11-24.mjs
import {
  run as runFeed, mustCoverTick, verifyFeedGoal, feedGoalMark, mcGoalIdxAppend,
  parseScore, toArabic, resolve, playerLookup, teamLookup,
  guardFlush, wrapState, koFmKey,
} from "./worker.js";

const detFor = (events, clockShort, hs, as, home = "Al Nassr FC", away = "Al-Sadd") => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: clockShort, long: clockShort } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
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

const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
let n = 0, fails = 0;
function check(name, ok, detail = "") {
  n++;
  if (ok) console.log(`ok ${n} - ${name}`);
  else { fails++; console.log(`FAIL ${n} - ${name} ${detail}`); }
}

// ---------- harness (copied from test-felix-lateness-2026-11-24.mjs) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
  };
  return { ...vars, STATE: kv, _store: store };
}
const BASE_ENV = {
  KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200",
  ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make",
};
const RON13 = { type: "Goal", time: 13, timeStr: "13", isHome: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 };
const WAAD22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, player: { name: "Mohammed Waad" }, homeScore: 1, awayScore: 0 };
const FELIX52 = { type: "Goal", time: 52, timeStr: "52", isHome: true, player: { name: "João Félix" }, homeScore: 1, awayScore: 1 };
const NEV12 = { type: "Goal", time: 12, timeStr: "12", isHome: true, player: { name: "Ruben Neves" }, homeScore: 0, awayScore: 0 };
const BEN22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, player: { name: "Karim Benzema" }, homeScore: 1, awayScore: 0 };
const SADD_BUNDLE = { leagues: [{ name: "AFC Champions League Elite West", ccode: "INT", matches: [{ id: 6050103, home: { name: "Al Nassr FC" }, away: { name: "Al-Sadd" }, status: { started: true, finished: false } }] }] };
// F2 twin: SAME teams in another league, listed FIRST in the bundle — a
// filter-less fmFindMatch would return the twin's id (6050999) first.
const TWIN_BUNDLE = { leagues: [
  { name: "Saudi Pro League", ccode: "KSA", matches: [{ id: 6050999, home: { name: "Al Nassr FC" }, away: { name: "Al-Sadd" }, status: { started: true, finished: false } }] },
  { name: "AFC Champions League Elite West", ccode: "INT", matches: [{ id: 6050103, home: { name: "Al Nassr FC" }, away: { name: "Al-Sadd" }, status: { started: true, finished: false } }] },
] };
const TWIN_ONLY_BUNDLE = { leagues: [
  { name: "Saudi Pro League", ccode: "KSA", matches: [{ id: 6050999, home: { name: "Al Nassr FC" }, away: { name: "Al-Sadd" }, status: { started: true, finished: false } }] },
] };
let detSadd = detFor([RON13, WAAD22], "32'", 1, 1);
let bundleMode = "sadd"; // sadd | twin | twinOnly | empty
let espnMode = "unlisted"; // unlisted only: F4's U3 hold needs ESPN to agree the goal is absent
const posted = []; // Buffer captures
const espnDet = () => [
  { clock: { displayValue: "13'" }, team: { displayName: "Al Nassr" }, scoringPlay: true },
  { clock: { displayValue: "22'" }, team: { displayName: "Al Sadd" }, scoringPlay: true },
];
let feedItems = [];
function setFeedItems(mode) {
  const mk = (uri, cid, text, minsAgo) => { const at = new Date(Date.now() - minsAgo * 60000).toISOString(); return { post: { uri: "at://did:plc:afc/post/" + uri, cid, author: { did: "did:plc:afc", handle: "afc.goalbot.dev" }, record: { text, createdAt: at }, indexedAt: at }, reason: null }; };
  if (mode === "waad") feedItems = [mk("waad22", "bafywaad22", "GOAL! 22' — Mohammed Waad scores for Al-Sadd. Al Nassr FC 1–1 Al-Sadd. AFC Champions League Elite", 2)];
  else if (mode === "phantom") feedItems = [mk("ron35", "bafyron35", "GOAL! 35' — Cristiano Ronaldo scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite", 5)];
  else feedItems = [];
}
const bsky = (items) => ({ feed: items }); // top-level `feed`, NOT {data:{feed}}
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.includes("fotmob.com")) {
    if (u.includes("matchDetails?matchId=6050103")) return { ok: true, status: 200, json: async () => detSadd };
    if (u.includes("matchDetails?matchId=6050107")) return { ok: true, status: 200, json: async () => detSadd }; // F7 runs on the Hilal–Ittihad fixture (see the CLAIM_MEM note there)
    if (u.includes("matches?date=")) {
      const b = bundleMode === "sadd" ? SADD_BUNDLE : bundleMode === "twin" ? TWIN_BUNDLE : bundleMode === "twinOnly" ? TWIN_ONLY_BUNDLE : { leagues: [] };
      return { ok: true, status: 200, json: async () => b };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  }
  if (u.includes("site.api.espn.com")) {
    if (u.includes("/scoreboard")) return { ok: true, status: 200, json: async () => ({ events: [{ id: "401912584", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Al Nassr" } }, { homeAway: "away", team: { displayName: "Al Sadd" } }] }] }] }) };
    if (u.includes("/summary")) return { ok: true, status: 200, json: async () => ({ header: { competitions: [{ details: espnDet() }] } }) };
    return { ok: false, status: 404, json: async () => ({}) };
  }
  if (u.includes("api.buffer.com")) { try { const b = JSON.parse(o?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {} return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "buf-test-1", status: "sent" } } } }) }; }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("afc.goalbot.dev")) return { ok: true, status: 200, json: async () => bsky(feedItems) };
    return { ok: true, status: 200, json: async () => ({ feed: [] }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const whats = (l) => l.map((e) => e.what);
const WAAD_SC = () => parseScore("GOAL! 22' — Mohammed Waad scores for Al-Sadd. Al Nassr FC 1–1 Al-Sadd. AFC Champions League Elite");
const PHANTOM_SC = () => parseScore("GOAL! 35' — Cristiano Ronaldo scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite");
const SADD_SC = { home: "Al Nassr FC", away: "Al-Sadd" };
const SADD_GT_WAAD = { min: "22", p: "Mohammed Waad", team: "Al-Sadd" };

// ---------- F1: verifyFeedGoal returns the FotMob id ----------
{
  bundleMode = "sadd"; detSadd = detFor([RON13, WAAD22], "32'", 1, 1);
  const env = makeEnv(BASE_ENV);
  const v = await verifyFeedGoal(env, WAAD_SC(), 22, "Al-Sadd", "afc.goalbot.dev");
  check("F1 verifyFeedGoal returns mid 6050103 for the Waad 22' feed item", v.v === "confirmed" && v.why === "C1-minute-team" && v.mid === 6050103, JSON.stringify(v));
}

// ---------- F2: league filter (twin FIRST in the bundle) ----------
{
  bundleMode = "twin"; detSadd = detFor([RON13, WAAD22], "32'", 1, 1);
  const env = makeEnv(BASE_ENV);
  const v = await verifyFeedGoal(env, WAAD_SC(), 22, "Al-Sadd", "afc.goalbot.dev");
  check("F2 twin FIRST in bundle -> the AFC id, not the twin's 6050999", v.mid === 6050103, JSON.stringify(v));
}
{
  bundleMode = "twinOnly"; detSadd = detFor([RON13, WAAD22], "32'", 1, 1);
  const env = makeEnv(BASE_ENV);
  const v = await verifyFeedGoal(env, WAAD_SC(), 22, "Al-Sadd", "afc.goalbot.dev");
  check("F2 twin-only bundle -> U1-no-match, mid null", v.v === "unknown" && v.why === "U1-no-match" && v.mid === null, JSON.stringify(v));
}

// ---------- F3: C1 feed goal writes the marker ----------
{
  bundleMode = "sadd"; detSadd = detFor([RON13, WAAD22], "32'", 1, 1);
  const env = makeEnv(BASE_ENV);
  setFeedItems("waad");
  await env.STATE.put("last:afc.goalbot.dev", iso(60)); // pre-seed the HWM
  // 2026-12-08 (Q-071 KO-gate fix): the 29 Nov Auxerre KO-order gate holds
  // the Waad goal until fixture 6050103's KO is sealed — seed the seal live
  // code reads (koFmKey, the KO claim key a posted KO card holds).
  await env.STATE.put(koFmKey(ymdOf(new Date()), 6050103), "1");
  posted.length = 0;
  const out = await runFeed(env);
  check("F3 C1 feed goal posts via Buffer (Waad 22')", posted.some((t) => t.includes("محمد وعد")) && out.some((e) => e.message && e.message.includes("محمد وعد")), JSON.stringify(out.map((e) => (e.message || "").slice(0, 60))) + " | posted: " + JSON.stringify(posted.map((t) => t.slice(0, 40))));
  check("F3 marker mcgoal:6050103:22:السد:mwaad is written", (await env.STATE.get("mcgoal:6050103:22:السد:mwaad")) === "1", [...env._store.keys()].filter((k) => k.startsWith("mcgoal:")).join(",")); // 2026-11-27 (P2-29): the marker's team component is teamCanon (Arabic) now
  const lines = await readGuardLog();
  check("F3 feed_goal_marked is logged", whats(lines).includes("feed_goal_marked"), whats(lines).join(","));
}

// ---------- F4: U3-held goal writes NO marker ----------
{
  bundleMode = "sadd"; detSadd = detFor([RON13], "36'", 1, 0); // no 35' goal listed
  const env = makeEnv(BASE_ENV);
  setFeedItems("phantom");
  const lastVal = iso(60);
  await env.STATE.put("last:afc.goalbot.dev", lastVal);
  posted.length = 0;
  const out = await runFeed(env);
  check("F4 U3-held phantom posts nothing", posted.length === 0 && out.length === 0, JSON.stringify(out.map((e) => (e.message || "").slice(0, 60))));
  check("F4 no mcgoal: marker for the held goal (and HWM held)", [...env._store.keys()].filter((k) => k.startsWith("mcgoal:6050103:")).length === 0 && (await env.STATE.get("last:afc.goalbot.dev")) === lastVal, [...env._store.keys()].filter((k) => k.startsWith("mcgoal:")).join(",") + " | last=" + (await env.STATE.get("last:afc.goalbot.dev")));
}

// ---------- F5: feed phantom retracted ONCE via P1 ----------
// Seed the index exactly as feedGoalMark writes it (mcGoalIdxAppend);
// det: Ronaldo 13',
// Waad 22', Félix 52', header 2-1, clock 60'. P1: the later Félix 52' goal's
// pre-goal home score (1) < n+1 (2) proves the 35' goal false.
{
  bundleMode = "empty"; detSadd = detFor([RON13, WAAD22, FELIX52], "60'", 2, 1);
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 6050103, "afc.champions");
  await mcGoalIdxAppend(env, "mcgoal:6050103:35:al nassr:cronaldo", 86400);
  posted.length = 0;
  const out1 = await mustCoverTick(env);
  const vars1 = out1.filter((o) => o.kind === "var");
  check("F5 exactly one VARX correction for the 35' phantom (kind var, correction, posted)", vars1.length === 1 && vars1[0].correction === true && vars1[0].posted === true && vars1[0].min === "35", JSON.stringify(out1.map((o) => [o.kind, o.min, o.player, o.posted])));
  const varTxt = posted.find((t) => t.includes("إلغاء الهدف")) || "";
  check("F5 correction caption cancels the 35' goal with the true 2-1 score", varTxt.includes("إلغاء الهدف") && varTxt.includes("الدقيقة 35") && varTxt.includes("النصر") && varTxt.includes("السد") && varTxt.includes("🔸 النصر: 2") && varTxt.includes("🔸 السد: 1"), varTxt.slice(0, 200));
  check("F5 mccorr: once-only key is set", (await env.STATE.get("mccorr:6050103:35:al nassr:cronaldo")) === "1", [...env._store.keys()].filter((k) => k.startsWith("mccorr:")).join(","));
  const postedAfter1 = posted.length;
  const out2 = await mustCoverTick(env); // second tick, same env/det
  check("F5 second tick is silent (no second correction)", !out2.some((o) => o.kind === "var" && o.posted === true) && posted.length === postedAfter1, JSON.stringify(out2.map((o) => [o.kind, o.min, o.posted])));
}

// ---------- F6: feed real goal NOT retracted ----------
{
  bundleMode = "empty"; detSadd = detFor([RON13, WAAD22, FELIX52], "60'", 2, 1);
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 6050103, "afc.champions");
  await mcGoalIdxAppend(env, "mcgoal:6050103:22:al sadd:mwaad", 86400);
  posted.length = 0;
  const out = await mustCoverTick(env);
  check("F6 feed real goal (Waad 22', still listed) is NOT retracted", !out.some((o) => o.kind === "var"), JSON.stringify(out.map((o) => [o.kind, o.min, o.posted])));
}

// ---------- F7: scoreboard-agreement trigger (no later goal) ----------
// Det goals ONLY Ronaldo 13' + Waad 22', header 1-1, clock 60': trigger (a)
// cannot fire (no goal after 35'), trigger (b) fires — header total 2 ==
// 2 goals listed, header Nassr 1 < n+1 = 2.
// FIXTURE NOTE (CLAIM_MEM): F5 already posted the 35' VARX correction for
// Nassr–Sadd 6050103 in this process, so the identical mccorr: + varmin:
// keys for a second 35' correction on 6050103 are held in the module-level
// claim memory (claimOnce consults it before the store) and a same-fixture
// F7 could never post. Per the suite's distinct-fixture-per-section rule,
// F7 runs the same trigger-(b) shape on Al Hilal vs Al Ittihad 6050107
// (the sadd section-D fixture): phantom Neves 35', det Neves 12' + Benzema
// 22', header 1-1, clock 60' — n = 1 Hilal goal ≤ 35', header Hilal 1 < 2,
// header total 2 == 2 goals listed.
{
  bundleMode = "empty"; detSadd = detFor([NEV12, BEN22], "60'", 1, 1, "Al Hilal", "Al Ittihad");
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 6050107, "sau.1");
  await mcGoalIdxAppend(env, "mcgoal:6050107:35:al hilal:rneves", 86400);
  posted.length = 0;
  const out = await mustCoverTick(env);
  const vars = out.filter((o) => o.kind === "var");
  check("F7 scoreboard agreement retracts the 35' phantom with no later goal", vars.length === 1 && vars[0].correction === true && vars[0].posted === true && vars[0].min === "35", JSON.stringify(out.map((o) => [o.kind, o.min, o.posted])));
  const varTxt = posted.find((t) => t.includes("إلغاء الهدف")) || "";
  check("F7 correction caption carries the true 1-1 score", varTxt.includes("إلغاء الهدف") && varTxt.includes("الدقيقة 35") && varTxt.includes("🔸 الهلال: 1") && varTxt.includes("🔸 الاتحاد: 1"), varTxt.slice(0, 200));
}

// ---------- F8: no retraction before the settle window ----------
{
  bundleMode = "empty"; detSadd = detFor([RON13, WAAD22], "40'", 1, 1); // clock - min = 5 < 15
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 6050103, "afc.champions");
  await mcGoalIdxAppend(env, "mcgoal:6050103:35:al nassr:cronaldo", 86400);
  posted.length = 0;
  const out = await mustCoverTick(env);
  check("F8 no correction at clock 40' (5 min after the 35' goal, inside the 15-min window)", !out.some((o) => o.kind === "var"), JSON.stringify(out.map((o) => [o.kind, o.min, o.posted])));
}

// ---------- F9: mustCover skips a feed-posted goal (exact key) ----------
// The marker check in the goal loop runs BEFORE any ev:/minute claim, so
// the skip below is the marker's doing even though F3/F5 already claimed
// the Nassr–Sadd ev: keys in this process's CLAIM_MEM.
{
  bundleMode = "empty"; detSadd = detFor([RON13, WAAD22], "49'", 1, 1);
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, 6050103, "afc.champions");
  const key = await feedGoalMark(env, 6050103, SADD_SC, SADD_GT_WAAD);
  check("F9 feedGoalMark returns the exact marker key", key === "mcgoal:6050103:22:السد:mwaad", key); // 2026-11-27 (P2-29): Arabic team component
  posted.length = 0;
  const mark0 = posted.length;
  const out = await mustCoverTick(env);
  check("F9 mustCover posts no goal for the feed-posted 22' (exact-key skip)", !out.some((o) => o.kind === "goal" && o.min === "22" && o.posted === true) && !posted.slice(mark0).some((t) => t.startsWith("⚽") && t.includes("وعد")), JSON.stringify(out.map((o) => [o.kind, o.min, o.player, o.posted])));
}

// ---------- F10: feedGoalMark unit cases ----------
{
  const env = makeEnv(BASE_ENV);
  const nulls = [
    await feedGoalMark(env, null, SADD_SC, SADD_GT_WAAD),
    await feedGoalMark(env, 6050103, null, SADD_GT_WAAD),
    await feedGoalMark(env, 6050103, SADD_SC, null),
    await feedGoalMark(env, 6050103, SADD_SC, { min: "", p: "Mohammed Waad", team: "Al-Sadd" }),
  ];
  check("F10 null mid/sc/gt (or empty min) -> \"\"", nulls.every((k) => k === ""), JSON.stringify(nulls));
  const ogKey = await feedGoalMark(env, 6050103, SADD_SC, { min: "35", p: "Cristiano Ronaldo", team: "Al-Nassr", og: true });
  const stopKey = await feedGoalMark(env, 6050103, SADD_SC, { min: "45+2", p: "Mohammed Waad", team: "Al-Sadd" });
  // 2026-11-27 (P2-29): the expected keys carry Arabic team components now.
  check("F10 own-goal keys to the credited team, stoppage keeps 45+2", ogKey === "mcgoal:6050103:35:النصر:cronaldo" && stopKey === "mcgoal:6050103:45+2:السد:mwaad" && (await env.STATE.get(ogKey)) === "1" && (await env.STATE.get(stopKey)) === "1", ogKey + " / " + stopKey);
  // NOTE (spec §1f F10 said "falls back to put"): live feedGoalMark
  // (worker.js:11641, chunk04 P0-4) makes the marker an ATOMIC claimOnce —
  // the claim is the exactly-once guard, the putBatched write is only a
  // mirror, swallowed in its own try/catch. So a throwing putBatched still
  // returns the key (the claim landed), never "". What is pinned here is
  // the live observable contract: no throw, key returned, marker claim held.
  // 2026-12-08 (Q-071): the old "" expectation pinned the pre-P0-4 shape.
  let threw = false, ret = null;
  try {
    const badStore = new Map();
    const badEnv = { ...BASE_ENV, STATE: {
      get: async (k) => (badStore.has(k) ? badStore.get(k) : null),
      put: async (k, v) => { badStore.set(k, v); },
      delete: async (k) => { badStore.delete(k); },
      list: async ({ prefix = "" } = {}) => ({ keys: [...badStore.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
      putBatched: async () => { throw new Error("putBatched down"); },
    } };
    ret = await feedGoalMark(badEnv, 6050103, SADD_SC, SADD_GT_WAAD);
  } catch { threw = true; }
  check("F10 a STATE whose putBatched rejects does not throw (returns the marker key — the atomic claim landed)", !threw && ret === "mcgoal:6050103:22:السد:mwaad", JSON.stringify(ret));
}

// ---------- F11: dry mode writes NO marker ----------
{
  bundleMode = "sadd"; detSadd = detFor([RON13, WAAD22], "32'", 1, 1);
  const env = makeEnv(BASE_ENV);
  setFeedItems("waad");
  await env.STATE.put("last:afc.goalbot.dev", iso(60));
  posted.length = 0;
  const out = await runFeed(env, true); // dry run
  check("F11 dry run still reports the Waad post in out", out.some((e) => e.message && e.message.includes("محمد وعد")), JSON.stringify(out.map((e) => (e.message || "").slice(0, 60))));
  check("F11 dry run writes NO mcgoal: marker (and posts nothing to Buffer)", [...env._store.keys()].filter((k) => k.startsWith("mcgoal:")).length === 0 && posted.length === 0, [...env._store.keys()].filter((k) => k.startsWith("mcgoal:")).join(",") + " | posted=" + posted.length);
}

// ---------- N1: match actors resolve ----------
{
  const cases = [
    [playerLookup("Mohammed Waad"), "محمد وعد"],
    [playerLookup("Akram Afif"), "أكرم عفيف"],
    [playerLookup("Boualem Khoukhi"), "بوعلام خوخي"],
    [teamLookup("Al Sadd"), "السد"],
    [teamLookup("Al-Sadd"), "السد"],
    [teamLookup("Al Sadd SC"), "السد"],
  ];
  const bad = cases.filter(([got, want]) => got !== want).map(([got, want]) => `want ${want} got ${got}`);
  check("N1 match actors resolve (Waad/Afif/Khoukhi/Sadd)", bad.length === 0, bad.join("; "));
}

// ---------- N2: no transliteration fallback for the match ----------
{
  const names = ["Mohammed Waad", "Akram Afif", "Boualem Khoukhi"];
  const teams = ["Al Sadd", "Al-Sadd", "Al Sadd SC"];
  const bad = [
    ...names.filter((p) => playerLookup(p) == null).map((p) => `player ${p} null`),
    ...teams.filter((t) => teamLookup(t) == null).map((t) => `team ${t} null`),
  ];
  check("N2 no transliteration fallback (lookups non-null for the N1 names)", bad.length === 0, bad.join("; "));
}

// ---------- N3: Samu Costa value corrected ----------
{
  check("N3 Samu Costa -> سامو كوستا (NOT صموئيل كوستا)", playerLookup("Samu Costa") === "سامو كوستا" && playerLookup("Samú Costa") === "سامو كوستا", `Samu=${playerLookup("Samu Costa")} Samú=${playerLookup("Samú Costa")}`);
}

// ---------- N4: all 32 Elite clubs resolve ----------
{
  // Spec §2f says "30 added keys" but the JSON lists 12 West + 18 East = 30;
  // the task text says 32 clubs incl. the 5 Saudi already present — trust
  // the code (the lists below), not the count.
  const clubs = [
    ["Al Sadd", "السد"], ["Al-Gharafa", "الغرافة"], ["Al-Shamal", "الشمال"],
    ["Al Ain", "العين"], ["Shabab Al Ahli", "شباب الأهلي"], ["Al Wasl", "الوصل"],
    ["Esteghlal", "استقلال"], ["Tractor", "تراكتور"], ["Neftchi", "نفتشي"],
    ["Pakhtakor", "باختاكور"], ["Al-Quwa Al-Jawiya", "القوة الجوية"], ["Air Force SC", "القوة الجوية"],
    ["Kashima Antlers", "كاشيما أنتلرز"], ["Vissel Kobe", "فيسيل كوبي"],
    ["Kashiwa Reysol", "كاشيوا ريسول"], ["Kyoto Sanga", "كيوتو سانغا"],
    ["Gamba Osaka", "غامبا أوساكا"], ["Daejeon Hana Citizen", "دايجون هانا سيتيزن"],
    ["Jeonbuk Hyundai Motors", "جيونبوك هيونداي موتورز"], ["Pohang Steelers", "بوهانغ ستيلرز"],
    ["Buriram United", "بوريرام يونايتد"], ["Port FC", "بورت"], ["Ratchaburi", "راتشابوري"],
    ["Shanghai Port", "شنغهاي بورت"], ["Beijing Guoan", "بكين غوان"], ["Beijing FC", "بكين غوان"],
    ["Johor Darul Ta'zim", "جوهور دار التعظيم"], ["Công An Hà Nội", "كونغ آن هانوي"],
    ["Cong An Ha Noi", "كونغ آن هانوي"], ["Newcastle Jets", "نيوكاسل جتس"],
    ["Al Hilal", "الهلال"], ["Al Ittihad", "الاتحاد"], ["Al Ahli", "الأهلي"],
    ["Al Qadsiah", "القادسية"], ["NEOM", "نيوم"],
    ["Tractor FC", "تراكتور"], ["Esteghlal FC", "استقلال"],
  ];
  const bad = clubs.filter(([latin, want]) => teamLookup(latin) !== want).map(([latin, want]) => `${latin}: want ${want} got ${teamLookup(latin)}`);
  check("N4 all Elite clubs resolve (30 added + 5 Saudi + spelling variants)", bad.length === 0, bad.join("; "));
}

// ---------- N5: Sadd squad + Saudi stars (diacritic-insensitive) ----------
{
  // FLAG (spec §2d): "Agustín Soria" -> أجوستين سوريا is single-source
  // (Kooora-only) and was flagged for re-check against beIN before merge.
  // The assertion is kept, as specified, with this flag.
  const players = [
    ["Roberto Firmino", "روبرتو فيرمينو"], ["Marcelo Brozović", "مارسيلو بروزوفيتش"],
    ["Claudinho", "كلاودينيو"], ["Rafa Mujica", "رافا موخيكا"],
    ["Pedro Miguel", "بيدرو ميغيل"], ["Tarek Salman", "طارق سلمان"],
    ["Meshaal Barsham", "مشعل برشم"], ["Hassan Al-Haydos", "حسن الهيدوس"],
    ["Yusuf Abdurisag", "يوسف عبد الرزاق"], ["Giovani Henrique", "جيوفاني هنريكي"],
    ["Guilherme Torres", "غيليرمي توريس"], ["Mohammed Camara", "محمد كامارا"],
    ["Roman Saiss", "رومان سايس"], ["Alessio Romagnoli", "أليسيو رومانولي"],
    ["Agustín Soria", "أجوستين سوريا"], ["Mohammed Muntari", "محمد مونتاري"],
    ["Hashim Ali", "هاشم علي"], ["Mohammed Al-Manai", "محمد المناعي"],
    ["Awad Aman", "عواد أمان"], ["Bento Matheus", "بينتو ماتيوس"], ["Bento", "بينتو"],
    ["Aleksandar Mitrović", "ألكسندر ميتروفيتش"], ["Ivan Toney", "إيفان توني"],
    ["Otávio", "أوتافيو"], ["Galeno", "غالينو"], ["Fabinho", "فابينيو"],
    ["Malcom", "مالكوم"], ["Wesley", "ويسلي"], ["Renan Lodi", "رينان لودي"],
    ["Matheus Pereira", "ماتيوس بيريرا"], ["Firas Al-Brikan", "فراس البريكان"],
    ["Mohammed Al-Breik", "محمد البريك"], ["Yasser Al-Shahrani", "ياسر الشهراني"],
    ["Ali Al-Bulaihi", "علي البليهي"], ["Roger Ibañez", "روجر إيبانيز"],
    ["Marcos Leonardo", "ماركوس ليوناردو"], ["Julián Quiñones", "خوليان كينيونيس"],
    ["Mateo Retegui", "ماتيو ريتيغي"], ["Nacho Fernández", "ناتشو فرنانديز"],
    ["Marcelo Brozovic", "مارسيلو بروزوفيتش"], ["Julian Quinones", "خوليان كينيونيس"],
    ["Otavio", "أوتافيو"],
  ];
  const bad = players.filter(([latin, want]) => playerLookup(latin) !== want).map(([latin, want]) => `${latin}: want ${want} got ${playerLookup(latin)}`);
  check("N5 Sadd squad + Saudi stars resolve (incl. diacritic-insensitive forms)", bad.length === 0, bad.join("; "));
}

// ---------- N6: no regressions on existing names ----------
{
  const players = [
    ["Cristiano Ronaldo", "كريستيانو رونالدو"], ["Karim Benzema", "كريم بنزيما"],
    ["Malcom", "مالكوم"], ["Ruben Neves", "روبن نيفيز"],
    ["Salem Al-Dawsari", "سالم الدوسري"], ["Salem Al Dawsari", "سالم الدوسري"],
    ["João Félix", "جواو فيليكس"], ["Sadio Mané", "ساديو ماني"],
    ["Neymar", "نيمار"], ["Mohamed Salah", "محمد صلاح"], ["Vinícius Júnior", "فينيسيوس"],
  ];
  const bad = players.filter(([latin, want]) => playerLookup(latin) !== want).map(([latin, want]) => `${latin}: want ${want} got ${playerLookup(latin)}`);
  check("N6 no regressions on 10 existing names", bad.length === 0, bad.join("; "));
}

// ---------- N7: caption end-to-end ----------
{
  const env = makeEnv(BASE_ENV);
  const ar = await resolve(toArabic("GOAL! 22' — Mohammed Waad scores for Al-Sadd. Al Nassr FC 1–1 Al-Sadd. AFC Champions League Elite", "afc.goalbot.dev"), env);
  check("N7 caption end-to-end: محمد وعد + السد, NOT محمد واد / الساد", !!ar && ar.includes("محمد وعد") && ar.includes("السد") && !ar.includes("محمد واد") && !ar.includes("الساد"), (ar || "").slice(0, 160));
}

console.log(`\n${n - fails}/${n} passed`);
if (fails) process.exit(1);
