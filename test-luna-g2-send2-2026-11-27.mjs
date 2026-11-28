// test-luna-g2-send2-2026-11-27.mjs — N-P0-4 (Luna re-audit, group G2):
// send2/bufferPost "budget" false-success seals tables, lineups, standings.
// The Luna pin's send2 pushed to `out` BEFORE delivery and treated ANY truthy
// bufferPost result — including the "budget" sentinel (subrequest budget
// exhausted, nothing published) — as terminal, while t2Publish/standingsRun/
// lineupRun judged success ONLY by out.length growth. Main has since gained
// P1-10 (unpush on refusal + makeAccept for the Make fallback), which repairs
// the out-growth symptom — but the success SIGNAL is still out.length. This
// fix moves the signal into send2's return value: a delivery outcome
// { delivered, settled, why, via }, judged by send2Ok(). Only confirmed
// provider success (buffer leg, or Make 2xx via makeAccept) or an explicitly
// accepted handoff (dup_block / dry / disabled diagnostic mode) counts as
// success; budget / guard / quota / plan / Make refusal / cap / pre-delivery
// refusal leaves the round/lineup retryable (no seal).
//
// S0–S6 must FAIL on current main (send2 returns undefined and send2Ok is
// not exported, so no outcome exists to judge by) and PASS with the fix.
// The T/L seal checks pass on main too — P1-10 already repairs the seal
// behaviour at the out level via unpush — and pin it at the signal level
// (they fail if the outcome ever regresses to a seal).
//   S1  send2 + budget leg -> { delivered:false, settled:false, why:"budget" }
//   S2  send2 + Zernio published -> { delivered:true, via:"buffer" }
//   S3  send2 + no legs + Make 200 -> { delivered:true, via:"make" }
//   S4  send2 + no legs + Make 500 -> { delivered:false, settled:false,
//       why:"make_failed" } and the monthly count2 slot is refunded
//   S5  send2 + day cap exhausted -> { delivered:false, settled:false,
//       why:"refused" } and out stays empty
//   S6  send2Ok unit: delivered/settled true, retryable/undefined/null false
//   T1  table2Tick (plain t2Publish) + budget: no post, dayKey + history +
//       snapshot unsealed; healthy retry posts and seals
//   T1b table2Tick (emerald t2RoundAlbum) + budget: same, album branch
//   T2  standingsRun + budget: no post, round keys unsealed; healthy retry
//       posts both ARG zones + ALG and seals; third tick posts nothing
//   L1  lineupRun + budget: no lu: seal, must-cover record IS promised with luPosted:false (Opus Fix 4, 2026-11-28), skip names
//       the budget; healthy retry posts, seals lu: and writes the record
// No live network: global fetch is stubbed. Fixtures are the real shapes
// from test-p0-678-seals-2026-11-27.mjs (UECL round 4), its P0-8 standings
// section (ARG round 16 + ALG round 10) and test-lineup-uel-2026-11-26.mjs
// (Torreense–Celtic T-30).
import * as W from "./worker.js";
const { send2, table2Tick, standingsRun, lineupRun, mcGet, wrapState, guardFlush } = W;
// send2Ok is the new signal (undefined on current main — the S0 check pins that).
const send2Ok = W.send2Ok || null;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
check("S0 send2Ok is exported (the delivery-outcome signal exists)", typeof send2Ok === "function", typeof send2Ok);

// ---------- mock Durable Object (same shape as test-p0-9-budget-ko-nba-2026-11-27.mjs) ----------
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") {
      const m = {};
      for (const k of (b.keys || []).slice(0, 128)) {
        const e = st.get(K(k));
        if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v };
      }
      return { ok: true, m };
    }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") {
      for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); }
      return { ok: true, n: (b.items || []).length };
    }
    if (b.op === "kc_claim") {
      const e = st.get(K(b.k));
      if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v };
      st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 });
      return { ok: true };
    }
    if (b.op === "kc_claims") {
      const results = [];
      for (const it of (b.items || []).slice(0, 128)) {
        const e = st.get(K(it.k));
        if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v });
        else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); }
      }
      return { ok: true, results };
    }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") {
      return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    }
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
function makeEnv(vars = {}, seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}
const drainGuard = async (env) => { await guardFlush(env); };

