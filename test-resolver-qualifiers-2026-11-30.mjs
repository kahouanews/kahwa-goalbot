// test-resolver-qualifiers-2026-11-30.mjs — gL1-R3 (per-file fix wave, 30 Nov 2026).
// resolveNames L221-332: youth/women qualifiers must be canonical (Latin name only),
// identical on fresh resolution and cache hit; every save path phonetic-gated;
// missing wdLabels entries, whole-word team match, hyphen word count, env-less
// Gemini step, and throwing KV reads all degrade instead of breaking resolution.
// Mocked fetch + fake KV — no live network. Pre-fix code fails 15 of 19 checks.
import { resolveNames, runReset, phonOK, teamKey, teamLookup } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS", name); } else { fail++; console.log("FAIL:", name, extra); } };

// ---------- mock fetch ----------
let scenario = {};
globalThis.fetch = async (url) => {
  const u = String(url);
  const j = async () => {
    if (u.includes("en.wikipedia.org")) return scenario.enwiki || { query: { pages: [] } };
    if (u.includes("wbgetentities")) return scenario.wdLabels || { entities: {} };
    if (u.includes("wbsearchentities")) return scenario.wdSearch || { search: [] };
    if (u.includes("ar.wikipedia.org")) return scenario.arwiki || { query: { search: [] } };
    return {};
  };
  return { json: j, ok: true };
};

// ---------- fake KV ----------
const kvStore = () => {
  const m = new Map();
  return {
    m,
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, v); },
  };
};
const envWith = (kv) => ({ STATE: kv });

// sanity: helpers behave as the analysis assumes
console.log("teamKey Kilmarnock U21 Women:", JSON.stringify(teamKey("Kilmarnock U21 Women")));
console.log("teamLookup Real Madrid U21:", teamLookup("Real Madrid U21"));
console.log("phonOK Kilmarnock U21 vs qualified label (0.4):", phonOK("Kilmarnock U21", "كيلمارنوك للسيدات تحت 21 سنة", 0.4));
console.log("phonOK Kilmarnock vs غلاسكو (0.4):", phonOK("Kilmarnock", "غلاسكو", 0.4));
console.log("phonOK Foo Saint-Bar vs فو سانت بار (0.65):", phonOK("Foo Saint-Bar", "فو سانت بار", 0.65));

// ---------- F1a: fresh enwiki youth team must carry the qualifier ----------
{
  const kv = kvStore();
  scenario = {
    enwiki: { query: { pages: [{ title: "Kilmarnock", langlinks: [{ title: "كيلمارنوك" }], pageprops: { "wikibase-shortdesc": "Scottish football club", wikibase_item: "Q1" } }] } },
  };
  const r = await resolveNames(["TKilmarnock U21"], envWith(kv), 6);
  ok("F1a fresh enwiki U21 carries تحت 21 سنة", r.got["TKilmarnock U21"] === "كيلمارنوك تحت 21 سنة", JSON.stringify(r.got));
  // 2026-12-01 (#155 rebase): cache keys are t4:/p4: since B3-Q1 — the t3: lookup
  // below pinned the pre-B3 scheme; the property under test (bare cached name) is unchanged.
  ok("F1a cache stores bare name", kv.m.get("t4:kilmarnock") === "كيلمارنوك", JSON.stringify([...kv.m.entries()]));
  // F1b: second call (cache hit) must return the SAME name as the first call
  scenario = {};
  const r2 = await resolveNames(["TKilmarnock U21"], envWith(kv), 6);
  ok("F1b cache-hit name == fresh name", r2.got["TKilmarnock U21"] === r.got["TKilmarnock U21"], `first=${r.got["TKilmarnock U21"]} second=${r2.got["TKilmarnock U21"]}`);
}

