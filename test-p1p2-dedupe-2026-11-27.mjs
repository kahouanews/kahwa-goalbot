// test-p1p2-dedupe-2026-11-27.mjs — G4 dedupe/claims (goalbot deep audit 2026-11-27)
// Checks FAIL on main adcdc252 and PASS with the fix. Run: node test-p1p2-dedupe-2026-11-27.mjs
//
// P2-18's regression (44'+45' same-scorer brace posts both) is covered by
// test-audit-e1-score-keys-2026-11-27.mjs (C2) — not duplicated here.
// New helpers (goalEvKey/koPostedKey/teamCanon/pruneClaimMem) do not exist on
// main, so they are read off the module object and guarded with typeof checks:
// a missing helper fails its check instead of failing the whole file's import.
// P2-27 is a source-level check (§E): the dead luk: write is deleted, so there
// is no behaviour to drive — the KO card posting after a lineup is the
// observed live behaviour, kept.
import * as W from "./worker.js";
import { readFileSync } from "node:fs";
const { run: runFeed, kickoffTick, manualFtTick, mcPublish, claimOnce, unclaim, claimMinKeys, evClaimTtl, koSharedKey, koFmKey, koKey, koCaption, resolve, tagify, sha16, evKey, mcGoalKey, postedGoalKey, feedGoalMark, mcGoalScore, guardFlush, guardLog, wrapState, teamKey, teamLookup, goalMin, fmMinStr, toArabic, TEAMS, TEAMS_EXTRA } = W;
const goalEvKey = W.goalEvKey, goalEvKeyOld = W.goalEvKeyOld, koPostedKey = W.koPostedKey, teamCanon = W.teamCanon, pruneClaimMem = W.pruneClaimMem;
const SRC = readFileSync(new URL("./worker.js", import.meta.url), "utf-8");

let pass = 0, fail = 0;
const chk = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS " + name); } else { fail++; console.log("FAIL " + name + (extra ? " " + extra : "")); } };

// ---------- harness 1: kickoff / manual (mock DO + wrapState, after test-p0-9-budget-ko-nba-2026-11-27.mjs) ----------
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
function makeEnv1(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}
// Two UCL fixtures, both kicked off 2 min ago (same KO time, distinct ids).
const FIX_A = { id: "704021", fmId: 6106001, home: "Real Madrid", away: "PSV Eindhoven", lg: "UEFA Champions League" };
const FIX_B = { id: "704023", fmId: 6106003, home: "FC Barcelona", away: "Inter", lg: "UEFA Champions League" };
const KO_ISO = new Date(Date.now() - 2 * 60000).toISOString();
const KO_DAY = KO_ISO.slice(0, 10).replace(/-/g, "");
const TODAY = new Date().toISOString().slice(0, 10);
const YMD = TODAY.replace(/-/g, "");
let fmMode = "live"; // "live" | "finished" — FotMob matchDetails variant for harness 1
const fmBundle1 = () => ({ leagues: [{ name: "UEFA Champions League", ccode: "INT", matches: [FIX_A, FIX_B].map((f) => ({ id: f.fmId, status: { started: true, finished: false, ongoing: true, utcTime: KO_ISO }, home: { name: f.home }, away: { name: f.away } })) }] });
const fmDetails1 = (mid) => {
  const f = mid === FIX_B.fmId ? FIX_B : FIX_A;
  const live = fmMode === "live";
  return { header: { status: { started: true, finished: !live, utcTime: KO_ISO, liveTime: live ? { short: "2'" } : null }, teams: [{ name: f.home, score: live ? 0 : 2 }, { name: f.away, score: live ? 0 : 1 }] }, content: { matchFacts: { events: { events: [] } } } };
};
const espnEvent1 = (f) => ({ id: f.id, date: KO_ISO, status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "2'" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: f.home } }, { homeAway: "away", team: { displayName: f.away } }] }] });
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
function installFetch1() {
  globalThis.fetch = async (url, _opts) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches?date=")) return jsonResp(fmBundle1());
    if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) { const mid = Number(new URL(u).searchParams.get("matchId")); return jsonResp(fmDetails1(mid)); }
    if (u.includes("site.api.espn.com/apis/site/v2/sports/soccer/") && u.includes("/scoreboard")) { const m = u.match(/\/soccer\/([^/]+)\/scoreboard/); return jsonResp({ leagues: [{ name: "UEFA Champions League" }], events: m && m[1] === "uefa.champions" ? [espnEvent1(FIX_A), espnEvent1(FIX_B)] : [] }); }
    if (u.includes("api.buffer.com")) return jsonResp({ data: { createPost: { post: { id: "buf-x", status: "sent" } } } }); // only hit when BUFFER_ON is set
    if (u.includes("example.invalid/make")) return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" }; // the make_failed leg
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => h.toLowerCase() === "content-type" ? "image/jpeg" : null }, arrayBuffer: async () => JPEG, json: async () => ({}) };
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
}
const koClaimKeys1 = async (env, fix) => {
  const ev = { home: fix.home, away: fix.away, lgName: fix.lg };
  const ar = tagify(await resolve(koCaption(ev, "دوري أبطال أوروبا"), env));
  return { evK: "ev:" + (await sha16(evKey("ko", ar))), shared: koSharedKey(fix.home, fix.away, KO_DAY), fm: koFmKey(KO_DAY, fix.fmId), fire: "ko:fire:" + KO_DAY + ":" + fix.id };
};

