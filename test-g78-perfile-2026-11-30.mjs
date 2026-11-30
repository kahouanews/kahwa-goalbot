// test-g78-perfile-2026-11-30.mjs — g78 per-file fixes (goalbot worker.js part 78, live L7945–L8061 at fad82874)
// F1: espnEvents — a throwing sb: cache put must not lose the computed events.
// F2: espnEvents — TSDB KO check must also run when FotMob returns [] (ESPN sole source in effect).
// F3: espnIdFor — an ESPN error status must not cache "miss" (JSON error body used to poison it 15 min).
// F4: blocklist comment rewrite (doc only, verified by reading truthBlockKeyFm/truthBlockWrite — no test).
// Run: node test-g78-perfile-2026-11-30.mjs (exit 1 on any FAIL)
import { espnEvents, espnIdFor, subReset } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const resp = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });
const YMD = "20261128";
const espnEvent = (date) => ({ id: "777001", date, status: { type: { state: "pre" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Eritrea" } },
    { homeAway: "away", team: { displayName: "Guinea" } } ] }] });
const tsdbEvent = (ts) => ({ event: [{ strHomeTeam: "Eritrea", strAwayTeam: "Guinea", dateEvent: "2026-11-28", strTimestamp: ts }] });

function fakeEnv({ putThrows = false } = {}) {
  const store = new Map(); const puts = [];
  return { _store: store, puts,
    STATE: {
      get: async (k, fmt) => { if (!store.has(k)) return null; const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } } return v; },
      put: async (k, v, opts) => { puts.push({ k, v: String(v), opts }); if (putThrows) throw new Error("KV down"); store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    } };
}

// FotMob reachable but zero matches (fb = []), ESPN one event, TSDB corrects its KO 17:00Z -> 16:00Z.
const mockFmEmptyEspnTsdb = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) return resp(200, { leagues: [] });
  if (u.includes("site.api.espn.com")) return resp(200, { events: [espnEvent("2026-11-28T17:00:00Z")] });
  if (u.includes("thesportsdb.com")) return resp(200, tsdbEvent("2026-11-28T16:00:00"));
  return resp(404, {});
};

// ---------- F1: throwing cache put must not lose the events ----------
{
  subReset(0);
  globalThis.fetch = mockFmEmptyEspnTsdb;
  const env = fakeEnv({ putThrows: true });
  let threw = false, ev = null;
  try { ev = await espnEvents(env, "eng.1", YMD); } catch { threw = true; }
  ok("g78-F1 espnEvents returns the computed event when the sb: cache put throws", !threw && Array.isArray(ev) && ev.length === 1 && ev[0].home === "Eritrea", JSON.stringify({ threw, n: ev?.length }));
}

// ---------- F2: FotMob [] -> TSDB KO check runs, corrects 17:00Z to 16:00Z ----------
{
  subReset(0);
  globalThis.fetch = mockFmEmptyEspnTsdb;
  const env = fakeEnv();
  const ev = await espnEvents(env, "eng.1", YMD);
  ok("g78-F2 FotMob [] + ESPN 17:00Z + TSDB 16:00Z -> KO corrected to 16:00Z with koDisputed",
    ev.length === 1 && ev[0].date === "2026-11-28T16:00:00.000Z" && ev[0].koDisputed === true, JSON.stringify({ date: ev[0]?.date, koDisputed: ev[0]?.koDisputed }));
}
{
  // Control: TSDB agrees with ESPN -> date untouched, no flag (the gate runs but changes nothing).
  subReset(0);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return resp(200, { leagues: [] });
    if (u.includes("site.api.espn.com")) return resp(200, { events: [espnEvent("2026-11-28T17:00:00Z")] });
    if (u.includes("thesportsdb.com")) return resp(200, tsdbEvent("2026-11-28T17:00:00"));
    return resp(404, {});
  };
  const env = fakeEnv();
  const ev = await espnEvents(env, "eng.1", YMD);
  ok("g78-F2-control TSDB agrees (17:00Z) -> KO untouched, no koDisputed",
    ev.length === 1 && String(ev[0].date).startsWith("2026-11-28T17:00:00") && !ev[0].koDisputed, JSON.stringify({ date: ev[0]?.date }));
}

// ---------- F3: espnIdFor error status caches nothing; 200 behaviour preserved ----------
{
  subReset(0);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("site.api.espn.com")) return resp(429, { error: "rate limited" });
    return resp(404, {});
  };
  const env = fakeEnv();
  const id = await espnIdFor(env, "eng.1", YMD, "Eritrea", "Guinea");
  ok("g78-F3a 429 with JSON error body -> \"\" and NO \"miss\" cached", id === "" && !env.puts.some((p) => p.v === "miss"), JSON.stringify({ id, puts: env.puts }));
}
{
  subReset(0);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("site.api.espn.com")) return resp(200, { events: [{ id: "999", competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: "France" } }, { homeAway: "away", team: { displayName: "Italy" } } ] }] }] });
    return resp(404, {});
  };
  const env = fakeEnv();
  const id = await espnIdFor(env, "eng.1", YMD, "Eritrea", "Guinea");
  ok("g78-F3b 200 no-match still caches \"miss\" for 15 min", id === "" && env.puts.some((p) => p.v === "miss" && p.opts?.expirationTtl === 900), JSON.stringify({ id, puts: env.puts }));
}
{
  subReset(0);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("site.api.espn.com")) return resp(200, { events: [espnEvent("2026-11-28T17:00:00Z")] });
    return resp(404, {});
  };
  const env = fakeEnv();
  const id = await espnIdFor(env, "eng.1", YMD, "Eritrea", "Guinea");
  ok("g78-F3c 200 match returns the ESPN id and caches it 6h", id === "777001" && env.puts.some((p) => p.v === "777001" && p.opts?.expirationTtl === 21600), JSON.stringify({ id, puts: env.puts }));
}

console.log(`\ntest-g78-perfile: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
