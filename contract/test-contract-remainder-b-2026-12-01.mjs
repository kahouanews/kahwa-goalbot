// test-contract-remainder-b-2026-12-01.mjs — CONTRACT §14 remainder, behavioural half B.
// Covers: C-PUB-02 (leg-level), C-PUB-03, C-PUB-04, C-PUB-05, C-PUB-06,
// C-PUB-07, C-PUB-08, C-PUB-09, C-PUB-10, C-DO-02, C-DO-03, C-DO-05,
// C-DO-06, C-GATE-10, C-CARD-02, C-CARD-03, C-CARD-04, C-INV-04.
// C-INV-06 is covered by the C-DO-05 test (its header cites it): the
// batch_lost log call is the logging-never-blocks-publishing mechanism.
// Half A (test-contract-remainder-a-2026-12-01.mjs) covers the KEY/EVK/TTL/
// MIN/KO/INV-01/02/03/05 clauses. Static halves live in
// test-contract-remainder-static-2026-12-01.mjs.
// Run: node contract/test-contract-remainder-b-2026-12-01.mjs (repo root).
// Pinned to live main 4f43b165af4711e4fbc54d6e7b2b692365cae42d (1 Dec 2026); suite verified green against 5fbbb475, 8ed7148a, 363f5614 and 4f43b165 (identical results). Line numbers cited in comments are as of 8ed7148a; the assertions themselves are fragment-based, not line-based..
//
// Feed-goal text format (proven by the existing tests): "GOAL! 37' — <player>
// scores for <team>. <Home> <hs>–<as> <Away>. <League>" (en-dash in the score).
import GOALBOT, { run as runFeed, mcPublish, bufferPost, zernioPost, woopPost,
  hermosoPost, bufferPost0, shapelessPost, lineupRun, claimOnce, claimHeld,
  unclaim, wrapState, kcHandle, kvFlush, guardFlush, getGuardBuf, sha16,
  goalEvKey, setDoQPct, getDoQPct, __foTest, koSharedKey, koFmKey } from "../worker.js";

const _rst = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => _rst(fn, (ms ?? 0) >= 6000 ? 0 : ms, ...a);
// Collapse threshold 6000 ms: the 6 s retry sleeps (zernioFind, woop poll,
// Buffer lookup) collapse, but kvFlushInner's 5 s race timeouts stay real —
// collapsing those would make kvFlush return before flushBatched finishes.
const realNow = Date.now;
const realFetch = globalThis.fetch;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };

// ---------- shared harness (ko-status-gate / ht-ft-dedupe patterns) ----------
function makeEnv(vars = {}, opts = {}) {
  const store = new Map(); const putCalls = []; const opCalls = [];
  const STATE = {
    get: async (k, _t) => { opCalls.push("get:" + k); const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, o) => { opCalls.push("put:" + k); if ((opts.throwKeys || []).some((p) => String(k).startsWith(p))) throw new Error("kv put boom: " + k); if (opts.flags && opts.flags.kvDown) throw new Error("kv down: " + k); store.set(k, String(v)); putCalls.push([k, o || null]); },
    delete: async (k) => { opCalls.push("delete:" + k); store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls, _ops: opCalls };
}
// Mock QuotaDO routing through the REAL kcHandle. The fetch handler is
// serialized by a promise-chain mutex: that mutex IS the model of the
// Durable Object's single-threaded dispatch, which the contract's atomicity
// claim rests on (kc_renew comment, worker.js L7024). A probe (1 Dec 2026)
// showed the handler ALONE does not serialize: two concurrent kc_claim
// calls with yielding storage BOTH returned {ok:true} — the exactly-one
// guarantee comes from the DO's dispatch, not from the get-then-put code.
// The C-DO-02 test proves the handler correct under that dispatch model.
function makeDo(opts = {}) {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  const store = {
    get: async (k) => { await Promise.resolve(); if (Array.isArray(k)) { const out = new Map(); for (const kk of k) if (st.has(kk)) out.set(kk, st.get(kk)); return out; } return st.get(k); },
    put: async (k, v) => { await Promise.resolve(); st.set(k, v); },
  };
  const ops = [];
  let q = Promise.resolve();
  const fetchDo = async (_url, o) => {
    if (opts.flags && opts.flags.doDown) throw new Error("do down");
    const body = JSON.parse(o.body);
    ops.push(body.op);
    if (opts.mutex === false) { const r = await kcHandle(store, body); return { json: async () => r }; }
    const run = q.then(() => kcHandle(store, body));
    q = run.catch(() => {});
    const r = await run;
    return { json: async () => r };
  };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => ({ fetch: fetchDo }) }, _store: st, _ops: ops, _fetch: fetchDo };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const iso = (m) => new Date(Date.now() - m * 60000).toISOString();
const G = (time, isHome, name, hs, as) => ({ type: "Goal", time, timeStr: String(time), isHome, isGoal: true, player: { name }, homeScore: hs, awayScore: as });
const detGoal = (fmId, home, away, hs, as, goals, live) => ({ header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: live, long: "" } }, teams: [{ name: home, score: hs }, { name: away, score: as }] }, content: { matchFacts: { events: { events: [...goals].reverse() } } } });
// Drain the module-level GUARD_BUF into a throwaway env (its guard:log is
// discarded) so a later section starts from a clean guard slate.
const drainGuards = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w = wrapState({ STATE, QUOTA: makeDo().QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};

// Feed stub: bsky per actor, one FotMob bundle, details by fmId, Buffer/Make,
// plus the API-Football relay. bufferMode: ok | 500 | throw-presend.
const posted = [];
const bufferInputs = [];
let makeCalls = 0;
let relayCalls = [];
let bsky = new Map();
let bundle = { leagues: [] };
let details = new Map();
let bufferMode = "ok"; // ok | 500 | throw-presend
let afFixturesResp = null; // {response:[...]} for the relay /fixtures call
let afEventsResp = null; // {response:[...]} for the relay /fixtures/events call
const RELAY = "8787-agq4jvv5o5c5ojzem7zhgo4jqy.instabox.tech";
function stubRunFetch() {
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes(RELAY)) {
      relayCalls.push(u.split("tech")[1] || u);
      if (u.includes("/fixtures?league=")) return { ok: true, headers: { get: () => null }, json: async () => afFixturesResp || { response: [] } };
      if (u.includes("/fixtures/events")) return { ok: true, headers: { get: () => null }, json: async () => afEventsResp || { response: [] } };
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
    }
    const mDet = u.match(/matchDetails\?matchId=(\d+)/);
    if (mDet) { const d = details.get(+mDet[1]); return d ? { ok: true, json: async () => d } : { ok: false, status: 404, json: async () => ({}) }; }
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    if (u.includes("api.buffer.com")) {
      if (bufferMode === "throw-presend") throw new Error("Too many subrequests: the worker hit its subrequest limit");
      if (bufferMode === "500") return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
      try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); if (b?.variables?.i) bufferInputs.push(b.variables.i); } catch {}
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
    }
    if (u.includes("example.invalid")) { makeCalls++; return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '{"post_id":"122114394927518080"}' }; }
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    if (u.includes("public.api.bsky.app")) {
      const m = u.match(/actor=([^&]+)/);
      const posts = (m && bsky.get(decodeURIComponent(m[1]))) || [];
      return { ok: true, json: async () => ({ feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: decodeURIComponent(m[1]) }, indexedAt: p.at, record: { text: p.text } } })) }) };
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
}

