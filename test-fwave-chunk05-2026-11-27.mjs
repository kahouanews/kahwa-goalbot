// test-fwave-chunk05-2026-11-27.mjs — F-WAVE chunk 05 (Opus chunk-5 findings,
// worker.js lines 7201-9000 of the old pin): P0-1..P0-5, P1-6..P1-16, P2-17..P2-21.
// Run: node test-fwave-chunk05-2026-11-27.mjs (stubbed fetch + in-memory
// STATE + minimal MockD1, no live calls). Every section pins the fixed
// behaviour AND the pre-fix failure it replaces, so the file FAILS on current
// main (negative control) and PASSES on the patched worker — except the checks
// marked GUARD, which pin behaviour identical before/after.
// Format: `PASS  name` / `FAIL  name detail` (run_suite.sh counts ^PASS/^FAIL).
// claimHeld is accessed via W.claimHeld (it does not exist on baseline, so a
// named import would fail the whole file at load time).
import * as W from "./worker.js";
import { readFileSync } from "node:fs";

const {
  mustCoverTick, fmFinishedRecs, ftSkippedMark, coachOf, fotmobReferee,
  stRoundGate, fotmobDay, stNextRoundCheck, fmMatchLeagues, xurlBig,
  mcPublish, mcRetractCheck, koDecide, t2RoundOver, send2, teamCanon,
  evMinKey, guardFlush, guardLog, claimOnce, toArabic, d1ClaimGet, cupDay,
  fmKoEvent,
} = W;
const claimHeld = W.claimHeld;
const SRC = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Clock mock: Date.now AND new Date() both follow MOCK_NOW ----------
const RealDate = globalThis.Date;
let MOCK_NOW = null;
class MockDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [MOCK_NOW ?? RealDate.now()])); }
  static now() { return MOCK_NOW ?? RealDate.now(); }
}
globalThis.Date = MockDate;
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const T27 = Date.parse("2026-11-27T21:00:00Z");

// ---------- mock env (recording Map KV + STATE.raw + putBatched) ----------
function makeEnv(vars = {}, opts = {}) {
  const store = new Map();
  const puts = [];
  const throwKeys = opts.throwKeys || [];
  const putThrow = opts.putThrow || null;
  const putCounts = new Map();
  const STATE = {
    get: async (k, t) => {
      if (throwKeys.some((p) => String(k).startsWith(p))) throw new Error("KV read fail (simulated): " + k);
      const v = store.has(k) ? store.get(k) : null;
      if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    put: (k, v, o) => {
      const n = (putCounts.get(k) || 0) + 1; putCounts.set(k, n);
      if (putThrow && putThrow(k, n)) throw new Error("KV put fail (simulated): " + k);
      puts.push([k, String(v), o || null]);
      store.set(k, String(v));
      return Promise.resolve();
    },
    delete: async (k) => { store.delete(k); },
    putBatched: async (k, v, o) => {
      const n = (putCounts.get(k) || 0) + 1; putCounts.set(k, n);
      if (putThrow && putThrow(k, n)) throw new Error("KV putBatched fail (simulated): " + k);
      puts.push([k, String(v), o || null]);
      store.set(k, String(v));
    },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
    prefetch: async () => {},
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK: "https://example.com/make", MAKE_WEBHOOK2: "https://example.com/make2", ...vars, STATE, _store: store, _puts: puts };
}
const putOpts = (env, key) => { const p = env._puts.filter((x) => x[0] === key); return p.length ? p[p.length - 1][2] : null; };
const hasPut = (env, key) => env._puts.some((x) => x[0] === key);
async function readGuards(env) {
  await guardFlush(env);
  try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; }
}
const hasGuard = (rows, what) => rows.some((r) => r && r.what === what);
const seedMcDay = async (env, fmId, lg = "esp.1") => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: "fm" + fmId, fmId, lg }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};

