// test-shapeless-stale-why-g72-F05-2026-12-01.mjs — g72 F05 (perfile g72, phase 2 fix-everything)
//
// shapelessPost's catch kept a stale `why` (`why = why || emsg`): when the
// 402 branch had set why = "402 …" and the following sskip KV put threw, the
// catch recorded the stale "402 …" in serr while the KV failure (the real
// error) was invisible. The exception must be the recorded cause
// (`why = emsg`) — same P1-7 rule as hermosoPost: test the EXCEPTION, not
// the stale why. No publish decision reads why in the catch, and every
// why-setting branch that can still throw sets counted = false first, so
// the timeout lookup (gated on counted) cannot fire on a stale value.
import { shapelessPost } from "./worker.js";

let fails = 0;
function ok(name, cond, extra) {
  if (cond) console.log("PASS " + name);
  else { fails++; console.log("FAIL " + name + (extra !== undefined ? " :: " + JSON.stringify(extra) : "")); }
}

const realFetch = globalThis.fetch;
const puts = {};
const env = {
  SHAPELESS_ON: "true",
  SHAPELESS_KEY: "test-key",
  STATE: {
    get: async () => null,
    put: async (k, v) => {
      // The 402 branch's sskip KV write throws; every other write records.
      if (k === "sskip") throw new Error("KV sskip put failed");
      puts[k] = v;
    },
  },
};
// The create call answers 402 with a far-future resetsAt, so the 402 branch
// takes the `await skip(...)` path — which throws.
globalThis.fetch = async () => new Response(JSON.stringify({
  code: "free_daily_cap",
  resetsAt: new Date(Date.now() + 3600e3).toISOString(),
}), { status: 402, headers: { "content-type": "application/json" } });

const r = await shapelessPost(env, "هدف! ريال مدريد", "", "", "post");
globalThis.fetch = realFetch;

ok("F05 post returns false (not published)", r === false, r);
const serr = JSON.parse(puts.serr || "{}");
ok("F05 serr records the KV exception, not the stale 402", typeof serr.why === "string" && serr.why.includes("KV sskip put failed") && !serr.why.startsWith("402"), serr.why);

console.log(fails === 0 ? "ALL PASS" : fails + " FAILURES");
process.exit(fails ? 1 : 0);
