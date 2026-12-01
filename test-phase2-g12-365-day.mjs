// test-phase2-g12-365-day.mjs — Phase 2 g12 (g45-F02 + g46-F02, 2026-12-01).
// The 365Scores tennis leg fetches the dateless /web/games/current/ endpoint
// (always TODAY's games) but was called with a day-scoped cache key, so a
// catch-up call for yesterday returned today's games labelled as yesterday's.
// Fix: srcTnFetch365 refuses any day that is not today (returns null, so
// failover continues to ESPN); tennisTick only ever passes today.
// Run: node test-phase2-g12-365-day.mjs (exit 1 on any FAIL)
import {
  srcTennisDay, srcTnFetch365, subReset, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const today = ymd(new Date());
const yesterday = ymd(new Date(Date.now() - 86400000));

const S365_PAYLOAD = { games: [
  { id: 9000001, startTime: "2026-11-28T14:00:00+00:00", statusGroup: 2, statusText: "2nd Set", homeCompetitor: { id: 1, name: "Carlos Alcaraz", score: 1 }, awayCompetitor: { id: 2, name: "Jannik Sinner", score: 0 } },
  { id: 9000002, startTime: "2026-11-28T17:00:00+00:00", statusGroup: 1, statusText: "", homeCompetitor: { id: 3, name: "Novak Djokovic", score: -1 }, awayCompetitor: { id: 4, name: "Rafael Nadal", score: -1 } },
  { id: 9000003, startTime: "2026-11-28T11:00:00+00:00", statusGroup: 4, statusText: "Postponed", homeCompetitor: { id: 5, name: "Andy Murray", score: -1 }, awayCompetitor: { id: 6, name: "Stan Wawrinka", score: -1 } },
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
const payloadFor = (leg) => leg === "ls" ? { Stages: [] } : leg === "s365" ? S365_PAYLOAD : ESPN_PAYLOAD;
globalThis.fetch = async (url) => {
  const u = String(url);
  const leg = u.includes("livescore.com") ? "ls" : u.includes("365scores.com") ? "s365" : u.includes("site.api.espn.com") ? "espn" : null;
  if (!leg) return { ok: false, status: 404, json: async () => ({}) };
  calls[leg]++;
  const m = modes[leg];
  if (m === "throw") throw new Error("boom: " + leg);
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

// ---------- (1) direct leg: yesterday is refused, today answers ----------
{
  const env = fakeEnv();
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const r = await srcTnFetch365(env, yesterday);
  ok("365 leg refuses a non-today day (null, no fetch)", r === null && calls.s365 === 0, JSON.stringify(r) + " calls=" + JSON.stringify(calls));
  const t = await srcTnFetch365(env, today);
  ok("365 leg answers today (3 matches)", Array.isArray(t) && t.length === 3, JSON.stringify(t?.length));
  ok("365 leg fetched exactly once for today", calls.s365 === 1, JSON.stringify(calls));
  ok("365 leg did not cache anything under the yesterday key", !env._store.has(`srcTn:365:${yesterday}`), [...env._store.keys()].join(","));
}

// ---------- (2) day-level: a yesterday catch-up never sees 365's today games ----------
{
  const env = fakeEnv();
  setup({ ls: "500", s365: "ok", espn: "500" });
  const r = await srcTennisDay(env, yesterday);
  ok("srcTennisDay(yesterday) does not report success via 365scores", !(r.ok && r.via === "365scores"), JSON.stringify(r));
  ok("srcTennisDay(yesterday) reports failure (no leg could answer yesterday)", r.ok === false && r.via === "none", JSON.stringify(r));
  ok("365 endpoint was never fetched for yesterday", calls.s365 === 0, JSON.stringify(calls));
}

// ---------- (3) control: today still works end to end ----------
{
  const env = fakeEnv();
  setup({ ls: "500", s365: "ok", espn: "ok" });
  const r = await srcTennisDay(env, today);
  ok("srcTennisDay(today) still answers via 365scores when LiveScore fails", r.ok === true && r.via === "365scores" && r.matches.length === 3, JSON.stringify(r));
}

console.log(`\nphase2-g12-365-day: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
