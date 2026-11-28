// test-yanga-mca-img-degrade-2026-11-28.mjs — Yanga–MCA KO miss, Fix 5
// (Fable diagnosis, Jenny-verified 28 Nov 2026).
//
// The incident: the Yanga–MCA lineup post was BLOCKED 3× by bufferPost's
// pre-publish guard over img:Mohamed Bangoura + img:Zakaria Naidji. The
// lineup card URL carries player names as Cloudinary text layers; the
// guard decodes those layers and flags the Latin names, and the whole post
// died on a headshot. (Betis' lineup died the same way over ONE image.)
//
// Fix 5 (contract): img:* issues DEGRADE — publish with the available
// images, or text-only + a <kind>_img_degraded line — never block. Only
// mangled names / a Latin caption still block (the text guard is untouched).
//
// Harness: p1p2-dedupe's makeDo + wrapState env, Buffer stub capturing the
// full request body (so the test proves the degraded post carries NO image).
// Run: node test-yanga-mca-img-degrade-2026-11-28.mjs (exit 1 on any FAIL)
import {
  bufferPost, send2, guardFlush, wrapState,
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

const bufferBodies = []; // full Buffer request bodies, in order
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("api.buffer.com")) {
    bufferBodies.push(String(opts?.body || ""));
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
};

// A lineup-card URL whose text layers carry the two incident headshots as
// Latin names — the exact shape that blocked Yanga–MCA 3×.
const BAD_CARD = "https://res.cloudinary.com/demo/image/upload/l_text:arial_40:Mohamed%20Bangoura,w_300/l_text:arial_40:Zakaria%20Naidji,w_300/sample.jpg";
const GOOD_CARD = "https://res.cloudinary.com/demo/image/upload/sample.jpg";
const AR_TEXT = "📋 التشكيلة الرسمية | يانغ أفريكانز × مولودية الجزائر\n🏆 دوري أبطال إفريقيا\n\nالجزائر 14:00 | غرينتش 13:00 | السعودية 16:00";
const LATIN_TEXT = "📋 التشكيلة الرسمية | Young Africans × MC Alger\n🏆 دوري أبطال إفريقيا";

// ---------- (1) Fix 5: image-layer issues degrade to a text-only post ----------
{
  const env = makeEnv();
  const mark0 = bufferBodies.length;
  const r = await bufferPost(env, AR_TEXT, BAD_CARD);
  ok("J1 bad image layers do NOT block (bufferPost returns true)", r === true, JSON.stringify(r));
  ok("J2 the degraded post went out text-only (no card URL in the Buffer body)", bufferBodies.length - mark0 === 1 && !bufferBodies[mark0].includes("res.cloudinary.com"), bufferBodies[mark0]?.slice(0, 200));
  ok("J3 the degraded post still carries the Arabic caption", bufferBodies.length - mark0 === 1 && bufferBodies[mark0].includes("التشكيلة الرسمية"), bufferBodies[mark0]?.slice(0, 200));
  const lines = await guardLines(env);
  const dg = lines.find((l) => l.what === "img_degraded");
  ok("J4 img_degraded line names both headshots", !!dg && String(dg.issues || []).includes("img:Mohamed Bangoura") && String(dg.issues || []).includes("img:Zakaria Naidji"), JSON.stringify(dg && dg.issues));
  ok("J5 no guard_block line for the degraded post", !lines.some((l) => l.what === "blocked"));
}

// ---------- (2) Fix 5: the kind tag rides through (lineup_img_degraded) ----------
{
  const env = makeEnv();
  const out = [];
  const r = await send2(env, "lineup", AR_TEXT, false, out, BAD_CARD);
  ok("K1 send2 lineup with bad image layers delivers", r.delivered === true, JSON.stringify(r));
  const lines = await guardLines(env);
  ok("K2 the line is lineup_img_degraded (acceptance name)", lines.some((l) => l.what === "lineup_img_degraded" && String(l.issues || []).includes("img:Mohamed Bangoura")), JSON.stringify(lines.map((l) => l.what)));
}

// ---------- (3) Fix 5 controls: a good card still posts WITH its image ----------
// (the degrade must not strip healthy cards), and a Latin caption still blocks.
{
  const env = makeEnv();
  const mark0 = bufferBodies.length;
  const r = await bufferPost(env, AR_TEXT, GOOD_CARD);
  ok("L1 good card posts with its image", r === true && bufferBodies.length - mark0 === 1 && bufferBodies[mark0].includes("res.cloudinary.com"), bufferBodies[mark0]?.slice(0, 200));
  const lines = await guardLines(env);
  ok("L2 no img_degraded line for a good card", !lines.some((l) => l.what === "img_degraded"));
}
{
  const env = makeEnv();
  const mark0 = bufferBodies.length;
  const r = await bufferPost(env, LATIN_TEXT, GOOD_CARD);
  ok("L3 Latin caption STILL blocks (guard_block, text guard untouched)", r === "guard_block", JSON.stringify(r));
  ok("L4 blocked Latin caption never reaches Buffer", bufferBodies.length === mark0);
  const lines = await guardLines(env);
  ok("L5 blocked line carries the latin-letters issue", lines.some((l) => l.what === "blocked" && String(l.issues || []).includes("latin-letters")), JSON.stringify(lines.map((l) => [l.what, l.issues])));
}

console.log(`\nyanga-mca-img-degrade: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
