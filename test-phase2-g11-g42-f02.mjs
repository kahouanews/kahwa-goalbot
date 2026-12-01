// test-phase2-g11-g42-f02.mjs — Round 3 g11 (g42-F02, 2026-12-01).
// srcF1Standings stamped the "fetched today" day guard on the Jolpica 429
// path, pinning the stale cached standings for ~24h even though Jolpica's
// limit is hourly — and f1Tick's summary/guard line never surfaced the
// staleness. Fix: a 429 must not stamp the day key (next tick retries), and
// f1Tick surfaces standingsStale in its summary + guard line.
// Run: node test-phase2-g11-g42-f02.mjs (exit 1 on any FAIL)
import { srcF1Standings, f1Tick, subReset, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const JOLPICA_STANDINGS = { MRData: { StandingsTable: { season: "2026", round: "21", StandingsLists: [{ DriverStandings: [
  { position: "1", points: "402", wins: "9", Driver: { givenName: "Andrea Kimi", familyName: "Antonelli" }, Constructors: [{ name: "Mercedes" }] },
] }] } } };
const JOLPICA_RESULTS = { MRData: { RaceTable: { season: "2026", round: "21", Races: [{ raceName: "Las Vegas Grand Prix", date: "2026-11-22", Results: [
  { position: "1", points: "25", Driver: { givenName: "Max", familyName: "Verstappen" }, Constructor: { name: "Red Bull" }, grid: "1", laps: "50", status: "Finished", Time: { millis: "5259624", time: "1:27:39.624" } },
] }] } } };

let standingsMode = "ok";
let calls = [];
const resp = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });
globalThis.fetch = async (url) => {
  const u = String(url);
  calls.push(u);
  if (u.includes("driverStandings.json")) {
    if (standingsMode === "429") return resp(429, {});
    return resp(200, JOLPICA_STANDINGS);
  }
  if (u.includes("/results.json")) return resp(200, JOLPICA_RESULTS);
  return resp(404, {});
};

function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const captured = [];
  return {
    captured, _store: store, SRC_F1: "1",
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
async function allGuardLines(env) {
  await guardFlush(env);
  return env.captured.filter(([k]) => k === "guard:log").flatMap(([, v]) => { try { return JSON.parse(v); } catch { return []; } });
}
const todayStr = () => new Date().toISOString().slice(0, 10);
const yesterdayStr = () => new Date(Date.now() - 86400000).toISOString().slice(0, 10);

// 429 with a cached copy: stale copy served, day key NOT stamped, next tick retries.
{
  standingsMode = "429"; calls = [];
  const seeded = [{ pos: 1, driver: "Andrea Kimi Antonelli", pts: 402, wins: 9 }];
  const env = fakeEnv({ "src:f1:standings": JSON.stringify(seeded), "src:f1:standings:day": yesterdayStr() });
  subReset(env, 0);
  const a = await srcF1Standings(env, "2026");
  ok("F02-1 429 with cache still serves the stale copy (ok, stale true)", a.ok === true && a.cached === true && a.stale === true && a.standings[0].driver === "Andrea Kimi Antonelli", JSON.stringify(a));
  ok("F02-2 429 does NOT stamp the day guard (day key stays yesterday)", env._store.get("src:f1:standings:day") === yesterdayStr(), "day=" + env._store.get("src:f1:standings:day"));
  const callsAfterFirst = calls.length;
  standingsMode = "ok";
  const b = await srcF1Standings(env, "2026");
  ok("F02-3 next tick retries Jolpica instead of taking the pinned day-guard early return", calls.length > callsAfterFirst && b.ok === true && b.cached === false && b.standings[0].pts === 402, "calls=" + calls.length + " vs " + callsAfterFirst + " " + JSON.stringify(b).slice(0, 150));
}

// f1Tick surfaces the staleness in its summary + guard line.
{
  standingsMode = "429"; calls = [];
  const seeded = [{ pos: 1, driver: "Andrea Kimi Antonelli", pts: 402, wins: 9 }];
  const env = fakeEnv({ "src:f1:standings": JSON.stringify(seeded), "src:f1:standings:day": yesterdayStr() });
  subReset(env, 0);
  const s = await f1Tick(env, { season: "2026", round: "21", sessionKey: 9854 });
  ok("F02-4 f1Tick summary surfaces standingsStale on a 429-served cache", s.ok === true && s.standingsStale === true && s.standingsCached === true, JSON.stringify(s));
  const lines = await allGuardLines(env);
  ok("F02-5 f1Tick guard line names the staleness", lines.some((l) => l.what === "src_f1_tick" && /stale/.test(l.text || "")), JSON.stringify(lines.map((l) => l.what + ":" + (l.text || ""))));
}

// Control: fresh fetch still stamps the day guard.
{
  standingsMode = "ok"; calls = [];
  const env = fakeEnv();
  subReset(env, 0);
  const a = await srcF1Standings(env, "2026");
  ok("F02-6 control: fresh fetch still stamps the day guard", a.ok === true && a.cached === false && env._store.get("src:f1:standings:day") === todayStr(), "day=" + env._store.get("src:f1:standings:day"));
}

console.log(`\nphase2-g11-g42-f02: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