// ---------- F1c: qualified Wikidata label must not double on re-read ----------
{
  const kv = kvStore();
  scenario = {
    enwiki: { query: { pages: [{ title: "Kilmarnock U21", langlinks: [], pageprops: { "wikibase-shortdesc": "Scottish women's football club", wikibase_item: "Q456" } }] } },
    wdLabels: { entities: { Q456: { sitelinks: {}, labels: { ar: { value: "كيلمارنوك للسيدات تحت 21 سنة" } }, descriptions: { en: { value: "Scottish women's football club" } } } } },
  };
  const r1 = await resolveNames(["TKilmarnock U21 Women"], envWith(kv), 6);
  console.log("F1c call1:", JSON.stringify(r1.got), "cache:", JSON.stringify([...kv.m.entries()]));
  scenario = {};
  const r2 = await resolveNames(["TKilmarnock U21 Women"], envWith(kv), 6);
  console.log("F1c call2:", JSON.stringify(r2.got));
  ok("F1c call1 canonical qualifier", r1.got["TKilmarnock U21 Women"] === "كيلمارنوك تحت 21 سنة للسيدات", JSON.stringify(r1.got));
  ok("F1c call2 identical, no doubled للسيدات", r2.got["TKilmarnock U21 Women"] === "كيلمارنوك تحت 21 سنة للسيدات", JSON.stringify(r2.got));
}

// ---------- F2: wikidata label without phonetic gate must not be cached/published ----------
{
  const kv = kvStore();
  scenario = {
    enwiki: { query: { pages: [{ title: "Kilmarnock", langlinks: [], pageprops: { "wikibase-shortdesc": "Scottish football club", wikibase_item: "Q789" } }] } },
    wdLabels: { entities: { Q789: { sitelinks: {}, labels: { ar: { value: "مدريد" } }, descriptions: { en: { value: "Spanish football club" } } } } },
    wdSearch: { search: [] },
    arwiki: { query: { search: [] } },
  };
  const r = await resolveNames(["TKilmarnock"], envWith(kv), 6);
  ok("F2 wrong wikidata label NOT served", r.got["TKilmarnock"] !== "مدريد", JSON.stringify(r.got));
  ok("F2 falls through to translit كيلمارنوك", r.got["TKilmarnock"] === "كيلمارنوك" && r.how["TKilmarnock"] === "translit", JSON.stringify(r));
  ok("F2 wrong label NOT cached", kv.m.get("t4:kilmarnock") !== "مدريد", JSON.stringify([...kv.m.entries()]));
}

// ---------- F3: missing wdLabels entry must not abort wikidata-search ----------
{
  const kv = kvStore();
  scenario = {
    wdSearch: { search: [
      { id: "Q999", label: "K. McAllister", description: "Scottish footballer" },
      { id: "Q888", label: "K. McAllister", description: "Scottish footballer who plays for Kilmarnock" },
    ] },
    // Q999 deliberately ABSENT from entities (missing/failed label fetch)
    wdLabels: { entities: { Q888: { sitelinks: {}, labels: { ar: { value: "ماك أليستر" } }, descriptions: { en: { value: "Scottish footballer who plays for Kilmarnock" } } } } },
  };
  const r = await resolveNames(["PK. McAllister@@Kilmarnock"], envWith(kv), 6);
  ok("F3 second candidate still tried after missing label entry", r.got["PK. McAllister@@Kilmarnock"] === "ماك أليستر" && r.how["PK. McAllister@@Kilmarnock"] === "wikidata-search", JSON.stringify(r));
}

// ---------- F4: team-preference must match whole words, not substrings ("al") ----------
{
  const kv = kvStore();
  scenario = {
    enwiki: { query: { pages: [] } },
    wdSearch: { search: [
      // Q1 desc passes the L299 filter (no "team"/"club" word) yet contains "al"
      // as a substring ("Algerian") — the L309 team test must NOT fire on it.
      { id: "Q1", label: "Ali Benali", description: "Algerian footballer" },
      { id: "Q2", label: "Ali Benali", description: "Saudi footballer who plays for Al Hilal" },
    ] },
    wdLabels: { entities: {
      Q1: { sitelinks: {}, labels: { ar: { value: "علي بن علي" } }, descriptions: { en: { value: "Algerian footballer" } } },
      Q2: { sitelinks: {}, labels: { ar: { value: "علي بنالي" } }, descriptions: { en: { value: "Saudi footballer who plays for Al Hilal" } } },
    } },
  };
  const r = await resolveNames(["PAli Benali@@Al Hilal"], envWith(kv), 6);
  ok("F4 team-matching candidate wins (علي بنالي)", r.got["PAli Benali@@Al Hilal"] === "علي بنالي", JSON.stringify(r));
}

