// test-perfile-g71-2026-11-30 — per-file fix wave, goalbot part 71 (resume)
// worker.js bufferPost / classifyFbErr / shapelessPost.
// F01 (A) ytRun "budget" hold · F02 classifyFbErr bare-190 / bare-permission
// F03 shapelessPost NaN daily cap · F04 force_log throw after publish
// F05 guardImageUrl computed once per URL · F06 Content-Length fail-fast.
// F07 DROPPED on re-verification: publishAlbum already .slice(0, 10)s albums
// (worker.js L13360), so >10 images can never reach shapelessPost.
// Run: node test-perfile-g71-2026-11-30.mjs
import { bufferPost, shapelessPost, classifyFbErr, guardImageUrl, ytRun, guardFlush, wrapState } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- mock Durable Object + KV (same shape as test-subrequest-budget) ----------
function makeDo() {
  const st = new Map();
  async function handle(b) {
    const K = (k) => "kc:" + k;
    const now = () => Date.now();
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
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  return wrapState({ QUOTA_KEY: "test-quota-key", KV_BUDGET: "false", ...vars, STATE, QUOTA, _store: store });
}

// ---------- counting fetch stub (mode switches per probe) ----------
const counts = {};
const resetCounts = () => { for (const k of Object.keys(counts)) delete counts[k]; };
const bump = (b) => { counts[b] = (counts[b] || 0) + 1; };
let bufferMode = "ok"; // ok | budget-throw
let makeCalls = 0;
let ytFeedMode = "entry"; // entry | empty
let arrayBufferCalls = 0;
let mediaCl = "100"; // Content-Length served for image downloads
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: (h) => h.toLowerCase() === "content-type" ? "application/json" : null }, json: async () => j, text: async () => JSON.stringify(j) });
const mediaResp = () => ({
  ok: true, status: 200,
  headers: { get: (h) => { const k = h.toLowerCase(); if (k === "content-type") return "image/jpeg"; if (k === "content-length") return mediaCl; return null; } },
  arrayBuffer: async () => { arrayBufferCalls++; return new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer; },
  json: async () => ({}),
});
const YT_XML = (pub) => `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:videoId>test123</yt:videoId><title>Real Madrid 3 - 1 Barcelona | Highlights | LaLiga</title><link rel="alternate" href="https://www.youtube.com/watch?v=test123"/><published>${pub}</published></entry></feed>`;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("youtube.com/feeds/videos.xml")) {
    bump("youtube");
    if (ytFeedMode === "entry" && u.includes("UCTv-XvfzLX3i4IGWAm4sbmA")) return { ok: true, status: 200, headers: { get: () => "application/xml" }, text: async () => YT_XML(new Date().toISOString()) };
    return { ok: true, status: 200, headers: { get: () => "application/xml" }, text: async () => `<feed></feed>` };
  }
  if (u.includes("api.buffer.com")) {
    bump("buffer");
    if (bufferMode === "budget-throw") throw new Error("Too many subrequests by single Worker invocation");
    return jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } });
  }
  if (u.includes("make.example")) { makeCalls++; return jsonResp({ accepted: true }); }
  if (u.includes("shapelessai.com/api/studio/attachments/")) { bump("shapeless-upload"); return jsonResp({ attachment: { mediaKey: "mk1" } }); }
  if (u.includes("shapelessai.com/api/posts")) { bump("shapeless-post"); return jsonResp({ id: "s1", status: "published" }); }
  if (u.includes("res.cloudinary.com")) { bump(u.includes("kahwa_good") ? "media-good" : "media-bad"); return mediaResp(); }
  throw new Error("unexpected fetch: " + u);
};

const TEXT = "🔔 انطلاق المباراة: برشلونة ضد بايرن ميونخ — 🏆 دوري أبطال أوروبا";
const GOOD_IMG = "https://res.cloudinary.com/test/image/upload/kahwa_good.jpg";
const BAD_IMG = "https://res.cloudinary.com/test/image/upload/l_text:Cairo_64_700:Hello/co_rgb:FFD400/q_87/kahwa_goal.jpg";

