// test-b3-needwd-remo.mjs — B3 §4.3 merged (Opus 4 + Fable needwd).
// The single line that caused #11, isolated: the needWd (Wikidata-label) save was the
// ONLY save path in resolveNames with no phonetic check.
// NOTE: the literal "Remo" case can no longer reach needWd — teamLookup("Remo") is now
// a dict hit ("ريمو"), so the poisoned t3:remo path is bypassed entirely. The gate is
// proven here with "Bobo", a control team with the same phonetic shape (a 2-token label
// scoring 0.333 at the 0.4 bar), plus the Remo arithmetic pins.
import { resolveNames, phonOK } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

const origFetch = globalThis.fetch;
const fakeEnv = () => {
  const mem = new Map();
  return { STATE: { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v, o) => { mem.set(k, v); }, }, _mem: mem };
};
// Stub: enwiki returns a page with a football shortdesc, no langlink, wikibase_item Q1;
// wdLabels returns the controlled Arabic label for Q1; everything else is empty.
const stubFetch = (label) => async (url) => {
  const u = String(url);
  if (u.includes("en.wikipedia.org") && u.includes("action=query")) {
    const titles = decodeURIComponent(u.split("titles=")[1] || "").split("|");
    const pages = titles.map((t) => ({ title: t, langlinks: [], pageprops: { "wikibase-shortdesc": "Bobo football club", "wikibase_item": "Q1" } }));
    return { ok: true, json: async () => ({ query: { pages } }) };
  }
  if (u.includes("wikidata.org") && u.includes("wbgetentities")) {
    return { ok: true, json: async () => ({ entities: { Q1: { labels: { ar: { value: label } }, sitelinks: {}, descriptions: { en: { value: "football club" } } } } }) };
  }
  return { ok: true, json: async () => ({ query: { search: [] }, entities: {} }) };
};

try {
  // The arithmetic Part 1 relied on.
  ok('phonOK("Remo", "ريمو ستارز", 0.4) === false (0.333)', phonOK("Remo", "ريمو ستارز", 0.4) === false);
  ok('phonOK("Remo", "ريمو", 0.4) === true', phonOK("Remo", "ريمو", 0.4) === true);

  // A failing label is NOT saved and the name falls through to translit.
  globalThis.fetch = stubFetch("بوبو ستارز");
  const env1 = fakeEnv();
  const r1 = await resolveNames(["TBobo"], env1);
  ok('failing label "بوبو ستارز" is not saved', ![...env1._mem.values()].includes("بوبو ستارز"));
  ok('failing label: how is "translit", not "wikidata"', r1.how["TBobo"] === "translit");

  // Control: a label that passes 0.4 IS saved with how "wikidata".
  globalThis.fetch = stubFetch("بوبو");
  const env2 = fakeEnv();
  const r2 = await resolveNames(["TBobo"], env2);
  ok('passing label "بوبو" is saved', [...env2._mem.values()].includes("بوبو"));
  ok('passing label: how is "wikidata"', r2.how["TBobo"] === "wikidata");
} finally {
  globalThis.fetch = origFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