// ---------- §F P2-28: var/pen join the 6h claim set ----------
console.log("== F. P2-28 evClaimTtl ==");
chk("F1 evClaimTtl('var') === 6h", evClaimTtl("var") === 21600, String(evClaimTtl("var")));
chk("F2 evClaimTtl('pen') === 6h", evClaimTtl("pen") === 21600, String(evClaimTtl("pen")));
chk("F3 keepers: goal 48h (Pass A 2026-11-29), ht/ft/red stay 6h", evClaimTtl("goal") === 172800 && evClaimTtl("ht") === 21600 && evClaimTtl("ft") === 21600 && evClaimTtl("red") === 21600);
chk("F4 ko stays 30 min (covered by the 6h ko:shared: key)", evClaimTtl("ko") === 1800, String(evClaimTtl("ko")));

// ---------- §G P2-29: one club, one key (teamCanon) ----------
console.log("== G. P2-29 teamCanon ==");
chk("G1 koSharedKey('FSV Mainz 05') === koSharedKey('Mainz')", koSharedKey("FSV Mainz 05", "Borussia Dortmund", "20261127") === koSharedKey("Mainz", "Borussia Dortmund", "20261127"), koSharedKey("FSV Mainz 05", "Borussia Dortmund", "20261127") + " vs " + koSharedKey("Mainz", "Borussia Dortmund", "20261127"));
chk("G2 mcGoalKey('FSV Mainz 05') === mcGoalKey('Mainz')", mcGoalKey(6106001, { timeStr: "32", time: 32, isHome: true, player: { name: "A. Player" } }, "FSV Mainz 05", "Borussia Dortmund", null) === mcGoalKey(6106001, { timeStr: "32", time: 32, isHome: true, player: { name: "A. Player" } }, "Mainz", "Borussia Dortmund", null));
chk("G3 postedGoalKey('FSV Mainz 05') === postedGoalKey('Mainz')", postedGoalKey("FSV Mainz 05", "A. Player") === postedGoalKey("Mainz", "A. Player"));
{
  // No-collision scan over the whole dictionary: no two DIFFERENT Arabic values
  // may collapse to one canonical key (that would merge two different clubs).
  // teamCanon does not exist on main: the fallback maps each name to itself,
  // so every G4–G7 check also requires the helper to exist (otherwise they
  // would pass vacuously on main).
  const hasTeamCanon = typeof teamCanon === "function";
  const canon = (n) => (hasTeamCanon ? teamCanon(n) : "§no-teamCanon:" + n);
  const names = [...new Set([...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)])];
  const byCanon = new Map();
  for (const n of names) { const c = canon(n); if (!byCanon.has(c)) byCanon.set(c, []); byCanon.get(c).push(n); }
  const collisions = [];
  for (const [c, ns] of byCanon) { const ars = [...new Set(ns.map((n) => teamLookup(n)))]; if (ars.length > 1) collisions.push([c, ns, ars]); }
  const mainzGroup = byCanon.get(canon("Mainz")) || [];
  chk("G4 no-collision scan: 0 canon groups merge different Arabic values", hasTeamCanon && collisions.length === 0, JSON.stringify(collisions.slice(0, 3)));
  chk("G5 scan is not vacuous: the Mainz alias group has 3 Latin spellings, one Arabic", hasTeamCanon && mainzGroup.length >= 3 && new Set(mainzGroup.map((n) => teamLookup(n))).size === 1, JSON.stringify(mainzGroup));
  chk("G6 Al Nasr (no dict entry, Latin fallback) != Al Nassr (النصر)", hasTeamCanon && canon("Al Nasr") !== canon("Al Nassr"), canon("Al Nasr") + " vs " + canon("Al Nassr"));
  chk("G7 Al Wahda != Al Wehda (both Latin fallbacks, still distinct)", hasTeamCanon && canon("Al Wahda") !== canon("Al Wehda"), canon("Al Wahda") + " vs " + canon("Al Wehda"));
}

