// test-perfile-g55-2026-12-01.mjs — g55 F1+F2+F3 regression (kahwa-goalbot KO score arm).
//
// F1 (A): a non-0–0 KO with zero bot-posted goals was DROPPED (ko_score_suspect)
//   BEFORE consulting v.score, contradicting the arm's own rule comment
//   ("v.score OR posted sum"). Fix: drop only when !nPosted && !fixtureOk.
//   S1: live 1–0 KO, FotMob confirms 1–0, no posted goal -> MUST POST.
//   S2 (negative control): live 1–0 KO, FotMob says 0–0, no posted goal
//   -> still DROPS with ko_score_suspect (the drop is preserved verbatim).
// F2 (A): "Yanga" missing from TEAMS_EXTRA, so a goal posted for FotMob's
//   "Young Africans" (stored under teamCanon "يانغ أفريكانز") never matched a
//   "Yanga" KO -> ko_score_mismatch HOLD. S3: Yanga 1–0 KO, FotMob 0–0 (header
//   lags), posted goal under "يانغ أفريكانز:<pk>" -> MUST POST after the fix.
//   S5: unit — teamCanon("Yanga") === teamCanon("Young Africans").
// F3 (B): posted-goal team keys matching neither side were silently ignored.
//   S4: KO 1–0, FotMob 0–0, posted goal under an unrecognised spelling ->
//   HOLD, and the ko_score_mismatch log must carry unmatched=<key>.
//
// Harness: test-ko-status-gate-2026-11-26.mjs (Map KV, mock DO, Buffer +
// Cloudinary stubs, Bluesky feed stub). Fresh fixture pair per scenario:
// CLAIM_MEM is module-level, so no pair/fm key is reused in this process.
// Run: node test-perfile-g55-2026-12-01.mjs (exit 1 on any FAIL)
import { run as runFeed, guardFlush, wrapState, teamCanon, teamKey, teamLookup } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- (S5 first: F2 unit, no env needed) ----------
console.log("== F2 unit: Yanga dict ==");
ok("F2a teamCanon('Yanga') === 'يانغ أفريكانز'", teamCanon("Yanga") === "يانغ أفريكانز", JSON.stringify(teamCanon("Yanga")));
ok("F2b teamCanon('Yanga') === teamCanon('Young Africans')", teamCanon("Yanga") === teamCanon("Young Africans"), JSON.stringify([teamCanon("Yanga"), teamCanon("Young Africans")]));
ok("F2c teamLookup('Yanga') === 'يانغ أفريكانز'", teamLookup("Yanga") === "يانغ أفريكانز", JSON.stringify(teamLookup("Yanga")));

