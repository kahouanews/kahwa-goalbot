// test-g117-standings-pts-empty-2026-11-30.mjs — g117 (worker.js p117)
// F2 (C): pts(2) is the MSA dual "نقطتان", not "نقطة" (1 / 11+ keep "نقطة",
// 3-10 keep "نقاط"). Proven on live a0d04e03 bytes: pts(2) rendered "2 نقطة".
// F3 (C): an ESPN standings child with ZERO entries used to vanish with no
// trace (no out entry, no guard line) — the loop `continue`d silently.
// Now it records { id, skip: "standings table empty" } + a guard line, the
// same shape as the "standings empty" skip for zero children.
import { standingsRun } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const LAST_FT = NOW - 5 * H;

function fakeEnv() {
  const m = new Map();
  return { _m: m, ENABLED: "true", TABLE_V2: "true", TABLE_V2_CRON: "slot", STATE: {
    get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); },
  } };
}
const sbEv = (home, away, state, ms) => ({ id: "e" + home + away, date: iso(ms), status: { type: { state } },
  competitions: [{ competitors: [{ homeAway: "home", team: { displayName: home } }, { homeAway: "away", team: { displayName: away } }] }] });
const stEnt = (name, rank, p, gp) => ({ team: { displayName: name }, stats: [
  { name: "rank", value: rank }, { name: "points", value: p },
  { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: 5 } ] });
const SB = { "bra.1": { events: [sbEv("Flamengo", "Palmeiras", "post", LAST_FT), sbEv("Botafogo", "São Paulo", "post", LAST_FT - 2 * H)] } };
let STANDINGS = {};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url), body = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (u.includes("fotmob.com")) return body({ leagues: [] });
  if (u.includes("thesportsdb.com")) return body({ events: null });
  if (u.includes("/scoreboard?dates=")) { const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || ""; return body(SB[lg] || { events: [] }); }
  if (u.includes("/standings")) { const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || ""; return body(STANDINGS[lg] || { children: [] }); }
  if (u.includes("en.wikipedia.org")) return body({ query: { pages: {} } });
  return body({}, 404);
};
const posts = (out) => out.filter((o) => o.kind === "standings");

// ---------- F2: 2 points renders "نقطتان" in a real posted caption ----------
{
  STANDINGS = { "bra.1": { children: [{ name: "2026", standings: { entries: [
    stEnt("Flamengo", 1, 11, 5), stEnt("Palmeiras", 2, 6, 5),
    stEnt("Botafogo", 3, 2, 5), stEnt("São Paulo", 4, 1, 5),
  ] } }] } };
  const env = fakeEnv();
  const out1 = await standingsRun(env, false, false);
  ok("F2: first run stores snapshot, posts nothing", posts(out1).length === 0 && out1.some((o) => o.id === "bra.1" && o.skip === "table changed, settling"));
  for (const k of [...env._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env._m.get(k)); s.t = Date.now() - 3 * H; env._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
  const out = await standingsRun(env, false, false);
  const msg = (posts(out).find((p) => p.message.includes("بعد الجولة 5")) || {}).message || "";
  ok("F2: round 5 posts", !!msg, JSON.stringify(posts(out).map((p) => (p.message || "").split("\n")[0])));
  ok("F2: 11 points -> '11 نقطة'", / - 11 نقطة/.test(msg), msg);
  ok("F2: 6 points -> '6 نقاط'", / - 6 نقاط/.test(msg), msg);
  ok("F2: 2 points -> '2 نقطتان' (MSA dual)", / - 2 نقطتان/.test(msg), msg);
  ok("F2: no '2 نقطة' anywhere in the caption", !/ - 2 نقطة\n/.test(msg) && !msg.includes("2 نقطة "), msg);
  ok("F2: 1 point -> '1 نقطة'", / - 1 نقطة/.test(msg), msg);
}

// ---------- F3: ESPN child with zero entries leaves a visible skip ----------
{
  STANDINGS = { "bra.1": { children: [{ name: "2026", standings: { entries: [] } }] } };
  const env = fakeEnv();
  const out = await standingsRun(env, true, false); // dry: no seals, no lock
  ok("F3: empty table records a skip entry", out.some((o) => o.id === "bra.1" && o.skip === "standings table empty"), JSON.stringify(out.filter((o) => o.id === "bra.1")));
  ok("F3: empty table posts nothing", posts(out).length === 0);
  // Control: the same league with rows DOES leave a trace (settle gate),
  // proving the fetch+gate path was reached rather than skipped earlier.
  STANDINGS = { "bra.1": { children: [{ name: "2026", standings: { entries: [stEnt("Flamengo", 1, 70, 34), stEnt("Palmeiras", 2, 68, 34)] } }] } };
  const out2 = await standingsRun(env, true, false);
  ok("F3-control: non-empty table leaves a trace", out2.some((o) => o.id === "bra.1" && o.skip === "table changed, settling"), JSON.stringify(out2.filter((o) => o.id === "bra.1")));
}

globalThis.fetch = realFetch;
console.log(`g117-standings-pts-empty: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
