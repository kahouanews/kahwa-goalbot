// test-luna-g5-p2-9-stale.mjs — Luna N-P2-9: a stale FotMob "in" status
// prevented ESPN from being used — fotmobEvents mapped status directly with
// no age check, espnEvents accepted any nonempty FotMob result and cached it
// for its TTL, so a finished match stuck at "in" blocked the standings gate
// (stRoundGate rejects the whole league on any "in"). The fix corroborates
// a stale-"in" entry (kickoff >4h ago) against the ESPN scoreboard: ESPN
// "post" flips it to "post"; if it stays "in" uncorroborated the result is
// NOT cached as authoritative, so the next tick re-corroborates.
import { espnEvents, fmIsStaleLive, FM_STALE_LIVE_MS } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const evAt = (st, ms) => ({ st, date: iso(ms) });

check("stale rule: 5h-old 'in' is stale", fmIsStaleLive(evAt("in", NOW - 5 * H), NOW) === true);
check("stale rule: 30-min-old 'in' is not stale", fmIsStaleLive(evAt("in", NOW - 30 * 60000), NOW) === false);
check("stale rule: old 'post'/'pre' are never stale", fmIsStaleLive(evAt("post", NOW - 5 * H), NOW) === false && fmIsStaleLive(evAt("pre", NOW - 5 * H), NOW) === false);
check("stale threshold is 4h", FM_STALE_LIVE_MS === 4 * H);

// Fake env with a visible KV store (espnEvents caches sb:<lg>:<dates>).
function fakeEnv() {
  const m = new Map();
  return { _m: m, STATE: {
    get: async (k, fmt) => { const v = m.get(k); if (v === undefined) return null; return fmt === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  } };
}
const fmMatch = (id, home, away, koMs, started = true, finished = false) => ({ id, home: { name: home }, away: { name: away },
  status: { utcTime: iso(koMs), started, finished } });
const espnEv = (home, away, state, koMs) => ({ id: "e1", date: iso(koMs), status: { type: { state } },
  competitions: [{ competitors: [{ homeAway: "home", team: { displayName: home } }, { homeAway: "away", team: { displayName: away } }] }] });

// Scenario: FotMob says the match is still "in" 5h after KO (stale); ESPN
// says it is finished.
let espnState = "post", espnDown = false;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) {
    return { ok: true, json: async () => ({ leagues: [{ name: "Champions League", ccode: "INT", matches: [
      fmMatch(9001, "Real Madrid", "Barcelona", NOW - 5 * H),
      fmMatch(9002, "Liverpool", "Arsenal", NOW - 30 * 60000), // genuinely live, 30 min in
    ] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (espnDown) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, json: async () => ({ events: [
      espnEv("Real Madrid", "Barcelona", espnState, NOW - 5 * H),
      espnEv("Liverpool", "Arsenal", "in", NOW - 30 * 60000),
    ] }) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

{
  const env = fakeEnv();
  const evs = await espnEvents(env, "uefa.champions", "20261127");
  const rm = evs.find((e) => e.home === "Real Madrid");
  const liv = evs.find((e) => e.home === "Liverpool");
  check("N-P2-9 stale 'in' corroborated finished by ESPN -> 'post'", rm && rm.st === "post", JSON.stringify(rm));
  check("genuinely live match stays 'in'", liv && liv.st === "in", JSON.stringify(liv));
  check("corroborated result is cached (authoritative now)", env._m.has("sb:uefa.champions:20261127"), [...env._m.keys()].join(","));
}

{
  // ESPN agrees the stale match is still live (a genuinely delayed tie):
  // keep "in" but do NOT cache it as authoritative.
  espnState = "in";
  const env = fakeEnv();
  const evs = await espnEvents(env, "uefa.champions", "20261127");
  const rm = evs.find((e) => e.home === "Real Madrid");
  check("ESPN agrees live -> stays 'in'", rm && rm.st === "in", JSON.stringify(rm));
  check("N-P2-9 uncorroborated stale live state is NOT cached", !env._m.has("sb:uefa.champions:20261127"), [...env._m.keys()].join(","));
}

{
  // ESPN unreachable: keep "in", do NOT cache.
  espnState = "post"; espnDown = true;
  const env = fakeEnv();
  const evs = await espnEvents(env, "uefa.champions", "20261127");
  const rm = evs.find((e) => e.home === "Real Madrid");
  check("ESPN down -> stale 'in' kept (no invented finish)", rm && rm.st === "in", JSON.stringify(rm));
  check("ESPN down -> stale live state is NOT cached", !env._m.has("sb:uefa.champions:20261127"), [...env._m.keys()].join(","));
  espnDown = false;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
