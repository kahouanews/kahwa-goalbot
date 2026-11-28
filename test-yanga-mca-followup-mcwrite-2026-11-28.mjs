// test-yanga-mca-followup-mcwrite-2026-11-28.mjs — Yanga–MCA follow-up wave 2, Opus Fix 4
// (Opus independent verdict, Jenny-verified 28 Nov 2026).
//
// The incident: the Yanga–MCA lineup was BLOCKED 3× (img guard), and because
// the mcday record was gated on send2Ok, NO coverage record existed — so
// mustCoverTick never covered the match, the mcGet rescue could not fire,
// and lineupKoWatch found nothing to alert on. One guard block cost three
// safety nets.
//
// Fix 4 (P1): the mcday record is seeded once the lineup was BUILT (gate,
// XI, unavailable, truth all passed), INDEPENDENT of send2Ok; the record
// carries luPosted (did the lineup actually go out); only lineupKoWatch's
// alert WORDING consults luPosted. The lu: marker stays gated on delivery
// (a failed send2 must not block the retry).
//
// Harness: p1p2-dedupe's makeDo + wrapState env (real DO-claim path).
// Run: node test-yanga-mca-followup-mcwrite-2026-11-28.mjs (exit 1 on any FAIL)
import {
  mcWrite, mcGet, mcDay, lineupKoWatch, guardFlush, wrapState,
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
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return v; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.invalid/make2", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", MAKE_WEBHOOK: "https://example.invalid/make", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}
async function guardLines(env) {
  await guardFlush(env);
  const v = await env.STATE.get("guard:log");
  return v ? JSON.parse(v) : [];
}
// FotMob is unreachable in this test (404 everywhere) — fixtureTruth then
// resolves "absent", which is not a block/suspend/postponed-late state, so
// the watchdog's truth-check block emits no extra lines.
globalThis.fetch = async () => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" });

const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
const YANGA = "Young Africans", MCA = "MC Alger";
const ESPN_ID = "401932181";
const recFor = (koMinAgo, luPosted) => {
  const koMs = Date.now() - koMinAgo * 60000;
  const rec = { day: ymdOf(Date.now()), espnId: ESPN_ID, fmId: "6530901", home: YANGA, away: MCA, lg: "caf.champions", lgAr: "دوري أبطال إفريقيا", ko: new Date(koMs).toISOString() };
  if (luPosted !== undefined) rec.luPosted = luPosted;
  return rec;
};

// ---------- (1) mcWrite round-trips the luPosted flag ----------
{
  const env = makeEnv();
  const rec = recFor(20, false);
  await mcWrite(env, rec);
  const got = await mcGet(env, rec.day, ESPN_ID);
  ok("A1 mcGet returns the record with luPosted:false", !!got && got.luPosted === false, JSON.stringify(got));
  const day = await mcDay(env, rec.day);
  ok("A2 mcDay includes the record with luPosted:false", day.some((r) => r.espnId === ESPN_ID && r.luPosted === false), JSON.stringify(day.map((r) => r.luPosted)));
}
{
  const env = makeEnv();
  const rec = recFor(20, true);
  await mcWrite(env, rec);
  const got = await mcGet(env, rec.day, ESPN_ID);
  ok("A3 mcGet returns the record with luPosted:true", !!got && got.luPosted === true, JSON.stringify(got));
}

// ---------- (2) watchdog wording branches on luPosted ----------
{
  const env = makeEnv();
  await mcWrite(env, recFor(20, false));
  const out = await lineupKoWatch(env, true);
  const row = out.find((x) => x.espnId === ESPN_ID);
  ok("A4 luPosted:false record still alerts (watch=alert)", !!row && row.watch === "alert", JSON.stringify(row));
  const lines = await guardLines(env);
  const alert = lines.find((l) => l.what === "lineup_no_ko");
  ok("A5 luPosted:false wording says NOT posted", !!alert && alert.text.includes("lineup built but NOT posted (cap/guard)"), JSON.stringify(lines.map((l) => l.what + ": " + String(l.text).slice(0, 80))));
}
{
  const env = makeEnv();
  await mcWrite(env, recFor(20, true));
  await lineupKoWatch(env, true);
  const lines = await guardLines(env);
  const alert = lines.find((l) => l.what === "lineup_no_ko");
  ok("A6 luPosted:true wording says lineup posted", !!alert && alert.text.includes("lineup posted, no KO"), JSON.stringify(lines.map((l) => l.what + ": " + String(l.text).slice(0, 80))));
}
{
  const env = makeEnv();
  await mcWrite(env, recFor(20, undefined)); // old record: no luPosted field
  await lineupKoWatch(env, true);
  const lines = await guardLines(env);
  const alert = lines.find((l) => l.what === "lineup_no_ko");
  ok("A7 old record (no luPosted) reads as posted (back-compat)", !!alert && alert.text.includes("lineup posted, no KO"), JSON.stringify(lines.map((l) => l.what + ": " + String(l.text).slice(0, 80))));
}

// ---------- (3) the 10–40 min alert window is untouched ----------
{
  const env = makeEnv();
  await mcWrite(env, recFor(5, false));
  const out = await lineupKoWatch(env, true);
  ok("A8 KO 5 min ago does not alert (window starts at 10)", !out.some((x) => x.espnId === ESPN_ID && x.watch === "alert"), JSON.stringify(out.map((x) => x.watch)));
}
{
  const env = makeEnv();
  await mcWrite(env, recFor(50, false));
  const out = await lineupKoWatch(env, true);
  ok("A9 KO 50 min ago does not alert (window ends at 40)", !out.some((x) => x.espnId === ESPN_ID && x.watch === "alert"), JSON.stringify(out.map((x) => x.watch)));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
