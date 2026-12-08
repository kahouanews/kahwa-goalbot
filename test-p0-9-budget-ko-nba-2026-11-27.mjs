// test-p0-9-budget-ko-nba-2026-11-27 — P0-9 (goalbot deep audit, area 04 F1):
// koPublish's "budget" sentinel was treated as posted by kickoffTick and
// nbaPost. bufferPost returns the string "budget" when the subrequest budget
// is exhausted (2026-11-22, Real Madrid FT 22:03:58Z); koPublish forwards any
// truthy non-true result as a via; but the failure lists in kickoffTick
// (:6044) and nbaPost (:6223) did not list "budget", so a budget-exhausted
// KO / NBA post was recorded as posted:true, its claims stayed held, and no
// retry was possible. mcPublish (:6983) and the feed path (:3892) already
// handle "budget" correctly — this test pins the two callers that did not.
//
// How the bug is forced here: the fetch stub throws "Too many subrequests by
// single Worker invocation" on the first publish-leg fetch (Zernio), which
// isPreSendErr() recognises — zernioPost returns "budget", bufferPost
// short-circuits the chain with "budget", koPublish returns {via:"budget"}.
//
// What the fix asserts (each check FAILS on main, PASSES with the fix):
//  B0  koPublish with a budget leg returns {via:"budget"} (sentinel reaches
//      the callers — the shared precondition for K1/N1).
//  K1  kickoffTick, fireable KO (pre -> in flip), budget leg: the entry is
//      skip:"budget", NOT posted:true. (Main: posted:true, via:"budget".)
//  K2  After K1 the four KO claims are released (ev:, ko:shared:, ko:fm,
//      ko:fire:) — STATE.get returns null for each. (Main: all four held.)
//  K3  After K1 the ko:<date>:<id> state stays "pre" (28 Nov tick_overlap
//      PR 3: "in" is written ONLY after a VERIFIED post, worker.js:10154 /
//      :10215 — a KO that dies between claim and post leaves "pre" so the
//      next tick re-fires via the flip; K4 proves the retry).
//  K4  A second kickoffTick re-fires the same KO with skip:"budget" again —
//      the retry is possible. (Main: dup_event, claims still held.)
//  N1  nbaSummaryTick, final game, budget leg: the entry is skip:"budget",
//      NOT posted:true. (Main: posted:true, via:"budget".)
//  N2  After N1 the nba:summary:<day> claim is released. (Main: held 2d.)
//  N3  A second nbaSummaryTick re-fires with skip:"budget" again.
//      (Main: dup_summary.)
//  N4  nbaGameTick (per-game phase, Cup QF), final game, budget leg: the
//      entry is skip:"budget" and the nba:ft:<id> claim is released; a second
//      call re-fires with skip:"budget" again. (Main: posted:true, claim
//      held 5d, second call dup.)
import { kickoffTick, nbaSummaryTick, nbaGameTick, koPublish, koCaption, koKey, koSharedKey, koFmKey, resolve, tagify, sha16, evKey, guardFlush, wrapState, nbaPhase } from "./worker.js";
// 2026-12-08 (Q-071): the next per-game NBA day at or after today, so the
// N4 game is never date-rotted. nbaPhase is the live date classifier
// (worker.js NBA_PHASES table); per-game phases are cup-qf/cup-sf/cup-f/
// playin/conf-semi/conf-final/finals. The stub serves the same final game
// for any requested day, and opts.now pins the tick clock 7h after the
// 03:00Z tip — inside the 12h stale gate (worker.js:11050) at any run hour.
const NBA_PER_GAME = new Set(["cup-qf", "cup-sf", "cup-f", "playin", "conf-semi", "conf-final", "finals"]);
const nextPerGameDay = () => {
  const d = new Date();
  for (let i = 0; i < 400; i++) {
    const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
    if (NBA_PER_GAME.has(nbaPhase(ymd))) return { day: ymd, now: Date.parse(ymd.slice(0, 4) + "-" + ymd.slice(4, 6) + "-" + ymd.slice(6, 8) + "T10:00:00Z") };
    d.setUTCDate(d.getUTCDate() + 1);
  }
  throw new Error("no per-game NBA day in the next 400 days");
};

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;

// ---------- mock Durable Object (same shape as test-subrequest-budget-2026-11-25.mjs) ----------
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

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}
const drainGuard = async (env) => { await guardFlush(env); };