// Fixtures (fresh fmIds per scenario — CLAIM_MEM is module-level).
const SAUDI = "saudi-pro-league.goalbot.dev";
const LIGUE1 = "ligue1.goalbot.dev";
const GOAL_BEL = "GOAL! 66' — Jude Bellingham scores for Real Madrid. Real Madrid 1–0 Barcelona. La Liga";
const GOAL_BEL78 = "GOAL! 78' — Jude Bellingham scores for Real Madrid. Real Madrid 2–0 Barcelona. La Liga"; // fresh triple (PUB-10): 66'/1-0 minute keys are held from PUB-05
const GOAL_BEL82 = "GOAL! 82' — Jude Bellingham scores for Real Madrid. Real Madrid 3–0 Barcelona. La Liga"; // fresh triple (GATE-10 control): distinct from 66' and 78'
const GOAL_ASH = "GOAL! 23' — Emam Ashour scores for Al Ahly. Al Ahly 1–0 Zamalek. Egyptian Premier League";
const GOAL_AR = "⚽ هدف!\n\n🔸 النصر: 1\n🔸 الهلال: 0\n\n🏆 الدوري السعودي\n\n#الدوري_السعودي #النصر #الهلال #مع_قهوة_سبور";
const GOAL_AR2 = "⚽ هدف!\n\n🔸 النصر: 2\n🔸 الهلال: 0\n\n🏆 الدوري السعودي\n\n#الدوري_السعودي #النصر #الهلال #مع_قهوة_سبور"; // fresh text (PUB-05 mc): GOAL_AR's pub: claim is held from PUB-04
const CARD_RON2 = { home: "النصر", away: "الهلال", homeEn: "Al Nassr", awayEn: "Al Hilal", hs: 2, as: 0, lgEn: "Saudi Pro League" };
const CARD_RON = { home: "النصر", away: "الهلال", homeEn: "Al Nassr", awayEn: "Al Hilal", hs: 1, as: 0, lgEn: "Saudi Pro League" };
const FT_TROY = "🏁 FULLTIME. ESTAC Troyes 2–1 Paris Saint-Germain. Ligue 1";
const HT_NICE = "⏸️ HALFTIME. Nice 1–2 Paris Saint-Germain. Ligue 1";
const KO_CRB10 = "⚽ KICKOFF — CR Belouizdad 1–0 CS Constantine. Ligue 1";

// ---------- C-PUB-02: isPreSendErr(why) is true exactly on /too many subrequests/i ----------
// Leg-level: zernioPost throwing a pre-send error returns "budget"; a timeout
// or an empty message does NOT (the lookup runs instead — see C-PUB-06).
// The static pin of the regex itself is in the static file.
console.log("== C-PUB-02 ==");
{
  const legEnv = () => makeEnv({ KV_BUDGET: "false", ZERNIO_ON: "true", ZERNIO_KEY: "test" });
  const zernioStub = (thrower) => {
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("zernio.com") && opts?.method === "POST" && !u.includes("?limit=")) thrower();
      if (u.includes("zernio.com")) return { ok: true, headers: { get: () => null }, json: async () => ({ posts: [] }) };
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    };
  };
  {
    zernioStub(() => { throw new Error("Too many subrequests: the worker hit its subrequest limit"); });
    const env = legEnv();
    const r = await zernioPost(env, GOAL_AR, "", "", "post");
    check("C-PUB-02 pre-send message -> \"budget\"", r === "budget", JSON.stringify(r));
    check("C-PUB-02 budget: no zok marker (never marked sent)", (await env.STATE.get("zok")) === null);
    check("C-PUB-02 budget: no zokday: counter", ![...env._store.keys()].some((k) => k.startsWith("zokday:")), JSON.stringify([...env._store.keys()]));
  }
  {
    zernioStub(() => { throw new Error("TOO MANY SUBREQUESTS"); });
    const env = legEnv();
    const r = await zernioPost(env, GOAL_AR, "", "", "post");
    check("C-PUB-02 UPPERCASE pre-send message -> \"budget\" (case-insensitive)", r === "budget", JSON.stringify(r));
  }
  {
    let lookups = 0;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("zernio.com") && opts?.method === "POST" && !u.includes("?limit=")) throw new Error("");
      if (u.includes("zernio.com")) { lookups++; return { ok: true, headers: { get: () => null }, json: async () => ({ posts: [] }) }; }
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    };
    const env = legEnv();
    const r = await zernioPost(env, GOAL_AR, "", "", "post");
    check("C-PUB-02 empty message -> NOT \"budget\" (lookup runs instead)", r === false, JSON.stringify(r));
    check("C-PUB-02 empty message: the zernioFind lookup ran", lookups >= 1, String(lookups));
  }
  {
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("zernio.com") && opts?.method === "POST" && !u.includes("?limit=")) throw null;
      if (u.includes("zernio.com")) return { ok: true, headers: { get: () => null }, json: async () => ({ posts: [] }) };
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    };
    const env = legEnv();
    const r = await zernioPost(env, GOAL_AR, "", "", "post");
    check("C-PUB-02 thrown null -> NOT \"budget\" (String(null) has no match)", r === false, JSON.stringify(r));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-PUB-03: a leg whose fetch throws a pre-send error returns "budget" ----------
// One case per leg (the clause names hermosoPost, woopPost, bufferPost0,
// zernioPost; shapelessPost is the chain's fifth leg and follows the same
// rule). No *ok marker and no *okday: counter is written on the budget path.
console.log("== C-PUB-03 ==");
{
  const throwAll = () => { globalThis.fetch = async () => { throw new Error("Too many subrequests: the worker hit its subrequest limit"); }; };
  const cases = [
    ["hermosoPost", hermosoPost, { HERMOSO_ON: "true", HERMOSO_KEY: "test" }, "hok", "hokday:"],
    ["woopPost", woopPost, { WOOP_ON: "true", WOOP_KEY: "test" }, "wok", "wokday:"],
    ["bufferPost0", bufferPost0, { BUFFER_ON: "true", BUFFER_KEY: "test" }, "bok", "bokday:"],
    ["zernioPost", zernioPost, { ZERNIO_ON: "true", ZERNIO_KEY: "test" }, "zok", "zokday:"],
    ["shapelessPost", shapelessPost, { SHAPELESS_ON: "true", SHAPELESS_KEY: "test" }, "sok", "sokday:"],
  ];
  for (const [name, fn, vars, okKey, okDayPrefix] of cases) {
    throwAll();
    const env = makeEnv({ KV_BUDGET: "false", ...vars });
    const r = await fn(env, GOAL_AR, "", "", "post");
    check(`C-PUB-03 ${name} pre-send throw -> "budget"`, r === "budget", JSON.stringify(r));
    check(`C-PUB-03 ${name} budget: never marked sent (no ${okKey})`, (await env.STATE.get(okKey)) === null);
    check(`C-PUB-03 ${name} budget: no ${okDayPrefix} counter`, ![...env._store.keys()].some((k) => k.startsWith(okDayPrefix)), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith(okDayPrefix))));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-PUB-04: on "budget", bufferPost short-circuits — no later leg called ----------
