// test-preflight-2026-12-05-sau1-standings.mjs — pre-flight standings fix, Sat 5 Dec 2026.
// Predicted error (FIX-REPORT-2026-12-05 §1 MEDIUM-1): standingsRun fetches ESPN
// standings with L.k = "sau.1" and ESPN sau.1 is HTTP 400, so the Saudi MD14 table
// can never post (fail-closed, skip "standings fetch"). Fix: one canonical ESPN_SLUG
// map applied ONLY where a URL is built (standingsRun, stNextRoundCheck, espnEvents
// x2, espnIdFor). The internal key stays sau.1 (FotMob side + KV/D1 keys); Egypt
// stays unmapped (no ESPN league exists — do NOT invent a slug).
// Run: node test-preflight-2026-12-05-sau1-standings.mjs (stubbed fetch + in-memory STATE, no live calls)
// The ksa.1 stub below is the LIVE 5 Dec /standings response (18 entries, real ids;
// espn-ksa.1-standings-20261205.json). The FotMob leg is a SYNTHETIC MD14-shaped day
// bundle (9 ties, all post, real club names; pairings illustrative — the gate only
// reads date/st) with kickoffs relative to Date.now() so the gate passes whenever
// the test runs; the 2h settle is pre-satisfied by a pre-seeded snap.
import { readFileSync } from "node:fs";
import { standingsRun, stRoundGate, stTableSig, koGatePass, teamKey, teamLookup, ESPN_LG } from "./worker.js";
import * as W from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv() {
  const store = new Map();
  return { store, STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v, o) => { store.set(k, v); } } };
}

// LIVE 5 Dec ksa.1 /standings payload, compacted (18 entries; espn-ksa.1-standings-20261205.json).
// [displayName, id, rank, points, gamesPlayed, wins, ties, losses, pointsFor, pointsAgainst, pointDifferential]
const KSA_ROWS = [
  ["Al Hilal", "929", 1, 36, 13, 12, 0, 1, 38, 10, 28],
  ["Al Nassr", "817", 2, 34, 14, 11, 1, 2, 31, 14, 17],
  ["Al Qadsiah", "22022", 3, 31, 14, 10, 1, 3, 34, 13, 21],
  ["Al Ahli", "8346", 4, 30, 14, 10, 0, 4, 36, 22, 14],
  ["Al Ittihad", "2276", 5, 28, 13, 8, 4, 1, 24, 13, 11],
  ["Neom SC", "130899", 6, 22, 14, 7, 1, 6, 19, 14, 5],
  ["Al Shabab", "793", 7, 20, 13, 5, 5, 3, 22, 15, 7],
  ["Al Ettifaq", "8363", 8, 19, 14, 5, 4, 5, 19, 21, -2],
  ["Al Kholood", "22028", 9, 18, 13, 5, 3, 5, 22, 28, -6],
  ["Al Khaleej", "21829", 10, 16, 14, 3, 7, 4, 17, 23, -6],
  ["Al Diriyah", "131746", 11, 16, 14, 4, 4, 6, 12, 18, -6],
  ["Al Riyadh", "21965", 12, 12, 12, 3, 3, 6, 11, 26, -15],
  ["Al Fayha", "21827", 13, 11, 13, 2, 5, 6, 16, 22, -6],
  ["Al Faisaly", "21446", 14, 11, 14, 2, 5, 7, 16, 28, -12],
  ["Al Hazem", "21964", 15, 10, 13, 2, 4, 7, 14, 21, -7],
  ["Al Fateh", "13033", 16, 9, 14, 2, 3, 8, 11, 25, -14],
  ["Al Taawoun", "18459", 17, 8, 14, 1, 5, 8, 9, 24, -15],
  ["Abha", "21833", 18, 3, 13, 0, 3, 10, 8, 22, -14],
];
const ksaStandings = () => ({ children: [{ name: "Saudi Pro League", standings: { entries: KSA_ROWS.map(([displayName, id, rank, points, gamesPlayed, wins, ties, losses, pointsFor, pointsAgainst, pointDifferential]) => ({ team: { displayName, id, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] }, stats: [
  { name: "gamesPlayed", value: gamesPlayed }, { name: "losses", value: losses }, { name: "pointDifferential", value: pointDifferential }, { name: "points", value: points }, { name: "pointsAgainst", value: pointsAgainst }, { name: "pointsFor", value: pointsFor }, { name: "ties", value: ties }, { name: "wins", value: wins }, { name: "rank", value: rank },
], note: { description: "" } })) } }] });