// ---------- test data ----------
const KO_ID = "704021"; // ESPN event id for Real Madrid vs PSV Eindhoven
const FM_ID = 6106001; // FotMob match id for the same fixture
const KO_ISO = new Date(Date.now() - 2 * 60000).toISOString(); // kicked off 2 min ago
const KO_DAY = KO_ISO.slice(0, 10).replace(/-/g, ""); // ymd(new Date(KO_ISO))
const koIso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const ymdOf = (iso) => iso.slice(0, 10).replace(/-/g, "");

// FotMob day bundle: the UCL tie, started, not finished (feeds fmStartedSet,
// fmFindMatch + fixtureTruth "live", and the detector's canonical koFmKey).
const fmBundle = () => ({
  leagues: [{ name: "UEFA Champions League", ccode: "INT", matches: [{ id: FM_ID, status: { started: true, finished: false, ongoing: true, utcTime: KO_ISO }, home: { name: "Real Madrid" }, away: { name: "PSV Eindhoven" } }] }],
});
const fmDetails = () => ({
  header: { status: { started: true, finished: false, utcTime: KO_ISO, liveTime: { short: "2'" } }, teams: [{ name: "Real Madrid", score: 0 }, { name: "PSV Eindhoven", score: 0 }] },
  content: { matchFacts: { events: { events: [] } } },
});

// ESPN soccer scoreboard: the UCL tie "in" (2 min ago); every other league empty.
const espnSoccerEvent = () => ({
  id: KO_ID, date: KO_ISO,
  status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "2'" } },
  competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Real Madrid" } }, { homeAway: "away", team: { displayName: "PSV Eindhoven" } }] }],
});

// ESPN NBA scoreboard: one finished game, Lakers beat Celtics 112–108.
const nbaGame = (dayYmd) => ({
  id: "401809999", date: `${dayYmd.slice(0, 4)}-${dayYmd.slice(4, 6)}-${dayYmd.slice(6, 8)}T03:00:00Z`,
  status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final" } },
  competitions: [{ status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final" } }, competitors: [
    { homeAway: "home", team: { displayName: "Los Angeles Lakers", id: "13" }, score: "112" },
    { homeAway: "away", team: { displayName: "Boston Celtics", id: "2" }, score: "108" },
  ] }],
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const imgResp = (ok = true) => ({ ok, status: ok ? 200 : 404, headers: { get: (h) => h.toLowerCase() === "content-type" ? "image/jpeg" : null }, arrayBuffer: async () => JPEG, json: async () => ({}) });
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });

globalThis.fetch = async (url, _opts) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches?date=")) return jsonResp(fmBundle());
  if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) return jsonResp(fmDetails());
  if (u.includes("site.api.espn.com/apis/site/v2/sports/soccer/") && u.includes("/scoreboard")) {
    const m = u.match(/\/soccer\/([^/]+)\/scoreboard/);
    return jsonResp({ leagues: [{ name: "UEFA Champions League" }], events: m && m[1] === "uefa.champions" ? [espnSoccerEvent()] : [] });
  }
  if (u.includes("site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard")) {
    const m = u.match(/dates=(\d{8})/);
    return jsonResp({ events: [nbaGame(m ? m[1] : "20261126")] });
  }
  if (u.includes("res.cloudinary.com")) return imgResp(true);
  if (u.includes("zernio.com/api/v1/posts")) throw new Error("Too many subrequests by single Worker invocation"); // the budget wall: pre-send, never left the Worker
  throw new Error("unexpected fetch: " + u);
};

// The four KO claim keys kickoffTick takes before koPublish (recomputed here
// exactly the way the worker builds them, from the same caption).
const koClaimKeys = async (env) => {
  const ev = { home: "Real Madrid", away: "PSV Eindhoven", lgName: "UEFA Champions League" };
  const ar = tagify(await resolve(koCaption(ev, "دوري أبطال أوروبا"), env));
  return {
    evK: "ev:" + (await sha16(evKey("ko", ar))),
    shared: koSharedKey("Real Madrid", "PSV Eindhoven", KO_DAY),
    fm: koFmKey(KO_DAY, FM_ID),
    fire: "ko:fire:" + KO_DAY + ":" + KO_ID,
  };
};
const koStateKey = koKey({ id: KO_ID, date: KO_ISO });