// ---------- F02: classifyFbErr — bare 190 / bare permission dropped ----------
check("F02a 'timeout after 190 retries' is not a dead token", classifyFbErr("timeout after 190 retries") === "other", classifyFbErr("timeout after 190 retries"));
check("F02b 'permission denied writing to KV' is not a Facebook 200", classifyFbErr("permission denied writing to KV") === "other", classifyFbErr("permission denied writing to KV"));
check("F02c '(#190) Invalid OAuth access token' still dead_token_190", classifyFbErr("(#190) Invalid OAuth access token") === "dead_token_190", classifyFbErr("(#190) Invalid OAuth access token"));
check("F02d '(#200) Permissions error' still permission_200", classifyFbErr("(#200) Permissions error") === "permission_200", classifyFbErr("(#200) Permissions error"));
check("F02e 'Error validating access token: Session has expired' still dead_token_190", classifyFbErr("Error validating access token: Session has expired") === "dead_token_190", classifyFbErr("Error validating access token: Session has expired"));
check("F02f '(#368) Temporarily blocked' still checkpoint_368", classifyFbErr("(#368) Temporarily blocked") === "checkpoint_368", classifyFbErr("(#368) Temporarily blocked"));
check("F02g pages_manage_posts still permission_200", classifyFbErr("requires pages_manage_posts scope") === "permission_200", classifyFbErr("requires pages_manage_posts scope"));
check("F02h empty string still ''", classifyFbErr("") === "", JSON.stringify(classifyFbErr("")));

// ---------- F03: shapelessPost NaN daily cap ----------
const dayK = "sday:" + new Date().toISOString().slice(0, 10);
{
  // (a) 10 used + non-numeric SHAPELESS_DAILY: old code computed cap NaN and
  //     let the post through (10 >= NaN is false); fixed code caps at 10.
  await guardFlush(makeEnv());
  resetCounts();
  const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "abc" });
  await env.STATE.put(dayK, "10");
  const r = await shapelessPost(env, TEXT);
  check("F03a sday=10 + SHAPELESS_DAILY='abc': capped, returns false", r === false, String(r));
  check("F03a no Shapeless fetch happened", (counts["shapeless-post"] || 0) === 0, JSON.stringify(counts));
}
{
  // (b) corrupt counter + valid cap: fail safe to 0 used, post proceeds.
  await guardFlush(makeEnv());
  resetCounts();
  const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "10" });
  await env.STATE.put(dayK, "corrupt");
  const r = await shapelessPost(env, TEXT);
  check("F03b sday='corrupt' + cap 10: fails safe to 0, publishes", r && r.ok === true, JSON.stringify(r));
  check("F03b counter advanced to 1", (await env.STATE.get(dayK)) === "1", await env.STATE.get(dayK));
}
{
  // (c) 9 used + non-numeric cap: cap defaults to 10, 9 < 10, publishes.
  await guardFlush(makeEnv());
  resetCounts();
  const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "abc" });
  await env.STATE.put(dayK, "9");
  const r = await shapelessPost(env, TEXT);
  check("F03c sday=9 + SHAPELESS_DAILY='abc': cap defaults to 10, publishes", r && r.ok === true, JSON.stringify(r));
}

// ---------- F06: Content-Length fail-fast (before arrayBuffer) ----------
{
  await guardFlush(makeEnv());
  resetCounts(); arrayBufferCalls = 0; mediaCl = "50000000";
  const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "10" });
  const r = await shapelessPost(env, TEXT, GOOD_IMG);
  check("F06a 50 MB Content-Length image: rejected", r === false, JSON.stringify(r));
  check("F06a body never downloaded (arrayBuffer not called)", arrayBufferCalls === 0, String(arrayBufferCalls));
  check("F06a no upload attempted", (counts["shapeless-upload"] || 0) === 0, JSON.stringify(counts));
  mediaCl = "100";
}
{
  // positive control: small declared size still downloads + publishes.
  await guardFlush(makeEnv());
  resetCounts(); arrayBufferCalls = 0;
  const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "10" });
  const r = await shapelessPost(env, TEXT, GOOD_IMG);
  check("F06b small Content-Length image: publishes", r && r.ok === true, JSON.stringify(r));
  check("F06b body downloaded once", arrayBufferCalls === 1, String(arrayBufferCalls));
}

