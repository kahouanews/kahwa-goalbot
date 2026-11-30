// test-luna-g5-p1-4-playoff.mjs — Luna N-P1-4: Argentina playoff results
// fell through to a frozen regular-season table. The playoff branch was
// nested under `if (hasRk || hasLegacy)`; with neither marker (the final
// regular-season round was skipped/not posted, so no round-16 or legacy date
// marker exists) execution fell through to the ordinary table post captioned
// "بعد الجولة 16" and sealed that round. The fix dispatches on poStage
// independently of the regular-season round seal: a playoff stage posts the
// qualified teams + next-round pairings and never the frozen table.
// Mock mirrors test-standings-playoff-round-2026-11-26 (same live 26 Nov
// R16 ties + QF bracket), but WITHOUT sealing round 16 first — the exact
// gap the old code fell through.
import { standingsRun } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const LAST_FT = NOW - 5 * H;
const LAST_FT_DAY = ymd(new Date(LAST_FT));

function fakeEnv() {
  const m = new Map();
  return { _m: m, ENABLED: "true", TABLE_V2: "true", TABLE_V2_CRON: "slot", STATE: {
    get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); },
  } };
}
const R16_TIES = [
  [1000023194, "Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 121],
  [1000023196, "Defensa y Justicia", "Barracas Central", 161730, 213534, 213534, 102],
  [1000023199, "Argentinos Juniors", "Independiente", 10086, 10078, 10078, 100],
  [1000023195, "Rosario Central", "Gimnasia Mendoza", 10084, 568727, 10084, 77],
  [1000023193, "River Plate", "Lanús", 10076, 10082, 10076, 74],
  [1000023192, "Instituto", "Huracán", 10090, 10081, 10090, 71],
  [1000023198, "Gimnasia LP", "Newell's Old Boys", 10103, 10201, 10103, 52],
  [1000023197, "Boca Juniors", "Independiente Rivadavia", 10077, 161729, 10077, 0],
];
const QF_TIES = [
  [1000024632, "Vélez Sarsfield", "Independiente", 10079, 10078, 10079, 6],
  [1000024633, "Rosario Central", "Barracas Central", 10084, 213534, 10084, 4],
  [1000024638, "Instituto", "River Plate", 10090, 10076, 10090, 2],
  [1000024641, "Boca Juniors", "Gimnasia LP", 10077, 10103, 10077, 0],
];
const fmMatch = (id, home, away, stage, ms) => ({ id, home: { name: home }, away: { name: away },
  status: { utcTime: iso(ms), finished: true, started: true }, tournamentStage: stage });
const FM_BUNDLE = () => ({ leagues: [{ name: "Liga Profesional - Clausura - 8th Finals", ccode: "ARG", matches:
  R16_TIES.map(([id, h, a, , , , bh]) => fmMatch(String(id), h, a, "Clausura - 8th Finals", LAST_FT - bh * H)) }] });
const lgM = (home, away, homeId, awayId, winnerId, matchId, finished) => ({
  homeTeam: home, awayTeam: away, homeTeamId: homeId, awayTeamId: awayId,
  winner: winnerId, aggregatedWinner: winnerId,
  matches: [{ matchId, status: { utcTime: iso(LAST_FT), finished, scoreStr: finished ? "2 - 1" : null } }],
});
const lgRound = (stage, matchups) => ({ stage, participantCount: matchups.length * 2, started: true, matchups });
const LEAGUES = () => ({ playoff: { rounds: [
  lgRound("1/8", R16_TIES.map(([id, h, a, hid, aid, w]) => lgM(h, a, hid, aid, w, id, true))),
  lgRound("1/4", QF_TIES.map(([id, h, a, hid, aid]) => lgM(h, a, hid, aid, null, id, false))),
] } });
const sbEv = (home, away, state, ms) => ({ id: "e" + home + away, date: iso(ms), status: { type: { state } },
  competitions: [{ competitors: [{ homeAway: "home", team: { displayName: home } }, { homeAway: "away", team: { displayName: away } }] }] });
const SB = {
  "arg.1": { events: [sbEv("Boca Juniors", "Independiente Rivadavia", "post", LAST_FT), sbEv("Rosario Central", "San Lorenzo", "post", LAST_FT - 2 * H)] },
  "bra.1": { events: [sbEv("Flamengo", "Palmeiras", "post", LAST_FT), sbEv("Botafogo", "São Paulo", "pre", NOW + 12 * H)] },
};
const stEnt = (name, rank, pts, gp) => ({ team: { displayName: name }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts },
  { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: 5 } ] });
