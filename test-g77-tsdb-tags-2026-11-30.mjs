// test-g77-tsdb-tags-2026-11-30.mjs — g77-resume regression tests (goalbot part 77).
//
// F1 (B): tsdbEvents KV-put failure must not discard fetched events — the put is
//   isolated, so a put throw leaves the fetched day in hand (re-fetched next tick).
// F2 (B): tagsRoute POST with a corrupt stored tags:dict must not throw — falls
//   back to TAGS_SEED (like tagsLoad) so an admin can publish a valid replacement,
//   and the corrupt bytes are NOT preserved as last-known-good.
// F2b/F2c (C): tagsRoute GET ?log=1 / ?lkg=1 with corrupt stored values must return
//   200 with an empty log / null dict instead of throwing (500).
//
// Run: node test-g77-tsdb-tags-2026-11-30.mjs   (exit 1 on any FAIL)
import { srcFbFetchTsdb, tagsRoute, tagsReset, TAGS_SEED } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TSDB_EVENTS = { events: [
  { idEvent: "2000001", dateEvent: "2026-11-28", strTime: "17:00:00", strHomeTeam: "JS Kabylie", strAwayTeam: "MC Alger", intHomeScore: "1", intAwayScore: "1" },
  { idEvent: "2000002", dateEvent: "2026-11-28", strTime: "19:30:00", strHomeTeam: "USM Alger", strAwayTeam: "MC Oran", intHomeScore: null, intAwayScore: null },
] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (String(url).includes("thesportsdb.com")) return { ok: true, json: async () => TSDB_EVENTS };
  return { ok: false, status: 404, json: async () => ({}) };
};

const memEnv = (overrides = {}) => {
  const m = new Map();
  return { STATE: {
    get: async (k) => m.get(k) ?? null,
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
    _m: m,
  }, ...overrides };
};

// ---------- F1 ----------
{
  // put always throws: fetched events must still be returned, not discarded.
  const env = memEnv();
  env.STATE.put = async () => { throw new Error("KV down"); };
  const games = await srcFbFetchTsdb(env, "20261128");
  check("F1 put-throw: leg still returns the 2 fetched games", Array.isArray(games) && games.length === 2, JSON.stringify(games));
  check("F1 put-throw: games map to JS Kabylie/MC Alger + USM Alger/MC Oran",
    games && games[0].home === "JS Kabylie" && games[0].away === "MC Alger" && games[1].home === "USM Alger",
    JSON.stringify(games));
}
{
  // normal env: games returned AND the day is cached under tsdb:2026-11-28.
  const env = memEnv();
  const games = await srcFbFetchTsdb(env, "20261128");
  check("F1 normal: leg returns 2 games", Array.isArray(games) && games.length === 2, JSON.stringify(games));
  const cached = env.STATE._m.get("tsdb:2026-11-28");
  check("F1 normal: day cached in KV", typeof cached === "string" && JSON.parse(cached).length === 2, String(cached).slice(0, 80));
}

// ---------- F2 / F2b / F2c ----------
const corruptEnv = () => {
  const env = memEnv({ TAGS_KEY: "k" });
  env.STATE._m.set("tags:dict", "{corrupt");
  env.STATE._m.set("tags:log", "{corrupt");
  env.STATE._m.set("tags:lkg", "{corrupt");
  return env;
};
const postDict = async (env, dict) => new Request("https://x/tags", { method: "POST",
  headers: { "x-kahwa-key": "k", "content-type": "application/json" },
  body: JSON.stringify({ dict }) });

{
  const env = corruptEnv();
  let res = null, threw = null;
  try { res = await tagsRoute(await postDict(env, TAGS_SEED), env); } catch (e) { threw = e; }
  check("F2 corrupt dict: POST valid dict does not throw", threw === null, threw ? String(threw).slice(0, 80) : "");
  const body = res ? await res.json() : null;
  check("F2 corrupt dict: POST returns 200 {ok:true}", res && res.status === 200 && body && body.ok === true, "status " + (res && res.status) + " " + JSON.stringify(body));
  const stored = env.STATE._m.get("tags:dict");
  check("F2 corrupt dict: tags:dict now holds the new dict", stored === JSON.stringify(TAGS_SEED), String(stored).slice(0, 80));
  check("F2 corrupt dict: tags:lkg NOT written with corrupt bytes", env.STATE._m.get("tags:lkg") === "{corrupt", String(env.STATE._m.get("tags:lkg")));
  tagsReset();
}
{
  // healthy stored dict: POST still writes lkg (the F2 guard must not break it).
  const env = memEnv({ TAGS_KEY: "k" });
  env.STATE._m.set("tags:dict", JSON.stringify(TAGS_SEED));
  let res = null, threw = null;
  try { res = await tagsRoute(await postDict(env, TAGS_SEED), env); } catch (e) { threw = e; }
  const body = res ? await res.json() : null;
  check("F2 healthy dict: POST still 200 {ok:true}", threw === null && res && res.status === 200 && body && body.ok === true, "status " + (res && res.status) + " " + JSON.stringify(body));
  check("F2 healthy dict: previous dict preserved as tags:lkg", env.STATE._m.get("tags:lkg") === JSON.stringify(TAGS_SEED), String(env.STATE._m.get("tags:lkg")).slice(0, 80));
  tagsReset();
}
{
  const env = corruptEnv();
  let res = null, threw = null;
  try { res = await tagsRoute(new Request("https://x/tags?log=1", { method: "GET" }), env); } catch (e) { threw = e; }
  const body = res ? await res.json() : null;
  check("F2b corrupt log: GET ?log=1 returns 200 {ok:true, log:[]}", threw === null && res && res.status === 200 && body && body.ok === true && Array.isArray(body.log) && body.log.length === 0, "status " + (res && res.status) + " " + JSON.stringify(body));
  tagsReset();
}
{
  const env = corruptEnv();
  let res = null, threw = null;
  try { res = await tagsRoute(new Request("https://x/tags?lkg=1", { method: "GET" }), env); } catch (e) { threw = e; }
  const body = res ? await res.json() : null;
  check("F2c corrupt lkg: GET ?lkg=1 returns 200 {ok:true, dict:null}", threw === null && res && res.status === 200 && body && body.ok === true && body.dict === null, "status " + (res && res.status) + " " + JSON.stringify(body));
  tagsReset();
}
{
  // healthy diagnostics still parse normally.
  const env = memEnv();
  env.STATE._m.set("tags:log", JSON.stringify([{ t: "2026-11-30T00:00:00Z", op: "published" }]));
  env.STATE._m.set("tags:lkg", JSON.stringify(TAGS_SEED));
  const r1 = await tagsRoute(new Request("https://x/tags?log=1", { method: "GET" }), env);
  const b1 = await r1.json();
  check("F2b healthy log: GET ?log=1 returns the stored log", r1.status === 200 && b1.log.length === 1 && b1.log[0].op === "published", JSON.stringify(b1));
  tagsReset();
  const r2 = await tagsRoute(new Request("https://x/tags?lkg=1", { method: "GET" }), env);
  const b2 = await r2.json();
  check("F2c healthy lkg: GET ?lkg=1 returns the stored dict", r2.status === 200 && b2.dict && b2.dict.version === TAGS_SEED.version, JSON.stringify(b2).slice(0, 120));
  tagsReset();
}

globalThis.fetch = realFetch;
console.log(`\ng77: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
