// 2026-12-01 (phase2 g53-F03): truth-block write/read day mismatch. The goal
// hook, the KO-drop and the HT hook wrote the block with TODAY's date while
// their reads use the fixture's scheduled day (t.day) — a block written for a
// replayed/postponed fixture was invisible to its own read. Pins the three
// writes to the fixture day + a truthBlockWrite/isBlocked round-trip proving
// day-scoping at the write/read layer. The FT hook already used tF.day
// (guard pin: it must stay that way).
import { truthBlockWrite, isBlocked } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
function pin(name, ok) {
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name); }
}
const src = readFileSync("./worker.js", "utf8");
// Goal hook writes with the fixture's scheduled day (tG.day).
pin("goal-hook-writes-tG-day", src.includes("fmId: tG.fmId, home: sc0.home, away: sc0.away, day: tG.day || ymd(new Date(p.indexedAt))"));
// KO-drop writes with the fixture's scheduled day (v.day).
pin("ko-drop-writes-v-day", src.includes("fmId: v.mid, home: sc0.home, away: sc0.away, day: v.day || ymd(new Date(p.indexedAt))"));
// HT hook writes with the fixture's scheduled day (tH.day).
pin("ht-hook-writes-tH-day", src.includes("fmId: tH.fmId, home: scH.home, away: scH.away, day: tH.day || ymd(new Date(p.indexedAt))"));
// FT hook still writes with tF.day (was already correct — must not regress).
pin("ft-hook-still-tF-day", src.includes("fmId: tF.fmId, home: sc0.home, away: sc0.away, day: tF.day || ymd(new Date(p.indexedAt))"));
// No truthBlockWrite in run__0 still writes the bare today-date for a
// fixture whose day is known: the only remaining bare `day: ymd(...)` writes
// are the ones whose verdict carries no day (none in the three hooks above).
{
  const writes = [...src.matchAll(/truthBlockWrite\(env, \{[^}]*day: ([^,}]+)/g)].map((m) => m[1]);
  const bare = writes.filter((d) => d.trim() === "ymd(new Date(p.indexedAt))");
  pin("no-bare-today-write-left", bare.length === 0);
  console.log("   truthBlockWrite day args:", JSON.stringify(writes));
}

// Behavioural: a block written for the fixture's scheduled day (yesterday)
// is found by a read for that day and NOT by a read for today.
{
  const map = new Map();
  const env = { STATE: { get: async (k) => map.get(k) ?? null, put: async (k, v) => { map.set(k, v); } } };
  const FMID = "7654321";
  await truthBlockWrite(env, { fmId: FMID, home: "ES Setif", away: "US Biskra", day: "2026-11-30", reason: "postponed", actor: "algeria" });
  pin("blocked-on-fixture-day", await isBlocked(env, { fmId: FMID, day: "2026-11-30" }) === true);
  pin("not-blocked-on-today", await isBlocked(env, { fmId: FMID, day: "2026-12-01" }) === false);
  // And the pre-fix shape (write with today) would have been invisible to a
  // fixture-day read — the mismatch this fix removes.
  const map2 = new Map();
  const env2 = { STATE: { get: async (k) => map2.get(k) ?? null, put: async (k, v) => { map2.set(k, v); } } };
  await truthBlockWrite(env2, { fmId: FMID, home: "ES Setif", away: "US Biskra", day: "2026-12-01", reason: "postponed", actor: "algeria" });
  pin("today-write-invisible-to-fixture-day-read", await isBlocked(env2, { fmId: FMID, day: "2026-11-30" }) === false);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
