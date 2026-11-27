// test-preflight-2026-11-27.mjs — daily Sports pre-flight fix, Fri 27 Nov 2026.
// LOW-1 (audit §8): Fluminense + Cruzeiro have no Arabic names — teamLookup null,
// posts render transliterated via resolveCheap, and translitName disagrees on
// Cruzeiro (كروزايرو) vs the arwiki form (كروزيرو). Fix: TEAMS_EXTRA +=
// "Fluminense": "فلومينينسي", "Cruzeiro": "كروزيرو" (both arwiki-grounded:
// Fluminense title فلومينينسي exists; Cruzeiro club article is نادي كروزيرو).
// LOW-3 (audit §8): Austrian Bundesliga mis-keyed as ger.1 — fmLgKey's bare
// "Bundesliga" branch had no ccode gate (probed live: fmLgKey('Bundesliga','AUT')
// === 'ger.1'). Fix: gate the bare branch on (ccode === undefined || ccode === "GER"),
// mirroring the EPL/Serie A/Ligue 1 ccode-gated pattern in the same function.
// "German Bundesliga" stays ungated (the name is unambiguous — only Germany).
// Run: node test-preflight-2026-11-27.mjs  (stubbed fetch that THROWS on any call
// + in-memory STATE, no live calls)
import { readFileSync } from "node:fs";
import { teamLookup, translitName, resolveCheap, fmLgKey, TEAMS, TEAMS_EXTRA, teamKey } from "./worker.js";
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

console.log("== 1. LOW-1: Fluminense + Cruzeiro resolve to their arwiki Arabic forms ==");
ok('TEAMS_EXTRA["Fluminense"] === "فلومينينسي"', TEAMS_EXTRA["Fluminense"] === "فلومينينسي", JSON.stringify(TEAMS_EXTRA["Fluminense"]));
ok('TEAMS_EXTRA["Cruzeiro"] === "كروزيرو"', TEAMS_EXTRA["Cruzeiro"] === "كروزيرو", JSON.stringify(TEAMS_EXTRA["Cruzeiro"]));
ok('teamLookup("Fluminense") === "فلومينينسي"', teamLookup("Fluminense") === "فلومينينسي", JSON.stringify(teamLookup("Fluminense")));
ok('teamLookup("Cruzeiro") === "كروزيرو"', teamLookup("Cruzeiro") === "كروزيرو", JSON.stringify(teamLookup("Cruzeiro")));
ok('teamLookup("Fluminense") is not null (was null on main)', teamLookup("Fluminense") !== null);
ok('teamLookup("Cruzeiro") is not null (was null on main)', teamLookup("Cruzeiro") !== null);

console.log("== 2. LOW-1: translitName/resolveCheap agreement for Cruzeiro ==");
// translitName itself is UNCHANGED (last-resort transliterator): it still renders
// Cruzeiro as كروزايرو. The disagreement is fixed by the dict winning: both the
// sync lookup and the async placeholder path now serve the same arwiki form.
ok('translitName("Cruzeiro") still "كروزايرو" (unchanged last resort — pinned, not fixed)', translitName("Cruzeiro") === "كروزايرو", JSON.stringify(translitName("Cruzeiro")));
{
  const env = makeEnv();
  const before = fetchCalls;
  const gotCru = await resolveCheap("{{T:Cruzeiro}}", env);
  ok('resolveCheap("{{T:Cruzeiro}}") === "كروزيرو" (dict wins over translit)', gotCru === "كروزيرو", JSON.stringify(gotCru));
  const gotFlu = await resolveCheap("{{T:Fluminense}}", env);
  ok('resolveCheap("{{T:Fluminense}}") === "فلومينينسي"', gotFlu === "فلومينينسي", JSON.stringify(gotFlu));
  ok("resolveCheap agreement: teamLookup == resolveCheap for both clubs", teamLookup("Cruzeiro") === gotCru && teamLookup("Fluminense") === gotFlu);
  ok("no live fetch was needed (dict hit, zero fetch calls)", fetchCalls === before, "fetchCalls=" + (fetchCalls - before));
}

