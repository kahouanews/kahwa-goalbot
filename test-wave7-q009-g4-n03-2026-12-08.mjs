// test-wave7-q009-g4-n03-2026-12-08.mjs — Wave 7 Round 2 Q-009 (G4-N03):
// `send2`'s unguarded `dayCap` throw escaped instead of returning a refusal
// (Wave 6 G4-03 miss, same class). The `dayCap` call sat OUTSIDE send2's
// try block, so a cap-store failure (strict capReadN re-throw) escaped as a
// throw: fixturesRun aborts (bare call), bracketRun aborts mid-loop via
// cxPublish (try/finally only), lineupRun aborts the whole loop (try/finally
// only) and the :00 slot chain then skips cupsTick + cupRun.
// Fix (one site, g88 F1 / H-2 pattern): `.catch` on send2's dayCap call turns
// the throw falsy; the throw path returns refusedKind "cap_error" (distinct
// from a genuinely-reached cap "day_cap", same vocabulary as ranking/POTW/
// TOTW err) with a cap_throw guard row; settled:false so the post retries
// next tick. No slot was taken (a strict read throw precedes the increment;
// a failed put wrote no counter), so no capUndo; out never grew (the dayCap
// line is before out.push), so no unpush.
// DEEP-RESEARCH FINDINGS (decide the brief's a/b/c):
//   (1) Option (a) GUARD THE ONE SITE is the fix — the queue's prescribed
//       Direct PR. Option (b) "dayCap never throws" is REJECTED: it would
//       change the P2-2-pinned contract (capReadN strict re-throw, pinned by
//       test-wave6-g4-p2-2026-12-03.mjs G4-03 with an unwrapped throwing
//       store) and the four guarded sites' .catch guards + cap_throw rows.
//       dayCap/capReadN are byte-unchanged by this PR (section D pins it).
//   (2) Option (c) UNIFORM RULE across the other three same-class
//       try/finally-only sites is NOT shipped: koPublish (L12532),
//       run__0's feed loop (L6771) and publishAlbum (L15360) each hold a
//       cap slot / claim of their own, so a fix there is not a copy-paste of
//       the send2 fix (the brief's own scope question; the trio never
//       answered it — this is a Direct PR item). They are recorded as
//       verified-still-open follow-up candidates in Q-009-VERIFY-RECORD.md.
//   (3) LIVE-ESCAPE SCOPE, node-verified: under the LIVE wrapped env the
//       literal KV-blip -> throw path CANNOT fire — wrapState swallows store
//       failures (kvGet catches get errors to null; kvPut / wrapped put
//       catch put errors and report false; kvbAllow/kvbReserve/guardLog all
//       catch internally). The throw contract fires only with an UNWRAPPED
//       env (plain KV binding) — exactly how every prior dayCap-throw test
//       reproduces it (g88, H-2, G4-03) and how the P2-2 pin phrases it.
//       The .catch guard is therefore defence-in-depth under the pinned
//       contract, costless on the happy path. The ADJACENT live hazard is
//       different: under the wrapped env a store outage makes dayCap return
//       a PHANTOM success (read -> "0", put -> false, still returns
//       {dayKey, n+1}) — the cap silently stops counting instead of failing
//       closed. That is a separate finding (dayCap ignores kvPut's false),
//       recorded as a follow-up, not fixed here.
//   (4) Refusal kind: "cap_error" is safe — no caller switches on
//       refusedKind === "day_cap" (only lineupSkipOf surfaces it as text,
//       "refused:cap_error"); fixturesRun/cxPublish branch on `why` only.
//       The fixtures_skip text stays the pre-existing generic one; the
//       cap_throw guard row carries the distinguishable cause.
// Every throw section below must FAIL (throw / wrong refusal) on unpatched
// main 93fc7ff3 and PASS fixed. No live network: global fetch is stubbed
// per section. No Facebook publishing.
import * as W from "./worker.js";
import { readFileSync } from "node:fs";
const { send2, fixturesRun, guardFlush, getGuardBuf, resetGuardBuf } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };

