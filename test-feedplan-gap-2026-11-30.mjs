// test-feedplan-gap-2026-11-30.mjs — feed-plan (FP) shadow planner regressions, g147.
// Range: goalbot worker.js L14553–L14632 (live main a0d04e03), fpPlan tail + fpFlush/fpDaily/fpReport.
//
// F1 (B) — fpPlan gap rule ignored a queued due AFTER the item's ready:
//   `if (v.last && t - v.last < FP.gap*60000 && t >= v.last) block = "gap"` —
//   the `t >= v.last` guard skipped the gap entirely when t < v.last, so a
//   table2 (or second cupmap) ready 10 min before a queued cupmap's due was
//   planned 5 min BEFORE it (13:55 vs 14:00), with an empty reasons set.
//   Reachable: cupmaps never merge (excluded as merge target AND as merger,
//   L14554), yet they set v.last and queue in fpFlush (L14594) — the merge
//   rule that masks this hole for every other kind does not apply to them.
//   Fix: drop the `t >= v.last` guard; the gap now blocks in both directions.
//   Residual, by design: a cupmap's own maxHold (30 min) can still release it
//   one grid step short of the full 30-min gap (14:25 vs 14:30) — the same
//   documented maxHold override that already releases inside mega windows.
// F2 (C) — fpReport byDay had no `exhausted` counter: exhaustion is a distinct
//   outcome (Batch F Q7, 2026-11-29) but was counted only in `items`, invisible
//   in the aggregates. Fix: count `l.act === "exhausted"` per day.
//
// Run: node test-feedplan-gap-2026-11-30.mjs   (exit 1 on any FAIL)
import { fpPlan, fpReport } from "./worker.js";

const A = (algHHMM, day = "2026-11-30") => Date.parse(`${day}T${algHHMM}:00+01:00`); // Algiers = UTC+1
const fmt = (ms) => (ms == null ? "null" : new Date(ms).toISOString().slice(11, 16) + "Z");
let pass = 0, fail = 0;
const check = (name, cond, detail) => { console.log(`${cond ? "PASS" : "FAIL"} ${name} ${detail}`); cond ? pass++ : fail++; };

