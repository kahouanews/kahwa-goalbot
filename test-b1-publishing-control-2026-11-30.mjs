// test-b1-publishing-control-2026-11-30.mjs — B1 (publishing control) unified tests.
// Unifies Opus's five files (test-publish-gate, test-cron-stop, test-t2-stop-seal,
// test-t2-data-branch, test-playoff-tbd) and Fable's three files
// (test-b1-q1-send2-stop, test-b1-q2-playoff-tbd, test-b1-q3-t2pub-claim) into ONE
// dated set covering both models' cases. Harness copied from
// test-luna-g2-send2-2026-11-27.mjs (mock DO + wrapped env + Zernio leg) and
// test-luna-g5-p1-4-playoff.mjs (Argentina playoff fixtures).
//
// DELIBERATE DEVIATIONS from the models' test specs (see PR description):
//  - Opus's tr() cases (tr("TBD") === "") are NOT here: the tr() change was
//    REJECTED after a caller audit (t2Standings L12311: tr() returning "" for a
//    placeholder team would pass the /{{|[A-Za-z]/ check and leave an empty
//    Arabic name in the table). Parser guard + render guard only.
//  - Fable's "injected poData.next with TBD" render-guard case has NO runtime
//    test: `next` is produced ONLY by stPlayoffParseLeague (stPlayoffData L~11607),
//    which drops placeholder sides, so the render guard cannot fire through any
//    exported function. It is defensive-only (Fable said the same); the parser
//    guard below is the tested fix. Verified by code inspection, not a test.
//  - Opus's test-cron-stop drove the scheduled handler; this file drives the
//    ticks directly (standingsRun/table2Tick/cupsTick/...) under ENABLED=false,
//    which is the same proof at the level the fix lives.
//  - Opus's manualFtTick case ("expected to fail until mcPublish's gating is
//    reviewed") is RESOLVED, not expected-to-fail: manualFtTick IS on the
//    per-minute chain and mcPublish gates it (explicit-false, G6 contract).
//    Section A6 asserts mcPublish ENABLED=false -> false, no Make call.
//
// Run: node test-b1-publishing-control-2026-11-30.mjs  (exit 1 on any FAIL)
import * as W from "./worker.js";
const {
  send2, send2Ok, table2Tick, standingsRun, stPlayoffParseLeague, stPlayoffData,
  wrapState, guardFlush, fixturesRun, cupsTick, awardsTick, rankingTick,
  storyDrain, publishAlbum, mcPublish, isBadScorer, t2Standings, T2_COMPS,
} = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const realDate = globalThis.Date;

// ---------- mock Durable Object (same shape as test-luna-g6-enabled.mjs) ----------
// failSwitch: { claim: true } makes kc_claim throw (DO unreachable for claims);
// { mget: true } makes kc_mget throw (DO unreachable for reads -> doDown latch).
function makeDo(failSwitch = {}) {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") {
      if (failSwitch.mget) throw new Error("do down (test)");
      const m = {};
      for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; }
      return { ok: true, m };
    }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") {
      if (failSwitch.claim) throw new Error("do down (test)");
      const e = st.get(K(b.k));
      if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v };
      st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 });
      return { ok: true };
    }
    if (b.op === "kc_claims") {
      const results = [];
      for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } }
      return { ok: true, results };
    }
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
function makeEnv(vars = {}, seeds = {}, failSwitch = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo(failSwitch);
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}
// Plain (unwrapped) env — no QUOTA binding: doDown guard inert, t2Claim
// inapplicable (no DO-read-miss failure mode exists when seals live in the
// same KV being read). Mirrors test-p1p2-tables' fakeEnv.
function fakeEnvPlain(seeds = {}, vars = {}) {
  const m = new Map(Object.entries(seeds));
  return { TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", ...vars, STATE: { _m: m,
    get: async (k, type) => { if (k === "guard:log") return m.get(k) ?? "[]"; const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } } };
}
const guardRows = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]"); };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

// ---------- shared publish-leg stubs (test-luna-g2-send2) ----------
const zernioOk = () => new Response(JSON.stringify({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }), { status: 200, headers: { "content-type": "application/json" } });
const zernioBudget = () => { throw new Error("Too many subrequests by single Worker invocation"); };
const MSG = "اختبار النشر\n\n🕘 الجزائر 20:00 | غرينتش 19:00 | السعودية 22:00\n\n#كرة_القدم #رياضة";
const pdayToday = "pday:" + new Date().toISOString().slice(0, 10);
const monthKey = () => "count2:" + new Date().toISOString().slice(0, 7);

