// test-fwave-seals-2026-11-27.mjs — F-WAVE seals/table2 (goalbot deep audit,
// today-models audit 2026-11-27, §4). Four findings, one file:
//
//   F-3  table2Tick head-of-line blocking: after a t2Publish / t2RoundAlbum
//        failure the loop still `break`s, so later leagues (UECL is last)
//        are never evaluated that tick. Fix: break only on success.
//        ALBUM NOTE (deliberate): the naive "move break inside success"
//        for the album branch would FALL THROUGH to a plain t2Publish for
//        the same league — an album-mode league would post a plain card,
//        seal, and STILL break, starving UECL exactly as before when the
//        plain retry succeeds. So the album failure path `continue`s the
//        loop instead (no plain fallback for album leagues). F3-A4 pins
//        that: it passes on baseline AND on the fix, and FAILS on the
//        naive move. F3-P2/P3 + F3-A2/A3 FAIL on baseline, PASS fixed.
//   F-12 scorersRun seals the week even when send2 refuses the post.
//        Fix: seal only when send2Ok() says the post went out.
//        F12-R2 FAILS on baseline, PASSES fixed.
//   F-13 onThisDayRun seals the day even when send2 refuses the post.
//        Same fix. F13-R2 FAILS on baseline, PASSES fixed.
//   F-14 mcSkipRetrySleep bleeds across days in mustCoverTick: declared
//        OUTSIDE `for (const day of days)`, set while processing yesterday
//        (>=3 FTs queued), never reset — so today's FTs skip the 45 s
//        scorer-retry sleep and fall straight to the ESPN fallback.
//        Fix: declare it inside the day loop. F14-2/F14-3 FAIL on
//        baseline, PASS fixed (the patched run takes ~45 s: one real
//        retry sleep for today's FT; yesterday's FTs have complete
//        FotMob scorers, so they never sleep).
//   P0-2 RESIDUAL (Opus chunk 3, added 27 Nov 2026): mcPublish's manual-KO
//        claim day falls back to wall-clock when ev.koDay is absent —
//        `const day = (ev && ev.koDay) || ymd(new Date())` — while the
//        feed/detector path claims the same ko:shared:/ko:fm: keys under
//        the EVENT day, so a manual KO posted across a UTC midnight from
//        its fixture day duplicates the detector KO. VERIFIED live:
//        ev.koDay is set ONLY when the manual entry carries e.date
//        (:7341); POST /manual stores entries verbatim with NO date
//        validation, so koDay is absent whenever Momo's entry has no
//        date; and the only other day source (fixtureTruth's day, from
//        FotMob utcTime) was never wired into ev.koDay. Fix: (a) the
//        manual loop fills koDay from the truth day when the entry has
//        no (valid) date, and logs when the two days disagree; (b) the
//        explicit-fmId truth branch attaches the day (fixtureTruthDecide
//        carries none); (c) mcPublish claims ONLY under a validated
//        event day and SKIPS the claims (loudly) when no event day
//        exists, instead of claiming under wall-clock; (d) the
//        posted-fixture rows use the same event day. P02-3b/P02-5/P02-6
//        FAIL on baseline, PASS fixed; P02-1/P02-2/P02-3a/P02-4 are pins
//        that pass on both.
//
// No live network: global fetch is stubbed. Harnesses are the proven
// shapes from test-luna-g2-send2-2026-11-27.mjs (wrapState env, Zernio
// leg) for F-3/F-12/F-13 and test-red-mustcover-2026-11-24.mjs (plain-KV
// env, Buffer capture) for F-14.
import * as W from "./worker.js";
const { table2Tick, onThisDayRun, mustCoverTick, wrapState, guardFlush, mcPublish, manualFtTick, koSharedKey, koFmKey } = W;
// scorersRun is NOT exported on baseline main (fixturesRun/onThisDayRun
// are; scorersRun was missed) — the fix adds the export, so the F-12
// section below degrades to explicit FAILs on baseline instead of
// aborting the file. The seal defect itself was verified by reading
// :8778-8779 on current main.
const scorersRunFn = W.scorersRun || null;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const RealDate = globalThis.Date;

// ---------- G2 harness (wrapState env + DO stub) ----------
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
const zernioOk = () => new Response(JSON.stringify({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }), { status: 200, headers: { "content-type": "application/json" } });
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

