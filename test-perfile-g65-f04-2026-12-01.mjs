// test-perfile-g65-f04-2026-12-01.mjs — goalbot g65-F04 (round 3, slice g01).
// kc_list assumes a Map while kcPruneEntries tolerates array/object doubles:
// `for (const [k, e] of L)` destructuring throws for non-Map list() shapes
// (e.g. an array of {k, v} objects from a test double), while kcPruneEntries
// (used by kcPrune two functions below) explicitly normalises Map/array/
// object. Production DO list() returns a Map, so this is unreachable in
// prod — a robustness inconsistency inside the same file.
// Fix (worker.js, kcHandle kc_list): `for (const [k, e] of kcPruneEntries(L))`.
// F04-A/B FAIL on pristine main 2de6ea5e (kc_list throws), PASS fixed.
// F04-C/D/E are pins. Run: node test-perfile-g65-f04-2026-12-01.mjs
// No live network: kcHandle is driven directly with a fake DO storage.
import * as W from "./worker.js";
const { kcHandle } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

function makeStore(listShape) {
  return {
    get: async () => undefined,
    put: async () => {},
    delete: async () => {},
    list: async () => listShape,
  };
}
async function tryList(st) {
  try {
    const r = await kcHandle(st, { op: "kc_list", prefix: "kc:", limit: 500 });
    return { threw: false, r };
  } catch (e) {
    return { threw: true, err: String((e && e.message) || e) };
  }
}

// F04-A — array of {k, v} doubles: entries come back, no throw.
{
  const st = makeStore([
    { k: "kc:a", v: { v: "1", e: 0 } },
    { k: "kc:b", v: { v: "2", e: 123, tomb: 0 } },
  ]);
  const out = await tryList(st);
  check("F04-A array-of-objects list does not throw", out.threw === false, out.err || "");
  check("F04-A entries correct", !out.threw && out.r.ok === true && out.r.entries.length === 2
    && out.r.entries[0].k === "kc:a" && out.r.entries[0].v === "1" && out.r.entries[0].e === 0 && out.r.entries[0].tomb === 0
    && out.r.entries[1].k === "kc:b" && out.r.entries[1].v === "2" && out.r.entries[1].e === 123, JSON.stringify(out.r));
}
// F04-B — plain-object double: entries come back, no throw.
{
  const st = makeStore({ "kc:a": { v: "1", e: 0 }, "kc:c": { v: "3", e: 0, tomb: 1 } });
  const out = await tryList(st);
  check("F04-B plain-object list does not throw", out.threw === false, out.err || "");
  check("F04-B entries correct incl. tombstone flag", !out.threw && out.r.ok === true && out.r.entries.length === 2
    && out.r.entries.find((e) => e.k === "kc:c") && out.r.entries.find((e) => e.k === "kc:c").tomb === 1, JSON.stringify(out.r));
}
// F04-C (pin) — Map shape (production) unchanged.
{
  const st = makeStore(new Map([
    ["kc:a", { v: "1", e: 0 }],
    ["kc:b", { v: "2", e: 999 }],
  ]));
  const out = await tryList(st);
  check("F04-C Map list works", out.threw === false && out.r.ok === true && out.r.entries.length === 2
    && out.r.entries[1].v === "2" && out.r.entries[1].e === 999, JSON.stringify(out.r));
}
// F04-D (pin) — array of [k, row] pairs unchanged.
{
  const st = makeStore([["kc:a", { v: "1", e: 0 }]]);
  const out = await tryList(st);
  check("F04-D array-of-pairs list works", out.threw === false && out.r.ok === true && out.r.entries.length === 1
    && out.r.entries[0].k === "kc:a" && out.r.entries[0].v === "1", JSON.stringify(out.r));
}
// F04-E (pin) — empty Map: empty entries, no throw.
{
  const st = makeStore(new Map());
  const out = await tryList(st);
  check("F04-E empty list returns empty entries", out.threw === false && out.r.ok === true && out.r.entries.length === 0, JSON.stringify(out.r));
}

console.log(`\ntest-perfile-g65-f04: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
