// test-g64-put-phantom-seal-2026-11-30.mjs — g64 F1: S.put() must not leave a
// phantom memo seal when the durable write fails.
//
// Background: B1 F2 (2026-11-30) made put() REPORT durability (true only when
// the DO accepted the write or raw KV did) — but memo was set BEFORE durability
// was known, and no caller reads the boolean (verified by grep: zero
// assignments from STATE.put). So an in-tick re-read returned the "seal"
// although neither the DO nor raw KV holds it. The t2day:/t2hist: seal writers
// are among the callers that read that phantom as a durable seal.
// Fix (worker.js, wrapState S.put): on every `return false`, drop the memo
// entry unless isolate memory still holds this exact value (dmemGet) — the
// memory-only / rate-limited / budget-refused paths, where DMEM is the store
// of record and fill() re-serves it while the DO is down. Same-value-only,
// mirroring flushBatched's dropped-item memo delete.
//
// F1-A/B/C/J FAIL on baseline eb7ff1bd, PASS fixed. F1-D/E/F/G/H are pins
// that pass on both (behaviour that must not change).
//
// No live network: QUOTA DO + raw KV are stubbed. Each case resets the
// module-level budget/throttle state (kvbReset + kvCacheClear). NOTE:
// kvCacheClear does NOT reset DO_Q_PCT, so the pct.q=95 case (F1-J) runs
// LAST; every earlier stub returns pct.q:0, which re-primes it on the next
// lvl() refresh.
import * as W from "./worker.js";
const { wrapState, kvbReset, kvCacheClear } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