// ---------- §E P2-27: the dead luk: write is deleted (decision: DELETE, do not wire a skip) ----------
// No Momo decision to skip the KO card after a lineup exists is in the audit
// record, and wiring a skip would newly SUPPRESS posts. The KO card posting
// after a lineup is the observed live behaviour, kept. The key-builder luKey
// stays (export + KVB_CRIT regex reference it); only the write + its
// misleading comment go.
console.log("== E. P2-27 luk: dead write ==");
chk("E1 no luk: write remains in worker.js", !SRC.includes("luKey(ro[0].team"), "luKey(ro[0].team still present");
chk("E2 the misleading '// -> its kickoff card is skipped' comment is gone (the P2-27 note quotes it, the code comment is deleted)", !SRC.includes("// -> its kickoff card is skipped"));
chk("E3 luKey definition is kept (key-builder, export + KVB_CRIT still reference it)", SRC.includes("const luKey =") || SRC.includes("function luKey"));

// ---------- §J3 P2-32 (1): the KV-fallback read-then-write race is documented, DO tried first ----------
console.log("== J3. P2-32 (1) race documented ==");
chk("J3a claimOnce documents the read-then-write race + the fail-open acceptance", SRC.includes("read-then-write (get, then put)") && SRC.includes("ACCEPTED as the price of fail-open"));
{
  // Scope the order check to the claimOnce body: the DO kc_claim attempt must
  // precede the raw-KV read-then-write fallback.
  const start = SRC.indexOf("async function claimOnce");
  const body = start === -1 ? "" : SRC.slice(start, SRC.indexOf("\nasync function ", start + 10) === -1 ? start + 6000 : SRC.indexOf("\nasync function ", start + 10));
  chk("J3b claimOnce tries the DO claim before the raw-KV fallback", body.indexOf("kc_claim") !== -1 && body.indexOf("kc_claim") < body.indexOf("raw.put"), "kc_claim@" + body.indexOf("kc_claim") + " raw.put@" + body.indexOf("raw.put"));
}

// ---------- §B P1-19: every kickoffTick failure releases the four KO claims ----------
// All chain legs off + MAKE_WEBHOOK 500 -> koPublish returns {via:"make_failed"}.
// (Probed directly on the worker: the make_failed leg is real.)
console.log("== B. P1-19 kickoffTick release on every failure ==");
installFetch1();
{
  const env = makeEnv1(); // no BUFFER/ZERNIO env -> falls through to Make -> 500
  await env.STATE.put(koKey({ id: FIX_A.id, date: KO_ISO }), "pre"); // the pre -> in flip
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === FIX_A.id);
  chk("B1 kickoffTick make_failed: entry is skip:\"make_failed\", NOT posted:true", !!entry && entry.skip === "make_failed" && !entry.posted, JSON.stringify(entry));
  const keys = await koClaimKeys1(env, FIX_A);
  const held = [];
  for (const [name, k] of Object.entries(keys)) { const v = await env.STATE.get(k); if (v !== null && v !== undefined) held.push(name + "=" + k); }
  chk("B2 kickoffTick make_failed: all four KO claims released (ev/shared/fm/fire)", held.length === 0, "still held: " + held.join(", "));
  const out2 = await kickoffTick(env);
  const entry2 = out2.find((x) => x && String(x.id) === FIX_A.id);
  chk("B3 kickoffTick make_failed: second tick re-fires with skip:\"make_failed\" (retry possible)", !!entry2 && entry2.skip === "make_failed" && !entry2.posted, JSON.stringify(entry2));
}

