// test-followup-d-kopublish-ap-story-2026-11-30.mjs — follow-up (d) (goalbot
// worker.js koPublish, L8805+ at head a0d04e03).
//
// F1 (CONFIRMED, live): koPublish had the identical AP-story omission as
// g59-F2. The chain leg and the Make leg both call postStory when top=true;
// the AP-accepted leg returned { via: "ap_accepted" } with no story, so a
// KO (or mustCover/manual goal/FT/HT via mcPublish) that went out through the
// ActivePieces overflow leg silently lost its story. Fix: the same postStory
// line as the Make leg, in the AP leg, mirroring PR #160's F2 fix shape
// (one line, same gate, same args).
// Harness: same as test-g59-feed-out-2026-11-30.mjs (Map KV, mock DO,
// Buffer + webhook stubs). No live network. koPublish is driven directly.
// The story itself cannot complete in this harness (text-only post: no story
// image, storyPublish releases the slot) — the observable boundary is the
// sp_check call, exactly as in g59's F2 proof.
// Each scenario FAILS on main a0d04e03 and PASSES with the fix where marked
// (verified by stash round-trip). Run: node test-followup-d-kopublish-ap-story-2026-11-30.mjs
import { koPublish } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

let spCalls = [];
let bufferMode = "fail"; // ok | fail
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op && String(b.op).startsWith("sp_")) spCalls.push([b.op, b.kind || "", String((b.item && b.item.text) || "").slice(0, 40)]);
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
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("api.buffer.com")) {
    if (bufferMode === "fail") return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("example.com/ap-fail")) return new Response("refused", { status: 500 });
  if (u.includes("example.com/ap")) return new Response("ok", { status: 200 });
  if (u.includes("example.com/make")) return new Response("refused", { status: 500 });
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.com/make" };
const monthKey = () => new Date().toISOString().slice(0, 7);
const KO_AR = "انطلاق المباراة ⚽\nريال مدريد × برشلونة — الدوري الإسباني";
const EV = { id: "fm7000001", home: "Real Madrid", away: "Barcelona", lgName: "La Liga", date: new Date().toISOString() };
const spCheck = () => spCalls.filter((c) => c[0] === "sp_check");

// ---------- F1: AP-accepted leg posts the story like Make does ----------
console.log("== F1 ap_accepted: story posted (sp_check) ==");
{
  bufferMode = "fail"; spCalls = [];
  const env = makeEnv({ ...BASE_ENV, AP_WEBHOOK: "https://example.com/ap", AP_OVERFLOW: "true" });
  env.QUOTA = makeDo().QUOTA;
  await env.STATE.put("count:" + monthKey(), "480"); // monthly cap spent -> AP overflow fires
  const res = await koPublish(env, KO_AR, "", true, EV, "ko", "detector");
  check("F1 AP-accepted returns ap_accepted", res && res.via === "ap_accepted", JSON.stringify(res));
  check("F1 AP-accepted fires exactly one sp_check (kind ko)", spCheck().length === 1 && spCheck()[0][1] === "ko", JSON.stringify(spCalls));
}

// ---------- Controls: Make + chain legs already post the story ----------
console.log("== Controls: Make + chain legs post the story ==");
{
  bufferMode = "fail"; spCalls = [];
  const env = makeEnv({ ...BASE_ENV, MAKE_WEBHOOK: "https://example.com/ap" }); // AP off, Make accepts
  env.QUOTA = makeDo().QUOTA;
  const res = await koPublish(env, KO_AR, "", true, EV, "ko", "detector");
  check("C1 Make-accepted returns make_accepted", res && res.via === "make_accepted", JSON.stringify(res));
  check("C1 Make-accepted fires exactly one sp_check (kind ko)", spCheck().length === 1 && spCheck()[0][1] === "ko", JSON.stringify(spCalls));
}
{
  bufferMode = "ok"; spCalls = [];
  const env = makeEnv({ ...BASE_ENV });
  env.QUOTA = makeDo().QUOTA;
  const res = await koPublish(env, KO_AR, "", true, EV, "ko", "detector");
  check("C2 Chain returns chain:buffer", res && res.via === "chain:buffer", JSON.stringify(res));
  check("C2 Chain fires exactly one sp_check (kind ko)", spCheck().length === 1 && spCheck()[0][1] === "ko", JSON.stringify(spCalls));
}

// ---------- Guards: no story when top=false, or when AP refuses ----------
console.log("== Guards: top=false and ap_failed post no story ==");
{
  bufferMode = "fail"; spCalls = [];
  const env = makeEnv({ ...BASE_ENV, AP_WEBHOOK: "https://example.com/ap", AP_OVERFLOW: "true" });
  env.QUOTA = makeDo().QUOTA;
  await env.STATE.put("count:" + monthKey(), "480");
  const res = await koPublish(env, KO_AR, "", false, EV, "ko", "detector");
  check("G1 AP-accepted with top=false still returns ap_accepted", res && res.via === "ap_accepted", JSON.stringify(res));
  check("G1 top=false fires no sp_check (gate preserved)", spCheck().length === 0, JSON.stringify(spCalls));
}
{
  bufferMode = "fail"; spCalls = [];
  const env = makeEnv({ ...BASE_ENV, AP_WEBHOOK: "https://example.com/ap-fail", AP_OVERFLOW: "true" });
  env.QUOTA = makeDo().QUOTA;
  await env.STATE.put("count:" + monthKey(), "480");
  const res = await koPublish(env, KO_AR, "", true, EV, "ko", "detector");
  check("G2 AP-refused returns ap_failed", res && res.via === "ap_failed", JSON.stringify(res));
  check("G2 ap_failed fires no sp_check", spCheck().length === 0, JSON.stringify(spCalls));
}

// ---------- Source-level: koPublish now has 3 postStory call sites ----------
console.log("== Source: koPublish postStory call sites ==");
{
  const body = src.slice(src.indexOf("async function koPublish"), src.indexOf("function fmKoEvent"));
  const n = (body.match(/await postStory\(env, \{ kind: "ko", big: true \}, ar\.split\("\\n"\)\[0\], image\);/g) || []).length;
  check("S1 koPublish has 3 identical postStory call sites (chain + AP + Make)", n === 3, "found " + n);
  const apLeg = body.slice(body.indexOf('await rec(apRes.postId, "ap_accepted")'), body.indexOf('return { via: "ap_accepted"'));
  check("S2 AP leg calls postStory between rec() and its return", apLeg.includes("await postStory(env"), apLeg.slice(0, 200));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