function makeDo({ putThrows = true, lvl = 0, pctQ = 0 } = {}) {
  const st = new Map();
  const handle = async (b) => {
    if (b.op === "kc_mget") return { ok: true, m: {} };
    if (b.op === "kc_put") { if (putThrows) throw new Error("do down"); st.set("kc:" + b.k, { v: String(b.v), e: 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { if (putThrows) throw new Error("do down"); for (const it of b.items || []) st.set("kc:" + it.k, { v: String(it.v), e: 0 }); return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_del") { st.set("kc:" + b.k, { tomb: 1, e: Date.now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: pctQ }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    return { ok: true };
  };
  const stub = { fetch: async (_u, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: () => "page", get: () => stub }, _st: st };
}
function makeEnv({ kvb = "false", kvPutThrows = true, doOpts = {} } = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { if (kvPutThrows) throw new Error("kv down"); store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo(doOpts);
  return { env: wrapState({ KV_BUDGET: kvb, STATE, QUOTA }), store, doStore: _st };
}
const reset = () => { kvbReset(); kvCacheClear(); };

// F1-A — kv.put throws (L6609 path), DO down, kvb off: nothing holds the value.
{
  reset();
  const { env, store, doStore } = makeEnv({ kvb: "false", kvPutThrows: true, doOpts: { putThrows: true } });
  const r = await env.STATE.put("t2day:ucl", "SEAL-A");
  check("F1-A put() reports failure (false)", r === false);
  check("F1-A re-read is null (no phantom seal)", (await env.STATE.get("t2day:ucl")) === null, "got " + JSON.stringify(await env.STATE.get("t2day:ucl")));
  check("F1-A nothing durable holds the key", !store.has("t2day:ucl") && !doStore.has("kc:t2day:ucl"));
}
// F1-B — throttle path (L6608): KV_LVL primed to 2 via kc_stats, DO down, kvb off.
{
  reset();
  const { env, store, doStore } = makeEnv({ kvb: "false", kvPutThrows: false, doOpts: { putThrows: true, lvl: 2 } });
  await env.STATE.get("prime:key"); // triggers lvl() refresh -> KV_LVL=2
  const r = await env.STATE.put("t2day:ucl", "SEAL-B");
  check("F1-B put() reports failure (false)", r === false);
  check("F1-B re-read is null (no phantom seal)", (await env.STATE.get("t2day:ucl")) === null);
  check("F1-B nothing durable holds the key", !store.has("t2day:ucl") && !doStore.has("kc:t2day:ucl"));
}
// F1-C — KV_ONLY path (L6599): bul: key, raw KV put throws, no KVRC backup for bul:.
{
  reset();
  const { env, store, doStore } = makeEnv({ kvb: "false", kvPutThrows: true, doOpts: { putThrows: true } });
  const r = await env.STATE.put("bul:x", "V-C");
  check("F1-C put() reports failure (false)", r === false);
  check("F1-C re-read is null (no phantom seal)", (await env.STATE.get("bul:x")) === null);
  check("F1-C nothing durable holds the key", !store.has("bul:x") && !doStore.has("kc:bul:x"));
}
// F1-D (pin) — kvb on: DMEM backs the value, so the re-read keeps it.
{
  reset();
  const { env } = makeEnv({ kvb: "true", kvPutThrows: true, doOpts: { putThrows: true } });
  const r = await env.STATE.put("t2day:ucl", "SEAL-D");
  check("F1-D put() reports failure (false)", r === false);
  check("F1-D re-read KEEPS the DMEM-backed value", (await env.STATE.get("t2day:ucl")) === "SEAL-D");
}
// F1-E (pin) — success path unchanged: DO accepts the write.
{
  reset();
  const { env, doStore } = makeEnv({ kvb: "false", kvPutThrows: false, doOpts: { putThrows: false } });
  const r = await env.STATE.put("t2day:ucl", "SEAL-E");
  check("F1-E put() reports success (true)", r === true);
  check("F1-E re-read returns the sealed value", (await env.STATE.get("t2day:ucl")) === "SEAL-E");
  check("F1-E DO holds the key", doStore.has("kc:t2day:ucl"));
}
// F1-F (pin) — memory-only key (guard:log, KVB_MEM): put fails, re-read keeps the DMEM value.
{
  reset();
  const { env } = makeEnv({ kvb: "true", kvPutThrows: true, doOpts: { putThrows: true } });
  const r = await env.STATE.put("guard:log", "[line]");
  check("F1-F put() reports failure (false)", r === false);
  check("F1-F re-read KEEPS the memory-only value", (await env.STATE.get("guard:log")) === "[line]");
}
// F1-G (pin) — rate-limited last: key: second put inside 10 min returns false, re-read keeps the DMEM value.
{
  reset();
  const { env } = makeEnv({ kvb: "true", kvPutThrows: false, doOpts: { putThrows: true } });
  const r1 = await env.STATE.put("last:actor", "2026-11-30T10:00:00.000Z");
  const r2 = await env.STATE.put("last:actor", "2026-11-30T10:05:00.000Z");
  check("F1-G first put succeeds (true)", r1 === true);
  check("F1-G rate-limited put reports failure (false)", r2 === false);
  check("F1-G re-read KEEPS the newest DMEM value", (await env.STATE.get("last:actor")) === "2026-11-30T10:05:00.000Z");
}
// F1-H (pin) — KV_ONLY + KV_CACHE_RE key (aptest): kvPut fails, and since
// g63-F2 (2026-11-30) kvPut sets KVRC only AFTER kv.put succeeds
// (worker.js:7512: 'cache only what landed'), so the failed write leaves
// NO KVRC entry and the re-read is null — no phantom seal.
{
  reset();
  const { env } = makeEnv({ kvb: "false", kvPutThrows: true, doOpts: { putThrows: true } });
  const r = await env.STATE.put("aptest", "V-H");
  check("F1-H put() reports failure (false)", r === false);
  check("F1-H re-read is null (failed write is NOT KVRC-backed, g63-F2)", (await env.STATE.get("aptest")) === null, "got " + JSON.stringify(await env.STATE.get("aptest")));
}
// F1-J (LAST — pct.q=95 lingers in DO_Q_PCT) — the exact B1 scenario from the
// L6600 comment: kc_put sheds at DO level >= 2 ("do shed"), KV_LVL already 2,
// kvb off. put() returns false and the re-read must be null.
{
  reset();
  const { env, store, doStore } = makeEnv({ kvb: "false", kvPutThrows: false, doOpts: { putThrows: false, lvl: 2, pctQ: 95 } });
  await env.STATE.get("prime:key"); // lvl() refresh -> KV_LVL=2, DO_Q_PCT=95
  const r = await env.STATE.put("t2day:ucl", "SEAL-J");
  check("F1-J put() reports failure (false)", r === false);
  check("F1-J re-read is null (no phantom seal)", (await env.STATE.get("t2day:ucl")) === null);
  check("F1-J nothing durable holds the key", !store.has("t2day:ucl") && !doStore.has("kc:t2day:ucl"));
}

console.log(`\ntest-g64-put-phantom-seal: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