// ---------- F5: hyphenated Latin must not undercount Arabic words ----------
{
  const kv = kvStore();
  scenario = {
    enwiki: { query: { pages: [] } },
    wdSearch: { search: [] },
    arwiki: { query: { search: [{ title: "فو سانت بار" }] } },
  };
  const r = await resolveNames(["TFoo Saint-Bar"], envWith(kv), 6);
  ok("F5 arwiki hyphenated name accepted", r.got["TFoo Saint-Bar"] === "فو سانت بار" && r.how["TFoo Saint-Bar"] === "arwiki-search", JSON.stringify(r));
}

// ---------- F6: env-less call reaching Gemini must not throw ----------
{
  runReset();
  scenario = { enwiki: { query: { pages: [] } }, wdSearch: { search: [] }, arwiki: { query: { search: [] } } };
  let threw = null, r = null;
  try { r = await resolveNames(["TKilmarnock"], null, 6); } catch (e) { threw = e; }
  ok("F6 env-less resolveNames does not throw at gemName", threw === null, threw ? String(threw) : "");
  ok("F6 env-less falls through to translit", r && r.got["TKilmarnock"] === "كيلمارنوك", JSON.stringify(r && r.got));
}

// ---------- F7: throwing KV get must degrade to a miss, not reject ----------
{
  const throwingEnv = { STATE: { get: async () => { throw new Error("kv down"); }, put: async () => {} } };
  scenario = {
    enwiki: { query: { pages: [{ title: "Kilmarnock", langlinks: [{ title: "كيلمارنوك" }], pageprops: { "wikibase-shortdesc": "Scottish football club", wikibase_item: "Q1" } }] } },
  };
  let threw = null, r = null;
  try { r = await resolveNames(["TKilmarnock"], throwingEnv, 6); } catch (e) { threw = e; }
  ok("F7 throwing KV get does not reject resolveNames", threw === null, threw ? String(threw) : "");
  ok("F7 throwing KV get resolves via enwiki", r && r.got["TKilmarnock"] === "كيلمارنوك", JSON.stringify(r && r.got));
}

// ---------- No-regression ----------
{
  // N1: good cache still trusted (P path untouched)
  const kv = kvStore();
  const goodEnv = { STATE: { get: async (k) => (String(k).includes("akkal") ? "أكال" : null), put: async () => {} } };
  scenario = {};
  const r = await resolveNames(["PS. Akkal@@ES Setif"], goodEnv, 6);
  ok("N1 good cache still trusted", r.got["PS. Akkal@@ES Setif"] === "أكال" && r.how["PS. Akkal@@ES Setif"] === "cache", JSON.stringify(r));
  // N2: senior team enwiki — no spurious qualifier added
  const kv2 = kvStore();
  scenario = { enwiki: { query: { pages: [{ title: "Kilmarnock", langlinks: [{ title: "كيلمارنوك" }], pageprops: { "wikibase-shortdesc": "Scottish football club", wikibase_item: "Q1" } }] } } };
  const r2 = await resolveNames(["TKilmarnock"], envWith(kv2), 6);
  ok("N2 senior enwiki stays bare", r2.got["TKilmarnock"] === "كيلمارنوك" && r2.how["TKilmarnock"] === "enwiki", JSON.stringify(r2));
  // N3: women-only team — single qualifier, stable across calls
  const kv3 = kvStore();
  scenario = { enwiki: { query: { pages: [{ title: "Kilmarnock", langlinks: [{ title: "كيلمارنوك" }], pageprops: { "wikibase-shortdesc": "Scottish women's football club", wikibase_item: "Q1" } }] } } };
  const r3a = await resolveNames(["TKilmarnock Women"], envWith(kv3), 6);
  scenario = {};
  const r3b = await resolveNames(["TKilmarnock Women"], envWith(kv3), 6);
  ok("N3 women-only qualifier once + stable", r3a.got["TKilmarnock Women"] === "كيلمارنوك للسيدات" && r3b.got["TKilmarnock Women"] === "كيلمارنوك للسيدات", `${r3a.got["TKilmarnock Women"]} / ${r3b.got["TKilmarnock Women"]}`);
  // N4: dict path with qualifier untouched
  const r4 = await resolveNames(["TReal Madrid U21"], envWith(kvStore()), 6);
  ok("N4 dict youth path untouched", r4.got["TReal Madrid U21"] === "ريال مدريد تحت 21 سنة" && r4.how["TReal Madrid U21"] === "dict", JSON.stringify(r4));
}

console.log(`harness: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
