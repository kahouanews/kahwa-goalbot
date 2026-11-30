// test-b1-followup-2026-11-30.mjs — B1 follow-up (F1–F7) tests.
// Implements the follow-up list from B1-TRIO-COMPARISON.md (GPT-6.2 verdict
// reconciled against PR #153). One file, sections H1–H7 mapping to F1–F7.
// Harness copied from test-b1-publishing-control-2026-11-30.mjs (mock DO +
// wrapped env + Zernio leg + UECL round-4 fixtures); the playoff section
// (H5) reuses test-standings-playoff-round-2026-11-26.mjs's harness.
//
// DELIBERATE DEVIATIONS from GPT-6.2's test table (see the follow-up log):
//  - test-pub-gate-stop: NOT re-implemented — B1 §A already pins the CORRECT
//    shape (settled:false, no out-growth, cap refunded). GPT's version
//    asserts send2Ok false on ITS hunk's {settled:true} return, which is
//    false against the real send2Ok (L10835) and is the rejected hunk.
//  - test-playoff-tbd-parse / -failclosed / -render: covered by B1 §F.
//  - test-t2-claim-fail-closed: covered by B1 §E2 (claim unreadable).
//  - test-t2-data-branch-claim: NOT implementable as GPT specified — its
//    scenario ("main branch hits a continue and the data branch becomes
//    reachable") contradicts the control flow: a `continue` goes to the NEXT
//    league, never falls through to the data branch (which runs only when
//    allT is false). Covered in substance by B1 §E4/E5.
//  - test-seal-regression-p0-7-p0-8: covered by B1 §B/§E; the B1 file is
//    re-run alongside this one (see the log).
//  - test-pub-gate-story: ADOPTED with the PR #153 adaptation — under PR
//    #153's settled:false shape, t2Publish returns BEFORE the story line
//    when stopped, so the ENABLED=false case is vacuous (send2 refuses
//    first); the pubOff unit test is the real pin for the condition, and
//    the t2Publish cases pin the wiring (story fires iff enabled + unset).
//  - test-t2-claim-exactly-once: the basic exactly-once is B1 §E1; the
//    delta adopted here is the LEVEL-≥2 SHED REPRODUCTION (§H7).
//  - T2 (mis-nested guardLog, comparison "verified real at L10853"):
//    REFUTED by direct inspection — the branch line L10871 (8588ac77
//    L10853) is `String((e && e.message) || e).slice(0, 120), []` with the
//    `[]` as guardLog's 4th argument; GPT misquoted the parens. NOT a bug,
//    no F8, recorded as closed-not-a-bug in the follow-up log.
//
// Run: node test-b1-followup-2026-11-30.mjs  (exit 1 on any FAIL)
import * as W from "./worker.js";
const {
  send2, send2Ok, table2Tick, standingsRun, stPlayoffParseLeague, stPlayoffData,
  wrapState, guardFlush, kcHandle, t2Claim, t2SealOk, pubOff, t2Publish,
  t2Standings, T2_COMPS, getDoLvl,
} = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const realDate = globalThis.Date;

// ---------- mock Durable Object (B1 file shape + put-fail + stats override) ----------
// failSwitch: { claim: true } kc_claim throws; { mget: true } kc_mget throws;
// { put: true } kc_put throws ("do shed" for puts only); { putKeys: [...] }
// kc_put throws ONLY for keys starting with one of those prefixes (lets the
// DO die mid-tick, after the guard has passed — the t2_seal_unverified case).
// statsOverride: { lvl, q } makes kc_stats report a throttle level (shed test).
function makeDo(failSwitch = {}, sharedSt = null, statsOverride = null) {
  const st = sharedSt || new Map();
  const ops = [];
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    ops.push(b.op);
    if (b.op === "kc_mget") {
      if (failSwitch.mget) throw new Error("do down (test)");
      const m = {};
      for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; }
      return { ok: true, m };
    }
    if (b.op === "kc_put") {
      if (failSwitch.put || (failSwitch.putKeys && failSwitch.putKeys.some((p) => String(b.k).startsWith(p)))) throw new Error("do shed (test)");
      st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true };
    }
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
    if (b.op === "kc_stats") {
      const r = { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
      if (statsOverride) { r.lvl = statsOverride.lvl; r.pct = { ...r.pct, q: statsOverride.q }; }
      return r;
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
  const QUOTA = { idFromName: (_n) => "page", get: (_id) => stub };
  QUOTA._ops = ops;
  return { QUOTA, _st: st, _ops: ops };
}
function makeEnv(vars = {}, seeds = {}, failSwitch = {}, sharedSt = null, statsOverride = null) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st, _ops } = makeDo(failSwitch, sharedSt, statsOverride);
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, QUOTA, _store: store, _doStore: _st, _ops };
  return wrapState(raw);
}
// Wrapped env whose RAW KV put throws (DO + raw KV both down for S.put).
function makeEnvThrowPut(vars = {}, seeds = {}, failSwitch = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async () => { throw new Error("raw KV down (test)"); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st, _ops } = makeDo(failSwitch);
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, QUOTA, _store: store, _doStore: _st, _ops };
  return wrapState(raw);
}
// Shared-DO env (B1 file pattern): same DO store, fresh read memo + fresh raw KV.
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
const guardRows = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]"); };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

