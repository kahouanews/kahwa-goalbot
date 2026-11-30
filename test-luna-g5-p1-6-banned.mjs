// test-luna-g5-p1-6-banned.mjs — Luna N-P1-6: legacy standings cards could
// publish a banned team — standingsRun applied no isBanned to its rows; with
// TABLE_V2 off, UCL stays on this legacy path; send2 checks the caption
// only (competition/zone/round, no team names) and image-URL validation calls
// guardText, not isBanned. The fix applies the banned-team policy to the
// source rows before EITHER rendering path and fails closed for the whole
// table. (The T2 path already refuses — see test-standings-playoff-round
// "uel: Hapoel in the table -> banned error" — this test covers the legacy
// standingsRun path that had no check.)
import { standingsRun } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const LAST_FT = NOW - 5 * H; // last finished match 5h ago (settled, >118 min)

function fakeEnv() {
  const m = new Map();
  return { _m: m, ENABLED: "true", STATE: {
    get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); },
  } };
}
const stEnt = (name, rank, pts, gp) => ({ team: { displayName: name, id: "" }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts }, { name: "gamesPlayed", value: gp },
  { name: "pointDifferential", value: 5 }, { name: "wins", value: 3 }, { name: "ties", value: 1 },
  { name: "losses", value: 1 }, { name: "pointsFor", value: 9 }, { name: "pointsAgainst", value: 4 } ] });
let bannedMode = true;
const UCL_TABLE = () => ({ children: [{ name: "League Phase", standings: { entries: [
  stEnt("Real Madrid", 1, 15, 5), stEnt("Barcelona", 2, 13, 5), stEnt("Liverpool", 3, 12, 5),
  stEnt("Arsenal", 4, 12, 5), stEnt("Bayern Munich", 5, 10, 5),
  ...(bannedMode ? [stEnt("Hapoel Tel Aviv", 13, 0, 5)] : []),
] } }] });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) {
    // The live UCL bundle names the league bare "Champions League" (INT).
    return { ok: true, json: async () => ({ leagues: [{ name: "Champions League", ccode: "INT", matches: [
      { id: 6110001, home: { name: "Real Madrid" }, away: { name: "Barcelona" },
        status: { utcTime: iso(LAST_FT), started: true, finished: true } },
      { id: 6110002, home: { name: "Liverpool" }, away: { name: "Arsenal" },
        status: { utcTime: iso(LAST_FT - 2 * H), started: true, finished: true } },
    ] }] }) };
  }
  if (u.includes("/standings")) {
    const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || "";
    return { ok: true, json: async () => (lg === "uefa.champions" ? UCL_TABLE() : { children: [] }) };
  }
  if (u.includes("/scoreboard")) return { ok: true, json: async () => ({ events: [] }) };
  return { ok: true, json: async () => ({}) };
};

const posts = (out) => out.filter((o) => o.kind === "standings");

// (1) Banned row in the legacy-path table -> whole table refused, no seal.
{
  bannedMode = true;
  const env = fakeEnv();
  const out = await standingsRun(env, false, false);
  const ucl = out.find((o) => o.id === "uefa.champions");
  check("N-P1-6 banned row -> skip 'banned team in table'", ucl && ucl.skip === "banned team in table", JSON.stringify(ucl));
  check("N-P1-6 banned row -> no standings post", posts(out).length === 0, JSON.stringify(posts(out).map((p) => (p.message || "").split("\n")[0])));
  check("N-P1-6 banned row -> round key NOT sealed (retryable)", ![...env._m.keys()].some((k) => k.startsWith("st:round:uefa.champions")), [...env._m.keys()].join(","));
}

// (2) Control: the same table without the banned row posts after settling.
{
  bannedMode = false;
  const env = fakeEnv();
  const out1 = await standingsRun(env, false, false);
  check("control: first run stores snapshot, posts nothing", posts(out1).length === 0, JSON.stringify(out1.map((o) => o.skip || o.kind)));
  for (const k of [...env._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env._m.get(k)); s.t = Date.now() - 3 * H; env._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
  const out = await standingsRun(env, false, false);
  check("control: clean table posts after settle", posts(out).length === 1, JSON.stringify(posts(out).map((p) => (p.message || "").split("\n")[0])));
  check("control: round key sealed", env._m.get("st:round:uefa.champions:5") === "1", [...env._m.keys()].join(","));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
