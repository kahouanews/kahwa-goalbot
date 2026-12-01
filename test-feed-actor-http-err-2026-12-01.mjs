// test-feed-actor-http-err-2026-12-01.mjs — phase2 g51-F05: run__0 actor fetch
// HTTP error (!r.ok) is dropped silently — no guard line, unlike a fetch throw.
//
// Drives run(env, dry=true) with stubbed Bluesky feeds:
// (1) one actor 429, the rest empty-OK -> exactly one feed_actor_err line,
//     naming the actor and the status; the tick resolves.
// (2) all actors 429 -> one feed_actor_err line per actor, and the tick still
//     resolves (actorsOk counts a response, ok or not — the all-fail throw is
//     only for zero responses, unchanged).
//
// Run: node test-feed-actor-http-err-2026-12-01.mjs   (exit 1 on any FAIL)
import { run, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
let errActors = new Set(); // actors whose feed fetch returns HTTP 429
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("public.api.bsky.app")) {
    const actor = (u.match(/actor=([^&]+)/) || [])[1] || "?";
    if (errActors.has(decodeURIComponent(actor))) return { ok: false, status: 429, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ feed: [] }) };
  }
  throw new Error("unexpected fetch: " + u.slice(0, 120));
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
async function actorErrLines(env) {
  await guardFlush(env);
  const raw = env._store.get("guard:log");
  const arr = raw ? JSON.parse(raw) : [];
  return arr.filter((l) => l.what === "feed_actor_err");
}

{
  errActors = new Set(["epl.goalbot.dev"]);
  const env = makeEnv();
  let threw = null;
  try { await run(env, true); } catch (e) { threw = e; }
  check("(1) one actor 429 -> tick resolves", threw === null, threw ? String(threw) : "");
  const lines = await actorErrLines(env);
  check("(1) exactly one feed_actor_err line", lines.length === 1, "got " + lines.length);
  check("(1) line names the actor and the status", lines.length === 1 && lines[0].text.includes("epl.goalbot.dev") && lines[0].text.includes("429"), JSON.stringify(lines[0] && lines[0].text));
}
{
  errActors = new Set(["epl.goalbot.dev", "laliga.goalbot.dev", "seriea.goalbot.dev", "bundesliga.goalbot.dev", "ligue1.goalbot.dev", "ucl.goalbot.dev", "algeria.goalbot.dev", "caf.goalbot.dev", "saudi-pro-league.goalbot.dev", "brasil.goalbot.dev", "uefa.goalbot.dev", "conmebol.goalbot.dev", "afc.goalbot.dev", "concacaf.goalbot.dev", "worldcup.goalbot.dev"]);
  const env = makeEnv();
  let threw = null;
  try { await run(env, true); } catch (e) { threw = e; }
  check("(2) all actors 429 -> tick still resolves (responses count)", threw === null, threw ? String(threw) : "");
  const lines = await actorErrLines(env);
  check("(2) one feed_actor_err line per actor (15)", lines.length === 15, "got " + lines.length);
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
