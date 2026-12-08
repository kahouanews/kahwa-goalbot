// v97 — counter fix + Make verification fix (2026-11-19, Momo approved "ابنيهم").
//
// FIX 1 — COUNTER: ?zstat "today: 23" on 19 Nov counted Zernio ATTEMPTS (zday is
// incremented unconditionally after every attempt) while 0 posts had succeeded.
// Now each leg also increments a success-only daily counter (<leg>okday:<date>)
// next to its <leg>ok record, only on a VERIFIED publish; ?*stat `today` returns
// the success counter and `attempts` keeps the old attempt counter. zday/bday
// still drive the caps (unchanged). pday is untouched (cap input, not a count).
//
// FIX 2 — MAKE VERIFICATION: the Make/AP fallback logged "failover_posted via
// make" on a webhook 2xx without verifying Facebook delivery — the 19 Nov
// JSK–USMA FT was "posted via make" per the guard log but is NOT on the page.
// Now every webhook call goes through makeAccept (returns {accepted, postId};
// accepted = the webhook took the payload, NEVER a verified publish) and the
// callers record "make_accepted" / "ap_accepted" (unverified), never "posted".
// lastOk and the success counters are never touched by a webhook acceptance.
import { readFileSync } from "node:fs";
import { zernioPost, foPost, makeAccept, extractFbPostId, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TODAY = new Date().toISOString().slice(0, 10);
const MON = new Date().toISOString().slice(0, 7);
const realFetch = globalThis.fetch;

// Mock env: Map-based KV (get/put/delete + raw self-reference so claimOnce falls
// back to raw KV when env.QUOTA is absent, as in production when the DO is down).
// KV_BUDGET "false" skips the KV-budget gate in claimOnce. No real secrets: the
// Zernio key below is a dummy test value, never a live credential.
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    // 2026-12-08 (Q-071): guardFlush returns early without putBatched
    // (worker.js:545-547) — the mock must offer it, or no guard row can
    // ever land in STATE (the wg15 KV stub carries the same method).
    putBatched: async (k, v) => { store.set(k, String(v)); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}

// ---------- (a) counter only increments on success: zernioPost ----------
{
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  const zOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };
  globalThis.fetch = async () => zOk;
  const r1 = await zernioPost(env, "⚽ هدف! شبيبة القبائل تسجل الهدف الأول في الدقيقة 45", "");
  check("zernioPost success returns true", r1 === true, String(r1));
  check("success: zday (attempts) = 1", (await env.STATE.get("zday:" + TODAY)) === "1", await env.STATE.get("zday:" + TODAY));
  check("success: zokday (successes) = 1", (await env.STATE.get("zokday:" + TODAY)) === "1", await env.STATE.get("zokday:" + TODAY));
  check("success: zok record written", (await env.STATE.get("zok")) !== null);

  const zFail = { ok: false, status: 400, headers: { get: () => null }, json: async () => ({ error: "bad request" }) };
  globalThis.fetch = async () => zFail;
  const r2 = await zernioPost(env, "⚽ هدف! شبيبة القبائل تسجل الهدف الثاني في الدقيقة 60", "");
  check("zernioPost failure returns false", r2 === false, String(r2));
  check("failure: zday (attempts) = 2", (await env.STATE.get("zday:" + TODAY)) === "2", await env.STATE.get("zday:" + TODAY));
  check("failure: zokday (successes) stays 1", (await env.STATE.get("zokday:" + TODAY)) === "1", await env.STATE.get("zokday:" + TODAY));
  check("failure: zerr record written", (await env.STATE.get("zerr")) !== null);
  check("19 Nov replay: attempts (2) != successes (1)", (await env.STATE.get("zday:" + TODAY)) === "2" && (await env.STATE.get("zokday:" + TODAY)) === "1");
}

// ---------- (b) unverified Make acceptance is not a success: foPost ----------
// All leg ON vars unset (chain returns false), AP_WEBHOOK unset (AP skipped),
// MAKE_WEBHOOK stubbed 200 "Accepted" — the exact 19 Nov FT shape.
{
  const env = makeEnv({ ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", MONTHLY_CAP: "480", KV_BUDGET: "false" });
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => "Accepted", json: async () => ({}) });
  const ev = { uri: "espn:test-v97-make-accepted", actor: "espn", kind: "ft", eventTime: new Date().toISOString(), message: "نهاية المباراة بفوز شبيبة القبائل على اتحاد العاصمة", full: "🏁 نهاية المباراة بفوز شبيبة القبائل على اتحاد العاصمة بهدفين دون رد", image: "" };
  const r = await foPost(env, ev);
  check("foPost with Make 2xx returns 'make_accepted', not 'posted'", r === "make_accepted", String(r));
  // 2026-12-08 (Q-071): guardLog only buffers in memory (worker.js:574) —
  // the rows reach STATE only via guardFlush (the old read saw [] forever).
  await guardFlush(env);
  const guard = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  const whats = guard.map((g) => g.what);
  check("guard log records 'failover_make_accepted'", whats.includes("failover_make_accepted"), JSON.stringify(whats));
  check("guard log does NOT record 'failover_posted'", !whats.includes("failover_posted"), JSON.stringify(whats));
  check("no lastOk-style success records set (zok/sok/hok/wok/bok)",
    (await env.STATE.get("zok")) === null && (await env.STATE.get("sok")) === null && (await env.STATE.get("hok")) === null && (await env.STATE.get("wok")) === null && (await env.STATE.get("bok")) === null);
  check("no *okday success counters set",
    (await env.STATE.get("zokday:" + TODAY)) === null && (await env.STATE.get("sokday:" + TODAY)) === null && (await env.STATE.get("hokday:" + TODAY)) === null && (await env.STATE.get("wokday:" + TODAY)) === null && (await env.STATE.get("bokday:" + TODAY)) === null);
  check("monthly count incremented (webhook consumed the op)", (await env.STATE.get("count:" + MON)) === "1", await env.STATE.get("count:" + MON));
  // a second foPost of the same event must not re-fire: the fo claim stays held
  const r2 = await foPost(env, ev);
  check("second foPost of the same event is 'dup' (claim held, no re-post)", r2 === "dup", String(r2));
  check("monthly count unchanged by the dup", (await env.STATE.get("count:" + MON)) === "1", await env.STATE.get("count:" + MON));
}