// Synthetic MD14-shaped FotMob day bundle: 9 ties, all finished, kickoffs staggered
// now-8h .. now-5h (last KO now-5h, so the gate's 118-min whistle guard passes).
const MD14_PAIRS = [
  ["Al Hilal", "Al Nassr"], ["Al Qadsiah", "Al Ahli"], ["Al Ittihad", "Neom SC"],
  ["Al Shabab", "Al Ettifaq"], ["Al Kholood", "Al Khaleej"], ["Al Diriyah", "Al Riyadh"],
  ["Al Fayha", "Al Faisaly"], ["Al Hazem", "Al Fateh"], ["Al Taawoun", "Abha"],
];
const fmBundle = () => {
  const now = Date.now();
  return { leagues: [{ ccode: "KSA", name: "Saudi Pro League", matches: MD14_PAIRS.map(([home, away], i) => ({ id: 900000 + i, status: { utcTime: new Date(now - (8 * 60 - i * 20) * 60000).toISOString(), finished: true, started: true, cancelled: false }, home: { name: home }, away: { name: away }, tournamentStage: "" })) }] };
};

const fetched = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  fetched.push(u);
  if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => fmBundle() };
  if (u.includes("/soccer/sau.1/standings")) return { ok: false, status: 400, json: async () => ({}) };
  if (u.includes("/soccer/ksa.1/standings")) return { ok: true, json: async () => ksaStandings() };
  if (u.includes("site.api.espn.com")) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: false, status: 404, json: async () => ({}) };
};

