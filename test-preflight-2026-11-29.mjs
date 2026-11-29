// test-preflight-2026-11-29.mjs — daily Sports pre-flight fix, Sun 29 Nov 2026.
// HIGH-1 (crest+gates audit §8): Brighton–Newcastle 15:05 CET posts NOTHING on
// the automated paths — BIG held bare "Newcastle" only, so bigTeam("Newcastle
// United") === false, koGatePass === "small", toArabic KO/goal/HT/FT all null,
// while popular("Newcastle United") === true, so the lineup WILL post ~14:05 CET
// and then the match goes silent at KO. Fix: BIG += "Newcastle United" (mirrors
// the literal "Manchester United" entry). TEAMS is NOT changed — mapping the full
// form to نيوكاسل would corrupt the rendered name (stays نيوكاسل يونايتد).
// MEDIUM-2 + LOW-1 (crest+gates audit §5): seven teams have no Arabic names —
// teamLookup null, posts render transliterated. Fix: TEAMS_EXTRA += "Deportivo
// A Coruña": "ديبورتيفو لاكورونيا" (arwiki pageid 31496), "Coritiba": "كوريتيبا"
// (203046), "Vitória": "فيتوريا" (3359163), "Internacional": "إنتيرناسيونال"
// (no arwiki title, translit only), "RB Bragantino": "ريد بل براغانتينو"
// (2707695), "Mirassol": "ميراسول" (no arwiki title, translit only),
// "Athletico Paranaense": "أتلتيكو باراناينسي" (2104382); + FM_BADGE_SEED
// "deportivo a coruna": 9783 (FotMob id verified live 29 Nov from the 20261129
// day bundle, Deportivo–Barcelona 5868143, logo PNG 200 — removes the scan-only
// dependency). Deportivo posts TODAY vs Barcelona 16:15 CET; the six Brazil
// teams play dark matches today but render wrong whenever they appear as the
// small side. 8th entry, bare "Deportivo": "ديبورتيفو لاكورونيا" — REQUIRED for
// the ESPN arm: ESPN esp.1 lists Deportivo La Coruña as bare "Deportivo"
// (id 90, slug esp.deportivo_coruna), so crestMatch's Arabic arm needs
// teamLookup("Deportivo") to equal the same Arabic form; the 7 named entries
// alone leave crestMatch null on the ESPN arm (verified live 29 Nov).
// "Deportivo Alavés"/"Deportivo Riestra" keep their own spellings and are
// unaffected (exact keys differ). Run: node test-preflight-2026-11-29.mjs
// (stubbed fetch that THROWS on any call + in-memory STATE, no live calls)
import { readFileSync } from "node:fs";
import { teamLookup, translitName, resolveCheap, TEAMS, TEAMS_EXTRA, teamKey, bigTeam, popular, koGatePass, toArabic, crestMatch, fmBadgeId, FM_BADGE_SEED } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv() {
  const store = new Map();
  return { store, STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } } };
}
const realFetch = globalThis.fetch;
let fetchCalls = 0;
globalThis.fetch = async (url) => { fetchCalls++; throw new Error("live fetch forbidden in this test: " + url); };

const SEVEN = {
  "Deportivo A Coruña": "ديبورتيفو لاكورونيا",
  "Coritiba": "كوريتيبا",
  "Vitória": "فيتوريا",
  "Internacional": "إنتيرناسيونال",
  "RB Bragantino": "ريد بل براغانتينو",
  "Mirassol": "ميراسول",
  "Athletico Paranaense": "أتلتيكو باراناينسي",
};
const ESPN_DEP = [{ n: ["Deportivo", "Deportivo", "Deportivo"], u: "https://a.espncdn.com/i/teamlogos/soccer/500/90.png" }];
const KO_RAW = "⚽ KICKOFF — Brighton & Hove Albion 0–0 Newcastle United. Premier League";
const GOAL_RAW = "GOAL! 10' — Player scores for Newcastle United. Brighton & Hove Albion 0–1 Newcastle United. Premier League";
const HT_RAW = "⏸️ HALFTIME. Brighton & Hove Albion 0–1 Newcastle United. Premier League";
const FT_RAW = "🏁 FULLTIME. Brighton & Hove Albion 0–1 Newcastle United. Premier League";

console.log("== 1. HIGH-1: Newcastle United is big on every automated gate ==");
ok('bigTeam("Newcastle United") === true', bigTeam("Newcastle United") === true, JSON.stringify(bigTeam("Newcastle United")));
ok('bigTeam("Newcastle") still === true (bare form kept)', bigTeam("Newcastle") === true, JSON.stringify(bigTeam("Newcastle")));
ok('koGatePass(Brighton–Newcastle, "Premier League") === "" (passes)', koGatePass({ home: "Brighton & Hove Albion", away: "Newcastle United" }, "Premier League") === "", JSON.stringify(koGatePass({ home: "Brighton & Hove Albion", away: "Newcastle United" }, "Premier League")));
{
  const ko = toArabic(KO_RAW, "mustcover", {});
  ok("toArabic KO Brighton–Newcastle is non-null", ko !== null);
  ok("toArabic KO renders the FULL Arabic name نيوكاسل يونايتد (not bare نيوكاسل)", !!ko && ko.includes("نيوكاسل يونايتد"), JSON.stringify(ko && ko.slice(0, 80)));
  const goal = toArabic(GOAL_RAW, "mustcover", {});
  ok("toArabic goal Newcastle is non-null", goal !== null);
  ok("toArabic goal renders نيوكاسل يونايتد", !!goal && goal.includes("نيوكاسل يونايتد"), JSON.stringify(goal && goal.slice(0, 80)));
  const ht = toArabic(HT_RAW, "mustcover", {});
  ok("toArabic HT Brighton–Newcastle is non-null", ht !== null);
  const ft = toArabic(FT_RAW, "mustcover", {});
  ok("toArabic FT Brighton–Newcastle is non-null", ft !== null);
  ok("toArabic FT names Newcastle United as the winner", !!ft && ft.includes("نيوكاسل يونايتد"), JSON.stringify(ft && ft.slice(0, 80)));
}