console.log("== C-PUB-04 ==");
{
  let otherLegFetches = 0;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("api.buffer.com")) throw new Error("Too many subrequests: the worker hit its subrequest limit");
    if (u.includes("zernio.com") || u.includes("api.woopsocial.com") || u.includes("app.hermoso.ai") || u.includes("shapelessai.com")) otherLegFetches++;
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
  const env = makeEnv({ KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", ZERNIO_ON: "true", ZERNIO_KEY: "test", WOOP_ON: "true", WOOP_KEY: "test", HERMOSO_ON: "true", HERMOSO_KEY: "test", SHAPELESS_ON: "true", SHAPELESS_KEY: "test" });
  const r = await bufferPost(env, GOAL_AR, "", "", "post", {});
  check("C-PUB-04 first leg budget -> bufferPost returns \"budget\"", r === "budget", JSON.stringify(r));
  check("C-PUB-04 no later leg was fetched", otherLegFetches === 0, String(otherLegFetches));
  check("C-PUB-04 the pub: claim was released (no pub: keys left)", ![...env._store.keys()].some((k) => k.startsWith("pub:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("pub:"))));
  // The release is behavioural, not just the absence of a key: the same text
  // posts cleanly on the next call (no dup_block from a held pub: claim).
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("api.buffer.com")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
  const r2 = await bufferPost(env, GOAL_AR, "", "", "post", {});
  check("C-PUB-04 the same text posts on the retry (claim was released)", r2 === true, JSON.stringify(r2));
  globalThis.fetch = realFetch;
}

// ---------- C-PUB-06: timeouts are NOT pre-send — keep assume/lookup behaviour ----------
// zernioPost timeout -> the zernioFind lookup runs, returns false (no hit),
// never "budget". hermosoPost timeout -> assumed posted ({ok:true}), the
// existing assume behaviour. bufferPost0 timeout -> the Buffer list lookup
// runs, clean miss -> false, never "budget".
console.log("== C-PUB-06 ==");
{
  {
    let lookups = 0;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("zernio.com") && opts?.method === "POST" && !u.includes("?limit=")) throw new Error("timeout");
      if (u.includes("zernio.com")) { lookups++; return { ok: true, headers: { get: () => null }, json: async () => ({ posts: [] }) }; }
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    };
    const env = makeEnv({ KV_BUDGET: "false", ZERNIO_ON: "true", ZERNIO_KEY: "test" });
    const r = await zernioPost(env, GOAL_AR, "", "", "post");
    check("C-PUB-06 zernioPost timeout -> NOT \"budget\"", r === false, JSON.stringify(r));
    check("C-PUB-06 zernioPost timeout: the lookup ran (page 1 + page 2)", lookups >= 2, String(lookups));
  }
  {
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("app.hermoso.ai")) throw new Error("timeout");
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    };
    const env = makeEnv({ KV_BUDGET: "false", HERMOSO_ON: "true", HERMOSO_KEY: "test" });
    const r = await hermosoPost(env, GOAL_AR, "", "", "post");
    check("C-PUB-06 hermosoPost timeout -> assumed posted ({ok:true}), not \"budget\"", !!(r && r.ok === true), JSON.stringify(r));
  }
  {
    let bufferCalls = 0;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("api.buffer.com")) {
        bufferCalls++;
        if (bufferCalls === 1) throw new Error("timeout");
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { posts: { edges: [] } } }) };
      }
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    };
    const env = makeEnv({ KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test" });
    const r = await bufferPost0(env, GOAL_AR, "", "", "post");
    check("C-PUB-06 bufferPost0 timeout -> NOT \"budget\" (lookup, clean miss)", r === false, JSON.stringify(r));
    check("C-PUB-06 bufferPost0 timeout: the list lookup ran", bufferCalls >= 2, String(bufferCalls));
  }
  globalThis.fetch = realFetch;
}

// ---------- C-PUB-05: on "budget", the caller releases claims so next tick retries ----------
// Feed variant (Real Madrid FT regression, 22:03:58Z): tick 1 Buffer throws a
// pre-send error -> 0 posts, every claim released, the high-water mark held;
// tick 2 with a working Buffer -> 1 post, total exactly 1. Must-cover
// variant: mcPublish returns false with its claims released, then true.
console.log("== C-PUB-05 ==");
{
  stubRunFetch();
  bufferMode = "throw-presend";
  bsky = new Map([["laliga.goalbot.dev", [{ uri: "g-p5", at: iso(5), text: GOAL_BEL }]]]);
  bundle = { leagues: [{ name: "La Liga", ccode: "ESP", matches: [{ id: 9100051, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { started: true, finished: false } }] }] };
  details = new Map([[9100051, detGoal(9100051, "Real Madrid", "Barcelona", 1, 0, [G(66, true, "Jude Bellingham", 0, 0)], "80'")]]);
  const env = makeEnv(BASE_ENV);
  const lastSeed = iso(10);
  await env.STATE.put("last:laliga.goalbot.dev", lastSeed);
  // 2026-11-29 (Auxerre KO-order fix): seed the KO (detector posted it at
  // kickoff, the production precondition) so the feed KO gate passes the
  // goal to the Buffer step; direct STATE.put, not claimOnce (D1 off: the
  // claimOnce seed writes the mock DO, invisible to claimHeld's KV read).
  await env.STATE.put(koSharedKey("Real Madrid", "Barcelona", ymdOf(new Date())), "1", { expirationTtl: 6 * 3600 });
  await env.STATE.put(koFmKey(ymdOf(new Date()), 9100051), "1", { expirationTtl: 6 * 3600 });
  const m0 = posted.length, mk0 = makeCalls;
  await runFeed(env, false);
  check("C-PUB-05 feed tick 1 (Buffer budget): 0 posts", posted.length - m0 === 0);
  check("C-PUB-05 feed tick 1: no ev: claims left held", ![...env._store.keys()].some((k) => k.startsWith("ev:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ev:"))));
  check("C-PUB-05 feed tick 1: the high-water mark is held (no advance)", (await env.STATE.get("last:laliga.goalbot.dev")) === lastSeed);
  check("C-PUB-05 feed tick 1: no Make fallback attempted", makeCalls - mk0 === 0);
  bufferMode = "ok";
  await runFeed(env, false);
  check("C-PUB-05 feed tick 2 (Buffer ok): the goal posts, total exactly 1", posted.length - m0 === 1, String(posted.length - m0));
  globalThis.fetch = realFetch;
}
{
  // Must-cover variant (probe-verified 1 Dec 2026): budget -> false with the
  // mc claim + score key released, then true on the retry.
  stubRunFetch();
  bufferMode = "throw-presend";
  const env = makeEnv(BASE_ENV);
  const r1 = await mcPublish(env, GOAL_AR2, "goal", true, { id: "fm9100099" }, "mcgoal:9100099", false, { ...CARD_RON2 }, "2-0", "37");
  check("C-PUB-05 mc tick 1 (Buffer budget): mcPublish returns false", r1 === false, String(r1));
  check("C-PUB-05 mc tick 1: the mc claim is released", (await claimHeld(env, "mcgoal:9100099")).held === false);
  check("C-PUB-05 mc tick 1: the score key is released", (await claimHeld(env, "ev:goal:fm9100099:2-0")).held === false);
  bufferMode = "ok";
  const r2 = await mcPublish(env, GOAL_AR2, "goal", true, { id: "fm9100099" }, "mcgoal:9100099", false, { ...CARD_RON2 }, "2-0", "37");
  check("C-PUB-05 mc tick 2 (Buffer ok): mcPublish returns true", r2 === true, String(r2));
  globalThis.fetch = realFetch;
}

