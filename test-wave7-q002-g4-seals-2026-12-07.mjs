// test-wave7-q002-g4-seals-2026-12-07.mjs — Wave 7 Round 2 Q-002 (G4 seal class):
// fixturesRun / bracketRun__0 / cupRun__0 sealed the item even when the
// post / queue write was refused or failed (G4-N01 + N02 + N04).
// Fix: gate every seal on the CHECKED outcome, as lineupRun__0 / otdRun do:
//   N01 fixturesRun — seal fx: only when send2Ok(send2Res); a refused post
//       leaves an honest {kind:"fixtures_skip"} entry (send2 unpushes its
//       own entry on refusal, so without this the day vanishes silently).
//   N02 bracketRun__0 — seal br: only when cxPublish returns true;
//       cxPublish already pushes the honest "send2 refused" skip entry.
//   N04 cupRun__0 — write the "queued" seals + {kind:"queued"} only when
//       the cxq put actually succeeded; on failure push {kind:
//       "cup_queue_fail"} and leave the tie unsealed (retries next run).
//       The write's success is judged BOTH by the throw AND by the return
//       value: the live tick runs on wrapState, whose put NEVER throws —
//       it returns false on throttle / budget-deny / KV throw (L7350-66),
//       and no caller inspected that return before this fix.
// Every section below must FAIL on unpatched main 3e60da3d and PASS fixed.
// No live network: global fetch is stubbed. Team names are all
// dict-resolved (same set as test-g132-cx-seals-2026-11-30.mjs), so no
// name-resolution network is needed.
import * as W from "./worker.js";
const { fixturesRun, bracketRun, cupRun, wrapState, guardFlush, getGuardBuf, resetGuardBuf } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const zernioOk = () => new Response(JSON.stringify({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }), { status: 200, headers: { "content-type": "application/json" } });

// ---------- shared harness (proven shape: test-fwave-seals-2026-11-27.mjs) ----------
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
// Plain-KV env (no wrapState, no QUOTA) — the pre-wrapState failure signal:
// STATE.put THROWS. Used for the N04 throw-path section only.
function plainEnv(seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const env = { ENABLED: "true",
    STATE: {
      get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
      put: async (k, v, _opts) => { if (k === "cxq") throw new Error("KV down (test)"); store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    }, _store: store };
  return env;
}
const drainGuard = async (env) => { try { await guardFlush(env); } catch {} };

const DAY = new Date().toISOString().slice(0, 10).replace(/-/g, ""); // ymd(now)
const PDAY = "pday:" + new Date().toISOString().slice(0, 10);
const Y0 = new Date().getUTCMonth() >= 6 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1;

// Completed 8-team bracket (named-parameter style): QF + SF + F all decided.
const BRACKET_WIKI = `{{8TeamBracket
| RD1-team1 = '''Real Madrid''' | RD1-score1 = 2
| RD1-team2 = Milan | RD1-score2 = 1
| RD1-team3 = '''Barcelona''' | RD1-score3 = 3
| RD1-team4 = Paris Saint-Germain | RD1-score4 = 0
| RD1-team5 = '''Bayern Munich''' | RD1-score5 = 2
| RD1-team6 = Dortmund | RD1-score6 = 0
| RD1-team7 = '''Juventus''' | RD1-score7 = 1
| RD1-team8 = Inter Milan | RD1-score8 = 0
| RD2-team1 = '''Real Madrid''' | RD2-score1 = 2
| RD2-team2 = Barcelona | RD2-score2 = 1
| RD2-team3 = '''Bayern Munich''' | RD2-score3 = 1
| RD2-team4 = Juventus | RD2-score4 = 0
| RD3-team1 = '''Real Madrid''' | RD3-score1 = 2
| RD3-team2 = Barcelona | RD3-score2 = 1
}}`;

function stubFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("en.wikipedia.org") && u.includes("action=parse")) return jsonResp({ parse: { wikitext: BRACKET_WIKI } });
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/q002_test" });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/teams/") && u.includes("/schedule?")) return jsonResp({ events: [] });
    return new Response("{}", { status: 404 });
  };
}