console.log("== 2. HIGH-1: the other United full spellings stay NOT-big ==");
for (const n of ["Leeds United", "West Ham United", "AFC Bournemouth"]) {
  ok(`bigTeam("${n}") still === false (correctly NOT in BIG)`, bigTeam(n) === false, JSON.stringify(bigTeam(n)));
}
ok('popular("Newcastle United") still === true (lineup gate unchanged)', popular("Newcastle United") === true, JSON.stringify(popular("Newcastle United")));
ok('bigTeam("Newcastle Jets") === false (no Newcastle-prefix overreach)', bigTeam("Newcastle Jets") === false, JSON.stringify(bigTeam("Newcastle Jets")));

console.log("== 3. MEDIUM-2 + LOW-1: the seven teams resolve to their Arabic forms ==");
for (const [en, ar] of Object.entries(SEVEN)) {
  ok(`TEAMS_EXTRA["${en}"] === "${ar}"`, TEAMS_EXTRA[en] === ar, JSON.stringify(TEAMS_EXTRA[en]));
  ok(`teamLookup("${en}") === "${ar}"`, teamLookup(en) === ar, JSON.stringify(teamLookup(en)));
}
{
  const env = makeEnv();
  const before = fetchCalls;
  for (const [en, ar] of Object.entries(SEVEN)) {
    const got = await resolveCheap(`{{T:${en}}}`, env);
    ok(`resolveCheap("{{T:${en}}}") === "${ar}" (dict wins over translit)`, got === ar, JSON.stringify(got));
  }
  ok("no live fetch was needed (dict hits, zero fetch calls)", fetchCalls === before, "fetchCalls=" + (fetchCalls - before));
}

console.log("== 4. MEDIUM-2: Deportivo crest — seed + ESPN arm ==");
ok('FM_BADGE_SEED["deportivo a coruna"] === 9783', FM_BADGE_SEED["deportivo a coruna"] === 9783, JSON.stringify(FM_BADGE_SEED["deportivo a coruna"]));
{
  const env = makeEnv();
  const id = await fmBadgeId(env, "Deportivo A Coruña");
  ok('fmBadgeId("Deportivo A Coruña") === 9783 (seed hit, no bundle scan)', id === 9783, JSON.stringify(id));
}
ok('crestMatch(ESPN esp.1 Deportivo id 90, "Deportivo A Coruña") resolves to the 90.png URL (Arabic bridge)', crestMatch(ESPN_DEP, "Deportivo A Coruña") === "https://a.espncdn.com/i/teamlogos/soccer/500/90.png", JSON.stringify(crestMatch(ESPN_DEP, "Deportivo A Coruña")));
ok('teamLookup("Deportivo") === "ديبورتيفو لاكورونيا" (bare ESPN spelling bridge)', teamLookup("Deportivo") === "ديبورتيفو لاكورونيا", JSON.stringify(teamLookup("Deportivo")));
ok('teamLookup("Deportivo Alavés") still === "ألافيس" (bare entry does not collide)', teamLookup("Deportivo Alavés") === "ألافيس", JSON.stringify(teamLookup("Deportivo Alavés")));

console.log("== 5. regression guards: PR #92 six names still resolve ==");
for (const [en, ar] of Object.entries({ "Botafogo": "بوتافوغو", "Bahia": "باهيا", "Málaga": "مالقا", "Paderborn": "بادربورن", "Schalke 04": "شالكه", "Elversberg": "إلفيرسبيرغ" })) {
  ok(`teamLookup("${en}") still === "${ar}" (PR #92, must not regress)`, teamLookup(en) === ar, JSON.stringify(teamLookup(en)));
}

console.log("== 6. no-collision proof: the new keys add nothing new ==");
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  ok("no-collision audit: exactly the 1 pre-existing collision, nothing new", collisions.length === 1 && collisions[0][0] === "temouchent", JSON.stringify(collisions.map(([k]) => k)));
  for (const en of [...Object.keys(SEVEN), "Deportivo"]) {
    const k = teamKey(en).k;
    ok(`"${k}" maps to exactly one Arabic value`, groups.get(k)?.size === 1, JSON.stringify([...(groups.get(k) || [])]));
  }
}

console.log("== 7. source pins (the fix is in the file, not just in behaviour) ==");
ok('source: BIG carries "Newcastle United"', src.includes('"Newcastle","Newcastle United"'));
for (const [en, ar] of Object.entries(SEVEN)) {
  ok(`source: TEAMS_EXTRA carries "${en}":"${ar}"`, src.includes(`"${en}":"${ar}"`));
}
ok('source: TEAMS_EXTRA carries bare "Deportivo":"ديبورتيفو لاكورونيا"', src.includes('"Deportivo":"ديبورتيفو لاكورونيا"'));
ok('source: FM_BADGE_SEED carries "deportivo a coruna": 9783', src.includes('"deportivo a coruna": 9783'));

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
