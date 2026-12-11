// Contract tests — CONTRACT.md §14 step 2 (OPEN-09/10/11/13) + §4.1/§4.3/§4.4/§5.1.
// Clauses covered: C-EVK-08, C-EVK-09, C-TTL-04, C-TTL-05, C-MIN-06, C-KO-07.
// Evidence: CONTRACT-EVIDENCE-APPENDIX-A.md §§A.1–A.7 (goalbot commit 17a94b30,
// extracted from worker.js at e2293280); every block cited here was verified
// byte-identical at live main 01f5f14b (see CONTRACT-S14-FOLLOWUPS-RECORD.md).
// Run: node contract/test-contract-evkey-2026-12-10.mjs (repo root).
import { evKey, goalEvKey, goalEvKeyOld, evClaimTtl, claimMinKeys,
  koDropKey, koDropMark, koDroppedFor } from "../worker.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const src = readFileSync(join(ROOT, "worker.js"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + String(extra).slice(0, 300)));
  cond ? pass++ : fail++;
};

// ---- shared harness (remainder-a pattern, minimal) ----
function makeEnv() {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const st = new Map();
  async function handle(b) {
    if (b.op === "kc_claims") { const r = []; for (const it of (b.items || [])) { const e = st.get("kc:" + it.k); if (e && (!e.e || e.e > Date.now())) r.push({ ok: false, v: e.v }); else { st.set("kc:" + it.k, { v: String(it.v || "1"), e: Date.now() + (it.ttl || 43200) * 1000 }); r.push({ ok: true }); } } return { ok: true, results: r }; }
    if (b.op === "kc_claim") { const e = st.get("kc:" + b.k); if (e && (!e.e || e.e > Date.now())) return { ok: false, v: e.v }; st.set("kc:" + b.k, { v: String(b.v || "1"), e: Date.now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || [])) { const e = st.get("kc:" + k); if (e && (!e.e || e.e > Date.now())) m[k] = { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_del") { st.set("kc:" + b.k, { tomb: 1, e: Date.now() + 30 * 864e5 }); return { ok: true }; }
    return { ok: true };
  }
  const QUOTA = { idFromName: () => "page", get: () => ({ fetch: async (_u, o) => ({ json: async () => handle(JSON.parse(o.body)) }) }) };
  return { STATE, QUOTA, _store: store };
}
const AR_GOAL = "⚽ هدف! في الدقيقة 37\n\n🔸 النصر: 2\n🔸 الهلال: 0\n\n🏆 الدوري السعودي";
const AR_GOAL_NAMED = "⚽ هدف! محرز يسجل في الدقيقة 37\n\n🔸 الأهلي: 1\n🔸 الزمالك: 0";

// ---- C-EVK-08: evKey body formats + strips+ ----
ok("C-EVK-08 goal >=2 scorers: goal|day|teams|first", evKey("goal", "GOAL 37 Mahious scores\n🔸JSK: 1\n🔸MCA: 0", "2026-12-10") === "goal|2026-12-10|JSK|MCA|GOAL 37 Mahious scores");
ok("C-EVK-08 goal 1 scorer: goal|day|first", evKey("goal", "GOAL 37 Mahious scores for JSK", "2026-12-10") === "goal|2026-12-10|GOAL 37 Mahious scores for JSK");
ok("C-EVK-08 ko: ko|day|sorted pair", evKey("ko", "انطلاق المباراة: الهلال ضد النصر", "2026-12-10") === "ko|2026-12-10|النصر|الهلال");
ok("C-EVK-08 ft >=2 scorers keeps scores", evKey("ft", "FULL TIME\n🔸Real Madrid: 2\n🔸Barcelona: 1", "2026-12-10") === "ft|2026-12-10|Barcelona: 1|Real Madrid: 2");
ok("C-EVK-08 strips+ 90+4 -> 90p4", evKey("goal", "GOAL في الدقيقة 90+4 Mahious scores", "2026-12-10") === "goal|2026-12-10|GOAL في الدقيقة 90p4 Mahious scores");

// ---- C-EVK-09: goalEvKey canonical score key + migration read-only ----
ok("C-EVK-09 goalEvKey is FotMob id + post-goal score", goalEvKey("7000006", "3-0") === "ev:goal:fm7000006:3-0" && goalEvKey(7000024, "2-0") === "ev:goal:fm7000024:2-0");
ok("C-EVK-09 goalEvKey trims the score", goalEvKey("7000006", " 3-0 ") === "ev:goal:fm7000006:3-0");
ok("C-EVK-09 goalEvKeyOld is the minute key", goalEvKeyOld("7000006", 80) === "ev:goal:fm7000006:80");
ok("C-EVK-09 goalEvKeyOld is read-only in code", src.includes("const goalEvKeyOld = (fmId, min) => `ev:goal:fm${fmId}:${goalMin(min)}`;") && src.includes("PRE-DEPLOY minute key — migration READ only (never written)"));

// ---- C-TTL-04: evClaimTtl returns seconds; else-branch 30 min ----
ok("C-TTL-04 goal 48h seconds", evClaimTtl("goal") === 48 * 3600);
for (const k of ["ht", "ft", "red", "var", "pen"]) ok(`C-TTL-04 ${k} 6h seconds`, evClaimTtl(k) === 6 * 3600);
ok("C-TTL-04 ko 30 min seconds", evClaimTtl("ko") === 30 * 60);
ok("C-TTL-04 unknown kind falls to 30 min", evClaimTtl("bogus") === 30 * 60 && evClaimTtl("") === 30 * 60 && evClaimTtl(undefined) === 30 * 60);

// ---- C-TTL-05: ko:shared: TTL 6h via KO_SHARED_TTL ----
ok("C-TTL-05 KO_SHARED_TTL is 6h", /const KO_SHARED_TTL = 6 \* 3600;/.test(src));

// ---- C-MIN-06: claimMinKeys return contract ----
{
  const env = makeEnv();
  const k1 = await claimMinKeys(env, "goal", AR_GOAL, "test-actor", 48 * 3600, "", "2026-12-10");
  ok("C-MIN-06 nameless goal claims 3 keys (gm-1/gm/gm+1)", Array.isArray(k1) && k1.length === 3 && k1.every((k) => k.startsWith("ev:")), JSON.stringify(k1));
  const k2 = await claimMinKeys(env, "goal", AR_GOAL, "test-actor", 48 * 3600, "", "2026-12-10");
  ok("C-MIN-06 identical re-fire returns null (dup)", k2 === null);
  const ar38 = AR_GOAL.replace("37", "38");
  const k3 = await claimMinKeys(env, "goal", ar38, "test-actor", 48 * 3600, "", "2026-12-10");
  ok("C-MIN-06 1-minute-off re-report collides (null)", k3 === null);
  const kNoMin = await claimMinKeys(env, "goal", "⚽ هدف!\n\n🔸 النصر: 2\n🔸 الهلال: 0", "test-actor", 48 * 3600, "", "2026-12-10");
  ok("C-MIN-06 no minute -> empty array", Array.isArray(kNoMin) && kNoMin.length === 0, JSON.stringify(kNoMin));
}
{
  const env = makeEnv();
  const k1 = await claimMinKeys(env, "goal", AR_GOAL_NAMED, "test-actor", 48 * 3600, "", "2026-12-10");
  ok("C-MIN-06 named goal claims 3 keys (2 scorer + alias)", Array.isArray(k1) && k1.length === 3, JSON.stringify(k1));
  const k2 = await claimMinKeys(env, "goal", AR_GOAL_NAMED, "test-actor", 48 * 3600, "", "2026-12-10");
  ok("C-MIN-06 same-scorer re-fire returns null", k2 === null);
}

// ---- C-KO-07: koDropKey / koDropMark / koDroppedFor / gate #2 ----
ok("C-KO-07 koDropKey sorted pair", koDropKey("20261210", "Real Madrid", "Barcelona") === "ko:drop:20261210:barcelona:real madrid" && koDropKey("20261210", "Barcelona", "Real Madrid") === "ko:drop:20261210:barcelona:real madrid");
{
  const env = makeEnv();
  await koDropMark(env, "Real Madrid", "Barcelona", "20261210");
  ok("C-KO-07 koDropMark writes the marker", env._store.get("ko:drop:20261210:barcelona:real madrid") === "1");
  ok("C-KO-07 koDroppedFor same day", (await koDroppedFor(env, { home: "Real Madrid", away: "Barcelona" }, "20261210")) === true);
  ok("C-KO-07 koDroppedFor next day (yesterday check)", (await koDroppedFor(env, { home: "Real Madrid", away: "Barcelona" }, "20261211")) === true);
  ok("C-KO-07 koDroppedFor other fixture false", (await koDroppedFor(env, { home: "Sevilla", away: "Betis" }, "20261210")) === false);
  ok("C-KO-07 koDropMark TTL 6h in code", /expirationTtl: 21600/.test(src));
}
ok("C-KO-07 gate #2 is the ko_missing hold in run__0", /if \(koBad\) \{ await guardLog\(env, "ko_missing", ar, \[actor, kind, "ko-dropped-phantom"\]\); blockedAny = true; continue; \}/.test(src));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