// ---------- minimal MockD1 (claims only + neutral everything else) ----------
class MockStmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async run() { return this.db.exec(this.sql, this.params); }
  async all() { return this.db.query(this.sql, this.params); }
  async first() { const r = await this.db.query(this.sql, this.params); return (r.results && r.results[0]) || null; }
}
class MockD1 {
  constructor() { this.claims = new Map(); this.fixtures = []; this.guardRows = []; this.failAll = false; }
  withSession() { return this; }
  prepare(sql) { return new MockStmt(this, sql); }
  async batch(stmts) {
    if (this.failAll) throw new Error("D1 simulated failure: overloaded");
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
  exec(sql, p) {
    if (this.failAll) throw new Error("D1 simulated failure: overloaded");
    const res = (changes) => ({ success: true, meta: { changes }, results: [] });
    if (/^DELETE FROM claims WHERE key = \? AND expires_at <= \?/.test(sql)) { const e = this.claims.get(p[0]); if (e && e.expires_at <= p[1]) { this.claims.delete(p[0]); return res(1); } return res(0); }
    if (/^DELETE FROM claims WHERE key = \?/.test(sql)) return res(this.claims.delete(p[0]) ? 1 : 0);
    if (/^INSERT OR IGNORE INTO claims/.test(sql)) {
      const [k, v, created, exp] = p.length === 4 ? p : [p[0], "1", p[1], p[2]];
      if (this.claims.has(k)) return res(0);
      this.claims.set(k, { value: v, created_at: created, expires_at: exp }); return res(1);
    }
    if (/^UPDATE claims SET expires_at/.test(sql)) { const e = this.claims.get(p[1]); if (e && e.expires_at < p[2]) { e.expires_at = p[0]; return res(1); } return res(0); }
    if (/^INSERT OR REPLACE INTO posted_fixtures/.test(sql)) { this.fixtures.push({ fm_id: p[0], day: p[1], kind: p[2], post_id: p[3], score: p[4], home: p[5], away: p[6], league: p[7], actor: p[8], via: p[9], created_at: p[10] }); return res(1); }
    if (/^INSERT INTO guard_log/.test(sql)) { this.guardRows.push({ ts: p[0], what: p[1], text: p[2], issues: p[3] }); return res(1); }
    return res(0);
  }
  query(sql, p) {
    if (this.failAll) throw new Error("D1 simulated failure: overloaded");
    const out = (results) => ({ success: true, meta: {}, results });
    if (/^SELECT value FROM claims/.test(sql)) { const e = this.claims.get(p[0]); return out(e && e.expires_at > p[1] ? [{ value: e.value }] : []); }
    return out([]);
  }
}
const d1env = (db, extra = {}) => ({ DB: db, D1_PRIMARY: "true", ...extra });
const seedClaim = (db, key) => db.claims.set(key, { value: "1", created_at: Date.now(), expires_at: Date.now() + 6 * 3600 * 1000 });

// ---------- fetch router ----------
const detById = new Map();
let bundleFor = () => ({ leagues: [] }); // (dateYmd) => FotMob day bundle
let STANDINGS = null; // canned ESPN standings payload (two-group)
let BUFFER_MODE = "ok"; // "ok" | "deferred"
let bufResolve = null;
let CLOUD_MODE = "ok"; // "ok" | "fail"
const posted = [];
const espnResp = (payload) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload, text: async () => JSON.stringify(payload) });
const failResp = (status = 404) => ({ ok: false, status, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) {
    const id = u.match(/matchId=(\d+)/)[1];
    const det = detById.get(id);
    return det ? { ok: true, status: 200, json: async () => det } : failResp(404);
  }
  if (u.includes("fotmob.com/api/data/matches?date=")) {
    const d = u.match(/date=(\d+)/)[1];
    return espnResp(bundleFor(d));
  }
  if (u.includes("site.api.espn.com")) {
    if (u.includes("/standings")) return STANDINGS ? espnResp(STANDINGS) : failResp(404);
    if (u.includes("/scoreboard")) return espnResp({ events: [] });
    if (u.includes("/summary")) return espnResp({ header: { competitions: [{ details: [] }] } });
    if (u.includes("/statistics")) return espnResp({ stats: [] });
    return espnResp({ events: [] });
  }
  if (u.includes("api.buffer.com")) {
    if (BUFFER_MODE === "deferred") return new Promise((r) => { bufResolve = r; });
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return espnResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } });
  }
  if (u.includes("api.cloudinary.com")) {
    if (CLOUD_MODE === "fail") return failResp(500);
    return espnResp({ public_id: "kahwa_br/test123" });
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("en.wikipedia.org")) throw new Error("wikipedia down (simulated)");
  if (u.includes("public.api.bsky.app")) return espnResp({ feed: [] });
  if (u === "https://example.com/make2" || u === "https://example.com/make") return failResp(500);
  return failResp(404);
};

// ---------- FotMob matchDetails builders ----------
const goalEv = (time, player, isHome, hs, as) => ({ type: "Goal", time, overloadTime: 0, timeStr: String(time), isHome, homeScore: hs, awayScore: as, player: { name: player } });
const detBase = (status, teams, events, koISO, home = "Real Madrid", away = "FC Barcelona") => ({
  header: { status, teams: [{ name: home, score: teams[0] }, { name: away, score: teams[1] }] },
  general: { matchTimeUTCDate: koISO },
  content: { matchFacts: { events: { events: events || [] } } },
});
const detFT = (events, hs, as, koISO, home, away) => detBase(
  { cancelled: false, started: true, finished: true, ongoing: false, liveTime: { short: "FT", long: "FT" } },
  [hs, as], events, koISO, home, away);
const detLive = (events, hs, as, koISO, clockShort, home, away) => detBase(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: clockShort, long: clockShort } },
  [hs, as], events, koISO, home, away);
const detHT = (events, hs, as, koISO, home, away) => detBase(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "HT", long: "", maxTime: 90 } },
  [hs, as], events, koISO, home, away);
const bundleMatch = (id, home, away, finished, koISO) => ({ id, home: { name: home }, away: { name: away }, status: { started: true, finished, cancelled: false, utcTime: koISO } });
const bundleLaLiga = (matches) => ({ leagues: [{ name: "LaLiga", ccode: "ESP", matches }] });

// ================= S0 — claimHeld (new helper) =================
console.log("== S0 claimHeld ==");
{
  ok("S0 claimHeld exported", typeof claimHeld === "function", "typeof " + typeof claimHeld);
  if (typeof claimHeld === "function") {
    const env = makeEnv({});
    await env.STATE.put("k1", "1");
    const a = await claimHeld(env, "k1");
    ok("S0 D1-off STATE-held key -> held", a.held === true && a.unknown === false, JSON.stringify(a));
    const b = await claimHeld(env, "k2");
    ok("S0 D1-off missing key -> not held", b.held === false && b.unknown === false, JSON.stringify(b));
    const envT = makeEnv({}, { throwKeys: ["boom:"] });
    const c = await claimHeld(envT, "boom:x");
    ok("S0 D1-off throwing STATE -> unknown (fail closed)", c.held === false && c.unknown === true, JSON.stringify(c));
    const db = new MockD1();
    seedClaim(db, "ev:ft:fm1");
    const envD = makeEnv(d1env(db));
    const d = await claimHeld(envD, "ev:ft:fm1");
    ok("S0 D1-on D1-held key -> held (STATE never consulted)", d.held === true && d.unknown === false, JSON.stringify(d));
    const e = await claimHeld(envD, "ev:ft:fm2");
    ok("S0 D1-on missing key -> not held", e.held === false && e.unknown === false, JSON.stringify(e));
    const dbF = new MockD1(); dbF.failAll = true;
    const envF = makeEnv(d1env(dbF));
    const f = await claimHeld(envF, "ev:ft:fm1");
    ok("S0 D1-on D1 outage -> unknown (fail closed)", f.held === false && f.unknown === true, JSON.stringify(f));
  } else {
    for (const n of ["D1-off held", "D1-off missing", "D1-off throwing", "D1-on held", "D1-on missing", "D1-on outage"]) ok("S0 " + n, false, "claimHeld missing (baseline)");
  }
}

