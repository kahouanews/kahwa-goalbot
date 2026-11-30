// test-b3-bare-first.mjs — B3 §4.3 (Fable's bare-first test, merged).
// A bare first name must never reach the cache or the network: it is transliterated
// (how "bare-first") so a poisoned "p4:gabriel@@arsenal" -> "غابرييل جيسوس" entry can
// never turn "Gabriel" into another Gabriel.
import { resolveNames, bareFirstName } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

ok('bareFirstName("Gabriel") === true', bareFirstName("Gabriel") === true);
ok('bareFirstName("Mohamed") === true', bareFirstName("Mohamed") === true);
ok('bareFirstName("Nnadi") === false', bareFirstName("Nnadi") === false);
ok('bareFirstName("Gabriel Jesus") === false', bareFirstName("Gabriel Jesus") === false);

const origFetch = globalThis.fetch;
let fetchCalls = 0;
globalThis.fetch = async () => { fetchCalls++; return { ok: true, json: async () => ({}) }; };
try {
  // The env must support nmReview's rev:names get/put (the gate awaits nmReview).
  const mem = new Map([["p4:gabriel@@arsenal", "غابرييل جيسوس"]]);
  const env = { STATE: { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { mem.set(k, v); } } };
  const r = await resolveNames(["PGabriel@@Arsenal"], env);
  ok('bare-first: got "غابريل", not the poisoned "غابرييل جيسوس"', r.got["PGabriel@@Arsenal"] === "غابريل");
  ok('bare-first: how is "bare-first"', r.how["PGabriel@@Arsenal"] === "bare-first");
  ok('bare-first: no network fetch was made', fetchCalls === 0);
} finally {
  globalThis.fetch = origFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
