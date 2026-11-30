// test-perfile-p72-shapeless-hermoso-2026-11-30 — per-file fix wave, agent g72
// Range: worker.js L7336–7450 @ eb7ff1bd (chunk goalbot-p72: shapelessPost tail +
// hermosoPost + pubHealth head). Four defects, all node-proven on pristine bytes:
//
//  F1 (A) shapelessPost never returned the "budget" sentinel: a pre-send
//     subrequest-budget error returned plain `false`, while woop/zernio/
//     buffer/hermoso all return "budget" (L6908/L6976/L7541/L7446) and the
//     chain (bufferPost, `r === "budget"`) + every caller (feed :6052,
//     koPublish :8931, mcPublish :10783) key off it. A budget failure on the
//     LAST leg was misclassified as an ordinary publish failure, so the feed
//     caller fell through to the Make fallback instead of holding the
//     high-water mark (Bellingham 66' swallow, same family as the 2026-11-22
//     Real Madrid FT loss the sentinel was built for).
//  F2 (B) shapelessPost POST -> 5xx burned a free-plan slot: only 400/422
//     reset `counted`, so a server error that created nothing incremented
//     sday toward the 10/day cap.
//  F3 (B) shapelessPost media-upload PUT -> 429 set no sskip (only 401/403
//     did), so every tick retried the upload at once; the POST 429 next door
//     does back off.
//  F4 (B) hermosoPost "partially_published" with no decisive facebook result
//     fell into the cancel-or-assume branch: a successful DELETE returned
//     `false`, so the next leg re-published a post that had partly gone out.
//     Now assumed published, same rule as "indeterminate" (never risk a dup).
//
// Harness: real exported functions, stubbed fetch + KV (same shape as
// test-subrequest-budget-2026-11-25.mjs). kvCacheClear() between scenarios:
// wrapState keeps a module-level isolate cache (KVRC) for the *skip keys,
// so one scenario's sskip would otherwise leak into the next env.
import { shapelessPost, hermosoPost, bufferPost, wrapState, kvCacheClear } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

// ---------- mock Durable Object (minimal kc_* surface) ----------
function makeDo() {
  const st = new Map();
  async function handle(b) {
    if (b.op === "kc_incr") { const k = "kc:" + b.k; const v = (st.has(k) ? parseInt(st.get(k).v) : 0) + 1; st.set(k, { v: String(v) }); return { ok: true, v }; }
    if (b.op === "kc_claim") { const k = "kc:" + b.k; const e = st.get(k); if (e && (!e.e || e.e > Date.now())) return { ok: false, v: e.v }; st.set(k, { v: String(b.v || "1"), e: Date.now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || [])) { const e = st.get("kc:" + k); if (e && (!e.e || e.e > Date.now()) && !e.tomb) m[k] = { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_stats") return { ok: true, lvl: 0, pct: { q: 0 } };
    return { ok: true };
  }
  const stub = { fetch: async (_u, o) => ({ json: async () => handle(JSON.parse(o.body)) }) };
  return { QUOTA: { idFromName: () => "page", get: () => stub } };
}
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  const { QUOTA } = makeDo();
  return wrapState({ ...vars, STATE, QUOTA, _store: store });
}
const dayK = () => "sday:" + new Date().toISOString().slice(0, 10);
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => j });
const imgResp = () => ({ ok: true, status: 200, headers: { get: (h) => (h.toLowerCase() === "content-type" ? "image/jpeg" : null) }, arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff]), json: async () => ({}) });

let mode = "";
let deletes = 0;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("shapelessai.com/api/posts") && opts?.method === "DELETE") { deletes++; return jsonResp({}, 200); }
  if (mode === "budget-post" && u.includes("shapelessai.com/api/posts")) throw new Error("Too many subrequests by single Worker invocation");
  if (mode === "budget-media" && u === "https://example.com/a.jpg") throw new Error("Too many subrequests by single Worker invocation");
  if (mode === "s500" && u.includes("shapelessai.com/api/posts")) return jsonResp({ error: "boom" }, 500);
  if (mode === "s400" && u.includes("shapelessai.com/api/posts")) return jsonResp({ error: "bad" }, 400);
  if (mode === "upload429") {
    if (u === "https://example.com/a.jpg") return imgResp();
    if (u.includes("/studio/attachments/")) return jsonResp({}, 429);
  }
  if (mode === "upload401") {
    if (u === "https://example.com/a.jpg") return imgResp();
    if (u.includes("/studio/attachments/")) return jsonResp({}, 401);
  }
  if (mode === "happy" && u.includes("shapelessai.com/api/posts")) return jsonResp({ id: "s1", status: "published" });
  if (mode === "hermoso-partial" && u.includes("app.hermoso.ai/v1/posts") && opts?.method === "POST") return jsonResp({ id: "h1", status: "partially_published" });
  if (mode === "hermoso-partial" && u.includes("app.hermoso.ai/v1/posts/") && opts?.method === "DELETE") { deletes++; return jsonResp({}, 200); }
  if (mode === "hermoso-failed" && u.includes("app.hermoso.ai/v1/posts") && opts?.method === "POST") return jsonResp({ id: "h1", status: "failed", error: "nope" });
  if (mode === "hermoso-budget" && u.includes("app.hermoso.ai/v1/posts")) throw new Error("Too many subrequests by single Worker invocation");
  throw new Error("unexpected fetch: " + u);
};
const TEXT = "Test post for perfile p72";

