// KV LIST FIX (2026-11-26) — per-match posted-goals index replaces raw.list().
// The old code enumerated mcgoal: markers with raw.list({prefix: "mcgoal:<fmId>:"})
// in postedGoalMinutes + mcRetractCheck. That burned 651 KV lists on 25 Nov
// (65% of the 1,000/day free cap; account-wide writes+lists 899/1,000) and the
// raw lists bypassed the KV governor entirely. The fix: one key per match,
// mcgoalidx:<fmId>, holding the JSON array of [min, teamKey, pk] triples,
// appended atomically in the DO (kc_idxappend) on each verified post and read
// with a single GET. Fail-on-old: this file asserts ZERO raw.list() calls in
// every covered path — on the old code the list mock records calls and the
// index reads come back empty, so the brace/retraction checks fail too.
// Run: node test-kv-list-fix-2026-11-26.mjs
import {
  postedGoalMinutes, mcGoalIdxAppend, mcGoalKeyParts, mcRetractCheck,
  fmScorersFrom, wrapState,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- mock raw KV: records every list() call (fail-on-old tripwire) ----------
function makeRawEnv() {
  const store = new Map();
  let listCalls = 0;
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "", limit = 1000 } = {}) => { listCalls++; return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit).map((name) => ({ name })) }; },
  };
  STATE.raw = STATE;
  return { env: { KV_BUDGET: "false", STATE, _store: store }, listCalls: () => listCalls };
}

// ---------- mock Durable Object (healthy) — mirrors kcHandle incl. kc_idxappend ----------
function makeDo() {
  const st = new Map();
  const ops = {};
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    ops[b.op] = (ops[b.op] || 0) + 1;
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "kc_idxappend") { // mirror of worker.js kcHandle kc_idxappend
      const k = K(b.k), e = st.get(k); let arr = [];
      try { const p = e && !e.tomb && e.v ? JSON.parse(e.v) : []; if (Array.isArray(p)) arr = p; } catch {}
      const rec = b.rec || {};
      if (typeof rec.m !== "string" || typeof rec.t !== "string" || typeof rec.p !== "string") return { ok: false };
      const key = rec.m + "|" + rec.t + "|" + rec.p;
      if (!arr.some((r) => Array.isArray(r) && r.length >= 3 && (r[0] + "|" + r[1] + "|" + r[2]) === key)) arr.push([rec.m, rec.t, rec.p]);
      st.set(k, { v: JSON.stringify(arr), e: now() + (b.ttl || 86400) * 1000 });
      return { ok: true, n: arr.length };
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
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _ops: ops, _st: st };
}

// ---------- (a) mcGoalKeyParts: parse + reject ----------
{
  const p = mcGoalKeyParts("mcgoal:6050103:35:al nassr:cronaldo");
  check("mcGoalKeyParts parses a goal key", p && p.fmId === "6050103" && p.min === "35" && p.teamK === "al nassr" && p.pk === "cronaldo", JSON.stringify(p));
  check("mcGoalKeyParts keeps a stoppage minute intact", mcGoalKeyParts("mcgoal:6050103:45+2:al sadd:mwaad")?.min === "45+2");
  check("mcGoalKeyParts rejects mcft:/mcred:/short keys", mcGoalKeyParts("mcft:6050103") === null && mcGoalKeyParts("mcred:6050103:22:al sadd:mwaad") === null && mcGoalKeyParts("mcgoal:6050103:35") === null && mcGoalKeyParts("") === null);
}

// ---------- (b) raw-env round-trip: brace + dedupe + zero lists ----------
{
  const { env, listCalls } = makeRawEnv();
  // Two goals in one tick for the same player (16' then 32'), plus a second scorer.
  await mcGoalIdxAppend(env, "mcgoal:5749751:16:inter:fesposito", 86400);
  await mcGoalIdxAppend(env, "mcgoal:5749751:32:inter:fesposito", 86400);
  await mcGoalIdxAppend(env, "mcgoal:5749751:35:atalanta:eelmas", 86400);
  const pm = await postedGoalMinutes(env, "5749751");
  check("index round-trips a brace (16' + 32' for one player)", JSON.stringify([...(pm.get("inter:fesposito") || [])].sort()) === JSON.stringify(["16", "32"]), JSON.stringify([...pm]));
  check("index round-trips the second scorer (35')", JSON.stringify(pm.get("atalanta:eelmas")) === JSON.stringify(["35"]), JSON.stringify([...pm]));
  check("append writes ONLY the index key (no mcgoal: markers — rawMark is gone)", ![...env._store.keys()].some((k) => k.startsWith("mcgoal:")), JSON.stringify([...env._store.keys()]));
  check("index value is the [min, teamKey, pk] triples JSON", JSON.stringify(JSON.parse(env._store.get("mcgoalidx:5749751"))) === JSON.stringify([["16", "inter", "fesposito"], ["32", "inter", "fesposito"], ["35", "atalanta", "eelmas"]]), String(env._store.get("mcgoalidx:5749751")));
  // Re-append the same goal: exact-triple dedupe, no double entry.
  await mcGoalIdxAppend(env, "mcgoal:5749751:32:inter:fesposito", 86400);
  const pm2 = await postedGoalMinutes(env, "5749751");
  check("re-appending the same goal does not double the entry", JSON.stringify(pm2.get("inter:fesposito")) === JSON.stringify(["16", "32"]), JSON.stringify(pm2.get("inter:fesposito")));
  // Non-goal claim keys never enter the index.
  check("mcft:/mcred: keys are refused by the append", (await mcGoalIdxAppend(env, "mcft:5749751", 86400)) === false && (await mcGoalIdxAppend(env, "mcred:5749751:22:inter:x", 86400)) === false);
  check("ZERO raw.list() calls across append + reads (fail-on-old)", listCalls() === 0, "listCalls=" + listCalls());
}

