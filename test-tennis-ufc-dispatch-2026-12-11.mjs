// test-tennis-ufc-dispatch-2026-12-11.mjs — dedicated 5th-minute sports
// dispatch (tennis/UFC ~50h silence fix, 11 Dec 2026).
// Root cause proven: per-minute chain never starts on a 5th minute
// (0/551), chain-internal minute%5 gate only evaluated off-minute, rare
// boundary crossers killed by budget reserve. Fix: scheduled() dispatches
// via FEED_SELF to QUOTA_KEY-gated ?job=sports (fresh budget, no tick
// lock), keyed on event.scheduledTime; chain call deleted; UFC next event
// derived from ESPN scoreboard, never hardcoded.
// Run: node test-tennis-ufc-dispatch-2026-12-11.mjs (exit 1 on any FAIL)
import { readFileSync } from "node:fs";
import GOALBOT, { srcSportsTick, srcSportsDispatch, srcUfcParseScoreboard, srcUfcDeriveNext, subReset, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, String(extra).slice(0, 300)); } };
const J = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
function fakeEnv(extra = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ...extra, STATE, _store: store };
}
const guardLog = async (env) => { await guardFlush(env).catch(() => null); return JSON.parse((await env.STATE.get("guard:log")) || "[]"); };
const T05 = Date.UTC(2026, 11, 11, 18, 5, 0);
const T04 = Date.UTC(2026, 11, 11, 18, 4, 0);
const leg = (name, impl) => [name, impl || (async () => ({ ok: true, via: "test" }))];
const fiveLegs = () => [leg("handball"), leg("tennis"), leg("boxing"), leg("ufc"), leg("f1")];