// ---------- shared publish-leg stubs ----------
// Zernio is the only enabled leg in these tests (BUFFER_ON unset -> Buffer
// returns false immediately). The budget wall is the pre-send throw
// isPreSendErr() recognises; the healthy leg returns a published post.
const zernioOk = () => new Response(JSON.stringify({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }), { status: 200, headers: { "content-type": "application/json" } });
const zernioBudget = () => { throw new Error("Too many subrequests by single Worker invocation"); };
const MSG = "اختبار النشر\n\n🕘 الجزائر 20:00 | غرينتش 19:00 | السعودية 22:00\n\n#كرة_القدم #رياضة";
const pdayToday = "pday:" + new Date().toISOString().slice(0, 10);

// ---------- S1: send2 + budget leg returns the budget outcome (not terminal) ----------
{
  globalThis.fetch = async (url) => {
    if (String(url).includes("zernio.com/api/v1/posts")) return zernioBudget();
    throw new Error("unexpected fetch: " + url);
  };
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = [];
  const r = await send2(env, "table2", MSG, false, out, "");
  check("S1 budget: send2 returns { delivered:false, settled:false, why:\"budget\" }", !!r && r.delivered === false && r.settled === false && r.why === "budget", JSON.stringify(r));
  check("S1 budget: send2Ok(outcome) is false (nothing counts as success)", !!send2Ok && send2Ok(r) === false, JSON.stringify(r));
  check("S1 budget: the diagnostic out entry is removed (P1-10 unpush kept)", out.length === 0, JSON.stringify(out));
  check("S1 budget: day cap refunded (pday back to 0, retry keeps its slot)", (await env.STATE.get(pdayToday)) === "0", String(await env.STATE.get(pdayToday)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- S2: send2 + published Zernio leg returns delivered/buffer ----------
{
  globalThis.fetch = async (url) => {
    if (String(url).includes("zernio.com/api/v1/posts")) return zernioOk();
    throw new Error("unexpected fetch: " + url);
  };
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = [];
  const r = await send2(env, "table2", MSG, false, out, "");
  check("S2 buffer success: send2 returns { delivered:true, via:\"buffer\" }", !!r && r.delivered === true && r.via === "buffer", JSON.stringify(r));
  check("S2 buffer success: send2Ok(outcome) is true", !!send2Ok && send2Ok(r) === true, JSON.stringify(r));
  check("S2 buffer success: the out entry is kept (one diagnostic entry)", out.length === 1 && out[0].kind === "table2", JSON.stringify(out));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- S3/S4: send2 + no legs, Make 200 vs Make 500 ----------
{
  globalThis.fetch = async (url) => {
    if (String(url).includes("example.com/make2")) return new Response("ok", { status: 200 });
    throw new Error("unexpected fetch: " + url);
  };
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = [];
  const r = await send2(env, "table2", MSG, false, out, "");
  check("S3 Make accepted: send2 returns { delivered:true, via:\"make\" }", !!r && r.delivered === true && r.via === "make", JSON.stringify(r));
  check("S3 Make accepted: send2Ok(outcome) is true", !!send2Ok && send2Ok(r) === true, JSON.stringify(r));
  check("S3 Make accepted: monthly count2 slot consumed", (await env.STATE.get("count2:" + new Date().toISOString().slice(0, 7))) === "1", String(await env.STATE.get("count2:" + new Date().toISOString().slice(0, 7))));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  globalThis.fetch = async (url) => {
    if (String(url).includes("example.com/make2")) return new Response("refused", { status: 500 });
    throw new Error("unexpected fetch: " + url);
  };
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = [];
  const r = await send2(env, "table2", MSG, false, out, "");
  check("S4 Make refused: send2 returns { delivered:false, settled:false, why:\"make_failed\" }", !!r && r.delivered === false && r.settled === false && r.why === "make_failed", JSON.stringify(r));
  check("S4 Make refused: send2Ok(outcome) is false (retryable, must not seal)", !!send2Ok && send2Ok(r) === false, JSON.stringify(r));
  check("S4 Make refused: monthly count2 slot refunded", (await env.STATE.get("count2:" + new Date().toISOString().slice(0, 7))) === "0", String(await env.STATE.get("count2:" + new Date().toISOString().slice(0, 7))));
  check("S4 Make refused: the diagnostic out entry is removed", out.length === 0, JSON.stringify(out));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- S5: send2 + day cap exhausted returns refused, out stays empty ----------
{
  globalThis.fetch = async () => { throw new Error("fetch must not be called on a refused send2"); };
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, { [pdayToday]: "30" });
  const out = [];
  const r = await send2(env, "table2", MSG, false, out, "");
  check("S5 day cap: send2 returns { delivered:false, settled:false, why:\"refused\" }", !!r && r.delivered === false && r.settled === false && r.why === "refused", JSON.stringify(r));
  check("S5 day cap: send2Ok(outcome) is false", !!send2Ok && send2Ok(r) === false, JSON.stringify(r));
  check("S5 day cap: out stays empty (refused before the push)", out.length === 0, JSON.stringify(out));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- S6: send2Ok unit ----------
{
  check("S6 send2Ok({delivered:true}) is true", !!send2Ok && send2Ok({ delivered: true, via: "buffer" }) === true);
  check("S6 send2Ok({settled:true}) is true (dup_block / dry / disabled)", !!send2Ok && send2Ok({ delivered: false, settled: true, why: "dup_block" }) === true);
  check("S6 send2Ok({delivered:false,settled:false}) is false", !!send2Ok && send2Ok({ delivered: false, settled: false, why: "budget" }) === false);
  check("S6 send2Ok(undefined) is false (main's old return)", !!send2Ok && send2Ok(undefined) === false);
  check("S6 send2Ok(null) is false", !!send2Ok && send2Ok(null) === false);
  check("S6 send2Ok({}) is false", !!send2Ok && send2Ok({}) === false);
}

// ---------- T1: table2Tick (plain t2Publish) + budget: no seal, healthy retry seals ----------
// UECL round-4 fixtures copied from test-p0-678-seals-2026-11-27.mjs. Date is
// frozen to 22:10Z 26 Nov 2026 exactly like that test; MAKE_WEBHOOK2 is stubbed
// 500 (fail-closed: only a real provider publish may seal).
const FM_BUNDLE = { leagues: [
  { name: "Conference League", ccode: "INT", matches: [
    { id: 6110001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "RB Salzburg" }, away: { name: "Ararat-Armenia" } },
    { id: 6110002, status: { started: true, finished: false, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Crystal Palace" }, away: { name: "Real Sociedad" } },
  ] },
] };
const sbEvent = (id, date, home, away, completed) => ({ id, date,
  status: { type: { completed, state: completed ? "post" : "in", name: completed ? "STATUS_FULL_TIME" : "STATUS_SECOND_HALF" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { id: "1", displayName: home } },
    { homeAway: "away", team: { id: "2", displayName: away } },
  ] }] });
const SB_UECL_DONE = { events: [
  sbEvent("700001", "2026-11-26T17:45:00Z", "RB Salzburg", "Ararat-Armenia", true),
  sbEvent("700002", "2026-11-26T20:00:00Z", "Crystal Palace", "Real Sociedad", true),
] };
const UECL_ROWS = [
  ["2790", "RB Salzburg", 1, 12, "Qualifies for round of 16"], ["622", "Ferencváros", 2, 10, "Qualifies for round of 16"],
  ["433", "Sparta Prague", 3, 9, "Qualifies for round of 16"], ["139", "Ajax", 4, 8, "Qualifies for round of 16"],
  ["2994", "Braga", 5, 7, "Qualifies for round of 16"], ["441", "Anderlecht", 6, 6, "Qualifies for round of 16"],
  ["3611", "Gent", 7, 5, "Qualifies for round of 16"], ["620", "Brann", 8, 4, "Qualifies for round of 16"],
  ["987", "Lillestrom", 9, 4, "Knockout phase playoffs - seeded"], ["2990", "Lech Poznań", 10, 3, "Knockout phase playoffs - seeded"],
  ["20024", "Ararat-Armenia", 11, 1, "Knockout phase playoffs - seeded"], ["2528", "Kairat Almaty", 12, 0, "Eliminated"],
];
const st = (n, v) => ({ name: n, value: v });
const standingsEntry = ([id, en, rank, pts, note]) => ({
  team: { id, displayName: en, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] },
  note: { description: note },
  stats: [st("rank", rank), st("gamesPlayed", 4), st("wins", Math.floor(pts / 3)), st("ties", pts % 3), st("losses", 0),
    st("pointsFor", 8), st("pointsAgainst", 4), st("pointDifferential", 4), st("points", pts)],
});
const ESPN_STANDINGS_UECL = { children: [{ standings: { entries: UECL_ROWS.map(standingsEntry) } }] };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const NOW1 = Date.UTC(2026, 10, 26, 22, 10, 0);
const RealDate = globalThis.Date;
const DAY_KEY = "t2day:uefa.europa.conf:20261126";
const hist3 = (t) => JSON.stringify([{ t, sig: "round3-sig", psig: "round3-psig", n: 3, kind: "round" }]);
const postableSeeds = () => ({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
const tablePost = (out) => out.find((e) => e.lg === "uefa.europa.conf" && (e.kind === "table2" || e.kind === "round_album"));
let zernioMode = "budget"; // "budget" | "ok" — flipped between ticks
function t1Fetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return zernioMode === "budget" ? zernioBudget() : zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_BUNDLE);
    if (u.includes("/uefa.europa.conf/scoreboard?dates=20261126")) return jsonResp(SB_UECL_DONE);
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/t2c_test" });
    return new Response("{}", { status: 404 });
  };
}
{
  globalThis.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [NOW1])); }
    static now() { return NOW1; }
  };
  // T1: plain branch (ROUND_ALBUM false -> t2Publish).
  t1Fetch();
  zernioMode = "budget";
  const env = makeEnv({ TABLE_V2: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out1 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("T1 tick 1 (budget): no table post goes out", !tablePost(out1), JSON.stringify(out1));
  check("T1 tick 1 (budget): the skip names the budget (not a refusal)", !!out1.find((e) => (e.skip || "").includes("budget")), JSON.stringify(out1.map((e) => e.skip || e.kind)));
  check("T1 tick 1 (budget): dayKey NOT sealed", (await env.STATE.get(DAY_KEY)) === null, "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  check("T1 tick 1 (budget): history still holds only round 3 (no round-4 seal)", JSON.parse((await env.STATE.get("t2hist:uefa.europa.conf")) || "[]").length === 1, await env.STATE.get("t2hist:uefa.europa.conf"));
  check("T1 tick 1 (budget): snapshot NOT written", (await env.STATE.get("t2snap:uefa.europa.conf")) === null, String(await env.STATE.get("t2snap:uefa.europa.conf")));
  // Tick 2: provider healthy — the same round table must post and seal now.
  zernioMode = "ok";
  const out2 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("T1 tick 2 (healthy): the round table POSTS", !!tablePost(out2) && tablePost(out2).kind === "table2", JSON.stringify(out2));
  check("T1 tick 2 (healthy): dayKey sealed 'round' on confirmed publish", (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  check("T1 tick 2 (healthy): history gains the round-4 entry", JSON.parse((await env.STATE.get("t2hist:uefa.europa.conf")) || "[]").some((h) => h.n === 4), await env.STATE.get("t2hist:uefa.europa.conf"));
  check("T1 tick 2 (healthy): snapshot written", (await env.STATE.get("t2snap:uefa.europa.conf")) !== null, String(await env.STATE.get("t2snap:uefa.europa.conf")));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // T1b: album branch (ROUND_ALBUM true -> emerald t2RoundAlbum) — same proof
  // for the album path's history/snapshot seal.
  t1Fetch();
  zernioMode = "budget";
  const env = makeEnv({ TABLE_V2: "true", ENABLED2: "true", ROUND_ALBUM: "true", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out1 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("T1b tick 1 (budget): no round album goes out", !tablePost(out1), JSON.stringify(out1));
  check("T1b tick 1 (budget): dayKey NOT sealed", (await env.STATE.get(DAY_KEY)) === null, "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  check("T1b tick 1 (budget): history still holds only round 3", JSON.parse((await env.STATE.get("t2hist:uefa.europa.conf")) || "[]").length === 1, await env.STATE.get("t2hist:uefa.europa.conf"));
  zernioMode = "ok";
  const out2 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("T1b tick 2 (healthy): the round album POSTS", !!tablePost(out2) && tablePost(out2).kind === "round_album", JSON.stringify(out2));
  check("T1b tick 2 (healthy): dayKey sealed 'round' on confirmed publish", (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
  globalThis.Date = RealDate;
}

// ---------- T2: standingsRun + budget: no seal, healthy retry seals ----------
// ARG round 16 (two zones) + ALG wiki round 10, settled snapshots aged 3h —
// the P0-8 harness from test-p0-678-seals-2026-11-27.mjs, plus a Zernio leg.
{
  const H = 3600000, NOW = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const LAST_FT = NOW - 5 * H;
  const sbEv = (home, away, state, ms) => ({
    id: "e" + home + away, date: iso(ms), status: { type: { state } },
    competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: home } },
      { homeAway: "away", team: { displayName: away } } ] }],
  });
  const SB = {
    "arg.1": { events: [sbEv("Instituto", "Huracán", "post", LAST_FT), sbEv("Gimnasia La Plata", "Newell's Old Boys", "post", LAST_FT - 2 * H)] },
    "bra.1": { events: [sbEv("Flamengo", "Palmeiras", "post", LAST_FT), sbEv("Botafogo", "São Paulo", "pre", NOW + 12 * H)] },
    "sau.1": { events: [] },
    "egy.1": { events: [] },
  };
  const stEnt = (name, rank, pts, gp) => ({ team: { displayName: name }, stats: [
    { name: "rank", value: rank }, { name: "points", value: pts },
    { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: 5 } ] });
  const STANDINGS = {
    "arg.1": { children: [
      { name: "Group A", standings: { entries: [stEnt("Instituto", 1, 34, 16), stEnt("Boca Juniors", 2, 33, 16), stEnt("Vélez Sarsfield", 3, 28, 16), stEnt("Defensa y Justicia", 4, 28, 16)] } },
      { name: "Group B", standings: { entries: [stEnt("Rosario Central", 1, 35, 16), stEnt("Argentinos Juniors", 2, 31, 16), stEnt("San Lorenzo", 3, 27, 16), stEnt("Independiente", 4, 25, 16)] } },
    ] },
    "bra.1": { children: [{ name: "2026", standings: { entries: [stEnt("Flamengo", 1, 70, 34), stEnt("Palmeiras", 2, 68, 34)] } }] },
  };
  const wikiUpdate = iso(LAST_FT).slice(0, 10);
  const wikiText = () => `{{#invoke:Sports table|main|style=WDL
|update=${wikiUpdate}
|team_order=JSK,MCA,CRB,ESS,JEB
|name_JSK=[[JS Kabylie]]
|win_JSK=6|draw_JSK=3|loss_JSK=1|gf_JSK=14|ga_JSK=4
|name_MCA=[[MC Alger]]
|win_MCA=5|draw_MCA=2|loss_MCA=2|gf_MCA=10|ga_MCA=4
|name_CRB=[[CR Belouizdad]]
|win_CRB=5|draw_CRB=2|loss_CRB=2|gf_CRB=9|ga_CRB=5
|name_ESS=[[ES Sétif]]
|win_ESS=4|draw_ESS=2|loss_ESS=3|gf_ESS=8|ga_ESS=7
|name_JEB=[[JS El Biar]]
|win_JEB=4|draw_JEB=0|loss_JEB=6|gf_JEB=10|ga_JEB=14
}}`;
  let mode = "budget";
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = (o, status = 200) => new Response(JSON.stringify(o), { status });
    if (u.includes("zernio.com/api/v1/posts")) return mode === "budget" ? zernioBudget() : zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("fotmob.com")) return body({ leagues: [] });
    if (u.includes("thesportsdb.com/api/v1/json/123/eventsday.php")) {
      const d = (u.match(/[?&]d=(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
      const isFtDay = d === iso(LAST_FT).slice(0, 10);
      return body({ events: isFtDay ? [{ idEvent: "1", dateEvent: d, strTime: iso(LAST_FT).slice(11, 19), intHomeScore: "1", intAwayScore: "1", strHomeTeam: "JS Kabylie", strAwayTeam: "MC Alger" }] : [] });
    }
    if (u.includes("thesportsdb.com")) return body({ events: null });
    if (u.includes("/scoreboard?dates=")) {
      const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || "";
      return body(SB[lg] || { events: [] });
    }
    if (u.includes("/standings")) {
      const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || "";
      return body(STANDINGS[lg] || { children: [] });
    }
    if (u.includes("en.wikipedia.org") && u.includes("Algerian")) return body({ parse: { wikitext: wikiText() } });
    if (u.includes("en.wikipedia.org")) return body({ query: { pages: {} } });
    return body({}, 404);
  };
  const sPosts = (out) => out.filter((o) => o.kind === "standings");
  const pday = "pday:" + new Date().toISOString().slice(0, 10);
  const env = makeEnv({ TABLE_V2: "true", TABLE_V2_CRON: "slot", ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  // Settle run: stores snapshots, posts nothing; age them 3h so the settle passes.
  const out0 = await standingsRun(env, false, false);
  check("T2 settle: first run stores snapshots, posts nothing", sPosts(out0).length === 0, JSON.stringify(out0.map((o) => o.skip || o.kind)));
  // Age the snapshots 3h via STATE (not the raw store: wrapState reads go
  // through the DO/memo, so a raw-store edit would stay invisible).
  for (const dk of [...env._doStore.keys()].filter((x) => x.startsWith("kc:st:snap:"))) {
    const k = dk.slice(3);
    const s = JSON.parse(await env.STATE.get(k)); s.t = Date.now() - 3 * H; await env.STATE.put(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
  // Tick 1: budget wall on every table.
  await env.STATE.put(pday, "0");
  mode = "budget";
  const out1 = await standingsRun(env, false, false);
  check("T2 tick 1 (budget): NO standings post goes out", sPosts(out1).length === 0, JSON.stringify(out1.map((o) => o.skip || o.kind)));
  check("T2 tick 1 (budget): the skips name the budget", out1.some((o) => (o.skip || "").includes("budget")), JSON.stringify(out1.map((o) => o.skip || o.kind)));
  const rkA = await env.STATE.get("st:round:arg.1:0:16"), rkB = await env.STATE.get("st:round:arg.1:1:16"), rkAlg = await env.STATE.get("st:round:alg:10");
  check("T2 tick 1 (budget): round keys NOT sealed (ARG A+B, ALG)", rkA === null && rkB === null && rkAlg === null, `A=${rkA} B=${rkB} ALG=${rkAlg}`);
  // Tick 2: provider healthy — the round tables must post and seal now.
  await env.STATE.delete("stlock");
  mode = "ok";
  const out2 = await standingsRun(env, false, false);
  const posts2 = sPosts(out2);
  check("T2 tick 2 (healthy): ARG posts BOTH zones", posts2.filter((p) => p.message.includes("الدوري الأرجنتيني")).length === 2, JSON.stringify(posts2.map((p) => p.message.split("\n")[0])));
  check("T2 tick 2 (healthy): ALG posts round 10", posts2.some((p) => p.message.includes("الرابطة المحترفة الأولى") && p.message.includes("الجولة 10")), JSON.stringify(posts2.map((p) => p.message.split("\n")[0])));
  check("T2 tick 2 (healthy): round keys sealed on confirmed publish",
    (await env.STATE.get("st:round:arg.1:0:16")) === "1" && (await env.STATE.get("st:round:arg.1:1:16")) === "1" && (await env.STATE.get("st:round:alg:10")) === "1",
    `A=${await env.STATE.get("st:round:arg.1:0:16")} B=${await env.STATE.get("st:round:arg.1:1:16")} ALG=${await env.STATE.get("st:round:alg:10")}`);
  await env.STATE.delete("stlock");
  const out3 = await standingsRun(env, false, false);
  check("T2 tick 3: second run re-posts NOTHING (dedupe by round intact)", sPosts(out3).length === 0, JSON.stringify(out3.map((o) => o.skip || o.kind)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- L1: lineupRun + budget: no lu: seal, no must-cover, retry posts ----------
// Torreense–Celtic T-30, ESPN full XI + FotMob "standard" — scenario (1) of
// test-lineup-uel-2026-11-26.mjs, run LIVE (dry:false) with a Zernio leg.
{
  const CELTIC = "Celtic", TORREENSE = "Torreense";
  let scen = null; // { home, away, fmId, espnId, koMs, fmType, espnXi, fmXi, postponed }
  const xi = (prefix) => Array.from({ length: 11 }, (_, i) => ({
    athlete: { displayName: `${prefix} Player ${i + 1}`, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } },
    jersey: i + 1, starter: true,
  }));
  const rostersFor = (home, away) => ({ rosters: [
    { team: { displayName: home }, homeAway: "home", formation: "4-3-3", roster: xi("Home") },
    { team: { displayName: away }, homeAway: "away", formation: "4-4-2", roster: xi("Away") },
  ] });
  const fmStarters = (prefix) => Array.from({ length: 11 }, (_, i) => ({
    name: `${prefix} Player ${i + 1}`, shirtNumber: String(i + 1), usualPlayingPositionId: [0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3][i],
  }));
  const fmLineupBlock = (home, away, type) => ({
    lineupType: type,
    homeTeam: { name: home, formation: "4-3-3", coach: { name: "Home Coach" }, starters: fmStarters("Home"), unavailable: [] },
    awayTeam: { name: away, formation: "4-4-2", coach: { name: "Away Coach" }, starters: fmStarters("Away"), unavailable: [] },
  });
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  let mode = "budget";
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return mode === "budget" ? zernioBudget() : zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => h.toLowerCase() === "content-type" ? "image/jpeg" : null }, arrayBuffer: async () => JPEG, json: async () => ({}) };
    if (u.includes("fotmob.com/api/data/matches")) {
      if (!scen) return jsonResp({ leagues: [] });
      const m = { id: scen.fmId, home: { name: scen.home }, away: { name: scen.away },
        status: { utcTime: new Date(scen.koMs).toISOString(), started: false, ongoing: false, finished: false } };
      return jsonResp({ leagues: [{ name: "Europa League", ccode: "INT", primaryId: 73, matches: [m] }] });
    }
    if (u.includes("fotmob.com/api/data/matchDetails")) {
      const id = u.match(/matchId=(\d+)/)?.[1];
      if (!scen || String(scen.fmId) !== String(id)) return { ok: false, status: 404, json: async () => ({}) };
      const det = { general: { matchRound: "5", leagueName: "Europa League" },
        header: { teams: [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }],
          status: { utcTime: new Date(scen.koMs).toISOString(), started: false, finished: false, cancelled: false } },
        content: {} };
      if (scen.fmXi === "full") det.content.lineup = fmLineupBlock(scen.home, scen.away, scen.fmType);
      return { ok: true, status: 200, json: async () => det };
    }
    if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
      if (!scen) return jsonResp({ events: [] });
      const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
      if (lg !== "uefa.europa") return jsonResp({ events: [] });
      return jsonResp({ events: [{ id: scen.espnId, date: new Date(scen.koMs).toISOString(),
        status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } },
        competitions: [{ competitors: [
          { homeAway: "home", team: { displayName: scen.home } },
          { homeAway: "away", team: { displayName: scen.away } },
        ] }] }] });
    }
    if (u.includes("site.api.espn.com") && u.includes("/summary")) {
      if (!scen) return { ok: false, status: 404, json: async () => ({}) };
      if (scen.espnXi === "full") return { ok: true, status: 200, json: async () => rostersFor(scen.home, scen.away) };
      return { ok: true, status: 200, json: async () => ({ rosters: [] }) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
  };
  const mkScen = () => ({ home: TORREENSE, away: CELTIC, fmId: 6112359, espnId: "401915512",
    koMs: Date.now() + 30 * 60000, fmType: "standard", espnXi: "full", fmXi: "full", postponed: false });
  const dayYmd = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const env = makeEnv({ CARD_TEMPLATE: "legacy", ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  // Tick 1: budget wall on the lineup post.
  scen = mkScen();
  mode = "budget";
  const out1 = await lineupRun(env, false);
  const post1 = out1.find((x) => x.kind === "lineup");
  check("L1 tick 1 (budget): NO lineup post goes out", !post1, JSON.stringify(out1.map((x) => x.kind + ":" + (x.skip || "post"))));
  check("L1 tick 1 (budget): the skip names the budget (not \"cap\")", out1.some((x) => x.skip === "send2:budget"), JSON.stringify(out1.map((x) => x.skip || x.kind)));
  check("L1 tick 1 (budget): lu: NOT sealed (retryable)", (await env.STATE.get("lu:fm6112359")) === null, String(await env.STATE.get("lu:fm6112359")));
  const rec1 = await mcGet(env, dayYmd, "401915512");
  check("L1 tick 1 (budget): must-cover record IS promised, luPosted:false (Opus Fix 4)", !!rec1 && rec1.luPosted === false, JSON.stringify(rec1));
  // Tick 2: provider healthy — the same lineup must post and seal now.
  scen = mkScen();
  mode = "ok";
  const out2 = await lineupRun(env, false);
  const post2 = out2.find((x) => x.kind === "lineup");
  check("L1 tick 2 (healthy): the lineup POSTS", !!post2, JSON.stringify(out2.map((x) => x.kind + ":" + (x.skip || "post"))));
  check("L1 tick 2 (healthy): lu: sealed (FotMob id: lu:fm6112359)", (await env.STATE.get("lu:fm6112359")) === "1", String(await env.STATE.get("lu:fm6112359")));
  const rec2 = await mcGet(env, dayYmd, "401915512");
  check("L1 tick 2 (healthy): must-cover record written, luPosted:true", !!rec2 && rec2.luPosted === true, JSON.stringify(rec2));
  // Tick 3: the sealed lineup does not re-post.
  scen = mkScen();
  const out3 = await lineupRun(env, false);
  check("L1 tick 3: sealed lineup does not re-post", !out3.find((x) => x.kind === "lineup"), JSON.stringify(out3.map((x) => x.kind + ":" + (x.skip || "post"))));
  scen = null;
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

globalThis.fetch = realFetch;
console.log(`\nluna-g2-send2-2026-11-27: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