console.log("== 3. LOW-3: fmLgKey ccode gate on the bare Bundesliga branch ==");
ok('fmLgKey("Bundesliga","AUT") !== "ger.1" (was ger.1 on main)', fmLgKey("Bundesliga", "AUT") !== "ger.1", JSON.stringify(fmLgKey("Bundesliga", "AUT")));
ok('fmLgKey("Bundesliga","AUT") === "" (uncovered, not mis-keyed)', fmLgKey("Bundesliga", "AUT") === "", JSON.stringify(fmLgKey("Bundesliga", "AUT")));
ok('fmLgKey("Bundesliga","GER") === "ger.1"', fmLgKey("Bundesliga", "GER") === "ger.1", JSON.stringify(fmLgKey("Bundesliga", "GER")));
ok('fmLgKey("Bundesliga") === "ger.1" (legacy callers pass no ccode — old behaviour kept)', fmLgKey("Bundesliga") === "ger.1", JSON.stringify(fmLgKey("Bundesliga")));
ok('fmLgKey("German Bundesliga","GER") === "ger.1"', fmLgKey("German Bundesliga", "GER") === "ger.1", JSON.stringify(fmLgKey("German Bundesliga", "GER")));
ok('fmLgKey("German Bundesliga") === "ger.1" (unambiguous name, ungated by design)', fmLgKey("German Bundesliga") === "ger.1", JSON.stringify(fmLgKey("German Bundesliga")));

console.log("== 4. regression guards: the sibling ccode gates still work ==");
ok('fmLgKey("Premier League","ENG") === "eng.1"', fmLgKey("Premier League", "ENG") === "eng.1", JSON.stringify(fmLgKey("Premier League", "ENG")));
ok('fmLgKey("Premier League","EGY") === "egy.1" (Egypt guard first)', fmLgKey("Premier League", "EGY") === "egy.1", JSON.stringify(fmLgKey("Premier League", "EGY")));
ok('fmLgKey("Premier League","UKR") === "" (not EPL)', fmLgKey("Premier League", "UKR") === "", JSON.stringify(fmLgKey("Premier League", "UKR")));
ok('fmLgKey("Serie A","ITA") === "ita.1"', fmLgKey("Serie A", "ITA") === "ita.1", JSON.stringify(fmLgKey("Serie A", "ITA")));
ok('fmLgKey("Serie A","BRA") === "bra.1" (Brazil guard first)', fmLgKey("Serie A", "BRA") === "bra.1", JSON.stringify(fmLgKey("Serie A", "BRA")));
ok('fmLgKey("Ligue 1","FRA") === "fra.1"', fmLgKey("Ligue 1", "FRA") === "fra.1", JSON.stringify(fmLgKey("Ligue 1", "FRA")));
ok('fmLgKey("Ligue 1","ALG") === "alg" (Algeria guard first)', fmLgKey("Ligue 1", "ALG") === "alg", JSON.stringify(fmLgKey("Ligue 1", "ALG")));

console.log("== 5. no-collision proof: the 2 new keys add nothing new ==");
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  ok("no-collision audit: exactly the 1 pre-existing collision, nothing new", collisions.length === 1 && collisions[0][0] === "temouchent", JSON.stringify(collisions.map(([k]) => k)));
  ok('"fluminense" maps to exactly one Arabic value', groups.get("fluminense")?.size === 1 && groups.get("fluminense").has("فلومينينسي"), JSON.stringify([...(groups.get("fluminense") || [])]));
  ok('"cruzeiro" maps to exactly one Arabic value', groups.get("cruzeiro")?.size === 1 && groups.get("cruzeiro").has("كروزيرو"), JSON.stringify([...(groups.get("cruzeiro") || [])]));
  ok('teamKey("Fluminense") === "fluminense"', teamKey("Fluminense").k === "fluminense", JSON.stringify(teamKey("Fluminense").k));
  ok('teamKey("Cruzeiro") === "cruzeiro"', teamKey("Cruzeiro").k === "cruzeiro", JSON.stringify(teamKey("Cruzeiro").k));
}

console.log("== 6. source pins (the fix is in the file, not just in behaviour) ==");
ok('source: TEAMS_EXTRA carries "Fluminense":"فلومينينسي"', src.includes('"Fluminense":"فلومينينسي"'));
ok('source: TEAMS_EXTRA carries "Cruzeiro":"كروزيرو"', src.includes('"Cruzeiro":"كروزيرو"'));
ok('source: fmLgKey bare-Bundesliga branch is ccode-gated on GER', /Bundesliga\$\/i\.test\(n\) && \(ccode === undefined \|\| ccode === "GER"\)/.test(src));
ok('source: fmLgKey "German Bundesliga" branch stays ungated', /German Bundesliga\$\/i\.test\(n\)\) return "ger\.1"/.test(src));

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
