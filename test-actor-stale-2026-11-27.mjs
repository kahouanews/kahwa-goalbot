// test-actor-stale-2026-11-27.mjs — actor-liveness guard (CRB KO-miss, 2026-11-27).
//
// caf.goalbot.dev was silent for 7 days and nothing in the worker noticed.
// actorStaleCheck runs once an hour at the end of run__0 and logs one
// actor_stale guard line per actor per day when a league actor's newest post
// predates a match in its leagues that FotMob says started >30 min ago.
//
// Cases: (1) actor with a fresh item -> no line; (2) actor stale + a started
// match in its league -> exactly one actor_stale line; (3) actor's newest post
// newer than the KO -> no line; (4) no started matches in its leagues -> no
// line; (5) FotMob bundle down (fetch throws / null) -> no line, no throw;
// (6) throttle: second check within the hour -> no repeat bundle fetch, no
// repeat line.
//
// Run: node test-actor-stale-2026-11-27.mjs   (exit 1 on any FAIL)
import { actorStaleCheck, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
let fetchCalls = 0;
let bundleMode = "ok"; // "ok" | "throw"
let bundleJson = null;
globalThis.fetch = async (url) => {
  fetchCalls++;
  if (String(url).includes("fotmob.com/api/data/matches")) {
    if (bundleMode === "throw") throw new Error("fotmob down");
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => bundleJson };
  }
  return realFetch(url);
};

function makeEnv() {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  return { STATE, _store: store };
}
async function staleLines(env) {
  await guardFlush(env);
  const raw = env._store.get("guard:log");
  const arr = raw ? JSON.parse(raw) : [];
  return arr.filter((l) => l.what === "actor_stale");
}
function cafBundle(koIso, started = true) {
  // NB: FM_LG["caf.confed"] is ["CAF Confed Cup", "INT"] — FotMob's LIVE bundle
  // spelling (P1-4, 2026-11-27). The long form "CAF Confederation Cup" does NOT
  // match fmMatchLeagues; the test must use the live spelling.
  return { leagues: [{ ccode: "INT", name: "CAF Confed Cup", matches: [{ id: 1000021274, home: { name: "CR Belouizdad" }, away: { name: "AS Douanes" }, status: { started, finished: false, utcTime: koIso } }] }] };
}
const ko2hAgo = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
const fresh5m = new Date(Date.now() - 5 * 60 * 1000).toISOString();
const stale7d = "2026-11-20T03:30:19.644Z"; // caf.goalbot.dev's real newest post on 27 Nov 2026

// ---------- (1) actor with a fresh item -> no line (check still ran) ----------
{
  bundleMode = "ok"; bundleJson = cafBundle(ko2hAgo, true);
  const env = makeEnv(); const before = fetchCalls;
  await actorStaleCheck(env, { "caf.goalbot.dev": fresh5m });
  check("(1) fresh actor -> no actor_stale line", (await staleLines(env)).length === 0);
  check("(1) check ran (bundle fetched once)", fetchCalls === before + 1, "fetchCalls delta=" + (fetchCalls - before));
}

// ---------- (2) actor stale + started match in its league -> exactly one line ----------
{
  bundleMode = "ok"; bundleJson = cafBundle(ko2hAgo, true);
  const env = makeEnv();
  await actorStaleCheck(env, { "caf.goalbot.dev": stale7d });
  const lines = await staleLines(env);
  check("(2) stale actor + started match -> exactly one actor_stale line", lines.length === 1, "got " + lines.length);
  check("(2) line names the actor and the fixture", lines.length === 1 && lines[0].text.includes("caf.goalbot.dev") && lines[0].text.includes("CR Belouizdad") && lines[0].text.includes("AS Douanes"), "got: " + JSON.stringify(lines[0] && lines[0].text));
  check("(2) line carries the age_h issue", lines.length === 1 && (lines[0].issues || []).some((i) => String(i).startsWith("age_h=")), "got: " + JSON.stringify(lines[0] && lines[0].issues));
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  check("(2) per-day latch written", (await env.STATE.get(`actor:stale:caf.goalbot.dev:${day}`)) === "1");
}

// ---------- (3) actor's newest post newer than the KO -> no line ----------
{
  bundleMode = "ok"; bundleJson = cafBundle(ko2hAgo, true);
  const env = makeEnv();
  const newestAfterKo = new Date(Date.parse(ko2hAgo) + 10 * 60 * 1000).toISOString();
  await actorStaleCheck(env, { "caf.goalbot.dev": newestAfterKo });
  check("(3) newest post after the KO -> no actor_stale line", (await staleLines(env)).length === 0);
}

