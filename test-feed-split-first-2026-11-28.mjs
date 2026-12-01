// PR #6 (cards radical fix, 2026-11-28): feed split issued first + honest
// SUB_N accounting + census on feed_split_fail.
// (1) feedSplitStart issues the feed self-call FIRST (while the subrequest
//     budget is empty); feedSplitFinish awaits it at the chain end. The
//     16:15:42Z feed_split_fail fired 347 ms after feedSplitTick started
//     because the parent had already burned its budget on kickoff/mustCover.
// (2) SUB_N++ on the big uncounted fetch classes: ESPN scoreboard/summary
//     (verifyEspnGoal, espnPressMinute, espnFinalCheck, espnLiveCheck,
//     espnScorersFallback, espnStatsFor), the FotMob day bundle
//     (fmDayBundle), and xurlBig chunk uploads (per attempt).
// (3) feed_split_fail now logs subreq_used=N/45.
// Run: node test-feed-split-first-2026-11-28.mjs
import GOALBOT, * as W from "./worker.js";
import { feedSplitStart, feedSplitFinish, feedSplitTick, subReset, subCount, guardFlush, xurlBig, fmDayBundle, verifyEspnGoal, espnFinalCheck } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

function makeEnv(vars = {}, seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, KV_BUDGET: "false", STATE, _store: store };
}
async function readGuardLog(env) {
  try { await guardFlush(env); } catch {}
  return JSON.parse((await env.STATE.get("guard:log")) || "[]");
}

// == A. The feed self-call is issued before the chain's ESPN work ==
console.log("== A. feedSplitStart issues the call first ==");
{
  const order = [];
  const env = makeEnv({ QUOTA_KEY: "test-key", FEED_SELF: { fetch: async (req) => { order.push("feed-self:" + new URL(req.url).pathname + new URL(req.url).search); return jsonResp({ ok: true, posted: 0, ms: 5 }); } } });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("site.api.espn.com")) order.push("fetch:espn:" + u.slice(0, 80));
    else if (u.includes("fotmob.com")) order.push("fetch:fotmob");
    else order.push("fetch:other:" + u.slice(0, 60));
    return new Response("{}", { status: 404 });
  };
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  await GOALBOT.scheduled({ cron: "* * * * *", scheduledTime: Date.UTC(2026, 10, 28, 16, 1, 0) }, env, ctx0);
  await Promise.allSettled(pending);
  globalThis.fetch = realFetch;
  const log = await readGuardLog(env);
  const feedIdx = order.findIndex((x) => x.startsWith("feed-self:"));
  const espnIdx = order.findIndex((x) => x.startsWith("fetch:espn:"));
  check("feed self-call happened", feedIdx >= 0, JSON.stringify(order.slice(0, 8)));
  check("feed self-call issued before the first ESPN fetch", feedIdx >= 0 && espnIdx >= 0 && feedIdx < espnIdx, "feed=" + feedIdx + " espn=" + espnIdx);
  check("feed_split_ok logged", log.some((l) => l.what === "feed_split_ok"), JSON.stringify(log.map((l) => l.what)));
}

