// test-perfile-g68-f02-2026-12-01.mjs — goalbot g68-F02 (phase 2, slice g04).
// canonJson serialises a Date as {} (latent hash collision): a Date has no own
// enumerable keys, so the object branch returns "{}" — canonJson({d: new
// Date(0)}) is '{"d":{}}', identical to canonJson({d: {}}), while
// JSON.stringify gives the ISO string. Two payloads differing only by a date
// therefore hash identically (the P1-16 stale-image failure, replayed).
// Fix: honour toJSON (Date -> ISO string, as JSON.stringify does); undefined
// follows JSON.stringify too (dropped in objects, null in arrays).
// Run: node test-perfile-g68-f02-2026-12-01.mjs (exit 1 on any FAIL)
// Base: goalbot main 911a0d54 (live worker.js sha256 9d9550b0…).
const mod = await import("./worker.js");
const { canonJson, sha16 } = mod;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name + (extra ? " " + extra : "")); } };

check("canonJson is exported", typeof canonJson === "function", typeof canonJson);
if (typeof canonJson === "function") {
  // ---------- NEW behaviour (fails on pristine) ----------
  check("Date renders as its ISO string (JSON.stringify parity)",
    canonJson({ d: new Date(0) }) === '{"d":"1970-01-01T00:00:00.000Z"}', canonJson({ d: new Date(0) }));
  check("Date payload differs from empty-object payload (no collision)",
    canonJson({ d: new Date(0) }) !== canonJson({ d: {} }), canonJson({ d: new Date(0) }) + " vs " + canonJson({ d: {} }));
  check("Date payload differs from missing key",
    canonJson({ d: new Date(0) }) !== canonJson({}), canonJson({ d: new Date(0) }));
  check("nested Date differs from nested empty object",
    canonJson({ z: { d: new Date(0) } }) !== canonJson({ z: { d: {} } }), canonJson({ z: { d: new Date(0) } }));
  check("Date in array renders as ISO string",
    canonJson([new Date(0)]) === '["1970-01-01T00:00:00.000Z"]', canonJson([new Date(0)]));
  check("two different Dates hash differently",
    canonJson({ d: new Date(0) }) !== canonJson({ d: new Date(1000) }));
  check("sha16: Date payload hashes differently from empty-object payload",
    sha16(canonJson({ d: new Date(0) })) !== sha16(canonJson({ d: {} })));
  check("undefined-valued key is dropped in objects (JSON.stringify parity)",
    canonJson({ a: undefined, b: 1 }) === '{"b":1}', canonJson({ a: undefined, b: 1 }));
  check("undefined in array renders as null (JSON.stringify parity)",
    canonJson([undefined]) === "[null]", canonJson([undefined]));
  check("undefined-valued key differs from null-valued key (no new collision)",
    canonJson({ a: undefined }) !== canonJson({ a: null }), canonJson({ a: undefined }) + " vs " + canonJson({ a: null }));
  // ---------- Unchanged behaviour (regression pins) ----------
  check("sorted keys preserved", canonJson({ b: 1, a: 2 }) === '{"a":2,"b":1}', canonJson({ b: 1, a: 2 }));
  check("plain scalars unchanged",
    canonJson({ s: "x", n: 1, b: true, z: null }) === '{"b":true,"n":1,"s":"x","z":null}', canonJson({ s: "x", n: 1, b: true, z: null }));
  check("current caller shape unchanged (payload/rnd/lgAr/zone)",
    canonJson({ payload: { r: 1 }, rnd: 2, lgAr: "x", zone: "y" }) === '{"lgAr":"x","payload":{"r":1},"rnd":2,"zone":"y"}',
    canonJson({ payload: { r: 1 }, rnd: 2, lgAr: "x", zone: "y" }));
  check("empty object still {}", canonJson({}) === "{}");
  check("nested objects still sorted", canonJson({ z: { b: 1, a: 2 } }) === '{"z":{"a":2,"b":1}}', canonJson({ z: { b: 1, a: 2 } }));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
