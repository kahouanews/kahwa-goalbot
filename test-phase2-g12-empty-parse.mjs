// test-phase2-g12-empty-parse.mjs — Phase 2 g12 (g46-F01, 2026-12-01).
// srcTennisDay accepted ANY array from a leg — including [] from a broken
// parser — as a successful leg, so 365Scores/ESPN were never consulted, and
// the empty result was cached for 300 s (the cached [] read back as a hit).
// Fix: only a non-empty array counts as a successful leg for LiveScore and
// 365Scores; empty parses are never cached.
// 2026-12-03 (Wave 6 G2-P2-5, PR #385): the SAME rule now applies to the
// terminal ESPN leg — an all-empty day reports ok:false via "none" instead
// of ok:true via espn with 0 matches (case 3 below pins the new rule;
// #385's own regression test test-wave6-g2-p2-2026-12-03.mjs asserts it too).
// Run: node test-phase2-g12-empty-parse.mjs (exit 1 on any FAIL)
import {
  srcTennisDay, srcTnFetch365, subReset, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const today = ymd(new Date());

const LS_PAYLOAD = { Stages: [{ Sid: 1, Snm: "Davis Cup", Cnm: "Davis Cup", Events: [
  { Eid: "1923429", Eps: "Live", Esd: 1793412000, T1: [{ Nm: "Cameron Norrie" }], T2: [{ Nm: "Alejandro Jodar" }], Tr1: "1", Tr2: "0" },
] }] };
const S365_PAYLOAD = { games: [
  { id: 9000001, startTime: "2026-11-28T14:00:00+00:00", statusGroup: 2, statusText: "2nd Set", homeCompetitor: { id: 1, name: "Carlos Alcaraz", score: 1 }, awayCompetitor: { id: 2, name: "Jannik Sinner", score: 0 } },
] };
const ESPN_PAYLOAD = { events: [
  { id: "7000001", date: "2026-11-28T15:00:00Z", status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "2nd Set" } }, competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Carlos Alcaraz", id: "101" }, score: "1" },
    { homeAway: "away", team: { displayName: "Jannik Sinner", id: "102" }, score: "0" },
  ] }] },
] };

let modes = { ls: "ok", s365: "ok", espn: "ok" };
let calls = { ls: 0, s365: 0, espn: 0 };
const emptyFor = (leg) => leg === "ls" ? { Stages: [] } : leg === "s365" ? { games: [] } : { events: [] };
const payloadFor = (leg) => leg === "ls" ? LS_PAYLOAD : leg === "s365" ? S365_PAYLOAD : ESPN_PAYLOAD;
globalThis.fetch = async (url) => {
  const u = String(url);
  const leg = u.includes("livescore.com") ? "ls" : u.includes("365scores.com") ? "s365" : u.includes("site.api.espn.com") ? "espn" : null;
  if (!leg) return { ok: false, status: 404, json: async () => ({}) };
  calls[leg]++;
  const m = modes[leg];
  if (m === "500") return { ok: false, status: 500, json: async () => ({}) };
  if (m === "empty") return { ok: true, status: 200, json: async () => emptyFor(leg) };
  return { ok: true, status: 200, json: async () => payloadFor(leg) };
};

function fakeEnv(on = true) {
  const store = new Map();
  const captured = [];
  return {
    captured, _store: store, SRC_TENNIS: on ? "1" : "0",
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
const setup = (m) => { modes = { ...m }; calls = { ls: 0, s365: 0, espn: 0 }; subReset(0); };

// ---------- (1) empty LiveScore parse falls through to 365Scores ----------
{
  const env = fakeEnv();
  setup({ ls: "empty", s365: "ok", espn: "ok" });
  const r = await srcTennisDay(env, today);
  ok("empty LiveScore parse does not claim success (via is not livescore)", r.via !== "livescore", JSON.stringify(r));
  ok("failover reaches 365Scores with its matches", r.ok === true && r.via === "365scores" && r.matches.length === 1, JSON.stringify(r));
}

// ---------- (2) empty LiveScore + empty 365Scores falls through to ESPN ----------
{
  const env = fakeEnv();
  setup({ ls: "empty", s365: "empty", espn: "ok" });
  const r = await srcTennisDay(env, today);
  ok("empty first two legs fall through to ESPN", r.ok === true && r.via === "espn" && r.matches.length === 1, JSON.stringify(r));
}

// ---------- (3) all legs empty: NO leg accepts [] — ok:false via none ----------
// 2026-12-03 (Wave 6 G2-P2-5, PR #385): the terminal ESPN leg follows the
// same g46-F01 rule as LiveScore/365 — an empty parse is not a successful
// leg, so an all-empty day reports ok:false via "none" (worker.js
// srcTennisDay). The old expectation (ok:true via espn, 0 matches) pinned
// the pre-#385 behaviour.
{
  const env = fakeEnv();
  setup({ ls: "empty", s365: "empty", espn: "empty" });
  const r = await srcTennisDay(env, today);
  ok("all-empty day is accepted by NO leg (ok:false, via none, 0 matches)", r.ok === false && r.via === "none" && r.matches.length === 0, JSON.stringify(r));
}

// ---------- (4) empty parses are never cached; non-empty results are ----------
{
  const env = fakeEnv();
  setup({ ls: "empty", s365: "ok", espn: "ok" });
  await srcTennisDay(env, today);
  ok("empty LiveScore parse left no cache entry", !env._store.has(`srcTn:ls:${today}`), [...env._store.keys()].join(","));
  ok("non-empty 365Scores parse was cached", env._store.has(`srcTn:365:${today}`), [...env._store.keys()].join(","));
  const callsBefore = { ...calls };
  const r2 = await srcTennisDay(env, today);
  ok("second tick re-fetches LiveScore (no cached []) but reuses the 365 cache", calls.ls === callsBefore.ls + 1 && calls.s365 === callsBefore.s365 && r2.via === "365scores", JSON.stringify(calls));
  const env3 = fakeEnv();
  setup({ ls: "ok", s365: "empty", espn: "ok" });
  const empty365 = await srcTnFetch365(env3, today);
  ok("direct 365 fetch of an empty payload returns [] (not null)", Array.isArray(empty365) && empty365.length === 0, JSON.stringify(empty365));
  ok("direct empty 365 fetch wrote no cache entry", !env3._store.has(`srcTn:365:${today}`), [...env3._store.keys()].join(","));
}

console.log(`\nphase2-g12-empty-parse: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
