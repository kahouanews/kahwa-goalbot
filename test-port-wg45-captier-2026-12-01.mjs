// test-port-wg45-captier-2026-12-01.mjs — Port wg45 CAP_TIER leak guards
// from kahwa-worker #105 (wg45-F01/F02) to kahwa-goalbot.
//
// Defect (worker wg45-F02, live in goalbot at base 72b3d015): dayCap THROWS
// on a KV failure (strict capReadN), and four call sites awaited it bare
// between a `CAP_TIER = ...` set and its reset:
//   - run__0 L6107 (goalbot-only shape kept: capRes + blockedAny)
//   - publishAlbum L13615 (worker fix verbatim)
//   - mcPublish L11005 (goalbot-only same-class site)
//   - lineupRun L11657 (goalbot-only same-class site; send2's dayCap throws)
// A throw escaped with CAP_TIER leaked ("A"/"B"/"R"/"D"), so the NEXT
// dayCap call in the same isolate judged the NEXT item/post against the
// WRONG tier (e.g. a leaked "A" never caps; a leaked "R" lets a C post
// through at n=34). Fix: try/finally around each awaited call; the throw
// still escapes (fail-closed, same scope as the worker fix — the per-item
// try in run__0 starts AFTER the cap line, so the tick dies and the items
// retry next tick) but the tier is always reset, so the retry is judged
// against the right tier. publishAlbum's `alb:` claim stays held on throw —
// same scope as the worker fix (30 d TTL + dup return cover the retry).
// wg45-F01: the cap-tiers comment still claimed FB_CAP=50 / R < 50 /
// B < 33; live capAllowed defaults are FB_CAP 35 / DAILY_CAP 30, so the
// comment is corrected to the worker fix's text (verified, not assumed).
//
// CAP_TIER is module-level and not exported, so the leak is observed
// BEHAVIOURALLY: after a throwing call, a probe dayCap on a healthy
// store at a tier-boundary count returns a different answer when the
// tier leaked (leaked "A" -> always true; "B" at n=32 -> true vs false;
// "R" at n=34 -> true vs false) than when it was reset.
// run__0 is driven end-to-end (a TOP Clasico KO: the throw escapes
// run__0, the tick dies, and the SAME feed re-run with a healthy store
// posts both KOs — the remaining items still process, on retry, with a
// clean tier); mcPublish and publishAlbum are driven directly. lineupRun
// needs the full lineup pipeline (17 leagues x FotMob XI fetches) so it
// is pinned by source only — see S-pins below.
//
// Run: node test-port-wg45-captier-2026-12-01.mjs (from repo root).
// On pristine main 72b3d015 this file FAILS: R3 (run__0 probe), M1
// (mcPublish probe), P1 (publishAlbum probe), S1-S4 + S6 (source pins),
// S7 (old bare-await fragments still present). The capAllowed pins,
// the throw-escape checks and the retry control pass on pristine too
// (they pin live behaviour, not the fix).
import { run as runFeed, publishAlbum, mcPublish, dayCap, capAllowed, dzHM, getGuardBuf, resetGuardBuf } from "./worker.js";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const realFetch = globalThis.fetch;

// 2026-11-27 (P2-37): collapse the 45 s scorer-retry sleeps (same stub as
// test-ko-status-gate-2026-11-26.mjs); publish-leg sleeps untouched.
const _realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => _realSetTimeout(fn, (ms ?? 0) >= 45000 ? 0 : ms, ...a);

let pass = 0, fail = 0;
const check = (n, c, x = "") => { console.log((c ? "PASS" : "FAIL") + " — " + n + (c ? "" : " " + String(x).slice(0, 400))); c ? pass++ : fail++; };

const PDAY = "pday:" + new Date().toISOString().slice(0, 10);

