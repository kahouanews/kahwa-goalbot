// test-felix-lateness-2026-11-24.mjs — Felix 52' lateness (spec 01, radical fix)
// Al Nassr 2-1 Al Sadd, AFC CL Elite, 24 Nov 2026. Joao Felix's 52' volley
// posted at 20:29 CET for a ~20:22-20:24 goal (true delay ~6-7 min, NOT 22 —
// KO+52 ignores the ~15-min halftime). Root cause: FotMob listing lag
// (dominant, ~4-5 min true clock; Waad lagged >=15-25 min on the same match)
// + PR #20's U3/U4 FotMob-only settle converting lag into lateness (no second
// source, no deadline, silent 30-min age-out). This file pins the fixes:
//   F1  ESPN lifts a FotMob-unlisted goal to C4-espn-minute-team (settle)
//   F2  ESPN confirms with a +-1 minute tolerance (53' list vs 52' claim)
//   F3  ESPN listing the WRONG team does NOT confirm (still U3-settle)
//   F4  ESPN down / 500 -> hold (U3-settle), never post unverified, never drop
//   F5  FotMob contradiction (P1) still beats ESPN (never overrides P1/P2)
//   F6  No-ESPN league (friendly) -> hold (U3-settle), ESPN never consulted
//   F7  Hold deadline: 26-min-old hold -> explicit logged verify_drop_unconfirmed
//   F8  Under the deadline (10 min) the goal is still held and retried
//   F9  Late recovery flags lateness (late:true, lateMin:22, goal_late_post)
//   F10 Fresh goal posts with NO late flag and no goal_late_post
//   F11 End-to-end: a 53' goal posts late at clock 74' WITH the flag (Malcom
//       shape — the Felix shape is F9; a Hilal-Ittihad fixture avoids the
//       CLAIM_MEM collision with F9/F10; 53' not 52' avoids the exact-minute
//       key collision with F10's 52' Dawsari goal — see the MAL52 note)
//   F12 Feed-path late post is logged (goal_late_post, age_min=9)
//   F14 Phantom still held (regression pin: ESPN unlisted too -> no post)
//   F15 Waad shape recovers FAST via ESPN (22' goal confirmed at clock 32')
// F13 (m5-minute-still-ticks) is NOT in this file: the spec's Patch 4 (m5
// tick-theft removal) was deliberately SKIPPED — <=1-2 min benefit vs the
// 50-subrequest budget risk. The m5 early-return behaviour is unchanged.
import {
  run as runFeed, mustCoverTick, verifyGoalDecide,
  verifyFeedGoal, parseScore, toArabic, guardFlush, wrapState, mcGoalKey,
  koFmKey, koSharedKey,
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
// Guard-log reader (copied from test-sadd-goal-fix-2026-11-24.mjs): flushes the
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

const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
let n = 0, fails = 0;
function check(name, ok, detail = "") {
  n++;
  if (ok) console.log(`ok ${n} - ${name}`);
  else { fails++; console.log(`FAIL ${n} - ${name} ${detail}`); }
}

// ---------- harness (copied from test-sadd-goal-fix-2026-11-24.mjs) ----------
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
const SADD_BUNDLE = { leagues: [{ name: "AFC Champions League Elite West", ccode: "INT", matches: [{ id: 6050103, home: { name: "Al Nassr FC" }, away: { name: "Al-Sadd" }, status: { started: true, finished: false } }, { id: 6050096, home: { name: "Al Hilal" }, away: { name: "Al-Shabab" }, status: { started: true, finished: false } }] }, { name: "Saudi Pro League", ccode: "KSA", matches: [{ id: 6050107, home: { name: "Al Hilal" }, away: { name: "Al Ittihad" }, status: { started: true, finished: false } }, { id: 6050108, home: { name: "Al Hilal" }, away: { name: "Al Ittihad" }, status: { started: true, finished: false } }] }] };
// NOTE (CLAIM_MEM): claimOnce keeps a module-level in-memory claim map (the
// DO-down fallback), and the ev:/minute keys are CAPTION-derived (no fixture
// id) — so two mustCover sections posting the SAME goals in one process
// collide even with different fixture ids. The existing suite works around
// it with a distinct FIXTURE (different teams) per section (test-dup-goal-fix,
// test-sadd). F9 uses Nassr-Sadd 6050103; F10 uses Hilal-Ittihad 6050107;
// F11 uses Hilal-Ittihad 6050108 with different scorers/minutes (the 22'
// Benzema caption is identical to F10's, but in F11 it is seeded as already
// posted, so it never reaches claimOnce). The lateness assertions are about
// clock vs minute, not the fixture.
const MAL13 = { type: "Goal", time: 13, timeStr: "13", isHome: true, player: { name: "Malcom" }, homeScore: 0, awayScore: 0 };
const BEN22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, player: { name: "Karim Benzema" }, homeScore: 1, awayScore: 0 };
const DAW52 = { type: "Goal", time: 52, timeStr: "52", isHome: true, player: { name: "Salem Al Dawsari" }, homeScore: 1, awayScore: 1 };
const NEV12 = { type: "Goal", time: 12, timeStr: "12", isHome: true, player: { name: "Ruben Neves" }, homeScore: 0, awayScore: 0 };
const MAL52 = { type: "Goal", time: 53, timeStr: "53", isHome: true, player: { name: "Malcom" }, homeScore: 1, awayScore: 1 }; // 53' (not 52'): claimMinKeys' exact-minute scorer-less key is teams+day+minute ONLY, so a 52' goal here would share the exact key with F10's 52' Dawsari goal (same teams+day) and claimMinKeys would drop it — a pre-existing design trade-off (same-minute different-scorer goals in one match share the exact key), documented in RADICAL-FIX-REPORT.md, not one of the 5 incident defects.
const HILAL_GOALS = [
  { type: "Goal", time: 2, timeStr: "2", isHome: true, player: { name: "Salem Al Dawsari" }, homeScore: 0, awayScore: 0 },
  { type: "Goal", time: 30, timeStr: "30", isHome: true, player: { name: "Salem Al Dawsari" }, homeScore: 1, awayScore: 0 },
];
const DETRON = detFor([RON13], "13'", 1, 0);
const DETRON_WAAD55 = detFor([RON13, WAAD22], "55'", 1, 1);
const DETRON32 = detFor([RON13], "32'", 1, 0);
const DETRON36 = detFor([RON13], "36'", 1, 0);
const DETFULL74 = detFor([RON13, WAAD22, FELIX52], "74'", 2, 1);
const DETFULL54 = detFor([RON13, WAAD22, FELIX52], "54'", 2, 1);
const DETHILAL54 = detFor([MAL13, BEN22, DAW52], "54'", 2, 1, "Al Hilal", "Al Ittihad");
const DETHILAL74 = detFor([NEV12, BEN22, MAL52], "74'", 2, 1, "Al Hilal", "Al Ittihad"); // Malcom 53' (see the MAL52 note)
const DETHILAL31 = detFor(HILAL_GOALS, "31'", 2, 0, "Al Hilal", "Al-Shabab"); // home/away args REQUIRED: detFor defaults to Nassr/Sadd, and verifyGoalDecide credits a home goal to the header's home team — without them the 30' Dawsari goal credits to Al Nassr and C1 never fires (this was F12's failure: U3-settle instead of C1)
const DETP1 = detFor([RON13, WAAD22, { type: "Goal", time: 60, timeStr: "60", isHome: false, player: { name: "Yusuf Abdurisag" }, homeScore: 1, awayScore: 1 }], "62'", 1, 2);
let detMode = "ronWaad55"; // ronWaad55 | ron32 | ron36 | full74 | full54 | hilal31 | p1
let bskyMode = "none"; // none | felix | phantom | dawsari
let espnMode = "felix52"; // felix52 | felix53 | wrongteam | unlisted | down
const posted = []; // Buffer captures
const espnDet = (mode) => {
  const d = (min, team) => ({ clock: { displayValue: `${min}'` }, team: { displayName: team }, scoringPlay: true });
  if (mode === "felix52") return [d(13, "Al Nassr"), d(22, "Al Sadd"), d(52, "Al Nassr")];
  if (mode === "felix53") return [d(13, "Al Nassr"), d(22, "Al Sadd"), d(53, "Al Nassr")];
  if (mode === "wrongteam") return [d(13, "Al Nassr"), d(22, "Al Sadd"), d(52, "Al Sadd")];
  return [d(13, "Al Nassr"), d(22, "Al Sadd")]; // unlisted / down (same shape; down fails at the scoreboard)
};
const bsky = (items) => ({ feed: items }); // NOTE: top-level `feed`, NOT {data:{feed}} — the real getAuthorFeed shape (a {data:} wrap silently yields zero items)
// Feed items are built ONCE per section (stable indexedAt): run__0's
// high-water mark compares indexedAt, so a per-fetch iso() would make the
// same item look "fresh" on every tick forever (and the first-run branch
// sets last: to the item's indexedAt and posts nothing — every runFeed
// section below pre-seeds last:afc.goalbot.dev to an older time first).
let feedItems = [];
function setFeedItems(mode) {
  const mk = (uri, cid, text, minsAgo) => { const at = new Date(Date.now() - minsAgo * 60000).toISOString(); return { post: { uri: "at://did:plc:afc/post/" + uri, cid, author: { did: "did:plc:afc", handle: "afc.goalbot.dev" }, record: { text, createdAt: at }, indexedAt: at }, reason: null }; };
  if (mode === "felix") feedItems = [mk("felix52", "bafyfelix52", "GOAL! 52' — João Félix scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite", 2)];
  else if (mode === "phantom") feedItems = [mk("ron35", "bafyron35", "GOAL! 35' — Cristiano Ronaldo scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite", 5)];
  else if (mode === "dawsari") feedItems = [mk("daw30", "bafydaw30", "GOAL! 30' — Salem Al Dawsari scores for Al Hilal. Al Hilal 2–0 Al-Shabab. AFC Champions League Elite", 9)];
  else feedItems = [];
  bskyMode = mode;
}
function wireFetch(env) {
  globalThis.fetch = async (u, o) => {
    u = String(u);
    if (u.includes("fotmob.com")) {
      if (u.includes("matchDetails?matchId=6050103")) {
        const det = detMode === "ronWaad55" ? DETRON_WAAD55 : detMode === "ron32" ? DETRON32 : detMode === "ron36" ? DETRON36 : detMode === "full74" ? DETFULL74 : detMode === "full54" ? DETFULL54 : detMode === "p1" ? DETP1 : DETRON;
        return { ok: true, status: 200, json: async () => det };
      }
      if (u.includes("matchDetails?matchId=6050107")) return { ok: true, status: 200, json: async () => DETHILAL54 };
      if (u.includes("matchDetails?matchId=6050108")) return { ok: true, status: 200, json: async () => DETHILAL74 };
      if (u.includes("matchDetails?matchId=6050096")) return { ok: true, status: 200, json: async () => DETHILAL31 };
      if (u.includes("matches?date=")) return { ok: true, status: 200, json: async () => SADD_BUNDLE };
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (u.includes("site.api.espn.com")) {
      if (u.includes("/scoreboard")) {
        if (espnMode === "down") return { ok: false, status: 500, json: async () => { throw new Error("espn down"); } };
        return { ok: true, status: 200, json: async () => ({ events: [{ id: "401912584", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Al Nassr" } }, { homeAway: "away", team: { displayName: "Al Sadd" } }] }] }] }) };
      }
      if (u.includes("/summary")) return { ok: true, status: 200, json: async () => ({ header: { competitions: [{ details: espnDet(espnMode) }] } }) };
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (u.includes("api.buffer.com")) { try { const b = JSON.parse(o?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {} return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "buf-test-1", status: "sent" } } } }) }; }
    if (u.includes("public.api.bsky.app")) {
      if (u.includes("afc.goalbot.dev")) return { ok: true, status: 200, json: async () => bsky(feedItems) };
      return { ok: true, status: 200, json: async () => ({ feed: [] }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
}
const whats = (l) => l.map((e) => e.what);
const findLine = (l, what) => l.find((e) => e.what === what);
const FELIX_SC = () => parseScore("GOAL! 52' — João Félix scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite");
const WAAD_SC = () => parseScore("GOAL! 22' — Mohammed Waad scores for Al-Sadd. Al Nassr FC 1–1 Al-Sadd. AFC Champions League Elite");
const PHANTOM_SC = () => parseScore("GOAL! 35' — Cristiano Ronaldo scores for Al Nassr FC. Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite");

// ---------- F1-F6: verifyFeedGoal directly ----------
{
  detMode = "ronWaad55"; espnMode = "felix52";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  const v = await verifyFeedGoal(env, FELIX_SC(), 52, "Al Nassr", "afc.goalbot.dev");
  check("F1 ESPN lifts a FotMob-unlisted goal to C4-espn-minute-team", v.v === "confirmed" && v.why === "C4-espn-minute-team", JSON.stringify(v));
}
{
  detMode = "ronWaad55"; espnMode = "felix53";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  const v = await verifyFeedGoal(env, FELIX_SC(), 52, "Al Nassr", "afc.goalbot.dev");
  check("F2 ESPN confirms with a +-1 minute tolerance (53' list vs 52' claim)", v.v === "confirmed" && v.why === "C4-espn-minute-team", JSON.stringify(v));
}
{
  detMode = "ronWaad55"; espnMode = "wrongteam";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  const v = await verifyFeedGoal(env, FELIX_SC(), 52, "Al Nassr", "afc.goalbot.dev");
  check("F3 ESPN listing the WRONG team does NOT confirm (still U3-settle)", v.v === "unknown" && v.why === "U3-settle", JSON.stringify(v));
}
{
  detMode = "ronWaad55"; espnMode = "down";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  const v = await verifyFeedGoal(env, FELIX_SC(), 52, "Al Nassr", "afc.goalbot.dev");
  check("F4 ESPN down / 500 -> hold (U3-settle), never post unverified, never drop", v.v === "unknown" && v.why === "U3-settle", JSON.stringify(v));
}
{
  detMode = "p1"; espnMode = "felix52";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  const v = await verifyFeedGoal(env, FELIX_SC(), 52, "Al Nassr", "afc.goalbot.dev");
  check("F5 FotMob contradiction (P1) still beats ESPN (never overrides P1/P2)", v.v === "contradicted" && v.why === "P1-arithmetic", JSON.stringify(v));
}
{
  detMode = "ronWaad55"; espnMode = "felix52";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  const sc = { home: "Al Nassr FC", away: "Al-Sadd", hs: "2", as: "1", league: "Club Friendly" };
  const v = await verifyFeedGoal(env, sc, 52, "Al Nassr", "afc.goalbot.dev");
  check("F6 No-ESPN league (friendly) -> hold (U3-settle), ESPN never consulted", v.v === "unknown" && v.why === "U3-settle", JSON.stringify(v));
}

// ---------- F7/F8: hold deadline ----------
{
  detMode = "ronWaad55"; espnMode = "unlisted";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  setFeedItems("felix");
  await env.STATE.put("last:afc.goalbot.dev", iso(60)); // pre-seed the HWM: without it run 1 just records the mark and posts nothing (first-run branch)
  await runFeed(env); // run 1: holds the Felix goal (FotMob + ESPN both unlisted)
  const holdKeys = [...env._store.keys()].filter((k) => k.startsWith("hold:"));
  check("F7 setup: one hold key created by the first run", holdKeys.length === 1, holdKeys.join(","));
  await env._store.set(holdKeys[0], String(Date.now() - 26 * 60000)); // first seen 26 min ago
  const out2 = await runFeed(env); // run 2: past the 25-min deadline
  const lines = await readGuardLog();
  check("F7 hold deadline: 26-min hold -> explicit logged verify_drop_unconfirmed", whats(lines).includes("verify_drop_unconfirmed"), whats(lines).join(","));
  const drop = findLine(lines, "verify_drop_unconfirmed");
  check("F7 drop log carries held_min=26", drop && drop.issues.join(" ").includes("held_min=26"), JSON.stringify(drop));
  check("F7 dropped goal is NOT posted", !out2.some((e) => e.message && e.message.includes("فيليكس")), JSON.stringify(out2.map((e) => (e.message || "").slice(0, 60))));
  const out3 = await runFeed(env); // run 3: the drop consumed the item — no retry
  const lines3 = await readGuardLog();
  check("F7 dropped goal is not retried on the next tick", out3.length === 0 && !whats(lines3).includes("verify_hold_goal"), JSON.stringify(out3.map((e) => (e.message || "").slice(0, 60))) + " | " + whats(lines3).join(","));
}
{
  detMode = "ronWaad55"; espnMode = "unlisted";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  setFeedItems("felix");
  await env.STATE.put("last:afc.goalbot.dev", iso(60));
  await runFeed(env); // run 1: holds
  const holdKeys = [...env._store.keys()].filter((k) => k.startsWith("hold:"));
  await env._store.set(holdKeys[0], String(Date.now() - 10 * 60000)); // first seen 10 min ago
  const out2 = await runFeed(env); // run 2: still under the deadline
  const lines = await readGuardLog();
  const holds = lines.filter((e) => e.what === "verify_hold_goal");
  const hold = holds[holds.length - 1]; // the LAST hold line is run 2's (run 1's is held_min=0 — first sighting)
  check("F8 under the deadline (10 min) the goal is still held and retried", !!hold && hold.issues.join(" ").includes("held_min=10"), JSON.stringify(hold));
  check("F8 held goal is NOT posted", !out2.some((e) => e.message && e.message.includes("فيليكس")), JSON.stringify(out2.map((e) => (e.message || "").slice(0, 60))));
}

// ---------- F9-F11: mustCover lateness flags ----------
{
  detMode = "full74"; espnMode = "unlisted";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  await seedMcDay(env, 6050103, "afc.champions", "2026-11-24");
  posted.length = 0;
  const out = await mustCoverTick(env);
  const felix = out.find((e) => e.player === "João Félix");
  check("F9 late recovery posts the Felix goal at clock 74'", !!felix && felix.posted === true && posted.some((t) => t.includes("فيليكس")), JSON.stringify(out.map((e) => e.player + ":" + e.posted)) + " | " + JSON.stringify(posted.map((t) => t.slice(0, 40))));
  check("F9 late recovery flags lateness (late:true, lateMin:22)", felix && felix.late === true && felix.lateMin === 22, JSON.stringify(felix));
  const lines = await readGuardLog();
  const glp = lines.filter((e) => e.what === "goal_late_post");
  check("F9 goal_late_post logged with late_min=22", glp.some((e) => e.issues.join(" ").includes("late_min=22")), JSON.stringify(glp.map((e) => e.issues)));
}
{
  detMode = "full54"; espnMode = "unlisted";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  await seedMcDay(env, 6050107, "sau.1");
  posted.length = 0;
  const out = await mustCoverTick(env);
  const daw = out.find((e) => e.player === "Salem Al Dawsari");
  check("F10 fresh goal posts (clock 54', 2 min after the 52' goal)", !!daw && daw.posted === true && posted.some((t) => t.includes("الدوسري")), JSON.stringify(out.map((e) => e.player + ":" + e.posted)));
  check("F10 fresh goal carries NO late flag", daw && !("late" in daw), JSON.stringify(daw));
  const lines = await readGuardLog();
  const glp = lines.filter((e) => e.what === "goal_late_post");
  check("F10 no goal_late_post for the fresh 52' goal (only the stale 13'/22' ones)", !glp.some((e) => e.issues.join(" ").includes("min=52")), JSON.stringify(glp.map((e) => e.issues)));
}
{
  detMode = "full74"; espnMode = "unlisted";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  await seedMcDay(env, 6050108, "sau.1");
  // the 12' and 22' goals already posted (seed their match keys) — only Malcom 52' is new
  await env.STATE.put(mcGoalKey(6050108, NEV12, "Al Hilal", "Al Ittihad", 0), "x");
  await env.STATE.put(mcGoalKey(6050108, BEN22, "Al Hilal", "Al Ittihad", 1), "x");
  posted.length = 0;
  const out = await mustCoverTick(env);
  check("F11 end-to-end: only the Malcom goal posts (12'/22' already claimed)", out.length === 1 && out[0].player === "Malcom" && out[0].posted === true, JSON.stringify(out));
  check("F11 the late post carries late:true, lateMin:21", out[0] && out[0].late === true && out[0].lateMin === 21, JSON.stringify(out[0]));
}

// ---------- F12: feed-path late post ----------
{
  detMode = "hilal31"; espnMode = "unlisted";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  setFeedItems("dawsari");
  await env.STATE.put("last:afc.goalbot.dev", iso(60));
  // 2026-11-29 (Auxerre KO-order fix): seed the KO seal directly in raw KV
  // before the feed tick — in production the detector posted the KO at
  // kickoff, so the seal exists; this test never runs the detector. A
  // claimOnce seed would be invisible to the gate's claimHeld probe when
  // D1 is off (claimOnce writes the mock DO, claimHeld reads raw KV only).
  // Fixture: Al Hilal vs Al-Shabab, fmId 6050096; day = the feed item's
  // indexed day (today) + the day before (koSealedFor checks both).
  for (const d of [ymdOf(new Date()), ymdOf(new Date(Date.now() - 86400000))]) {
    await env.STATE.put(koFmKey(d, 6050096), "1", { expirationTtl: 6 * 3600 });
    await env.STATE.put(koSharedKey("Al Hilal", "Al-Shabab", d), "1", { expirationTtl: 6 * 3600 });
  }
  posted.length = 0;
  const out = await runFeed(env);
  check("F12 feed goal posts via Buffer (Dawsari 30', actor indexed 9 min ago)", posted.some((t) => t.includes("الدوسري")) && out.some((e) => e.message && e.message.includes("الدوسري")), JSON.stringify(out.map((e) => (e.message || "").slice(0, 60))) + " | posted: " + JSON.stringify(posted.map((t) => t.slice(0, 40))));
  const lines = await readGuardLog();
  const glp = lines.filter((e) => e.what === "goal_late_post");
  check("F12 feed late post logged (goal_late_post, age_min=9)", glp.some((e) => e.issues.join(" ").includes("age_min=9")), JSON.stringify(glp.map((e) => e.issues)));
}

// ---------- F14/F15: phantom held + Waad recovers fast ----------
{
  detMode = "ron36"; espnMode = "unlisted";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  setFeedItems("phantom");
  await env.STATE.put("last:afc.goalbot.dev", iso(60));
  const v = await verifyFeedGoal(env, PHANTOM_SC(), 35, "Al Nassr", "afc.goalbot.dev");
  check("F14 phantom still held (FotMob unlisted, ESPN unlisted -> U3-settle)", v.v === "unknown" && v.why === "U3-settle", JSON.stringify(v));
  const out = await runFeed(env);
  check("F14 phantom posts nothing (regression pin)", !out.some((e) => e.message && e.message.includes("رونالدو")), JSON.stringify(out.map((e) => (e.message || "").slice(0, 60))));
}
{
  detMode = "ron32"; espnMode = "unlisted";
  const env = makeEnv(BASE_ENV); wireFetch(env);
  const v = await verifyFeedGoal(env, WAAD_SC(), 22, "Al-Sadd", "afc.goalbot.dev");
  check("F15 Waad shape recovers FAST via ESPN (22' goal confirmed at clock 32')", v.v === "confirmed" && v.why === "C4-espn-minute-team", JSON.stringify(v));
}

console.log(`\n${n - fails}/${n} passed`);
if (fails) process.exit(1);
