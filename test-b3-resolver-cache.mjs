// test-b3-resolver-cache.mjs — B3 §4.3 merged (Opus 3 + Fable cache-guard).
// resolveNames with a fake env and a stubbed global fetch, so no network runs.
// The fetch stub answers enwiki step-1 with a langlink equal to translitName(base)
// (phonOK 1.0 by construction) and empty results everywhere else, so step 3 translits.
// NOTE (pre-comparison Opus draft): the original test-3 draft asserted p3:/t3: keys and
// a "p3:gabriel" poisoned read. The comparison COMBINES Fable's p4:/t4: rekey with
// Opus's per-club mononym qualifier, so this file asserts p4:/p4i:/t4: ONLY — no p3:/t3:
// key is ever read or written. The bare "Gabriel" poisoned read is covered by the
// bare-first gate (test-b3-bare-first.mjs), which fires before the cache is consulted.
import { resolveNames, translitName } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

const origFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("en.wikipedia.org") && u.includes("action=query")) {
    const titles = decodeURIComponent(u.split("titles=")[1] || "").split("|");
    const pages = titles.map((t) => ({ title: t, langlinks: [{ title: translitName(t.replace(/\s*\(.*?\)\s*/g, "").trim()) }], pageprops: { "wikibase-shortdesc": "French footballer" } }));
    return { ok: true, json: async () => ({ query: { pages } }) };
  }
  return { ok: true, json: async () => ({ query: { search: [] }, entities: {} }) };
};

const allGets = [], allPuts = [];
const fakeEnv = (seed = {}) => {
  const mem = new Map(Object.entries(seed));
  return {
    _mem: mem,
    STATE: {
      get: async (k) => { allGets.push(k); return mem.has(k) ? mem.get(k) : null; },
      put: async (k, v, o) => { allPuts.push([k, v, o]); mem.set(k, v); },
    },
  };
};

try {
  // 1) Mononym cache key is per club (p4: + @@teamKey).
  let env = fakeEnv();
  await resolveNames(["PVallex@@Arsenal"], env);
  ok('mononym key is p4:vallex@@arsenal', allPuts.some(([k]) => k === "p4:vallex@@arsenal"));
  const env2 = fakeEnv();
  await resolveNames(["PVallex@@Flamengo"], env2);
  ok('mononym key differs per club (p4:vallex@@flamengo)', allPuts.some(([k]) => k === "p4:vallex@@flamengo"));

  // 2) Multi-token keys are unchanged (no @@ suffix).
  const env3 = fakeEnv();
  await resolveNames(["PAlex Vallex@@Como"], env3);
  ok('multi-token key is p4:alex vallex (no @@)', allPuts.some(([k]) => k === "p4:alex vallex"));

  // 3) Initial form reads the p4i: key, per club.
  const env4 = fakeEnv({ "p4i:vallex@@real madrid": translitName("Vallex") });
  const r3 = await resolveNames(["PK. Vallex@@Real Madrid"], env4);
  ok('initial form served from p4i:vallex@@real madrid', r3.how["PK. Vallex@@Real Madrid"] === "cache" && r3.got["PK. Vallex@@Real Madrid"] === translitName("Vallex"));
  const env5 = fakeEnv({ "p4i:vallex@@arsenal": "فاليكس-أرسنال" });
  const r3b = await resolveNames(["PK. Vallex@@Real Madrid"], env5);
  ok('initial form does NOT serve another club’s entry', r3b.how["PK. Vallex@@Real Madrid"] !== "cache");

  // 4) Finite TTL on every name save (30d). Pin the old bug: the options object must
  // exist and carry 2592000 — ttlOf({}) is 0, i.e. never expire.
  const namePuts = allPuts.filter(([k]) => /^(p4i?|t4):/.test(k));
  ok('every name save carries expirationTtl 2592000', namePuts.length > 0 && namePuts.every(([, , o]) => o && o.expirationTtl === 2592000));

  // 5) Poisoned cache read is refused (4 words > 2+1 — the D-B3-1 word-count rule).
  // (The pre-fallback draft used "أليكس فاليكس جونيور" — 3 words, which the word-count
  // rule accepts; the length rule that caught it is gone, see test-b3-namefits.mjs.)
  const env6 = fakeEnv({ "p4:alex vallex": "أليكس فاليكس جونيور الثالث" });
  const r5 = await resolveNames(["PAlex Vallex@@Como"], env6);
  ok('poisoned cache read refused (not "أليكس فاليكس جونيور الثالث")', r5.got["PAlex Vallex@@Como"] !== "أليكس فاليكس جونيور الثالث");
  ok('poisoned cache read: how is not "cache"', r5.how["PAlex Vallex@@Como"] !== "cache");

  // 5b) A cache entry naming ANOTHER player's dict value is refused (dict-value clause),
  // even though it passes the word-count rule (2 words for a 2-word name).
  const env6b = fakeEnv({ "p4:alex vallex": "أليكس ميريت" });
  const r5b = await resolveNames(["PAlex Vallex@@Como"], env6b);
  ok('cache entry naming another player refused (not "أليكس ميريت")', r5b.got["PAlex Vallex@@Como"] !== "أليكس ميريت");
  ok('cache entry naming another player: how is not "cache"', r5b.how["PAlex Vallex@@Como"] !== "cache");

  // 6) Good cache entry still served.
  const env7 = fakeEnv({ "p4:alex vallex": "أليكس فالي" });
  const r6 = await resolveNames(["PAlex Vallex@@Como"], env7);
  ok('good cache entry served', r6.how["PAlex Vallex@@Como"] === "cache" && r6.got["PAlex Vallex@@Como"] === "أليكس فالي");

  // 7) Team cache path: T is exempt from nameOK and still served from t4:.
  const env8 = fakeEnv({ "t4:zanzibar": "زنجبار" });
  const r7 = await resolveNames(["TZanzibar"], env8);
  ok('team cache served from t4:', r7.how["TZanzibar"] === "cache" && r7.got["TZanzibar"] === "زنجبار");

  // 8) Bare-first gate bypasses a poisoned bare-name cache entry entirely.
  const env9 = fakeEnv({ "p4:gabriel@@arsenal": "غابرييل جيسوس" });
  const before = allGets.length;
  const r8 = await resolveNames(["PGabriel@@Arsenal"], env9);
  ok('bare-first: poisoned p4:gabriel not served', r8.got["PGabriel@@Arsenal"] === "غابريل" && r8.how["PGabriel@@Arsenal"] === "bare-first");
  ok('bare-first: no cache read for the poisoned key', !allGets.slice(before).some((k) => k.includes("gabriel")));

  // 9) No p3:/t3: key is ever read or written.
  await new Promise((r) => setTimeout(r, 0));
  ok('no p3:/p3i:/t3: key read or written', ![...allGets, ...allPuts.map(([k]) => k)].some((k) => /^(p3i?|t3):/.test(k)));
} finally {
  globalThis.fetch = origFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