// ---------- env helpers ----------
function makeEnv(vars = {}, opts = {}) {
  const store = new Map(Object.entries(opts.seeds || {}));
  const ops = [];
  const STATE = {
    get: async (k) => {
      ops.push("get:" + k);
      if ((opts.throwKeys || []).some((p) => String(k).startsWith(p))) throw new Error("kv down");
      return store.has(k) ? store.get(k) : null;
    },
    put: async (k, v, o) => { ops.push("put:" + k); store.set(k, String(v)); },
    delete: async (k) => { ops.push("delete:" + k); store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, _store: store, _ops: ops };
}
// Probe: healthy store at count n — returns what dayCap returns with the
// CURRENT module-level CAP_TIER (truthy = a slot was taken, false = capped).
async function probeTier(n) {
  const env = makeEnv({}, { seeds: { [PDAY]: String(n) } });
  return dayCap(env, false);
}
// Guard rows are read from the live module buffer (getGuardBuf test
// hook) — guardFlush with a stub env does not persist guard:log, so the
// buffer itself is the reliable read; resetGuardBuf scopes each scenario.
function guardRows(what) { return getGuardBuf().filter((r) => r.what === what); }

// ---------- capAllowed default-boundary pins (live defaults FB_CAP 35 / DAILY_CAP 30, worker.js L13590) ----------
console.log("== capAllowed boundaries (defaults) ==");
{
  const env = {}; // no FB_CAP / DAILY_CAP set: defaults apply
  check("E1 R: 34 < FB_CAP(35) allowed", capAllowed(env, "R", 34) === true);
  check("E2 R: 35 !< FB_CAP(35) capped", capAllowed(env, "R", 35) === false);
  check("E3 B: 32 < FB_CAP-2(33) allowed", capAllowed(env, "B", 32) === true);
  check("E4 B: 33 !< FB_CAP-2(33) capped", capAllowed(env, "B", 33) === false);
  check("E5 C: 29 < DAILY_CAP(30) allowed", capAllowed(env, "C", 29) === true);
  check("E6 C: 30 !< DAILY_CAP(30) capped", capAllowed(env, "C", 30) === false);
  check("E7 A: never dropped (n=35 allowed)", capAllowed(env, "A", 35) === true);
  check("E8 D: 26 allowed at any hour (26 < 30 and < 27)", capAllowed(env, "D", 26) === true);
  check("E9 D: 29 allowed only at/after 21:00 Algiers", capAllowed(env, "D", 29) === (dzHM() >= 21 * 60), "dzHM=" + dzHM());
}

// ---------- mcPublish (direct; runs FIRST — CARD is still null) ----------
console.log("== mcPublish: dayCap throw ==");
{
  const env = makeEnv({}, { throwKeys: ["pday:"] }); // throwing pday: store; CARD null (no run/toArabic yet)
  let threw = null;
  try { await mcPublish(env, "نهاية المباراة بفوز ريال مدريد على برشلونة 1–0", "ft", true, {}, "mc:test:wg45:1", false, null); } catch (e) { threw = e; }
  check("M0 dayCap throw still escapes mcPublish (fix resets the tier, it does not swallow)", threw !== null && String(threw && threw.message || threw).includes("kv down"), "threw=" + String(threw));
  const probe = await probeTier(34); // leaked "A" -> truthy (A never caps); reset "" -> false (34 !< 30)
  check("M1 CAP_TIER reset after the throw (probe at n=34: false, not a leaked-A slot)", probe === false, "probe=" + JSON.stringify(probe));
}

// ---------- publishAlbum (direct) ----------
console.log("== publishAlbum: dayCap throw ==");
{
  const key = "wg45-test-" + Date.now();
  const env = makeEnv({}, { throwKeys: ["pday:"] });
  let threw = null, res = null;
  try { res = await publishAlbum(env, { key, images: ["https://res.cloudinary.com/test/image/upload/v1/wg45a.jpg"], message: "ألبوم اختبار من دون أي وقت", tier: "R" }); } catch (e) { threw = e; }
  check("P0 dayCap throw still escapes publishAlbum (fix resets the tier, it does not swallow)", threw !== null && String(threw && threw.message || threw).includes("kv down"), "threw=" + String(threw) + " res=" + JSON.stringify(res));
  const probe = await probeTier(34); // leaked "R" -> truthy (34 < 35); reset "" -> false (34 !< 30)
  check("P1 CAP_TIER reset after the throw (probe at n=34: false, not a leaked-R slot)", probe === false, "probe=" + JSON.stringify(probe));
  const held = await env.STATE.get("alb:" + key);
  check("P2 alb: claim stays held on throw (worker-fix scope: 30 d TTL + dup return cover the retry)", held !== null && String(held).startsWith("pending:"), "held=" + JSON.stringify(held));
}

// ---------- run__0 (end-to-end, two KO items) ----------
// Harness: same shape as test-g59-feed-out-2026-11-30.mjs (Map KV, mock DO,
// Buffer + Cloudinary stubs, Bluesky feed stub). KO items verify via
// FotMob (bundle + details); the dayCap throw lands at run__0 L6107.
function makeDo(spCalls) {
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
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: p.actor }, indexedAt: p.at, record: { text: p.text } } })) };
}
const KO_DET = (home, away) => ({
  header: { status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "1'", long: "", maxTime: 90 } }, teams: [{ name: home, score: 0 }, { name: away, score: 0 }] },
  content: { matchFacts: { events: { events: [] } } },
});
const KO_BUNDLE = { leagues: [
  { name: "La Liga", ccode: "ESP", matches: [
    { id: 7000001, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { started: true, finished: false } },
  ] },
  { name: "Ligue 1", ccode: "ALG", matches: [
    { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
  ] },
] };
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.com/make" };
const KO_CLASICO = "⚽ KICKOFF — Real Madrid 0–0 Barcelona. La Liga";
const KO_MCA = "⚽ KICKOFF — MC Alger 0–0 JS Kabylie. Ligue 1";
let feedByActor = {};
let bufferMode = "ok";
const posted = [];
const spCalls = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=7000001")) return { ok: true, json: async () => KO_DET("Real Madrid", "Barcelona") };
  if (u.includes("matchDetails?matchId=5989900")) return { ok: true, json: async () => KO_DET("MC Alger", "JS Kabylie") };
  if (u.includes("matchDetails?matchId=")) return { ok: true, json: async () => KO_DET("Real Madrid", "Barcelona") };
  if (u.includes("matches?date=")) return { ok: true, json: async () => KO_BUNDLE };
  if (u.includes("api.buffer.com")) {
    if (bufferMode === "fail") return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("api.cloudinary.com")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ public_id: "kahwa_br/t2c_test" }), text: async () => "" };
  if (u.includes("example.com/make")) return new Response("refused", { status: 500 });
  if (u.includes("example.com/ap")) return new Response("ok", { status: 200 });
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    const m = u.match(/actor=([^&]+)/); const actor = m ? decodeURIComponent(m[1]) : "";
    return { ok: true, json: async () => bskyFeed(feedByActor[actor] || []) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

console.log("== run__0: dayCap throw on the TOP KO, tick dies, retry still processes ==");
// The per-item try in run__0 starts AFTER the cap line (myEntry, L6130),
// so a dayCap throw at L6107 escapes run__0 and kills the tick: the
// remaining items do NOT process in the same tick — they retry next tick
// (the HWM never advanced), judged against a CLEAN tier thanks to the
// finally. Both KOs here are TOP (tier B): Clasico (laliga actor, first
// in ACTORS order) throws first; MCA never runs in the dying tick.
{
  bufferMode = "ok"; posted.length = 0; spCalls.length = 0;
  feedByActor = {
    "laliga.goalbot.dev": [{ uri: "ko-cla", at: iso(5), text: KO_CLASICO, actor: "laliga.goalbot.dev" }],
    "algeria.goalbot.dev": [{ uri: "ko-mca", at: iso(5), text: KO_MCA, actor: "algeria.goalbot.dev" }],
  };
  const throwKeys = ["pday:"];
  const env = makeEnv({ ...BASE_ENV }, { throwKeys });
  env.QUOTA = makeDo(spCalls).QUOTA;
  await env.STATE.put("last:laliga.goalbot.dev", iso(10));
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  resetGuardBuf();
  let threw = null;
  try { await runFeed(env, false); } catch (e) { threw = e; }
  check("R0 dayCap throw escapes run__0 (fix resets the tier, it does not catch — tick dies, items retry next tick)", threw !== null && String(threw && threw.message || threw).includes("kv down"), "threw=" + String(threw));
  check("R1 exactly one cap_read_fail row (only the first KO reached the cap line before the tick died)", guardRows("cap_read_fail").length === 1, JSON.stringify(getGuardBuf().map((r) => r.what)));
  check("R2 nothing reached Buffer (throw precedes every publish leg)", posted.length === 0, JSON.stringify(posted.map((t) => t.slice(0, 40))));
  const probe = await probeTier(32); // leaked "B" -> truthy (32 < 33); reset "" -> false (32 !< 30)
  check("R3 CAP_TIER reset after the throw (probe at n=32: false, not a leaked-B slot)", probe === false, "probe=" + JSON.stringify(probe));

  // Same env, same feed, store healthy again: the tick's remaining items
  // still process — both KOs post on retry.
  throwKeys.length = 0;
  posted.length = 0; spCalls.length = 0;
  let out = null, threw2 = null;
  try { out = await runFeed(env, false); } catch (e) { threw2 = e; }
  check("R4 retry (healthy store): tick resolves, both KOs in out", threw2 === null && Array.isArray(out) && out.length === 2, "threw=" + String(threw2) + " out=" + JSON.stringify(out).slice(0, 300));
  check("R5 retry: both KOs reached Buffer", posted.length === 2 && posted.every((t) => t.startsWith("🔔")), JSON.stringify(posted.map((t) => t.slice(0, 40))));
}

// ---------- source pins ----------
// lineupRun needs the full lineup pipeline (FotMob XI fetches across the
// league set), so it is pinned by source only — no live-shape drive here.
console.log("== Source pins ==");
{
  check("S1 run__0: dayCap inside try/finally with CAP_TIER reset (blockedAny + v78 comment kept)",
    src.includes('try { if (!dry && !(capRes = await dayCap(env, top && (kind === "ft" || kind === "ko")))) { blockedAny = true; continue; } } finally { CAP_TIER = ""; }'));
  check("S2 publishAlbum: dayCap inside try/finally with CAP_TIER reset (worker fix verbatim)",
    src.includes('let capOk; try { capOk = await dayCap(env, false); } finally { CAP_TIER = ""; }'));
  check("S3 mcPublish: dayCap inside try/finally with CAP_TIER reset, false returns",
    src.includes('let capRes; try { capRes = await dayCap(env, top && (kind === "ft" || kind === "ko")); } finally { CAP_TIER = ""; } if (!capRes) return false;'));
  check("S4 lineupRun: send2 inside try/finally resetting CAP_EXEMPT + CAP_TIER",
    src.includes('try { luRes = luHold ? null : await send2(env, "lineup", msg, dry, out, luImage); } finally { CAP_EXEMPT = false; CAP_TIER = ""; }'));
  check("S5 lineupRun: old standalone reset line is gone (exactly one CAP_EXEMPT/CAP_TIER reset, inside the finally)",
    !src.includes("\n      CAP_EXEMPT = false; CAP_TIER = \"\";") && src.split("CAP_EXEMPT = false; CAP_TIER = \"\";").length - 1 === 1);
  check("S6 cap-tiers comment corrected (scales with FB_CAP, default 35; no FB_CAP=50 left)",
    src.includes("limits scale with FB_CAP, default 35; DAILY_CAP default 30") && src.includes("albums, spotlight) < FB_CAP") && !src.includes("(FB_CAP=50)"));
  check("S7 no bare await dayCap/send2 remains at the four sites (old fragments gone)",
    !src.includes('let capRes = null; if (!dry && !(capRes = await dayCap(env, top && (kind === "ft" || kind === "ko")))) { CAP_TIER = ""; blockedAny = true; continue; }')
    && !src.includes('const capOk = await dayCap(env, false); CAP_TIER = "";')
    && !src.includes('const capRes = await dayCap(env, top && (kind === "ft" || kind === "ko")); if (!capRes) { CAP_TIER = ""; return false; }')
    && !src.includes('const luRes = luHold ? null : await send2(env, "lineup", msg, dry, out, luImage);'));
}

globalThis.fetch = realFetch;
globalThis.setTimeout = _realSetTimeout;
console.log("DONE pass=" + pass + " fail=" + fail);
if (fail) process.exitCode = 1;
