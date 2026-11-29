// test-yanga-mca-truth-hold-2026-11-28.mjs — Yanga–MCA KO miss, Fixes 1+4
// (Fable diagnosis, Jenny-verified 28 Nov 2026).
//
// The incident: Young Africans vs MC Alger, CAF CL, KO 14:00 CET 28 Nov.
// The detector kept re-firing but fixtureTruth HELD the KO on inferred
// "postponed-late" (stale FotMob snapshot: started=false + KO passed >15 min
// => postponed-late, unknown, never contradicted) while ESPN already said
// live. The KO posted at T+29:47 — 13 s before the 30-min MAX_AGE window
// shut. The hold was doubly silent: no guardLog in the hold branch, and
// "truth_*" reasons are not in TICK_SKIP_LOG.
//
// Fix 4 (contract): every hold emits a throttled ko_truth_hold line; an
// ESPN-in / fmStarted live signal overrides INFERRED postponed-late only.
// Reason-based postponed/cancelled still DROP (CRB–CSC phantom protection).
// Fix 1 (P0): a truth-held KO keeps the 90-min ceiling (KO_TRUTH_RESCUE_MS),
// via a PERSISTENT ko:held: marker — a module-level Set would die with the
// Worker isolate, and the hold branch writes no state (next=prev).
//
// Harness: the Boca playoff-signal test's mocked ESPN scoreboard + FotMob
// bundle/details, with the REAL Yanga–MCA shape (ESPN id 401932181, CAF CL).
// Run: node test-yanga-mca-truth-hold-2026-11-28.mjs (exit 1 on any FAIL)
import {
  kickoffTick, koFetchDay, koKey, koHeldKey, KO_TRUTH_RESCUE_MS, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const YANGA = "Young Africans", MCA = "MC Alger";
const ESPN_ID = "401932181", FM_ID = 6530901;
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

// ---------- mocked network: ESPN scoreboard + FotMob bundle/details ----------
let espnCafEvents = []; // set per scenario: [{id, home, away, koMs, st, detail}]
let detailsMode = "live"; // live | postponed-late | not-started | reason-postponed
const espnEv = (e) => ({
  id: e.id, date: new Date(e.koMs).toISOString(),
  status: { type: { state: e.st, name: e.st === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED", detail: e.detail || "" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
});
const fmBundleFor = (koMs, started) => ({
  leagues: [
    { name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [
      { id: FM_ID, home: { name: YANGA }, away: { name: MCA }, status: { utcTime: new Date(koMs).toISOString(), started, ongoing: started, finished: false } },
    ] },
  ],
});
let bundleKoMs = Date.now(), bundleStarted = false;
const fmDetailsFor = (koMs) => {
  const base = { header: { teams: [{ name: YANGA, score: 0 }, { name: MCA, score: 0 }], status: { started: false, finished: false, utcTime: new Date(koMs).toISOString() } } };
  if (detailsMode === "live") base.header.status.started = true;
  if (detailsMode === "reason-postponed") base.header.status.reason = { longKey: "postponed", long: "Postponed", short: "PP" };
  return base;
};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/scoreboard/);
    const lg = m ? m[1] : "";
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: lg === "caf.champions" ? "CAF Champions League" : lg }], events: lg === "caf.champions" ? espnCafEvents.map(espnEv) : [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => fmBundleFor(bundleKoMs, bundleStarted) };
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (String(id) !== String(FM_ID)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => fmDetailsFor(bundleKoMs) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

// ---------- mock env (Boca harness shape + delete, for the held-marker cleanup) ----------
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const captured = [];
  return {
    captured, _store: store,
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
async function guardLines(env) {
  await guardFlush(env);
  const put = env.captured.find(([k]) => k === "guard:log");
  return put ? JSON.parse(put[1]) : [];
}
const koStateKey = (id, koMs) => koKey({ date: new Date(koMs).toISOString(), id });
const setup = (koMinAgo, st = "in") => {
  const now = Date.now();
  const koMs = now - koMinAgo * 60000;
  bundleKoMs = koMs;
  espnCafEvents = [{ id: ESPN_ID, home: YANGA, away: MCA, koMs, st, detail: st === "in" ? `${koMinAgo}'` : "" }];
  return { now, koMs };
};

// ---------- (0) constants + key shape ----------
ok("KO_TRUTH_RESCUE_MS is 90 min", KO_TRUTH_RESCUE_MS === 90 * 60 * 1000, String(KO_TRUTH_RESCUE_MS));
ok("koHeldKey is day+id scoped", koHeldKey("20261128", "401932181") === "ko:held:20261128:401932181", koHeldKey("20261128", "401932181"));

// ---------- (1) Fix 4 override: ESPN "in" + unknown (ex-postponed-late) => KO proceeds ----------
// The live incident shape: KO 20 min ago, ESPN says in, FotMob details say
// started=false with no reason (stale snapshot) => unknown (2026-11-29 Auxerre
// fix: the postponed-late inference is gone — a stale snapshot is unknown).
{
  const { koMs } = setup(20);
  detailsMode = "postponed-late"; bundleStarted = false;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("A1 unknown (ex-postponed-late) + ESPN in => KO fires (why=flip)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  ok("A2 override is visible (ko_truth_override line)", (await guardLines(env)).some((l) => l.what === "ko_truth_override" && l.text.includes("Young Africans")), JSON.stringify((await guardLines(env)).map((l) => l.what)));
  ok("A3 no held marker is written on the override path", !env._store.has(koHeldKey(ymdOf(koMs), ESPN_ID)));
}

// ---------- (2) Fix 4 guard: reason-based postponed still DROPS (CRB–CSC protection) ----------
{
  const { koMs } = setup(20);
  detailsMode = "reason-postponed"; bundleStarted = false;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("B1 reason-postponed still drops (skip=truth_postponed)", !!row && row.skip === "truth_postponed" && !row.message, JSON.stringify(row));
  ok("B2 drop is logged (truth_postponed line)", (await guardLines(env)).some((l) => l.what === "truth_postponed"), JSON.stringify((await guardLines(env)).map((l) => l.what)));
}

// ---------- (3) Auxerre fix 2026-11-29: not-started + ESPN in FIRES immediately ----------
// KO 5 min ago, ESPN in, FotMob details not-started (KO passed <15 min, no
// reason) — the 8-min wait is gone, so the live signal wins at once and the KO
// proceeds (the old rule held it under the lag). Non-dry: the KO reaches the
// publish step and fails there (make_failed — no publish stubs in this env),
// which proves it passed the truth gate; no held marker is written.
{
  const { koMs } = setup(5);
  detailsMode = "not-started"; bundleStarted = false;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, false);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("C1 not-started + ESPN in 5 min => KO fires past the truth gate (why=flip, publish-step make_failed)", !!row && row.why === "flip" && row.skip === "make_failed" && !row.message, JSON.stringify(row));
  const lines = await guardLines(env);
  ok("C2 override is visible (ko_truth_override line, actor espn)", lines.some((l) => l.what === "ko_truth_override" && l.text.includes("not-started")), JSON.stringify(lines.map((l) => l.what)));
  ok("C3 no held marker is written on the override path", !env._store.has(koHeldKey(ymdOf(koMs), ESPN_ID)), [...env._store.keys()].join(","));
  ok("C4 ko state stays pre on publish failure (next=prev, retry next tick)", env._store.get(koStateKey(ESPN_ID, koMs)) === "pre");
}

// ---------- (4) Fix 1: held KO keeps the 90-min ceiling (flip path, dry) ----------
// KO 45 min ago, FotMob live now. Without the marker the flip dies stale;
// with the marker it fires.
{
  const { koMs } = setup(45);
  detailsMode = "live"; bundleStarted = true;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre", [koHeldKey(ymdOf(koMs), ESPN_ID)]: "1" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("D1 held KO at 45 min fires (why=flip, not stale)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
}
{
  const { koMs } = setup(45);
  detailsMode = "live"; bundleStarted = true;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("D2 control: unheld KO at 45 min still dies stale", !!row && row.skip === "stale" && !row.message, JSON.stringify(row));
}
{
  const { koMs } = setup(100);
  detailsMode = "live"; bundleStarted = true;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre", [koHeldKey(ymdOf(koMs), ESPN_ID)]: "1" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("D3 bound: held KO at 100 min still dies stale (90-min ceiling)", !!row && row.skip === "stale" && !row.message, JSON.stringify(row));
}

// ---------- (5) Fix 1: held KO rescue from already_in (dry) ----------
{
  const { koMs } = setup(45);
  detailsMode = "live"; bundleStarted = true;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "in", [koHeldKey(ymdOf(koMs), ESPN_ID)]: "1" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("E1 held rescue at 45 min fires (why=rescue_no_ko)", !!row && row.why === "rescue_no_ko" && !row.skip && !!row.message, JSON.stringify(row));
}
{
  const { koMs } = setup(45);
  detailsMode = "live"; bundleStarted = true;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "in" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("E2 control: unheld rescue at 45 min stays already_in", !!row && row.skip === "already_in" && !row.message, JSON.stringify(row));
}

// ---------- (6) Fix 1: the marker is read, not assumed — a fresh KO is untouched ----------
{
  const { koMs } = setup(5);
  detailsMode = "live"; bundleStarted = true;
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("F1 fresh KO at 5 min fires with no marker (30-min rule unchanged)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
}

console.log(`\nyanga-mca-truth-hold: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