// ---------- (1) dedicated :05 fires all legs + heartbeat ----------
{
  const env = fakeEnv(); subReset(env, 0);
  const out = await srcSportsTick(env, { dedicated: true, scheduledTime: T05, steps: fiveLegs() });
  ok("1a dedicated :05 not skipped, 5/5 legs", out.skipped === false && out.legsOk === 5, JSON.stringify(out));
  const log = await guardLog(env);
  const hb = log.find((l) => l.what === "src_sports_tick" && /schedMin=5/.test(l.text));
  ok("1b heartbeat schedMin/legs/sub/duration", !!hb && /legs=5\/5/.test(hb.text) && /subStart=0/.test(hb.text) && /durationMs=\d+/.test(hb.text), JSON.stringify(log.map((l) => l.what + ":" + l.text)));
}
// ---------- (2) keying: scheduled minute decides, never execution ----------
{
  const env = fakeEnv(); subReset(env, 0);
  const out = await srcSportsTick(env, { dedicated: true, scheduledTime: T04, now: T05, steps: fiveLegs() });
  ok("2a scheduled :04 (exec :05) -> zero legs, off_minute", out.skipped === true && out.reason === "off_minute" && !out.handball, JSON.stringify(out));
  const log = await guardLog(env);
  ok("2b off_minute logged 100% with schedMin", log.some((l) => l.what === "src_sports_off_minute" && /schedMin=4/.test(l.text)), JSON.stringify(log.map((l) => l.what)));
  const env2 = fakeEnv(); subReset(env2, 0);
  const out2 = await srcSportsTick(env2, { dedicated: true, scheduledTime: T05, now: T05 + 60000, steps: fiveLegs() });
  ok("2c scheduled :05 exec :06 -> fires", out2.skipped === false && out2.legsOk === 5, JSON.stringify(out2));
}
// ---------- (3) budget: 40/45 fires (reserve bypassed), 45/45 hard skip ----------
{
  const env = fakeEnv(); env.__tickAdmitMs = Date.now() - 1000; subReset(env, 40);
  const out = await srcSportsTick(env, { dedicated: true, scheduledTime: T05, steps: fiveLegs() });
  ok("3a dedicated 40/45 + past admit -> fires (reserve+admit bypassed)", out.skipped === false && out.legsOk === 5, JSON.stringify(out));
  const env2 = fakeEnv(); subReset(env2, 45);
  const out2 = await srcSportsTick(env2, { dedicated: true, scheduledTime: T05, steps: fiveLegs() });
  ok("3b dedicated 45/45 -> budget_hard skip", out2.skipped === true && out2.reason === "budget_hard", JSON.stringify(out2));
  const log = await guardLog(env2);
  ok("3c tick_budget_hard logged", log.some((l) => l.what === "tick_budget_hard"), JSON.stringify(log.map((l) => l.what)));
  const env3 = fakeEnv(); subReset(env3, 40);
  const out3 = await srcSportsTick(env3, { scheduledTime: T05, steps: fiveLegs() });
  ok("3d legacy non-dedicated 40/45 -> budget_reserve (unchanged)", out3.skipped === true && out3.reason === "budget_reserve", JSON.stringify(out3));
}
// ---------- (4) leg isolation: throw + timeout race + deadline ----------
{
  const env = fakeEnv(); subReset(env, 0);
  const steps = [leg("handball"), leg("tennis", async () => { throw new Error("boom"); }), leg("boxing"), leg("ufc", () => new Promise(() => {})), leg("f1")];
  const out = await srcSportsTick(env, { dedicated: true, scheduledTime: T05, steps, legTimeoutMs: 50 });
  ok("4a throw+hang isolated, other legs run", out.handball.ok && out.boxing.ok && out.f1.ok && out.tennis.via === "error" && out.ufc.via === "timeout", JSON.stringify(out));
  ok("4b legsFail names both", out.legsFail.join(",") === "tennis,ufc", JSON.stringify(out.legsFail));
  const env2 = fakeEnv(); subReset(env2, 0);
  const slow = [leg("handball", async () => { await new Promise((r) => setTimeout(r, 30)); return { ok: true }; }), leg("tennis"), leg("boxing"), leg("ufc"), leg("f1")];
  const out2 = await srcSportsTick(env2, { dedicated: true, scheduledTime: T05, steps: slow, deadlineMs: 10 });
  ok("4c between-legs deadline stops remaining", out2.handball.ok === true && out2.tennis.via === "deadline" && out2.f1.via === "deadline", JSON.stringify(out2));
  const log = await guardLog(env2);
  ok("4d tick_deadline names next leg", log.some((l) => l.what === "tick_deadline" && /tennis/.test(l.text)), JSON.stringify(log.map((l) => l.what + ":" + l.text)));
}
// ---------- (5) transport down: fail loud, never inline ----------
{
  const env = fakeEnv(); subReset(env, 0);
  let fetches = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetches++; return J({}, 404); };
  const out = await srcSportsDispatch(env, T05, "* * * * *");
  globalThis.fetch = realFetch;
  ok("5a no transport -> dispatch ok:false, zero inline fetches", out.ok === false && fetches === 0, JSON.stringify({ out, fetches }));
  const log = await guardLog(env);
  ok("5b src_sports_dispatch_fail logged", log.some((l) => l.what === "src_sports_dispatch_fail"), JSON.stringify(log.map((l) => l.what)));
}
// ---------- (6) scheduled(): dispatch on :05 + daily 06:00, none on :04 ----------
async function scheduledRun(schedMs) {
  const calls = [];
  const env = fakeEnv({ QUOTA_KEY: "test-key", FEED_SELF: { fetch: async (req) => { calls.push(new URL(req.url).pathname + new URL(req.url).search); return J({ ok: true }); } } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => J({ events: [], Stages: [], games: [], leagues: [] }, 404);
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  try {
    await GOALBOT.scheduled({ cron: "* * * * *", scheduledTime: schedMs }, env, ctx0);
    await Promise.allSettled(pending);
  } finally { globalThis.fetch = realFetch; }
  return { env, calls };
}
{
  const { calls } = await scheduledRun(T05);
  ok("6a scheduled :05 -> job=sports dispatch issued", calls.some((u) => u.includes("job=sports") && u.includes("sched=" + T05)), JSON.stringify(calls));
}
{
  const { env, calls } = await scheduledRun(Date.UTC(2026, 11, 11, 6, 0, 0));
  ok("6b daily 06:00 -> dispatch issued (no daily gap)", calls.some((u) => u.includes("job=sports")), JSON.stringify(calls));
  const log = await guardLog(env);
  ok("6c daily branch still ran (parent routing unchanged)", log.some((l) => l.what === "daily_06"), JSON.stringify(log.map((l) => l.what)));
}
{
  const { calls } = await scheduledRun(T04);
  ok("6d scheduled :04 -> no sports dispatch", !calls.some((u) => u.includes("job=sports")), JSON.stringify(calls));
}
// ---------- (7) ?job=sports route: auth + off-minute + heartbeat ----------
{
  const env = fakeEnv({ QUOTA_KEY: "test-key" });
  const noKey = await GOALBOT.fetch(new Request("https://x/?job=sports&sched=" + T05), env, { waitUntil: () => {} });
  ok("7a job=sports without key -> 403", noKey.status === 403, String(noKey.status));
  const off = await GOALBOT.fetch(new Request("https://x/?job=sports&sched=" + T04, { headers: { "x-kahwa-key": "test-key" } }), env, { waitUntil: () => {} });
  const offBody = await off.json();
  ok("7b job=sports sched :04 -> off_minute, no fire", offBody.skipped === true && offBody.reason === "off_minute", JSON.stringify(offBody));
  const log = await guardLog(env);
  ok("7c route off_minute row logged", log.some((l) => l.what === "src_sports_off_minute"), JSON.stringify(log.map((l) => l.what)));
}
// ---------- (8) UFC derivation units ----------
{
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  const sb = { events: [
    { id: "111", date: "2026-12-05T15:00:00Z", name: "UFC Past" },
    { id: "222", date: "2026-12-12T23:00:00Z", name: "UFC 335" },
    { id: "333", date: "2026-12-19T23:00:00Z", name: "UFC Later" },
  ] };
  const picked = srcUfcParseScoreboard(sb, now);
  ok("8a derivation picks next future, skips stale past", !!picked && picked.id === "222", JSON.stringify(picked));
  ok("8b past-only scoreboard -> null (no stale probe)", srcUfcParseScoreboard({ events: [sb.events[0]] }, now) === null);
  const recent = srcUfcParseScoreboard({ events: [{ id: "444", date: "2026-12-11T02:00:00Z", name: "UFC Live" }, sb.events[1]] }, now);
  ok("8c just-finished (<24h) card stays probeable, earliest wins", !!recent && recent.id === "444", JSON.stringify(recent));
  ok("8d garbage payload -> null, never throws", srcUfcParseScoreboard(null, now) === null && srcUfcParseScoreboard({ events: "x" }, now) === null);
  // derive: fetch once, cache serves second call; failure + no cache -> null
  const env = fakeEnv(); subReset(env, 0);
  let fetches = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { fetches++; if (String(url).includes("mma/ufc/scoreboard")) return J(sb); return J({}, 404); };
  const d1 = await srcUfcDeriveNext(env, { now });
  const d2 = await srcUfcDeriveNext(env, { now: now + 3600000 });
  ok("8e derive fetches scoreboard once, KV cache serves next", !!d1 && d1.id === "222" && !!d2 && d2.id === "222" && fetches === 1, JSON.stringify({ d1, d2, fetches }));
  const env2 = fakeEnv(); subReset(env2, 0);
  globalThis.fetch = async () => { throw new Error("down"); };
  const d3 = await srcUfcDeriveNext(env2, { now });
  globalThis.fetch = realFetch;
  ok("8f derivation failure + no cache -> null (fail-safe no-probe)", d3 === null);
  const log = await guardLog(env2);
  ok("8g derivation failure logged loud", log.some((l) => l.what === "src_ufc_fail" && /derivation/.test(l.text)), JSON.stringify(log.map((l) => l.what + ":" + l.text)));
}
// ---------- (9) source pins: chain call gone, dispatch before lock routing ----------
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  ok("9a chain srcSportsTick call deleted", !src.includes(".then(() => srcSportsTick(env)"));
  ok("9b no hardcoded UFC next-event id remains", !src.includes("SRC_UFC_NEXT_EVENT_ID"));
  const dispatchAt = src.indexOf("if (m5) ctx.waitUntil(srcSportsDispatch");
  const lockAt = src.indexOf("let tickLock = true");
  ok("9c dispatch issued before tick-lock routing", dispatchAt > 0 && lockAt > dispatchAt, dispatchAt + "/" + lockAt);
}

console.log(`\ntennis-ufc-dispatch: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