// ================= S1 — P0-1 stale-ft must not skip the sweeps =================
console.log("== S1 P0-1 stale-ft sweeps ==");
{
  MOCK_NOW = T27; // 21:00Z; KO 15:00Z = KO+6h
  const fmId = "777001";
  detById.set(fmId, detFT(
    [goalEv(20, "Bellingham", true, 0, 0), goalEv(55, "Lewandowski", false, 1, 0), goalEv(70, "Vinícius", true, 1, 1)],
    2, 1, "2026-11-27T15:00:00Z"));
  bundleFor = () => bundleLaLiga([bundleMatch(+fmId, "Real Madrid", "FC Barcelona", true, "2026-11-27T15:00:00Z")]);
  const env = makeEnv({});
  await seedMcDay(env, fmId);
  const mark = posted.length;
  const out = await mustCoverTick(env, false);
  ok("P0-1 late-listed goal posts after KO+5h (sweep runs)", posted.length > mark, "posted +" + (posted.length - mark));
  ok("P0-1 FT itself still refused (stale-ft entry, no FT post)", out.some((e) => e.skip === "stale-ft") && !posted.slice(mark).some((t) => t.includes("نهاية")), JSON.stringify(out.map((e) => e.skip || (e.posted ? e.kind + ":posted" : e.kind))));
  MOCK_NOW = null; bundleFor = () => ({ leagues: [] }); detById.clear();
}

// ================= S2 — P0-2 send2 unpush by identity =================
console.log("== S2 P0-2 send2 unpush identity ==");
{
  const MSG = "⚽ هدف! 65' — بنزيما يسجل لريال مدريد. ريال مدريد 1–0 برشلونة. الدوري الإسباني\n\nالجزائر | غرينتش | السعودية";
  const env = makeEnv({});
  const out = [];
  const rDry = await send2(env, "goal", MSG, true, out);
  ok("P0-2 dry call pushes one entry (control)", out.length === 1 && rDry.settled === true && rDry.why === "dry", JSON.stringify(out.length));
  BUFFER_MODE = "deferred";
  const p = send2(env, "goal", MSG, false, out);
  await sleep(50);
  const realEntry = out[1];
  ok("P0-2 real call pushed its entry before the Buffer await", !!realEntry && out.length === 2, "out=" + out.length);
  out.push({ kind: "decoy-kind", message: realEntry.message, image: "" }); // a concurrent post with the SAME caption, pushed after
  bufResolve(failResp(500));
  const r = await p;
  BUFFER_MODE = "ok";
  ok("P0-2 failed publish returns make_failed (control)", r.why === "make_failed", JSON.stringify(r));
  ok("P0-2 refused entry is removed (not left in out)", !out.includes(realEntry), "out kinds: " + out.map((e) => e.kind).join(","));
  ok("P0-2 the OTHER same-caption entry survives (identity, not text)", out.some((e) => e.kind === "decoy-kind"), "out kinds: " + out.map((e) => e.kind).join(","));
}

// ================= S3 — P0-3 claim throw inside mcPublish is a refusal =================
console.log("== S3 P0-3 mcPublish claim throw ==");
{
  const ar = "⚽ هدف! بنزيما يسجل لريال مدريد في الدقيقة 65\n\n🔸 ريال مدريد: 1\n🔸 برشلونة: 0\n\n#[[ريال مدريد]] #[[برشلونة]]";
  ok("P0-3 sanity: evMinKey finds the minute in the caption", !!evMinKey("goal", ar), String(evMinKey("goal", ar)));
  const env = makeEnv({});
  const ev = { id: "fm777003", fmId: "777003", home: "Real Madrid", away: "FC Barcelona", lgName: "LaLiga", date: "2026-11-27T20:00:00Z" };
  // One-shot crypto failure: the FIRST sha16 call inside mcPublish is
  // claimMinKeys' key hash (kind=goal + fmId + minute => evK2 is the pure
  // goalEvKey, no hash before it). The publish chain's later sha16 calls
  // (bufferPost pubK) use the real digest again.
  const origDigest = crypto.subtle.digest.bind(crypto.subtle);
  let shots = 0;
  crypto.subtle.digest = async (...a) => { if (shots++ === 0) throw new Error("subtle down (simulated)"); return origDigest(...a); };
  const mark = posted.length;
  let r = null;
  try { r = await mcPublish(env, ar, "goal", null, ev, "mcgoal:777003:65:benzema", false, null, "1-0", "65'"); }
  finally { crypto.subtle.digest = origDigest; }
  ok("P0-3 throw in claimMinKeys -> mcPublish refuses (false)", r === false, "returned " + r);
  ok("P0-3 refused post never goes out", posted.length === mark, "posted +" + (posted.length - mark));
  const g = await readGuards(env);
  ok("P0-3 refusal is guard-logged mc_claim_throw", hasGuard(g, "mc_claim_throw"), JSON.stringify(g.map((x) => x.what)));
}