// ---------- B0: koPublish with a budget leg returns {via:"budget"} ----------
{
  const env = makeEnv();
  const ar = tagify(await resolve(koCaption({ home: "Real Madrid", away: "PSV Eindhoven" }, "دوري أبطال أوروبا"), env));
  const res = await koPublish(env, ar, "", false, { id: "fm" + FM_ID, home: "Real Madrid", away: "PSV Eindhoven", date: KO_ISO, lgName: "UEFA Champions League" }, "ko", "detector");
  check("B0 koPublish with a budget leg: returns {via:\"budget\"}", !!res && res.via === "budget", JSON.stringify(res));
  await drainGuard(env);
}

// ---------- K1–K4: kickoffTick, fireable KO, budget leg ----------
{
  const env = makeEnv();
  await env.STATE.put(koStateKey, "pre"); // the pre -> in flip, as the detector saw it a minute ago
  const out = await kickoffTick(env);
  const entry = out.find((x) => x && String(x.id) === KO_ID);
  check("K1 kickoffTick budget KO: entry is skip:\"budget\", NOT posted:true", !!entry && entry.skip === "budget" && !entry.posted, JSON.stringify(entry));
  const keys = await koClaimKeys(env);
  const held = [];
  for (const [name, k] of Object.entries(keys)) { const v = await env.STATE.get(k); if (v !== null && v !== undefined) held.push(name + "=" + k); }
  check("K2 kickoffTick budget KO: all four KO claims released (ev/shared/fm/fire)", held.length === 0, "still held: " + held.join(", "));
  check("K3 kickoffTick budget KO: ko state stays \"pre\" (\"in\" is written only after a verified post — retry re-fires via the flip)", (await env.STATE.get(koStateKey)) === "pre", String(await env.STATE.get(koStateKey)));
  const out2 = await kickoffTick(env);
  const entry2 = out2.find((x) => x && String(x.id) === KO_ID);
  check("K4 kickoffTick budget KO: second tick re-fires with skip:\"budget\" (retry possible)", !!entry2 && entry2.skip === "budget" && !entry2.posted, JSON.stringify(entry2));
  await drainGuard(env);
}

// ---------- N1–N3: nbaSummaryTick, final game, budget leg ----------
{
  const env = makeEnv();
  const day = "20261126"; // regular season: one nightly summary
  const out = await nbaSummaryTick(env, { day });
  const entry = out.find((x) => x && x.day === day);
  check("N1 nbaSummaryTick budget: entry is skip:\"budget\", NOT posted:true", !!entry && entry.skip === "budget" && !entry.posted, JSON.stringify(entry));
  check("N2 nbaSummaryTick budget: nba:summary claim released", (await env.STATE.get("nba:summary:" + day)) === null, String(await env.STATE.get("nba:summary:" + day)));
  const out2 = await nbaSummaryTick(env, { day });
  const entry2 = out2.find((x) => x && x.day === day);
  check("N3 nbaSummaryTick budget: second tick re-fires with skip:\"budget\" (retry possible)", !!entry2 && entry2.skip === "budget" && !entry2.posted, JSON.stringify(entry2));
  await drainGuard(env);
}

// ---------- N4: nbaGameTick (per-game phase), final game, budget leg ----------
{
  const env = makeEnv();
  // 2026-12-08 (Q-071): the pinned day 20261204 is 4 days past — the 12h
  // stale gate (worker.js:11050) fires before the budget leg is reached.
  // Use the next per-game day at/after today, with the tick clock pinned
  // 7h after tip, so the game is fresh at any run hour.
  const { day, now } = nextPerGameDay(); // per-game phase (Cup QF/SF/F, play-in, ...), 1 post per game, Final only
  const out = await nbaGameTick(env, { day, now });
  const entry = out.find((x) => x && String(x.id) === "401809999");
  check("N4a nbaGameTick budget: entry is skip:\"budget\", NOT posted:true", !!entry && entry.skip === "budget" && !entry.posted, JSON.stringify(entry));
  check("N4b nbaGameTick budget: nba:ft claim released", (await env.STATE.get("nba:ft:401809999")) === null, String(await env.STATE.get("nba:ft:401809999")));
  const out2 = await nbaGameTick(env, { day, now });
  const entry2 = out2.find((x) => x && String(x.id) === "401809999");
  check("N4c nbaGameTick budget: second tick re-fires with skip:\"budget\" (retry possible)", !!entry2 && entry2.skip === "budget" && !entry2.posted, JSON.stringify(entry2));
  await drainGuard(env);
}

await drainGuard(makeEnv());
globalThis.fetch = realFetch;
console.log(`\np0-9-budget-ko-nba-2026-11-27: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