// ---------- (4) no started matches in its leagues -> no line ----------
{
  bundleMode = "ok"; bundleJson = cafBundle(ko2hAgo, false);
  const env = makeEnv();
  await actorStaleCheck(env, { "caf.goalbot.dev": stale7d });
  check("(4) match not started -> no actor_stale line", (await staleLines(env)).length === 0);
}

// ---------- (5) FotMob bundle down -> no line, no throw ----------
{
  bundleMode = "throw"; bundleJson = null;
  const env = makeEnv();
  let threw = null;
  try { await actorStaleCheck(env, { "caf.goalbot.dev": stale7d }); } catch (e) { threw = e; }
  check("(5) bundle fetch throws -> actorStaleCheck does not throw", threw === null, threw ? String(threw) : "");
  check("(5) bundle down -> no actor_stale line", (await staleLines(env)).length === 0);
  check("(5) throttle key still written (check ran)", (await env.STATE.get("actor:stale:checkedAt")) !== null);
}

// ---------- (6) throttle: second check within the hour -> no repeat fetch, no repeat line ----------
{
  bundleMode = "ok"; bundleJson = cafBundle(ko2hAgo, true);
  const env = makeEnv();
  await actorStaleCheck(env, { "caf.goalbot.dev": stale7d });
  const firstLines = await staleLines(env);
  const callsAfterFirst = fetchCalls;
  // Fresh env object sharing the same store: no __fmBundle memo, so without the
  // throttle the second call WOULD fetch again.
  const env2 = { STATE: env.STATE, _store: env._store };
  await actorStaleCheck(env2, { "caf.goalbot.dev": stale7d });
  check("(6) second check within the hour -> no repeat bundle fetch", fetchCalls === callsAfterFirst, "fetchCalls delta=" + (fetchCalls - callsAfterFirst));
  check("(6) second check -> no repeat actor_stale line", (await staleLines(env2)).length === firstLines.length, "lines=" + (await staleLines(env2)).length);
}

// ---------- (7)-(13) phase2 g51-F01: the 7 actors CREST_LG never covered ----------
// Each stale actor + a started match in its own leagues -> exactly one line.
// (7) algeria via the fmLgKey arm (FotMob "Ligue 1" ccode ALG -> "alg";
//     FM_LG has no "alg" entry, so the old fmMatchLeagues-only loop saw nothing).
// (8) saudi via FM_LG ("sau.1"). (9) uefa via FM_LG ("uefa.nations").
// (10) concacaf via the fmLgKey arm (no FM_LG concacaf.* entry).
// (11) afc via FM_LG ("afc.asian.cup"). (12) conmebol via the fmLgKey arm
// ("FIFA World Cup Qualification" -> "fifa.worldq", no FM_LG entry).
// (13) worldcup via FM_LG ("fifa.world").
function lgBundle(ccode, name, home, away) {
  return { leagues: [{ ccode, name, matches: [{ id: 200001, home: { name: home }, away: { name: away }, status: { started: true, finished: false, utcTime: ko2hAgo } }] }] };
}
const f01Cases = [
  ["(7) algeria stale + Ligue 1 (ALG) match -> one line", "algeria.goalbot.dev", lgBundle("ALG", "Ligue 1", "MC Alger", "ES Sétif")],
  ["(8) saudi stale + Saudi Pro League match -> one line", "saudi-pro-league.goalbot.dev", lgBundle("KSA", "Saudi Pro League", "Al Hilal", "Al Nassr")],
  ["(9) uefa stale + UEFA Nations League match -> one line", "uefa.goalbot.dev", lgBundle("INT", "UEFA Nations League", "France", "Spain")],
  ["(10) concacaf stale + CONCACAF Nations League match -> one line", "concacaf.goalbot.dev", lgBundle("INT", "CONCACAF Nations League", "Mexico", "USA")],
  ["(11) afc stale + AFC Asian Cup match -> one line", "afc.goalbot.dev", lgBundle("INT", "AFC Asian Cup", "Japan", "South Korea")],
  ["(12) conmebol stale + FIFA World Cup Qualification match -> one line", "conmebol.goalbot.dev", lgBundle("INT", "FIFA World Cup Qualification", "Argentina", "Brazil")],
  ["(13) worldcup stale + World Cup match -> one line", "worldcup.goalbot.dev", lgBundle("INT", "World Cup", "Morocco", "Portugal")],
];
for (const [name, actor, bundle] of f01Cases) {
  bundleMode = "ok"; bundleJson = bundle;
  const env = makeEnv();
  await actorStaleCheck(env, { [actor]: stale7d });
  const lines = await staleLines(env);
  check(name, lines.length === 1 && lines[0].text.includes(actor), "got " + lines.length + " " + JSON.stringify(lines[0] && lines[0].text));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