// ---------- §C P1-20: manual entries resolve the FotMob id and claim canonical keys ----------
console.log("== C. P1-20 manualFtTick canonical keys ==");
const manualEntry = (kind, extra = {}) => ({ key: "rm-psv-" + kind, kind, round: "F", home: "Real Madrid", away: "PSV Eindhoven", date: TODAY, comp: "UEFA Champions League", ...extra });
{
  // M1: manual FT for a FINISHED fixture — posts, and claims ev:ft:fm<id>.
  fmMode = "finished";
  const env = makeEnv1({ BUFFER_ON: "true", BUFFER_KEY: "test" });
  await env.STATE.put("manual:ft", JSON.stringify([manualEntry("ft", { key: "rm-psv-ft", hs: 2, as: 1, status: "FT" })]));
  const out = await manualFtTick(env);
  const e0 = out && out[0];
  chk("M1 manual FT (finished, fm 6106001): posted", !!e0 && e0.posted === true, JSON.stringify(e0));
  chk("M1b manual FT claims the canonical ev:ft:fm6106001 key", (await env.STATE.get("ev:ft:fm6106001")) !== null, "ev:ft:fm6106001=" + String(await env.STATE.get("ev:ft:fm6106001")));
  // M2: the same fixture through the mustCover shape must now FAIL on that key.
  // (Deliberately a DIFFERENT final score, 3–1: the canonical key is
  // fmId-based and score-independent, while the caption-derived minute keys
  // would collide with M1's 2–1 post in this shared env and make M2 pass on
  // main for the wrong reason.)
  const ar2 = toArabic("🏁 FULLTIME. Real Madrid 3–1 PSV Eindhoven. UEFA Champions League", "manual", {});
  const m2 = await mcPublish(env, ar2, "ft", true, { id: "fm6106001", home: "Real Madrid", away: "PSV Eindhoven", lgName: "UEFA Champions League" }, "mcft:6106001", false, null);
  chk("M2 mustCover-shape FT for the same fixture returns false (canonical key held)", m2 === false, "mcPublish returned " + JSON.stringify(m2));
}
{
  // M3: manual KO for a LIVE fixture — posts, and claims ko:shared: + ko:fm:.
  fmMode = "live";
  const env = makeEnv1({ BUFFER_ON: "true", BUFFER_KEY: "test" });
  await env.STATE.put("manual:ft", JSON.stringify([manualEntry("ko", { key: "rm-psv-ko" })]));
  const out = await manualFtTick(env);
  const e0 = out && out[0];
  chk("M3 manual KO (live, fm 6106001): posted", !!e0 && e0.posted === true, JSON.stringify(e0));
  chk("M3b manual KO claims ko:shared: (team pair, fixture day)", (await env.STATE.get(koSharedKey("Real Madrid", "PSV Eindhoven", YMD))) !== null, koSharedKey("Real Madrid", "PSV Eindhoven", YMD));
  chk("M3c manual KO claims ko:fm: (FotMob id, fixture day)", (await env.STATE.get(koFmKey(YMD, 6106001))) !== null, koFmKey(YMD, 6106001));
}
{
  // M4: manual goal for a LIVE fixture — posts, and claims ev:goal:fm<id>:<score>
  // (1-0 here — 2026-11-29 audit Pass A, E2: the score key, not the minute key).
  fmMode = "live";
  const env = makeEnv1({ BUFFER_ON: "true", BUFFER_KEY: "test" });
  await env.STATE.put("manual:ft", JSON.stringify([manualEntry("goal", { key: "rm-psv-g32", hs: 1, as: 0, min: 32, player: "A. Player", team: "Real Madrid" })]));
  const out = await manualFtTick(env);
  const e0 = out && out[0];
  chk("M4 manual goal 32' (live, fm 6106001): posted", !!e0 && e0.posted === true, JSON.stringify(e0));
  const gk = goalEvKey ? goalEvKey(6106001, "1-0") : "ev:goal:fm6106001:1-0";
  chk("M4b manual goal claims the canonical ev:goal:fm6106001:1-0 key", (await env.STATE.get(gk)) !== null, gk + "=" + String(await env.STATE.get(gk)));
}

