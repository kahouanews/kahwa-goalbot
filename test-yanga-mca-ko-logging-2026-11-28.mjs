// test-yanga-mca-ko-logging-2026-11-28.mjs — Yanga–MCA KO miss, Fixes 2+3
// (Fable diagnosis, Jenny-verified 28 Nov 2026).
//
// The incident was invisible in two places: the posted KO carried NO guard
// entry (logTickSkips logs skips only; posted entries carry no skip field),
// and the truth-hold / disabled skips were dropped by logTickSkips because
// "truth_*" and "disabled" are not in TICK_SKIP_LOG.
//
// Fix 2 (P0): every posted detector KO logs ko_posted with why=/via=/age=.
// Fix 3 (P1): TICK_SKIP_LOG gains "disabled" + the six truth-hold reasons
// (+ "truth_finished", the other silent truth skip in kickoffTick).
//
// Harness: p1p2-dedupe's makeDo + wrapState env (real DO-claim path) with
// the Yanga–MCA ESPN/FotMob stubs from the truth-hold test, plus the
// ko-status-gate Buffer + Cloudinary stubs for the live publish path.
// Run: node test-yanga-mca-ko-logging-2026-11-28.mjs (exit 1 on any FAIL)
import {
  kickoffTick, koKey, koHeldKey, koPostedKey, logTickSkips, guardFlush, wrapState,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const YANGA = "Young Africans", MCA = "MC Alger";
const ESPN_ID = "401932181", FM_ID = 6530901;
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

// ---------- DO stub (ko-status-gate makeDo, verbatim shape) ----------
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
  return wrapState(raw);
}
async function guardLines(env) {
  await guardFlush(env);
  const v = await env.STATE.get("guard:log");
  return v ? JSON.parse(v) : [];
}

// ---------- mocked network ----------
let espnCafEvents = [];
let detailsMode = "live";
let bundleKoMs = Date.now(), bundleStarted = true;
const posted = []; // captured Buffer post texts
const espnEv = (e) => ({
  id: e.id, date: new Date(e.koMs).toISOString(),
  status: { type: { state: e.st, name: e.st === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED", detail: e.detail || "" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
});
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/scoreboard/);
    const lg = m ? m[1] : "";
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: lg === "caf.champions" ? "CAF Champions League" : lg }], events: lg === "caf.champions" ? espnCafEvents.map(espnEv) : [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [{ id: FM_ID, home: { name: YANGA }, away: { name: MCA }, status: { utcTime: new Date(bundleKoMs).toISOString(), started: bundleStarted, ongoing: bundleStarted, finished: false } }] }] }) };
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const det = { header: { teams: [{ name: YANGA, score: 0 }, { name: MCA, score: 0 }], status: { started: detailsMode === "live", finished: false, utcTime: new Date(bundleKoMs).toISOString() } } };
    return { ok: true, status: 200, json: async () => det };
  }
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
};

const koStateKey = (id, koMs) => koKey({ date: new Date(koMs).toISOString(), id });