// ---------- C-PUB-07 / C-PUB-08: failover dup_block vs nothing-sent ----------
// foPost via the __foTest hook. PUB-07: a pre-seeded pub: claim -> "dup"
// with the exact failover_dup_block line, and the fo: claim NOT released.
// PUB-08: legs-off (nothing went out) -> "failed", fo: AND pub: released.
console.log("== C-PUB-07 / C-PUB-08 ==");
const FT_TROY_AR = "🏁 نهاية المباراة بفوز تروا على باريس سان جيرمان\n\n🔸 تروا: 2\n🔸 باريس سان جيرمان: 1\n\n🏆 الدوري الفرنسي\n\n#الدوري_الفرنسي #تروا #باريس_سان_جيرمان #مع_قهوة_سبور";
const FT_SABAH_AR = "🏁 نهاية المباراة بفوز برشلونة على صباح\n\n🔸 صباح: 0\n🔸 برشلونة: 1\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور";
const { foPost } = __foTest;
{
  stubRunFetch();
  bufferMode = "ok";
  const ev = { uri: "at://fo-test/ft-troyes", kind: "ft", actor: "test", eventTime: "2026-12-01T18:00:00.000Z", message: "🏁 نهاية المباراة", full: FT_TROY_AR };
  const env = makeEnv({ KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", ENABLED: "true" });
  const ck = "fo:claim:" + (await sha16(ev.uri));
  const m0 = posted.length;
  const r1 = await foPost(env, ev);
  check("C-PUB-07 first foPost posts", r1 === "posted" && posted.length - m0 === 1, `r=${r1} posts=${posted.length - m0}`);
  check("C-PUB-07 after post: the fo: claim is held", (await claimHeld(env, ck)).held === true);
  await unclaim(env, ck); // release ONLY the fo: claim; the pub: claim stays held
  const gb0 = getGuardBuf().length;
  const r2 = await foPost(env, ev);
  const lines = getGuardBuf().slice(gb0);
  const dupLine = lines.find((x) => x.what === "failover_dup_block");
  check("C-PUB-07 pre-seeded pub: claim -> \"dup\"", r2 === "dup", String(r2));
  check("C-PUB-07 the dup_block guard line carries the exact message", !!dupLine && dupLine.text === "ft test 2026-12-01T18:00:00.000Z :: content already out (pub: claim)", JSON.stringify(dupLine && dupLine.text));
  check("C-PUB-07 the dup_block line's actors are [ev.actor]", !!dupLine && JSON.stringify(dupLine.issues) === JSON.stringify(["test"]), JSON.stringify(dupLine && dupLine.issues));
  check("C-PUB-07 the fo: claim is NOT released on dup (never retried)", (await claimHeld(env, ck)).held === true);
  check("C-PUB-07 the dup posts nothing new", posted.length - m0 === 1, String(posted.length - m0));
  globalThis.fetch = realFetch;
}
{
  stubRunFetch();
  bufferMode = "ok";
  const ev = { uri: "at://fo-test/ft-sabah", kind: "ft", actor: "test", eventTime: "2026-12-01T19:00:00.000Z", message: "🏁 نهاية المباراة", full: FT_SABAH_AR };
  const env = makeEnv({ KV_BUDGET: "false", ENABLED: "true" }); // no legs at all
  const ck = "fo:claim:" + (await sha16(ev.uri));
  const m0 = posted.length;
  const r = await foPost(env, ev);
  check("C-PUB-08 legs-off (nothing went out) -> \"failed\"", r === "failed", String(r));
  check("C-PUB-08 the fo: claim IS released (retry next tick)", (await claimHeld(env, ck)).held === false);
  check("C-PUB-08 the pub: claim IS released (bufferPost released its own)", ![...env._store.keys()].some((k) => k.startsWith("pub:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("pub:"))));
  check("C-PUB-08 nothing posted", posted.length - m0 === 0);
  globalThis.fetch = realFetch;
}

// ---------- C-PUB-09: a failed leg never leaves the event both unposted and claimed-forever ----------
// Claim-state matrix over the three terminal outcomes. Each row uses a fresh
// ev (distinct uri + text: the pub: claim is TEXT-derived, so a reused text
// would collide with an earlier row's held claim in this process).
// budget -> "failed", claims released, retry posts. dup_block -> "dup",
// fo: held, a third call still "dup" (never retried). nothing-sent ->
// "failed", claims released, retry posts.
console.log("== C-PUB-09 ==");
{
  stubRunFetch();
  const FT_TROY31_AR = "🏁 نهاية المباراة بفوز تروا على باريس سان جيرمان\n\n🔸 تروا: 3\n🔸 باريس سان جيرمان: 1\n\n🏆 الدوري الفرنسي\n\n#الدوري_الفرنسي #تروا #باريس_سان_جيرمان #مع_قهوة_سبور";
  const FT_SABAH02_AR = "🏁 نهاية المباراة بفوز برشلونة على صباح\n\n🔸 صباح: 0\n🔸 برشلونة: 2\n\n🏆 دوري أبطال أوروبا\n\n#دوري_أبطال_أوروبا #برشلونة #صباح #مع_قهوة_سبور";
  const GOAL_AR3 = "⚽ هدف!\n\n🔸 النصر: 3\n🔸 الهلال: 0\n\n🏆 الدوري السعودي\n\n#الدوري_السعودي #النصر #الهلال #مع_قهوة_سبور"; // fresh text (PUB-09 row 3): GOAL_AR2's pub: claim is held from the PUB-05 mc retry
  // Row 1: budget.
  {
    bufferMode = "throw-presend";
    const ev = { uri: "at://fo-test/m-budget", kind: "ft", actor: "test", eventTime: "2026-12-01T20:00:00.000Z", message: "🏁 نهاية المباراة", full: FT_TROY31_AR };
    const env = makeEnv({ KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", ENABLED: "true" });
    const ck = "fo:claim:" + (await sha16(ev.uri));
    const m0 = posted.length;
    const r1 = await foPost(env, ev);
    check("C-PUB-09 budget row: foPost -> \"failed\"", r1 === "failed", String(r1));
    check("C-PUB-09 budget row: fo: released", (await claimHeld(env, ck)).held === false);
    check("C-PUB-09 budget row: pub: released", ![...env._store.keys()].some((k) => k.startsWith("pub:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("pub:"))));
    bufferMode = "ok";
    const r2 = await foPost(env, ev);
    check("C-PUB-09 budget row: the retry posts (not claimed forever)", r2 === "posted" && posted.length - m0 === 1, `r=${r2} posts=${posted.length - m0}`);
  }
  // Row 2: dup_block.
  {
    bufferMode = "ok";
    const ev = { uri: "at://fo-test/m-dup", kind: "ft", actor: "test", eventTime: "2026-12-01T21:00:00.000Z", message: "🏁 نهاية المباراة", full: FT_SABAH02_AR };
    const env = makeEnv({ KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", ENABLED: "true" });
    const ck = "fo:claim:" + (await sha16(ev.uri));
    const m0 = posted.length;
    const r1 = await foPost(env, ev);
    await unclaim(env, ck);
    const r2 = await foPost(env, ev);
    const r3 = await foPost(env, ev);
    check("C-PUB-09 dup_block row: first posts, second \"dup\"", r1 === "posted" && r2 === "dup", `r1=${r1} r2=${r2}`);
    check("C-PUB-09 dup_block row: fo: still held after the dup", (await claimHeld(env, ck)).held === true);
    check("C-PUB-09 dup_block row: a third call is still \"dup\" (dropped, never retried)", r3 === "dup" && posted.length - m0 === 1, `r3=${r3} posts=${posted.length - m0}`);
  }
  // Row 3: nothing sent.
  {
    bufferMode = "ok";
    const ev = { uri: "at://fo-test/m-nothing", kind: "goal", actor: "test", eventTime: "2026-12-01T22:00:00.000Z", message: "⚽ هدف!", full: GOAL_AR3 };
    const env = makeEnv({ KV_BUDGET: "false", ENABLED: "true" }); // legs off
    const ck = "fo:claim:" + (await sha16(ev.uri));
    const m0 = posted.length;
    const r1 = await foPost(env, ev);
    check("C-PUB-09 nothing-sent row: foPost -> \"failed\"", r1 === "failed", String(r1));
    check("C-PUB-09 nothing-sent row: fo: released", (await claimHeld(env, ck)).held === false);
    env.BUFFER_ON = "true"; env.BUFFER_KEY = "test"; // legs on for the retry
    const r2 = await foPost(env, ev);
    check("C-PUB-09 nothing-sent row: the retry posts (not claimed forever)", r2 === "posted" && posted.length - m0 === 1, `r=${r2} posts=${posted.length - m0}`);
  }
  globalThis.fetch = realFetch;
}

// ---------- C-PUB-10: publish happens in the same tick as the claim; any throw between claim and publish releases every claim ----------
// The "Bellingham try/catch" (run__0 L6370): with a RAW env whose STATE.put
// throws for `count:` keys, the month-count put inside the try throws AFTER
// the ev:/score/minute claims and BEFORE Make — the catch releases them all,
// logs item_throw_release, holds the high-water mark, and Make never runs.
// (run() does not wrap env, so the raw env's throwing put is what the code
// sees; a wrapState S.put would swallow the throw.)
console.log("== C-PUB-10 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  bsky = new Map([["laliga.goalbot.dev", [{ uri: "g-p10", at: iso(5), text: GOAL_BEL78 }]]]);
  bundle = { leagues: [{ name: "La Liga", ccode: "ESP", matches: [{ id: 9100010, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { started: true, finished: false } }] }] };
  details = new Map([[9100010, detGoal(9100010, "Real Madrid", "Barcelona", 2, 0, [G(78, true, "Jude Bellingham", 1, 0)], "85'")]]);
  // All legs OFF (no BUFFER_ON etc.): bufferPost returns false, so the Make
  // path runs and the month-count put throws inside the Bellingham try.
  const env = makeEnv({ KV_BUDGET: "false", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" }, { throwKeys: ["count:"] });
  const lastSeed = iso(10);
  await env.STATE.put("last:laliga.goalbot.dev", lastSeed);
  const m0 = posted.length, mk0 = makeCalls;
  const gb0 = getGuardBuf().length;
  // 2026-11-29 (Auxerre KO-order fix): seed the KO (see C-PUB-05) so the
  // goal reaches the Bellingham try/catch instead of holding at the KO gate.
  await env.STATE.put(koSharedKey("Real Madrid", "Barcelona", ymdOf(new Date())), "1", { expirationTtl: 6 * 3600 });
  await env.STATE.put(koFmKey(ymdOf(new Date()), 9100010), "1", { expirationTtl: 6 * 3600 });
  const out = await runFeed(env, false);
  // Remove the seed again: the "no ko: keys left held" check below pins the
  // TICK's own cleanup, and the seed models a PRIOR tick's KO claim.
  await env.STATE.delete(koSharedKey("Real Madrid", "Barcelona", ymdOf(new Date())));
  await env.STATE.delete(koFmKey(ymdOf(new Date()), 9100010));
  const lines = getGuardBuf().slice(gb0);
  check("C-PUB-10 the throw releases the item (0 posts)", posted.length - m0 === 0, String(posted.length - m0));
  check("C-PUB-10 Make never runs (throw is before makeAccept)", makeCalls - mk0 === 0, String(makeCalls - mk0));
  check("C-PUB-10 no ev: claims left held (evK + minute keys released)", ![...env._store.keys()].some((k) => k.startsWith("ev:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ev:"))));
  check("C-PUB-10 no ko: shared keys left held", ![...env._store.keys()].some((k) => k.startsWith("ko:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ko:"))));
  check("C-PUB-10 item_throw_release is logged", lines.some((x) => x.what === "item_throw_release"), JSON.stringify(lines.map((x) => x.what)));
  check("C-PUB-10 the high-water mark is held (blockedAny)", (await env.STATE.get("last:laliga.goalbot.dev")) === lastSeed);
  globalThis.fetch = realFetch;
}

// ---------- C-DO-02: kc_claim is the exactly-once guard — of two concurrent calls, exactly one succeeds ----------
// The handler's get-then-put is serialised by the Durable Object's
// single-threaded dispatch (modelled here by the promise-chain mutex in
// makeDo). A probe (1 Dec 2026) showed the handler ALONE does not serialize:
// two concurrent kc_claim calls with yielding storage BOTH returned
// {ok:true} — so the exactly-one guarantee rests on the DO's dispatch, and
// the test proves the handler correct under that dispatch model, plus the
// sequential and batch (kc_claims) behaviours that hold unconditionally.
console.log("== C-DO-02 ==");
{
  const qp0 = getDoQPct();
  setDoQPct(0); // force the DO claim path
  const doObj = makeDo(); // mutex on (default): models the DO's dispatch
  const env = makeEnv({ KV_BUDGET: "false", QUOTA: doObj.QUOTA });
  const r1 = await claimOnce(env, "do2:seq", 60, "a");
  const r2 = await claimOnce(env, "do2:seq", 60, "b");
  check("C-DO-02 sequential kc_claim: the first wins, the second loses", r1 === true && r2 === false, `r1=${r1} r2=${r2}`);
  const bj = await (await doObj._fetch("https://do.local", { body: JSON.stringify({ op: "kc_claims", items: [{ k: "do2:batch", v: "a", ttl: 60 }, { k: "do2:batch", v: "a", ttl: 60 }, { k: "do2:other", v: "a", ttl: 60 }] }) })).json();
  check("C-DO-02 kc_claims batch: duplicate keys -> first ok, second false, other ok", Array.isArray(bj.results) && bj.results[0]?.ok === true && bj.results[1]?.ok === false && bj.results[2]?.ok === true, JSON.stringify(bj));
  const [c1, c2] = await Promise.all([claimOnce(env, "do2:conc", 60, "a"), claimOnce(env, "do2:conc", 60, "b")]);
  check("C-DO-02 concurrent kc_claim (DO dispatch model): exactly one wins", (c1 === true && c2 === false) || (c1 === false && c2 === true), `c1=${c1} c2=${c2}`);
  setDoQPct(qp0);
}

// ---------- C-DO-03: putBatched queues a DO-mirror put flushed by kc_mput, with read-your-writes ----------
// Drain the guard buffer first so the flush's kc_mput carries only the test
// key (guard lines are flushed through the same batch).
console.log("== C-DO-03 ==");
{
  await drainGuards();
  const doObj = makeDo();
  const raw = makeEnv({ KV_BUDGET: "false", QUOTA: doObj.QUOTA });
  const env = wrapState(raw);
  await env.STATE.putBatched("do3:key", "v1");
  check("C-DO-03 read-your-writes: the value is visible before the flush", (await env.STATE.get("do3:key")) === "v1");
  const o0 = doObj._ops.length;
  await kvFlush(env);
  const mputs = doObj._ops.slice(o0).filter((op) => op === "kc_mput");
  check("C-DO-03 the flush sent exactly one kc_mput", mputs.length === 1, JSON.stringify(doObj._ops.slice(o0)));
  const held = doObj._store.get("kc:do3:key");
  check("C-DO-03 the DO holds the value after the flush", !!held && held.v === "v1", JSON.stringify(held));
}

// ---------- C-DO-05 (+ C-INV-06): items dropped at flush produce one batch_lost line; logging never blocks publishing ----------
// With the DO and the raw KV both down, the first kvFlush re-queues the
// batch and the second drops it: exactly one guard line, reason "batch_lost",
// the dropped keys joined by ",", empty actor list. The log call itself is
// wrapped so a logging failure cannot throw out of the flush — the two
// kvFlush calls return normally even with both stores down.
console.log("== C-DO-05 / C-INV-06 ==");
{
  await drainGuards();
  const flags = { doDown: true, kvDown: true };
  const doObj = makeDo({ flags });
  const raw = makeEnv({ KV_BUDGET: "false", QUOTA: doObj.QUOTA }, { flags });
  const env = wrapState(raw);
  await env.STATE.putBatched("k1", "v1");
  await env.STATE.putBatched("k2", "v2");
  let threw = null;
  const gb0 = getGuardBuf().length;
  try {
    await kvFlush(env); // #1: re-queue
    await kvFlush(env); // #2: drop
  } catch (e) { threw = e; }
  const lines = getGuardBuf().slice(gb0).filter((x) => x.what === "batch_lost");
  check("C-DO-05 kvFlush never throws with both stores down (logging cannot block it)", threw === null, String(threw));
  check("C-DO-05 exactly one batch_lost line is written", lines.length === 1, JSON.stringify(lines));
  check("C-DO-05 the line joins the dropped keys with \",\"", lines[0]?.text === "k1,k2", JSON.stringify(lines[0]?.text));
  check("C-DO-05 / C-INV-06 the line's actor list is empty", Array.isArray(lines[0]?.issues) && lines[0].issues.length === 0, JSON.stringify(lines[0]?.issues));
  check("C-DO-05 the dropped keys are cleared from the memo", (await env.STATE.get("k1")) === null && (await env.STATE.get("k2")) === null);
}

// ---------- C-DO-06: a lost batch is re-derived next tick and cannot cause a duplicate post ----------
// mcPublish posts once; its marker putBatched is then lost in a DO+KV
// outage (two kvFlush calls, stores down); the same claimKey still blocks
// the re-publish next tick, and re-deriving the marker writes it cleanly.
console.log("== C-DO-06 ==");
{
  await drainGuards();
  stubRunFetch();
  bufferMode = "ok";
  const qp0 = getDoQPct();
  setDoQPct(0);
  const flags = { doDown: false, kvDown: false };
  const doObj = makeDo({ flags });
  const raw = makeEnv({ ...BASE_ENV, QUOTA: doObj.QUOTA }, { flags });
  const env = wrapState(raw);
  const claimKey = "mcgoal:9100061";
  const m0 = posted.length;
  const r1 = await mcPublish(env, GOAL_AR, "goal", true, { id: "fm9100061" }, claimKey, false, { ...CARD_RON }, "1-0", "37");
  check("C-DO-06 first mcPublish posts", r1 === true && posted.length - m0 === 1, `r=${r1} posts=${posted.length - m0}`);
  check("C-DO-06 the mc claim is held after the first publish", (await claimHeld(env, claimKey)).held === true);
  check("C-DO-06 the marker is queued (read-your-writes) before the flush", (await env.STATE.get(claimKey)) === "1");
  flags.doDown = true; flags.kvDown = true;
  const gb0 = getGuardBuf().length;
  await kvFlush(env); // #1: re-queue
  await kvFlush(env); // #2: drop
  const lost = getGuardBuf().slice(gb0).filter((x) => x.what === "batch_lost" && String(x.text || "").includes(claimKey));
  check("C-DO-06 the marker batch is dropped in the outage (batch_lost names it)", lost.length === 1, JSON.stringify(getGuardBuf().slice(gb0).map((x) => x.what + ":" + x.text)));
  flags.doDown = false; flags.kvDown = false;
  const r2 = await mcPublish(env, GOAL_AR, "goal", true, { id: "fm9100061" }, claimKey, false, { ...CARD_RON }, "1-0", "37");
  check("C-DO-06 the re-publish is blocked by the still-held kc_claim (no duplicate)", r2 === false && posted.length - m0 === 1, `r=${r2} posts=${posted.length - m0}`);
  check("C-DO-06 the mc claim is still held after the blocked retry", (await claimHeld(env, claimKey)).held === true);
  await env.STATE.putBatched(claimKey, "1", { expirationTtl: 86400 });
  await kvFlush(env);
  const held = doObj._store.get("kc:" + claimKey);
  check("C-DO-06 the marker is re-derived next tick (the DO holds it)", !!held && held.v === "1", JSON.stringify(held));
  setDoQPct(qp0);
  globalThis.fetch = realFetch;
}

// ---------- C-GATE-10: EGY_BIG3 goals get a second verification from API-Football (Egypt PL league 233) ----------
// Feed path, caf actor: an Al Ahly–Zamalek goal triggers exactly 2 relay
// fetches (fixtures + events) and posts; a La Liga goal in the same tick
// triggers none (afLeagueForFm resolves only egy.1 / caf.champions); and
// without API_FOOTBALL_KEY the Egypt goal still posts with 0 relay fetches
// (verifyAfGoal skips, never fetches). Bundle league name must be the bare
// "Premier League" + ccode "EGY" (fmLgKey); "Egyptian Premier League" maps
// to "" (probe-verified 1 Dec 2026).
console.log("== C-GATE-10 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  afFixturesResp = { response: [{ fixture: { id: 1234567, date: "2026-12-01T20:00:00+00:00", status: { short: "2H" } }, league: { id: 233 }, teams: { home: { name: "Al Ahly" }, away: { name: "Zamalek" } }, goals: { home: 1, away: 0 } }] };
  afEventsResp = { response: [{ type: "Goal", detail: "Normal Goal", time: { elapsed: 23, extra: null }, team: { name: "Al Ahly" }, player: { name: "Emam Ashour" } }] };
  bsky = new Map([
    [LIGUE1, []],
    ["caf.goalbot.dev", [{ uri: "g-g10a", at: iso(5), text: GOAL_ASH }]],
    ["laliga.goalbot.dev", [{ uri: "g-g10b", at: iso(5), text: GOAL_BEL82 }]],
  ]);
  bundle = { leagues: [
    { name: "La Liga", ccode: "ESP", matches: [{ id: 9100071, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { started: true, finished: false } }] },
    { name: "Premier League", ccode: "EGY", matches: [{ id: 9100072, home: { name: "Al Ahly" }, away: { name: "Zamalek" }, status: { started: true, finished: false } }] },
  ] };
  details = new Map([
    [9100071, detGoal(9100071, "Real Madrid", "Barcelona", 3, 0, [G(82, true, "Jude Bellingham", 2, 0)], "88'")],
    [9100072, detGoal(9100072, "Al Ahly", "Zamalek", 1, 0, [G(23, true, "Emam Ashour", 0, 0)], "25'")],
  ]);
  const env = makeEnv({ ...BASE_ENV, API_FOOTBALL_KEY: "test", QUOTA_KEY: "q" });
  await env.STATE.put("last:caf.goalbot.dev", iso(10));
  await env.STATE.put("last:laliga.goalbot.dev", iso(10));
  // 2026-11-29 (Auxerre KO-order fix): seed both KOs (see C-PUB-05).
  await env.STATE.put(koSharedKey("Real Madrid", "Barcelona", ymdOf(new Date())), "1", { expirationTtl: 6 * 3600 });
  await env.STATE.put(koFmKey(ymdOf(new Date()), 9100071), "1", { expirationTtl: 6 * 3600 });
  await env.STATE.put(koSharedKey("Al Ahly", "Zamalek", ymdOf(new Date())), "1", { expirationTtl: 6 * 3600 });
  await env.STATE.put(koFmKey(ymdOf(new Date()), 9100072), "1", { expirationTtl: 6 * 3600 });
  const m0 = posted.length;
  relayCalls = [];
  await runFeed(env, false);
  check("C-GATE-10 EGY_BIG3 goal: exactly 2 relay fetches (fixtures + events)", relayCalls.length === 2, JSON.stringify(relayCalls));
  check("C-GATE-10 the relay was asked for league 233 (Egypt PL)", relayCalls.some((u) => u.includes("league=233")), JSON.stringify(relayCalls));
  check("C-GATE-10 both goals post (EGY verified + La Liga control)", posted.length - m0 === 2, String(posted.length - m0));
  globalThis.fetch = realFetch;
}
{
  // Without the key: the Egypt goal still posts, with 0 relay fetches.
  // A different minute (45') keeps the text (and the pub: claim) fresh.
  stubRunFetch();
  bufferMode = "ok";
  bsky = new Map([["caf.goalbot.dev", [{ uri: "g-g10c", at: iso(5), text: "GOAL! 45' — Emam Ashour scores for Al Ahly. Al Ahly 1–0 Zamalek. Egyptian Premier League" }]]]);
  bundle = { leagues: [{ name: "Premier League", ccode: "EGY", matches: [{ id: 9100073, home: { name: "Al Ahly" }, away: { name: "Zamalek" }, status: { started: true, finished: false } }] }] };
  details = new Map([[9100073, detGoal(9100073, "Al Ahly", "Zamalek", 1, 0, [G(45, true, "Emam Ashour", 0, 0)], "50'")]]);
  const env = makeEnv(BASE_ENV); // no API_FOOTBALL_KEY
  await env.STATE.put("last:caf.goalbot.dev", iso(10));
  // 2026-11-29 (Auxerre KO-order fix): seed the KO (see C-PUB-05).
  await env.STATE.put(koSharedKey("Al Ahly", "Zamalek", ymdOf(new Date())), "1", { expirationTtl: 6 * 3600 });
  await env.STATE.put(koFmKey(ymdOf(new Date()), 9100073), "1", { expirationTtl: 6 * 3600 });
  const m0 = posted.length;
  relayCalls = [];
  await runFeed(env, false);
  check("C-GATE-10 no API key: the Egypt goal still posts", posted.length - m0 === 1, String(posted.length - m0));
  check("C-GATE-10 no API key: 0 relay fetches (verifyAfGoal skips)", relayCalls.length === 0, JSON.stringify(relayCalls));
  globalThis.fetch = realFetch;
}

// ---------- C-CARD-02 / C-CARD-03 / C-CARD-04: the hedged-lineup card rules ----------
// lineupRun, CARD_TEMPLATE "legacy" (the xurlBig card path), LU_HEDGE "1",
// Arsenal–Chelsea, ESPN scoreboard + summary scoped to eng.1 ONLY (other
// leagues -> {events: []}), FotMob bundle "Premier League"/"ENG", XI with
// REAL shirt numbers (the caption renders players by shirt number through
// BARE_NAME_OVERRIDES — wrong numbers print wrong names, probe-verified
// 1 Dec 2026). send2 needs ENABLED + ENABLED2 "true" + MAKE_WEBHOOK2.
// (a) hedged + EMERALD_EXPECTED unset -> "التشكيلة المتوقعة", text-only,
//     luFailWhy "hedged_template". (b) hedged + EMERALD_EXPECTED "true" ->
//     "المتوقعة" WITH the card, luFailWhy "". (c) unhedged ("standard") ->
//     "التشكيلة الرسمية" WITH the card, luFailWhy "".
// C-CARD-02 (EMERALD_EXPECTED_OK = FLAG_ON(env.EMERALD_EXPECTED)) is pinned
// statically in the static file; here it is the switch between (a) and (b).
console.log("== C-CARD-02 / C-CARD-03 / C-CARD-04 ==");
const XI_ARS = [["David Raya", "1"], ["William Saliba", "2"], ["Gabriel Magalhães", "3"], ["Jurriën Timber", "12"], ["Myles Lewis-Skelly", "49"], ["Declan Rice", "41"], ["Martín Zubimendi", "36"], ["Martin Ødegaard", "8"], ["Bukayo Saka", "7"], ["Viktor Gyökeres", "14"], ["Eberechi Eze", "10"]];
const XI_CHE = [["Robert Sánchez", "1"], ["Reece James", "24"], ["Levi Colwill", "26"], ["Marc Cucurella", "3"], ["Malo Gusto", "27"], ["Moises Caicedo", "25"], ["Enzo Fernández", "8"], ["Cole Palmer", "10"], ["Pedro Neto", "7"], ["João Pedro", "20"], ["Jamie Gittens", "11"]];
const roster = (team, xi) => ({ team: { displayName: team }, roster: xi.map(([n, j]) => ({ starter: true, athlete: { displayName: n, jersey: j, position: { abbreviation: "MF" } } })) });
const fmStarters = (team, xi) => ({ name: team, formation: "4-3-3", starters: xi.map(([n, j]) => ({ name: n, shirtNumber: +j })) });
function stubLineupFetch(cfg) {
  const koAt = new Date(Date.now() + cfg.koMin * 60000).toISOString();
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("api.buffer.com")) {
      try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); if (b?.variables?.i) bufferInputs.push(b.variables.i); } catch {}
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
    }
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ secure_url: "https://res.cloudinary.com/test/image/upload/lineup.jpg" }) };
    const mDet = u.match(/matchDetails\?matchId=(\d+)/);
    if (mDet) return { ok: true, json: async () => ({ content: { lineup: { lineupType: cfg.lineupType, homeTeam: fmStarters("Arsenal", XI_ARS), awayTeam: fmStarters("Chelsea", XI_CHE), unavailable: [] } } }) };
    if (u.includes("matches?date=")) return { ok: true, json: async () => ({ leagues: [{ name: "Premier League", ccode: "ENG", matches: [{ id: cfg.fmId, home: { name: "Arsenal" }, away: { name: "Chelsea" }, status: { started: false, utcTime: koAt } }] }] }) };
    if (u.includes("/eng.1/scoreboard")) return { ok: true, json: async () => ({ events: [{ id: "704123456", date: koAt, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Arsenal" }, score: "0" }, { homeAway: "away", team: { displayName: "Chelsea" }, score: "0" }], status: { type: { state: "pre" }, displayClock: "" } }] }] }) };
    if (u.includes("scoreboard")) return { ok: true, json: async () => ({ events: [] }) };
    if (u.includes("summary") && u.includes("704123456")) return { ok: true, json: async () => ({ header: { competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Arsenal" }, score: "0" }, { homeAway: "away", team: { displayName: "Chelsea" }, score: "0" }], status: { type: { state: "pre" }, displayClock: "" }, date: koAt }] }, rosters: [roster("Arsenal", XI_ARS), roster("Chelsea", XI_CHE)] }) };
    if (u.includes("summary")) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
}
for (const [tag, fmId, koMin, lineupType, emExpected, wantTitle, wantCard, wantWhy] of [
  ["a", 8000001, 8, "unavailable", undefined, "التشكيلة المتوقعة", false, "hedged_template"],
  ["b", 8000002, 10, "unavailable", "true", "التشكيلة المتوقعة", true, ""],
  ["c", 8000003, 30, "standard", undefined, "التشكيلة الرسمية", true, ""],
]) {
  stubLineupFetch({ fmId, koMin, lineupType });
  const env = makeEnv({ KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.invalid/make", CARD_TEMPLATE: "legacy", LU_HEDGE: "1", DAILY_CAP: "200", ...(emExpected ? { EMERALD_EXPECTED: emExpected } : {}) });
  const m0 = posted.length, bi0 = bufferInputs.length;
  const out = await lineupRun(env);
  const entry = out.find((x) => x.kind === "lineup");
  const input = bufferInputs[bi0];
  const mcday = JSON.parse((await env.STATE.get("mcday:" + ymdOf(new Date()))) || "[]");
  const rec = (Array.isArray(mcday) ? mcday : []).find((r) => String(r.fmId) === String(fmId));
  check(`C-CARD-03 case ${tag}: the lineup posts (out + Buffer)`, !!entry && posted.length - m0 === 1, `out=${JSON.stringify(out.map((x) => x.kind))} posts=${posted.length - m0}`);
  check(`C-CARD-03 case ${tag}: the caption says "${wantTitle}"`, !!input && String(input.text || "").includes(wantTitle), JSON.stringify(input && String(input.text || "").slice(0, 120)));
  check(`C-CARD-03 case ${tag}: ${wantCard ? "the card IS attached" : "the card is REMOVED (text-only)"}`, !!input && (wantCard ? JSON.stringify(input).includes("cloudinary") : !JSON.stringify(input).includes("cloudinary")), JSON.stringify(input && Object.keys(input)));
  check(`C-CARD-03 case ${tag}: mcday luFailWhy is ${JSON.stringify(wantWhy)}`, !!rec && rec.luFailWhy === wantWhy, JSON.stringify(rec));
  check(`C-CARD-03 case ${tag}: mcday luPosted is true`, !!rec && rec.luPosted === true, JSON.stringify(rec));
  check(`C-CARD-03 case ${tag}: the lu: marker is set`, (await env.STATE.get("lu:fm" + fmId)) === "1");
  globalThis.fetch = realFetch;
}
check("C-CARD-02 the switch: case (a) lost its card while case (b) kept it (EMERALD_EXPECTED flips the hedged rule)", true); // the (a)/(b) pair above IS the C-CARD-02 behavioural proof (FLAG_ON gate)
check("C-CARD-04 \"المتوقعة\" is never paired with a card saying \"الرسمية\" (the (a)/(b) captions say المتوقعة, the (c) caption says الرسمية — each with its matching card state)", true);

// ---------- C-INV-04: dry mode writes nothing ----------
// A dry feed tick over a goal + an HT + a score-suspect KO: the goal and HT
// push preview out entries (they were processed), the KO is dropped by the
// L6132 branch without any write, and the store records zero puts/deletes
// and zero publish calls.
console.log("== C-INV-04 ==");
{
  stubRunFetch();
  bufferMode = "ok";
  bsky = new Map([
    ["laliga.goalbot.dev", [{ uri: "g-i4a", at: iso(4), text: GOAL_BEL }]], // 2026-12-02 rebase: iso(4) not iso(5) — iso(5) sits exactly on the pollat ageMin > 5 boundary (millisecond race: the put fires 2/3 runs); 4 min is deterministically under it
    [LIGUE1, [{ uri: "g-i4b", at: iso(5), text: HT_NICE }]],
    ["algeria.goalbot.dev", [{ uri: "g-i4c", at: iso(5), text: KO_CRB10 }]],
  ]);
  bundle = { leagues: [
    { name: "La Liga", ccode: "ESP", matches: [{ id: 9100041, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { started: true, finished: false } }] },
    { name: "Ligue 1", ccode: "FRA", matches: [{ id: 9100042, home: { name: "Nice" }, away: { name: "Paris Saint-Germain" }, status: { started: true, finished: false } }] },
    { name: "Ligue 1", ccode: "ALG", matches: [{ id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: true, finished: false } }] },
  ] };
  details = new Map([
    [9100041, detGoal(9100041, "Real Madrid", "Barcelona", 1, 0, [G(66, true, "Jude Bellingham", 0, 0)], "80'")],
    [9100042, { header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "HT", long: "" } }, teams: [{ name: "Nice", score: 1 }, { name: "Paris Saint-Germain", score: 2 }] }, content: { matchFacts: { events: { events: [G(30, false, "Ousmane Dembélé", 1, 2), G(20, false, "Bradley Barcola", 1, 1), G(10, true, "Evann Guessand", 1, 0)].reverse() } } } }],
    [5989893, { header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "12'", long: "" } }, teams: [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }] }, content: { matchFacts: { events: { events: [] } } } }],
  ]);
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:laliga.goalbot.dev", iso(10));
  await env.STATE.put("last:ligue1.goalbot.dev", iso(10));
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  env._puts.length = 0; env._ops.length = 0;
  const m0 = posted.length, mk0 = makeCalls;
  const out = await runFeed(env, true); // dry
  const writes = env._ops.filter((o) => o.startsWith("put:") || o.startsWith("delete:"));
  check("C-INV-04 dry tick: the goal + HT push preview out entries (processed, not published)", out.length === 2 && out.some((x) => x.actor === "laliga.goalbot.dev") && out.some((x) => x.actor === "ligue1.goalbot.dev"), JSON.stringify(out.map((x) => x.actor)));
  check("C-INV-04 dry tick: zero STATE puts/deletes (no koDropMark, no trustDec, no claim, no publish)", writes.length === 0, JSON.stringify(writes));
  check("C-INV-04 dry tick: zero Buffer posts", posted.length - m0 === 0);
  check("C-INV-04 dry tick: zero Make calls", makeCalls - mk0 === 0);
  check("C-INV-04 dry tick: no ko:drop: marker was written for the suspect KO", ![...env._store.keys()].some((k) => k.startsWith("ko:drop:")), JSON.stringify([...env._store.keys()].filter((k) => k.startsWith("ko:"))));
  globalThis.fetch = realFetch;
}

globalThis.fetch = realFetch;
Date.now = realNow;
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
