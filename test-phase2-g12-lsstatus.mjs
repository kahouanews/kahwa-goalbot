// test-phase2-g12-lsstatus.mjs — Phase 2 g12 (g45-F04, 2026-12-01).
// srcTnLsStatus fell through to s.toLowerCase(), leaking raw LiveScore Eps
// values ("Ret." -> "ret.", "Int." -> "int.") into the normalized st contract
// (pre|in|post|postponed|cancelled|"") — values no consumer understands, so a
// retired match counted neither as finished nor as a dead fixture.
// Fix: unknown Eps maps to "" (unknown) instead of leaking the raw string.
// Run: node test-phase2-g12-lsstatus.mjs (exit 1 on any FAIL)
import { srcTnParseLiveScore } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const ev = (eid, eps) => ({
  Eid: eid, Eps: eps, Esd: 1793412000,
  T1: [{ Nm: "Carlos Alcaraz" }], T2: [{ Nm: "Jannik Sinner" }], Tr1: "2", Tr2: "1",
});
const m = srcTnParseLiveScore({ Stages: [{ Sid: 1, Snm: "ATP", Cnm: "ATP", Events: [
  ev("1", "NS"), ev("2", "Live"), ev("3", "FT"), ev("4", "Postp"), ev("5", "Canc"),
  ev("6", "Ret."), ev("7", "Int."),
] }] });

ok("all 7 events are emitted", m.length === 7, JSON.stringify(m.length));
const byId = Object.fromEntries(m.map((x) => [x.id, x]));
ok("NS -> pre", byId["1"]?.st === "pre", JSON.stringify(byId["1"]));
ok("Live -> in", byId["2"]?.st === "in", JSON.stringify(byId["2"]));
ok("FT -> post", byId["3"]?.st === "post", JSON.stringify(byId["3"]));
ok("Postp -> postponed", byId["4"]?.st === "postponed", JSON.stringify(byId["4"]));
ok("Canc -> cancelled", byId["5"]?.st === "cancelled", JSON.stringify(byId["5"]));
ok("Ret. -> '' (unknown), never the leaked 'ret.'", byId["6"]?.st === "", JSON.stringify(byId["6"]));
ok("Int. -> '' (unknown), never the leaked 'int.'", byId["7"]?.st === "", JSON.stringify(byId["7"]));
ok("no emitted st is outside the declared contract", m.every((x) => ["pre", "in", "post", "postponed", "cancelled", ""].includes(x.st)), JSON.stringify(m.map((x) => x.st)));

console.log(`\nphase2-g12-lsstatus: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
