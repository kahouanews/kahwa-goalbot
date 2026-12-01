// test-port-wg1314-failover-2026-12-01.mjs — PR-7 port of worker #107 wg13-F03 + wg14-F01.
// wg13-F03: a corrupt fo:pending value must self-heal (guard-log fo_pending_corrupt
//   + reset to "[]") instead of silently dropping every pending event each tick.
// wg14-F01 (TRIO decision): NO alive proxy — a global lastOk (the live worker's
//   last post of ANY event) is not proof THIS event posted; without it, a missed
//   event goes to wouldPost (fail-safe: the publish chain dedupes per event via
//   fo:claim: + pub:). foPost L5482 per-event fo:claim: + L5485-5487 bufferPost
//   pub: dup_block is the dedupe premise, verified in live goalbot main.
// Harness: plain check() counting; Map KV; global fetch stubbed for foCheck
//   (foCheck reads LIVE_URL + "/?zstat=1" and takes lastOk.t as lastOkMs).
// Run: node test-port-wg1314-failover-2026-12-01.mjs (exit 1 on any FAIL)
import { foEvaluate, resetGuardBuf, getGuardBuf } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.putBatched = STATE.put;
  return { ENABLED: "true", ...vars, STATE, _store: store };
}
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const ev = (uri, minsAgo) => ({ uri, kind: "goal", actor: "test", eventTime: iso(minsAgo), message: "Test goal", full: "Test goal full" });

// Stub fetch for foCheck: lastOk.t = `lastOkMinsAgo` minutes ago (ok:true).
function stubFetch(lastOkMinsAgo) {
  const prev = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ lastOk: { t: iso(lastOkMinsAgo) } }) });
  return () => { globalThis.fetch = prev; };
}
const guardWhats = () => getGuardBuf().map((l) => l.what);

// ---------- (a) corrupt fo:pending self-heals ----------
{
  resetGuardBuf();
  const env = makeEnv();
  await env.STATE.put("fo:pending", "{{corrupt");
  const restore = stubFetch(60);
  let out = null, err = null;
  try { out = await foEvaluate(env); } catch (e) { err = e; }
  restore();
  ok("(a) corrupt fo:pending: foEvaluate does not throw", err === null, String(err && err.message));
  ok("(a) corrupt fo:pending: pending is 0", out && out.pending === 0, JSON.stringify(out && out.pending));
  ok("(a) corrupt fo:pending: fo_pending_corrupt guard-logged", guardWhats().includes("fo_pending_corrupt"), JSON.stringify(guardWhats()));
  ok("(a) corrupt fo:pending: fo:pending reset to \"[]\"", (await env.STATE.get("fo:pending")) === "[]", JSON.stringify(await env.STATE.get("fo:pending")));
}

// ---------- (b) valid JSON but not an array self-heals ----------
{
  resetGuardBuf();
  const env = makeEnv();
  await env.STATE.put("fo:pending", "{}");
  const restore = stubFetch(60);
  let out = null, err = null;
  try { out = await foEvaluate(env); } catch (e) { err = e; }
  restore();
  ok("(b) non-array fo:pending: foEvaluate does not throw", err === null, String(err && err.message));
  ok("(b) non-array fo:pending: pending is 0", out && out.pending === 0, JSON.stringify(out && out.pending));
  ok("(b) non-array fo:pending: fo_pending_corrupt guard-logged", guardWhats().includes("fo_pending_corrupt"), JSON.stringify(guardWhats()));
  ok("(b) non-array fo:pending: fo:pending reset to \"[]\"", (await env.STATE.get("fo:pending")) === "[]", JSON.stringify(await env.STATE.get("fo:pending")));
}

// ---------- (c) no alive proxy: lastOk NEWER than the event still wouldPosts ----------
{
  resetGuardBuf();
  const env = makeEnv();
  const e = ev("at://test/event-c", 10); // 10 min ago: past the 5-min grace, inside 30-min MAX_AGE
  await env.STATE.put("fo:pending", JSON.stringify([e]));
  const restore = stubFetch(0); // live worker's last post is NOW — newer than the event
  const out = await foEvaluate(env);
  restore();
  ok("(c) lastOk newer than event: wouldPost contains the event", out.wouldPost.includes(e.uri), JSON.stringify(out.wouldPost));
  ok("(c) lastOk newer than event: alive is empty (no proxy)", out.alive.length === 0, JSON.stringify(out.alive));
}

// ---------- (d) shadow mode: wouldPost is logged, nothing posted ----------
{
  resetGuardBuf();
  const env = makeEnv(); // FAILOVER_SHADOW unset => shadow ON (default)
  const e = ev("at://test/event-d", 10);
  await env.STATE.put("fo:pending", JSON.stringify([e]));
  const restore = stubFetch(20); // live worker genuinely behind: last post 20 min ago
  const out = await foEvaluate(env);
  restore();
  ok("(d) shadow: wouldPost contains the event", out.wouldPost.includes(e.uri), JSON.stringify(out.wouldPost));
  ok("(d) shadow: failover_would_post guard-logged", guardWhats().includes("failover_would_post"), JSON.stringify(guardWhats()));
  ok("(d) shadow: nothing posted", out.posted.length === 0, JSON.stringify(out.posted));
  ok("(d) shadow: no fo:claim: taken (no post attempted)", ![...env._store.keys()].some((k) => k.startsWith("fo:claim:")), JSON.stringify([...env._store.keys()]));
  ok("(d) shadow: shadow flag reported", out.shadow === true, JSON.stringify(out.shadow));
}

// ---------- (e) healthy fo:pending still evaluates as before ----------
{
  resetGuardBuf();
  const env = makeEnv();
  const e = ev("at://test/event-e", 2); // 2 min ago: inside the 5-min grace
  await env.STATE.put("fo:pending", JSON.stringify([e]));
  const restore = stubFetch(20); // lastOk older than the event
  const out = await foEvaluate(env);
  restore();
  ok("(e) healthy: pending is 1", out.pending === 1, JSON.stringify(out.pending));
  ok("(e) healthy: inside grace — wouldPost empty", out.wouldPost.length === 0, JSON.stringify(out.wouldPost));
  ok("(e) healthy: alive empty", out.alive.length === 0, JSON.stringify(out.alive));
  ok("(e) healthy: no fo_pending_corrupt logged", !guardWhats().includes("fo_pending_corrupt"), JSON.stringify(guardWhats()));
  ok("(e) healthy: event still in fo:pending", JSON.parse((await env.STATE.get("fo:pending")) || "[]").some((x) => x.uri === e.uri), JSON.stringify(await env.STATE.get("fo:pending")));
}

// ---------- source pins ----------
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const foSrc = src.slice(src.indexOf("async function foEvaluate"), src.indexOf("async function actorStaleCheck"));
ok("pin: no bare corrupt-swallowing parse remains in foEvaluate", !foSrc.includes('try { list = JSON.parse((await env.STATE.get("fo:pending")) || "[]"); } catch {}'), "");
ok("pin: fo_pending_corrupt self-heal present in foEvaluate", foSrc.includes("fo_pending_corrupt") && foSrc.includes('await env.STATE.put("fo:pending", "[]")'), "");
ok("pin: no alive-proxy line remains in foEvaluate", !foSrc.includes("out.alive.push(ev.uri); continue;"), "");
ok("pin: wg14-F01 no-alive-proxy comment present", foSrc.includes("wg14-F01: NO alive proxy"), "");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
