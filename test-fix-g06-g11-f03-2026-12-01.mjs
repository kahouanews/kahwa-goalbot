// test-fix-g06-g11-f03-2026-12-01.mjs — kahwa-goalbot-g11-F03 (latent):
// d1NoteFallbackMany mapped items to {k, v, exp} ONLY, dropping the
// goal/fb flags — so a batched goal/table marker replayed as a plain claim
// and its posted_goals / round_posts / blocked_fixtures / actor_trust row
// was never written. Fix forwards the flags per item, mirroring the
// single-key d1NoteFallback. No caller passes flags today (claimMany only
// passes ev: + scorer keys), so the pins use synthetic flagged items.
// Base: goalbot main 911a0d54. Run: node test-fix-g06-g11-f03-2026-12-01.mjs
import { d1NoteFallbackMany, d1FbList } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " :: " + extra)); cond ? pass++ : fail++; };

function fakeState() {
  const m = new Map();
  const s = {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
  s.raw = s; return { s, m };
}

// THE fix pins (queued-entry level via d1FbList)
{
  const { s } = fakeState();
  const env = { STATE: s };
  await d1NoteFallbackMany(env, "claim", [
    { k: "ev:a", v: "1", ttl: 3600, goal: 1 },
    { k: "ev:b", v: "1", ttl: 3600, fb: "block" },
    { k: "ev:c", v: "1", ttl: 3600, isGoal: true },
    { k: "ev:d", v: "1", ttl: 3600, fb: "trust" },
    { k: "ev:e", v: "1", ttl: 3600 },
  ]);
  const list = await d1FbList(env);
  const byK = Object.fromEntries(list.map((e) => [e.k, e]));
  ok("F03: goal flag forwarded on a batched marker", byK["ev:a"] && byK["ev:a"].goal === 1, JSON.stringify(byK["ev:a"]));
  ok("F03: fb='block' forwarded on a batched marker", byK["ev:b"] && byK["ev:b"].fb === "block", JSON.stringify(byK["ev:b"]));
  ok("F03: isGoal spelling also forwarded as goal: 1", byK["ev:c"] && byK["ev:c"].goal === 1, JSON.stringify(byK["ev:c"]));
  ok("F03: fb='trust' forwarded on a batched marker", byK["ev:d"] && byK["ev:d"].fb === "trust", JSON.stringify(byK["ev:d"]));
  ok("F03: unflagged item queues with no flags (unchanged)", byK["ev:e"] && !("goal" in byK["ev:e"]) && !("fb" in byK["ev:e"]), JSON.stringify(byK["ev:e"]));
  ok("F03: all 5 items queued", list.length === 5, String(list.length));
}
// Controls
{
  const { s } = fakeState();
  const env = { STATE: s };
  await d1NoteFallbackMany(env, "claim", []);
  ok("F03 control: empty items -> no-op, empty list", (await d1FbList(env)).length === 0);
  await d1NoteFallbackMany(env, "claim", [{ v: "1" }, null, { k: "ev:f" }]);
  const list = await d1FbList(env);
  ok("F03 control: items without k are filtered; missing v defaults to '1'", list.length === 1 && list[0].k === "ev:f" && list[0].v === "1", JSON.stringify(list));
  ok("F03 control: exp is absolute (now + ttl)", Math.abs(list[0].exp - (Date.now() + 86400e3)) < 60e3, String(list[0].exp));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