// ---------- F05: guardImageUrl computed once — degrade keeps the right image ----------
check("F05a bad-layer URL flagged", guardImageUrl(BAD_IMG).length === 1, JSON.stringify(guardImageUrl(BAD_IMG)));
check("F05b clean URL unflagged", guardImageUrl(GOOD_IMG).length === 0, JSON.stringify(guardImageUrl(GOOD_IMG)));
{
  await guardFlush(makeEnv());
  resetCounts(); arrayBufferCalls = 0;
  const env = makeEnv({ SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "10" });
  const r = await bufferPost(env, TEXT, [BAD_IMG, GOOD_IMG]);
  check("F05c bufferPost [bad, good] publishes", r === true, String(r));
  check("F05c good image downloaded once", (counts["media-good"] || 0) === 1, JSON.stringify(counts));
  check("F05c bad image never downloaded (split kept the right URL)", (counts["media-bad"] || 0) === 0, JSON.stringify(counts));
}

// ---------- F04: corrupt sok must not mask a confirmed force_pub publish ----------
// NOTE: the publish must come from a NON-shapeless leg: a successful shapeless
// leg rewrites sok with valid JSON before the force block reads it, so the
// corrupt value would never be seen. Here Buffer publishes while
// force_pub=shapeless, so the force block reads the seeded corrupt sok.
{
  await guardFlush(makeEnv());
  resetCounts();
  const env = makeEnv({ BUFFER_ON: "true", BUFFER_KEY: "k-test" });
  await env.STATE.put("force_pub", "shapeless");
  await env.STATE.put("sok", "not-json"); // corrupt: JSON.parse throws in the old code
  let r = null, threw = null;
  try { r = await bufferPost(env, TEXT, GOOD_IMG); } catch (e) { threw = e; }
  check("F04 corrupt sok + force_pub=shapeless: no throw", threw === null, String(threw && threw.message));
  check("F04 corrupt sok + force_pub=shapeless: still returns true", r === true, String(r));
}

// ---------- F01 (A): ytRun "budget" is a HOLD, not a post ----------
{
  await guardFlush(makeEnv());
  resetCounts(); makeCalls = 0; bufferMode = "budget-throw"; ytFeedMode = "entry";
  const env = makeEnv({ HIGHLIGHTS: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://make.example/hook", BUFFER_ON: "true", BUFFER_KEY: "k-test" });
  await env.STATE.put("ytinit:UCTv-XvfzLX3i4IGWAm4sbmA", "1");
  const out = await ytRun(env, false);
  check("F01a ytRun surfaces the highlights entry", out.length === 1 && out[0].kind === "highlights", JSON.stringify(out));
  check("F01b budget-exhausted chain hit Buffer once and stopped", (counts["buffer"] || 0) === 1, JSON.stringify(counts));
  check("F01c Make fallback NOT called on 'budget'", makeCalls === 0, String(makeCalls));
  // Marker keys derived from the code (ytm:h:<norm teams>, yt:<videoId>) and
  // verified live: on pristine both read "1" here; on patched both are null.
  // (Checked via STATE.get — the wrapped KV memo — not the raw store, which
  // misses writes that go through the DO-mirror batch path.)
  check("F01d no ytm: marker written (video not sealed as posted)", (await env.STATE.get("ytm:h:realmadrid|barcelona")) === null, await env.STATE.get("ytm:h:realmadrid|barcelona"));
  check("F01e no yt: marker written (retry stays possible)", (await env.STATE.get("yt:test123")) === null, await env.STATE.get("yt:test123"));
  bufferMode = "ok";
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