// ---------- §D P2-1: the separate ko:posted: marker ----------
console.log("== D. P2-1 ko:posted: marker ==");
{
  const env = makeEnv1({ BUFFER_ON: "true", BUFFER_KEY: "test" });
  await env.STATE.put(koKey({ id: FIX_A.id, date: KO_ISO }), "pre");
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === FIX_A.id);
  chk("D1 kickoffTick Buffer success: entry posted:true", !!entry && entry.posted === true, JSON.stringify(entry));
  const mk = koPostedKey ? koPostedKey(KO_DAY, FIX_A.id) : "ko:posted:" + KO_DAY + ":" + FIX_A.id;
  chk("D1b ko:posted: marker written on a verified post", !!koPostedKey && (await env.STATE.get(mk)) !== null, mk + "=" + String(await env.STATE.get(mk)));
}
{
  // D2: state "in" + marker pre-seeded -> the second tick must NOT re-fire.
  // (On main the rescue re-fires and posts AGAIN: no marker check, and this
  // fresh env's DO store holds none of D1's claims.)
  const env = makeEnv1({ BUFFER_ON: "true", BUFFER_KEY: "test" });
  await env.STATE.put(koKey({ id: FIX_A.id, date: KO_ISO }), "in");
  const mk = koPostedKey ? koPostedKey(KO_DAY, FIX_A.id) : "ko:posted:" + KO_DAY + ":" + FIX_A.id;
  await env.STATE.put(mk, "1");
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === FIX_A.id);
  chk("D2 second tick with ko:posted: marker: skip:\"already_posted\", no re-fire", !!entry && entry.skip === "already_posted" && !entry.posted, JSON.stringify(entry));
}
{
  // D3: rescue KEEP — state "in", NO marker, KO 2 min old -> rescue_no_ko fires.
  // Passes on main too (the rescue path is unchanged); it pins that the marker
  // check does not swallow the rescue.
  const env = makeEnv1({ BUFFER_ON: "true", BUFFER_KEY: "test" });
  await env.STATE.put(koKey({ id: FIX_B.id, date: KO_ISO }), "in");
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === FIX_B.id);
  chk("D3 rescue KEEP: state \"in\", no marker, fresh KO -> fires with why:\"rescue_no_ko\"", !!entry && entry.posted === true && entry.why === "rescue_no_ko", JSON.stringify(entry));
}