// ---------- harness (copied from test-ko-status-gate-2026-11-26.mjs) ----------
const _realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => _realSetTimeout(fn, (ms ?? 0) >= 45000 ? 0 : ms, ...a);
function makeEnv(vars = {}) {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const posted = [];
let feedPosts = [];
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
// FotMob details per fixture id: started + live, header score as given.
const detFor = (home, away, hs, as) => ({
  header: {
    status: { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "12'", long: "", maxTime: 90 } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events: [] } } },
});
const DETS = {
  5989902: detFor("ES Sétif", "MC Oran", 1, 0),       // S1: FotMob confirms the 1–0 KO
  5989901: detFor("USM Alger", "JS Kabylie", 0, 0),    // S2: FotMob says 0–0, KO claims 1–0
  6530901: detFor("Yanga", "MC Alger", 0, 0),          // S3: header lags the posted goal
  5989893: detFor("CR Belouizdad", "CS Constantine", 0, 0), // S4: header 0–0, unknown spelling
};
const BUNDLE = { leagues: [
  { name: "Ligue 1", ccode: "ALG", matches: [
    { id: 5989902, home: { name: "ES Sétif" }, away: { name: "MC Oran" }, status: { started: true, finished: false } },
    { id: 5989901, home: { name: "USM Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
    { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: false, finished: false } },
  ] },
  { name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [
    { id: 6530901, home: { name: "Yanga" }, away: { name: "MC Alger" }, status: { started: true, finished: false } },
  ] },
] };
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) {
    const id = Number(new URL(u).searchParams.get("matchId"));
    return { ok: true, json: async () => DETS[id] || detFor("?", "?", 0, 0) };
  }
  if (u.includes("matches?date=")) return { ok: true, json: async () => BUNDLE };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("algeria.goalbot.dev")) return { ok: true, json: async () => bskyFeed(feedPosts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const seedLast = async (env) => { await env.STATE.put("last:algeria.goalbot.dev", iso(10)); };
const runScenario = async (uri, text, seedIdx) => {
  feedPosts = [{ uri, at: iso(5), text }];
  const env = makeEnv(BASE_ENV);
  await seedLast(env);
  if (seedIdx) for (const [k, v] of Object.entries(seedIdx)) await env.STATE.put(k, JSON.stringify(v));
  const mark0 = posted.length;
  await runFeed(env, false);
  return { mark0, env };
};

console.log("== F1: FotMob-confirmed KO with no posted goal ==");
{
  // S1: 1–0 KO, FotMob header 1–0, nothing posted -> MUST POST (F1).
  const { mark0 } = await runScenario("g55s1", "⚽ KICKOFF — ES Sétif 1–0 MC Oran. Ligue 1");
  ok("S1 FotMob-confirmed 1–0 KO, no posted goal: posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  ok("S1b posted text is the kickoff (🔔)", (posted[mark0] || "").startsWith("🔔"), (posted[mark0] || "").slice(0, 60));
  const g = await readGuardLog();
  ok("S1c no ko_score_suspect logged", !g.some((x) => x.what === "ko_score_suspect"), JSON.stringify(g.map((x) => x.what).slice(-6)));
}
{
  // S2: 1–0 KO, FotMob header 0–0, nothing posted -> still DROPS (control).
  const { mark0 } = await runScenario("g55s2", "⚽ KICKOFF — USM Alger 1–0 JS Kabylie. Ligue 1");
  ok("S2 FotMob 0–0, 1–0 KO, no posted goal: NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  ok("S2b guard log records ko_score_suspect", g.some((x) => x.what === "ko_score_suspect"), JSON.stringify(g.map((x) => x.what).slice(-6)));
}
console.log("== F2: Yanga posted-goal match ==");
{
  // S3: Yanga 1–0 KO, FotMob header 0–0 (lags), one goal posted under the
  // stored Arabic key "يانغ أفريكانز:u1-0" -> MUST POST after the F2 fix
  // (pre-fix: ko_score_mismatch HOLD, postH = 0).
  const { mark0 } = await runScenario("g55s3", "⚽ KICKOFF — Yanga 1–0 MC Alger. CAF Champions League",
    { "mcgoalidx:6530901": [["32", "يانغ أفريكانز", "u1-0"]] });
  ok("S3 Yanga 1–0 KO, goal posted under 'يانغ أفريكانز': posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
}
console.log("== F3: unmatched spelling is surfaced ==");
{
  // S4: CRB 1–0 KO, FotMob 0–0, one goal posted under an unrecognised
  // spelling -> HOLD, and the hold log must carry unmatched=someotherclub.
  const { mark0 } = await runScenario("g55s4", "⚽ KICKOFF — CR Belouizdad 1–0 CS Constantine. Ligue 1",
    { "mcgoalidx:5989893": [["32", "someotherclub", "u1-0"]] });
  ok("S4 unknown-spelling goal, 1–0 KO vs FotMob 0–0: NOT posted (hold)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  const mm = g.filter((x) => x.what === "ko_score_mismatch");
  ok("S4b guard log records ko_score_mismatch", mm.length > 0, JSON.stringify(g.map((x) => x.what).slice(-6)));
  ok("S4c hold log carries unmatched=someotherclub", mm.some((x) => String(x.issues || []).includes("unmatched=someotherclub")), JSON.stringify(mm.map((x) => x.issues)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
