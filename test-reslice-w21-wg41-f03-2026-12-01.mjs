// test-reslice-w21-wg41-f03-2026-12-01.mjs — wg41-F03: cxStandings' KV put
// sat OUTSIDE the fetch try/catch, so a throwing put discarded freshly
// fetched standings and propagated out of an {err}-contract function.
// Patched: the put is wrapped — a cache-write failure never throws, and
// the fresh data is used.
// (A) FAILs on pristine (throws), PASSes patched; (B)/(C) pins pass on both.
// Run: node test-reslice-w21-wg41-f03-2026-12-01.mjs (exit 1 on any FAIL)
import { cxStandings } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
const entry = (id, en, rank) => ({ team: { id, displayName: en, logos: [{ href: "" }] },
  stats: [{ name: "rank", value: rank }, { name: "gamesPlayed", value: 6 }, { name: "wins", value: 3 }, { name: "ties", value: 0 },
    { name: "losses", value: 3 }, { name: "pointsFor", value: 10 }, { name: "pointsAgainst", value: 8 },
    { name: "pointDifferential", value: 2 }, { name: "points", value: 9 }],
  note: { description: "" } });
const STANDINGS = { children: [{ name: "Group A", standings: { entries: ["Algeria", "Egypt", "Morocco", "Tunisia"].map((en, i) => entry(String(i + 1), en, i + 1)) } }], seasons: [{ year: 2026 }] };
function fakeEnv(throwCxst = false) {
  const m = new Map();
  return { STATE: { get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { if (throwCxst && String(k).startsWith("cxst:")) throw new Error("kv down"); m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } } };
}
const C = { lg: "caf.nations_qual" };

// (A) STATE.put throws for the cxst: key -> patched still returns fresh data, pristine throws
{
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; return jsonResp(STANDINGS); };
  let r, threw = null;
  try { r = await cxStandings(fakeEnv(true), C, true); } catch (e) { threw = e; }
  check("(A) throwing cache put -> {groups, year} from fresh data (not a throw)", !threw && r && !r.err && r.groups && r.groups.length === 1 && r.groups[0].rows.length === 4 && r.year === 2026,
    threw ? "threw " + threw.message : JSON.stringify(r).slice(0, 300));
  globalThis.fetch = realFetch;
}
// (B) pin: a succeeding put still caches (second call reads the cache, no second fetch)
{
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; return jsonResp(STANDINGS); };
  const env = fakeEnv(false);
  const r1 = await cxStandings(env, C, true);
  const r2 = await cxStandings(env, C, false);
  check("(B) second call served from cache (1 fetch total)", fetches === 1 && r1 && !r1.err && r2 && !r2.err && r2.groups.length === 1, "fetches=" + fetches);
  globalThis.fetch = realFetch;
}
// (C) pin: HTTP non-ok still returns {err: "standings http …"}
{
  globalThis.fetch = async () => new Response("err", { status: 500 });
  let r, threw = null;
  try { r = await cxStandings(fakeEnv(false), C, true); } catch (e) { threw = e; }
  check("(C) HTTP 500 -> {err: 'standings http 500'}", !threw && r && r.err === "standings http 500", threw ? "threw " + threw.message : JSON.stringify(r));
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
