// test-perfile-g84-tick-skip-log-gaps-2026-11-30.mjs — g84-F01 (Phase 2, slice g03).
//
// logTickSkips exact-matched e.skip against TICK_SKIP_LOG, so 12 skip values
// produced on the logged ko/mc/lineup paths left ZERO guard lines — the exact
// silent-loss mode the 24 Nov Botafogo radical fix was built to kill. The fix
// adds the five enumerable literals ("budget", "suspended", "abandoned",
// "no_teams", "card_retry") to the set and accepts the dynamic
// "refused:<kind>" / "send2:<why>" families from lineupSkipOf by prefix.
//
// Harness: test-yanga-mca-ko-logging-2026-11-28.mjs makeDo + makeEnv +
// guardLines (verbatim shape). Run: node test-perfile-g84-tick-skip-log-gaps-2026-11-30.mjs
import {
  logTickSkips, koDecide, lineupSkipOf, guardFlush, wrapState,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- DO stub (ko-status-gate makeDo, verbatim shape) ----------
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _st: st };
}
function makeEnv(vars = {}, initial = {}) {
  const store = new Map(Object.entries(initial));
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return v; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", MAKE_WEBHOOK: "https://example.invalid/make", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}
async function guardLines(env) {
  await guardFlush(env);
  const v = await env.STATE.get("guard:log");
  return v ? JSON.parse(v) : [];
}

const KO_PAIRS = [
  ["Young Africans", "MC Alger"], ["MC Alger", "Al Ahly"], ["CR Belouizdad", "JS Kabylie"],
  ["USM Alger", "ES Sétif"], ["Espérance de Tunis", "Pyramids"], ["Al Hilal", "Al Nassr"],
  ["Wydad AC", "Raja CA"], ["Zamalek", "Al Ahly"],
];

// ---------- (1) All 12 dropped skip values now surface ----------
{
  const env = makeEnv({});
  await guardFlush(env);
  const koSkips = ["budget", "suspended", "abandoned", "no_teams"];
  await logTickSkips(env, "ko", koSkips.map((skip, i) => ({ home: KO_PAIRS[i][0], away: KO_PAIRS[i][1], lg: "caf.champions", skip })));
  const luSkips = ["card_retry", "refused:banned", "refused:day_cap", "send2:budget", "send2:make_cap", "send2:make_failed", "send2:guard_block", "send2:quota_skip"];
  await logTickSkips(env, "lineup", luSkips.map((skip, i) => ({ home: KO_PAIRS[i][0], away: KO_PAIRS[i][1], lg: "caf.champions", skip })));
  const lines = await guardLines(env);
  const koTexts = lines.filter((l) => l.what === "ko_skip").map((l) => l.text);
  const luTexts = lines.filter((l) => l.what === "lineup_skip").map((l) => l.text);
  for (const s of koSkips) ok(`G84-1 ko skip=${s} surfaces as ko_skip`, koTexts.some((t) => t.includes("skip=" + s)), JSON.stringify(koTexts));
  for (const s of luSkips) ok(`G84-2 lineup skip=${s} surfaces as lineup_skip`, luTexts.some((t) => t.includes("skip=" + s)), JSON.stringify(luTexts));
}

// ---------- (2) Controls: cap still surfaces; terminal + truth_postponed stay dropped ----------
{
  const env = makeEnv({});
  await guardFlush(env);
  await logTickSkips(env, "ko", [
    { home: "Young Africans", away: "MC Alger", lg: "caf.champions", skip: "cap" },
    { home: "MC Alger", away: "Al Ahly", lg: "caf.champions", skip: "terminal" },
    { home: "CR Belouizdad", away: "JS Kabylie", lg: "caf.champions", skip: "truth_postponed" },
  ]);
  const lines = await guardLines(env);
  const texts = lines.filter((l) => l.what === "ko_skip").map((l) => l.text);
  ok("G84-3 control cap still surfaces", texts.some((t) => t.includes("skip=cap")), JSON.stringify(texts));
  ok("G84-4 control terminal stays dropped", !texts.some((t) => t.includes("skip=terminal")), JSON.stringify(texts));
  ok("G84-5 control truth_postponed stays dropped", !texts.some((t) => t.includes("skip=truth_postponed")), JSON.stringify(texts));
}

// ---------- (3) Producer asserts: the 12 values really are produced ----------
{
  const sus = koDecide(null, { home: "A", away: "B", st: "in", stName: "STATUS_SUSPENDED", stDetail: "" });
  ok("G84-6 koDecide suspended match -> why=suspended", sus && sus.why === "suspended", JSON.stringify(sus));
  const ab = koDecide(null, { home: "A", away: "B", st: "in", stName: "", stDetail: "Abandoned" });
  ok("G84-7 koDecide abandoned match -> why=abandoned", ab && ab.why === "abandoned", JSON.stringify(ab));
  const nt = koDecide(null, { home: "", away: "B", st: "in" });
  ok("G84-8 koDecide missing home -> why=no_teams", nt && nt.why === "no_teams", JSON.stringify(nt));
  ok("G84-9 lineupSkipOf refused/banned -> refused:banned", lineupSkipOf({ why: "refused", refusedKind: "banned" }).skip === "refused:banned");
  ok("G84-10 lineupSkipOf refused/day_cap -> refused:day_cap", lineupSkipOf({ why: "refused", refusedKind: "day_cap" }).skip === "refused:day_cap");
  ok("G84-11 lineupSkipOf budget -> send2:budget", lineupSkipOf({ why: "budget" }).skip === "send2:budget");
  ok("G84-12 lineupSkipOf make_cap -> send2:make_cap", lineupSkipOf({ why: "make_cap" }).skip === "send2:make_cap");
  ok("G84-13 lineupSkipOf make_failed -> send2:make_failed", lineupSkipOf({ why: "make_failed" }).skip === "send2:make_failed");
  ok("G84-14 lineupSkipOf guard_block -> send2:guard_block", lineupSkipOf({ why: "guard_block" }).skip === "send2:guard_block");
  ok("G84-15 lineupSkipOf quota_skip -> send2:quota_skip", lineupSkipOf({ why: "quota_skip" }).skip === "send2:quota_skip");
}

console.log(`\nperfile-g84-tick-skip-log-gaps: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
