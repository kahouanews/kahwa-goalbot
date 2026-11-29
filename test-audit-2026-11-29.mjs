// test-audit-2026-11-29.mjs — Sports morning audit 2026-11-29 fixes (kahwa-goalbot).
// E3 Ipswich "إبسويكه" (dict + translitName ch-digraph), E4 Alysson truncated name,
// E6 ASKO coach (Seydou Zerbo), U1 Wiliete coach (Beto Bianchi), E8 LaLiga round
// label mode->max. Every check FAILS on main and PASSES with the fix.
// Run: node test-audit-2026-11-29.mjs  (exit 1 on any FAIL)
import { tr, translitName, pl, teamKey, coachOverrideFor, COACH_OVERRIDES, t2Standings, t2Caption, T2_COMPS } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

// ---------- E3 — Ipswich "إبسويكه" ----------
// The FT item carries bare "Ipswich" (no "Town"): it missed the dict, fell through
// Wikipedia (town article) to transliteration, and translitName's c special-case
// ran before the "ch" digraph, giving "إبسويكه". Both layers are fixed.
ok("E3 tr(\"Ipswich\") === إيبسويتش (dict)", tr("Ipswich") === "إيبسويتش", tr("Ipswich"));
ok("E3 tr(\"Ipswich Town\") still إيبسويتش تاون", tr("Ipswich Town") === "إيبسويتش تاون", tr("Ipswich Town"));
ok("E3 translitName(\"Ipswich\") === إبسويتش (ch digraph wins)", translitName("Ipswich") === "إبسويتش", translitName("Ipswich"));
ok("E3 translitName(\"Chelsea\") === تشيلسي (was كيلسي)", translitName("Chelsea") === "تشيلسي", translitName("Chelsea"));
// Pins: plain-c behaviour unchanged (c+e/i/y -> "س", else "ك").
ok("E3 pin translitName(\"Luka Doncic\") still لوكا دونسيك", translitName("Luka Doncic") === "لوكا دونسيك", translitName("Luka Doncic"));
ok("E3 pin translitName(\"Schalke 04\") still شالكي", translitName("Schalke 04") === "شالكي", translitName("Schalke 04"));
ok("E3 pin translitName(\"Xavi\") still كسافي", translitName("Xavi") === "كسافي", translitName("Xavi"));

// ---------- E4 — Alysson full name truncated ----------
// Upstream Latin is the 5-part "Alysson Edward Franco da Rocha"; the FT post
// rendered exactly those five parts. Full name (Wikipedia + avfc.co.uk):
// Alysson Edward Franco da Rocha dos Santos.
ok("E4 pl 5-part Alysson carries dos Santos", pl("Alysson Edward Franco da Rocha") === "أليسون إدوارد فرانكو دا روشا دوس سانتوس", pl("Alysson Edward Franco da Rocha"));
ok("E4 pl 6-part Alysson guard", pl("Alysson Edward Franco da Rocha dos Santos") === "أليسون إدوارد فرانكو دا روشا دوس سانتوس", pl("Alysson Edward Franco da Rocha dos Santos"));

// ---------- E6 + U1 — stale-Wikipedia coach overrides ----------
// coachOf() reads the English-Wikipedia infobox: ASKO still "Ibrahima Ayeva",
// Wiliete still "Paulino Júnior". Real coaches (live-verified 29 Nov):
// ASKO = Seydou Zerbo (elbotola 27/28 Nov, africasoccer, tvevents "Zerbo S.");
// Wiliete = Beto Bianchi (club XI graphic 28 Nov, panafricafootball, Soccer Laduma).
ok("E6/U1 COACH_OVERRIDES has asko kara", COACH_OVERRIDES["asko kara"] === "Seydou Zerbo");
ok("E6/U1 COACH_OVERRIDES has wiliete + wiliete benguela", COACH_OVERRIDES["wiliete"] === "Beto Bianchi" && COACH_OVERRIDES["wiliete benguela"] === "Beto Bianchi");
ok("E6 coachOverrideFor(\"ASKO Kara\") === Seydou Zerbo", coachOverrideFor("ASKO Kara") === "Seydou Zerbo", coachOverrideFor("ASKO Kara"));
ok("E6 coachOverrideFor(\"ASKO de Kara\") === Seydou Zerbo (ESPN spelling)", coachOverrideFor("ASKO de Kara") === "Seydou Zerbo", coachOverrideFor("ASKO de Kara"));
ok("U1 coachOverrideFor(\"Wiliete Benguela\") === Beto Bianchi (FotMob spelling)", coachOverrideFor("Wiliete Benguela") === "Beto Bianchi", coachOverrideFor("Wiliete Benguela"));
ok("U1 coachOverrideFor(\"Wiliete SC\") === Beto Bianchi (ESPN spelling)", coachOverrideFor("Wiliete SC") === "Beto Bianchi", coachOverrideFor("Wiliete SC"));
ok("E6/U1 no override for other teams (Raja CA, Real Madrid)", coachOverrideFor("Raja CA") === "" && coachOverrideFor("Real Madrid") === "", JSON.stringify([coachOverrideFor("Raja CA"), coachOverrideFor("Real Madrid")]));
ok("E6 pl(\"Seydou Zerbo\") === سيدو زيربو", pl("Seydou Zerbo") === "سيدو زيربو", pl("Seydou Zerbo"));
ok("U1 pl(\"Beto Bianchi\") === بيتو بيانكي", pl("Beto Bianchi") === "بيتو بيانكي", pl("Beto Bianchi"));

