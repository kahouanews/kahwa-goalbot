// Wave 7 Q-008 — G5-N2: unguarded JSON.parse in operator/diagnostic
// endpoints + fpReport. One shared helper safeKvJson(env, key, fb): a corrupt
// value (or a throwing read) reads as the caller's empty shape, never throws.
// Run against patched main 93fc7ff3: all checks PASS. Against unpatched main
// the file cannot import (safeKvJson unexported) and the probe throws
// SyntaxError out of GOALBOT.fetch (see probe-unpatched.mjs).
import GOALBOT, * as W from "./worker.js";
import { readFileSync } from "node:fs";
const { safeKvJson, fpReport, kvbReset, kvCacheClear } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

function makeMapEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => {
      const v = store.has(k) ? store.get(k) : null;
      return t === "json" && v != null ? JSON.parse(v) : v;
    },
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
function makeStoredDo() {
  const store = new Map();
  const handle = async (b) => {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || [])) if (store.has(k)) m[k] = { v: store.get(k) }; return { ok: true, m }; }
    if (b.op === "kc_put") { store.set(b.k, String(b.v)); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || [])) store.set(it.k, String(it.v)); return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_del") { store.delete(b.k); return { ok: true }; }
    if (b.op === "kc_claim") { if (store.has(b.k)) return { ok: false }; store.set(b.k, String(b.v || "1")); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    if (b.op === "kc_idxappend") return { ok: true };
    return { ok: true };
  };
  const stub = { fetch: async (_u, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  const QUOTA = { idFromName: () => "page", get: () => stub };
  return { QUOTA, store };
}
const CORRUPT = "{not-json,,";
const ctx0 = { waitUntil: () => {} };
const fetchJson = async (env, url, init) => {
  const r = await GOALBOT.fetch(new Request(url, init), env, ctx0);
  return { status: r.status, body: await r.json().catch(() => null) };
};

// ---------- §1 helper direct ----------
{
  const env = makeMapEnv();
  await env.STATE.put("k1", CORRUPT);
  await env.STATE.put("k2", JSON.stringify([1, 2]));
  await env.STATE.put("k3", JSON.stringify({ a: 1 }));
  await env.STATE.put("k4", "");
  check("helper: corrupt array value reads as []", JSON.stringify(await safeKvJson(env, "k1", [])) === "[]");
  check("helper: corrupt object value reads as null", (await safeKvJson(env, "k1", null)) === null);
  check("helper: missing key reads as fallback", JSON.stringify(await safeKvJson(env, "nope", [])) === "[]" && (await safeKvJson(env, "nope", null)) === null);
  check("helper: valid array passes through", JSON.stringify(await safeKvJson(env, "k2", [])) === "[1,2]");
  check("helper: valid object passes through", JSON.stringify(await safeKvJson(env, "k3", null)) === '{"a":1}');
  check("helper: empty-string value reads as fallback", JSON.stringify(await safeKvJson(env, "k4", [])) === "[]");
  const throwing = makeMapEnv();
  throwing.STATE.get = async () => { throw new Error("kv down"); };
  check("helper: throwing read reads as fallback", (await safeKvJson(throwing, "k1", null)) === null);
}

// ---------- §2 route-level: every one of the 19 keys corrupt -> 200 + empty ----------
const keys = ["qskip", "qskip_test", "albq", "alblast", "manual:ft", "berr", "sok", "serr", "hok", "herr", "zok", "zerr", "wok", "werr", "guard:log", "rev:names", "fp:shadow"];
{
  // /quota status (both prefixes) — quotaStatus needs the DO stub
  for (const [qs, key] of [["", "qskip"], ["&test=1", "qskip_test"]]) {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    await env.STATE.put(key, CORRUPT);
    const { status, body } = await fetchJson(env, "https://x/quota?op=status" + qs, { headers: { "x-kahwa-key": "tok" } });
    check(`/quota status${qs || ""}: corrupt ${key} -> 200 + lastSkip null`, status === 200 && body && body.lastSkip === null, JSON.stringify(body)?.slice(0, 200));
  }
  // /cal default
  {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    await env.STATE.put("albq", CORRUPT);
    await env.STATE.put("alblast", CORRUPT);
    const { status, body } = await fetchJson(env, "https://x/cal", { headers: { "x-kahwa-key": "tok" } });
    check("/cal: corrupt albq/alblast -> 200 + [] / null", status === 200 && body && Array.isArray(body.albq) && body.albq.length === 0 && body.alblast === null, JSON.stringify(body)?.slice(0, 200));
  }
  // /cal valid control (shape preserved)
  {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    const due = Date.now() + 3600e3;
    await env.STATE.put("albq", JSON.stringify([{ key: "k1", due }]));
    await env.STATE.put("alblast", JSON.stringify({ key: "k0" }));
    const { status, body } = await fetchJson(env, "https://x/cal", { headers: { "x-kahwa-key": "tok" } });
    check("/cal: valid albq/alblast pass through mapped", status === 200 && body && body.albq.length === 1 && body.albq[0].key === "k1" && body.alblast.key === "k0", JSON.stringify(body)?.slice(0, 200));
  }
  // /manual GET
  {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    await env.STATE.put("manual:ft", CORRUPT);
    const { status, body } = await fetchJson(env, "https://x/manual?k=tok");
    check("/manual: corrupt manual:ft -> 200 + list []", status === 200 && body && Array.isArray(body.list) && body.list.length === 0, JSON.stringify(body)?.slice(0, 200));
  }
  // /bulletin POST dry (berr)
  {
    const env = makeMapEnv({ QUOTA_KEY: "tok", BULLETIN_TOKEN: "btok", ...makeStoredDo() });
    await env.STATE.put("berr", CORRUPT);
    const { status, body } = await fetchJson(env, "https://x/bulletin?t=btok", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dry: true, message: "test" }) });
    check("/bulletin dry: corrupt berr -> 200 + berr null", status === 200 && body && body.via === "dry" && body.berr === null, JSON.stringify(body)?.slice(0, 200));
  }
  // ?sstat / ?hstat / ?bstat / ?zstat / ?wstat
  const stats = [
    ["sstat", ["sok", "serr"], ["lastOk", "lastErr"]],
    ["hstat", ["hok", "herr"], ["lastOk", "lastErr"]],
    ["bstat", ["berr"], ["lastErr"]],
    ["zstat", ["zok", "zerr"], ["lastOk", "lastErr"]],
    ["wstat", ["wok", "werr"], ["lastOk", "lastErr"]],
  ];
  for (const [param, corruptKeys, fields] of stats) {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    for (const k of corruptKeys) await env.STATE.put(k, CORRUPT);
    const { status, body } = await fetchJson(env, `https://x/?${param}=1&k=tok`);
    check(`?${param}=1: corrupt ${corruptKeys.join("/")} -> 200 + ${fields.join("/")} null`, status === 200 && body && fields.every((f) => body[f] === null), JSON.stringify(body)?.slice(0, 200));
  }
  // ?sstat valid control
  {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    await env.STATE.put("sok", JSON.stringify({ ok: true, at: "2026-12-08T00:00:00Z" }));
    const { status, body } = await fetchJson(env, "https://x/?sstat=1&k=tok");
    check("?sstat=1: valid sok passes through", status === 200 && body && body.lastOk && body.lastOk.ok === true, JSON.stringify(body)?.slice(0, 200));
  }
  // ?review=1 (no fmId) + ?review=1&fmId=
  for (const fm of ["", "&fmId=6530902"]) {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    await env.STATE.put("guard:log", CORRUPT);
    await env.STATE.put("rev:names", CORRUPT);
    const { status, body } = await fetchJson(env, `https://x/?review=1${fm}&k=tok`);
    check(`?review=1${fm}: corrupt guard:log/rev:names -> 200 + [] / []`, status === 200 && body && Array.isArray(body.guard) && body.guard.length === 0 && Array.isArray(body.names) && body.names.length === 0, JSON.stringify(body)?.slice(0, 300));
  }
  // ?review=1 valid control
  {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    await env.STATE.put("guard:log", JSON.stringify([{ t: "2026-12-08T00:00:00Z", what: "w", text: "t" }]));
    await env.STATE.put("rev:names", JSON.stringify(["Arsenal"]));
    const { status, body } = await fetchJson(env, "https://x/?review=1&k=tok");
    check("?review=1: valid guard/names pass through", status === 200 && body && body.guard.length === 1 && body.names[0] === "Arsenal", JSON.stringify(body)?.slice(0, 200));
  }
  // ?feedplan=1 (fpReport) — corrupt + valid (fp:day key is t2ymdDZ: YYYYMMDD Algiers)
  const fpDayKey = "fp:day:" + new Date(Date.now() + 3600000).toISOString().slice(0, 10).replace(/-/g, "");
  {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    await env.STATE.put("fp:shadow", CORRUPT);
    await env.STATE.put(fpDayKey, CORRUPT);
    const { status, body } = await fetchJson(env, "https://x/?feedplan=1&k=tok");
    check("?feedplan=1: corrupt fp:shadow/fp:day -> 200 + empty log/queue/fixtures null", status === 200 && body && Array.isArray(body.log) && body.log.length === 0 && Array.isArray(body.queue) && body.queue.length === 0 && body.today && body.today.fixtures === null, JSON.stringify(body)?.slice(0, 200));
  }
  {
    const env = makeMapEnv({ QUOTA_KEY: "tok", ...makeStoredDo() });
    await env.STATE.put("fp:shadow", JSON.stringify({ log: [{ t: new Date().toISOString(), act: "would_hold", delay: 10, why: [] }], v: { q: [{ k: "q1" }] } }));
    await env.STATE.put(fpDayKey, JSON.stringify({ n: 3, big: 1, mega: [] }));
    const { status, body } = await fetchJson(env, "https://x/?feedplan=1&k=tok");
    check("?feedplan=1: valid fp:shadow/fp:day pass through", status === 200 && body && body.log.length === 1 && body.queue.length === 1 && body.today && body.today.fixtures && body.today.fixtures.n === 3, JSON.stringify(body)?.slice(0, 200));
  }
  // fpReport direct
  {
    const env = makeMapEnv();
    await env.STATE.put("fp:shadow", CORRUPT);
    const r = await fpReport(env);
    check("fpReport direct: corrupt fp:shadow -> empty log/queue", Array.isArray(r.log) && r.log.length === 0 && Array.isArray(r.queue) && r.queue.length === 0);
  }
}

