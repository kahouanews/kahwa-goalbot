// test-fix-everything-r3-wg44-f01.mjs — Round-3 re-slice of worker PR #219 (wg44-F01)
// to LIVE kahwa-goalbot/worker.js.
//
// cupsTick must not throw on a corrupt `cxq` queue value.
// Before the fix the unguarded JSON.parse sat outside the try/catch that
// guards only cxCupJob, so one corrupt value killed the whole 15-minute cups
// slot (queued cards unreadable AND the ytRun/lineupRun/cupRun fallback
// chain skipped) until the 24h TTL expired. Now a corrupt/non-array value
// is treated as an empty queue and the tick proceeds. The producer side
// (cupRun queue push) is wg30-F01's brief, not this one.
// Fix (ported from worker PR #219): try/catch the parse + Array guard.
// cupsTick is exported by worker.js.
// Live-goalbot adaptation vs the fork test: live cupsTick rotates a failed
// job to the back of the queue (tries+1) instead of dropping it, so the
// healthy-queue case asserts the job is still queued with tries=1 rather
// than asserting cxq === "[]".
// No live calls: `only` bypasses cxActive, and the "nonexistent" comp id
// matches nothing in cxComps, so no tick function runs.
// Run: node test-fix-everything-r3-wg44-f01.mjs (exit 0 = all pass)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cupsTick } from "./worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k, type) {
      const v = m.has(k) ? m.get(k) : null;
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
  };
}

for (const [label, cxq] of [["corrupt string", "CORRUPT-NOT-JSON"], ["JSON null", "null"], ["JSON object (not an array)", "{\"a\":1}"]]) {
  test(`wg44-F01: ${label} cxq value does not throw and the tick runs`, async () => {
    const env = { STATE: mockState({ cxq }) };
    const r = await cupsTick(env, { only: "nonexistent-comp" });
    assert.equal(r.ran, true, "the tick runs instead of throwing");
    assert.deepEqual(r.out, []);
  });
}

test("wg44-F01: healthy queue is still read (no only: queued job path is taken)", async () => {
  // With a queued job and no `only`, cupsTick shifts the job and runs
  // cxCupJob; the job is bogus on purpose, so the guarded cxCupJob call
  // records a skip instead of throwing — proving the queue was read.
  // Live cupsTick rotates a failed job to the back (tries+1) instead of
  // dropping it, so the queue still holds the job afterwards.
  const env = { STATE: mockState({ cxq: JSON.stringify([{ C: { k: "bogus" } }]) }) };
  const r = await cupsTick(env, {});
  assert.equal(r.ran, true);
  assert.ok(r.out.some((x) => typeof x.skip === "string" && x.skip.startsWith("cup job error")), "the queued job was attempted, not lost to a parse throw");
  const q = JSON.parse(env.STATE.store.get("cxq"));
  assert.equal(q.length, 1, "the failed job rotates to the back instead of being lost");
  assert.equal(q[0].tries, 1, "the rotated job carries tries=1");
});