// ---------- E8 — LaLiga round label 13 -> 14 ----------
// 28 Nov evening: 12 teams on P13, 8 on P14 (4 MD14 matches done). The old
// mode-based n said 13; the round in progress is 14 (max games played).
const realFetch = globalThis.fetch;
const jsonResp = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
function fakeEnv(seeds = {}) {
  const m = new Map(Object.entries(seeds));
  return { TABLE_V2: "true", ENABLED2: "true", ROUND_ALBUM: "true",
    STATE: { _m: m,
      get: async (k, type) => { if (k === "guard:log") return m.get(k) ?? "[]"; const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const st = (n, v) => ({ name: n, value: v });
const LALIGA = ["FC Barcelona", "Real Madrid", "Atlético de Madrid", "Real Betis", "Real Sociedad", "Athletic Bilbao", "Sevilla", "Alavés", "Elche", "Valencia", "Villarreal", "Getafe", "Girona", "Osasuna", "Celta de Vigo", "Rayo Vallecano", "Mallorca", "Espanyol", "Leganés", "Real Valladolid"];
const entry = ([id, en, rank, P, pts]) => ({ team: { id, displayName: en, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] }, note: { description: "" },
  stats: [st("rank", rank), st("gamesPlayed", P), st("wins", Math.floor(pts / 3)), st("ties", pts % 3), st("losses", 0), st("pointsFor", 20), st("pointsAgainst", 10), st("pointDifferential", 10), st("points", pts)] });
const esp1 = T2_COMPS.find((c) => c.lg === "esp.1");
async function tableWith(Ps) {
  const rows = LALIGA.map((en, i) => [`${1000 + i}`, en, i + 1, Ps[i], 36 - i]);
  globalThis.fetch = async (url) => {
    if (String(url).includes("/esp.1/standings")) return jsonResp({ children: [{ standings: { entries: rows.map(entry) } }] });
    return new Response("{}", { status: 404 });
  };
  return t2Standings(fakeEnv(), esp1);
}
{
  // 28 Nov evening shape: 12 teams P13, 8 teams P14 (Barça 36 pts on P13).
  const Ps = LALIGA.map((_, i) => (i < 12 ? 13 : 14));
  const T = await tableWith(Ps);
  ok("E8 mid-round 12xP13+8xP14: n === 14 (round in progress, not mode 13)", !T.err && T.n === 14 && T.rows.length === 20, T.err || ("n=" + T.n + " rows=" + (T.rows && T.rows.length)));
  ok("E8 prov caption reads الجولة 14", !T.err && t2Caption(esp1, T, "prov").includes("الجولة 14"), !T.err ? t2Caption(esp1, T, "prov").split("\n")[0] : T.err);
}
{
  const T = await tableWith(LALIGA.map(() => 14));
  ok("E8 control all P14: n === 14", !T.err && T.n === 14, T.err || ("n=" + T.n));
}
{
  const T = await tableWith(LALIGA.map(() => 13));
  ok("E8 control all P13: n === 13 (completed round keeps its number)", !T.err && T.n === 13, T.err || ("n=" + T.n));
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