// ---------- harness 2: feed (Map KV, after test-truth-feed-gate-2026-11-26.mjs) ----------
const ymd2 = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const det2 = (status, teams, events) => ({ header: { status, teams }, content: { matchFacts: { events: { events: events || [] } } } });
const LIVE_GOAL_DET2 = det2(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "32'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }],
  [{ type: "Goal", time: 32, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "A. Player" } }]
);
const LIVE_GOAL2_DET2 = det2(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "45'", long: "", maxTime: 90 } },
  [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }],
  [{ type: "Goal", time: 45, overloadTime: 0, isHome: true, homeScore: 0, awayScore: 0, player: { name: "E. Player" } }]
);
const FINISHED_11_DET2 = det2(
  { cancelled: false, started: true, finished: true },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  []
);
const FINISHED_MCA_DET2 = det2(
  { cancelled: false, started: true, finished: true },
  [{ name: "MC Alger", score: 2 }, { name: "JS Kabylie", score: 0 }],
  []
);
const ALG_BUNDLE2 = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
  { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  { id: 5989901, home: { name: "USM Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  { id: 5989902, home: { name: "ES Setif" }, away: { name: "US Biskra" }, status: { started: true, finished: false } },
] }] };
function makeEnv2(vars = {}) {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV2 = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };
const readGuardLog2 = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const iso2 = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const posted2 = []; // captured Buffer post texts, in order
let feedPosts2 = []; // Bluesky posts for the algeria actor this scenario
let detailsMode2 = "livegoal"; // livegoal | livegoal2 | finished11 | finishedmca | outage
function bskyFeed2(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
function installFetch2() {
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("fotmob.com") && detailsMode2 === "outage") throw new Error("fotmob down");
    if (u.includes("matchDetails?matchId=")) {
      const d = detailsMode2 === "livegoal" ? LIVE_GOAL_DET2 : detailsMode2 === "livegoal2" ? LIVE_GOAL2_DET2 : detailsMode2 === "finished11" ? FINISHED_11_DET2 : detailsMode2 === "finishedmca" ? FINISHED_MCA_DET2 : LIVE_GOAL_DET2;
      return { ok: true, json: async () => d };
    }
    if (u.includes("matches?date=")) return { ok: true, json: async () => ALG_BUNDLE2 };
    if (u.includes("api.buffer.com")) {
      try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted2.push(t); } catch {}
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
    }
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
    if (u.includes("public.api.bsky.app")) {
      if (u.includes("algeria.goalbot.dev")) return { ok: true, json: async () => bskyFeed2(feedPosts2) };
      return { ok: true, json: async () => ({ feed: [] }) };
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
}
const GOAL10 = "GOAL! 32' — A. Player scores for CR Belouizdad. CR Belouizdad 1–0 CS Constantine. Ligue 1";
const GOAL45 = "GOAL! 45' — E. Player scores for MC Alger. MC Alger 1–0 JS Kabylie. Ligue 1";
const FT11 = "🏁 FULLTIME — CR Belouizdad 1–1 CS Constantine. Ligue 1";
const FT_MCA = "🏁 FULLTIME — MC Alger 2–0 JS Kabylie. Ligue 1";

// ---------- §A P1-18: the canonical goal key both paths share ----------
console.log("== A. P1-18 canonical goal key ==");
chk("A1a goalEvKey takes the post-goal score (Pass A: score key, not minute) + goalEvKeyOld keeps the minute form", !!goalEvKey && goalEvKey(6106001, "1-0") === "ev:goal:fm6106001:1-0" && !!goalEvKeyOld && goalEvKeyOld(6106001, "90+4") === "ev:goal:fm6106001:94" && goalEvKeyOld(6106001, 94) === "ev:goal:fm6106001:94", typeof goalEvKeyOld === "function" ? goalEvKeyOld(6106001, "90+4") : "goalEvKeyOld undefined on main");
chk("A1b goalEvKey('44') === 'ev:goal:fm6106001:44'", !!goalEvKey && goalEvKey(6106001, "44") === "ev:goal:fm6106001:44");
chk("A3a feed path claims goalEvKey(goalMid, goalVMin || goalGt.min)", SRC.includes("goalEvKey(goalMid, goalVMin || goalGt.min)"));
chk("A3b mcPublish claims goalEvKey(fmId, goalMinStr)", SRC.includes("goalEvKey(fmId, goalMinStr)"));
installFetch2();
{
  // A2-pre-claimed FIRST (before the control): the canonical key is pre-held,
  // so the feed goal must dup and not post. On main the key is never checked,
  // so the goal posts — the check fails there, as designed.
  // (The control uses a DIFFERENT fixture, so CLAIM_MEM cannot collide.)
  detailsMode2 = "livegoal";
  feedPosts2 = [{ uri: "a2p", at: iso2(5), text: GOAL10 }];
  const env = makeEnv2(BASE_ENV2);
  await env.STATE.put("last:algeria.goalbot.dev", iso2(10));
  const ck = goalEvKey ? goalEvKey(5989893, "32") : "ev:goal:fm5989893:32";
  await claimOnce(env, ck, 6 * 3600, "feed");
  const mark0 = posted2.length;
  await runFeed(env, false);
  chk("A2 pre-claimed canonical goal key: feed goal does NOT post (dup_event)", posted2.length === mark0, "posted: " + JSON.stringify(posted2.slice(mark0).map((t) => t.slice(0, 60))));
  await readGuardLog2(); // drain (dup_event lines) so later guard reads stay clean
}
{
  // A2-control: a different fixture's real goal posts on BOTH branch and main.
  // 2026-12-08 (Q-071 KO-gate fix): the 29 Nov Auxerre KO-order gate holds
  // goal/ft posts until the KO is sealed — seed the seal live code reads
  // (koFmKey, the KO claim key a posted KO card holds) for this fixture.
  detailsMode2 = "livegoal2";
  feedPosts2 = [{ uri: "a2c", at: iso2(5), text: GOAL45 }];
  const env = makeEnv2(BASE_ENV2);
  await env.STATE.put("last:algeria.goalbot.dev", iso2(10));
  await env.STATE.put(koFmKey(ymd2(new Date()), 5989900), "1"); // MC Alger–JS Kabylie KO sealed
  const mark0 = posted2.length;
  await runFeed(env, false);
  chk("A2b control: a real goal on another fixture still posts", posted2.length - mark0 === 1, JSON.stringify(posted2.slice(mark0).map((t) => t.slice(0, 60))));
  await readGuardLog2(); // drain
}

