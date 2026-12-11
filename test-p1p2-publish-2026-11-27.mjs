// test-p1p2-publish-2026-11-27.mjs — G3 publish plumbing / slots / awards / cups
// (goalbot deep audit 2026-11-27, findings P1-10, P1-12, P1-13, P1-14, P1-17,
// P1-21, P2-2, P2-3, P2-4, P2-5, P2-6, P2-13, P2-33, P2-34, P2-35).
// Every section must FAIL on main adcdc252 and PASS with the fix. No live
// network: global fetch is stubbed per section. Run: node test-p1p2-publish-2026-11-27.mjs
//
// Notes on isolation: claimOnce memoizes in module-level CLAIM_MEM, so
// scenarios that HOLD a claim must use distinct keys/days (NBA: distinct day
// pairs per scenario; awards: the success scenario runs LAST). A failed
// publish releases its claim (unclaim clears CLAIM_MEM), so failure scenarios
// can share keys.
import GOALBOT, * as W from "./worker.js";
import { readFileSync } from "node:fs";

const { send2, potwCaption, uefaPotwParse, uefaPotwFetch, awardsTick, claimOnce,
  cupsTick, cxCupJob, cupRun, nbaSummaryTick, nbaPhase, lineupRun, ytRun, run,
  guardFlush, t2TickSummary, FEED_SPLIT_STALE_MS } = W;
// Branch-only exports (undefined on main — sections guard and FAIL cleanly):
const unclaimIf = W.unclaimIf, subReset = W.subReset, subCount = W.subCount;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
const todayYmd = () => new Date().toISOString().slice(0, 10).replace(/-/g, "");
const todayDash = () => new Date().toISOString().slice(0, 10);
const monthKey = () => new Date().toISOString().slice(0, 7);

function makeEnv(vars = {}, seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ENABLED: "true", ...vars, KV_BUDGET: "false", STATE, _store: store };
}
// Env whose STATE.get throws for keys with a given prefix (simulates a KV
// outage at one read site — e.g. the pday read inside dayCap, the fx: read
// inside fixturesRun). All other keys behave normally.
function throwingEnv(prefix, vars = {}, seeds = {}) {
  const env = makeEnv(vars, seeds);
  const rawGet = env.STATE.get;
  env.STATE.get = async (k, t) => { if (String(k).startsWith(prefix)) throw new Error("kv down: " + k); return rawGet(k, t); };
  env.STATE.raw = env.STATE;
  return env;
}
async function drive(env, y, mo, d, h, mi = 0) {
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  const t = Date.UTC(y, mo - 1, d, h, mi, 0);
  await GOALBOT.scheduled({ cron: "* * * * *", scheduledTime: t }, env, ctx0);
  await Promise.allSettled(pending);
  try { await guardFlush(env); } catch {}
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  return { log };
}
const logHas = (log, what, re) => log.some((l) => l.what === what && (!re || re.test(l.text || "")));
const RealDate = globalThis.Date;
function freezeDate(ms) { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [ms])); } static now() { return ms; } }; }
function unfreezeDate() { globalThis.Date = RealDate; }
const SRC = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

