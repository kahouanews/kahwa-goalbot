// test-preflight-2026-12-04-ksa1-crest.mjs — pre-flight crest fix, Fri 4 Dec 2026.
// Predicted error (CREST-GATES-AUDIT-2026-12-04 §0b/§8 MEDIUM-1): ESPN's Saudi
// slug is ksa.1, NOT sau.1 — live-verified this morning (scoreboard 200 with all
// 4 Fri games; /teams 200, logos TRUE for all 18 SPL clubs). But ksa.1 was in
// NEITHER CREST_LG nor CREST_ALL, so crestFor's ESPN arm never read it and Saudi
// crests were FotMob-only (FotMob has 401'd from this VM for 3 days; if the
// worker's FotMob leg fails, tonight's both-big Al Nassr–Al Qadsiah card goes
// crestless). Fix: "ksa.1" added to CREST_ALL ONLY (crest arm). NOT added to
// ESPN_LG (sau.1 src fotmob already owns the KO path); the ksa.1->sau.1 key
// mapping (fotmobScorersByTeams) is untouched.
// Run: node test-preflight-2026-12-04-ksa1-crest.mjs (stubbed fetch + in-memory STATE, no live calls)
// The ksa.1 stub below is the LIVE 4 Dec /teams response (18 teams, real ids;
// logo hrefs follow ESPN's /teamlogos/soccer/500/<id>.png pattern, as recorded
// in the pre-flight raw payload espn-teams-ksa.1.json). The FotMob arm is left
// live-seeded (all 18 SPL clubs ARE seeded) so the test proves the ESPN arm
// specifically: old code returns src "fotmob", new code returns src "espn".
import { readFileSync } from "node:fs";
import { crestFor, crestMatch, crestList, koGatePass, teamKey, teamLookup, ESPN_LG } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv() {
  const store = new Map();
  return { store, STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v, o) => { store.set(k, v); } } };
}

// LIVE 4 Dec ksa.1 /teams payload (18 teams; espn-teams-ksa.1.json).
const KSA1 = [["Abha", "21833"], ["Al Ahli", "8346"], ["Al Diriyah", "131746"], ["Al Ettifaq", "8363"], ["Al Faisaly", "21446"], ["Al Fateh", "13033"], ["Al Fayha", "21827"], ["Al Hazem", "21964"], ["Al Hilal", "929"], ["Al Ittihad", "2276"], ["Al Khaleej", "21829"], ["Al Kholood", "22028"], ["Al Nassr", "817"], ["Al Qadsiah", "22022"], ["Al Riyadh", "21965"], ["Al Shabab", "793"], ["Al Taawoun", "18459"], ["Neom SC", "130899"]];
const espnTeams = (lg) => {
  if (lg !== "ksa.1") return { sports: [{ leagues: [{ teams: [] }] }] };
  return { sports: [{ leagues: [{ teams: KSA1.map(([displayName, id]) => ({ team: { displayName, shortDisplayName: displayName, name: displayName, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] } })) }] }] };
};
const fetched = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  fetched.push(u);
  if (u.includes("site.api.espn.com")) {
    const lg = u.split("/soccer/")[1].split("/teams")[0];
    return { ok: true, json: async () => espnTeams(lg) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};
const espnLogo = (id) => `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png`;

console.log("== 1. source: ksa.1 in the crest arm only, KO path untouched ==");
ok('source: CREST_ALL contains "ksa.1"', /const CREST_ALL = \[[^\]]*"ksa\.1"/.test(src));
ok('source: CREST_ALL still lists the old leagues (no replacement)', /const CREST_ALL = \[[^\]]*"eng\.1"[^\]]*"bra\.1"[^\]]*"caf\.champions"/.test(src));
{
  const sau = ESPN_LG.find((e) => e.k === "sau.1");
  ok('ESPN_LG still carries sau.1 with src "fotmob" (KO path untouched)', !!sau && sau.src === "fotmob", JSON.stringify(sau));
  ok('ESPN_LG carries NO ksa.1 entry (no new KO/corroboration path)', !ESPN_LG.some((e) => e.k === "ksa.1"));
}

console.log("== 2. crestFor resolves Saudi clubs on the ESPN arm ==");
{
  const env = makeEnv();
  const nassr = await crestFor(env, "Al Nassr", "saudi-pro-league.goalbot.dev");
  ok("Al Nassr crest src is espn (old code: fotmob)", nassr && nassr.src === "espn", JSON.stringify(nassr));
  ok("Al Nassr crest URL is the live ESPN logo 817", nassr && nassr.u === espnLogo("817"), JSON.stringify(nassr));
  const qadsiah = await crestFor(env, "Al Qadsiah", "saudi-pro-league.goalbot.dev");
  ok("Al Qadsiah crest src is espn (old code: fotmob)", qadsiah && qadsiah.src === "espn", JSON.stringify(qadsiah));
  ok("Al Qadsiah crest URL is the live ESPN logo 22022", qadsiah && qadsiah.u === espnLogo("22022"), JSON.stringify(qadsiah));
  const neom = await crestFor(env, "Neom SC", "saudi-pro-league.goalbot.dev");
  ok('Neom SC (ESPN spelling) crest src is espn', neom && neom.src === "espn", JSON.stringify(neom));
  ok("Neom SC crest URL is the live ESPN logo 130899", neom && neom.u === espnLogo("130899"), JSON.stringify(neom));
  ok("the ksa.1 teams list was actually fetched", fetched.some((u) => u.includes("/soccer/ksa.1/teams")), fetched.filter((u) => u.includes("ksa.1")).join(","));
  // Both-big tie tonight still resolves per side (cardCrests is per-side since PR #29).
  ok("Al Nassr key + Arabic unchanged by the crest change", teamKey("Al Nassr").k === "al nassr" && teamLookup("Al Nassr") === "النصر");
  ok("Al Qadsiah key + Arabic unchanged by the crest change", teamKey("Al Qadsiah").k === "al qadsiah" && teamLookup("Al Qadsiah") === "القادسية");
}

console.log("== 3. crestMatch / crestList on the stubbed ksa.1 list ==");
{
  const env = makeEnv();
  const L = await crestList(env, "ksa.1");
  ok("crestList(ksa.1) returns all 18 live clubs", Array.isArray(L) && L.length === 18, "len=" + (L && L.length));
  ok('crestMatch finds Al Nassr by exact key', crestMatch(L, "Al Nassr") === espnLogo("817"), JSON.stringify(crestMatch(L, "Al Nassr")));
  ok('crestMatch finds Neom SC by exact key', crestMatch(L, "Neom SC") === espnLogo("130899"), JSON.stringify(crestMatch(L, "Neom SC")));
  ok('crestMatch finds Al Qadsiah via the Arabic bridge too', crestMatch(L, "Al Qadisiyah") === espnLogo("22022"), JSON.stringify(crestMatch(L, "Al Qadisiyah")));
}

console.log("== 4. no new posts from crests alone (gates unchanged) ==");
{
  const SPL = "Saudi Pro League";
  ok("one-big Saudi tie still blocked (saudi)", koGatePass({ home: "Al Nassr", away: "Al Kholood", lgName: SPL }, SPL) === "saudi");
  ok("both-big Saudi tie still passes", koGatePass({ home: "Al Nassr", away: "Al Qadsiah", lgName: SPL }, SPL) === "");
  ok("NEOM one-big tie still blocked (saudi)", koGatePass({ home: "NEOM", away: "Al Kholood", lgName: SPL }, SPL) === "saudi");
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