// ---------- (1) Fix 2: a posted detector KO logs ko_posted (why/via/age) ----------
// Non-dry, KO 5 min ago, FotMob live, Buffer answers first.
{
  const koMs = Date.now() - 5 * 60000;
  bundleKoMs = koMs; bundleStarted = true; detailsMode = "live";
  espnCafEvents = [{ id: ESPN_ID, home: YANGA, away: MCA, koMs, st: "in", detail: "5'" }];
  const env = makeEnv({}, { [koStateKey(ESPN_ID, koMs)]: "pre", [koHeldKey(ymdOf(koMs), ESPN_ID)]: "1" });
  const mark0 = posted.length;
  const out = await kickoffTick(env, false);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("G1 detector KO posts live (posted:true)", !!row && row.posted === true, JSON.stringify(row));
  ok("G2 Buffer received the KO caption", posted.length - mark0 === 1 && (posted[mark0] || "").includes("انطلاق المباراة"), JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 40))));
  const lines = await guardLines(env);
  const kp = lines.find((l) => l.what === "ko_posted");
  ok("G3 ko_posted line exists", !!kp, JSON.stringify(lines.map((l) => l.what)));
  ok("G4 ko_posted carries why=flip", !!kp && (kp.issues || []).some((i) => i === "why=flip"), JSON.stringify(kp && kp.issues));
  ok("G5 ko_posted carries via= + age_min=5", !!kp && (kp.issues || []).some((i) => String(i).startsWith("via=")) && (kp.issues || []).some((i) => i === "age_min=5"), JSON.stringify(kp && kp.issues));
  ok("G6 ko:posted: marker written on the verified post", (await env.STATE.get(koPostedKey(ymdOf(koMs), ESPN_ID))) === "1");
  ok("G7 held marker deleted once the KO posts", (await env.STATE.get(koHeldKey(ymdOf(koMs), ESPN_ID))) === null, JSON.stringify(await env.STATE.get(koHeldKey(ymdOf(koMs), ESPN_ID))));
}

// ---------- (2) Fix 3: logTickSkips surfaces the new skip reasons ----------
// Direct unit: the scheduler wires logTickSkips(env, "ko", ko) onto
// kickoffTick's out — every reason below used to be dropped silently.
{
  const env = makeEnv({});
  await guardFlush(env); // drain any earlier lines
  await logTickSkips(env, "ko", [
    { home: YANGA, away: MCA, lg: "caf.champions", skip: "disabled" },
    { home: "MC Alger", away: "Al Ahly", lg: "caf.champions", skip: "truth_not-started" },
    { home: "CR Belouizdad", away: "JS Kabylie", lg: "caf.champions", skip: "truth_postponed-late" },
    { home: "USM Alger", away: "ES Sétif", lg: "caf.champions", skip: "truth_finished" },
    { home: "Espérance de Tunis", away: "Pyramids", lg: "caf.champions", skip: "truth_absent" },
  ]);
  const lines = await guardLines(env);
  const skips = lines.filter((l) => l.what === "ko_skip").map((l) => l.text);
  ok("H1 disabled surfaces as ko_skip", skips.some((t) => t.includes("skip=disabled")), JSON.stringify(skips));
  ok("H2 truth_not-started surfaces as ko_skip", skips.some((t) => t.includes("skip=truth_not-started")), JSON.stringify(skips));
  ok("H3 truth_postponed-late surfaces as ko_skip", skips.some((t) => t.includes("skip=truth_postponed-late")), JSON.stringify(skips));
  ok("H4 truth_finished surfaces as ko_skip", skips.some((t) => t.includes("skip=truth_finished")), JSON.stringify(skips));
  ok("H5 truth_absent surfaces as ko_skip", skips.some((t) => t.includes("skip=truth_absent")), JSON.stringify(skips));
}

// ---------- (3) Fix 3 end-to-end: ENABLED=false produces a visible disabled skip ----------
// Non-dry (dry skips the ENABLED gate by design); the tick stops before any
// claim or publish, so no Buffer/DO traffic is needed beyond the state read.
{
  const koMs = Date.now() - 5 * 60000;
  bundleKoMs = koMs; bundleStarted = true; detailsMode = "live";
  espnCafEvents = [{ id: ESPN_ID, home: YANGA, away: MCA, koMs, st: "in", detail: "5'" }];
  const env = makeEnv({ ENABLED: "false" }, { [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, false);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("I1 ENABLED=false => skip=disabled (not a silent drop)", !!row && row.skip === "disabled", JSON.stringify(row));
  await logTickSkips(env, "ko", out);
  const lines = await guardLines(env);
  ok("I2 disabled skip reaches the guard log", lines.some((l) => l.what === "ko_skip" && l.text.includes("skip=disabled")), JSON.stringify(lines.map((l) => l.what)));
}

console.log(`\nyanga-mca-ko-logging: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