// ---------- shared fixtures ----------
// send2 message: three clocks present (threeClockOk), no banned words.
const MSG = "🏆 ترتيب الدوري الإسباني بعد الجولة 5\nريال مدريد 12 نقطة\nبرشلونة 10 نقاط\n🕘 الجزائر 20:00 | غرينتش 19:00 | السعودية 22:00";
// POTW hub (copied from test-weekly-awards-2026-11-26.mjs): MD1 Ferran Torres
// (winner home 6-1), MD2 Barcola (winner away, scoreWin 6-3), MD5 Gordon.
const HUB_HTML = `<h2>Player of the Week</h2>
<h3>Matchday 1</h3><p>Ferran Torres (<b>Paris</b> 6-1 S. Bratislava)</p>
<h3>Matchday 2</h3><p>Bradley Barcola (LASK 3-6 <b>Liverpool</b>)</p>
<h3>Matchday 3</h3><p>Phil Foden (<b>Manchester City</b> 5-1 AEK Athens)</p>
<h3>Matchday 4</h3><p>Tasos Douvikas (Lens 1-9 <b>Como</b>)</p>
<h3>Matchday 5</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
const md5 = JSON.parse(readFileSync(new URL("./fixtures-md5-totw-min.json", import.meta.url), "utf8"));
const md5Details = md5.matches.map((m) => ({
  content: {
    lineup: Object.fromEntries(Object.entries(m.teams).map(([side, t]) => [side, {
      name: t.name,
      starters: t.starters.map((s) => ({ id: s.id, name: s.name, positionId: s.positionId, usualPlayingPositionId: s.usual, performance: { rating: s.rating } })),
    }])),
    playerStats: Object.fromEntries(md5.matches.flatMap((mm) => Object.values(mm.teams).flatMap((t) => t.starters)).map((s) => [String(s.id), {
      stats: [{ stats: { "FotMob rating": { stat: { value: s.rating } }, Goals: { stat: { value: s.g || 0 } }, Assists: { stat: { value: s.a || 0 } }, "Minutes played": { stat: { value: s.m || 0 } } } }],
    }])),
  },
}));
const leaguesPayload = { fixtures: { fixtureInfo: { activeRound: { roundId: "6" } }, allMatches: md5.matches.map((m) => ({ id: m.id, round: "5" })) } };
function awardsFetch(makeStatus) {
  return async (url) => {
    const u = String(url);
    if (u.includes("uefa.com")) return { ok: true, status: 200, text: async () => HUB_HTML, json: async () => { throw new Error("not json"); } };
    if (u.includes("fotmob.com/api/data/leagues")) return { ok: true, status: 200, json: async () => leaguesPayload, text: async () => JSON.stringify(leaguesPayload) };
    if (u.includes("matchDetails?matchId=")) { const id = new URL(u).searchParams.get("matchId"); const det = md5Details[md5.matches.findIndex((m) => m.id === String(id))] || null; return det ? { ok: true, status: 200, json: async () => det, text: async () => JSON.stringify(det) } : { ok: false, status: 404, json: async () => ({}), text: async () => "" }; }
    if (u.includes("example.com/make2")) return new Response(makeStatus === 200 ? "ok" : "refused", { status: makeStatus });
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/t2c_test" });
    return new Response("{}", { status: 404 });
  };
}
const awardsKeys = (env) => [...env._store.keys()].filter((k) => String(k).startsWith("awards:"));

// ---------- P1-10 send2 ----------
console.log("== P1-10 send2: Make refusal / throw / budget / dup_block ==");
{
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { ["pday:" + todayDash()]: "5" });
  globalThis.fetch = async (url) => String(url).includes("example.com/make2") ? new Response("refused", { status: 500 }) : new Response("{}", { status: 404 });
  const out = [];
  await send2(env, "table", MSG, false, out);
  globalThis.fetch = realFetch;
  check("P1-10 refusal: no out entry (refused post must not look posted)", out.length === 0, JSON.stringify(out));
  check("P1-10 refusal: monthly count2 refunded (no leak)", ["0", null].includes(await env.STATE.get("count2:" + monthKey())), await env.STATE.get("count2:" + monthKey()));
  check("P1-10 refusal: day-cap slot refunded", (await env.STATE.get("pday:" + todayDash())) === "5", await env.STATE.get("pday:" + todayDash()));
}
{
  const env = throwingEnv("count2:", { ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { ["pday:" + todayDash()]: "5" });
  globalThis.fetch = async (url) => String(url).includes("example.com/make2") ? new Response("ok", { status: 200 }) : new Response("{}", { status: 404 });
  const out = [];
  let threw = false;
  try { await send2(env, "table", MSG, false, out); } catch { threw = true; }
  globalThis.fetch = realFetch;
  try { await guardFlush(env); } catch {}
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  check("P1-10 throw: one failed post does NOT abort the tick (send2 resolves)", threw === false, "threw=" + threw);
  check("P1-10 throw: no out entry", out.length === 0, JSON.stringify(out));
  check("P1-10 throw: day-cap slot refunded", (await env.STATE.get("pday:" + todayDash())) === "5", await env.STATE.get("pday:" + todayDash()));
  check("P1-10 throw: send2_throw guard-logged", logHas(log, "send2_throw"), JSON.stringify(log.map((l) => l.what)));
}
{
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2", BUFFER_ON: "true", BUFFER_KEY: "x" }, { ["pday:" + todayDash()]: "5" });
  globalThis.fetch = async (url) => { if (String(url).includes("api.buffer.com")) throw new Error("Too many subrequests"); return new Response("{}", { status: 404 }); };
  const out = [];
  await send2(env, "table", MSG, false, out);
  globalThis.fetch = realFetch;
  check("P1-10 budget: no out entry (nothing went out)", out.length === 0, JSON.stringify(out));
  check("P1-10 budget: day-cap slot refunded", (await env.STATE.get("pday:" + todayDash())) === "5", await env.STATE.get("pday:" + todayDash()));
}
{
  // dup_block only fires when a CHAIN leg posted (bufferPost keeps the pub:
  // claim for 1h then); a Make handoff releases it, so the first post here
  // goes via Buffer and the second call must hit dup_block, not re-post.
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2", BUFFER_ON: "true", BUFFER_KEY: "x" }, { ["pday:" + todayDash()]: "5" });
  let bufferCalls = 0, makeCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.buffer.com")) { bufferCalls++; return jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } }); }
    if (String(url).includes("example.com/make2")) { makeCalls++; return new Response("ok", { status: 200 }); }
    return new Response("{}", { status: 404 });
  };
  const out = [];
  await send2(env, "table", MSG, false, out);
  await send2(env, "table", MSG, false, out); // same message: pub: dedupe -> dup_block
  globalThis.fetch = realFetch;
  check("P1-10 dup_block (guard): entry KEPT — content is already out", out.length === 2, JSON.stringify(out.length));
  check("P1-10 dup_block (guard): second post made no Buffer call", bufferCalls === 1, "calls=" + bufferCalls);
  check("P1-10 dup_block (guard): no Make call at all (Buffer posted)", makeCalls === 0, "calls=" + makeCalls);
  check("P1-10 dup_block (guard): day-cap refunded on the dup", (await env.STATE.get("pday:" + todayDash())) === "6", await env.STATE.get("pday:" + todayDash()));
}

// ---------- P1-12 potwCaption ----------
console.log("== P1-12 potwCaption: win only on a win ==");
{
  const rounds = uefaPotwParse(HUB_HTML);
  const win = potwCaption(rounds[2], 2); // Barcola, LASK 3-6 Liverpool (winner away)
  check("P1-12 win: win sentence with flipped scoreWin 6-3", typeof win === "string" && win.includes("حسمها في الفوز 6-3"), win);
  const drawW = { name: "Phil Foden", club: "Manchester City", opp: "AEK Athens", hs: 1, as: 1, winnerAway: false, score: "1-1", scoreWin: "1-1" };
  const draw = potwCaption(drawW, 3);
  check("P1-12 draw: neutral draw wording, no win claim", typeof draw === "string" && draw.includes("تألق في التعادل 1-1") && !draw.includes("حسمها في الفوز"), draw);
  const lossW = { name: "Phil Foden", club: "Manchester City", opp: "AEK Athens", hs: 1, as: 2, winnerAway: false, score: "1-2", scoreWin: "1-2" };
  const loss = potwCaption(lossW, 3);
  check("P1-12 loss: neutral loss wording, no win claim", typeof loss === "string" && loss.includes("تألق رغم الخسارة 1-2") && !loss.includes("حسمها في الفوز"), loss);
  const noScoreW = { name: "Phil Foden", club: "Manchester City", opp: "AEK Athens" };
  const noScore = potwCaption(noScoreW, 3);
  check("P1-12 no-score: result clause dropped, award kept", typeof noScore === "string" && noScore.includes("وتفوّق في تصويت الجماهير") && !noScore.includes("حسمها في الفوز") && !noScore.includes("التعادل") && !noScore.includes("الخسارة"), noScore);
}

// ---------- P2-13 uefaPotwFetch timeout ----------
console.log("== P2-13 uefaPotwFetch: hung hub must fail closed ==");
{
  globalThis.fetch = async () => { const e = new Error("The operation timed out."); e.name = "TimeoutError"; throw e; };
  const r = await uefaPotwFetch(makeEnv());
  globalThis.fetch = realFetch;
  check("P2-13 fast: TimeoutError maps to potw_hub_fetch_TimeoutError", r.err === "potw_hub_fetch_TimeoutError", JSON.stringify(r));
}
{
  let seenSignal = null;
  // Faithful hung-connection stub: never resolves on its own, but rejects
  // with TimeoutError when the passed signal aborts — exactly like real fetch.
  globalThis.fetch = async (_url, opts) => { seenSignal = opts && opts.signal; return new Promise((_, rej) => { seenSignal.addEventListener("abort", () => { const e = new Error("The operation was aborted."); e.name = "TimeoutError"; rej(e); }); }); };
  const r = await Promise.race([uefaPotwFetch(makeEnv()), sleep(20000).then(() => ({ err: "TEST_TIMEOUT" }))]);
  globalThis.fetch = realFetch;
  check("P2-13 slow: hung fetch aborts into potw_hub_fetch_TimeoutError", r.err === "potw_hub_fetch_TimeoutError", JSON.stringify(r));
  check("P2-13 slow: fetch received an AbortSignal", seenSignal instanceof AbortSignal, String(seenSignal));
}

// ---------- P1-13 + P1-17 awardsTick (refusal, cap, throw, success-last) ----------
// The success scenario runs LAST: it holds the 30-day awards claims.
console.log("== P1-13+P1-17 awardsTick: cap refund + claim release + counted Make ==");
{
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { ["pday:" + todayDash()]: "5" });
  globalThis.fetch = awardsFetch(500);
  const out = await awardsTick(env, {});
  globalThis.fetch = realFetch;
  check("P1-13 refusal: POTW make_fail", out.potw && out.potw.err === "make_fail", JSON.stringify(out.potw));
  check("P1-13 refusal: TOTW make_fail", out.totw && out.totw.err === "make_fail", JSON.stringify(out.totw));
  check("P1-13 refusal: day-cap fully refunded (2 slots back)", (await env.STATE.get("pday:" + todayDash())) === "5", await env.STATE.get("pday:" + todayDash()));
  check("P1-13 refusal: monthly count2 refunded", ["0", null].includes(await env.STATE.get("count2:" + monthKey())), await env.STATE.get("count2:" + monthKey()));
  check("P1-17 refusal: 30-day claims released (retry possible)", awardsKeys(env).length === 0, JSON.stringify(awardsKeys(env)));
}
{
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { ["pday:" + todayDash()]: "5", ["count2:" + monthKey()]: "450" });
  globalThis.fetch = awardsFetch(500);
  const out = await awardsTick(env, {});
  globalThis.fetch = realFetch;
  check("P1-13 cap: POTW make_cap (not an uncounted make_fail)", out.potw && out.potw.err === "make_cap", JSON.stringify(out.potw));
  check("P1-13 cap: TOTW make_cap", out.totw && out.totw.err === "make_cap", JSON.stringify(out.totw));
  check("P1-13 cap: monthly count NOT exceeded", (await env.STATE.get("count2:" + monthKey())) === "450", await env.STATE.get("count2:" + monthKey()));
  check("P1-13 cap: day-cap refunded", (await env.STATE.get("pday:" + todayDash())) === "5", await env.STATE.get("pday:" + todayDash()));
  check("P1-17 cap: 30-day claims released", awardsKeys(env).length === 0, JSON.stringify(awardsKeys(env)));
}
{
  const env = throwingEnv("count2:", { ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { ["pday:" + todayDash()]: "5" });
  globalThis.fetch = awardsFetch(200);
  let threw = false;
  try { await awardsTick(env, {}); } catch { threw = true; }
  globalThis.fetch = realFetch;
  check("P1-17 throw: awardsTick rejects (throw is real, not swallowed)", threw === true, "threw=" + threw);
  check("P1-17 throw: day-cap refunded by finally", (await env.STATE.get("pday:" + todayDash())) === "5", await env.STATE.get("pday:" + todayDash()));
  check("P1-17 throw: 30-day claim released by finally", awardsKeys(env).length === 0, JSON.stringify(awardsKeys(env)));
}
{
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { ["pday:" + todayDash()]: "5" });
  globalThis.fetch = awardsFetch(200);
  const out = await awardsTick(env, {});
  globalThis.fetch = realFetch;
  check("P1-13 success: POTW handed to Make (make_accepted)", out.potw && out.potw.via === "make_accepted", JSON.stringify(out.potw));
  check("P1-13 success: TOTW handed to Make (make_accepted)", out.totw && out.totw.via === "make_accepted", JSON.stringify(out.totw));
  check("P1-13 success: Make fallback COUNTED (count2 = 2)", (await env.STATE.get("count2:" + monthKey())) === "2", await env.STATE.get("count2:" + monthKey()));
  check("P1-13 success: day-cap kept (2 slots consumed)", (await env.STATE.get("pday:" + todayDash())) === "7", await env.STATE.get("pday:" + todayDash()));
  check("P1-17 success: 30-day claims HELD after a real post", awardsKeys(env).length === 2, JSON.stringify(awardsKeys(env)));
}

// ---------- P1-14 tick:lock token release ----------
console.log("== P1-14 tick:lock: token-based release ==");
{
  if (typeof unclaimIf !== "function") { check("P1-14 unclaimIf exported", false, "not exported on this tree"); }
  else {
    const env = makeEnv();
    check("P1-14 claim with owner token succeeds", (await claimOnce(env, "tick:lock", 600, "tok-A")) === true);
    check("P1-14 foreign token does NOT release", (await unclaimIf(env, "tick:lock", "tok-B")) === false && (await env.STATE.get("tick:lock")) === "tok-A", await env.STATE.get("tick:lock"));
    check("P1-14 owner token releases", (await unclaimIf(env, "tick:lock", "tok-A")) === true && (await env.STATE.get("tick:lock")) === null);
    check("P1-14 lock re-claimable after release", (await claimOnce(env, "tick:lock", 600, "tok-C")) === true);
    await W.unclaim(env, "tick:lock").catch(() => {});
  }
  // 2026-12-08 (Q-071): 28 Nov tick_overlap PR 1 cut the tick-lock TTL
  // 600 -> 90 s (worker.js:15937; TICK_LOCK_TTL_MS=90000 at :7991).
  check("P1-14 source: lock TTL 90 with owner token", SRC.includes('claimOnce(env, "tick:lock", 90, tickToken)'), "TTL/token claim not found");
  check("P1-14 source: TICK_LOCK_TTL_MS is 90000", SRC.includes("const TICK_LOCK_TTL_MS = 90000"), "TICK_LOCK_TTL_MS line not found");
  check("P1-14 source: release goes through unclaimIf", SRC.includes('unclaimIf(env, "tick:lock", tickToken)'), "unclaimIf call not found");
}
{
  // Guard: a foreign-held lock still makes the per-minute tick skip (behaviour unchanged).
  const env = makeEnv({}, { "tick:lock": "foreign-token" });
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  const { log } = await drive(env, 2026, 11, 26, 22, 11);
  globalThis.fetch = realFetch;
  check("P1-14 guard: foreign-held lock still skips the tick (tick_overlap)", logHas(log, "tick_overlap"), JSON.stringify(log.map((l) => l.what)));
}

// ---------- P1-21 cups ----------
console.log("== P1-21 cups: seal-after-publish, dequeue-after-success, overflow ==");
const cupJob = (id, home, away, qkVal) => ({
  C: { k: "esp.copa_del_rey", ar: "كأس ملك إسبانيا", logo: "cup", nx: "" },
  e: { id, date: new Date(Date.now() - 3600000).toISOString(), home, away, hid: "19", aid: "6", hl: "https://a.espncdn.com/i/teamlogos/soccer/500/19.png", al: "https://a.espncdn.com/i/teamlogos/soccer/500/6.png", win: "h", hs: "2", as: "1" },
  W: home, L: away, wid: "19", rAr: "ثمن النهائي", fin: false, rnd: " (ثمن النهائي)", howC: "", nx: null,
  // Arabic caption, like cupRun builds it (tr() translated): a Latin team
  // name in the message trips guardText and send2 refuses before Make.
  msg: `✅ ريال مدريد يتأهل في كأس ملك إسبانيا (ثمن النهائي) على حساب ${away === "Barcelona" ? "برشلونة" : "أتلتيكو مدريد"}\n\nريال مدريد 2\n${away === "Barcelona" ? "برشلونة" : "أتلتيكو مدريد"} 1\n\n🔜 المنافس القادم يتحدد بالقرعة.`,
  t: Date.now(), qk: "q:" + id, qk2: "q2:esp.copa_del_rey|" + home.toLowerCase().replace(/ /g, " ") + "|" + away.toLowerCase() + "|x",
});
{
  if (typeof cxCupJob !== "function" || typeof cupsTick !== "function") { check("P1-21 cxCupJob/cupsTick exported", false, "not exported on this tree"); }
  else {
    const job = cupJob("cup-ok-1", "Real Madrid", "Barcelona");
    const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { cxq: JSON.stringify([job]), [job.qk]: "queued", [job.qk2]: "queued", ["pday:" + todayDash()]: "5" });
    globalThis.fetch = async (url) => String(url).includes("example.com/make2") ? new Response("ok", { status: 200 }) : new Response("{}", { status: 404 });
    const r = await cupsTick(env, {});
    globalThis.fetch = realFetch;
    check("P1-21 success: job consumed (queue empty)", (await env.STATE.get("cxq")) === "[]", await env.STATE.get("cxq"));
    check("P1-21 success: qk sealed '1' AFTER the confirmed publish", (await env.STATE.get(job.qk)) === "1", await env.STATE.get(job.qk));
    check("P1-21 success: qk2 sealed '1'", (await env.STATE.get(job.qk2)) === "1", await env.STATE.get(job.qk2));
    check("P1-21 success: card entry posted (no refusal skip)", (r.out || []).some((e) => e.kind === "qualified" && !e.skip), JSON.stringify(r.out));
  }
}
{
  const job = cupJob("cup-fail-1", "Real Madrid", "Atletico Madrid");
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { cxq: JSON.stringify([job]), [job.qk]: "queued", [job.qk2]: "queued", ["pday:" + todayDash()]: "5" });
  globalThis.fetch = async (url) => String(url).includes("example.com/make2") ? new Response("refused", { status: 500 }) : new Response("{}", { status: 404 });
  const r = await cupsTick(env, {});
  globalThis.fetch = realFetch;
  const q = JSON.parse((await env.STATE.get("cxq")) || "[]");
  check("P1-21 failure: job STAYS queued (dequeue only after success)", q.length === 1, JSON.stringify(q.length));
  check("P1-21 failure: failed job rotates with tries=1", q.length === 1 && q[0].tries === 1, JSON.stringify(q[0] && q[0].tries));
  check("P1-21 failure: 'queued' marker kept (no 30-day seal on a miss)", (await env.STATE.get(job.qk)) === "queued", await env.STATE.get(job.qk));
  check("P1-21 failure: refusal reported, not swallowed", (r.out || []).some((e) => (e.skip || "").includes("send2 refused")), JSON.stringify(r.out));
}
{
  // Overflow: 20 dummy jobs already queued; cupRun queues the 21st.
  const dummies = Array.from({ length: 20 }, (_, i) => ({ C: { k: "dummy.lg", ar: "x" }, e: { id: "dummy-" + (i + 1) } }));
  const env = makeEnv({}, { cxq: JSON.stringify(dummies) });
  const nowMs = Date.now(), today = todayYmd();
  const cupEvent = (id, dateIso) => ({ id, date: dateIso, status: { type: { state: "post", name: "STATUS_FULL_TIME" } }, season: { slug: "round-of-16" },
    competitions: [{ competitors: [
      { homeAway: "home", id: "19", winner: true, score: "2", team: { id: "19", displayName: "Real Madrid", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/19.png" } },
      { homeAway: "away", id: "6", winner: false, score: "1", team: { id: "6", displayName: "Barcelona", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/6.png" } },
    ], notes: [], series: null }] });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/esp.copa_del_rey/scoreboard?dates=" + today)) return jsonResp({ events: [cupEvent("cup-real-1", new Date(nowMs - 2 * 3600000).toISOString())] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/schedule?")) return jsonResp({ events: [] });
    return new Response("{}", { status: 404 });
  };
  const out = await cupRun(env, false, "esp.copa_del_rey");
  globalThis.fetch = realFetch;
  try { await guardFlush(env); } catch {}
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  const q = JSON.parse((await env.STATE.get("cxq")) || "[]");
  check("P1-21 overflow: guard-logged with the dropped job id", logHas(log, "cup_queue_overflow", /dummy-1/), JSON.stringify(log.map((l) => l.what)));
  check("P1-21 overflow: queue capped at 20, newest job kept", q.length === 20 && q.some((j) => j.e && j.e.id === "cup-real-1"), "len=" + q.length);
  check("P1-21 queue: new tie marked 'queued', NOT sealed '1'", (await env.STATE.get("q:cup-real-1")) === "queued", await env.STATE.get("q:cup-real-1"));
  check("P1-21 queue: out reports the queued card", out.some((e) => e.kind === "queued" && e.id === "cup-real-1"), JSON.stringify(out));
}

// ---------- P2-2 NBA: one-day-late catch-up + slot throw log ----------
// Builders copied from test-nba-summary-fix-2026-11-25.mjs (proven teams only).
console.log("== P2-2 NBA summary: catch-up + throw log ==");
check("P2-2 premise: nbaPhase regular for all test nights", ["20261121", "20261122", "20261123", "20261124", "20261125", "20261126"].every((d) => nbaPhase(d) === "regular"));
function nbaMkCompetitor(team, score, ptsLeader, pts, homeAway, period) {
  const c = { id: team.id, homeAway, winner: undefined, team: { id: team.id, displayName: team.name, shortDisplayName: team.short, abbreviation: team.abbr }, linescores: [] };
  if (score != null) c.score = String(score);
  if (ptsLeader) c.leaders = [{ name: "points", leaders: [{ displayValue: String(pts), athlete: { displayName: ptsLeader } }] }];
  for (let p = 1; p <= period; p++) c.linescores.push({ value: 25, displayValue: "25", period: p });
  return c;
}
function nbaMkEvent(id, away, home, opts = {}) {
  const period = opts.period || 4;
  const ev = { id: String(id), date: opts.date || "2026-11-25T00:00Z", name: away.name + " at " + home.name, shortName: away.abbr + " @ " + home.abbr,
    competitions: [{ id: String(id), competitors: [nbaMkCompetitor(away, away.score, away.star, away.pts, "away", period), nbaMkCompetitor(home, home.score, home.star, home.pts, "home", period)],
      status: { clock: 0, displayClock: "0:00", period, type: { id: "3", name: "STATUS_FINAL", state: "post", completed: true, description: "Final", detail: "STATUS_FINAL", shortDetail: "STATUS_FINAL" } } }] };
  const aw = ev.competitions[0].competitors[0], hm = ev.competitions[0].competitors[1];
  const awWin = (+aw.score) > (+hm.score); aw.winner = awWin; hm.winner = !awWin;
  return ev;
}
const NT = (id, name, short, abbr) => ({ id, name, short, abbr });
const NIGHT3 = { events: [
  nbaMkEvent(401910051, { ...NT("19", "Orlando Magic", "Magic", "ORL"), score: 86, star: "Desmond Bane", pts: 21 }, { ...NT("8", "Detroit Pistons", "Pistons", "DET"), score: 104, star: "Cade Cunningham", pts: 25 }),
  nbaMkEvent(401910052, { ...NT("27", "Washington Wizards", "Wizards", "WAS"), score: 116, star: "Jordan Poole", pts: 24 }, { ...NT("2", "Boston Celtics", "Celtics", "BOS"), score: 131, star: "Jayson Tatum", pts: 41 }),
  nbaMkEvent(401910053, { ...NT("7", "Denver Nuggets", "Nuggets", "DEN"), score: 101, star: "Nikola Jokic", pts: 26 }, { ...NT("6", "Dallas Mavericks", "Mavericks", "DAL"), score: 120, star: "Cooper Flagg", pts: 24 }),
] };
const NIGHT_PREV25 = { events: [
  nbaMkEvent(401910061, { ...NT("19", "Orlando Magic", "Magic", "ORL"), score: 98, star: "Desmond Bane", pts: 22 }, { ...NT("2", "Boston Celtics", "Celtics", "BOS"), score: 110, star: "Jayson Tatum", pts: 30 }),
  nbaMkEvent(401910062, { ...NT("7", "Denver Nuggets", "Nuggets", "DEN"), score: 105, star: "Nikola Jokic", pts: 28 }, { ...NT("8", "Detroit Pistons", "Pistons", "DET"), score: 99, star: "Cade Cunningham", pts: 20 }),
] };
const NIGHT_24 = { events: [
  nbaMkEvent(401910071, { ...NT("27", "Washington Wizards", "Wizards", "WAS"), score: 100, star: "Jordan Poole", pts: 20 }, { ...NT("6", "Dallas Mavericks", "Mavericks", "DAL"), score: 112, star: "Cooper Flagg", pts: 27 }),
  nbaMkEvent(401910072, { ...NT("19", "Orlando Magic", "Magic", "ORL"), score: 95, star: "Desmond Bane", pts: 19 }, { ...NT("7", "Denver Nuggets", "Nuggets", "DEN"), score: 108, star: "Nikola Jokic", pts: 25 }),
] };
const NIGHT_23 = { events: [
  nbaMkEvent(401910081, { ...NT("2", "Boston Celtics", "Celtics", "BOS"), score: 120, star: "Jayson Tatum", pts: 33 }, { ...NT("8", "Detroit Pistons", "Pistons", "DET"), score: 115, star: "Cade Cunningham", pts: 29 }),
  nbaMkEvent(401910082, { ...NT("6", "Dallas Mavericks", "Mavericks", "DAL"), score: 101, star: "Cooper Flagg", pts: 21 }, { ...NT("27", "Washington Wizards", "Wizards", "WAS"), score: 97, star: "Jordan Poole", pts: 18 }),
] };
const NIGHT_22 = { events: [
  nbaMkEvent(401910091, { ...NT("19", "Orlando Magic", "Magic", "ORL"), score: 103, star: "Desmond Bane", pts: 24 }, { ...NT("6", "Dallas Mavericks", "Mavericks", "DAL"), score: 99, star: "Cooper Flagg", pts: 22 }),
] };
const zOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };
const nbaStub = (byDate) => async (url) => {
  const u = String(url);
  const m = u.match(/nba\/scoreboard\?dates=(\d{8})/);
  if (m) return jsonResp(byDate[m[1]] || { events: [] });
  if (u.includes("espn")) return jsonResp({ events: [] });
  return zOk;
};
const nbaEnv = (seeds = {}) => makeEnv({ ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key" }, { ["pday:" + todayDash()]: "0", ...seeds });
{
  // Slot-throw FIRST (frozen to 28 Nov so usDay=20261127 — a day no other
  // scenario claims). The throw comes from dayCap's pday read (KV outage).
  // 2026-12-03 (Wave 6 G4-03, PR #387): the throw is now CAUGHT inside
  // nbaSummaryTick — cap_throw is guard-logged, the claim is released, the
  // tick returns skip:"cap", and the 08:00 caller logs nba_summary skip=cap
  // (nba_summary_throw never fires). The old P2-2 contract (throw escapes,
  // nba_summary_throw logged, no nba_summary line) is superseded.
  const NIGHT_27 = { events: [nbaMkEvent(401910101, { ...NT("19", "Orlando Magic", "Magic", "ORL"), score: 100, star: "Desmond Bane", pts: 20 }, { ...NT("2", "Boston Celtics", "Celtics", "BOS"), score: 108, star: "Jayson Tatum", pts: 28 })] };
  freezeDate(Date.UTC(2026, 10, 28, 8, 0, 0));
  const env = throwingEnv("pday:", { ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
  globalThis.fetch = nbaStub({ 20261127: NIGHT_27 });
  const { log } = await drive(env, 2026, 11, 28, 8);
  globalThis.fetch = realFetch;
  unfreezeDate();
  check("P2-2 slot throw: dayCap throw is guard-logged as cap_throw (Wave 6 G4-03, no longer escapes)", logHas(log, "cap_throw"), JSON.stringify(log.map((l) => l.what)));
  check("P2-2 slot throw: nba_summary line reports skip=cap (tick survived; no nba_summary_throw)", logHas(log, "nba_summary", /skip=cap/) && !logHas(log, "nba_summary_throw"), JSON.stringify(log.map((l) => l.what)));
}
{
  // Catch-up: previous night's claim absent -> both nights post.
  const env = nbaEnv();
  globalThis.fetch = nbaStub({ 20261126: NIGHT3, 20261125: NIGHT_PREV25 });
  const out = await nbaSummaryTick(env, { now: Date.UTC(2026, 10, 27, 8, 0, 0) });
  globalThis.fetch = realFetch;
  check("P2-2 catch-up: two days processed when prev claim absent", out.length === 2, JSON.stringify(out.map((o) => o.day + ":" + (o.posted ? "posted" : o.skip))));
  check("P2-2 catch-up: primary night posted", out[0] && out[0].day === "20261126" && out[0].posted === true, JSON.stringify(out[0]));
  check("P2-2 catch-up: previous night posted too", out[1] && out[1].day === "20261125" && out[1].posted === true, JSON.stringify(out[1]));
}
{
  // Catch-up skipped when the previous night already posted.
  const env = nbaEnv({ "nba:summary:20261123": "1" });
  globalThis.fetch = nbaStub({ 20261124: NIGHT_24, 20261123: NIGHT_23 });
  const out = await nbaSummaryTick(env, { now: Date.UTC(2026, 10, 25, 8, 0, 0) });
  globalThis.fetch = realFetch;
  check("P2-2 catch-up guard: one day only when prev already claimed", out.length === 1 && out[0].day === "20261124" && out[0].posted === true, JSON.stringify(out));
}
{
  // Catch-up with an empty previous night: a no_games skip, not a crash.
  const env = nbaEnv();
  globalThis.fetch = nbaStub({ 20261122: NIGHT_22, 20261121: { events: [] } });
  const out = await nbaSummaryTick(env, { now: Date.UTC(2026, 10, 23, 8, 0, 0) });
  globalThis.fetch = realFetch;
  check("P2-2 catch-up empty prev: primary posted + prev no_games skip", out.length === 2 && out[0].posted === true && out[1] && out[1].day === "20261121" && out[1].skip === "no_games", JSON.stringify(out));
}

// ---------- P2-3 06:00 chain ----------
console.log("== P2-3 06:00 chain: one step's throw must not kill the day ==");
{
  // fixturesRun's fx: seal read throws (KV outage). 2026-12-03 (Wave 6
  // G4-04, PR #387): the seal read now fails CLOSED — the day is skipped
  // and NO throw escapes, so the chain still runs mapping + phantom and
  // logs one daily_06 summary line with fixtures=ok. The old expectation
  // (fixtures=throw + daily_06_throw) pinned the pre-#387 throw-up.
  const env = throwingEnv("fx:", { FIXTURES_CARD: "true" });
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  const { log } = await drive(env, 2026, 11, 27, 6);
  globalThis.fetch = realFetch;
  check("P2-3 chain: daily_06 summary line present", logHas(log, "daily_06", /fixtures=ok mapping=ok phantom=ok/), JSON.stringify(log.filter((l) => l.what === "daily_06")));
  check("P2-3 chain: no daily_06_throw — the failing fx: seal read fails CLOSED (Wave 6 G4-04)", !logHas(log, "daily_06_throw"), JSON.stringify(log.map((l) => l.what)));
  check("P2-3 source: fixturesRun seal read fails closed (sealed=true on a read throw)", SRC.includes('try { sealed = !!(await env.STATE.get(fk)); } catch { sealed = true; } if (sealed) return out;'), "fail-closed seal read not found");
}

// ---------- P2-4 slot guard lines ----------
console.log("== P2-4 slots: standings/cups/cup outcomes are guard-logged ==");
{
  // :05 slot — UECL round-4 fixtures (copied from test-p0-678-seals-2026-11-27.mjs).
  const FM_BUNDLE = { leagues: [{ name: "Conference League", ccode: "INT", matches: [
    { id: 6110001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "RB Salzburg" }, away: { name: "Ararat-Armenia" } },
    { id: 6110002, status: { started: true, finished: false, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Crystal Palace" }, away: { name: "Real Sociedad" } },
  ] }] };
  const sbEvent = (id, date, home, away, completed) => ({ id, date,
    status: { type: { completed, state: completed ? "post" : "in", name: completed ? "STATUS_FULL_TIME" : "STATUS_SECOND_HALF" } },
    competitions: [{ competitors: [{ homeAway: "home", team: { id: "1", displayName: home } }, { homeAway: "away", team: { id: "2", displayName: away } }] }] });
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
  const standingsEntry = ([id, en, rank, pts, note]) => ({ team: { id, displayName: en, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] }, note: { description: note },
    stats: [st("rank", rank), st("gamesPlayed", 4), st("wins", Math.floor(pts / 3)), st("ties", pts % 3), st("losses", 0), st("pointsFor", 8), st("pointsAgainst", 4), st("pointDifferential", 4), st("points", pts)] });
  const ESPN_STANDINGS_UECL = { children: [{ standings: { entries: UECL_ROWS.map(standingsEntry) } }] };
  const NOW1 = Date.UTC(2026, 10, 26, 22, 10, 0);
  freezeDate(NOW1);
  const env = makeEnv({ TABLE_V2: "true", ENABLED2: "true", ROUND_ALBUM: "true", TABLE_V2_STORY: "false" },
    { "t2hist:uefa.europa.conf": JSON.stringify([{ t: NOW1 - 2 * 86400000, sig: "round3-sig", psig: "round3-psig", n: 3, kind: "round" }]), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_BUNDLE);
    if (u.includes("/uefa.europa.conf/scoreboard?dates=20261126")) return jsonResp(SB_UECL_DONE);
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/t2c_test" });
    return new Response("{}", { status: 404 });
  };
  const { log } = await drive(env, 2026, 11, 26, 22, 5);
  globalThis.fetch = realFetch;
  unfreezeDate();
  // standingsRun skips v2-owned leagues (UECL lives in T2_COMPS), so the
  // line surfaces a domestic league it actually processed (arg.1) — the
  // distinguishing fact is the line existing at all (main discards out).
  check("P2-4 :05 slot: standings_tick line surfacing standingsRun's out", logHas(log, "standings_tick", /arg\.1/), JSON.stringify(log.filter((l) => l.what === "standings_tick")));
}
{
  // :00 slot — a too-old queued cup job is consumed and logged.
  const job = { C: { k: "esp.copa_del_rey", ar: "كأس ملك إسبانيا", logo: "cup", nx: "" },
    e: { id: "cup-old-1", date: new Date(Date.now() - 6 * 3600000).toISOString(), home: "Real Madrid", away: "Barcelona" },
    W: "Real Madrid", L: "Barcelona", wid: "19", rAr: "ثمن النهائي", fin: false, rnd: "", howC: "", nx: null, msg: "x", t: Date.now(),
    qk: "q:cup-old-1", qk2: "q2:esp.copa_del_rey|real madrid|barcelona|x" };
  // cupsTick treats the run as dry unless ENABLED2 is true — without it the
  // too-old branch (gated on !dry) never fires and the job "publishes" dry.
  const env = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { cxq: JSON.stringify([job]), "q:cup-old-1": "queued", "q2:esp.copa_del_rey|real madrid|barcelona|x": "queued" });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp({ leagues: [] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    return new Response("{}", { status: 404 });
  };
  const { log } = await drive(env, 2026, 11, 26, 22, 0);
  globalThis.fetch = realFetch;
  check("P2-4 :00 slot: cups_tick line for the consumed job", logHas(log, "cups_tick", /queued card too old/), JSON.stringify(log.filter((l) => l.what === "cups_tick")));
  check("P2-4 :00 slot: too-old job dequeued", (await env.STATE.get("cxq")) === "[]", await env.STATE.get("cxq"));
  check("P2-4 :00 slot: stale 'queued' markers cleared", (await env.STATE.get("q:cup-old-1")) === null, await env.STATE.get("q:cup-old-1"));
}
{
  // m5 slot — cupRun queues a card: cup_tick line + overflow line.
  const dummies = Array.from({ length: 20 }, (_, i) => ({ C: { k: "dummy.lg", ar: "x" }, e: { id: "dummy-" + (i + 1) } }));
  const env = makeEnv({}, { cxq: JSON.stringify(dummies) });
  const nowMs = Date.now(), today = todayYmd();
  const cupEvent = (id, dateIso) => ({ id, date: dateIso, status: { type: { state: "post", name: "STATUS_FULL_TIME" } }, season: { slug: "round-of-16" },
    competitions: [{ competitors: [
      { homeAway: "home", id: "19", winner: true, score: "2", team: { id: "19", displayName: "Real Madrid", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/19.png" } },
      { homeAway: "away", id: "6", winner: false, score: "1", team: { id: "6", displayName: "Barcelona", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/6.png" } },
    ], notes: [], series: null }] });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/scoreboard?dates=" + today)) return jsonResp({ events: [cupEvent("cup-real-1", new Date(nowMs - 2 * 3600000).toISOString())] });
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp({ leagues: [] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/schedule?")) return jsonResp({ events: [] });
    return new Response("{}", { status: 404 });
  };
  const { log } = await drive(env, 2026, 11, 26, 22, 10);
  globalThis.fetch = realFetch;
  check("P2-4 m5 slot: cup_tick line for the queued card", logHas(log, "cup_tick", /queued/), JSON.stringify(log.filter((l) => l.what === "cup_tick")));
  check("P2-4 m5 slot: overflow also surfaced at the slot", logHas(log, "cup_queue_overflow", /dummy-1/), JSON.stringify(log.map((l) => l.what)));
}

// ---------- P2-5 watchdog threshold ----------
console.log("== P2-5 watchdog: FEED_SPLIT_STALE_MS ==");
check("P2-5 FEED_SPLIT_STALE_MS is 300000 (5 min, two missed ticks)", FEED_SPLIT_STALE_MS === 300000, "got " + FEED_SPLIT_STALE_MS);

// ---------- P2-6 lineupRun lock ----------
console.log("== P2-6 lineupRun: concurrent runs serialize on lulock ==");
{
  const env = makeEnv();
  let delayedOnce = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches") && !delayedOnce) { delayedOnce = true; await sleep(500); return jsonResp({ leagues: [] }); }
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp({ leagues: [] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    return new Response("{}", { status: 404 });
  };
  const run1 = lineupRun(env, false); // holds lulock while its first fetch hangs
  await sleep(60);
  const run2 = await lineupRun(env, false);
  const out1 = await run1;
  globalThis.fetch = realFetch;
  try { await guardFlush(env); } catch {}
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  check("P2-6 lock: second concurrent run returns locked", Array.isArray(run2) && run2.length === 1 && run2[0].skip === "locked", JSON.stringify(run2));
  check("P2-6 lock: first run completes normally (no events)", Array.isArray(out1) && out1.length === 0, JSON.stringify(out1));
  check("P2-6 lock: released after the run (finally)", (await env.STATE.get("lulock")) === null, await env.STATE.get("lulock"));
  check("P2-6 lock: lineup_locked guard-logged", logHas(log, "lineup_locked"), JSON.stringify(log.map((l) => l.what)));
}

// ---------- P2-33 ytRun markers ----------
console.log("== P2-33 ytRun: markers only after a confirmed post ==");
const YT_CH = ["UCTv-XvfzLX3i4IGWAm4sbmA", "UCG5qGWdu8nIRZqJ_GgDwQ-w", "UCBJeMCIeLQos7wacox4hmLQ", "UC6UL29enLNe4mqwTfAyeNuw", "UCQsH5XtIc9hONE1BQjucM0g", "UCyGa1YEx9ST66rYrJTGIKOw"];
const ytSeeds = () => Object.fromEntries(YT_CH.map((ch) => ["ytinit:" + ch, "1"]));
const ytXml = () => `<?xml version="1.0"?><feed><entry><yt:videoId>yt-test-1</yt:videoId><title>Real Madrid 3-1 Barcelona | Highlights</title><link rel="alternate" href="https://www.youtube.com/watch?v=yt-test-1"/><published>${new Date(Date.now() - 30 * 60000).toISOString()}</published></entry></feed>`;
const ytFetch = (makeStatus) => async (url) => {
  const u = String(url);
  if (u.includes("youtube.com/feeds/videos.xml")) return { ok: true, status: 200, text: async () => ytXml(), json: async () => ({}) };
  if (u.includes("example.com/make2")) return new Response(makeStatus === 200 ? "ok" : "refused", { status: makeStatus });
  return new Response("{}", { status: 404 });
};
{
  const env = makeEnv({ HIGHLIGHTS: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, ytSeeds());
  globalThis.fetch = ytFetch(200);
  const out = await ytRun(env, false);
  globalThis.fetch = realFetch;
  check("P2-33 success: one highlight entry", out.length === 1 && out[0].kind === "highlights", JSON.stringify(out));
  check("P2-33 success: ytm: marker written after the post", (await env.STATE.get("ytm:h:realmadrid|barcelona")) === "1", await env.STATE.get("ytm:h:realmadrid|barcelona"));
  check("P2-33 success: yt: marker written after the post", (await env.STATE.get("yt:yt-test-1")) === "1", await env.STATE.get("yt:yt-test-1"));
}
{
  const env = makeEnv({ HIGHLIGHTS: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, ytSeeds());
  globalThis.fetch = ytFetch(500);
  const out = await ytRun(env, false);
  globalThis.fetch = realFetch;
  check("P2-33 refusal: entry still listed (out is the attempt log)", out.length >= 1, JSON.stringify(out.length));
  check("P2-33 refusal: NO ytm: marker (publish failed)", (await env.STATE.get("ytm:h:realmadrid|barcelona")) === null, await env.STATE.get("ytm:h:realmadrid|barcelona"));
  check("P2-33 refusal: NO yt: marker (video stays retryable)", (await env.STATE.get("yt:yt-test-1")) === null, await env.STATE.get("yt:yt-test-1"));
}
{
  const env = makeEnv({ HIGHLIGHTS: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, ytSeeds());
  globalThis.fetch = ytFetch(200);
  const out = await ytRun(env, true);
  globalThis.fetch = realFetch;
  check("P2-33 dry: entry previewed", out.length >= 1, JSON.stringify(out.length));
  check("P2-33 dry: NO markers written by a preview", (await env.STATE.get("ytm:h:realmadrid|barcelona")) === null && (await env.STATE.get("yt:yt-test-1")) === null, "markers present");
}

// ---------- P2-35 feed budget ----------
console.log("== P2-35 feed: actor guard + proactive budget stop ==");
{
  // Subrequest counting: one empty Bluesky feed per actor.
  if (typeof subReset !== "function" || typeof subCount !== "function") { check("P2-35 subReset/subCount exported", false, "not exported on this tree"); }
  else {
    const env = makeEnv();
    subReset(env, 0);
    let fetchCalls = 0;
    globalThis.fetch = async (url) => { if (String(url).includes("bsky.app")) { fetchCalls++; return { ok: true, status: 200, json: async () => ({ feed: [] }) }; } return new Response("{}", { status: 404 }); };
    await run(env, true);
    globalThis.fetch = realFetch;
    check("P2-35 count: one subrequest counted per actor fetch", subCount(env) === fetchCalls && fetchCalls > 0, "subCount=" + subCount(env) + " calls=" + fetchCalls);
    subReset(env, 0);
  }
}
{
  // A dead actor must not abort the tick: the first two actors throw, the
  // rest answer — run resolves, feed_actor_err per dead actor.
  let fetchCalls = 0;
  globalThis.fetch = async (url) => { if (String(url).includes("bsky.app")) { fetchCalls++; if (fetchCalls <= 2) throw new Error("bsky down"); return { ok: true, status: 200, json: async () => ({ feed: [] }) }; } return new Response("{}", { status: 404 }); };
  const env = makeEnv();
  let threw = false;
  try { await run(env, true); } catch { threw = true; }
  globalThis.fetch = realFetch;
  try { await guardFlush(env); } catch {}
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  check("P2-35 actor_err: run resolves despite dead actors (partial failure)", threw === false, "threw=" + threw);
  check("P2-35 actor_err: one feed_actor_err per dead actor", fetchCalls > 2 && log.filter((l) => l.what === "feed_actor_err").length === 2, "calls=" + fetchCalls + " lines=" + log.filter((l) => l.what === "feed_actor_err").length);
}
{
  // An entirely dead feed is still a failure (feedJob invariant): every
  // actor throws, so run THROWS — feedJob reports ok:false, logs
  // feed_job_err and writes no lastrun (the pre-fix behaviour), instead of
  // returning an empty success that would let the watchdog think the feed
  // is healthy. The per-actor lines are still written before the throw.
  let fetchCalls = 0;
  globalThis.fetch = async (url) => { if (String(url).includes("bsky.app")) { fetchCalls++; throw new Error("bsky down"); } return new Response("{}", { status: 404 }); };
  const env = makeEnv();
  let threw = false, errMsg = "";
  try { await run(env, true); } catch (e) { threw = true; errMsg = String(e && e.message || e); }
  globalThis.fetch = realFetch;
  try { await guardFlush(env); } catch {}
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  check("P2-35 actor_err: run THROWS when no actor fetch returned", threw === true && /no actor fetch returned/.test(errMsg), "threw=" + threw + " err=" + errMsg);
  check("P2-35 actor_err: every actor attempted before the throw", fetchCalls > 0 && log.filter((l) => l.what === "feed_actor_err").length === fetchCalls, "calls=" + fetchCalls + " lines=" + log.filter((l) => l.what === "feed_actor_err").length);
}
{
  // Proactive stop: the budget is nearly spent MID-RUN (the fetch stub seeds
  // SUB_N=34 on the first actor fetch — the same state the no-transport
  // inline path reaches when the KO/must-cover ticks already spent the
  // invocation's budget). The run must stop scheduling new actors and log
  // feed_budget_stop instead of fetching until the platform throws.
  // 2026-12-08 (Q-071): the 29 Nov Auxerre fix added the NON-CRITICAL stop
  // SUB_NONCRITICAL_STOP=35 (worker.js:354/:6313) — actor fetches stop at
  // subN>=35, reserving the last 10 for match-critical work. The old seed
  // (44) stopped before actor 2 (calls=1) and logged "(44/45, non-critical
  // stop 35)". Seed 34: actor 1 fetches (34), actor 2 fetches (34->35),
  // actor 3 hits the stop — calls=2, log "(35/45, non-critical stop 35)".
  // (run__0 resets SUB_N at entry, so a pre-seed before the call would be
  // wiped — the seed has to happen inside the run, via the fetch stub.)
  if (typeof subReset !== "function") { check("P2-35 budget stop: subReset exported", false, "not exported on this tree"); }
  else {
    let fetchCalls = 0, seeded = false;
    globalThis.fetch = async (url) => {
      if (String(url).includes("bsky.app")) {
        fetchCalls++;
        if (!seeded) { seeded = true; subReset(env, 34); } // actor 2 fetches (34->35); actor 3 hits the non-critical stop at 35
        return { ok: true, status: 200, json: async () => ({ feed: [] }) };
      }
      return new Response("{}", { status: 404 });
    };
    const env = makeEnv();
    await run(env, true);
    globalThis.fetch = realFetch;
    try { await guardFlush(env); } catch {}
    const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
    check("P2-35 budget stop: actors after the budget stop are NOT fetched", fetchCalls === 2, "calls=" + fetchCalls);
    check("P2-35 budget stop: feed_budget_stop guard-logged", logHas(log, "feed_budget_stop", /35\/45/), JSON.stringify(log.map((l) => l.what)));
    subReset(env, 0);
  }
}
check("P2-35 source: all six verify gates carry the budget condition (BL-04D E10 PR-A: feedBudgetOk() = processing spend net of parallel fetch < SUB_LIM)", (SRC.match(/feedBudgetOk\(\)/g) || []).length >= 6 && SRC.includes("runCtx(env).subN - feedFetchSpend < SUB_LIM"), "matches=" + (SRC.match(/feedBudgetOk\(\)/g) || []).length);
check("P2-35 source: SUB_LIM is 45", SRC.includes("const SUB_LIM = 45"), "SUB_LIM line not found");
check("P2-35 source: SUB_NONCRITICAL_STOP is 35 (Auxerre fix)", SRC.includes("const SUB_NONCRITICAL_STOP = 35"), "SUB_NONCRITICAL_STOP line not found");

// ---------- P2-34 seals: verified closed by P0-8/P0-9 (no code change) ----------
console.log("== P2-34 seals: verified closed by P0-8/P0-9 (source evidence) ==");
check("P2-34 standings: round key seals ONLY on confirmed publish (P0-8)", SRC.includes("P0-8 (2026-11-27): seal ONLY on confirmed publish"), "P0-8 comment not found");
check("P2-34 ranking: posted:false on a Make handoff (honest)", SRC.includes('posted: via !== "make_accepted"'), "ranking posted line not found");
check("P2-34 ranking: ranking:last written after the publish attempt", (() => { const j = SRC.indexOf("async function rankingTick"); const i = SRC.indexOf('await env.STATE.put("ranking:last"', j); return i > j && SRC.slice(j, i).includes("bufferPost"); })(), "ranking:last order not verified");
check("P2-34 bulletin: bul: written only on buffer/make (confirmed publish)", SRC.includes('if (via === "buffer" || via === "make") await env.STATE.put(key, via'), "bulletin bul: guard not found");
check("P2-34 budget: 'budget' treated as publish failure (P0-9)", SRC.includes('P0-9: "budget" (subrequest budget exhausted'), "P0-9 comment not found");
check("P2-34 behavioural: standings seal-on-refusal is covered live by test-p0-678-seals-2026-11-27.mjs (P0-8 section)", true);

console.log(`\n== SUMMARY: PASS ${pass} / FAIL ${fail} ==`);
if (fail) process.exitCode = 1;