// ---------- (c) fail-open: no index / corrupt index / old markers / no list() ----------
{
  const { env, listCalls } = makeRawEnv();
  const empty = await postedGoalMinutes(env, "5749751");
  check("no index yet -> empty map (fail open to feed minutes)", empty.size === 0);
  await env.STATE.put("mcgoalidx:5749751", "not-json{{{");
  const corrupt = await postedGoalMinutes(env, "5749751");
  check("corrupt index JSON -> empty map (fail open)", corrupt.size === 0);
  await env.STATE.put("mcgoalidx:5749751", JSON.stringify([["32", "inter", "fesposito"], "junk", ["35"]]));
  const partial = await postedGoalMinutes(env, "5749751");
  check("malformed entries are skipped, good ones still read", JSON.stringify(partial.get("inter:fesposito")) === JSON.stringify(["32"]) && partial.size === 1, JSON.stringify([...partial]));
  // Old-style markers seeded directly are now invisible (the list is gone).
  await env.STATE.put("mcgoal:5749751:32:inter:fesposito", "1");
  await env.STATE.put("mcgoal:5749751:16:inter:fesposito", "1");
  const pmOld = await postedGoalMinutes(env, "5749751");
  check("old mcgoal: markers alone no longer feed minutes (list is gone)", JSON.stringify(pmOld.get("inter:fesposito")) === JSON.stringify(["32"]), JSON.stringify([...pmOld]));
  check("ZERO raw.list() calls in the fail-open paths", listCalls() === 0, "listCalls=" + listCalls());
  const noListEnv = { STATE: { get: async () => null, put: async () => {} } };
  const noList = await postedGoalMinutes(noListEnv, "5749751");
  check("postedGoalMinutes works when STATE has no list() at all", noList.size === 0);
}

// ---------- (d) wrapped-env DO path (real wrapState + mock DO) ----------
{
  const raw = makeRawEnv();
  const { QUOTA, _ops, _st } = makeDo();
  const w = wrapState({ KV_BUDGET: "false", STATE: raw.env.STATE, QUOTA });
  // Read-before-append (empty) then append then read: the read must see the
  // fresh index (S.idxAppend drops the memo entry on success).
  const before = await postedGoalMinutes(w, "6050103");
  check("wrapped read before any post is empty", before.size === 0, JSON.stringify([...before]));
  await mcGoalIdxAppend(w, "mcgoal:6050103:22:al sadd:mwaad", 86400);
  await mcGoalIdxAppend(w, "mcgoal:6050103:13:al nassr:cronaldo", 86400);
  const pm = await postedGoalMinutes(w, "6050103");
  check("wrapped DO path round-trips both goals", JSON.stringify(pm.get("al sadd:mwaad")) === JSON.stringify(["22"]) && JSON.stringify(pm.get("al nassr:cronaldo")) === JSON.stringify(["13"]), JSON.stringify([...pm]));
  check("DO saw the kc_idxappend ops", (_ops["kc_idxappend"] || 0) === 2, JSON.stringify(_ops));
  check("index lives in the DO, not raw KV", _st.has("kc:mcgoalidx:6050103") && !raw.env._store.has("mcgoalidx:6050103"), "DO=" + _st.has("kc:mcgoalidx:6050103") + " raw=" + raw.env._store.has("mcgoalidx:6050103"));
  check("ZERO raw.list() calls on the wrapped path", raw.listCalls() === 0, "listCalls=" + raw.listCalls());
}