// == B. SUB_N counts the previously-uncounted classes ==
console.log("== B. SUB_N accounting ==");
{
  const env = makeEnv();
  globalThis.fetch = async (url) => {
    if (String(url).includes("fotmob.com")) return jsonResp({ leagues: [] });
    return new Response("{}", { status: 404 });
  };
  subReset(env, 0);
  await fmDayBundle(env, "20261128");
  check("fmDayBundle fetch counted", subCount(env) === 1, "subCount=" + subCount(env));
  globalThis.fetch = realFetch;
}
{
  const env = makeEnv();
  globalThis.fetch = async (url) => {
    if (String(url).includes("site.api.espn.com")) return jsonResp({ events: [] });
    return new Response("{}", { status: 404 });
  };
  subReset(env, 0);
  const r1 = await verifyEspnGoal(env, { league: "CAF Champions League", home: "Zamalek SC", away: "Club Africain" }, 5, "Zamalek SC", "Chico Banze");
  check("verifyEspnGoal miss fetches today + yesterday (2 counted)", subCount(env) === 2, "subCount=" + subCount(env) + " r=" + JSON.stringify(r1));
  const r2 = await verifyEspnGoal(env, { league: "CAF Champions League", home: "Zamalek SC", away: "Club Africain" }, 5, "Zamalek SC", "Chico Banze");
  check("verifyEspnGoal memo hit counts nothing more", subCount(env) === 2, "subCount=" + subCount(env));
  subReset(env, 0);
  const ok = await espnFinalCheck(env, { league: "CAF Champions League", home: "Zamalek SC", away: "Club Africain" }, 1, 0, "20261128");
  check("espnFinalCheck fetches both days (2 counted)", subCount(env) === 2 && ok === false, "subCount=" + subCount(env) + " ok=" + ok);
  globalThis.fetch = realFetch;
}
{ // 2026-12-01 g20-F04: today-hit control — the event sits on TODAY's board
  // only, so verifyEspnGoal confirms with NO yesterday scoreboard fetch
  // (yesterday is fetched only on a today-miss).
  const env = makeEnv();
  const fetched = [];
  const TODAY = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const ev = { id: "6113001", competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Zamalek SC" } },
    { homeAway: "away", team: { displayName: "Club Africain" } },
  ] }] };
  const det = [{ scoringPlay: true, clock: { displayValue: "5'" }, team: { displayName: "Zamalek SC" }, participants: [{ athlete: { displayName: "Chico Banze" } }] }];
  globalThis.fetch = async (url) => {
    const u = String(url); fetched.push(u);
    if (u.includes("/scoreboard?dates=" + TODAY)) return jsonResp({ events: [ev] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/summary?event=")) return jsonResp({ header: { competitions: [{ details: det }] } });
    return new Response("{}", { status: 404 });
  };
  subReset(env, 0);
  const r = await verifyEspnGoal(env, { league: "CAF Champions League", home: "Zamalek SC", away: "Club Africain" }, 5, "Zamalek SC", "Chico Banze");
  check("verifyEspnGoal today-hit confirms (no yesterday fetch)", r.v === "confirmed", "r=" + JSON.stringify(r));
  check("verifyEspnGoal today-hit fetched no yesterday scoreboard", !fetched.some((u) => u.includes("/scoreboard?dates=") && !u.includes("dates=" + TODAY)), JSON.stringify(fetched.filter((u) => u.includes("scoreboard"))));
  globalThis.fetch = realFetch;
}
{
  const LAYERS = Array.from({ length: 65 }, () => "l_text:" + "A".repeat(93));
  globalThis.fetch = async (u) => {
    if (String(u).includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/subn_test" });
    return new Response("{}", { status: 404 });
  };
  subReset(0);
  await xurlBig("lineups", LAYERS, "kahwa_emerald_lineups", "w_1080");
  check("xurlBig chunk upload counted", subCount() === 1, "subCount=" + subCount());
  globalThis.fetch = realFetch;
  subReset(0);
}

// == C. feed_split_fail carries the census; wrapper still works ==
console.log("== C. feed_split_fail census + wrapper ==");
{
  const env = makeEnv({ QUOTA_KEY: "test-key", FEED_SELF: { fetch: async () => jsonResp({ ok: true, posted: 3, ms: 12 }) } });
  const out = await feedSplitTick(env);
  check("feedSplitTick wrapper still returns split", out === "split", "out=" + out);
  const log = await readGuardLog(env);
  check("wrapper logs feed_split_ok", log.some((l) => l.what === "feed_split_ok"), JSON.stringify(log.map((l) => l.what)));
}
{
  const env = makeEnv({ QUOTA_KEY: "test-key" });
  subReset(env, 7);
  const started = { mode: "split", call: Promise.reject(new Error("Too many subrequests by single Worker invocation")), t0: Date.now() };
  const out = await feedSplitFinish(env, started);
  check("rejected split call -> skipped", out === "skipped", "out=" + out);
  const log = await readGuardLog(env);
  const line = log.find((l) => l.what === "feed_split_fail");
  check("feed_split_fail logs subreq_used=7/45", !!line && line.text.includes("subreq_used=7/45"), JSON.stringify(line));
  subReset(0);
}

console.log(`\nfeed-split-first-2026-11-28: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