// ================= S4 — P0-4 goal-after-ft probes D1, fails closed =================
console.log("== S4 P0-4 goal-after-ft D1 probe ==");
{
  // (a) FT claim lives in D1 only (never in STATE): the feed posted the FT.
  MOCK_NOW = Date.parse("2026-11-27T21:10:00Z");
  const fmId = "777004";
  detById.set(fmId, detLive(
    [goalEv(65, "En-Nesyri", true, 0, 0)], 1, 0, "2026-11-27T20:00:00Z", "70'", "Sevilla", "Real Betis"));
  bundleFor = () => ({ leagues: [{ name: "LaLiga", ccode: "ESP", matches: [bundleMatch(+fmId, "Sevilla", "Real Betis", false, "2026-11-27T20:00:00Z")] }] });
  const db = new MockD1();
  seedClaim(db, "ev:ft:fm" + fmId);
  const env = makeEnv(d1env(db));
  await seedMcDay(env, fmId);
  const mark = posted.length;
  const out = await mustCoverTick(env, false);
  ok("P0-4 D1-held FT claim -> goal-after-ft skip, no dup post", posted.length === mark && out.some((e) => e.skip === "goal-after-ft"), "posted +" + (posted.length - mark) + " skips: " + out.map((e) => e.skip || e.kind).join(","));
  // (b) D1 unreadable -> hold, do not post.
  const fmId2 = "777005";
  detById.set(fmId2, detLive(
    [goalEv(65, "En-Nesyri", true, 0, 0)], 1, 0, "2026-11-27T20:00:00Z", "70'", "Sevilla", "Real Betis"));
  bundleFor = () => ({ leagues: [{ name: "LaLiga", ccode: "ESP", matches: [bundleMatch(+fmId2, "Sevilla", "Real Betis", false, "2026-11-27T20:00:00Z")] }] });
  const dbF = new MockD1(); dbF.failAll = true;
  const envF = makeEnv(d1env(dbF));
  await seedMcDay(envF, fmId2);
  const mark2 = posted.length;
  const out2 = await mustCoverTick(envF, false);
  ok("P0-4 D1 outage -> goal-after-ft-unknown hold, no post", posted.length === mark2 && out2.some((e) => e.skip === "goal-after-ft-unknown"), "posted +" + (posted.length - mark2) + " skips: " + out2.map((e) => e.skip || e.kind).join(","));
  MOCK_NOW = null; bundleFor = () => ({ leagues: [] }); detById.clear();
}

// ================= S5 — P0-5 fmFinishedRecs unknown bucket =================
console.log("== S5 P0-5 fmFinishedRecs ordering ==");
{
  MOCK_NOW = T27; // 21:00Z; KOs 19:00Z = within 5h
  bundleFor = () => bundleLaLiga([
    bundleMatch(777011, "Real Madrid", "FC Barcelona", true, "2026-11-27T19:00:00Z"),
    bundleMatch(777012, "Sevilla", "Real Betis", true, "2026-11-27T19:00:00Z"),
    bundleMatch(777013, "Valencia", "Real Sociedad", true, "2026-11-27T19:00:00Z"),
  ]);
  const db = new MockD1();
  seedClaim(db, "mcft:777011"); // A: FT already posted (must-cover marker)
  seedClaim(db, "ev:ft:fm777013"); // C: feed posted the FT (sweep-only)
  const env = makeEnv(d1env(db));
  const recs = await fmFinishedRecs(env, ["20261127"]);
  const ids = recs.map((r) => r.fmId);
  ok("P0-5 mcft-held record is filtered out", !ids.includes("777011"), JSON.stringify(ids));
  ok("P0-5 need before sweep: B (unposted) ahead of C (feed-posted)", ids.indexOf("777012") >= 0 && ids.indexOf("777013") >= 0 && ids.indexOf("777012") < ids.indexOf("777013"), JSON.stringify(ids));
  // Unknown bucket: D1 unreadable -> everything unknown, one guard line.
  const dbF = new MockD1(); dbF.failAll = true;
  const envF = makeEnv(d1env(dbF));
  const recsF = await fmFinishedRecs(envF, ["20261127"]);
  const g = await readGuards(envF);
  ok("P0-5 D1 outage -> all three land unknown (still returned, capped)", recsF.length === 3, JSON.stringify(recsF.map((r) => r.fmId)));
  ok("P0-5 unknown bucket is guard-logged once per call", hasGuard(g, "fm_finished_unknown"), JSON.stringify(g.map((x) => x.what)));
  MOCK_NOW = null; bundleFor = () => ({ leagues: [] });
}

// ================= S6 — P1-6 ftSkippedMark: durable claim first =================
console.log("== S6 P1-6 ftSkippedMark ==");
{
  const db = new MockD1();
  seedClaim(db, "ftsk:gated:777021"); // another isolate already marked it
  const env = makeEnv(d1env(db));
  await ftSkippedMark(env, false, "gated", "777021", "Real Madrid", "FC Barcelona", "LaLiga");
  const g = await readGuards(env);
  // D1-on flush writes guard lines to the D1 guard_log table, not KV — check both.
  const gAll = [...g, ...db.guardRows];
  ok("P1-6 D1-held marker -> no duplicate guard line", !hasGuard(gAll, "ft_skipped_gated"), JSON.stringify(gAll.map((x) => x.what)));
  ok("P1-6 D1-held marker -> no duplicate durable write", !hasPut(env, "ftsk:gated:777021"), env._puts.map((p) => p[0]).join(","));
  // Guard: a fresh marker logs exactly once across two calls (both versions).
  const env2 = makeEnv({});
  await ftSkippedMark(env2, false, "gated2", "777022", "Real Madrid", "FC Barcelona", "LaLiga");
  await ftSkippedMark(env2, false, "gated2", "777022", "Real Madrid", "FC Barcelona", "LaLiga");
  const g2 = await readGuards(env2);
  ok("P1-6 GUARD: fresh marker logs exactly once", g2.filter((r) => r && r.what === "ft_skipped_gated2").length === 1, JSON.stringify(g2.map((x) => x.what)));
}