// ---------- §I P2-31: htMid/ftMid-null HT/FT posts are logged at guard level ----------
console.log("== I. P2-31 text-key-only HT/FT logging ==");
chk("I2a the _text_key_only guard log exists at all three confirmed-post sites", (SRC.match(/_text_key_only/g) || []).length >= 3, String((SRC.match(/_text_key_only/g) || []).length) + " occurrences");
chk("I2b the log fires only when htMid/ftMid is null", SRC.includes("!htMid") && SRC.includes("!ftMid"));
{
  // I1: FT during a FotMob outage posts text-only (the fail-open) — and the
  // branch logs ft_text_key_only. On main it posts with no log.
  // 2026-12-08 (Q-071 KO-gate fix): the outage leaves ftMid unresolvable, so
  // the seal must come from the team-pair key — seed koSharedKey for
  // CR Belouizdad–CS Constantine (the key a posted KO card claims).
  detailsMode2 = "outage";
  feedPosts2 = [{ uri: "i1", at: iso2(5), text: FT11 }];
  const env = makeEnv2(BASE_ENV2);
  await env.STATE.put("last:algeria.goalbot.dev", iso2(10));
  await env.STATE.put(koSharedKey("CR Belouizdad", "CS Constantine", ymd2(new Date())), "1");
  const mark0 = posted2.length;
  await runFeed(env, false);
  chk("I1a FT during FotMob outage: posts (the fail-open, text-only)", posted2.length - mark0 === 1, JSON.stringify(posted2.slice(mark0).map((t) => t.slice(0, 60))));
  const g1 = await readGuardLog2();
  chk("I1b guard log records ft_text_key_only for the outage FT", g1.some((x) => x.what === "ft_text_key_only"), JSON.stringify(g1.map((x) => x.what).slice(-6)));
}
{
  // I3: a CONFIRMED FT (finished, fmId known) posts and logs NOTHING — the
  // negative control. A different fixture from I1, so the text keys cannot collide.
  detailsMode2 = "finishedmca";
  feedPosts2 = [{ uri: "i3", at: iso2(5), text: FT_MCA }];
  const env = makeEnv2(BASE_ENV2);
  await env.STATE.put("last:algeria.goalbot.dev", iso2(10));
  await env.STATE.put(koFmKey(ymd2(new Date()), 5989900), "1"); // MC Alger–JS Kabylie KO sealed (Q-071)
  const mark0 = posted2.length;
  await runFeed(env, false); // BL-04D E10 Q3: scorer_defer first tick
  await runFeed(env, false); // next tick posts
  chk("I3a confirmed FT (finished, fmId known): posts (after one scorer_defer tick)", posted2.length - mark0 === 1, JSON.stringify(posted2.slice(mark0).map((t) => t.slice(0, 60))));
  const g3 = await readGuardLog2();
  chk("I3b guard log has NO ft_text_key_only for the confirmed FT", !g3.some((x) => x.what === "ft_text_key_only"), JSON.stringify(g3.map((x) => x.what).slice(-6)));
}