// ---------- F-3: two postable leagues, the first fails its render ----------
// UCL (first in T2_COMPS) fails t2Render: the FIRST Cloudinary chunk
// upload of the tick returns no public_id. UECL (last) must still be
// evaluated in the SAME tick. Frozen to 22:10Z 26 Nov 2026 (G2 T1 shape).
const NOW1 = Date.UTC(2026, 10, 26, 22, 10, 0);
const FM_BUNDLE_F3 = { leagues: [
  { name: "Champions League", ccode: "INT", matches: [
    { id: 6111001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "Real Madrid" }, away: { name: "Liverpool" } },
    { id: 6111002, status: { started: true, finished: true, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Arsenal" }, away: { name: "Bayern Munich" } },
  ] },
  { name: "Conference League", ccode: "INT", matches: [
    { id: 6110001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "RB Salzburg" }, away: { name: "Ararat-Armenia" } },
    { id: 6110002, status: { started: true, finished: true, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Crystal Palace" }, away: { name: "Real Sociedad" } },
  ] },
] };
const sbEvent = (id, date, home, away) => ({ id, date,
  status: { type: { completed: true, state: "post", name: "STATUS_FULL_TIME" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { id: "1", displayName: home } },
    { homeAway: "away", team: { id: "2", displayName: away } },
  ] }] });