// ---------- shared publish-leg stubs (test-luna-g2-send2) ----------
const zernioOk = () => new Response(JSON.stringify({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }), { status: 200, headers: { "content-type": "application/json" } });
const zernioBudget = () => { throw new Error("Too many subrequests by single Worker invocation"); };
const MSG = "اختبار النشر\n\n🕘 الجزائر 20:00 | غرينتش 19:00 | السعودية 22:00\n\n#كرة_القدم #رياضة";
const pdayToday = "pday:" + new Date().toISOString().slice(0, 10);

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
const freezeDateAt = (ts) => { globalThis.Date = class extends realDate { constructor(...a) { super(...(a.length ? a : [ts])); } static now() { return ts; } }; };
const freezeDate = () => freezeDateAt(NOW1);
const unfreezeDate = () => { globalThis.Date = realDate; };
// Fetch router for table2Tick sections: serves FotMob/ESPN/cloudinary, counts
// provider publish attempts, THROWS on any other host.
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
// Fetch router for the UEL data branch (no matches today): same legs as
// tableFetch, plus the UEL standings endpoint; zernio ok or budget.
function dataFetch(zernioMode, counter) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) { counter.n++; return zernioMode === "budget" ? zernioBudget() : zernioOk(); }
    if (u.includes("example.com/make2")) { counter.n++; return new Response("refused", { status: 500 }); }
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp({ leagues: [] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/t2c_test" });
    return new Response("{}", { status: 404 });
  };
}

// ---------- (H1) F1 — t2chk written ONLY on a confirmed data publish (E5 wart) ----------
// Setup mirrors B1 §E5 (UEL, no matches today, hist + snap + pend seeded).
async function dataSeeds() {
  const UEL = T2_COMPS.find((c) => c.lg === "uefa.europa");
  const env0 = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false" });
  const T = await t2Standings(env0, UEL);
  return { UEL, T };
}
{
  // H1a: data publish REFUSED (budget) -> t2chk NOT written, t2pend KEPT,
  // claim released; the next tick re-evaluates (no "data-checked" skip).
  freezeDate();
  const counter = { n: 0 };
  dataFetch("budget", counter);
  const { T } = await dataSeeds();
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    {
      "t2hist:uefa.europa": JSON.stringify([{ t: NOW1 - 2 * 3600000, sig: "old-sig", psig: "old-psig", n: 3, kind: "round" }]),
      "t2snap:uefa.europa": JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))),
      "t2pend:uefa.europa": JSON.stringify({ psig: T.psig, t: NOW1 - 3600000 }),
    });
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa", now: NOW1 });
  check("H1a refused: no data post", !out.some((e) => e.kind === "table2"), JSON.stringify(out));
  check("H1a refused: t2chk NOT written (E5 fixed — retry not suppressed 6h)", (await env.STATE.get("t2chk:uefa.europa")) === null, String(await env.STATE.get("t2chk:uefa.europa")));
  check("H1a refused: t2pend KEPT (not deleted on a refused post)", (await env.STATE.get("t2pend:uefa.europa")) !== null, String(await env.STATE.get("t2pend:uefa.europa")));
  check("H1a refused: exactly one provider attempt, failed at the provider (budget is a provider failure, not a pre-attempt gate)", counter.n === 1, "n=" + counter.n);
  // Tick 2, still budget: re-evaluates the data branch instead of "data-checked".
  const out2 = await table2Tick(env, { dry: false, lg: "uefa.europa", now: NOW1 });
  check("H1a tick 2: no 'data-checked' skip (the branch retried)", !out2.some((e) => String(e.skip || "") === "data-checked"), JSON.stringify(out2));
  check("H1a tick 2: still refused, still no t2chk", out2.some((e) => String(e.skip || "").startsWith("data publish refused")) && (await env.STATE.get("t2chk:uefa.europa")) === null, JSON.stringify(out2));
  globalThis.fetch = realFetch; unfreezeDate();
}
{
  // H1b: data publish SUCCEEDS -> t2chk written once, t2pend deleted; the
  // next tick skips "data-checked" (the 6h throttle still works).
  freezeDate();
  const counter = { n: 0 };
  dataFetch("ok", counter);
  const { T } = await dataSeeds();
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    {
      "t2hist:uefa.europa": JSON.stringify([{ t: NOW1 - 2 * 3600000, sig: "old-sig", psig: "old-psig", n: 3, kind: "round" }]),
      "t2snap:uefa.europa": JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))),
      "t2pend:uefa.europa": JSON.stringify({ psig: T.psig, t: NOW1 - 3600000 }),
    });
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa", now: NOW1 });
  check("H1b success: the data post goes out (kind corr)", out.some((e) => e.kind === "table2" && e.t2kind === "corr"), JSON.stringify(out));
  check("H1b success: exactly one provider attempt", counter.n === 1, "n=" + counter.n);
  check("H1b success: t2chk written '1' on confirmed publish", (await env.STATE.get("t2chk:uefa.europa")) === "1", String(await env.STATE.get("t2chk:uefa.europa")));
  check("H1b success: t2pend deleted", (await env.STATE.get("t2pend:uefa.europa")) === null, String(await env.STATE.get("t2pend:uefa.europa")));
  // Tick 2: the 6h throttle holds — "data-checked", no re-fetch, no repost.
  const out2 = await table2Tick(env, { dry: false, lg: "uefa.europa", now: NOW1 });
  check("H1b tick 2: skip 'data-checked' (throttle intact)", out2.some((e) => String(e.skip || "") === "data-checked"), JSON.stringify(out2));
  check("H1b tick 2: zero additional provider attempts", counter.n === 1, "n=" + counter.n);
  globalThis.fetch = realFetch; unfreezeDate();
}