// ---------- shared harness (proven shape: test-perfile-g88-daycap-throw-2026-11-30.mjs + Q-002) ----------
// UNWRAPPED env (plain KV binding) — the codebase's pinned dayCap-throw
// contract: capReadN strict re-throws when STATE.get throws. throwKeys lists
// key prefixes whose get/put throw "kv down".
function makeEnv(vars = {}, opts = {}) {
  const store = new Map(Object.entries(opts.seeds || {}));
  const ops = [];
  const throwing = (k) => (opts.throwKeys || []).some((p) => String(k).startsWith(p));
  const putThrowing = (k) => (opts.throwPutKeys || []).some((p) => String(k).startsWith(p));
  const STATE = {
    get: async (k, _t) => { ops.push("get:" + k); if (throwing(k)) throw new Error("kv down"); const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { ops.push("put:" + k); if (throwing(k) || putThrowing(k)) throw new Error("kv down"); store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, _store: store, _ops: ops };
}
const drainGuard = async (env) => { try { await guardFlush(env); } catch {} };
const rows = () => getGuardBuf();
const realFetch = globalThis.fetch;
const withFetch = async (stub, fn) => { globalThis.fetch = stub; try { return await fn(); } finally { globalThis.fetch = realFetch; } };
const resp = (status, body = "") => new Response(body, { status, headers: { "content-type": "application/json" } });
const jsonResp = (o) => resp(200, JSON.stringify(o));
const DAY = new Date().toISOString().slice(0, 10);
const PDAY = "pday:" + DAY;
const MSG = "هذا منشور اختبار";

// ---------- A. Reproduction: send2 direct, cap store down ----------
// A1-A4: pday: READ throws. A5: pday: PUT throws (read ok, increment fails).
{
  resetGuardBuf();
  const env = makeEnv({}, { throwKeys: ["pday:"] });
  const out = [];
  let threw = null, r = null;
  try { r = await send2(env, "test", MSG, false, out, ""); } catch (e) { threw = e; }
  check("A1 throwing pday: read: send2 does NOT throw — returns a refusal", threw === null && r !== null, "threw=" + String(threw && threw.message));
  check("A2 throwing pday: read: refusal is refused/cap_error, retryable (settled:false)", r && r.delivered === false && r.settled === false && r.why === "refused" && r.refusedKind === "cap_error", JSON.stringify(r));
  check("A3 throwing pday: read: out never grew (no entry to unpush)", out.length === 0, "out=" + JSON.stringify(out));
  check("A4 throwing pday: read: no pday: put attempted (no slot taken)", !env._ops.some((o) => o === "put:" + PDAY), "ops=" + JSON.stringify(env._ops.filter((o) => o.includes("pday"))));
  const ct = rows().filter((x) => x.what === "cap_throw");
  check("A5 throwing pday: read: cap_throw row names send2 + pday: + error; cap_read_fail pair present", ct.length === 1 && String(ct[0].text).startsWith("send2 :: " + PDAY) && String(ct[0].text).includes("kv down") && rows().some((x) => x.what === "cap_read_fail"), JSON.stringify(rows().map((x) => x.what + " :: " + String(x.text).slice(0, 70))));
  await drainGuard(env);
}
{
  resetGuardBuf();
  const env = makeEnv({}, { seeds: { [PDAY]: "5" }, throwPutKeys: ["pday:"] });
  const out = [];
  let threw = null, r = null;
  try { r = await send2(env, "test", MSG, false, out, ""); } catch (e) { threw = e; }
  check("A6 throwing pday: PUT: send2 does NOT throw — returns refused/cap_error", threw === null && r && r.why === "refused" && r.refusedKind === "cap_error", "threw=" + String(threw && threw.message) + " r=" + JSON.stringify(r));
  check("A7 throwing pday: PUT: counter unchanged (no phantom increment, no refund owed)", (await env.STATE.get(PDAY)) === "5", "pday=" + JSON.stringify(await env.STATE.get(PDAY)));
  check("A8 throwing pday: PUT: cap_throw row present", rows().some((x) => x.what === "cap_throw" && String(x.text).startsWith("send2 :: " + PDAY)), JSON.stringify(rows().map((x) => x.what)));
  await drainGuard(env);
}

// ---------- B. Controls: behaviour on the non-throw paths is unchanged ----------
{
  // B1: cap genuinely reached -> refused/day_cap, NO cap_throw row.
  resetGuardBuf();
  const env = makeEnv({}, { seeds: { [PDAY]: "30" } });
  const out = [];
  const r = await send2(env, "test", MSG, false, out, "");
  check("B1 cap reached: refused/day_cap (unchanged), no cap_throw row", r && r.delivered === false && r.settled === false && r.why === "refused" && r.refusedKind === "day_cap" && !rows().some((x) => x.what === "cap_throw"), JSON.stringify(r));
  check("B2 cap reached: out never grew", out.length === 0, "out=" + JSON.stringify(out));
  await drainGuard(env);
}
{
  // B3: healthy store -> publishes via Make, exactly one cap slot taken.
  resetGuardBuf();
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://make.test/hook2" });
  const out = [];
  const r = await withFetch(async (url) => (String(url).startsWith("https://make.test/hook2") ? resp(200, "{}") : resp(404, "")), () => send2(env, "test", MSG, false, out, ""));
  check("B3 healthy store: delivered via make", r && r.delivered === true && r.via === "make", JSON.stringify(r));
  check("B4 healthy store: exactly one pday: slot taken (0 -> 1)", (await env.STATE.get(PDAY)) === "1", "pday=" + JSON.stringify(await env.STATE.get(PDAY)));
  check("B5 healthy store: no cap_throw row", !rows().some((x) => x.what === "cap_throw"), JSON.stringify(rows().map((x) => x.what)));
  await drainGuard(env);
}
{
  // B6: dry run with a throwing store -> dry settlement, dayCap never touched.
  resetGuardBuf();
  const env = makeEnv({}, { throwKeys: ["pday:"] });
  const out = [];
  let threw = null, r = null;
  try { r = await send2(env, "test", MSG, true, out, ""); } catch (e) { threw = e; }
  check("B6 dry + throwing store: dry settlement, no throw", threw === null && r && r.why === "dry" && r.settled === true, "threw=" + String(threw && threw.message) + " r=" + JSON.stringify(r));
  check("B7 dry + throwing store: dayCap never touched (no pday: ops, no cap_throw)", !env._ops.some((o) => o.includes("pday")) && !rows().some((x) => x.what === "cap_throw"), "ops=" + JSON.stringify(env._ops) + " rows=" + JSON.stringify(rows().map((x) => x.what)));
  await drainGuard(env);
}

// ---------- C. End-to-end: fixturesRun survives a dayCap throw (Q-002 setup) ----------
const YMD = new Date().toISOString().slice(0, 10).replace(/-/g, "");
const FK = "fx:" + YMD;
const FX_EV = { id: "fx1", date: new Date().toISOString(), st: "post", home: "Real Madrid", away: "Barcelona" };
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
const zernioOk = () => jsonResp({ ok: true, id: "z_q009" });
function stubFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("zernio.com/api/v1/posts")) return zernioOk();
    if (u.includes("example.com/make2")) return new Response("refused", { status: 500 });
    if (u.includes("en.wikipedia.org") && u.includes("action=parse")) return jsonResp({ parse: { wikitext: BRACKET_WIKI } });
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/q009_test" });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/teams/") && u.includes("/schedule?")) return jsonResp({ events: [] });
    return new Response("{}", { status: 404 });
  };
}
{
  // Throwing cap store: fixturesRun must RESOLVE with an honest skip, not reject.
  stubFetch(); resetGuardBuf();
  const env = makeEnv({ FIXTURES_CARD: "true", ENABLED2: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", MAKE_WEBHOOK2: "https://example.com/make2" }, { throwKeys: ["pday:"] });
  await env.STATE.put("sb:eng.1:" + YMD, JSON.stringify([FX_EV]));
  let threw = null, out = null;
  try { out = await fixturesRun(env, false); } catch (e) { threw = e; }
  check("C1 throwing cap store: fixturesRun RESOLVES (does not reject)", threw === null && Array.isArray(out), "threw=" + String(threw && threw.message));
  check("C2 throwing cap store: honest fixtures_skip entry, no fixtures post", Array.isArray(out) && out.some((e) => e.kind === "fixtures_skip" && typeof e.skip === "string" && e.skip.startsWith("send2 refused")) && !out.some((e) => e.kind === "fixtures"), JSON.stringify(out));
  check("C3 throwing cap store: fx: NOT sealed (retryable next run)", (await env.STATE.get(FK)) === null, FK + "=" + JSON.stringify(await env.STATE.get(FK)));
  check("C4 throwing cap store: cap_throw row names send2", rows().some((x) => x.what === "cap_throw" && String(x.text).startsWith("send2 :: " + PDAY)), JSON.stringify(rows().map((x) => x.what)));
  await drainGuard(env);
  globalThis.fetch = realFetch;
}
// (Healthy fixtures control lives in Q-002's test, run as regression:
//  test-wave7-q002-g4-seals-2026-12-07.mjs N01-S pins the post + seal on a
//  healthy store. It is NOT duplicated here: the healthy path needs Q-002's
//  wrapped env + DO stub + zernio response shape, and duplicating that
//  harness would test Q-002's setup, not this fix.)

// ---------- D. Static source checks: the fix is exactly the one site ----------
{
  const src = readFileSync("./worker.js", "utf8");
  check("D1 send2's dayCap call carries .catch (the fix)", src.includes("await dayCap(env, CAP_EXEMPT).catch((e) => { capErr = e; return false; })"), "send2 dayCap line");
  check("D2 send2 throw path returns refusedKind cap_error (distinct from day_cap)", src.includes('refusedKind: capErr ? "cap_error" : "day_cap"'), "send2 refusal line");
  check("D3 capReadN strict contract untouched (P2-2 pin stands)", src.includes("if (strict) throw e;") && src.includes("const k = capDayKey(), n = await capReadN(env, k, true);"), "capReadN/dayCap");
  check("D4 dayCap itself unchanged (still returns false on cap, object on a taken slot, throws for unguarded callers)", src.includes('await env.STATE.put(k, String(n + 1), { expirationTtl: 172800 }); return { dayKey: k, n: n + 1 };'), "dayCap body");
  check("D5 only send2's call site changed (no other dayCap call touched)", (src.match(/\.catch\(\(e\) => \{ capErr/g) || []).length === 7, "guarded dayCap sites=" + ((src.match(/\.catch\(\(e\) => \{ capErr/g) || []).length));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