const SB_DONE = {
  "uefa.champions": { events: [
    sbEvent("700101", "2026-11-26T17:45:00Z", "Real Madrid", "Liverpool"),
    sbEvent("700102", "2026-11-26T20:00:00Z", "Arsenal", "Bayern Munich"),
  ] },
  "uefa.europa.conf": { events: [
    sbEvent("700001", "2026-11-26T17:45:00Z", "RB Salzburg", "Ararat-Armenia"),
    sbEvent("700002", "2026-11-26T20:00:00Z", "Crystal Palace", "Real Sociedad"),
  ] },
};
const stF = (n, v) => ({ name: n, value: v });
const standingsEntry = ([id, en, rank, pts, note]) => ({
  team: { id, displayName: en, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] },
  note: { description: note },
  stats: [stF("rank", rank), stF("gamesPlayed", 4), stF("wins", Math.floor(pts / 3)), stF("ties", pts % 3), stF("losses", 0),
    stF("pointsFor", 8), stF("pointsAgainst", 4), stF("pointDifferential", 4), stF("points", pts)],
});
const UCL_ROWS = [
  ["102", "Real Madrid", 1, 12, "Qualifies for round of 16"], ["364", "Liverpool", 2, 10, "Qualifies for round of 16"],
  ["87", "Arsenal", 3, 9, "Qualifies for round of 16"], ["27", "Bayern Munich", 4, 8, "Qualifies for round of 16"],
  ["360", "Manchester City", 5, 7, "Qualifies for round of 16"], ["160", "Paris Saint-Germain", 6, 6, "Qualifies for round of 16"],
  ["83", "Barcelona", 7, 5, "Qualifies for round of 16"], ["66", "Inter", 8, 4, "Qualifies for round of 16"],
  ["106", "AC Milan", 9, 4, "Knockout phase playoffs - seeded"], ["124", "Borussia Dortmund", 10, 3, "Knockout phase playoffs - seeded"],
  ["130", "Juventus", 11, 1, "Knockout phase playoffs - seeded"], ["96", "Atlético Madrid", 12, 0, "Eliminated"],
];
const UECL_ROWS = [
  ["2790", "RB Salzburg", 1, 12, "Qualifies for round of 16"], ["622", "Ferencváros", 2, 10, "Qualifies for round of 16"],
  ["433", "Sparta Prague", 3, 9, "Qualifies for round of 16"], ["139", "Ajax", 4, 8, "Qualifies for round of 16"],
  ["2994", "Braga", 5, 7, "Qualifies for round of 16"], ["441", "Anderlecht", 6, 6, "Qualifies for round of 16"],
  ["3611", "Gent", 7, 5, "Qualifies for round of 16"], ["620", "Brann", 8, 4, "Qualifies for round of 16"],
  ["987", "Lillestrom", 9, 4, "Knockout phase playoffs - seeded"], ["2990", "Lech Poznań", 10, 3, "Knockout phase playoffs - seeded"],
  ["20024", "Ararat-Armenia", 11, 1, "Knockout phase playoffs - seeded"], ["2528", "Kairat Almaty", 12, 0, "Eliminated"],
];
const STANDINGS_F3 = {
  "uefa.champions": { children: [{ standings: { entries: UCL_ROWS.map(standingsEntry) } }] },
  "uefa.europa.conf": { children: [{ standings: { entries: UECL_ROWS.map(standingsEntry) } }] },
};
const hist3 = (t) => JSON.stringify([{ t, sig: "round3-sig", psig: "round3-psig", n: 3, kind: "round" }]);
const seedsF3 = () => ({
  "t2hist:uefa.champions": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.champions:20261126": String(NOW1 - 15 * 60000),
  "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000),
});
const tablePost = (out, lg) => out.find((e) => e.lg === lg && (e.kind === "table2" || e.kind === "round_album"));
function f3Fetch() {
  let cloudCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_BUNDLE_F3);
    if (u.includes("/scoreboard?dates=20261126")) {
      const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || "";
      return jsonResp(SB_DONE[lg] || { events: [] });
    }
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/standings")) {
      const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || "";
      return jsonResp(STANDINGS_F3[lg] || { children: [] });
    }
    if (u.includes("/statistics")) return jsonResp({ stats: [] });
    if (u.includes("api.cloudinary.com")) { cloudCalls++; return jsonResp(cloudCalls === 1 ? {} : { public_id: "kahwa_br/t2c_test" }); }
    return new Response("{}", { status: 404 });
  };
}
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [NOW1])); }
  static now() { return NOW1; }
};
{
  // F3 plain branch (ROUND_ALBUM false -> t2Publish): UCL's render fails,
  // UECL must still post in the same tick.
  f3Fetch();
  const env = makeEnv({ CARD_TEMPLATE: "legacy", TABLE_V2: "true", ENABLED2: "true", ROUND_ALBUM: "false", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, seedsF3());
  const out = await table2Tick(env, { dry: false, now: NOW1 });
  check("F3-P1 UCL dayKey NOT sealed on a failed publish (P0-7, no regression)", (await env.STATE.get("t2day:uefa.champions:20261126")) === null, "dayKey=" + JSON.stringify(await env.STATE.get("t2day:uefa.champions:20261126")));
  check("F3-P2 UECL table POSTS in the same tick after UCL fails (head-of-line fix)", !!tablePost(out, "uefa.europa.conf") && tablePost(out, "uefa.europa.conf").kind === "table2", JSON.stringify(out.map((e) => (e.lg || "?") + ":" + (e.kind || e.skip || e.wait || "?"))));
  check("F3-P3 UECL dayKey sealed 'round' on confirmed publish", (await env.STATE.get("t2day:uefa.europa.conf:20261126")) === "round", "dayKey=" + JSON.stringify(await env.STATE.get("t2day:uefa.europa.conf:20261126")));
  check("F3-P4 UCL failure leaves a visible skip (render error named)", !!out.find((e) => e.lg === "uefa.champions" && (e.skip || "").includes("cloudinary")), JSON.stringify(out.map((e) => (e.lg || "?") + ":" + (e.skip || e.kind || "?"))));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // F3 album branch (ROUND_ALBUM true -> t2RoundAlbum): same proof for the
  // album path, and no plain-card fallback for the failed album league.
  f3Fetch();
  const env = makeEnv({ CARD_TEMPLATE: "legacy", TABLE_V2: "true", ENABLED2: "true", ROUND_ALBUM: "true", TABLE_V2_STORY: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, seedsF3());
  const out = await table2Tick(env, { dry: false, now: NOW1 });
  check("F3-A1 UCL dayKey NOT sealed on a failed album (P0-7, no regression)", (await env.STATE.get("t2day:uefa.champions:20261126")) === null, "dayKey=" + JSON.stringify(await env.STATE.get("t2day:uefa.champions:20261126")));
  check("F3-A2 UECL round album POSTS in the same tick after UCL album fails", !!tablePost(out, "uefa.europa.conf") && tablePost(out, "uefa.europa.conf").kind === "round_album", JSON.stringify(out.map((e) => (e.lg || "?") + ":" + (e.kind || e.skip || e.wait || "?"))));
  check("F3-A3 UECL dayKey sealed 'round' on confirmed album publish", (await env.STATE.get("t2day:uefa.europa.conf:20261126")) === "round", "dayKey=" + JSON.stringify(await env.STATE.get("t2day:uefa.europa.conf:20261126")));
  check("F3-A4 NO plain UCL table post: an album-mode league never falls back to plain (fails on the naive move-break-inside)", !tablePost(out, "uefa.champions"), JSON.stringify(out.map((e) => (e.lg || "?") + ":" + (e.kind || e.skip || "?"))));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
globalThis.Date = RealDate;

// ---------- F-12: scorersRun seals only on a confirmed send2 ----------
const ymdNow = () => new Date().toISOString().slice(0, 10).replace(/-/g, "");
const WK = "sc:w" + Math.floor((Date.now() + 262800000) / 604800000); // e3 (29 Nov 2026): weekly Algiers-bucket key — was "sc:" + ymdNow() (day key)
const pdayToday = "pday:" + new Date().toISOString().slice(0, 10);
const LEADERS = { stats: [{ name: "goalsLeaders", leaders: [
  { athlete: { displayName: "Erling Haaland", team: { displayName: "Manchester City" } }, value: 12 },
  { athlete: { displayName: "Mohamed Salah", team: { displayName: "Liverpool" } }, value: 11 },
  { athlete: { displayName: "Harry Kane", team: { displayName: "Bayern Munich" } }, value: 10 },
  { athlete: { displayName: "Robert Lewandowski", team: { displayName: "Barcelona" } }, value: 9 },
  { athlete: { displayName: "Viktor Gyokeres", team: { displayName: "Arsenal" } }, value: 8 },
] }] };
function scorersFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("/statistics")) return jsonResp(LEADERS);
    return new Response("{}", { status: 404 });
  };
}
if (!scorersRunFn) {
  check("F12-R1 refused scorers: no scorers entry goes out", false, "scorersRun not exported on baseline — untestable until the fix adds the export");
  check("F12-R2 refused scorers: week key NOT sealed (retryable next tick)", false, "scorersRun not exported on baseline — seal defect verified by code reading (:8778-8779)");
  check("F12-S1 healthy scorers: the scorers post goes out", false, "scorersRun not exported on baseline");
  check("F12-S2 healthy scorers: week key sealed '1' on confirmed publish", false, "scorersRun not exported on baseline");
} else {
{
  // Refusal: day cap exhausted -> send2 refuses -> the week must NOT seal.
  scorersFetch();
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, { [pdayToday]: "30" });
  const out = await scorersRunFn(env, false);
  check("F12-R1 refused scorers: no scorers entry goes out", !out.some((e) => e.kind === "scorers"), JSON.stringify(out));
  check("F12-R2 refused scorers: week key NOT sealed (retryable next tick)", (await env.STATE.get(WK)) === null, WK + "=" + JSON.stringify(await env.STATE.get(WK)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Success: provider publishes -> the week seals exactly as before.
  scorersFetch();
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await scorersRunFn(env, false);
  check("F12-S1 healthy scorers: the scorers post goes out", out.some((e) => e.kind === "scorers"), JSON.stringify(out.map((e) => e.kind || e.skip)));
  check("F12-S2 healthy scorers: week key sealed '1' on confirmed publish", (await env.STATE.get(WK)) === "1", WK + "=" + JSON.stringify(await env.STATE.get(WK)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
}

// ---------- F-13: onThisDayRun seals only on a confirmed send2 ----------
const DK = "otd:" + ymdNow();
const WIKI_OTD = `== أحداث ==
* [[1960]] - [[منتخب الجزائر]] يفوز على [[منتخب فرنسا]] في نهائي كأس العالم لكرة القدم
`;
function otdFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("ar.wikipedia.org") && u.includes("action=parse")) return jsonResp({ parse: { wikitext: WIKI_OTD } });
    if (u.includes("ar.wikipedia.org") && u.includes("prop=pageviews")) return jsonResp({ query: { pages: {} } });
    return new Response("{}", { status: 404 });
  };
}
{
  // Refusal: day cap exhausted -> send2 refuses -> the day must NOT seal.
  otdFetch();
  const env = makeEnv({ ENABLED2: "true", OTD_CARD: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, { [pdayToday]: "30" });
  const out = await onThisDayRun(env, false);
  check("F13-R1 refused OTD: no otd entry goes out", !out.some((e) => e.kind === "otd"), JSON.stringify(out));
  check("F13-R2 refused OTD: day key NOT sealed (retryable later today)", (await env.STATE.get(DK)) === null, DK + "=" + JSON.stringify(await env.STATE.get(DK)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Success: provider publishes -> the day seals exactly as before.
  otdFetch();
  const env = makeEnv({ ENABLED2: "true", OTD_CARD: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await onThisDayRun(env, false);
  check("F13-S1 healthy OTD: the OTD post goes out", out.some((e) => e.kind === "otd"), JSON.stringify(out.map((e) => e.kind || e.skip)));
  check("F13-S2 healthy OTD: day key sealed '1' on confirmed publish", (await env.STATE.get(DK)) === "1", DK + "=" + JSON.stringify(await env.STATE.get(DK)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- F-14: mcSkipRetrySleep must not bleed from yesterday to today ----------
// Plain-KV env + Buffer capture (test-red-mustcover-2026-11-24.mjs shape).
// Yesterday: 3 finished Saudi FTs with COMPLETE FotMob scorers (no retry
// sleep for them). Today: 1 finished FT whose first matchDetails carries
// NO goals — the 45 s retry must re-fetch and find the scorers.
function makeEnvMC(vars = {}) {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
  };
  return { ...vars, STATE: kv, _store: store };
}
const MC_ENV = {
  KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200",
  ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make",
};
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const YMD_Y = ymdOf(new Date(Date.now() - 86400000));
const YMD_T = ymdOf(new Date());
const goalEv = (time, min, player, isHome, hs, as) => ({ type: "Goal", time, timeStr: String(min), isHome, player: { name: player }, homeScore: hs, awayScore: as });
const detFT = (events, hs, as, home, away) => ({
  header: {
    status: { started: true, ongoing: false, finished: true, cancelled: false, liveTime: { short: "FT", long: "FT" } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
const Y1 = 6113001, Y2 = 6113002, Y3 = 6113003, T1 = 6113004;
const detById = new Map([
  [String(Y1), detFT([goalEv(23, 23, "Salem Al Dawsari", true, 0, 0), goalEv(55, 55, "Karim Benzema", false, 1, 0), goalEv(71, 71, "Salem Al Dawsari", true, 1, 1)], 2, 1, "Al Hilal", "Al Ittihad")],
  [String(Y2), detFT([goalEv(55, 55, "Cristiano Ronaldo", true, 0, 0)], 1, 0, "Al Nassr FC", "Al Ahli")],
  [String(Y3), detFT([goalEv(12, 12, "Karim Benzema", true, 0, 0), goalEv(78, 78, "N'Golo Kanté", true, 1, 0)], 2, 0, "Al Ittihad", "Al Nassr FC")],
]);
const detT1First = detFT([], 2, 1, "Al Hilal", "Al Ahli");
const detT1Retry = detFT([goalEv(23, 23, "Salem Al Dawsari", true, 0, 0), goalEv(67, 67, "Riyad Mahrez", false, 1, 0), goalEv(81, 81, "Salem Al Dawsari", true, 1, 1)], 2, 1, "Al Hilal", "Al Ahli");
const detCalls = {};
const bundleFor = (ymd) => {
  const mk = (id, home, away, ko) => ({ id, home: { name: home }, away: { name: away }, status: { started: true, finished: true, utcTime: ko } });
  if (ymd === YMD_Y) return { leagues: [{ name: "Saudi Pro League", ccode: "KSA", matches: [
    mk(Y1, "Al Hilal", "Al Ittihad", new Date(Date.now() - 86400000 + 19 * 3600000).toISOString()),
    mk(Y2, "Al Nassr FC", "Al Ahli", new Date(Date.now() - 86400000 + 20 * 3600000).toISOString()),
    mk(Y3, "Al Ittihad", "Al Nassr FC", new Date(Date.now() - 86400000 + 21 * 3600000).toISOString()),
  ] }] };
  if (ymd === YMD_T) return { leagues: [{ name: "Saudi Pro League", ccode: "KSA", matches: [
    mk(T1, "Al Hilal", "Al Ahli", new Date(Date.now() - 5 * 3600000).toISOString()),
  ] }] };
  return { leagues: [] };
};
const postedMC = [];
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.includes("fotmob.com")) {
    if (u.includes("matchDetails?matchId=")) {
      const id = u.match(/matchId=(\d+)/)[1];
      detCalls[id] = (detCalls[id] || 0) + 1;
      if (id === String(T1)) return { ok: true, status: 200, json: async () => (detCalls[id] === 1 ? detT1First : detT1Retry) };
      const det = detById.get(id);
      return det ? { ok: true, status: 200, json: async () => det } : { ok: false, status: 404, json: async () => ({}) };
    }
    if (u.includes("matches?date=")) {
      const d = (u.match(/date=(\d{8})/) || [])[1] || "";
      return { ok: true, status: 200, json: async () => bundleFor(d) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  }
  if (u.includes("site.api.espn.com")) {
    if (u.includes("/scoreboard")) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    if (u.includes("/summary")) return { ok: true, status: 200, json: async () => ({ header: { competitions: [{ details: [] }] } }) };
    return { ok: false, status: 404, json: async () => ({}) };
  }
  if (u.includes("api.buffer.com")) { try { const b = JSON.parse(o?.body || "{}"); const t = b?.variables?.i?.text; if (t) postedMC.push(t); } catch {} return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "buf-test-1", status: "sent" } } } }) }; }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) return { ok: true, status: 200, json: async () => ({ feed: [] }) };
  return { ok: true, status: 200, json: async () => ({}) };
};
{
  const env = makeEnvMC(MC_ENV);
  await env.STATE.put("mcday:" + YMD_Y, JSON.stringify([
    { espnId: String(Y1), fmId: Y1, lg: "sau.1" },
    { espnId: String(Y2), fmId: Y2, lg: "sau.1" },
    { espnId: String(Y3), fmId: Y3, lg: "sau.1" },
  ]));
  await env.STATE.put("mcday:" + YMD_T, JSON.stringify([{ espnId: String(T1), fmId: T1, lg: "sau.1" }]));
  postedMC.length = 0;
  const out = await mustCoverTick(env, false);
  const ftY = [Y1, Y2, Y3].map((id) => out.find((e) => e.fmId === id && e.kind === "ft"));
  const ftT = out.find((e) => e.fmId === T1 && e.kind === "ft");
  const ftCapT = postedMC.find((t) => t.includes("الهلال") && t.includes("الأهلي") && t.includes("نهاية"));
  check("F14-1 yesterday's 3 FTs all post (the tick ran the whole queue)", ftY.every((f) => f && f.posted === true), JSON.stringify(ftY));
  check("F14-2 today's FT still posts", !!ftT && ftT.posted === true, JSON.stringify(ftT));
  check("F14-3 yesterday's FTs: exactly 2 matchDetails fetches each (main + FT stats guard — NO 45 s retry)", [Y1, Y2, Y3].every((id) => detCalls[String(id)] === 2), JSON.stringify(detCalls));
  check("F14-4 today's FT: 2 fetches (main + ESPN/FotMob scorers fallback re-fetch; BL-04D E10 Q3 removed the 45 s sleep retry)", detCalls[String(T1)] === 2, "T1 matchDetails calls=" + JSON.stringify(detCalls[String(T1)]));
  check("F14-5 today's FT caption carries the retry-found scorers block (⚽ الأهداف:)", !!ftCapT && ftCapT.includes("الأهداف:"), (ftCapT || "").slice(0, 200));
  check("F14-6 today's FT caption names the retry-found scorer (سالم الدوسري)", !!ftCapT && ftCapT.includes("سالم الدوسري"), (ftCapT || "").slice(0, 200));
}

// ---------- P0-2 RESIDUAL: the manual-KO shared-key day must be the EVENT day ----------
// Fixture kicked off 23:30 UTC yesterday (in yesterday's FotMob bundle,
// still "live" per the truth decide); the wall-clock day is today. A
// manual KO for it must claim ko:shared:/ko:fm: under YESTERDAY — the
// day kickoffTick and the feed path use — never under today.
const YMD_TOM = ymdOf(new Date(Date.now() + 86400000));
const yDate = new Date(Date.now() - 86400000);
const KO_UTC_Y = new Date(Date.UTC(yDate.getUTCFullYear(), yDate.getUTCMonth(), yDate.getUTCDate(), 23, 30, 0)).toISOString();
const detLive = (home, away) => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, utcTime: KO_UTC_Y, liveTime: { short: "65'", long: "Second half" } },
    teams: [{ name: home, score: 0 }, { name: away, score: 0 }],
  },
  content: { matchFacts: { events: { events: [] } } },
});
function p02Fetch() {
  globalThis.fetch = async (u, o) => {
    u = String(u);
    if (u.includes("fotmob.com")) {
      if (u.includes("matchDetails?matchId=")) {
        const id = u.match(/matchId=(\d+)/)[1];
        if (id === "999123") return { ok: true, status: 200, json: async () => detLive("Barcelona", "Inter") };
        if (id === "999124") return { ok: true, status: 200, json: async () => detLive("Juventus", "AC Milan") };
        return { ok: false, status: 404, json: async () => ({}) };
      }
      if (u.includes("matches?date=")) {
        const d = (u.match(/date=(\d{8})/) || [])[1] || "";
        if (d === YMD_Y) return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "UEFA Champions League", ccode: "INT", matches: [
          { id: 999123, home: { name: "Barcelona" }, away: { name: "Inter" }, status: { started: true, finished: false, utcTime: KO_UTC_Y } },
          { id: 999124, home: { name: "Juventus" }, away: { name: "AC Milan" }, status: { started: true, finished: false, utcTime: KO_UTC_Y } },
        ] }] }) };
        return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (u.includes("api.buffer.com")) { try { const b = JSON.parse(o?.body || "{}"); const t = b?.variables?.i?.text; if (t) postedMC.push(t); } catch {} return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "buf-test-1", status: "sent" } } } }) }; }
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    return { ok: true, status: 200, json: async () => ({}) };
  };
}
function makeEnvV98(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const KO_CAP = (h, a) => `🔔 انطلاق المباراة: ${h} ضد ${a}`;
{
  // P02-1/2 (pins): koDay present -> the claim lands under the EVENT day.
  p02Fetch();
  const env = makeEnvMC(MC_ENV);
  postedMC.length = 0;
  const evA = { id: "manual:p02a", home: "Real Madrid", away: "Liverpool", lgName: "Spain", fmId: "999001", koDay: YMD_TOM };
  const okA = await mcPublish(env, KO_CAP("ريال مدريد", "ليفربول"), "ko", false, evA, "manual:ko:p02a", false, null);
  check("P02-1 koDay present: the KO posts", okA === true, String(okA));
  check("P02-1 koDay present: shared key claimed under the EVENT day (tomorrow)", (await env.STATE.get(koSharedKey("Real Madrid", "Liverpool", YMD_TOM))) !== null, "shared(tom)=" + JSON.stringify(await env.STATE.get(koSharedKey("Real Madrid", "Liverpool", YMD_TOM))));
  check("P02-2 koDay present: NO shared key under today's wall-clock day", (await env.STATE.get(koSharedKey("Real Madrid", "Liverpool", YMD_T))) === null, "shared(today)=" + JSON.stringify(await env.STATE.get(koSharedKey("Real Madrid", "Liverpool", YMD_T))));
}
{
  // P02-3: NO koDay at all -> the post still goes out (a manual override
  // must never be silently dropped), but NOTHING is claimed under the
  // wall-clock day. Baseline claims ko:shared: + ko:fm: under today.
  p02Fetch();
  const env = makeEnvMC(MC_ENV);
  postedMC.length = 0;
  const evB = { id: "manual:p02b", home: "Arsenal", away: "Chelsea", lgName: "England", fmId: "999002" };
  const okB = await mcPublish(env, KO_CAP("أرسنال", "تشيلسي"), "ko", false, evB, "manual:ko:p02b", false, null);
  check("P02-3a no koDay: the KO still posts (manual override, not dropped)", okB === true, String(okB));
  check("P02-3b no koDay: NO shared/fm claim under today's wall-clock day", (await env.STATE.get(koSharedKey("Arsenal", "Chelsea", YMD_T))) === null && (await env.STATE.get(koFmKey(YMD_T, "999002"))) === null,
    "shared(today)=" + JSON.stringify(await env.STATE.get(koSharedKey("Arsenal", "Chelsea", YMD_T))) + " fm(today)=" + JSON.stringify(await env.STATE.get(koFmKey(YMD_T, "999002"))));
}
{
  // P02-4 (pin): the detector already claimed the fixture under the EVENT
  // day, and the manual KO carries that same koDay -> fail closed, no dup.
  p02Fetch();
  const env = makeEnvMC(MC_ENV);
  postedMC.length = 0;
  await env.STATE.put(koSharedKey("Manchester City", "Paris Saint-Germain", YMD_TOM), "1");
  const evD = { id: "manual:p02d", home: "Manchester City", away: "Paris Saint-Germain", lgName: "England", fmId: "999004", koDay: YMD_TOM };
  const okD = await mcPublish(env, KO_CAP("مانشستر سيتي", "باريس سان جيرمان"), "ko", false, evD, "manual:ko:p02d", false, null);
  check("P02-4 detector claimed first: manual KO refused (no duplicate post)", okD === false && !postedMC.some((t) => t.includes("مانشستر سيتي")), "ok=" + String(okD) + " posted=" + JSON.stringify(postedMC));
}
{
  // P02-5: manualFtTick, dateless entry, team-only truth lookup -> the
  // fixture's day comes from FotMob utcTime (yesterday), not wall-clock.
  p02Fetch();
  const env = makeEnvV98({ KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200" });
  postedMC.length = 0;
  await env.STATE.put("manual:ft", JSON.stringify([
    { key: "p02-ko-nodate-bundle", home: "Barcelona", away: "Inter", comp: "Amputee World Cup", round: "F", kind: "ko", status: "KO" },
  ]));
  const out = await manualFtTick(env, false);
  check("P02-5 dateless manual KO (bundle truth): the KO posts", out.some((o) => o.key === "p02-ko-nodate-bundle" && o.posted === true), JSON.stringify(out));
  check("P02-5 dateless manual KO (bundle truth): shared key under the FIXTURE day (yesterday), not wall-clock today",
    (await env.STATE.get(koSharedKey("Barcelona", "Inter", YMD_Y))) !== null && (await env.STATE.get(koSharedKey("Barcelona", "Inter", YMD_T))) === null,
    "shared(yest)=" + JSON.stringify(await env.STATE.get(koSharedKey("Barcelona", "Inter", YMD_Y))) + " shared(today)=" + JSON.stringify(await env.STATE.get(koSharedKey("Barcelona", "Inter", YMD_T))));
}
{
  // P02-6: manualFtTick, dateless entry WITH an explicit fmId -> the
  // fixture's day comes from the matchDetails utcTime (yesterday).
  p02Fetch();
  const env = makeEnvV98({ KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200" });
  postedMC.length = 0;
  await env.STATE.put("manual:ft", JSON.stringify([
    { key: "p02-ko-nodate-fmid", home: "Juventus", away: "AC Milan", comp: "Amputee World Cup", round: "F", kind: "ko", status: "KO", fmId: "999124" },
  ]));
  const out = await manualFtTick(env, false);
  check("P02-6 dateless manual KO (explicit fmId): the KO posts", out.some((o) => o.key === "p02-ko-nodate-fmid" && o.posted === true), JSON.stringify(out));
  check("P02-6 dateless manual KO (explicit fmId): shared key under the FIXTURE day (yesterday), not wall-clock today",
    (await env.STATE.get(koSharedKey("Juventus", "AC Milan", YMD_Y))) !== null && (await env.STATE.get(koSharedKey("Juventus", "AC Milan", YMD_T))) === null,
    "shared(yest)=" + JSON.stringify(await env.STATE.get(koSharedKey("Juventus", "AC Milan", YMD_Y))) + " shared(today)=" + JSON.stringify(await env.STATE.get(koSharedKey("Juventus", "AC Milan", YMD_T))));
}
globalThis.fetch = realFetch;

console.log(`\nfwave-seals-2026-11-27: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