// ---------- §3 source pins: no bare parse of a diagnostic KV value remains ----------
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const start = src.indexOf("async _fetchMain(req, env0)");
  const end = src.indexOf("const fetchMain = GOALBOT._fetchMain;");
  const region = src.slice(start, end);
  const fpStart = src.indexOf("async function fpReport(env)");
  const fpEnd = src.indexOf("export const setReach");
  const fpRegion = src.slice(fpStart, fpEnd);
  const diag = region + "\n" + fpRegion;
  const bareKeys = ["qskip", "qskip_test", "albq", "alblast", "manual:ft", "berr", "sok", "serr", "hok", "herr", "zok", "zerr", "wok", "werr", "guard:log", "rev:names", "fp:shadow", "fp:day:"];
  const bare = bareKeys.filter((k) => diag.includes(`JSON.parse((await env.STATE.get("${k}"))`) || diag.includes(`JSON.parse((await env.STATE.get("fp:day:" + today))`));
  check("source: no bare JSON.parse of any of the 19 diagnostic keys (_fetchMain + fpReport)", bare.length === 0, bare.join(","));
  // Q-071 G2 (2026-12-10): 19 -> 21 — two more guarded reads landed after
  // Q-008 (the endround-ledger reads, worker.js:4514/4524); the helper
  // itself and the 19-site behaviour are intact, the count drifted.
  check("source: safeKvJson defined + exported + used at all 21 sites", src.includes("async function safeKvJson(env, key, fb)") && src.includes("safeKvJson, t2Claim") && (src.match(/await safeKvJson\(/g) || []).length === 21, "calls=" + (src.match(/await safeKvJson\(/g) || []).length);
  // the only JSON.parse calls left in _fetchMain are the already-guarded ones
  const left = (region.match(/JSON\.parse/g) || []).length;
  check("source: _fetchMain keeps only its 3 guarded parses (ranking x2 + J)", left === 3, "left=" + left);
  const fpLeft = (fpRegion.match(/JSON\.parse/g) || []).length;
  check("source: fpReport keeps zero JSON.parse calls", fpLeft === 0, "left=" + fpLeft);
}

console.log(`\nQ-008: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
