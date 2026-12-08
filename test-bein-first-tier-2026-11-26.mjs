// test-bein-first-tier-2026-11-26.mjs — beIN first tier, Thu 26 Nov 2026 (Momo 14:44 CET: add ONLY Celtic + Benfica tonight).
// Gate change: "Benfica","SL Benfica","Celtic","Celtic FC" join BIG and POP_TEAMS
// (24 Nov invariant: a POP club must also be in BIG, or popular() disagrees with the lineup gate).
// Fixtures tonight (ESPN scoreboard dates=20261126, verified live): Viktoria Plzen v Benfica 17:45Z (18:45 CET),
// Torreense v Celtic 20:00Z (21:00 CET), both UEFA Europa League.
// Stays dark: Dinamo Zagreb–Bayer Leverkusen, Ajax–Thun (UECL), Borac Banja Luka–Atalanta (UECL).
// Names: "Benfica" + "Celtic" already resolve via TEAMS (worker.js L47-48) — no duplicate added;
// "Celtic FC" + "Torreense" added to TEAMS_EXTRA.
// Crests: Plzen already seeded (FM_BADGE_ALIAS plzen 6033); Benfica/Celtic/Torreense/Plzen resolve
// on the ESPN uefa.europa arm — the logo hrefs below are the LIVE 25 Nov /teams responses,
// copied from test-preflight-crests-2026-11-26.mjs.
// Run: node test-bein-first-tier-2026-11-26.mjs (stubbed fetch + in-memory STATE, no live calls)
import { readFileSync } from "node:fs";
import { bigTeam, isPopTeam, popular, koGatePass, teamLookup, teamKey, TEAMS, TEAMS_EXTRA, FM_BADGE_ALIAS, crestFor } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv() {
  const store = new Map();
  return { store, STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } } };
}

// ---------- (1) the gate: tonight's two ties pass, the other three stay dark ----------
console.log("== 1. koGatePass: Plzen–Benfica + Torreense–Celtic pass; Dinamo–Leverkusen + Borac–Atalanta pass too (4 Dec BIG-list); Ajax–Thun stays small ==");
ok("ko plzen-benfica", koGatePass({ home: "Viktoria Plzen", away: "Benfica" }, "UEFA Europa League") === "", JSON.stringify(koGatePass({ home: "Viktoria Plzen", away: "Benfica" }, "UEFA Europa League")));
ok("ko benfica-plzen (reversed)", koGatePass({ home: "Benfica", away: "Viktoria Plzen" }, "UEFA Europa League") === "");
ok("ko torreense-celtic", koGatePass({ home: "Torreense", away: "Celtic" }, "UEFA Europa League") === "", JSON.stringify(koGatePass({ home: "Torreense", away: "Celtic" }, "UEFA Europa League")));
ok("ko celtic-torreense (reversed)", koGatePass({ home: "Celtic", away: "Torreense" }, "UEFA Europa League") === "");
ok("ko sl-benfica spelling", koGatePass({ home: "Viktoria Plzen", away: "SL Benfica" }, "UEFA Europa League") === "");
ok("ko celtic-fc spelling", koGatePass({ home: "Torreense", away: "Celtic FC" }, "UEFA Europa League") === "");
ok("ko dinamo-leverkusen passes (Leverkusen BIG, 4 Dec BIG-list)", koGatePass({ home: "Dinamo Zagreb", away: "Bayer Leverkusen" }, "UEFA Europa League") === "");
ok("ko ajax-thun stays small", koGatePass({ home: "Ajax", away: "Thun" }, "UEFA Conference League") === "small");
ok("ko borac-atalanta passes (Atalanta BIG, 4 Dec BIG-list)", koGatePass({ home: "Borac Banja Luka", away: "Atalanta" }, "UEFA Conference League") === "");
ok("ko marseille-levski still passes (control)", koGatePass({ home: "Marseille", away: "Levski Sofia" }, "UEFA Europa League") === "");

// ---------- (2) BIG + POP: the four spellings, in both sets (the 24 Nov invariant) ----------
console.log("== 2. bigTeam / isPopTeam / popular: the four spellings, both sets ==");
for (const n of ["Benfica", "SL Benfica", "Celtic", "Celtic FC"]) {
  ok("big-" + n, bigTeam(n) === true);
  ok("pop-" + n, isPopTeam(n) === true);
  ok("popular-" + n, popular(n) === true);
}
ok("big-leverkusen-is-big (4 Dec BIG-list)", bigTeam("Bayer Leverkusen") === true);
ok("big-ajax-not-big", bigTeam("Ajax") === false);
ok("big-atalanta-is-big (4 Dec BIG-list)", bigTeam("Atalanta") === true);
ok("pop-leverkusen-not-pop", isPopTeam("Bayer Leverkusen") === false);

