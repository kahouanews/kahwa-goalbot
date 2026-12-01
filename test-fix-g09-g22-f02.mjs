// test-fix-g09-g22-f02.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g22-F02.
// Dead `kind` parameter in verifyFtStatsFinal: the FT-only async path never read
// it. The fix guards it: a non-"ft" kind degrades to drop (plain FT card now)
// instead of silently verifying under the wrong contract.
// Run: node test-fix-g09-g22-f02.mjs (worker.js must sit next to it)
import { verifyFtStats } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const mkEnv = () => { const m = new Map(); return { STATE: { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, String(v)); }, delete: async (k) => { m.delete(k); }, list: async () => ({ keys: [], cursor: "" }) } }; };
const ctx = (env, o = {}) => ({ env, fmid: "100", goals: { home: 1, away: 0 }, nowMs: Date.now(), attempt: 0, day: "20261201", sc: { home: "Arsenal", away: "Chelsea", league: "Premier League", hs: "1", as: "0" }, dry: true, ...o });

{
  const r = await verifyFtStats(null, null, "ht", ctx(mkEnv()));
  check("non-ft kind degrades to drop with ft-stats-kind-not-ft", r.ok === false && r.why === "ft-stats-kind-not-ft" && r.decision === "drop", JSON.stringify(r));
}
{
  const r = await verifyFtStats(null, null, "ft", ctx(mkEnv()));
  check("control: ft kind still reaches the L1 missing-stats block", r.why === "ft-stats-missing", JSON.stringify(r));
}
{
  const r = await verifyFtStats(null, null, undefined, ctx(mkEnv()));
  check("undefined kind also degrades (no silent FT verification)", r.ok === false && r.why === "ft-stats-kind-not-ft" && r.decision === "drop", JSON.stringify(r));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