// ================= S7 — P1-7 HT needs a second proof =================
console.log("== S7 P1-7 HT stale ==");
{
  MOCK_NOW = T27;
  const fmId = "777031";
  detById.set(fmId, detHT(
    [goalEv(20, "Bellingham", true, 0, 0), goalEv(46, "Lewandowski", false, 1, 0)], 1, 1, "2026-11-27T20:00:00Z"));
  bundleFor = () => bundleLaLiga([bundleMatch(+fmId, "Real Madrid", "FC Barcelona", false, "2026-11-27T20:00:00Z")]);
  const env = makeEnv({});
  await seedMcDay(env, fmId);
  const mark = posted.length;
  const out = await mustCoverTick(env, false);
  ok("P1-7 46' goal in an HT bundle -> HT held (ht-stale), no HT caption", out.some((e) => e.skip === "ht-stale") && !posted.slice(mark).some((t) => t.includes("نهاية الشوط الأول")), "posted +" + (posted.length - mark) + " skips: " + out.map((e) => e.skip || e.kind).join(","));
  ok("P1-7 GUARD: the 46' goal itself still posts via the live loop", posted.slice(mark).some((t) => t.includes("الدقيقة 46")), "posted +" + (posted.length - mark));
  // Guard: a genuine HT (both goals <= 45', header matches) still posts.
  // Different teams from part 1: the HT text key (evKey ht = score lines
  // only) would otherwise collide in CLAIM_MEM with part 1's HT.
  const fmId2 = "777032";
  detById.set(fmId2, detHT(
    [goalEv(20, "En-Nesyri", true, 0, 0), goalEv(40, "Isco", false, 1, 0)], 1, 1, "2026-11-27T20:00:00Z", "Sevilla", "Real Betis"));
  bundleFor = () => ({ leagues: [{ name: "LaLiga", ccode: "ESP", matches: [bundleMatch(+fmId2, "Sevilla", "Real Betis", false, "2026-11-27T20:00:00Z")] }] });
  const env2 = makeEnv({});
  await seedMcDay(env2, fmId2);
  const mark2 = posted.length;
  await mustCoverTick(env2, false);
  ok("P1-7 GUARD: genuine HT (1-1 at 20'+40') still posts", posted.slice(mark2).some((t) => t.includes("نهاية الشوط الأول")), "posted +" + (posted.length - mark2));
  MOCK_NOW = null; bundleFor = () => ({ leagues: [] }); detById.clear();
}

// ================= S8 — P1-8 record score passed explicitly =================
console.log("== S8 P1-8 explicit record score ==");
{
  // The Arabic caption carries a decoy en-dash pair (2026–11) BEFORE the real
  // scoreline: parseScore(ar) would record "2026-11" (garbage).
  const ar = "استراحة الشوط الأول 2026–11 — ريال مدريد 1–1 برشلونة. الدوري الإسباني";
  const db = new MockD1();
  const env = makeEnv(d1env(db));
  const ev = { id: "fm777041", fmId: "777041", home: "Real Madrid", away: "FC Barcelona", lgName: "LaLiga", date: "2026-11-27T20:00:00Z" };
  const r = await mcPublish(env, ar, "ht", null, ev, "mcht:777041", false, null, "1-1");
  ok("P1-8 post still goes out (control)", r === true, "returned " + r);
  // koPublish's own rec() writes first (parseScore on the Arabic caption ->
  // "2026-11"); mcPublish's record is the LATER write for the same
  // (fm_id, day, kind), so it is the row the phantom audit reads
  // (ORDER BY created_at DESC). Assert the newest row carries 1-1.
  const last = db.fixtures[db.fixtures.length - 1];
  ok("P1-8 posted-fixture record carries the explicit score 1-1", db.fixtures.length >= 1 && last && last.score === "1-1", JSON.stringify(db.fixtures.map((f) => f.score)));
}

// ================= S9 — P1-9 mcRetractCheck positive orientation =================
console.log("== S9 P1-9 mcRetractCheck orientation ==");
{
  // Stored goal: 65' Benzema for Real Madrid (still listed in the det).
  // The det's header names the home side "Real Madrid C.F." — a name variance
  // teamCanon does NOT resolve to either side. The goal stands; no retraction.
  const env = makeEnv({});
  await env.STATE.put("mcgoalidx:777051", JSON.stringify([["65'", teamCanon("Real Madrid"), "benzema"]]));
  const det = {
    header: { teams: [{ name: "Real Madrid C.F.", score: 0 }, { name: "FC Barcelona", score: 1 }] },
    content: { matchFacts: { events: { events: [goalEv(65, "Benzema", true, 0, 0)] } } },
  };
  const rec = { fmId: "777051" };
  const ev = { id: "fm777051", home: "Real Madrid", away: "FC Barcelona", lgName: "LaLiga", date: "2026-11-27T20:00:00Z" };
  const out = await mcRetractCheck(env, det, rec, "Real Madrid", "FC Barcelona", "LaLiga", ev, null, false, 90, true, false);
  ok("P1-9 unresolvable orientation -> no retraction (out empty)", out.length === 0, JSON.stringify(out));
  ok("P1-9 sanity: the variance really is unresolvable (canon differs from both sides)", teamCanon("Real Madrid C.F.") !== teamCanon("Real Madrid") && teamCanon("Real Madrid C.F.") !== teamCanon("FC Barcelona") && !!teamCanon("Real Madrid C.F."), JSON.stringify(teamCanon("Real Madrid C.F.")));
}