// ---------- (c) makeAccept + extractFbPostId units ----------
{
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => "Accepted" });
  const a1 = await makeAccept({}, "https://example.invalid/make", { message: "x" });
  check("makeAccept 200 'Accepted' -> {accepted: true, postId: null}", a1.accepted === true && a1.postId === null, JSON.stringify(a1));

  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ post_id: "123456789012345" }) });
  const a2 = await makeAccept({}, "https://example.invalid/make", { message: "x" });
  check("makeAccept 200 with post_id -> postId extracted (still only 'accepted')", a2.accepted === true && a2.postId === "123456789012345", JSON.stringify(a2));

  globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => "error" });
  const a3 = await makeAccept({}, "https://example.invalid/make", { message: "x" });
  check("makeAccept 500 -> {accepted: false}", a3.accepted === false && a3.postId === null, JSON.stringify(a3));

  globalThis.fetch = async () => { throw new Error("network down"); };
  const a4 = await makeAccept({}, "https://example.invalid/make", { message: "x" });
  check("makeAccept fetch throw -> {accepted: false}", a4.accepted === false && a4.postId === null, JSON.stringify(a4));

  check("extractFbPostId: facebook post URL", extractFbPostId("https://www.facebook.com/kahwa/posts/123456789012345") === "123456789012345");
  check("extractFbPostId: postId field", extractFbPostId('{"postId":"987654321098765"}') === "987654321098765");
  check("extractFbPostId: plain 'Accepted' -> null", extractFbPostId("Accepted") === null);
  check("extractFbPostId: empty -> null", extractFbPostId("") === null);
  check("extractFbPostId: short id not extracted", extractFbPostId('{"post_id":"123"}') === null);
}

// ---------- (d) source-level: stat handlers + no false-success logging ----------
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("?zstat today reads zokday (successes)", src.includes('today: await env.STATE.get("zokday:"'));
  check("?zstat attempts reads zday", src.includes('attempts: await env.STATE.get("zday:"'));
  check("?bstat today reads bokday", src.includes('today: await env.STATE.get("bokday:"'));
  check("?sstat today reads sokday", src.includes('today: await env.STATE.get("sokday:"'));
  check("?hstat today reads hokday", src.includes('today: await env.STATE.get("hokday:"'));
  check("?wstat today reads wokday (new field)", src.includes('today: await env.STATE.get("wokday:"'));
  check("counter documentation block present", src.includes("Daily counters — what each one means"));
  // 2026-12-08 (Q-071): pday is now read via capDayKey() (worker.js:6079;
  // dayCap calls it, :6082) and env.STATE.get("pday:" + d) in the health
  // read (:16167) — the old literal `pday: await env.STATE.get("pday:"`
  // no longer exists. The pin keeps its intent: pday stays the cap
  // counter, and no pokday success counter exists.
  check("pday left untouched (still the cap counter)", src.includes('function capDayKey() { return "pday:" + new Date().toISOString().slice(0, 10); }') && src.includes("const k = capDayKey()") && src.includes('env.STATE.get("pday:" + d)') && !src.includes("pokday"));
  const postedLogs = (src.match(/guardLog\(env, "failover_posted"/g) || []).length;
  check("exactly one 'failover_posted' guard log remains (the verified buffer leg, r === true)", postedLogs === 1, "count=" + postedLogs);
  check("no Make/AP branch logs 'failover_posted' (only the makeAccept docstring mentions the old wording)", !src.includes('"failover_posted", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via make') && !src.includes('"failover_posted", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via activepieces'));
  check("foPost Make branch returns 'make_accepted'", src.includes('return "make_accepted"'));
  check("foPost AP branch returns 'ap_accepted'", src.includes('return "ap_accepted"'));
  check("koPublish Make returns 'make_accepted'", src.includes('return { via: "make_accepted", postId: mkRes.postId || null }')); // P1-6 (audit 2026-11-27): koPublish now threads the best-effort post id back (postId) alongside via — the via value itself is unchanged
  check("koPublish Make failure returns 'make_failed'", src.includes('return { via: "make_failed" }'));
  check("koPublish AP failure returns 'ap_failed'", src.includes('return { via: "ap_failed" }'));
  check("rankingTick returns posted:false for make_accepted", src.includes('posted: via !== "make_accepted"'));
  check("foEvaluate tracks makeAccepted/apAccepted separately", src.includes("makeAccepted: []") && src.includes("apAccepted: []"));
  check("v126 font fix intact: Cairo@google layers", (src.match(/Cairo@google/g) || []).length >= 9);
  check("v126 firstGoodImage guard intact", src.includes("firstGoodImage"));
  check("v126 DO batching intact: kc_mput/putBatched/flushBatched", src.includes("kc_mput") && src.includes("putBatched") && src.includes("flushBatched"));
  const toml = readFileSync(new URL("./wrangler.toml", import.meta.url), "utf8");
  check("DAILY_CAP stays 200 in wrangler.toml (cap behaviour untouched)", toml.includes('DAILY_CAP = "200"'));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