// ---------- §H P2-30: feedGoalMark carries the pre-goal score for unnamed goals ----------
console.log("== H. P2-30 feedGoalMark pre-goal score ==");
function makeEnvH() {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  return { STATE, _store: store };
}
{
  const env = makeEnvH();
  const sc = { home: "Real Madrid", away: "PSV Eindhoven" };
  const want = mcGoalKey(6106001, { timeStr: "32", time: 32, isHome: true, player: { name: "" }, homeScore: 0, awayScore: 0 }, "Real Madrid", "PSV Eindhoven", null);
  const got = await feedGoalMark(env, 6106001, sc, { p: "", team: "Real Madrid", min: "32" }, "1-0");
  chk("H1 unnamed home goal, post-goal 1-0: feed marker is u0-0, identical to mustCover's", got === want && got.endsWith(":u0-0"), "got=" + got + " want=" + want);
  const want2 = mcGoalKey(6106001, { timeStr: "32", time: 32, isHome: false, player: { name: "" }, homeScore: 1, awayScore: 0 }, "Real Madrid", "PSV Eindhoven", null);
  const got2 = await feedGoalMark(env, 6106001, sc, { p: "", team: "PSV Eindhoven", min: "32" }, "1-1");
  chk("H2 unnamed away goal, post-goal 1-1: feed marker is u1-0, identical to mustCover's", got2 === want2 && got2.endsWith(":u1-0"), "got=" + got2 + " want=" + want2);
  const got3 = await feedGoalMark(env, 6106001, sc, { p: "", team: "Real Madrid", min: "32" }, "bogus");
  chk("H3 malformed post-goal score: fails open to today's '?'", got3.endsWith(":?"), "got=" + got3);
  const want4 = mcGoalKey(6106001, { timeStr: "32", time: 32, isHome: true, player: { name: "A. Player" } }, "Real Madrid", "PSV Eindhoven", null);
  const got4 = await feedGoalMark(env, 6106001, sc, { p: "A. Player", team: "Real Madrid", min: "32" }, "1-0");
  chk("H4 named goal: the score param does not disturb the scorer key", got4 === want4, "got=" + got4 + " want=" + want4);
}

// ---------- §J1/J2 P2-32: prune only expired CLAIM_MEM; unclaim always deletes the raw-KV copy ----------
console.log("== J. P2-32 claim races ==");
{
  // Throwing STATE env: DO + KV both down -> claimOnce falls to isolate memory.
  const throwingEnv = { STATE: { get: async () => { throw new Error("down"); }, put: async () => { throw new Error("down"); }, delete: async () => { throw new Error("down"); } }, KV_BUDGET: "false" };
  const c1 = await claimOnce(throwingEnv, "j32-exp", 0); // ttl 0 -> expired immediately
  const c2 = await claimOnce(throwingEnv, "j32-live", 3600);
  chk("J1a memory-path claims succeed when DO+KV are down (fail-open)", c1 === true && c2 === true, "c1=" + c1 + " c2=" + c2);
  if (typeof pruneClaimMem === "function") {
    pruneClaimMem();
    chk("J1b pruneClaimMem removes the expired claim (re-claimable)", (await claimOnce(throwingEnv, "j32-exp", 3600)) === true);
    chk("J1c pruneClaimMem KEEPS the live claim (still blocks)", (await claimOnce(throwingEnv, "j32-live", 3600)) === false);
  } else {
    chk("J1b/c pruneClaimMem exists (branch)", false, "pruneClaimMem is undefined on main");
  }
  chk("J1d the old 'if (CLAIM_MEM.size > 5000) CLAIM_MEM.clear();' statement is gone (the pruneClaimMem comment mentions it, the call is deleted)", !SRC.includes("if (CLAIM_MEM.size > 5000) CLAIM_MEM.clear();"));
}
{
  const env = makeEnv1();
  await env._store.set("j32-raw", "1"); // pre-seed the raw-KV copy
  await unclaim(env, "j32-raw");
  chk("J2 unclaim deletes the raw-KV copy (not only the DO copy)", !env._store.has("j32-raw"), "store still has j32-raw");
}

console.log(`\ntest-p1p2-dedupe-2026-11-27: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
