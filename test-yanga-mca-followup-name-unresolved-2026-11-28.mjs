// test-yanga-mca-followup-name-unresolved-2026-11-28.mjs — Yanga–MCA follow-up wave 2,
// Opus Fix 3 second half (Opus independent verdict, Jenny-verified 28 Nov 2026).
//
// The incident: the Yanga–MCA lineup was BLOCKED 3× over img:Mohamed Bangoura
// + img:Zakaria Naidji — Latin player names surviving untranslated into the
// emerald card URL. PR #97 (Fix 5) made img issues DEGRADE instead of
// blocking, and the degrade line (<kind>_img_degraded) says WHAT failed —
// but nothing names WHOSE name is untranslated, so the dictionary gap never
// gets fixed, it just gets papered over every time.
//
// Fix 3 second half (P2): when a LINEUP post degrades on img issues,
// bufferPost additionally logs lineup_name_unresolved with the unresolved
// names, so the gap is trackable and fixable. Other kinds degrade for other
// reasons (bad crest, dead URL) and get no such line.
//
// Harness: img-degrade test's makeDo + wrapState env + Buffer stub.
// Run: node test-yanga-mca-followup-name-unresolved-2026-11-28.mjs (exit 1 on any FAIL)
import {
  bufferPost, guardFlush, wrapState,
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
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("api.buffer.com")) {
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
};

// A lineup-card URL whose text layers carry the two incident headshots as
// Latin names — the exact shape that blocked Yanga–MCA 3×.
const BAD_CARD = "https://res.cloudinary.com/demo/image/upload/l_text:arial_40:Mohamed%20Bangoura,w_300/l_text:arial_40:Zakaria%20Naidji,w_300/sample.jpg";
const GOOD_CARD = "https://res.cloudinary.com/demo/image/upload/sample.jpg";
const AR_TEXT = "📋 التشكيلة الرسمية | يانغ أفريكانز × مولودية الجزائر\n🏆 دوري أبطال إفريقيا\n\nالجزائر 14:00 | غرينتش 13:00 | السعودية 16:00";

// ---------- (1) lineup degrade names the unresolved names ----------
{
  const env = makeEnv();
  const r = await bufferPost(env, AR_TEXT, BAD_CARD, "", "post", { imgDegradedWhat: "lineup_img_degraded" });
  ok("D1 bad lineup card still posts (degrade, not block)", r === true, JSON.stringify(r));
  const lines = await guardLines(env);
  const deg = lines.find((l) => l.what === "lineup_img_degraded");
  ok("D2 lineup_img_degraded line exists", !!deg, JSON.stringify(lines.map((l) => l.what)));
  const un = lines.find((l) => l.what === "lineup_name_unresolved");
  ok("D3 lineup_name_unresolved line exists", !!un, JSON.stringify(lines.map((l) => l.what)));
  ok("D4 unresolved line names Bangoura", !!un && (un.issues || []).some((i) => String(i).includes("Mohamed Bangoura")), JSON.stringify(un && un.issues));
  ok("D5 unresolved line names Naidji", !!un && (un.issues || []).some((i) => String(i).includes("Zakaria Naidji")), JSON.stringify(un && un.issues));
}

// ---------- (2) other kinds degrade WITHOUT the name line ----------
{
  const env = makeEnv();
  const r = await bufferPost(env, AR_TEXT, BAD_CARD, "", "post", { imgDegradedWhat: "ko_img_degraded" });
  ok("D6 bad KO card still posts", r === true, JSON.stringify(r));
  const lines = await guardLines(env);
  ok("D7 ko_img_degraded line exists", lines.some((l) => l.what === "ko_img_degraded"), JSON.stringify(lines.map((l) => l.what)));
  ok("D8 no lineup_name_unresolved for a KO degrade", !lines.some((l) => l.what === "lineup_name_unresolved"), JSON.stringify(lines.map((l) => l.what)));
}
{
  const env = makeEnv();
  const r = await bufferPost(env, AR_TEXT, BAD_CARD);
  ok("D9 bad card, no kind given, still posts (generic degrade)", r === true, JSON.stringify(r));
  const lines = await guardLines(env);
  ok("D10 generic img_degraded line exists", lines.some((l) => l.what === "img_degraded"), JSON.stringify(lines.map((l) => l.what)));
  ok("D11 no lineup_name_unresolved without a lineup kind", !lines.some((l) => l.what === "lineup_name_unresolved"), JSON.stringify(lines.map((l) => l.what)));
}

// ---------- (3) a clean lineup card logs nothing ----------
{
  const env = makeEnv();
  const r = await bufferPost(env, AR_TEXT, GOOD_CARD, "", "post", { imgDegradedWhat: "lineup_img_degraded" });
  ok("D12 good lineup card posts", r === true, JSON.stringify(r));
  const lines = await guardLines(env);
  ok("D13 no degrade lines for a clean card", !lines.some((l) => l.what === "lineup_img_degraded" || l.what === "lineup_name_unresolved"), JSON.stringify(lines.map((l) => l.what)));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