// ---------- (H2) F2 — S.put reports durability; t2SealOk write-then-prove ----------
{
  // H2a: S.put returns true when the DO accepts the write.
  const env = makeEnv({});
  check("H2a S.put DO accept -> true", (await env.STATE.put("t2day:probe-a", "round", { expirationTtl: 100 })) === true);
  check("H2a S.put DO accept: value readable back", (await env.STATE.get("t2day:probe-a")) === "round");
}
{
  // H2b: S.put returns true when the DO is down but raw KV accepts.
  const env = makeEnv({}, {}, { put: true });
  check("H2b S.put DO down + raw KV accepts -> true", (await env.STATE.put("t2day:probe-b", "round", { expirationTtl: 100 })) === true);
  check("H2b S.put DO down + raw KV accepts: value in raw KV", (await env.STATE.get("t2day:probe-b")) === "round");
}
{
  // H2c: S.put returns false when the DO AND raw KV are both down.
  const env = makeEnvThrowPut({}, {}, { put: true });
  check("H2c S.put DO down + raw KV throws -> false", (await env.STATE.put("t2day:probe-c", "round", { expirationTtl: 100 })) === false);
}
{
  // H2d: S.put returns false for a NO_FALLBACK key with the DO down (memory
  // only — never durable), with the KV budget on.
  const env = makeEnv({ KV_BUDGET: "true" }, {}, { put: true });
  check("H2d S.put NO_FALLBACK key + DO down -> false (memory only)", (await env.STATE.put("sb:probe-d", "x", { expirationTtl: 100 })) === false);
}
{
  // H2e: KV_ONLY keys still return kvPut's boolean (regression: unchanged).
  const env = makeEnv({});
  check("H2e S.put KV_ONLY key -> true (kvPut boolean preserved)", (await env.STATE.put("count2:2026-11", "5", { expirationTtl: 100 })) === true);
}
{
  // H2f: t2SealOk true when the put reports durable + value readable back.
  const env = makeEnv({});
  check("H2f t2SealOk put-true -> true", (await t2SealOk(env, "t2day:seal-f", "round")) === true);
  check("H2f t2SealOk put-true: seal landed", (await env.STATE.get("t2day:seal-f")) === "round");
}
{
  // H2g: t2SealOk false when the put reports failure and raw has nothing —
  // AND the memo is dropped (g64 F1, 2026-11-30): a failed durable write no
  // longer leaves a phantom memo seal, so S.get returns null — the old
  // premise ("S.get returns the phantom") pinned the removed behaviour.
  const env = makeEnvThrowPut({}, {}, { put: true });
  check("H2g t2SealOk put-false + raw empty -> false", (await t2SealOk(env, "t2day:seal-g", "round")) === false);
  check("H2g memo dropped: S.get returns null (no phantom seal)", (await env.STATE.get("t2day:seal-g")) === null);
  check("H2g memo dropped: raw store is empty (nothing durable)", env._store.get("t2day:seal-g") === undefined, String(env._store.get("t2day:seal-g")));
}
{
  // H2h: t2SealOk true when the put reports failure but raw reads the value
  // back (the OR branch — a DO-accepted write is not visible in raw KV,
  // and a raw-KV write is not visible to the put's return).
  const env = makeEnvThrowPut({}, { "t2day:seal-h": "round" }, { put: true });
  check("H2h t2SealOk put-false + raw read-back -> true", (await t2SealOk(env, "t2day:seal-h", "round")) === true);
}
{
  // H2i: advisory t2_seal_unverified line fires when a confirmed publish
  // cannot prove its day seal (DO + raw KV both down for puts); control
  // with a healthy DO logs no such line. The DO dies MID-TICK here
  // (putKeys: only t2day: puts throw): a DO dead from tick start would
  // trip B1's fail-closed doDown guard before any publish, so the
  // advisory is only reachable when the store dies after the guard
  // passes — exactly the production shape (store dies during the publish).
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = makeEnvThrowPut({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds(), { putKeys: ["t2day:"] });
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("H2i shed seals: the round table still POSTS (advisory, never aborts)", !!tablePost(out) && tablePost(out).kind === "table2", JSON.stringify(out));
  // Durability asserted via the STORES, not S.get: S.put sets the invocation
  // memo on its first line, so S.get would return the phantom seal.
  check("H2i shed seals: dayKey NOT in raw KV (put shed)", env._store.get(DAY_KEY) === undefined, "dayKey=" + JSON.stringify(env._store.get(DAY_KEY)));
  check("H2i shed seals: dayKey NOT in the DO mirror either", ![...env._doStore.keys()].some((k) => k === "kc:" + DAY_KEY), JSON.stringify([...env._doStore.keys()]));
  const gl = await guardRows(env);
  check("H2i shed seals: t2_seal_unverified guard row logged", gl.some((l) => l.what === "t2_seal_unverified"), JSON.stringify(gl.map((l) => l.what)));
  globalThis.fetch = realFetch; unfreezeDate();
  // Control: healthy DO -> post + sealed dayKey + no unverified line.
  freezeDate();
  const counter2 = { n: 0 };
  tableFetch("ok", counter2);
  const env2 = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", CARD_TEMPLATE: "legacy", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out2 = await table2Tick(env2, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("H2i control: the round table POSTS", !!tablePost(out2) && tablePost(out2).kind === "table2", JSON.stringify(out2));
  check("H2i control: dayKey sealed 'round'", (await env2.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env2.STATE.get(DAY_KEY)));
  const gl2 = await guardRows(env2);
  check("H2i control: no t2_seal_unverified row when the seal is durable", !gl2.some((l) => l.what === "t2_seal_unverified"), JSON.stringify(gl2.map((l) => l.what)));
  globalThis.fetch = realFetch; unfreezeDate();
}

// ---------- (H3) F3 — pubOff predicate + t2Publish story-call wiring ----------
{
  // H3a: pubOff unit pins (direct-publisher form: explicit-false only).
  check("H3a pubOff: ENABLED=false stops (even with ENABLED2=true)", pubOff({ ENABLED: "false", ENABLED2: "true" }) === true);
  check("H3a pubOff: both true allows", pubOff({ ENABLED: "true", ENABLED2: "true" }) === false);
  check("H3a pubOff: ENABLED2=false stops", pubOff({ ENABLED: "true", ENABLED2: "false" }) === true);
  check("H3a pubOff: ENABLED2 unset stops (no lane)", pubOff({ ENABLED: "true" }) === true);
  check("H3a pubOff: ENABLED unset allows (explicit-false — test/preview envs)", pubOff({ ENABLED2: "true" }) === false);
  check("H3a pubOff: both false stops", pubOff({ ENABLED: "false", ENABLED2: "false" }) === true);
}
{
  // H3b: t2Publish wiring — story fires iff enabled AND the story flag is
  // not "false". Observed via the sp_check op (postStory's quota check):
  // the story leg itself (Buffer) is off in tests, so no provider fetch.
  // Legacy mode (CARD_TEMPLATE:"legacy") is REQUIRED here: in emerald mode
  // (the default) t2Publish returns inside the emerald branch — "no story
  // in emerald mode" — so the story line is unreachable whatever pubOff
  // says. All three cases run legacy. The stopped case pins the wiring
  // under the stop, where table2Tick itself derives dry=true, so the out
  // entry is a dry preview (not a post): the pins there are zero provider
  // attempts, no seal, no sp_check — NOT the absence of the out entry.
  // NOTE on the ENABLED=false case: under PR #153's settled:false shape
  // t2Publish returns BEFORE the story line (send2 refuses), so that case
  // pins the wiring, not the condition — the condition is pinned by H3a
  // above. (Under GPT-6.2's rejected settled:true shape the story line
  // WOULD be reached while stopped, which is why its test is meaningful
  // there and vacuous here — see the file header.)
  const spChecks = (env) => env._ops.filter((o) => o === "sp_check").length;
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  // Control: enabled, TABLE_V2_STORY unset -> story fires once.
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", CARD_TEMPLATE: "legacy", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("H3b control: the round table POSTS", !!tablePost(out) && tablePost(out).kind === "table2", JSON.stringify(out));
  check("H3b control: postStory called once (sp_check === 1)", spChecks(env) === 1, "sp_check=" + spChecks(env));
  globalThis.fetch = realFetch; unfreezeDate();
  // TABLE_V2_STORY=false -> story never fires.
  freezeDate();
  const counter2 = { n: 0 };
  tableFetch("ok", counter2);
  const env2 = makeEnv({ TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out2 = await table2Tick(env2, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("H3b story=false: the round table POSTS", !!tablePost(out2) && tablePost(out2).kind === "table2", JSON.stringify(out2));
  check("H3b story=false: postStory NOT called (sp_check === 0)", spChecks(env2) === 0, "sp_check=" + spChecks(env2));
  globalThis.fetch = realFetch; unfreezeDate();
  // ENABLED=false -> no post, no story (wiring pin; condition pinned by H3a).
  freezeDate();
  const counter3 = { n: 0 };
  tableFetch("ok", counter3);
  const env3 = makeEnv({ TABLE_V2: "true", ENABLED: "false", ENABLED2: "true", ROUND_ALBUM: "false", CARD_TEMPLATE: "legacy", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const out3 = await table2Tick(env3, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("H3b stopped: dry preview only — no day seal written", (await env3.STATE.get(DAY_KEY)) === null, "dayKey=" + JSON.stringify(await env3.STATE.get(DAY_KEY)));
  check("H3b stopped: postStory NOT called (sp_check === 0)", spChecks(env3) === 0, "sp_check=" + spChecks(env3));
  check("H3b stopped: zero provider attempts", counter3.n === 0, "n=" + counter3.n);
  globalThis.fetch = realFetch; unfreezeDate();
}

// ---------- (H4) F4 — kc_claim reply contract, pinned against the REAL handler ----------
// Minimal Map-backed DO store driving the REAL exported kcHandle.
function fakeDOStore() {
  const m = new Map();
  return {
    _m: m,
    get: async (k) => { if (Array.isArray(k)) { const r = new Map(); for (const kk of k) { const e = m.get(kk); if (e !== undefined) r.set(kk, e); } return r; } return m.has(k) ? m.get(k) : null; },
    put: async (k, v) => { m.set(k, v); },
    list: async ({ prefix, limit } = {}) => { const r = new Map(); for (const [k, v] of m) if (!prefix || k.startsWith(prefix)) r.set(k, v); return r; },
  };
}
{
  // H4a: the real kc_claim handler — won, held, tombstone, expired.
  const st = fakeDOStore();
  const w1 = await kcHandle(st, { op: "kc_claim", k: "t2pub:ita.1:abc", ttl: 60 });
  check("H4a kc_claim won: {ok:true} and NO 'won' field", !!w1 && w1.ok === true && !("won" in w1), JSON.stringify(w1));
  const w2 = await kcHandle(st, { op: "kc_claim", k: "t2pub:ita.1:abc", ttl: 60 });
  check("H4a kc_claim held: {ok:false, v:'1'} (the stored value)", !!w2 && w2.ok === false && w2.v === "1", JSON.stringify(w2));
  const d = await kcHandle(st, { op: "kc_del", k: "t2pub:ita.1:abc" });
  check("H4a kc_del: {ok:true}", !!d && d.ok === true, JSON.stringify(d));
  const w3 = await kcHandle(st, { op: "kc_claim", k: "t2pub:ita.1:abc", ttl: 60 });
  check("H4a kc_claim after tombstone: won again (tombstoned = absent)", !!w3 && w3.ok === true && !("won" in w3), JSON.stringify(w3));
  // Expired entry: stored directly with a past expiry.
  st._m.set("kc:t2pub:ger.1:exp", { v: "1", e: Date.now() - 1000 });
  const w4 = await kcHandle(st, { op: "kc_claim", k: "t2pub:ger.1:exp", ttl: 60 });
  check("H4a kc_claim expired entry: won again", !!w4 && w4.ok === true, JSON.stringify(w4));
}
{
  // H4b: t2Claim against the REAL kcHandle (QUOTA stub wired to it) — direct
  // r.ok: win -> true, held {ok:false, v} -> false (a loss, not a win).
  // GPT-6.2's inferred `r.ok && r.won !== false` test is replaced: there is
  // no `won` field to test (H4a), so the direct check is the contract.
  const st = fakeDOStore();
  const QUOTA = { idFromName: (_n) => "page", get: (_id) => ({ fetch: async (_url, opts) => ({ json: async () => kcHandle(st, JSON.parse(opts.body)) }) }) };
  const env = { QUOTA, STATE: { get: async () => null, put: async () => {}, delete: async () => {} } };
  check("H4b t2Claim first call: true (won)", (await t2Claim(env, "t2pub:ita.1:xyz")) === true);
  check("H4b t2Claim second call: false (held {ok:false, v} is a loss)", (await t2Claim(env, "t2pub:ita.1:xyz")) === false);
  check("H4b t2Claim different key: true (independent claim)", (await t2Claim(env, "t2pub:ger.1:xyz")) === true);
}
{
  // H4c: t2Claim fail-closed — quotaDO throws -> null (not false, not true);
  // no QUOTA binding -> true (claim inapplicable, same as PR #153).
  const QUOTA_THROW = { idFromName: (_n) => "page", get: (_id) => ({ fetch: async () => { throw new Error("do down (test)"); } }) };
  const envThrow = { QUOTA: QUOTA_THROW, STATE: { get: async () => null, put: async () => {}, delete: async () => {} } };
  check("H4c t2Claim DO unreachable: null (fail closed)", (await t2Claim(envThrow, "t2pub:ita.1:null")) === null);
  const envPlain = { STATE: { get: async () => null, put: async () => {}, delete: async () => {} } };
  check("H4c t2Claim no QUOTA: true (inapplicable, not failed)", (await t2Claim(envPlain, "t2pub:ita.1:plain")) === true);
}

// ---------- (H5) F5 — playoff zone dedupe: two zones, two posts, two seal keys ----------
// Harness trimmed from test-standings-playoff-round-2026-11-26.mjs (the
// "playoff8complete" mode only): the 8th finals are done, all 4 QF ties are
// drawn, so BOTH zones post the qualified list + the same pairings block.
const H = 3600000, NOW5 = Date.now();
const iso5 = (ms) => new Date(ms).toISOString();
const LAST_FT5 = NOW5 - 5 * H;
const R16_TIES5 = [
  [1000023194, "Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 121],
  [1000023196, "Defensa y Justicia", "Barracas Central", 161730, 213534, 213534, 102],
  [1000023199, "Argentinos Juniors", "Independiente", 10086, 10078, 10078, 100],
  [1000023195, "Rosario Central", "Gimnasia Mendoza", 10084, 568727, 10084, 77],
  [1000023193, "River Plate", "Lanús", 10076, 10082, 10076, 74],
  [1000023192, "Instituto", "Huracán", 10090, 10081, 10090, 71],
  [1000023198, "Gimnasia LP", "Newell's Old Boys", 10103, 10201, 10103, 52],
  [1000023197, "Boca Juniors", "Independiente Rivadavia", 10077, 161729, 10077, 0],
];
const QF_TIES5 = [
  [1000024632, "Vélez Sarsfield", "Independiente", 10079, 10078, 10079, 6],
  [1000024633, "Rosario Central", "Barracas Central", 10084, 213534, 10084, 4],
  [1000024638, "Instituto", "River Plate", 10090, 10076, 10090, 2],
  [1000024641, "Boca Juniors", "Gimnasia LP", 10077, 10103, 10077, 0],
];
const fmMatch5 = (id, home, away, stage, ms) => ({ id, home: { name: home }, away: { name: away },
  status: { utcTime: iso5(ms), finished: true, started: true }, tournamentStage: stage });
const FM_BUNDLE5 = () => ({ leagues: [{ name: "Liga Profesional - Clausura - 8th Finals", ccode: "ARG", matches:
  R16_TIES5.map(([id, h, a, , , , bh]) => fmMatch5(String(id), h, a, "Clausura - 8th Finals", LAST_FT5 - bh * H)) }] });
const lgM5 = (home, away, homeId, awayId, winnerId, matchId, finished) => ({
  homeTeam: home, awayTeam: away, homeTeamId: homeId, awayTeamId: awayId,
  winner: winnerId, aggregatedWinner: winnerId,
  matches: [{ matchId, status: { utcTime: iso5(LAST_FT5), finished, scoreStr: finished ? "2 - 1" : null } }],
});
const lgRound5 = (stage, matchups) => ({ stage, participantCount: matchups.length * 2, started: true, matchups });
const LEAGUES5 = () => ({ playoff: { rounds: [
  lgRound5("1/8", R16_TIES5.map(([id, h, a, hid, aid, w]) => lgM5(h, a, hid, aid, w, id, true))),
  lgRound5("1/4", QF_TIES5.map(([id, h, a, hid, aid]) => lgM5(h, a, hid, aid, null, id, false))),
] } });
const sbEv5 = (home, away, state, ms) => ({
  id: "e" + home + away, date: iso5(ms), status: { type: { state } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: home } },
    { homeAway: "away", team: { displayName: away } } ] }],
});
const SB5 = {
  "arg.1": { events: [sbEv5("Boca Juniors", "Independiente Rivadavia", "post", LAST_FT5), sbEv5("Rosario Central", "San Lorenzo", "post", LAST_FT5 - 2 * H)] },
  "bra.1": { events: [sbEv5("Flamengo", "Palmeiras", "post", LAST_FT5), sbEv5("Botafogo", "São Paulo", "pre", NOW5 + 12 * H)] },
  "sau.1": { events: [] },
  "egy.1": { events: [] },
};
const stEnt5 = (name, rank, pts, gp) => ({ team: { displayName: name }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts },
  { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: 5 } ] });
const STANDINGS5 = {
  "arg.1": { children: [
    { name: "Group A", standings: { entries: [stEnt5("Instituto (Córdoba)", 1, 34, 16), stEnt5("Boca Juniors", 2, 33, 16), stEnt5("Vélez Sarsfield", 3, 28, 16), stEnt5("Independiente", 7, 23, 16)] } },
    { name: "Group B", standings: { entries: [stEnt5("Rosario Central", 1, 34, 16), stEnt5("Gimnasia La Plata", 3, 31, 16), stEnt5("River Plate", 4, 26, 16), stEnt5("Barracas Central", 5, 26, 16)] } },
  ] },
  "bra.1": { children: [{ name: "2026", standings: { entries: [stEnt5("Flamengo", 1, 70, 34), stEnt5("Palmeiras", 2, 68, 34)] } }] },
};
const wikiUpdate5 = iso5(LAST_FT5 - 3 * 24 * H).slice(0, 10);
const wikiText5 = () => `{{#invoke:Sports table|main|style=WDL
|update=${wikiUpdate5}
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
function fakeEnv5() {
  const m = new Map();
  return {
    TABLE_V2: "true", ENABLED: "true", TABLE_V2_CRON: "slot",
    STATE: {
      _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); },
    },
  };
}
{
  // H5: the zone-dedupe pin — one post per zone, two DISTINCT seal keys,
  // each post listing ONLY its own qualifiers, both carrying the SAME
  // league-level pairings block. Pins "8 seconds apart is by design"
  // against a future over-eager dedupe (GPT test-playoff-zone-dedupe).
  const realFetch5 = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = (o, status = 200) => new Response(JSON.stringify(o), { status });
    if (u.includes("/api/data/leagues")) return body(LEAGUES5());
    if (u.includes("fotmob.com")) return body(FM_BUNDLE5());
    if (u.includes("thesportsdb.com/api/v1/json/123/eventsday.php")) {
      const d = (u.match(/[?&]d=(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
      const isFtDay = d === iso5(LAST_FT5).slice(0, 10);
      return body({ events: isFtDay ? [{ idEvent: "1", dateEvent: d, strTime: iso5(LAST_FT5).slice(11, 19), intHomeScore: "1", intAwayScore: "1", strHomeTeam: "JS Kabylie", strAwayTeam: "MC Alger" }] : [] });
    }
    if (u.includes("thesportsdb.com")) return body({ events: null });
    if (u.includes("/scoreboard?dates=")) {
      const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || "";
      return body(SB5[lg] || { events: [] });
    }
    if (u.includes("/standings")) {
      const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || "";
      return body(STANDINGS5[lg] || { children: [] });
    }
    if (u.includes("en.wikipedia.org") && u.includes("Algerian")) return body({ parse: { wikitext: wikiText5() } });
    if (u.includes("en.wikipedia.org")) return body({ query: { pages: {} } });
    if (u.includes("zernio.com") || u.includes("example.com/make2")) throw new Error("publish attempt in zone test: " + url);
    return body({}, 404);
  };
  const env = fakeEnv5();
  // Round 16 already posted + snapshots settled (same as the playoff file).
  await env.STATE.put("st:round:arg.1:0:16", "1");
  await env.STATE.put("st:round:arg.1:1:16", "1");
  const settle = await standingsRun(env, false, false);
  check("H5 settle: first run stores snapshots, posts nothing", settle.filter((o) => o.kind === "standings").length === 0, JSON.stringify(settle.map((o) => o.skip || o.kind)));
  for (const k of [...env.STATE._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env.STATE._m.get(k)); s.t = Date.now() - 3 * H; env.STATE._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
  const out = await standingsRun(env, false, false);
  const posts = out.filter((o) => o.kind === "standings" && o.message.includes("الدوري الأرجنتيني"));
  check("H5 zone dedupe: exactly TWO ARG posts (one per zone)", posts.length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  const za = posts.find((p) => p.message.includes("المجموعة أ"));
  const zb = posts.find((p) => p.message.includes("المجموعة ب"));
  check("H5 zone dedupe: zone A post exists, zone B post exists", !!za && !!zb, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  const keyA = "st:round:arg.1:0:playoff-8th-finals", keyB = "st:round:arg.1:1:playoff-8th-finals";
  check("H5 zone dedupe: two DISTINCT seal keys (differ by zone suf :0/:1)", keyA !== keyB && (await env.STATE.get(keyA)) === "1" && (await env.STATE.get(keyB)) === "1",
    `A=${JSON.stringify(await env.STATE.get(keyA))} B=${JSON.stringify(await env.STATE.get(keyB))}`);
  // The qualifier list and the pairings block share one message, so the
  // exclusivity check reads ONLY the qualifier head (before the pairings).
  const qa = za.message.split("مباريات ربع النهائي:")[0];
  const qb = zb.message.split("مباريات ربع النهائي:")[0];
  check("H5 zone dedupe: zone A lists ONLY its own qualifiers",
    ["إنستيتوتو", "بوكا جونيورز", "فيليز سارسفيلد", "إنديبندينتي"].every((n) => qa.includes("• " + n))
      && !["روزاريو سنترال", "خيمناسيا لابلاتا", "ريفر بليت", "باراكاس سنترال"].some((n) => qa.includes("• " + n)), za.message);
  check("H5 zone dedupe: zone B lists ONLY its own qualifiers",
    ["روزاريو سنترال", "خيمناسيا لابلاتا", "ريفر بليت", "باراكاس سنترال"].every((n) => qb.includes("• " + n))
      && !["إنستيتوتو", "بوكا جونيورز", "فيليز سارسفيلد", "إنديبندينتي"].some((n) => qb.includes("• " + n)), zb.message);
  check("H5 zone dedupe: BOTH posts carry the SAME league-level pairings block",
    posts.every((p) => ["فيليز سارسفيلد × إنديبندينتي", "روزاريو سنترال × باراكاس سنترال", "إنستيتوتو × ريفر بليت", "بوكا جونيورز × خيمناسيا لابلاتا"].every((t) => p.message.includes("• " + t))), JSON.stringify(posts.map((p) => p.message)));
  await env.STATE.delete("stlock");
  const out2 = await standingsRun(env, false, false);
  check("H5 zone dedupe: second run re-posts NOTHING (dedupe by stage key)", out2.filter((o) => o.kind === "standings").length === 0, JSON.stringify(out2.map((o) => o.skip || o.kind)));
  check("H5 zone dedupe: second run says already posted playoff", out2.some((o) => (o.skip || "").includes("already posted playoff 8th-finals")), JSON.stringify(out2.map((o) => o.skip || o.kind)));
  globalThis.fetch = realFetch5;
}

// ---------- (H6) F7 — pub-gate-dry spy: zero puts for ALL seal prefixes while stopped ----------
// (B1 §B pins dayKey/hist/t2seen/t2chk/t2scp key-by-key; this pins all seven
// prefixes — incl. t2pend/t2snap — at BOTH stores: the DO mirror (kc:*) and
// the raw KV. t2lock is the only put a dry tick may make.)
{
  freezeDate();
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = makeEnv({ TABLE_V2: "true", ENABLED: "false", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  const prefixes = ["t2day:", "t2seen:", "t2chk:", "t2pend:", "t2hist:", "t2snap:", "t2scp"];
  // Snapshot BEFORE the tick: postableSeeds() seeds t2hist:/t2seen: as
  // fixtures, so only NEW keys (or changed values) count as puts.
  const beforeRaw = new Set(env._store.keys());
  const beforeDo = new Set(env._doStore.keys());
  const beforeVals = new Map([...env._store.entries()].filter(([k]) => prefixes.some((p) => k.startsWith(p))));
  const out = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("H6 stopped: dry preview still computed (table2 entry = preview)", !!tablePost(out), JSON.stringify(out));
  check("H6 stopped: zero provider publish attempts", counter.n === 0, "n=" + counter.n);
  const rawHits = [...env._store.keys()].filter((k) => prefixes.some((p) => k.startsWith(p)) && !beforeRaw.has(k));
  check("H6 stopped: zero NEW seal puts in raw KV (all 7 prefixes)", rawHits.length === 0, JSON.stringify(rawHits));
  const doHits = [...env._doStore.keys()].filter((k) => prefixes.some((p) => k.startsWith("kc:" + p)) && !beforeDo.has(k));
  // A dry tick's READS migrate legacy-KV seeds into the DO mirror
  // (migrate-on-read) — those are copies, not seal writes: the mirror value
  // equals the seeded legacy value. A genuine seal write would carry a NEW
  // value (or a key that was never seeded).
  const doNewSeals = doHits.filter((k) => { const raw = env._store.get(k.slice(3)); const e = env._doStore.get(k); return !raw || !e || e.v !== String(raw); });
  check("H6 stopped: zero NEW seal puts in the DO mirror (all 7 prefixes)", doNewSeals.length === 0, JSON.stringify(doNewSeals));
  check("H6 stopped: seeded seal values unchanged (no overwrite)", [...beforeVals.entries()].every(([k, v]) => env._store.get(k) === v), JSON.stringify([...beforeVals.keys()]));
  globalThis.fetch = realFetch; unfreezeDate();
}

// ---------- (H7) F7 — the 29 Nov reproduction, branch-true: DO at level ≥2 ----------
// MUST RUN LAST: the level-2 latch (KV_LVL/DO_Q_PCT are module-level) persists
// for the rest of this process. The clock is advanced +10 min past NOW1 so
// lvl()'s 5-min refresh fires and reads the shed stats; the tick itself
// still runs at o.now = NOW1, so table logic is unchanged.
// GPT's test-t2-claim-exactly-once assumed a tick POSTS under a level-2 shed
// ("claim still wins") — that is FALSE on this branch: B1's doDown guard
// (table2Tick, before the claim gate) fails the tick CLOSED the moment any
// STATE touch latches doDown, and under a genuine shed the very first
// kc_mget/kc_put throws, so the guard fires before the claim is ever taken.
// What this section pins instead is the branch-true behaviour: a shed tick
// posts NOTHING, takes NO claim (so it consumes nothing a later healthy tick
// needs), and is idempotent. The exactly-once property across the shed
// boundary is E1 (claim-held) + the no-claim-taken pin here. The shed lifts
// only on the next UTC day (KV_LVL only rises within a day), so no
// "shed then healthy" transition is testable inside this process.
// NOTE: the t2_seal_unverified guard row is NOT asserted here — under a full
// shed the guard flush itself cannot land anywhere durable (kc_mput sheds,
// the KV fallback is level-gated), so the row is unobservable. The row IS
// pinned in §H2i, where the DO is healthy.
{
  const sharedSt = new Map();
  const { QUOTA, _st } = makeDo({}, sharedSt, { lvl: 2, q: 95 });
  freezeDateAt(NOW1 + 10 * 60000);
  const counter = { n: 0 };
  tableFetch("ok", counter);
  const env = makeEnvSharedDo(QUOTA, _st, { TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, postableSeeds());
  // Prologue: force lvl()'s refresh (a plain get reaches it via fill) so the
  // shed engages BEFORE tick 1; assert the premise explicitly.
  await env.STATE.get("t2lock");
  check("H7 shed premise: doLvl() === 2 (DO quota ≥90%, shedding)", getDoLvl() === 2, "doLvl=" + getDoLvl());
  check("H7 shed premise: S.put reports false while shedding", (await env.STATE.put("t2day:probe-shed", "x", { expirationTtl: 100 })) === false);
  const out1 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("H7 tick 1 (shed): NO post — B1's doDown guard fails the tick closed", !tablePost(out1) && out1.some((e) => String(e.skip || "").startsWith("state-unreadable")), JSON.stringify(out1));
  check("H7 tick 1 (shed): zero provider attempts", counter.n === 0, "n=" + counter.n);
  check("H7 tick 1 (shed): NO claim taken — the guard is before the claim gate", [..._st.keys()].filter((k) => k.startsWith("kc:t2pub:")).length === 0, JSON.stringify([..._st.keys()].filter((k) => k.startsWith("kc:"))));
  // Durability asserted via the STORES, not S.get: S.put sets the invocation
  // memo on its first line, so S.get would return the phantom seal.
  check("H7 tick 1 (shed): dayKey NOT in raw KV (nothing sealed)", env._store.get(DAY_KEY) === undefined, "dayKey=" + JSON.stringify(env._store.get(DAY_KEY)));
  check("H7 tick 1 (shed): no seal mirror in the DO (no kc:t2day:/kc:t2hist:)", ![..._st.keys()].some((k) => k.startsWith("kc:t2day:") || k.startsWith("kc:t2hist:")), JSON.stringify([..._st.keys()].filter((k) => k.startsWith("kc:"))));
  check("H7 tick 1 (shed): history seed untouched (round 3 only, not updated)", JSON.parse(env._store.get("t2hist:uefa.europa.conf") || "[]").length === 1 && JSON.parse(env._store.get("t2hist:uefa.europa.conf") || "[]")[0].sig === "round3-sig", env._store.get("t2hist:uefa.europa.conf"));
  // Tick 2: fresh env, SAME DO store (no claim was taken in tick 1 — the
  // shed tick consumed nothing), FRESH raw KV (seals lost — the 29 Nov
  // failure mode, caused here by the shed, not by wiping).
  const env2 = makeEnvSharedDo(QUOTA, _st, { TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" },
    { "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  const out2 = await table2Tick(env2, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("H7 tick 2 (still shed, seals lost): NO post — still state-unreadable", !tablePost(out2) && out2.some((e) => String(e.skip || "").startsWith("state-unreadable")), JSON.stringify(out2));
  check("H7 tick 2 (still shed): zero additional provider attempts", counter.n === 0, "n=" + counter.n);
  check("H7 tick 2 (still shed): STILL no claim taken (shed consumes nothing)", [..._st.keys()].filter((k) => k.startsWith("kc:t2pub:")).length === 0, JSON.stringify([..._st.keys()].filter((k) => k.startsWith("kc:"))));
  check("H7 tick 2 (still shed): dayKey NOT sealed", (await env2.STATE.get(DAY_KEY)) === null, "dayKey=" + JSON.stringify(await env2.STATE.get(DAY_KEY)));
  globalThis.fetch = realFetch; unfreezeDate();
}

globalThis.Date = realDate;
globalThis.fetch = realFetch;
console.log(`\nB1-FOLLOWUP-2026-11-30: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