// ================= S10 — P1-10 sweep marker read wrapped per goal =================
console.log("== S10 P1-10 sweep read failure ==");
{
  MOCK_NOW = T27; // 21:00Z; KO 19:00Z = KO+2h (inside the 4h re-sweep window)
  const fmId = "777061";
  detById.set(fmId, detFT(
    [goalEv(33, "Mbappé", true, 0, 0), goalEv(58, "Yamal", false, 1, 0), goalEv(77, "Bellingham", true, 1, 1)],
    2, 1, "2026-11-27T19:00:00Z"));
  bundleFor = () => bundleLaLiga([bundleMatch(+fmId, "Real Madrid", "FC Barcelona", true, "2026-11-27T19:00:00Z")]);
  const env = makeEnv({}, { throwKeys: ["mcgoal:"] }); // every mcgoal: read throws
  await seedMcDay(env, fmId);
  const mark = posted.length;
  const out = await mustCoverTick(env, false);
  const g = await readGuards(env);
  ok("P1-10 sweep marker unreadable -> guard-logged sweep_read_fail", hasGuard(g, "sweep_read_fail"), JSON.stringify(g.map((x) => x.what)));
  ok("P1-10 sweep proceeds anyway (atomic mcPublish dedupes) -> goals post", posted.slice(mark).some((t) => t.includes("هدف")), "posted +" + (posted.length - mark));
  ok("P1-10 GUARD: the FT itself still posts", posted.slice(mark).some((t) => t.includes("نهاية")), "posted +" + (posted.length - mark));
  MOCK_NOW = null; bundleFor = () => ({ leagues: [] }); detById.clear();
}

// ================= S11 — P1-11 failed coach lookup is not cached =================
console.log("== S11 P1-11 coachOf failure ==");
{
  const env = makeEnv({}); // Wikipedia throws (router) -> lookup fails
  const name = await coachOf(env, "Real Madrid");
  ok("P1-11 failed lookup returns empty (control)", name === "", JSON.stringify(name));
  ok("P1-11 failed lookup writes NO cache entry (retry next call)", !hasPut(env, "coach2:Real Madrid"), env._puts.map((p) => p[0]).join(","));
}

// ================= S12 — P1-12 referee miss caches 30 min =================
console.log("== S12 P1-12 fotmobReferee miss TTL ==");
{
  bundleFor = () => bundleLaLiga([bundleMatch(777071, "Real Madrid", "FC Barcelona", true, "2026-11-27T20:00:00Z")]);
  detById.set("777071", { // no infoBox.Referee -> miss
    header: { status: { finished: true }, teams: [{ name: "Real Madrid", score: 2 }, { name: "FC Barcelona", score: 1 }] },
    content: { matchFacts: { events: { events: [] }, infoBox: {} } },
  });
  const env = makeEnv({});
  const ref = await fotmobReferee(env, "Real Madrid", "FC Barcelona", "20261127");
  ok("P1-12 miss returns null (control)", ref === null, JSON.stringify(ref));
  const ttl = putOpts(env, "ref:real madrid::barcelona:20261127");
  ok("P1-12 miss caches 30 min (1800s), not 48h", ttl && ttl.expirationTtl === 1800, JSON.stringify(ttl));
  // Guard: a found referee still caches 48h.
  detById.set("777071", {
    header: { status: { finished: true }, teams: [{ name: "Real Madrid", score: 2 }, { name: "FC Barcelona", score: 1 }] },
    content: { matchFacts: { events: { events: [] }, infoBox: { Referee: { text: "Daniele Orsato", country: "Italy", countryCode: "ITA" } } } },
  });
  const env2 = makeEnv({});
  const ref2 = await fotmobReferee(env2, "Real Madrid", "FC Barcelona", "20261127");
  const ttl2 = putOpts(env2, "ref:real madrid::barcelona:20261127");
  ok("P1-12 GUARD: found referee still caches 48h (172800s)", ref2 && ref2.name === "Daniele Orsato" && ttl2 && ttl2.expirationTtl === 172800, JSON.stringify([ref2, ttl2]));
  bundleFor = () => ({ leagues: [] }); detById.clear();
}

// ================= S13 — P1-13 lastFT from the estimated whistle =================
console.log("== S13 P1-13 stRoundGate whistle ==");
{
  const ko = Date.parse("2026-11-27T19:00:00Z");
  const ev = [{ date: new Date(ko).toISOString(), st: "post" }];
  const early = stRoundGate(ev, ko + 125 * 60000); // 125 min after KO = 10 min after the whistle
  ok("P1-13 10 min after the whistle -> too soon after FT", early.skip === "too soon after FT", JSON.stringify(early));
  const late = stRoundGate(ev, ko + 240 * 60000); // 240 min after KO = 125 min after the whistle
  ok("P1-13 GUARD: 125 min after the whistle -> gate opens", late.ok === true, JSON.stringify(late));
}