// ---------- (e) retraction via the index (direct mcRetractCheck, dry) ----------
const detFor = (events, clockShort, hs, as, home = "Al Nassr FC", away = "Al-Sadd") => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: clockShort, long: clockShort } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
{
  const { env, listCalls } = makeRawEnv();
  await mcGoalIdxAppend(env, "mcgoal:6050103:35:al nassr:cronaldo", 86400);
  const rec = { fmId: "6050103" };
  // Feed dropped the 35' goal; a later home goal's pre-score (0-0 at 50')
  // disproves it (proof a). Settle window: clock 55' - 35' = 20' >= 15'.
  const detDropped = detFor(
    [{ type: "Goal", time: 50, timeStr: "50", isHome: true, player: { name: "Sadio Mané" }, homeScore: 0, awayScore: 0 }],
    "55'", 1, 0);
  const out = await mcRetractCheck(env, detDropped, rec, "Al Nassr FC", "Al-Sadd", "AFC Champions League Elite", {}, false, false, 55, true, false);
  check("retraction fires from the index when the feed drops the goal (proof a)", out.length === 1 && out[0].correction === true && out[0].min === "35" && out[0].player === "cronaldo" && out[0].posted === true, JSON.stringify(out));
  // Still listed: the 35' goal is in the feed -> no correction.
  const detListed = detFor(
    [{ type: "Goal", time: 35, timeStr: "35", isHome: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 }],
    "55'", 1, 0);
  const out2 = await mcRetractCheck(env, detListed, rec, "Al Nassr FC", "Al-Sadd", "AFC Champions League Elite", {}, false, false, 55, true, false);
  check("still-listed goal -> no retraction", out2.length === 0, JSON.stringify(out2));
  // Absence alone never retracts: feed has only a 12' home goal and the
  // scoreboard says 2-0, so neither proof fires.
  const detAbsent = detFor(
    [{ type: "Goal", time: 12, timeStr: "12", isHome: true, player: { name: "Ruben Neves" }, homeScore: 0, awayScore: 0 }],
    "55'", 2, 0);
  const out3 = await mcRetractCheck(env, detAbsent, rec, "Al Nassr FC", "Al-Sadd", "AFC Champions League Elite", {}, false, false, 55, true, false);
  check("absence without proof -> no retraction", out3.length === 0, JSON.stringify(out3));
  // Settle window: clock 40' is only 5' after the 35' goal -> no check yet.
  const out4 = await mcRetractCheck(env, detDropped, rec, "Al Nassr FC", "Al-Sadd", "AFC Champions League Elite", {}, false, false, 40, true, false);
  check("inside the 15' settle window -> no retraction yet", out4.length === 0, JSON.stringify(out4));
  check("ZERO raw.list() calls across all retraction cases", listCalls() === 0, "listCalls=" + listCalls());
}

// ---------- (f) surname-only rendering joins via the tolerant pk join (audit E3, 27 Nov 2026) ----------
{
  const { env } = makeRawEnv();
  await mcGoalIdxAppend(env, "mcgoal:5749751:32:inter:fesposito", 86400);
  await mcGoalIdxAppend(env, "mcgoal:5749751:16:inter:fesposito", 86400);
  const pm = await postedGoalMinutes(env, "5749751");
  const detHT = { content: { matchFacts: { events: { events: [
    { type: "Goal", time: 16, timeStr: 16, player: { name: "Francesco Pio Esposito" }, isHome: false, overloadTime: 16 },
    { type: "Goal", time: 33, timeStr: 33, player: { name: "Francesco Pio Esposito" }, isHome: false, overloadTime: 33 },
    { type: "Goal", time: 35, timeStr: 35, player: { name: "Eljif Elmas" }, isHome: true, overloadTime: 35 },
  ] } } } };
  const scHT = { home: "Atalanta", away: "Inter", hs: 1, as: 2 };
  const fbFull = fmScorersFrom(detHT, scHT, pm);
  check("full-name rendering takes the posted 32' over the stale feed 33'", fbFull && fbFull.blk.includes("32'") && !fbFull.blk.includes("33'"), String(fbFull && fbFull.blk));
  const detSur = { content: { matchFacts: { events: { events: [
    { type: "Goal", time: 16, timeStr: 16, player: { name: "Esposito" }, isHome: false, overloadTime: 16 },
    { type: "Goal", time: 33, timeStr: 33, player: { name: "Esposito" }, isHome: false, overloadTime: 33 },
    { type: "Goal", time: 35, timeStr: 35, player: { name: "Eljif Elmas" }, isHome: true, overloadTime: 35 },
  ] } } } };
  const fbSur = fmScorersFrom(detSur, scHT, pm);
  check("surname-only rendering takes the posted minutes (32' + 16', no 33')", fbSur && fbSur.blk.includes("32'") && fbSur.blk.includes("16'") && !fbSur.blk.includes("33'"), String(fbSur && fbSur.blk));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