// ---------- UECL round-4 fixtures (test-luna-g2-send2) ----------
const NOW1 = Date.UTC(2026, 10, 26, 22, 10, 0);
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
const DAY_KEY = "t2day:uefa.europa.conf:20261126";
const hist3 = (t) => JSON.stringify([{ t, sig: "round3-sig", psig: "round3-psig", n: 3, kind: "round" }]);
const postableSeeds = () => ({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
const tablePost = (out) => out.find((e) => e.lg === "uefa.europa.conf" && (e.kind === "table2" || e.kind === "round_album"));
const freezeDate = () => { globalThis.Date = class extends realDate { constructor(...a) { super(...(a.length ? a : [NOW1])); } static now() { return NOW1; } }; };
const unfreezeDate = () => { globalThis.Date = realDate; };
// Fetch router for table2Tick sections: serves FotMob/ESPN/cloudinary, counts
// provider publish attempts, THROWS on any other host (a publish attempt
// outside the stubbed legs is a test failure, not a silent pass).
function tableFetch(zernioMode, counter) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) { counter.n++; return zernioMode === "budget" ? zernioBudget() : zernioOk(); }
    if (u.includes("example.com/make2")) { counter.n++; return new Response("refused", { status: 500 }); }
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_BUNDLE);
    if (u.includes("/uefa.europa.conf/scoreboard?dates=20261126")) return jsonResp(SB_UECL_DONE);
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/t2c_test" });
    throw new Error("unexpected fetch: " + url);
  };
}