// ================= S14 — P1-14 cancelled is its own state =================
console.log("== S14 P1-14 cancelled dead ==");
{
  MOCK_NOW = T27;
  bundleFor = () => ({ leagues: [{ name: "LaLiga", ccode: "ESP", matches: [
    { id: 777081, home: { name: "Real Madrid" }, away: { name: "FC Barcelona" }, status: { started: false, finished: false, cancelled: true, utcTime: "2026-11-27T20:00:00Z", reason: { long: "Cancelled" } } },
  ] }] });
  const env = makeEnv({});
  const ev = await fotmobDay(env, "esp.1", "20261127");
  ok("P1-14 cancelled fixture -> st dead (not post)", Array.isArray(ev) && ev.length === 1 && ev[0].st === "dead", JSON.stringify(ev));
  const kd = koDecide("pre", { home: "A", away: "B", st: "dead" });
  ok("P1-14 koDecide treats dead as terminal", kd.fire === false && kd.next === "dead" && kd.why === "dead", JSON.stringify(kd));
  // CORRECTION (A/B regression, 27 Nov): POSTPONED is not dead — it is
  // replayed on a new date, so it parks as "post" (terminal for this
  // date, alive for the replay). Mapping it to "dead" would make
  // koDecide's `prev === "dead"` terminal forever and the replay's KO
  // could never fire. A postponed fixture is still NOT done.
  bundleFor = () => ({ leagues: [{ name: "LaLiga", ccode: "ESP", matches: [
    { id: 777082, home: { name: "Sevilla" }, away: { name: "Real Betis" }, status: { started: false, finished: false, cancelled: false, utcTime: "2026-11-27T20:00:00Z", reason: { long: "Postponed" } } },
  ] }] });
  // (fresh env: fotmobDay caches the day bundle, the cancelled fixture's
  // bundle would otherwise be re-read)
  const envP2 = makeEnv({});
  const evP = await fotmobDay(envP2, "esp.1", "20261127");
  ok("P1-14 postponed fixture -> st post (not dead), done=false", Array.isArray(evP) && evP.length === 1 && evP[0].st === "post" && evP[0].done === false, JSON.stringify(evP));
  const kdP = koDecide("pre", fmKoEvent({ k: "esp.1" }, evP[0]), T27);
  ok("P1-14 koDecide parks postponed terminal (next=post)", kdP.fire === false && kdP.next === "post", JSON.stringify(kdP));
  const ro = t2RoundOver([{ done: true, stale: true, name: "X", st: "post" }], null);
  ok("P1-14 t2RoundOver: stale done-ness is NOT a result", ro.doneT.length === 0, JSON.stringify(ro));
  const ro2 = t2RoundOver([{ done: true, stale: false, name: "X", st: "post" }], null);
  ok("P1-14 GUARD: genuine done still counts", ro2.doneT.length === 1, JSON.stringify(ro2));
  MOCK_NOW = null; bundleFor = () => ({ leagues: [] });
}

// ================= S15 — P1-15 per-zone rnd/byTeam =================
console.log("== S15 P1-15 stNextRoundCheck per-zone ==");
{
  MOCK_NOW = T27;
  const mkEntry = (name, g) => ({ team: { displayName: name }, stats: [{ name: "gamesPlayed", value: g }] });
  STANDINGS = { children: [
    { standings: { entries: [mkEntry("Real Madrid", 5), mkEntry("FC Barcelona", 5)] } }, // Group A: round 5
    { standings: { entries: [mkEntry("Sevilla", 3), mkEntry("Real Betis", 3)] } }, // Group B: round 3
  ] };
  const ko4h = new Date(T27 - 4 * 3600 * 1000).toISOString();
  const ev = [
    { date: ko4h, st: "post", home: "Real Madrid", away: "FC Barcelona" },
    { date: ko4h, st: "post", home: "Sevilla", away: "Real Betis" },
    { date: new Date(T27 + 12 * 3600 * 1000).toISOString(), st: "pre", home: "Sevilla", away: "Real Betis" }, // Group B next-round fixture (both played 3)
  ];
  const env = makeEnv({});
  const r = await stNextRoundCheck(env, { k: "esp.1" }, ev, T27);
  ok("P1-15 Group B fixture judged on Group B's round (3), not the max (5)", r.ok === true, JSON.stringify(r));
  // Guard: a single-group table still gates on its own round.
  STANDINGS = { children: [{ standings: { entries: [mkEntry("Real Madrid", 5), mkEntry("FC Barcelona", 5)] } }] };
  const ev1 = [
    { date: ko4h, st: "post", home: "Real Madrid", away: "FC Barcelona" },
    { date: new Date(T27 + 12 * 3600 * 1000).toISOString(), st: "pre", home: "Real Madrid", away: "FC Barcelona" },
  ];
  const r1 = await stNextRoundCheck(env, { k: "esp.1" }, ev1, T27);
  ok("P1-15 GUARD: single-group next-round fixture still passes", r1.ok === true, JSON.stringify(r1));
  STANDINGS = null; MOCK_NOW = null;
}

// ================= S16 — P1-16 lineupRun seals on send2Ok (already fixed, GUARD) =================
// 2026-11-28 (Yanga–MCA follow-up, Opus Fix 4): the lu: marker STAYS gated
// on delivery, but mcWrite no longer is — the coverage record is seeded
// even when send2 drops the post, carrying luPosted: !!send2Ok(luRes).
// 2026-12-03 (Wave 6 G4-04, PR #387): the seal write is now wrapped in
// try/catch + a lu_seal_fail guard log — a seal-write throw must not abort
// the run (a lost seal re-posts). Success-path behaviour is UNCHANGED: the
// marker is still written only when send2Ok(luRes).
console.log("== S16 P1-16 lineupRun send2Ok guard ==");
{
  ok("P1-16 GUARD: lu: marker is written only when send2Ok(luRes)", SRC.includes('if (!dry && send2Ok(luRes)) { try { await env.STATE.put("lu:"'), "send2Ok(luRes) lu: gate not found");
  ok("P1-16 GUARD (Wave 6 G4-04): a seal-write throw is guard-logged lu_seal_fail, not aborting", SRC.includes('"lu_seal_fail"'), "lu_seal_fail guard log not found");
  ok("P1-16 GUARD (Opus Fix 4): mcWrite is NOT gated on send2Ok anymore", !SRC.includes("if (!dry && send2Ok(luRes)) { let fmIdMc"), "old send2Ok mcWrite gate still present");
  ok("P1-16 GUARD (Opus Fix 4): mcWrite carries luPosted: !!send2Ok(luRes)", SRC.includes("luPosted: !!send2Ok(luRes)"), "mcWrite luPosted flag not found");
}