// F1: cupmap queued due 14:00, table2 ready 13:50 -> held to 14:40 (gap enforced, reason recorded)
{
  const v = { last: A("14:00"), q: [{ key: "cm1", kind: "cupmap", lg: "ucl", ready: A("12:00"), due: A("14:00") }] };
  const d = fpPlan({ key: "t2", kind: "table2", lg: "eng.1", sub: "round:eng.1", ready: A("13:50") }, v, {});
  check("F1 cupmap-gap", d.due === A("14:40") && d.reasons.includes("gap"), `due=${fmt(d.due)} delay=${d.delay} reasons=${d.reasons}`);
}
// F1: second cupmap ready 13:50, first cupmap due 14:00 -> no longer before it;
// due 14:25 via the documented cupmap maxHold=30 release (gap reason recorded).
{
  const v = { last: A("14:00"), q: [{ key: "cm1", kind: "cupmap", lg: "ucl", ready: A("12:00"), due: A("14:00") }] };
  const d = fpPlan({ key: "cm2", kind: "cupmap", lg: "ucl", ready: A("13:50") }, v, {});
  check("F1 cupmap-cupmap-gap", d.due === A("14:25") && d.due > A("14:00") && d.reasons.includes("gap") && d.maxRelease === true, `due=${fmt(d.due)} maxRelease=${d.maxRelease} reasons=${d.reasons}`);
}
// Guards (pre-existing behaviour, must not change):
// merge: table2 queued due 14:00, table2 ready 13:50 merges into it
{
  const v = { last: A("14:00"), q: [{ key: "t1", kind: "table2", lg: "eng.1", ready: A("12:00"), due: A("14:00") }] };
  const d = fpPlan({ key: "t2", kind: "table2", lg: "eng.1", sub: "round:eng.1", ready: A("13:50") }, v, {});
  check("guard merge", d.merge === "t1" && d.due === A("14:00"), `due=${fmt(d.due)} merge=${d.merge}`);
}
// gap after: last 12:30, ready 12:50 -> due 13:25 (gap + after_reel), >= 30 min after last
{
  const v = { last: A("12:30"), q: [] };
  const d = fpPlan({ key: "t2", kind: "table2", lg: "eng.1", sub: "round:eng.1", ready: A("12:50") }, v, {});
  check("guard gap-after", d.due !== null && d.due - A("12:30") >= 30 * 60000, `due=${fmt(d.due)} reasons=${d.reasons}`);
}
// quiet: ready Mon 01:00 -> held to 10:40 Algiers (quiet end 10:30, grid :10/:25/:40/:55)
{
  const d = fpPlan({ key: "t2", kind: "table2", lg: "eng.1", sub: "round:eng.1", ready: A("01:00") }, { last: 0, q: [] }, {});
  check("guard quiet", fmt(d.due) === "09:40Z" && d.reasons.includes("quiet"), `due=${fmt(d.due)} reasons=${d.reasons}`);
}
// friday: ready Fri 2026-12-04 12:30 -> held past Jumu'ah end 13:50 -> 13:55 Algiers
{
  const d = fpPlan({ key: "t2", kind: "table2", lg: "eng.1", sub: "round:eng.1", ready: A("12:30", "2026-12-04") }, { last: 0, q: [] }, {});
  check("guard friday", fmt(d.due) === "12:55Z" && d.reasons.includes("friday"), `due=${fmt(d.due)} reasons=${d.reasons}`);
}
// supersede: prov table2 + round_album same lg in q -> superseded
{
  const v = { last: 0, q: [{ key: "ra1", kind: "round_album", lg: "eng.1", ready: A("12:00"), due: A("13:00") }] };
  const d = fpPlan({ key: "t2", kind: "table2", lg: "eng.1", sub: "prov:eng.1", ready: A("12:50") }, v, {});
  check("guard supersede", d.due === null && d.supersede === "ra1", `due=${fmt(d.due)} supersede=${d.supersede}`);
}
// maxHold: mega cover 12:02-13:17, ready 12:00 -> released at first grid slot at/after maxHold (13:10)
{
  const mega = [{ ko: A("11:00"), h: "Real Madrid", a: "Barcelona", why: "top-vs-top" }, { ko: A("12:30"), h: "Real Madrid", a: "Barcelona", why: "top-vs-top" }];
  const d = fpPlan({ key: "t2", kind: "table2", lg: "eng.1", sub: "round:eng.1", ready: A("12:00") }, { last: 0, q: [] }, { mega });
  check("guard maxhold", d.due === A("13:10") && d.maxRelease === true, `due=${fmt(d.due)} maxRelease=${d.maxRelease} reasons=${d.reasons}`);
}
// live-only kind: calalbum ready 12:50, last 12:30 -> exact due 12:50 (no gap/align)
{
  const d = fpPlan({ key: "ca", kind: "calalbum", lg: "eng.1", ready: A("12:50") }, { last: A("12:30"), q: [] }, {});
  check("guard live-exact", d.due === A("12:50"), `due=${fmt(d.due)} delay=${d.delay}`);
}
// before_reel + after_reel: ready 11:20 -> 11:55 Algiers (before the 11:35 reel, then after it)
{
  const d = fpPlan({ key: "t2", kind: "table2", lg: "eng.1", sub: "round:eng.1", ready: A("11:20") }, { last: 0, q: [] }, {});
  check("guard reels", fmt(d.due) === "10:55Z" && d.reasons.includes("before_reel") && d.reasons.includes("after_reel"), `due=${fmt(d.due)} reasons=${d.reasons}`);
}
// F2: fpReport byDay counts exhausted items (mocked env)
{
  const dayISO = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
  const mkLog = (act, delay = 0, why = []) => ({ t: dayISO + "T12:00:00.000Z", kind: "table2", sub: "round:eng.1", lg: "eng.1", key: "k-" + act, act, due: null, delay, why, merge: null, supersede: null, fixtures: true });
  const shadow = { v: { last: 0, q: [] }, log: [mkLog("exhausted", 0, ["mega", "exhausted"]), mkLog("would_hold", 50, ["gap"]), mkLog("would_merge", 10), mkLog("would_drop", 0)] };
  const env = { FEED_PLAN: "shadow", STATE: { get: async (k) => (k === "fp:shadow" ? JSON.stringify(shadow) : null) } };
  const r = await fpReport(env);
  const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10).replace(/-/g, "");
  const b = r.byDay[today];
  check("F2 exhausted-count", b && b.exhausted === 1, `byDay=${JSON.stringify(b)}`);
  check("F2 other-counts", b && b.items === 4 && b.held === 1 && b.merged === 1 && b.dropped === 1, `items=${b?.items} held=${b?.held} merged=${b?.merged} dropped=${b?.dropped}`);
}
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