// ---------- (A) Q1 — send2 is the master stop (Opus test-publish-gate + Fable test 1) ----------
{
  // A1: ENABLED=false, ENABLED2=true, dry=false -> stopped, nothing consumed.
  globalThis.fetch = async () => { throw new Error("fetch must not be called while stopped"); };
  const env = makeEnv({ ENABLED: "false", ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, { [pdayToday]: "5" });
  const out = [];
  const r = await send2(env, "table", MSG, false, out, "");
  check("A1 stopped: {delivered:false, settled:false, why:'stopped'}", !!r && r.delivered === false && r.settled === false && r.why === "stopped", JSON.stringify(r));
  check("A1 stopped: no out entry (no out-growth, so no caller seals)", out.length === 0, JSON.stringify(out));
  check("A1 stopped: day-cap slot NOT consumed (pday stays 5)", (await env.STATE.get(pdayToday)) === "5", String(await env.STATE.get(pdayToday)));
  check("A1 stopped: monthly count2 untouched", [null, "0"].includes(await env.STATE.get(monthKey())), String(await env.STATE.get(monthKey())));
  check("A1 stopped: send2Ok(stopped) is false (retryable, must not seal)", send2Ok(r) === false, JSON.stringify(r));
  const gl = await guardRows(env);
  check("A1 stopped: one send2_stopped guard row", gl.filter((l) => l.what === "send2_stopped").length === 1, JSON.stringify(gl.map((l) => l.what)));
  globalThis.fetch = realFetch;
}
{
  // A2: ENABLED UNSET (strict contract — the trio's choice, twice, with a
  // fail-closed rationale) -> stopped. Production always sets ENABLED; an
  // unset variable must never publish.
  globalThis.fetch = async () => { throw new Error("fetch must not be called while stopped"); };
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  delete env.ENABLED;
  const out = [];
  const r = await send2(env, "table", MSG, false, out, "");
  check("A2 unset ENABLED: stopped (strict — unset is an undeployed variable)", !!r && r.delivered === false && r.settled === false && r.why === "stopped", JSON.stringify(r));
  check("A2 unset ENABLED: no out entry", out.length === 0, JSON.stringify(out));
  globalThis.fetch = realFetch;
}
{
  // A3: ENABLED=false, dry=true -> previews survive the stop.
  const env = makeEnv({ ENABLED: "false", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = [];
  const r = await send2(env, "table", MSG, true, out, "");
  check("A3 dry preview under stop: why 'dry', settled true, entry kept", !!r && r.why === "dry" && r.settled === true && out.length === 1, JSON.stringify(r) + " out=" + out.length);
  globalThis.fetch = realFetch;
}
{
  // A4: ENABLED=true, ENABLED2=false -> diagnostic "disabled" branch kept
  // (P0-7/P0-8 behaviour untouched), AND the day-cap slot is refunded
  // (Opus capUndo case: dayCap consumed above, this branch must refund).
  const env = makeEnv({ ENABLED: "true", ENABLED2: "false", MAKE_WEBHOOK2: "https://example.com/make2" }, { [pdayToday]: "5" });
  const out = [];
  const r = await send2(env, "table", MSG, false, out, "");
  check("A4 disabled: why 'disabled', settled true, entry KEPT (P0-7/P0-8)", !!r && r.why === "disabled" && r.settled === true && out.length === 1, JSON.stringify(r) + " out=" + out.length);
  check("A4 disabled: day-cap refunded (pday back to 5)", (await env.STATE.get(pdayToday)) === "5", String(await env.STATE.get(pdayToday)));
  globalThis.fetch = realFetch;
}
{
  // A5: send2Ok unit for the new outcome.
  check("A5 send2Ok({stopped}) is false", send2Ok({ delivered: false, settled: false, why: "stopped" }) === false);
}
{
  // A6 (Opus's "expected to fail" manualFtTick case — RESOLVED): mcPublish
  // gates manual-FT publishing itself (explicit-false, G6 contract).
  globalThis.fetch = async () => { throw new Error("Make must not be called while stopped"); };
  const env = makeEnv({ ENABLED: "false", MAKE_WEBHOOK: "https://example.com/make" });
  const r = await mcPublish(env, "⚽ هدف! كريستوف كابونغو يسجل", "goal", false, null, "claimKey", false);
  check("A6 mcPublish ENABLED=false: false, no Make call", r === false, JSON.stringify(r));
  globalThis.fetch = realFetch;
}

// ---------- (B) Q1 — table2Tick honours the stop (Opus test-t2-stop-seal + Fable test 1) ----------
{
  // B0 control (proves the harness posts): ENABLED=true, live, Zernio ok.
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("B0 control: the round table POSTS when enabled", !!tablePost(out) && tablePost(out).kind === "table2", JSON.stringify(out));
  check("B0 control: dayKey sealed 'round' on confirmed publish", (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  check("B0 control: exactly one provider publish attempt (table only — the scorers companion needs scorer data, absent here)", counter.n === 1, "n=" + counter.n);
  globalThis.fetch = realFetch; unfreezeDate();
}
{
  // B1: ENABLED=false, ENABLED2=true, round over, live mode -> 0 sends and
  // NO state writes (t2seen/t2chk/dayKey/t2scp/hist all untouched).
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "false", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("B1 stopped: dry preview still computed (table2 entry = preview, not a publish)", !!tablePost(out), JSON.stringify(out));
  check("B1 stopped: zero provider publish attempts", counter.n === 0, "n=" + counter.n);
  check("B1 stopped: dayKey NOT written", (await env.STATE.get(DAY_KEY)) === null, "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  check("B1 stopped: history still holds only round 3", JSON.parse((await env.STATE.get("t2hist:uefa.europa.conf")) || "[]").length === 1, await env.STATE.get("t2hist:uefa.europa.conf"));
  check("B1 stopped: t2seen unchanged (15 min ago, not re-stamped)", (await env.STATE.get("t2seen:uefa.europa.conf:20261126")) === String(NOW1 - 15 * 60000), String(await env.STATE.get("t2seen:uefa.europa.conf:20261126")));
  check("B1 stopped: t2chk NOT written", (await env.STATE.get("t2chk:uefa.europa.conf")) === null, String(await env.STATE.get("t2chk:uefa.europa.conf")));
  check("B1 stopped: t2scp NOT written", (await env.STATE.get("t2scp")) === null, String(await env.STATE.get("t2scp")));
  globalThis.fetch = realFetch; unfreezeDate();
}
{
  // B2: data branch under the stop (UEL, no matches today): t2chk NOT written,
  // so the data table still posts once the stop lifts.
  freezeDate();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp({ leagues: [] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("zernio.com") || u.includes("example.com/make2")) throw new Error("publish attempt while stopped: " + url);
    return new Response("{}", { status: 404 });
  };
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "false", ENABLED2: "true", ROUND_ALBUM: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    { "t2hist:uefa.europa": hist3(NOW1 - 2 * 86400000) });
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa", now: NOW1 });
  check("B2 stopped data branch: no data post", !out.some((e) => e.kind === "table2"), JSON.stringify(out));
  check("B2 stopped data branch: t2chk NOT written", (await env.STATE.get("t2chk:uefa.europa")) === null, String(await env.STATE.get("t2chk:uefa.europa")));
  globalThis.fetch = realFetch; unfreezeDate();
}

// ---------- (C) Q1 extensions — the other dry derivations + cup queue ----------
{
  // C1: fixturesRun under the stop -> fx: day key NOT sealed, no publish.
  globalThis.fetch = async (url) => { if (String(url).includes("zernio.com") || String(url).includes("example.com/make2")) throw new Error("publish attempt while stopped"); return new Response("{}", { status: 404 }); };
  const env = makeEnv({ ENABLED: "false", ENABLED2: "true", FIXTURES_CARD: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await fixturesRun(env, false);
  const fk = "fx:" + new Date().toISOString().slice(0, 10).replace(/-/g, "");
  check("C1 fixturesRun stopped: fx: day key NOT sealed", (await env.STATE.get(fk)) === null, "fk=" + JSON.stringify(await env.STATE.get(fk)) + " out=" + JSON.stringify(out).slice(0, 200));
  globalThis.fetch = realFetch;
}
{
  // C2: cupsTick under the stop — a STALE queued job is NOT dropped by the 5h
  // rule and its markers are NOT deleted (the queue entry survives the stop;
  // the dry preview rotates it to the back instead of consuming it).
  const cupJob = (id, home, away, ageH) => ({
    C: { k: "esp.copa_del_rey", ar: "كأس ملك إسبانيا", logo: "cup", nx: "" },
    e: { id, date: new Date(Date.now() - ageH * 3600000).toISOString(), home, away, hid: "19", aid: "6", hl: "https://a.espncdn.com/i/teamlogos/soccer/500/19.png", al: "https://a.espncdn.com/i/teamlogos/soccer/500/6.png", win: "h", hs: "2", as: "1" },
    W: home, L: away, wid: "19", rAr: "ثمن النهائي", fin: false, rnd: " (ثمن النهائي)", howC: "", nx: null,
    msg: `✅ ريال مدريد يتأهل في كأس ملك إسبانيا (ثمن النهائي) على حساب برشلونة\n\nريال مدريد 2\nبرشلونة 1\n\n🔜 المنافس القادم يتحدد بالقرعة.`,
    t: Date.now(), qk: "q:" + id, qk2: "q2:esp.copa_del_rey|real madrid|barcelona|x",
  });
  const job = cupJob("cup-stale-1", "Real Madrid", "Barcelona", 6); // 6h old -> stale under the 5h rule
  globalThis.fetch = async (url) => { if (String(url).includes("zernio.com") || String(url).includes("example.com/make2")) throw new Error("publish attempt while stopped"); return new Response("{}", { status: 404 }); };
  const env = makeEnv({ ENABLED: "false", ENABLED2: "true", CUPS_X: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    { cxq: JSON.stringify([job]), [job.qk]: "queued", [job.qk2]: "queued" });
  const r = await cupsTick(env, {});
  globalThis.fetch = realFetch;
  const q = JSON.parse((await env.STATE.get("cxq")) || "[]");
  check("C2 cupsTick stopped: stale job NOT dropped (queue still holds it)", q.length === 1 && q[0].e.id === "cup-stale-1", JSON.stringify(q.map((j) => j.e && j.e.id)));
  check("C2 cupsTick stopped: qk marker kept (not deleted, not sealed)", (await env.STATE.get(job.qk)) === "queued", String(await env.STATE.get(job.qk)));
  check("C2 cupsTick stopped: qk2 marker kept", (await env.STATE.get(job.qk2)) === "queued", String(await env.STATE.get(job.qk2)));
  // Control: same job, ENABLED=true -> the 5h rule drops it and deletes markers.
  const job2 = cupJob("cup-stale-2", "Real Madrid", "Barcelona", 6);
  const env2 = makeEnv({ ENABLED: "true", ENABLED2: "true", CUPS_X: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    { cxq: JSON.stringify([job2]), [job2.qk]: "queued", [job2.qk2]: "queued" });
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  await cupsTick(env2, {});
  globalThis.fetch = realFetch;
  const q2 = JSON.parse((await env2.STATE.get("cxq")) || "[]");
  check("C2 control live: stale job dropped (queue empty)", q2.length === 0, JSON.stringify(q2.length));
  check("C2 control live: qk marker deleted by the stale drop", (await env2.STATE.get(job2.qk)) === null, String(await env2.STATE.get(job2.qk)));
}

// ---------- (D) Q1 extensions — direct publishers (explicit-false, G6 contract) ----------
{
  // D1: awardsTick ENABLED=false -> disabled, no fetch at all.
  globalThis.fetch = async () => { throw new Error("fetch must not be called: awardsTick is stopped"); };
  const env = makeEnv({ ENABLED: "false" });
  const r = await awardsTick(env, {});
  check("D1 awardsTick stopped: {ok:false, disabled:true}", !!r && r.ok === false && r.disabled === true, JSON.stringify(r));
  globalThis.fetch = realFetch;
}
{
  // D2: awardsTick ENABLED unset -> the gate does NOT fire (explicit-false
  // contract: test-weekly-awards runs with ENABLED unset).
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  const env = makeEnv({});
  delete env.ENABLED;
  const r = await awardsTick(env, {});
  check("D2 awardsTick unset: gate does not fire (proceeds, fails on data — not disabled)", !!r && r.disabled !== true, JSON.stringify(r));
  globalThis.fetch = realFetch;
}
{
  // D3: rankingTick ENABLED=false -> disabled, no fetch.
  globalThis.fetch = async () => { throw new Error("fetch must not be called: rankingTick is stopped"); };
  const env = makeEnv({ ENABLED: "false" });
  const r = await rankingTick(env, {});
  check("D3 rankingTick stopped: {ok:false, disabled:true}", !!r && r.ok === false && r.disabled === true, JSON.stringify(r));
  globalThis.fetch = realFetch;
}
{
  // D4: rankingTick ENABLED unset -> gate does not fire.
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  const env = makeEnv({});
  delete env.ENABLED;
  const r = await rankingTick(env, {});
  check("D4 rankingTick unset: gate does not fire (proceeds — not disabled)", !!r && r.disabled !== true, JSON.stringify(r));
  globalThis.fetch = realFetch;
}
{
  // D5: storyDrain ENABLED=false -> null, queued stories do NOT drain.
  const env = makeEnv({ ENABLED: "false", STORY_PLAN: "true" });
  const r = await storyDrain(env);
  check("D5 storyDrain stopped: null (nothing drains)", r === null, JSON.stringify(r));
}
{
  // D6: publishAlbum ENABLED=false -> {via:"disabled"}, no 30d claim taken.
  const env = makeEnv({ ENABLED: "false", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const r = await publishAlbum(env, { key: "b1-test-album", images: ["https://res.cloudinary.com/test/image/upload/x.jpg"], message: "اختبار الألبوم\n\n🕘 الجزائر 20:00 | غرينتش 19:00 | السعودية 22:00" });
  check("D6 publishAlbum stopped: via 'disabled'", !!r && r.via === "disabled", JSON.stringify(r));
  check("D6 publishAlbum stopped: no alb: claim consumed", (await env.STATE.get("alb:b1-test-album")) === null, String(await env.STATE.get("alb:b1-test-album")));
  // D7: publishAlbum ENABLED unset -> gate does not fire (proceeds to claim).
  const env2 = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  delete env2.ENABLED;
  const r2 = await publishAlbum(env2, { key: "b1-test-album-2", images: ["https://res.cloudinary.com/test/image/upload/x.jpg"], message: "اختبار الألبوم\n\n🕘 الجزائر 20:00 | غرينتش 19:00 | السعودية 22:00" });
  check("D7 publishAlbum unset: gate does not fire (via is not 'disabled')", !!r2 && r2.via !== "disabled", JSON.stringify(r2));
}

// ---------- (E) Q3 — the exactly-once table claim (Fable test 3 + Opus test-t2-data-branch) ----------
// Helper: a second wrapped env sharing the FIRST env's DO store (so the claim
// survives) but with a fresh read memo and a fresh raw KV (so the seals can
// be "lost" while the claim is held — the 29 Nov failure mode).
function makeEnvSharedDo(quota, doStore, vars = {}, seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, QUOTA: quota, _store: store, _doStore: doStore };
  return wrapState(raw);
}
const t2pubKeys = (doStore) => [...doStore.keys()].filter((k) => k.startsWith("kc:t2pub:"));
const wipeSealKeys = (env, keys) => { for (const k of keys) { env._store.delete(k); env._doStore.delete("kc:" + k); } };
{
  // E1: THE 29 Nov case — tick 1 posts, seals are then "lost" (DO miss), tick 2
  // must NOT repost: the content claim blocks it.
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out1 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("E1 tick 1: the round table posts", !!tablePost(out1) && tablePost(out1).kind === "table2", JSON.stringify(out1));
  check("E1 tick 1: a t2pub: claim was taken in the DO", t2pubKeys(env._doStore).length === 1, JSON.stringify(t2pubKeys(env._doStore)));
  const n1 = counter.n;
  // Lose every seal (the DO-miss that caused the 29 Nov duplicates) but keep
  // the claim: fresh env, same DO store, raw KV re-seeded WITHOUT the seals.
  wipeSealKeys(env, [DAY_KEY, "t2hist:uefa.europa.conf", "t2seen:uefa.europa.conf:20261126", "t2snap:uefa.europa.conf", "t2chk:uefa.europa.conf", "t2scp"]);
  const env2 = makeEnvSharedDo(env.QUOTA, env._doStore, { TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    { "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  const out2 = await table2Tick(env2, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("E1 tick 2 (seals lost): NO second post — claim-held skip", !tablePost(out2) && out2.some((e) => String(e.skip || "").startsWith("claim-held")), JSON.stringify(out2));
  check("E1 tick 2 (seals lost): zero additional provider attempts", counter.n === n1, "n1=" + n1 + " n2=" + counter.n);
  check("E1 tick 2 (seals lost): dayKey NOT re-sealed", (await env2.STATE.get(DAY_KEY)) === null, "dayKey=" + JSON.stringify(await env2.STATE.get(DAY_KEY)));
  globalThis.fetch = realFetch; unfreezeDate();
}
{
  // E2: the claim itself is unreachable (kc_claim throws) -> fail closed:
  // skip "claim unreadable", no send, no seal.
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds(), { claim: true });
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("E2 claim unreadable: skip names the failure, no post", !tablePost(out) && out.some((e) => String(e.skip || "").includes("claim unreadable")), JSON.stringify(out));
  check("E2 claim unreadable: zero provider attempts", counter.n === 0, "n=" + counter.n);
  check("E2 claim unreadable: dayKey NOT sealed", (await env.STATE.get(DAY_KEY)) === null, "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  check("E2 claim unreadable: history still holds only round 3", JSON.parse((await env.STATE.get("t2hist:uefa.europa.conf")) || "[]").length === 1, await env.STATE.get("t2hist:uefa.europa.conf"));
  globalThis.fetch = realFetch; unfreezeDate();
}
{
  // E3: DO unreadable for reads (kc_mget throws -> doDown latch) -> fail
  // closed in BOTH branches. (The unwrapped-env control is section G.)
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds(), { mget: true });
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("E3 round-over doDown: skip 'state-unreadable', no post", !tablePost(out) && out.some((e) => String(e.skip || "").startsWith("state-unreadable")), JSON.stringify(out));
  check("E3 round-over doDown: zero provider attempts", counter.n === 0, "n=" + counter.n);
  globalThis.fetch = realFetch; unfreezeDate();
  // Data branch: UEL, no matches today, hist + pend seeded.
  freezeDate();
  const counter2 = { n: 0 };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) { counter2.n++; return zernioOk(); }
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp({ leagues: [] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/t2c_test" });
    return new Response("{}", { status: 404 });
  };
  const UEL3 = T2_COMPS.find((c) => c.lg === "uefa.europa");
  const env0b = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false" });
  const T3 = await t2Standings(env0b, UEL3);
  check("E3 data-branch fixture sanity: t2Standings resolves", !T3.err && T3.rows.length === 12, T3.err || ("rows=" + (T3.rows && T3.rows.length)));
  const envB = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    {
      "t2hist:uefa.europa": JSON.stringify([{ t: NOW1 - 2 * 3600000, sig: "old-sig", psig: "old-psig", n: 3, kind: "round" }]),
      "t2snap:uefa.europa": JSON.stringify(Object.fromEntries(T3.rows.map((r) => [r.id, r.P]))),
      "t2pend:uefa.europa": JSON.stringify({ psig: T3.psig, t: NOW1 - 3600000 }),
    }, { mget: true });
  const outB = await table2Tick(envB, { dry: false, lg: "uefa.europa", now: NOW1 });
  check("E3 data-branch doDown: skip 'state-unreadable', no post", !outB.some((e) => e.kind === "table2") && outB.some((e) => String(e.skip || "").startsWith("state-unreadable")), JSON.stringify(outB));
  check("E3 data-branch doDown: zero provider attempts", counter2.n === 0, "n=" + counter2.n);
  globalThis.fetch = realFetch; unfreezeDate();
}
{
  // E4 (Opus test-t2-data-branch): round-over day, t2Publish FAILS (budget) ->
  // the claim is RELEASED and the tick does NOT fall through to the data
  // branch (no second post in the same tick); the next tick posts.
  freezeDate();
  const counter = { n: 0 };
  tableFetch("budget", counter);
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out1 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("E4 tick 1 (budget): no table post", !tablePost(out1), JSON.stringify(out1));
  check("E4 tick 1 (budget): no data-branch post in the SAME tick", !out1.some((e) => e.kind === "table2" && (e.skip || "").includes("data")), JSON.stringify(out1));
  check("E4 tick 1 (budget): dayKey NOT sealed", (await env.STATE.get(DAY_KEY)) === null, "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  const keys1 = t2pubKeys(env._doStore);
  check("E4 tick 1 (budget): claim released (tombstoned in the DO)", keys1.length === 1 && env._doStore.get(keys1[0]).tomb === 1, JSON.stringify(keys1.map((k) => env._doStore.get(k))));
  // Tick 2, provider healthy: the released claim lets the table post.
  tableFetch("ok", counter);
  const out2 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("E4 tick 2 (healthy): the round table POSTS (claim was released)", !!tablePost(out2) && tablePost(out2).kind === "table2", JSON.stringify(out2));
  check("E4 tick 2 (healthy): dayKey sealed 'round'", (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  globalThis.fetch = realFetch; unfreezeDate();
}
{
  // E5: data branch, t2Publish FAILS (budget) -> t2pend KEPT (not deleted) and
  // the claim RELEASED (tombstoned). NOTE: the 6h t2chk marker written before
  // the publish attempt still suppresses the data retry for 6h — pre-existing
  // behaviour, out of B1 scope (flagged in the PR); the release is proven by
  // the tombstone, not by a re-post.
  freezeDate();
  const UEL = T2_COMPS.find((c) => c.lg === "uefa.europa");
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return zernioBudget();
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp({ leagues: [] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/t2c_test" });
    return new Response("{}", { status: 404 });
  };
  const env0 = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false" });
  const T = await t2Standings(env0, UEL);
  check("E5 fixture sanity: t2Standings resolves the UEL-shaped table", !T.err && T.rows.length === 12, T.err || ("rows=" + (T.rows && T.rows.length)));
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    {
      "t2hist:uefa.europa": JSON.stringify([{ t: NOW1 - 2 * 3600000, sig: "old-sig", psig: "old-psig", n: 3, kind: "round" }]),
      "t2snap:uefa.europa": JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))),
      "t2pend:uefa.europa": JSON.stringify({ psig: T.psig, t: NOW1 - 3600000 }),
    });
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa", now: NOW1 });
  check("E5 data branch (budget): no data post", !out.some((e) => e.kind === "table2"), JSON.stringify(out));
  check("E5 data branch (budget): skip names the refused publish", out.some((e) => String(e.skip || "").startsWith("data publish refused")), JSON.stringify(out));
  check("E5 data branch (budget): t2pend KEPT (not deleted on a refused post)", (await env.STATE.get("t2pend:uefa.europa")) !== null, String(await env.STATE.get("t2pend:uefa.europa")));
  const dkeys = t2pubKeys(env._doStore);
  check("E5 data branch (budget): claim released (tombstoned in the DO)", dkeys.length === 1 && env._doStore.get(dkeys[0]).tomb === 1, JSON.stringify(dkeys.map((k) => env._doStore.get(k))));
  globalThis.fetch = realFetch; unfreezeDate();
}

// ---------- (F) Q2 — the "تبد" playoff pairings (Fable test 2 + Opus test-playoff-tbd, minus tr()) ----------
{
  // Fixtures: QF round complete (4 ties, winners), SF round drawn except one
  // side is the literal placeholder "TBD" — the 30 Nov shape (Rosario Central
  // × TBD, semifinal not yet drawn).
  const H = 3600000, NOW = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const LAST_FT = NOW - 5 * H;
  const lgM = (home, away, homeId, awayId, winnerId, matchId, finished) => ({
    homeTeam: home, awayTeam: away, homeTeamId: homeId, awayTeamId: awayId,
    winner: winnerId, aggregatedWinner: winnerId,
    matches: [{ matchId, status: { utcTime: iso(LAST_FT), finished, scoreStr: finished ? "2 - 1" : null } }],
  });
  const lgRound = (stage, matchups) => ({ stage, participantCount: matchups.length * 2, started: true, matchups });
  const QF_TIES = [
    ["Vélez Sarsfield", "Independiente", 10079, 10078, 10079, 1000024632],
    ["Rosario Central", "Barracas Central", 10084, 213534, 10084, 1000024633],
    ["Instituto", "River Plate", 10090, 10076, 10090, 1000024638],
    ["Boca Juniors", "Gimnasia LP", 10077, 10103, 10077, 1000024641],
  ];
  const LEAGUES = () => ({ playoff: { rounds: [
    lgRound("1/4", QF_TIES.map(([h, a, hid, aid, w, id]) => lgM(h, a, hid, aid, w, id, true))),
    lgRound("1/2", [
      lgM("Rosario Central", "TBD", 10084, null, null, 1000024701, false),
      lgM("Boca Juniors", "River Plate", 10077, 10076, null, 1000024702, false),
    ]),
  ] } });
  const ev = QF_TIES.map(([, , , , , id]) => ({ id: "fm" + id, st: "post", stage: "1/4", date: iso(LAST_FT) }));
  const TABLES = [
    { suf: ":0", rows: [{ t: "Instituto (Córdoba)" }, { t: "Boca Juniors" }, { t: "Vélez Sarsfield" }, { t: "Independiente" }] },
    { suf: ":1", rows: [{ t: "Rosario Central" }, { t: "Gimnasia La Plata" }, { t: "River Plate" }, { t: "Barracas Central" }] },
  ];
  // F1: the parser drops the placeholder side; total keeps the raw slot count.
  const parsed = stPlayoffParseLeague(LEAGUES());
  const qf = parsed.rounds[0], sf = parsed.rounds[1];
  check("F1 parser: QF round parses whole (4 ties, total 4)", qf.matchups.length === 4 && qf.total === 4, JSON.stringify({ n: qf.matchups.length, total: qf.total }));
  check("F1 parser: SF round drops the TBD side (1 tie parsed, total 2)", sf.matchups.length === 1 && sf.total === 2, JSON.stringify({ n: sf.matchups.length, total: sf.total }));
  check("F1 parser: the surviving SF tie is Boca–River", sf.matchups[0] && sf.matchups[0].home === "Boca Juniors" && sf.matchups[0].away === "River Plate", JSON.stringify(sf.matchups));
  check("F1 isBadScorer: TBD/TBC/TBA/UNKNOWN are placeholders", isBadScorer("TBD") && isBadScorer("tbc") && isBadScorer("<TBD>") && isBadScorer("UNKNOWN"), "");
  check("F1 isBadScorer: real team names are not placeholders", !isBadScorer("Rosario Central") && !isBadScorer("Boca Juniors"), "");
  // F2: inside the 12h wait window -> "playoff pairings pending", no seal.
  {
    globalThis.fetch = async (url) => String(url).includes("/api/data/leagues") ? jsonResp(LEAGUES()) : new Response("{}", { status: 404 });
    const env = makeEnv({});
    const d = await stPlayoffData(env, ev, "quarterfinals", TABLES, NOW, LAST_FT);
    check("F2 inside 12h: skip 'playoff pairings pending'", !!d && d.skip === "playoff pairings pending", JSON.stringify(d));
    globalThis.fetch = realFetch;
  }
  // F3: past the 12h window -> qualifiers post WITHOUT the pairings block
  // (next: []), never a half-pairing, never "تبد".
  {
    globalThis.fetch = async (url) => String(url).includes("/api/data/leagues") ? jsonResp(LEAGUES()) : new Response("{}", { status: 404 });
    const env = makeEnv({});
    const d = await stPlayoffData(env, ev, "quarterfinals", TABLES, NOW, NOW - 13 * H);
    check("F3 past 12h: qualifiers returned, pairings dropped (next: [])", !!d && !d.skip && Array.isArray(d.next) && d.next.length === 0 && d.winners.length === 4, JSON.stringify(d));
    check("F3 past 12h: nextKey is the semifinal", !!d && d.nextKey === "semifinals", JSON.stringify(d && d.nextKey));
    check("F3 past 12h: all four QF winners named", !!d && ["Vélez Sarsfield", "Rosario Central", "Instituto", "Boca Juniors"].every((w) => d.winners.some((x) => x.name === w)), JSON.stringify(d && d.winners));
    globalThis.fetch = realFetch;
  }
}

// ---------- (G) Q3 — unwrapped env (no DO binding): publish proceeds ----------
// Fable's Q3 test expects this: no QUOTA binding means the DO-read-miss
// failure mode cannot exist (seals live in the same KV being read), so the
// claim is inapplicable, not failed — plain-KV behaviour unchanged.
{
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = fakeEnvPlain(postableSeeds());
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("G1 unwrapped env: the round table POSTS (claim inapplicable, no DO)", !!tablePost(out) && tablePost(out).kind === "table2", JSON.stringify(out));
  check("G1 unwrapped env: dayKey sealed 'round'", (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  check("G1 unwrapped env: doDown guard inert (no doDown property)", env.STATE.doDown === undefined, String(env.STATE.doDown));
  globalThis.fetch = realFetch; unfreezeDate();
}

globalThis.Date = realDate;
globalThis.fetch = realFetch;
console.log(`\nB1-PUBLISHING-CONTROL-2026-11-30: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