// F1: shapelessPost POST throws a pre-send budget error -> "budget", no slot burned
mode = "budget-post"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await shapelessPost(env, TEXT, "", "", "post");
  check("F1 shapeless budget error returns \"budget\"", r === "budget", JSON.stringify(r));
  check("F1 no sday slot burned", (await env.STATE.get(dayK())) === null, await env.STATE.get(dayK())); }
// F1b: budget error on the MEDIA fetch (also pre-send) -> "budget" as well
mode = "budget-media"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await shapelessPost(env, TEXT, "https://example.com/a.jpg", "", "post");
  check("F1b shapeless media-phase budget error returns \"budget\"", r === "budget", JSON.stringify(r)); }
// F2: POST -> 500 burns no slot (400 pins the pre-existing behaviour)
mode = "s500"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await shapelessPost(env, TEXT, "", "", "post");
  check("F2 shapeless 500 returns false", r === false, JSON.stringify(r));
  check("F2 shapeless 500 burns no sday slot", (await env.STATE.get(dayK())) === null, await env.STATE.get(dayK())); }
mode = "s400"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await shapelessPost(env, TEXT, "", "", "post");
  check("F2b shapeless 400 returns false, no slot (pre-existing)", r === false && (await env.STATE.get(dayK())) === null, JSON.stringify(r)); }
// F3: upload PUT -> 429 sets sskip (401 pins the pre-existing behaviour)
mode = "upload429"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await shapelessPost(env, TEXT, "https://example.com/a.jpg", "", "post");
  check("F3 shapeless upload 429 returns false", r === false, JSON.stringify(r));
  check("F3 shapeless upload 429 sets sskip", (await env.STATE.get("sskip")) === "429", await env.STATE.get("sskip")); }
mode = "upload401"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await shapelessPost(env, TEXT, "https://example.com/a.jpg", "", "post");
  check("F3b shapeless upload 401 sets sskip auth (pre-existing)", (await env.STATE.get("sskip")) === "auth 401", await env.STATE.get("sskip")); }
// F4: hermoso partially_published, no fb result -> assumed published, NO delete attempted
mode = "hermoso-partial"; kvCacheClear(); deletes = 0;
{ const env = makeEnv({ HERMOSO_ON: "true", HERMOSO_KEY: "k" });
  const r = await hermosoPost(env, TEXT, "", "", "post");
  check("F4 hermoso partially_published assumed published", r && r.ok === true, JSON.stringify(r));
  check("F4 no DELETE attempted for partially_published", deletes === 0, "deletes=" + deletes);
  check("F4 no herr recorded", (await env.STATE.get("herr")) === null, await env.STATE.get("herr")); }
// F4b: hermoso failed still returns false (branch order guard)
mode = "hermoso-failed"; kvCacheClear();
{ const env = makeEnv({ HERMOSO_ON: "true", HERMOSO_KEY: "k" });
  const r = await hermosoPost(env, TEXT, "", "", "post");
  check("F4b hermoso failed returns false", r === false, JSON.stringify(r)); }
// Controls: sibling budget sentinel + happy paths unchanged
mode = "hermoso-budget"; kvCacheClear();
{ const env = makeEnv({ HERMOSO_ON: "true", HERMOSO_KEY: "k" });
  check("C1 hermoso budget error still returns \"budget\"", (await hermosoPost(env, TEXT, "", "", "post")) === "budget"); }
mode = "happy"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await shapelessPost(env, TEXT, "", "", "post");
  check("C2 shapeless published returns {ok:true}", r && r.ok === true && r.as === "post", JSON.stringify(r));
  check("C2 shapeless published burns one slot", (await env.STATE.get(dayK())) === "1", await env.STATE.get(dayK())); }
// Chain level (F1 consequence): every other leg off, shapeless hits budget -> bufferPost returns "budget"
// NOTE: bufferPost runs guardText first, which blocks Latin-letter captions,
// so the chain probes use an Arabic caption (leg-level probes above bypass it).
const AR_TEXT = "هدف! ريال مدريد يتقدم على برشلونة";
mode = "budget-post"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await bufferPost(env, AR_TEXT, "", "", "post");
  check("F1c bufferPost chain returns \"budget\" when shapeless hits budget", r === "budget", JSON.stringify(r)); }
mode = "happy"; kvCacheClear();
{ const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k" });
  const r = await bufferPost(env, AR_TEXT, "", "", "post");
  check("C3 bufferPost chain returns true when shapeless publishes", r === true, JSON.stringify(r)); }
// Source pin: the chain + the sentinel contract (same pin style as test-subrequest-budget F10/F11)
check("PIN bufferPost chain checks r === \"budget\"", src.includes('if (r === "budget") { ok = "budget"; break; }'));
check("PIN isPreSendErr contract says every leg returns the sentinel", src.includes("Any leg that hits this returns the \"budget\" sentinel"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
