// test-followup-e2-save-put-quiet-2026-11-30.mjs — save()'s fire-and-forget
// STATE.put (followup-e observation 1, live worker.js L275).
//
// Defect (proven live on head a0d04e03): save() inside resolveNames fires
// `env.STATE.put(...)` without awaiting it and without a .catch — under a KV
// write failure each successful name resolution emits ONE floating rejected
// promise (observed as an unhandledRejection in Node; in Workers it is a
// logged unhandled rejection). It cannot kill a tick — resolve() still
// resolves and the only production consequence is a lost cache write — but
// a floating rejection per resolution is a real defect, not noise.
//
// Fix: route both puts through a tiny putQuiet() helper — the put still
// fires (best-effort cache write, unchanged), but a rejection is swallowed
// at the source (`.catch(() => {})`) and a synchronous throw is caught, so
// nothing floats. No await added: awaiting would serialize cache writes
// into the resolve path (latency + subrequest budget) for zero benefit.
//
// Tests (hostile env: p4:/p4i: reads throw, p4:/p4i:/t4: writes reject;
// wiki down; VOICE stub returns the exact transliteration so the Gemini
// path save()s — player branch via "ز أونكنون بلاير", team branch via
// "ز أونكنون تيم"): (1) both tokens still resolve, placeholder-free, with
// the Gemini Arabic; (2) both save() puts were ATTEMPTED (the write is
// still best-effort, not skipped); (3) ZERO unhandledRejections across
// both; (4) a synchronously-throwing put is also swallowed (resolve
// still resolves, still zero unhandled).
// Run: node test-followup-e2-save-put-quiet-2026-11-30.mjs
// 2026-12-01 (#181 rebase): cache keys are p4/t4 since B3-Q1 (#155, merged) —
// the hostile mock + assertions were on the old key scheme; intent (putQuiet swallows) unchanged.
import { resolveCheap, runReset } from "./worker.js";

let pass = 0, fail = 0;
const check = (n, c, e = "") => { console.log((c ? "PASS" : "FAIL") + " — " + n + (c ? "" : " " + e)); c ? pass++ : fail++; };

const unhandled = [];
process.on("unhandledRejection", (r) => { unhandled.push(String((r && r.message) || r)); });
const tick = () => new Promise((r) => setTimeout(r, 25));

const realFetch = globalThis.fetch;
const isWiki = (u) => /en\.wikipedia\.org|www\.wikidata\.org|ar\.wikipedia\.org/.test(String(u));
globalThis.fetch = async (url) => { if (isWiki(url)) throw new Error("wiki down (simulated)"); return { ok: false, status: 404, json: async () => ({}) }; };

// Hostile STATE: g56's p4-read poison + KV write failure on every name-cache key.
function hostileState(putMode) {
  const attempted = [];
  const STATE = {
    get: async (k) => {
      if (typeof k === "string" && (k.startsWith("p4:") || k.startsWith("p4i:"))) throw new Error("kv down (simulated p4 read)");
      return null;
    },
    put: putMode === "sync-throw"
      ? (k, v) => { attempted.push(k); if (typeof k === "string" && /^(p4i?|t4):/.test(k)) throw new Error("kv down (simulated sync put throw)"); }
      : async (k, v) => { attempted.push(k); if (typeof k === "string" && /^(p4i?|t4):/.test(k)) throw new Error("kv down (simulated p4/t4 write)"); },
    delete: async (k) => {},
  };
  STATE.raw = STATE;
  return { STATE, attempted };
}

// VOICE stub: answers with the exact transliteration of the name Gemini was
// asked for (read from the prompt body), so the Gemini path passes goodAr +
// phonOK and save() runs on both branches.
const VOICE = { fetch: async (url, opts) => {
  const body = String(opts?.body || "");
  const text = body.includes("ZZZ Unknown Team") ? "ز أونكنون تيم" : "ز أونكنون بلاير";
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
} };

// ---------- async-rejecting put ----------
{
  const { STATE, attempted } = hostileState("async-reject");
  const env = { STATE, VOICE, VOICE_TOKEN: "t" };
  runReset(env);
  let outP = null, threw = null;
  try { outP = await resolveCheap("{{P:ZZZ Unknown Player@@Real Madrid}}", env); } catch (e) { threw = e; }
  await tick(); await tick();
  check("player token resolves despite p4-read throw + p4-write rejection", !threw && typeof outP === "string" && !/{{[TP]:/.test(outP), threw ? String(threw && threw.message || threw) : JSON.stringify(outP));
  check("player output is the Gemini Arabic", typeof outP === "string" && outP.includes("ز أونكنون بلاير"), JSON.stringify(outP));
  check("player save() put was ATTEMPTED (best-effort write, not skipped)", attempted.some((k) => k.startsWith("p4:") || k.startsWith("p4i:")), JSON.stringify(attempted));

  let outT = null; threw = null;
  try { outT = await resolveCheap("{{T:ZZZ Unknown Team}}", env); } catch (e) { threw = e; }
  await tick(); await tick();
  check("team token resolves despite p4-read throw + t4-write rejection", !threw && typeof outT === "string" && !/{{[TP]:/.test(outT), threw ? String(threw && threw.message || threw) : JSON.stringify(outT));
  check("team output is the Gemini Arabic", typeof outT === "string" && outT.includes("ز أونكنون تيم"), JSON.stringify(outT));
  check("team save() put was ATTEMPTED (best-effort write, not skipped)", attempted.some((k) => k.startsWith("t4:")), JSON.stringify(attempted));
  check("ZERO unhandledRejections across both resolutions", unhandled.length === 0, JSON.stringify(unhandled));
}

// ---------- synchronously-throwing put ----------
{
  const before = unhandled.length;
  const { STATE, attempted } = hostileState("sync-throw");
  const env = { STATE, VOICE, VOICE_TOKEN: "t" };
  runReset(env);
  let outP = null, threw = null;
  try { outP = await resolveCheap("{{P:ZZZ Unknown Player@@Real Madrid}}", env); } catch (e) { threw = e; }
  await tick(); await tick();
  check("player token resolves despite a synchronously-throwing put", !threw && typeof outP === "string" && !/{{[TP]:/.test(outP), threw ? String(threw && threw.message || threw) : JSON.stringify(outP));
  check("sync-throw put was ATTEMPTED and swallowed (no new unhandledRejection)", attempted.some((k) => k.startsWith("p4:") || k.startsWith("p4i:")) && unhandled.length === before, "attempted=" + JSON.stringify(attempted) + " unhandled=" + JSON.stringify(unhandled));
}

globalThis.fetch = realFetch;
console.log(`\nfollowup-e2-save-put-quiet: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
