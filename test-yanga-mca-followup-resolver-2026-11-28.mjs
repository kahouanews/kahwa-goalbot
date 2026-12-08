// test-yanga-mca-followup-resolver-2026-11-28.mjs — Yanga–MCA follow-up wave 2, Opus Fix 6
// (Opus independent verdict, Jenny-verified 28 Nov 2026).
//
// The incident: the detector resolved the same fixture two ways in one
// iteration — fixtureTruth league-scoped (lgKey: L.k) while detFm was
// team-only (""), and verifyFeedKo had NO lgKey parameter at all, so the
// feed path always resolved via feedLeagueKey(name) — which (before Q-003)
// could not map CAF or UCL names (returned "") and silently fell back to
// team-only. Since Q-003 (2026-12-07) feedLeagueKey maps CAF Champions
// League -> caf.champions (worker.js:1646) and UEFA Champions League ->
// uefa.champions, so the feed path is league-scoped even without an
// explicit lgKey; the B1 premise below changed with it.
// live to the detector at 13:30:40 and postponed-late to the feed at
// 13:32:38, and nothing recorded could tell whether those were two fixtures
// or two snapshots.
//
// Fix 6 (P2): one resolver, one logged fmId —
//  (a) verifyFeedKo takes an lgKey and forwards it to fixtureTruth; the
//      run__0 call site passes feedLeagueKey explicitly, and lineupKoWatch
//      passes the record's canonical rec.lg (caf.champions) instead of a
//      name-derived guess.
//  (b) every KO decision log carries the resolved FotMob id: ko_posted,
//      dup_event (detector) and ko_status_drop / ko_status_fail (feed).
// detFm stays team-only ON PURPOSE (its comment documents why: the shared-KO
// dedupe key must match the feed's claim, and FotMob's UCL league name is
// bare "Champions League") — this fix does not touch it.
//
// Harness: ko-logging test's makeDo + wrapState env + ESPN/FotMob/Buffer/
// Cloudinary stubs. Run: node test-yanga-mca-followup-resolver-2026-11-28.mjs
// (exit 1 on any FAIL)
import {
  verifyFeedKo, kickoffTick, koKey, koHeldKey, mcWrite, lineupKoWatch,
  isBlocked, kvFlush, guardFlush, wrapState,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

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
function makeEnv(vars = {}, initial = {}) {
  const store = new Map(Object.entries(initial));
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return v; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", MAKE_WEBHOOK: "https://example.invalid/make", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  const env = wrapState(raw);
  env._doStore = _st; // wrapState drops _doStore: keep the DO stub map reachable for store-level assertions (batched writes land here after kvFlush)
  return env;
}
async function guardLines(env) {
  await guardFlush(env);
  const v = await env.STATE.get("guard:log");
  return v ? JSON.parse(v) : [];
}

const YANGA = "Young Africans", MCA = "MC Alger";
const ESPN_ID = "401932181", FM_ID = 6530901, DECOY_ID = 9999999;
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

// Twin fixtures: the SAME teams in two leagues. The decoy league sorts
// FIRST in the bundle, so a team-only lookup resolves the decoy.
// twinBundle=false serves the single CAF league only (the kickoffTick
// scenario: detFm is team-only by design, so twins would resolve the decoy
// there too — that is the documented detFm behaviour, not this fix).
let twinBundle = true;
let bundleKoMs = Date.now();
let decoyReason = null; // null = live; {longKey:"postponed"} = reason-postponed
let cafReason = null; // same, for the CAF fixture itself
const fmBundleFor = (koMs) => {
  const caf = { name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [
    { id: FM_ID, home: { name: YANGA }, away: { name: MCA }, status: { utcTime: new Date(koMs).toISOString(), started: true, ongoing: true, finished: false } },
  ] };
  if (!twinBundle) return { leagues: [caf] };
  return {
    leagues: [
      { name: "Ligue 1", ccode: "ALG", primaryId: 99, matches: [
        { id: DECOY_ID, home: { name: YANGA }, away: { name: MCA }, status: { utcTime: new Date(koMs).toISOString(), started: true, ongoing: true, finished: false } },
      ] },
      caf,
    ],
  };
};
const fmDetailsFor = (id, koMs) => {
  const base = { header: { teams: [{ name: YANGA, score: 0 }, { name: MCA, score: 0 }], status: { started: true, finished: false, utcTime: new Date(koMs).toISOString() } } };
  if (id === DECOY_ID && decoyReason) base.header.status.reason = decoyReason;
  if (id === FM_ID && cafReason) base.header.status.reason = cafReason;
  return base;
};
let espnCafEvents = [];
const espnEv = (e) => ({
  id: e.id, date: new Date(e.koMs).toISOString(),
  status: { type: { state: e.st, name: e.st === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED", detail: e.detail || "" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
});
const posted = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/scoreboard/);
    const lg = m ? m[1] : "";
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: lg === "caf.champions" ? "CAF Champions League" : lg }], events: lg === "caf.champions" ? espnCafEvents.map(espnEv) : [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => fmBundleFor(bundleKoMs) };
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = Number(u.match(/matchId=(\d+)/)?.[1]);
    if (id !== FM_ID && id !== DECOY_ID) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => fmDetailsFor(id, bundleKoMs) };
  }
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
};