// ================= S17 — P2-17 xurlBig throws on upload failure =================
console.log("== S17 P2-17 xurlBig throw ==");
{
  const L = Array.from({ length: 60 }, (_, i) => "l_text:" + "x".repeat(96) + i); // >5800 chars -> chained upload path
  CLOUD_MODE = "fail";
  let threw = null;
  try { await xurlBig("scorers", L); } catch (e) { threw = e; }
  ok("P2-17 upload failure throws xurl_chain_fail (no silent fallback)", !!threw && /xurl_chain_fail/.test(String(threw && threw.message)), String(threw && threw.message));
  CLOUD_MODE = "ok";
  const url = await xurlBig("scorers", L);
  ok("P2-17 GUARD: successful upload still returns the new base URL", typeof url === "string" && url.includes("kahwa_br/test123"), String(url).slice(0, 120));
  const sites = (SRC.match(/guardLog\(env, "xurl_chain_fail"/g) || []).length;
  ok("P2-17 callers degrade to text-only with a guard log (9 wrap sites)", sites >= 9, "sites=" + sites);
}

// ================= S18 — P2-18 cupDay TTL =================
console.log("== S18 P2-18 cupDay TTL ==");
{
  const day = "20261127";
  const env = makeEnv({});
  bundleFor = () => ({ leagues: [] }); // ESPN empty + FotMob empty -> []
  const ev = await cupDay(env, "uefa.champions", day);
  ok("P2-18 empty day returns [] (control)", Array.isArray(ev) && ev.length === 0, JSON.stringify(ev));
  const ttl = putOpts(env, "cup:uefa.champions:" + day);
  ok("P2-18 empty day caches 600s, not 24h", ttl && ttl.expirationTtl === 600, JSON.stringify(ttl));
  // Guard: a decided, leg-known day still caches 24h.
  bundleFor = () => ({ leagues: [{ name: "Champions League", ccode: "INT", matches: [
    { id: 777091, home: { name: "Real Madrid", id: 1, score: 1, penScore: 4 }, away: { name: "FC Barcelona", id: 2, score: 1, penScore: 2 },
      status: { finished: true, utcTime: "2026-11-27T20:00:00Z" }, tournamentStage: "final" },
  ] }] });
  const env2 = makeEnv({});
  const ev2 = await cupDay(env2, "uefa.champions", day);
  const ttl2 = putOpts(env2, "cup:uefa.champions:" + day);
  ok("P2-18 GUARD: decided day still caches 24h (86400s)", ev2.length === 1 && ev2[0].st === "post" && ttl2 && ttl2.expirationTtl === 86400, JSON.stringify([ev2.length, ttl2]));
  bundleFor = () => ({ leagues: [] });
}

// ================= S19 — P2-19 scorersCard ranks on raw values =================
console.log("== S19 P2-19 scorersCard raw rank ==");
{
  ok("P2-19 rank compares raw values (no Math.round in the comparator)", SRC.includes("l.value === top[i - 1].value") && !SRC.includes("Math.round(l.value) === Math.round(top[i - 1].value)"), "rk line not found in the raw form");
  ok("P2-19 GUARD: display still rounds (num(Math.round(...)))", SRC.includes("num(Math.round(l.value)"), "display rounding not found");
}

// ================= S20 — P2-20 putBatched reservation annotation =================
console.log("== S20 P2-20 stLogGateSkip annotation ==");
{
  const i = SRC.indexOf("async function stLogGateSkip");
  const seg = i >= 0 ? SRC.slice(i, i + 900) : "";
  ok("P2-20 stLogGateSkip is annotated as the reserved putBatched use", seg.includes("RESERVED") && seg.includes("putBatched"), seg.slice(0, 200));
}

// ================= S21 — P2-21 fmNameOk anchored East/West =================
console.log("== S21 P2-21 fmNameOk anchor ==");
{
  const bundle = (name) => ({ leagues: [{ name, ccode: "INT", matches: [{ id: 1, home: { name: "X" }, away: { name: "Y" } }] }] });
  ok("P2-21 'Eastern Conference' does NOT match the Elite league", fmMatchLeagues(bundle("AFC Champions League Elite Eastern Conference"), "afc.champions").length === 0, String(fmMatchLeagues(bundle("AFC Champions League Elite Eastern Conference"), "afc.champions").length));
  ok("P2-21 GUARD: exact ' East' still matches", fmMatchLeagues(bundle("AFC Champions League Elite East"), "afc.champions").length === 1, "0");
  ok("P2-21 GUARD: ' East Grp. A' still matches", fmMatchLeagues(bundle("AFC Champions League Elite East Grp. A"), "afc.champions").length === 1, "0");
  ok("P2-21 source: East/West suffixes are anchored", SRC.includes('/^ (East|West)$/.test(r)') && SRC.includes('/^ (East|West) Grp/.test(r)'), "anchored regex not found");
}

console.log(`chunk05: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