// ---------- (3) Arabic names resolve ----------
// NOTE: toArabic() is a full score-LINE translator (parseScore-based), not a name
// resolver — the name resolver is teamLookup(). The brief's "toArabic resolves"
// means the names resolve to Arabic; teamLookup is the call that proves it.
console.log("== 3. teamLookup: Benfica / Celtic / Celtic FC / Torreense / Plzen ==");
ok('teamLookup Benfica', teamLookup("Benfica") === "بنفيكا", JSON.stringify(teamLookup("Benfica")));
ok('teamLookup SL Benfica', teamLookup("SL Benfica") === "بنفيكا", JSON.stringify(teamLookup("SL Benfica")));
ok('teamLookup Celtic', teamLookup("Celtic") === "سلتيك", JSON.stringify(teamLookup("Celtic")));
ok('teamLookup Celtic FC', teamLookup("Celtic FC") === "سلتيك", JSON.stringify(teamLookup("Celtic FC")));
ok('teamLookup Torreense', teamLookup("Torreense") === "تورينسي", JSON.stringify(teamLookup("Torreense")));
ok('teamLookup Viktoria Plzen', teamLookup("Viktoria Plzen") === "فكتوريا بلزن", JSON.stringify(teamLookup("Viktoria Plzen")));
ok('TEAMS_EXTRA["Celtic FC"]', TEAMS_EXTRA["Celtic FC"] === "سلتيك");
ok('TEAMS_EXTRA["Torreense"]', TEAMS_EXTRA["Torreense"] === "تورينسي");

// ---------- (4) no-collision proof for the new names (same audit as the pre-flight test) ----------
console.log("== 4. no-collision audit: the new names add no collision ==");
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  // 2026-12-08 (Q-071 fix round): ZERO collisions — the pre-existing
  // temouchent collision is gone (4 Dec spelling unification: both
  // 'CR Temouchent' and 'Temouchent' map to the same Arabic value).
  ok("no-collision audit: ZERO collisions (temouchent unified 4 Dec)", collisions.length === 0, JSON.stringify(collisions.map(([k]) => k)));
  ok('celtic == celtic fc (intended merge, one Arabic value)', teamKey("Celtic").k === teamKey("Celtic FC").k && groups.get("celtic")?.size === 1 && groups.get("celtic").has("سلتيك"));
}

// ---------- (5) crests: Plzen seed + ESPN uefa.europa arm resolves all four ----------
console.log("== 5. crests: Plzen seed + ESPN uefa.europa arm ==");
ok('FM_BADGE_ALIAS["plzen"] === 6033', FM_BADGE_ALIAS["plzen"] === 6033, JSON.stringify(FM_BADGE_ALIAS["plzen"]));
ok("source: CREST_ALL contains uefa.europa", /const CREST_ALL = \[[^\]]*"uefa\.europa"/.test(src));
{
  // ESPN logo hrefs are the LIVE 25 Nov /teams responses (copied from test-preflight-crests-2026-11-26.mjs).
  const espnUel = {"sports": [{"leagues": [{"teams": [
    {"team": {"displayName": "Benfica", "shortDisplayName": "Benfica", "name": "Benfica", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/1929.png"}]}},
    {"team": {"displayName": "Celtic", "shortDisplayName": "Celtic", "name": "Celtic", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/256.png"}]}},
    {"team": {"displayName": "Torreense", "shortDisplayName": "Torreense", "name": "Torreense", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/21615.png"}]}},
    {"team": {"displayName": "Viktoria Plzen", "shortDisplayName": "Viktoria Plzen", "name": "Viktoria Plzen", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/11706.png"}]}}
  ]}]}]};
  const espnEmpty = { sports: [{ leagues: [{ teams: [] }] }] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("site.api.espn.com")) {
      if (u.includes("uefa.europa")) return { ok: true, json: async () => espnUel };
      return { ok: true, json: async () => espnEmpty };
    }
    if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
    throw new Error("unexpected fetch: " + u);
  };
  const env = makeEnv();
  const cases = [
    ["Benfica", "https://a.espncdn.com/i/teamlogos/soccer/500/1929.png"],
    ["SL Benfica", "https://a.espncdn.com/i/teamlogos/soccer/500/1929.png"],
    ["Celtic", "https://a.espncdn.com/i/teamlogos/soccer/500/256.png"],
    ["Celtic FC", "https://a.espncdn.com/i/teamlogos/soccer/500/256.png"],
    ["Torreense", "https://a.espncdn.com/i/teamlogos/soccer/500/21615.png"],
    ["Viktoria Plzen", "https://a.espncdn.com/i/teamlogos/soccer/500/11706.png"],
    ["Plzen", "https://a.espncdn.com/i/teamlogos/soccer/500/11706.png"],
  ];
  for (const [name, want] of cases) {
    const c = await crestFor(env, name, "espn");
    ok("KO crestFor " + name, c?.u === want, JSON.stringify(c));
  }
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