const SC = { home: YANGA, away: MCA, league: "CAF Champions League" };

// ---------- (1) verifyFeedKo: lgKey is forwarded to fixtureTruth ----------
// 2026-12-08 (Q-071 fix round): feedLeagueKey("CAF Champions League") is
// now "caf.champions" (Q-003, worker.js:1646), so even the no-lgKey call
// resolves league-scoped via the feedLeagueKey fallback and hits the REAL
// CAF fixture (6530901) — the old team-only/decoy premise is gone. B2
// still pins the explicit-lgKey path.
{
  const env = makeEnv();
  bundleKoMs = Date.now() - 5 * 60000; decoyReason = null;
  const noKey = await verifyFeedKo(env, SC, "caf");
  ok("B1 no lgKey resolves the real CAF fixture (feedLeagueKey now maps CAF)", noKey.v === "confirmed" && noKey.mid === FM_ID, JSON.stringify(noKey));
  const withKey = await verifyFeedKo(env, SC, "caf", "caf.champions");
  ok("B2 lgKey caf.champions resolves the CAF fixture", withKey.v === "confirmed" && withKey.mid === FM_ID, JSON.stringify(withKey));
}

// ---------- (2) ko_posted carries the resolved FotMob id ----------
// Non-dry, KO 5 min ago, ESPN in, FotMob live, Buffer answers first.
// Single-league bundle here: detFm is team-only by design, so with the twin
// bundle it would (correctly, per its contract) resolve the decoy first.
{
  const koMs = Date.now() - 5 * 60000;
  bundleKoMs = koMs; decoyReason = null; twinBundle = false;
  espnCafEvents = [{ id: ESPN_ID, home: YANGA, away: MCA, koMs, st: "in", detail: "5'" }];
  const env = makeEnv({}, { [koKey({ date: new Date(koMs).toISOString(), id: ESPN_ID })]: "pre" });
  const out = await kickoffTick(env, false);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("B3 detector KO posts live (posted:true)", !!row && row.posted === true, JSON.stringify(row));
  const lines = await guardLines(env);
  const kp = lines.find((l) => l.what === "ko_posted");
  ok("B4 ko_posted carries fm6530901", !!kp && (kp.issues || []).includes("fm" + FM_ID), JSON.stringify(kp && kp.issues));
  ok("B5 ko_posted still carries why=/via=/age_min=", !!kp && (kp.issues || []).some((i) => i === "why=flip") && (kp.issues || []).some((i) => String(i).startsWith("via=")) && (kp.issues || []).some((i) => i === "age_min=5"), JSON.stringify(kp && kp.issues));
  twinBundle = true; // twins back on for the watchdog scenarios below
}

