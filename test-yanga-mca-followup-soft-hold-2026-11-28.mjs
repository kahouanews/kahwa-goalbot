// test-yanga-mca-followup-soft-hold-2026-11-28.mjs — Yanga–MCA follow-up wave 2, Opus Fix 2
// (Opus independent verdict, Jenny-verified 28 Nov 2026).
//
// RECONCILIATION (Opus Fix 2 vs deployed PR #95): PR #95 overrode INFERRED
// postponed-late immediately when ESPN said "in" — and that stands: the
// 8-min threshold Opus asked for is already implied there, because
// postponed-late can only exist when the KO is >15 min old
// (fixtureTruthDecide's inference rule). What #95 did NOT cover was the
// OTHER soft holds: a stale PRE-KO FotMob snapshot reads "not-started" (or
// "absent"/"unknown") for the first 15 min, and those held the KO with NO
// override at all — the Yanga KO would still have waited until T+15 even
// with #95 live. This fix extends the override to the soft holds, gated on
// ESPN saying "in" for 8+ min (past FotMob's normal lag). suspended/
// abandoned stay HARD holds (reason-based facts); reason-based
// postponed/cancelled still DROP (CRB–CSC protection untouched).
//
// Harness: truth-hold test's ESPN/FotMob stubs + fakeEnv.
// Run: node test-yanga-mca-followup-soft-hold-2026-11-28.mjs (exit 1 on any FAIL)
import {
  kickoffTick, koKey, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const YANGA = "Young Africans", MCA = "MC Alger";
const ESPN_ID = "401932181", FM_ID = 6530901;
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

let espnCafEvents = [];
let detailsMode = "not-started"; // live | not-started | postponed-late | reason-postponed | reason-suspended
let bundleMode = "present"; // present | absent | down
let bundleKoMs = Date.now();
const espnEv = (e) => ({
  id: e.id, date: new Date(e.koMs).toISOString(),
  status: { type: { state: e.st, name: e.st === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED", detail: e.detail || "" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
});
const fmBundleFor = (koMs) => {
  if (bundleMode === "absent") return { leagues: [{ name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [] }] };
  return {
    leagues: [
      { name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [
        { id: FM_ID, home: { name: YANGA }, away: { name: MCA }, status: { utcTime: new Date(koMs).toISOString(), started: false, ongoing: false, finished: false } },
      ] },
    ],
  };
};
const fmDetailsFor = (koMs) => {
  const base = { header: { teams: [{ name: YANGA, score: 0 }, { name: MCA, score: 0 }], status: { started: false, finished: false, utcTime: new Date(koMs).toISOString() } } };
  if (detailsMode === "live") base.header.status.started = true;
  if (detailsMode === "reason-postponed") base.header.status.reason = { longKey: "postponed", long: "Postponed", short: "PP" };
  if (detailsMode === "reason-suspended") base.header.status.reason = { longKey: "suspended", long: "Suspended", short: "SUSP" };
  return base;
};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/scoreboard/);
    const lg = m ? m[1] : "";
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: lg === "caf.champions" ? "CAF Champions League" : lg }], events: lg === "caf.champions" ? espnCafEvents.map(espnEv) : [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    if (bundleMode === "down") return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => fmBundleFor(bundleKoMs) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (String(id) !== String(FM_ID)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => fmDetailsFor(bundleKoMs) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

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
const setup = (koMinAgo, st = "in", detail = "") => {
  const now = Date.now();
  const koMs = now - koMinAgo * 60000;
  bundleKoMs = koMs;
  espnCafEvents = [{ id: ESPN_ID, home: YANGA, away: MCA, koMs, st, detail }];
  return { now, koMs };
};

// ---------- (1) not-started + ESPN in 10 min => override fires ----------
{
  const { koMs } = setup(10);
  detailsMode = "not-started"; bundleMode = "present";
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("C1 not-started + ESPN in 10 min => KO fires (why=flip)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  const lines = await guardLines(env);
  ok("C2 override is visible (ko_truth_override, FotMob not-started)", lines.some((l) => l.what === "ko_truth_override" && l.text.includes("not-started")), JSON.stringify(lines.map((l) => l.what + ": " + String(l.text).slice(0, 90))));
}

// ---------- (2) Auxerre fix 2026-11-29: not-started + ESPN in 5 min => FIRES immediately (no 8-min wait) ----------
{
  const { koMs } = setup(5);
  detailsMode = "not-started"; bundleMode = "present";
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("C3 not-started + ESPN in 5 min => KO fires immediately (why=flip)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  const lines = await guardLines(env);
  ok("C4 override line exists, no hold line (threshold gone)", lines.some((l) => l.what === "ko_truth_override") && !lines.some((l) => l.what === "ko_truth_hold"), JSON.stringify(lines.map((l) => l.what)));
}

// ---------- (3) suspended stays a HARD hold even at 20 min ----------
{
  const { koMs } = setup(20);
  detailsMode = "reason-suspended"; bundleMode = "present";
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("C5 suspended + ESPN in 20 min => HELD (skip=truth_suspended)", !!row && row.skip === "truth_suspended", JSON.stringify(row));
  const lines = await guardLines(env);
  ok("C6 no override for a suspended fixture", !lines.some((l) => l.what === "ko_truth_override"), JSON.stringify(lines.map((l) => l.what)));
}

// ---------- (4) absent + ESPN in 10 min => override fires ----------
{
  const { koMs } = setup(10);
  detailsMode = "not-started"; bundleMode = "absent";
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("C7 absent + ESPN in 10 min => KO fires (why=flip)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  const lines = await guardLines(env);
  ok("C8 override is visible (FotMob absent)", lines.some((l) => l.what === "ko_truth_override" && l.text.includes("absent")), JSON.stringify(lines.map((l) => l.what + ": " + String(l.text).slice(0, 90))));
}

// ---------- (5) FotMob outage (unknown) + ESPN in 10 min => override fires ----------
{
  const { koMs } = setup(10);
  detailsMode = "not-started"; bundleMode = "down";
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("C9 outage/unknown + ESPN in 10 min => KO fires (why=flip)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  await guardLines(env); // drain: this scenario logs ko_truth_override; the guard buffer is module-level, so an undrained line would leak into the NEXT scenario's flush
}

// ---------- (6) ESPN detail contradicts "in" => no override ----------
{
  const { koMs } = setup(10, "in", "Postponed");
  detailsMode = "not-started"; bundleMode = "present";
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  // koDecide kills it FIRST (L7280-7281: /postpon|cancel/i on stName/stDetail
  // => next "dead", why "dead") — the event never reaches the truth hold, so
  // the override's regex is defense-in-depth for this path, not the decider.
  ok("C10 ESPN detail 'Postponed' blocks the override (HELD as dead)", !!row && row.skip === "dead" && row.why === "dead", JSON.stringify(row));
  const lines = await guardLines(env);
  ok("C11 no override when ESPN's own detail contradicts live", !lines.some((l) => l.what === "ko_truth_override"), JSON.stringify(lines.map((l) => l.what)));
}

// ---------- (7) PR #95's postponed-late override is unchanged ----------
{
  const { koMs } = setup(20);
  detailsMode = "postponed-late"; bundleMode = "present";
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("C12 postponed-late + ESPN in 20 min => KO fires (PR #95 path)", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
  await guardLines(env); // drain: ko_truth_override line must not leak into C13/C14 via the shared guard buffer
}

// ---------- (8) reason-postponed still DROPS (CRB–CSC protection) ----------
{
  const { koMs } = setup(20);
  detailsMode = "reason-postponed"; bundleMode = "present";
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("C13 reason-postponed + ESPN in 20 min => DROPPED (truth_postponed)", !!row && row.skip === "truth_postponed", JSON.stringify(row));
  const lines = await guardLines(env);
  ok("C14 no override for a reason-based postponement", !lines.some((l) => l.what === "ko_truth_override"), JSON.stringify(lines.map((l) => l.what)));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
