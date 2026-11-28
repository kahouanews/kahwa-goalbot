// test-preflight-2026-11-28.mjs — daily Sports pre-flight fix, Sat 28 Nov 2026.
// LOW-1 (crest audit §5): six teams have no Arabic names — teamLookup null,
// posts render transliterated via resolveCheap. Fix: TEAMS_EXTRA +=
// "Botafogo": "بوتافوغو", "Bahia": "باهيا", "Málaga": "مالقا",
// "Paderborn": "بادربورن", "Schalke 04": "شالكه", "Elversberg": "إلفيرسبيرغ".
// Grounding (arwiki titles checked live 28 Nov): بوتافوغو exists, باهيا exists,
// مالقا exists, بادربورن exists, شالكه exists; Elversberg has NO arwiki title
// (transliteration only). Three are REAL rendering changes vs translitName
// (Málaga مالقا not مالاغا; Paderborn بادربورن not باديربورن; Schalke شالكه
// not شالكي) — the dict now wins on both paths. Botafogo/Bahia/Elversberg
// match translit, but the dict entry is still needed for the Arabic bridge
// (crestMatch Arabic arm) + consistency. Key style follows the existing
// accented keys ("Alavés", "Mönchengladbach", "Grêmio") and the "Mainz 05"
// trailing-number pattern ("Schalke 04"); teamKey strips accents (NFD), so
// unaccented/case variants resolve via the normalized index too.
// Run: node test-preflight-2026-11-28.mjs  (stubbed fetch that THROWS on any call
// + in-memory STATE, no live calls)
import { readFileSync } from "node:fs";
import { teamLookup, translitName, resolveCheap, TEAMS, TEAMS_EXTRA, teamKey } from "./worker.js";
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

const SIX = {
  "Botafogo": "بوتافوغو",
  "Bahia": "باهيا",
  "Málaga": "مالقا",
  "Paderborn": "بادربورن",
  "Schalke 04": "شالكه",
  "Elversberg": "إلفيرسبيرغ",
};

console.log("== 1. LOW-1: the six teams resolve to their arwiki Arabic forms ==");
for (const [en, ar] of Object.entries(SIX)) {
  ok(`TEAMS_EXTRA["${en}"] === "${ar}"`, TEAMS_EXTRA[en] === ar, JSON.stringify(TEAMS_EXTRA[en]));
  ok(`teamLookup("${en}") === "${ar}"`, teamLookup(en) === ar, JSON.stringify(teamLookup(en)));
}

console.log("== 2. LOW-1: translitName pinned (unchanged) + resolveCheap agreement ==");
// translitName itself is UNCHANGED (last-resort transliterator). For Málaga /
// Paderborn / Schalke it still renders the OLD form — the dict now wins, so
// both the sync lookup and the async placeholder path serve the arwiki form.
const TRANSLIT = {
  "Botafogo": "بوتافوغو", "Bahia": "باهيا", "Málaga": "مالاغا",
  "Paderborn": "باديربورن", "Schalke 04": "شالكي", "Elversberg": "إلفيرسبيرغ",
};
for (const [en, tr] of Object.entries(TRANSLIT)) {
  ok(`translitName("${en}") still "${tr}" (unchanged last resort — pinned, not fixed)`, translitName(en) === tr, JSON.stringify(translitName(en)));
}
{
  const env = makeEnv();
  const before = fetchCalls;
  for (const [en, ar] of Object.entries(SIX)) {
    const got = await resolveCheap(`{{T:${en}}}`, env);
    ok(`resolveCheap("{{T:${en}}}") === "${ar}" (dict wins over translit)`, got === ar, JSON.stringify(got));
  }
  ok("resolveCheap agreement: teamLookup == resolveCheap for all six", Object.entries(SIX).every(([en, ar]) => teamLookup(en) === ar));
  ok("no live fetch was needed (dict hits, zero fetch calls)", fetchCalls === before, "fetchCalls=" + (fetchCalls - before));
}

console.log("== 3. regression guards: PR #56 Fluminense/Cruzeiro still resolve ==");
ok('teamLookup("Fluminense") === "فلومينينسي" (PR #56, must not regress)', teamLookup("Fluminense") === "فلومينينسي", JSON.stringify(teamLookup("Fluminense")));
ok('teamLookup("Cruzeiro") === "كروزيرو" (PR #56, must not regress)', teamLookup("Cruzeiro") === "كروزيرو", JSON.stringify(teamLookup("Cruzeiro")));

console.log("== 4. accent / case variants resolve (normalized index) ==");
ok('teamLookup("Malaga") === "مالقا" (unaccented FotMob spelling)', teamLookup("Malaga") === "مالقا", JSON.stringify(teamLookup("Malaga")));
ok('teamLookup("MÁLAGA") === "مالقا" (uppercase)', teamLookup("MÁLAGA") === "مالقا", JSON.stringify(teamLookup("MÁLAGA")));
ok('teamLookup("malaga") === "مالقا" (lowercase)', teamLookup("malaga") === "مالقا", JSON.stringify(teamLookup("malaga")));
ok('teamLookup("BOTAFOGO") === "بوتافوغو" (uppercase)', teamLookup("BOTAFOGO") === "بوتافوغو", JSON.stringify(teamLookup("BOTAFOGO")));
ok('teamKey("Schalke 04").k === "schalke 04" (trailing number kept, like "Mainz 05")', teamKey("Schalke 04").k === "schalke 04", JSON.stringify(teamKey("Schalke 04").k));

console.log("== 5. no-collision proof: the 6 new keys add nothing new ==");
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  ok("no-collision audit: exactly the 1 pre-existing collision, nothing new", collisions.length === 1 && collisions[0][0] === "temouchent", JSON.stringify(collisions.map(([k]) => k)));
  for (const [en, ar] of Object.entries(SIX)) {
    const k = teamKey(en).k;
    ok(`"${k}" maps to exactly one Arabic value ("${ar}")`, groups.get(k)?.size === 1 && groups.get(k).has(ar), JSON.stringify([...(groups.get(k) || [])]));
  }
}

console.log("== 6. source pins (the fix is in the file, not just in behaviour) ==");
for (const [en, ar] of Object.entries(SIX)) {
  ok(`source: TEAMS_EXTRA carries "${en}":"${ar}"`, src.includes(`"${en}":"${ar}"`));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