// ---------- (3) lineupKoWatch resolves league-scoped via rec.lg ----------
// KO 20 min ago, no KO post. The DECOY twin is reason-postponed, the CAF
// fixture is live: a team-only watchdog would blocklist the decoy and log
// lineup_no_ko_postponed; the league-scoped watchdog must not.
{
  const koMs = Date.now() - 20 * 60000;
  bundleKoMs = koMs; decoyReason = { longKey: "postponed", long: "Postponed", short: "PP" };
  const env = makeEnv();
  await mcWrite(env, { day: ymdOf(Date.now()), espnId: ESPN_ID, fmId: String(FM_ID), home: YANGA, away: MCA, lg: "caf.champions", lgAr: "دوري أبطال إفريقيا", ko: new Date(koMs).toISOString(), luPosted: true });
  const out = await lineupKoWatch(env, false); // non-dry: truthBlockWrite is gated on !dry (the guard line is not), so dry=true would make the block assertions vacuous
  const row = out.find((x) => x.espnId === ESPN_ID);
  ok("B6 watchdog still alerts on the missing KO", !!row && row.watch === "alert", JSON.stringify(row));
  const lines = await guardLines(env);
  ok("B7 no lineup_no_ko_postponed for the live CAF fixture (decoy ignored)", !lines.some((l) => l.what === "lineup_no_ko_postponed"), JSON.stringify(lines.map((l) => l.what)));
  ok("B8 no truth block for the decoy id (isBlocked=false)", (await isBlocked(env, { fmId: String(DECOY_ID), day: ymdOf(Date.now()) })) === false, JSON.stringify(await isBlocked(env, { fmId: String(DECOY_ID), day: ymdOf(Date.now()) })));
  await kvFlush(env); // batched writes land in the DO stub; a block written for the decoy would show up here
  ok("B8b DO holds NO block at all in the decoy-ignored scenario", ![...env._doStore.keys()].some((k) => String(k).includes("blocked:")), JSON.stringify([...env._doStore.keys()].filter((k) => String(k).includes("blocked:"))));
}
{
  // Control: when the CAF fixture itself is postponed, the watchdog MUST
  // still blocklist it — the lgKey fix must not blind the watchdog.
  const koMs = Date.now() - 20 * 60000;
  bundleKoMs = koMs; decoyReason = null; cafReason = { longKey: "postponed", long: "Postponed", short: "PP" };
  const env = makeEnv();
  await mcWrite(env, { day: ymdOf(Date.now()), espnId: ESPN_ID, fmId: String(FM_ID), home: YANGA, away: MCA, lg: "caf.champions", lgAr: "دوري أبطال إفريقيا", ko: new Date(koMs).toISOString(), luPosted: true });
  const out = await lineupKoWatch(env, false); // non-dry: the block write is gated on !dry
  ok("B9 control: watchdog alerts (CAF postponed)", out.some((x) => x.espnId === ESPN_ID && x.watch === "alert"), JSON.stringify(out.map((x) => x.watch)));
  const lines = await guardLines(env);
  ok("B10 control: postponed CAF fixture IS blocklisted by the watchdog", lines.some((l) => l.what === "lineup_no_ko_postponed"), JSON.stringify(lines.map((l) => l.what)));
  // Store-level proof: truthBlockWrite batches into the DO (putBatched);
  // kvFlush lands it in the DO stub as kc:blocked:<day>:fm<id>.
  await kvFlush(env);
  const doKeys = [...env._doStore.keys()];
  ok("B11 control: DO holds the CAF block after flush", doKeys.some((k) => String(k) === "kc:blocked:" + ymdOf(Date.now()) + ":fm" + FM_ID), JSON.stringify(doKeys.filter((k) => String(k).includes("blocked"))));
  ok("B12 control: DO holds NO block for the decoy id", !doKeys.some((k) => String(k).includes("fm" + DECOY_ID)), JSON.stringify(doKeys.filter((k) => String(k).includes("blocked"))));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