// Rows exactly as standingsRun builds them, for the settle pre-seed.
const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
const builtRows = ksaStandings().children[0].standings.entries.map((e) => ({ t: e.team?.displayName, p: st(e, "points"), g: st(e, "gamesPlayed"), d: st(e, "pointDifferential"), r: st(e, "rank"),
  id: String(e.team?.id || ""), logo: e.team?.logos?.[0]?.href || "", W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"), PTS: st(e, "points"), note: e.note?.description || "" }))
  .sort((a, b) => (a.r || 99) - (b.r || 99) || b.p - a.p || b.d - a.d);
const { rnd, sig } = stTableSig(builtRows);

console.log("== 1. source pins: the map exists, the key stays sau.1 ==");
ok('source: ESPN_SLUG maps exactly sau.1 -> ksa.1', /const ESPN_SLUG = \{ "sau\.1": "ksa\.1" \}/.test(src));
ok('espnSlug("sau.1") === "ksa.1"', typeof W.espnSlug === "function" && W.espnSlug("sau.1") === "ksa.1", JSON.stringify(typeof W.espnSlug));
ok('espnSlug("ksa.1") === "ksa.1" (idempotent pass-through)', typeof W.espnSlug === "function" && W.espnSlug("ksa.1") === "ksa.1");
ok('espnSlug("egy.1") === "egy.1" (unmapped pass-through, no invented slug)', typeof W.espnSlug === "function" && W.espnSlug("egy.1") === "egy.1");
{
  const sau = ESPN_LG.find((e) => e.k === "sau.1");
  ok('ESPN_LG still carries sau.1 with src "fotmob" (key NOT renamed)', !!sau && sau.src === "fotmob", JSON.stringify(sau));
  ok('ESPN_LG carries NO ksa.1 entry (no new KO/corroboration path)', !ESPN_LG.some((e) => e.k === "ksa.1"));
}
ok("source: standingsRun fetches via espnSlug(L.k)", /soccer\/\$\{espnSlug\(L\.k\)\}\/standings/.test(src));
ok("source: stNextRoundCheck fetches via espnSlug(L.k)", (src.match(/soccer\/\$\{espnSlug\(L\.k\)\}\/standings/g) || []).length === 2);
ok("source: espnEvents fetches scoreboards via espnSlug(lg) (x2)", (src.match(/soccer\/\$\{espnSlug\(lg\)\}\/scoreboard\?dates=\$\{dates\}/g) || []).length === 2);
ok("source: espnIdFor fetches via espnSlug(lg)", /soccer\/\$\{espnSlug\(lg\)\}\/scoreboard\?dates=\$\{day\}/.test(src));
ok("source: no bare ${L.k}/standings URL remains", !src.includes("soccer/${L.k}/standings"));

console.log("== 2. fail-old / pass-new: the Saudi MD14 table posts (dry run) ==");
{
  const env = makeEnv();
  // Pre-seed the 2h settle: same sig/rnd as the live rows, snap taken 3h ago.
  await env.STATE.put("st:snap:sau.1", JSON.stringify({ rnd, sig, t: Date.now() - 3 * 3600000 }));
  const out = await standingsRun(env, true);
  const sau = out.filter((o) => o.id === "sau.1" || o.kind === "standings");
  ok("the ksa.1 standings URL WAS fetched (old code: never fetched)", fetched.some((u) => u.includes("/soccer/ksa.1/standings")), fetched.filter((u) => u.includes("standings")).join(","));
  ok("the sau.1 standings URL was NOT fetched (old code: fetched, 400)", !fetched.some((u) => u.includes("/soccer/sau.1/standings")), fetched.filter((u) => u.includes("standings")).join(","));
  ok('no sau.1 "standings fetch" skip (old code: skip, table never posts)', !sau.some((o) => o.skip === "standings fetch"), JSON.stringify(sau.map((o) => o.skip || o.kind)));
  const post = out.find((o) => o.kind === "standings" && typeof o.message === "string" && o.message.includes("بعد الجولة 14"));
  ok("the MD14 table posts in dry mode (round 14)", !!post, JSON.stringify(out.map((o) => o.skip || o.kind)));
  if (post) {
    const lines = post.message.split("\n").filter((l) => /^(🥇|🥈|🥉|\d+\.)/.test(l));
    ok("18 rows render in the table", lines.length === 18, "rows=" + lines.length);
    ok("top row is الهلال with 36 points", lines[0] && lines[0].includes("36"), lines[0] || "");
    ok("table header names the Saudi league", post.message.includes("الدوري السعودي"), post.message.split("\n")[0] || "");
  } else {
    ok("18 rows render in the table", false, "no post entry");
    ok("top row is الهلال with 36 points", false, "no post entry");
    ok("table header names the Saudi league", false, "no post entry");
  }
}

console.log("== 3. gate pins: Saudi one-big / both-big unchanged ==");
{
  const SPL = "Saudi Pro League";
  ok("one-big Saudi tie still blocked (saudi)", koGatePass({ home: "Al Nassr", away: "Al Kholood", lgName: SPL }, SPL) === "saudi");
  ok("both-big Saudi tie still passes", koGatePass({ home: "Al Nassr", away: "Al Qadsiah", lgName: SPL }, SPL) === "");
  ok("Al Nassr key + Arabic unchanged by the slug change", teamKey("Al Nassr").k === "al nassr" && teamLookup("Al Nassr") === "النصر");
  ok("Al Qadsiah key + Arabic unchanged by the slug change", teamKey("Al Qadsiah").k === "al qadsiah" && teamLookup("Al Qadsiah") === "القادسية");
  // The gate itself passes on the synthetic MD14 bundle (proves the test setup, not the fix).
  const evs = MD14_PAIRS.map(([home, away], i) => ({ date: new Date(Date.now() - (8 * 60 - i * 20) * 60000).toISOString(), st: "post", home, away }));
  const g = stRoundGate(evs, Date.now());
  ok("stRoundGate passes on the MD14 bundle (setup pin)", !!g.ok, JSON.stringify(g));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