const STANDINGS = {
  "arg.1": { children: [
    { name: "Group A", standings: { entries: [stEnt("Instituto (Córdoba)", 1, 34, 16), stEnt("Boca Juniors", 2, 33, 16), stEnt("Vélez Sarsfield", 3, 28, 16), stEnt("Independiente", 7, 23, 16)] } },
    { name: "Group B", standings: { entries: [stEnt("Rosario Central", 1, 34, 16), stEnt("Gimnasia La Plata", 3, 31, 16), stEnt("River Plate", 4, 26, 16), stEnt("Barracas Central", 5, 26, 16)] } },
  ] },
  "bra.1": { children: [{ name: "2026", standings: { entries: [stEnt("Flamengo", 1, 70, 34), stEnt("Palmeiras", 2, 68, 34)] } }] },
};
const wikiText = () => `{{#invoke:Sports table|main|style=WDL
|update=${iso(LAST_FT - 3 * 24 * H).slice(0, 10)}
|team_order=JSK,MCA,CRB,ESS,JEB
|name_JSK=[[JS Kabylie]]
|win_JSK=6|draw_JSK=3|loss_JSK=1|gf_JSK=14|ga_JSK=4
|name_MCA=[[MC Alger]]
|win_MCA=5|draw_MCA=2|loss_MCA=2|gf_MCA=10|ga_MCA=4
|name_CRB=[[CR Belouizdad]]
|win_CRB=5|draw_CRB=2|loss_CRB=2|gf_CRB=9|ga_CRB=5
|name_ESS=[[ES Sétif]]
|win_ESS=4|draw_ESS=2|loss_ESS=3|gf_ESS=8|ga_ESS=7
|name_JEB=[[JS El Biar]]
|win_JEB=4|draw_JEB=0|loss_JEB=6|gf_JEB=10|ga_JEB=14
}}`;
globalThis.fetch = async (url) => {
  const u = String(url);
  const body = (o, status = 200) => new Response(JSON.stringify(o), { status });
  if (u.includes("/api/data/leagues")) return body(LEAGUES());
  if (u.includes("fotmob.com")) { const b = FM_BUNDLE(); return b ? body(b) : new Response("{}", { status: 500 }); }
  if (u.includes("thesportsdb.com/api/v1/json/123/eventsday.php")) return body({ events: [] });
  if (u.includes("thesportsdb.com")) return body({ events: null });
  if (u.includes("/scoreboard?dates=")) { const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || ""; return body(SB[lg] || { events: [] }); }
  if (u.includes("/standings")) { const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || ""; return body(STANDINGS[lg] || { children: [] }); }
  if (u.includes("en.wikipedia.org") && u.includes("Algerian")) return body({ parse: { wikitext: wikiText() } });
  if (u.includes("en.wikipedia.org")) return body({ query: { pages: {} } });
  return body({}, 404);
};

const standingsPosts = (out) => out.filter((o) => o.kind === "standings");
const argPosts = (posts) => posts.filter((p) => p.message.includes("الدوري الأرجنتيني"));
async function settleSnapshots(env) { // run once to store snapshots, then age them 3h so the settle passes
  const out1 = await standingsRun(env, false, false);
  ok("settle: first run stores snapshot, posts nothing", standingsPosts(out1).length === 0, JSON.stringify(out1.map((o) => o.skip || o.kind)));
  for (const k of [...env._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env._m.get(k)); s.t = Date.now() - 3 * H; env._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
}

// ---------- (A) THE BUG: playoff stage, NO round-16 key, NO legacy key ----------
// (The final regular-season round was skipped/not posted, so neither marker
// exists. Old code posted the frozen table as "بعد الجولة 16" and sealed it.)
{
  const env = fakeEnv();
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = argPosts(standingsPosts(out));
  ok("N-P1-4 no-keys: ARG posts BOTH zones' playoff qualifiers (2 posts)", posts.length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("N-P1-4 no-keys: no frozen regular-season table post", !posts.some((p) => p.message.includes("بعد الجولة 16")), JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("N-P1-4 no-keys: playoff keys written", (await env.STATE.get("st:round:arg.1:0:playoff-8th-finals")) === "1" && (await env.STATE.get("st:round:arg.1:1:playoff-8th-finals")) === "1");
  ok("N-P1-4 no-keys: round-16 keys NOT sealed by the playoff run",
    (await env.STATE.get("st:round:arg.1:0:16")) !== "1" && (await env.STATE.get("st:round:arg.1:1:16")) !== "1",
    [...env._m.keys()].filter((k) => k.includes("arg.1")).join(","));
  ok("N-P1-4 no-keys: qualifiers named (Vélez, Boca in zone A)", posts.some((p) => p.message.includes("المجموعة أ") && p.message.includes("فيليز")), JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
}

// ---------- (B) CONTROL: round 16 already sealed -> same playoff posts ----------
// (The old behaviour, preserved: the playoff branch still runs when the
// round key exists.)
{
  const env = fakeEnv();
  await env.STATE.put("st:round:arg.1:0:16", "1");
  await env.STATE.put("st:round:arg.1:1:16", "1");
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = argPosts(standingsPosts(out));
  ok("control sealed-16: ARG still posts BOTH zones' playoff qualifiers", posts.length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("control sealed-16: no frozen table post either", !posts.some((p) => p.message.includes("بعد الجولة 16")));
  await env.STATE.delete("stlock"); // standingsRun holds stlock for the run (no auto-release) — clear it before the re-run
  const out2 = await standingsRun(env, false, false);
  ok("control sealed-16: second run says already posted playoff", out2.some((o) => (o.skip || "").includes("already posted playoff 8th-finals")), JSON.stringify(out2.map((o) => o.skip || o.kind)));
}

console.log(`\nluna-g5-p1-4: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