// ---------- N01: fixturesRun seals fx: only on a confirmed send2 ----------
const FK = "fx:" + DAY;
const FX_EV = { id: "fx1", date: new Date().toISOString(), st: "post", home: "Real Madrid", away: "Barcelona" };
{
  // Refusal: day cap exhausted -> send2 refuses -> the day must NOT seal.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ FIXTURES_CARD: "true", ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, { [PDAY]: "30" });
  await env.STATE.put("sb:eng.1:" + DAY, JSON.stringify([FX_EV]));
  const out = await fixturesRun(env, false);
  check("N01-R1 refused fixtures: no fixtures entry goes out", !out.some((e) => e.kind === "fixtures"), JSON.stringify(out));
  check("N01-R2 refused fixtures: fx: NOT sealed (retryable next run)", (await env.STATE.get(FK)) === null, FK + "=" + JSON.stringify(await env.STATE.get(FK)));
  check("N01-R3 refused fixtures: an honest fixtures_skip entry names the refusal", out.some((e) => e.kind === "fixtures_skip" && typeof e.skip === "string" && e.skip.startsWith("send2 refused")), JSON.stringify(out));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Success: provider publishes -> the day seals exactly as before.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ FIXTURES_CARD: "true", ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  await env.STATE.put("sb:eng.1:" + DAY, JSON.stringify([FX_EV]));
  const out = await fixturesRun(env, false);
  check("N01-S1 healthy fixtures: the fixtures post goes out", out.some((e) => e.kind === "fixtures"), JSON.stringify(out.map((e) => e.kind || e.skip)));
  check("N01-S2 healthy fixtures: fx: sealed '1' on confirmed publish", (await env.STATE.get(FK)) === "1", FK + "=" + JSON.stringify(await env.STATE.get(FK)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Settled "disabled" (no webhook configured) MAY seal — the file's own
  // contract (send2 comment L12490-98, P0-7/P0-8 pins): the out entry IS
  // the product in diagnostic mode. Pin it so the gate is send2Ok, not
  // delivered-only.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ FIXTURES_CARD: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k" }); // no ENABLED2, no MAKE_WEBHOOK2
  await env.STATE.put("sb:eng.1:" + DAY, JSON.stringify([FX_EV]));
  const out = await fixturesRun(env, false);
  check("N01-D1 disabled fixtures: the fixtures entry is still produced", out.some((e) => e.kind === "fixtures"), JSON.stringify(out.map((e) => e.kind || e.skip)));
  check("N01-D2 disabled fixtures: fx: sealed '1' (settled MAY seal)", (await env.STATE.get(FK)) === "1", FK + "=" + JSON.stringify(await env.STATE.get(FK)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- N02: bracketRun seals br: only when cxPublish returns true ----------
const BK = "br:uefa.champions:" + Y0;
{
  // Refusal: day cap exhausted -> cxPublish false -> the round must NOT seal.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, { [PDAY]: "30" });
  const out = await bracketRun(env, false, "uefa.champions");
  check("N02-R1 refused bracket: no bracket post goes out", !out.some((e) => e.kind === "bracket" && typeof e.message === "string"), JSON.stringify(out));
  check("N02-R2 refused bracket: br: NOT sealed (retryable next run)", (await env.STATE.get(BK)) === null, BK + "=" + JSON.stringify(await env.STATE.get(BK)));
  check("N02-R3 refused bracket: cxPublish's honest skip entry is present", out.some((e) => e.kind === "bracket" && typeof e.skip === "string" && e.skip.startsWith("send2 refused")), JSON.stringify(out));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Success: provider publishes -> the round seals exactly as before.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out = await bracketRun(env, false, "uefa.champions");
  check("N02-S1 healthy bracket: the bracket post goes out", out.some((e) => e.kind === "bracket" && typeof e.message === "string"), JSON.stringify(out.map((e) => e.kind || e.skip)));
  check("N02-S2 healthy bracket: br: sealed 'qf,sf,f' on confirmed publish", (await env.STATE.get(BK)) === "qf,sf,f", BK + "=" + JSON.stringify(await env.STATE.get(BK)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

// ---------- N04: cupRun writes "queued" seals only when the cxq put landed ----------
const TIE = { id: "e777", date: new Date(Date.now() - 3600000).toISOString(), st: "post", slug: "quarterfinals", home: "Real Madrid", away: "Barcelona", hid: "102", aid: "83", hs: 2, as: 1, win: "h", agg: "", pens: "", ag: false };
const QK = "q:e777", QK2 = "q2:uefa.champions|real madrid|barcelona|" + DAY;
{
  // Failure signal 1 — the put THROWS (plain env): no seals, no {kind:"queued"}.
  stubFetch(); resetGuardBuf();
  const env = plainEnv({ ["cup:uefa.champions:" + DAY]: JSON.stringify([TIE]) });
  const out = await cupRun(env, false, "uefa.champions");
  check("N04-R1 cxq put throws: cxq row NOT written", (await env.STATE.get("cxq")) === null, "cxq=" + JSON.stringify(await env.STATE.get("cxq")));
  check("N04-R2 cxq put throws: q: NOT sealed (tie retries next run)", (await env.STATE.get(QK)) === null, QK + "=" + JSON.stringify(await env.STATE.get(QK)));
  check("N04-R3 cxq put throws: q2: NOT sealed", (await env.STATE.get(QK2)) === null, QK2 + "=" + JSON.stringify(await env.STATE.get(QK2)));
  check("N04-R4 cxq put throws: no {kind:\"queued\"} entry (nothing was queued)", !out.some((e) => e.kind === "queued"), JSON.stringify(out));
  check("N04-R5 cxq put throws: an honest cup_queue_fail entry names the loss", out.some((e) => e.kind === "cup_queue_fail" && e.id === "e777"), JSON.stringify(out));
  check("N04-R6 cxq put throws: the failure is guard-logged", getGuardBuf().some((r) => r.what === "cup_seal_fail" && String(r.text || "").startsWith("cxq put")), JSON.stringify(getGuardBuf().map((r) => r.what + ":" + r.text)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Failure signal 2 — the put returns FALSE (wrapped env, the LIVE signal:
  // wrapState kvPut swallows the throw and reports false). Same assertions.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  await env.STATE.put("cup:uefa.champions:" + DAY, JSON.stringify([TIE]));
  const origPut = env.STATE.put.bind(env.STATE);
  env.STATE.put = async (k, v, o) => (k === "cxq" ? false : origPut(k, v, o)); // simulates kvPut's false return
  const out = await cupRun(env, false, "uefa.champions");
  check("N04-F1 cxq put returns false: cxq row NOT written", (await env.STATE.get("cxq")) === null, "cxq=" + JSON.stringify(await env.STATE.get("cxq")));
  check("N04-F2 cxq put returns false: q: NOT sealed (tie retries next run)", (await env.STATE.get(QK)) === null, QK + "=" + JSON.stringify(await env.STATE.get(QK)));
  check("N04-F3 cxq put returns false: q2: NOT sealed", (await env.STATE.get(QK2)) === null, QK2 + "=" + JSON.stringify(await env.STATE.get(QK2)));
  check("N04-F4 cxq put returns false: no {kind:\"queued\"} entry", !out.some((e) => e.kind === "queued"), JSON.stringify(out));
  check("N04-F5 cxq put returns false: an honest cup_queue_fail entry names the loss", out.some((e) => e.kind === "cup_queue_fail" && e.id === "e777"), JSON.stringify(out));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Success: the queue write lands -> seals + {kind:"queued"} exactly as before.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  await env.STATE.put("cup:uefa.champions:" + DAY, JSON.stringify([TIE]));
  const out = await cupRun(env, false, "uefa.champions");
  const cxqS1 = await env.STATE.get("cxq");
  check("N04-S1 healthy queue: the job IS in cxq", (() => { try { const q = JSON.parse(cxqS1 || "[]"); return Array.isArray(q) && q.some((j) => j && j.e && j.e.id === "e777"); } catch { return false; } })(), "cxq=" + JSON.stringify(cxqS1).slice(0, 200));
  check("N04-S2 healthy queue: q: sealed 'queued'", (await env.STATE.get(QK)) === "queued", QK + "=" + JSON.stringify(await env.STATE.get(QK)));
  check("N04-S3 healthy queue: q2: sealed 'queued'", (await env.STATE.get(QK2)) === "queued", QK2 + "=" + JSON.stringify(await env.STATE.get(QK2)));
  check("N04-S4 healthy queue: {kind:\"queued\"} entry present", out.some((e) => e.kind === "queued" && e.id === "e777"), JSON.stringify(out));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
{
  // Half-seal edge (brief): the second seal put throws after qk landed —
  // the dedupe read is an OR, so one seal still suppresses the re-queue.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" });
  await env.STATE.put("cup:uefa.champions:" + DAY, JSON.stringify([TIE]));
  const origPut = env.STATE.put.bind(env.STATE);
  env.STATE.put = async (k, v, o) => { if (k === QK2) throw new Error("KV down (test)"); return origPut(k, v, o); };
  const out1 = await cupRun(env, false, "uefa.champions");
  check("N04-H1 second seal put throws: q: IS sealed 'queued'", (await env.STATE.get(QK)) === "queued", QK + "=" + JSON.stringify(await env.STATE.get(QK)));
  check("N04-H2 second seal put throws: q2: stays empty", (await env.STATE.get(QK2)) === null, QK2 + "=" + JSON.stringify(await env.STATE.get(QK2)));
  const out2 = await cupRun(env, false, "uefa.champions");
  check("N04-H3 half-sealed tie is NOT re-queued on the next tick (OR dedupe)", !out2.some((e) => e.kind === "queued" && e.id === "e777"), JSON.stringify(out2));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
