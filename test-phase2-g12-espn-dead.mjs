// test-phase2-g12-espn-dead.mjs — Phase 2 g12 (g45-F03, 2026-12-01).
// srcTnParseEspn silently dropped postponed/cancelled matches, while the
// LiveScore and 365Scores legs emit st "postponed"/"cancelled" — so the same
// day yielded a different match list depending on which leg answered.
// Fix: emit st "postponed"/"cancelled" from the KO_DEAD_RE match and let the
// consumer filter (one contract across all three legs).
// Run: node test-phase2-g12-espn-dead.mjs (exit 1 on any FAIL)
import { srcTnParseEspn } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const ev = (id, name, detail, state = "pre") => ({
  id, date: "2026-11-28T15:00:00Z",
  status: { type: { state, name, detail } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Carlos Alcaraz", id: "101" }, score: "1" },
    { homeAway: "away", team: { displayName: "Jannik Sinner", id: "102" }, score: "0" },
  ] }],
});

const m = srcTnParseEspn({ events: [
  ev("1", "STATUS_IN_PROGRESS", "2nd Set", "in"),
  ev("2", "STATUS_SCHEDULED", "", "pre"),
  ev("3", "STATUS_POSTPONED", "Postponed", "pre"),
  ev("4", "STATUS_CANCELED", "Canceled", "pre"),
  ev("5", "STATUS_ABANDONED", "Abandoned", "pre"),
  ev("6", "STATUS_SUSPENDED", "Suspended", "pre"),
  ev("7", "STATUS_FINAL", "Final", "post"),
] });

ok("all 7 events are emitted (no silent drops)", m.length === 7, JSON.stringify(m.length));
const byId = Object.fromEntries(m.map((x) => [x.id, x]));
ok("in-progress keeps st in", byId["1"]?.st === "in", JSON.stringify(byId["1"]));
ok("scheduled keeps st pre", byId["2"]?.st === "pre", JSON.stringify(byId["2"]));
ok("postponed emits st postponed", byId["3"]?.st === "postponed", JSON.stringify(byId["3"]));
ok("cancelled emits st cancelled", byId["4"]?.st === "cancelled", JSON.stringify(byId["4"]));
ok("abandoned emits st cancelled (no dedicated state in the contract)", byId["5"]?.st === "cancelled", JSON.stringify(byId["5"]));
ok("suspended emits st cancelled (no dedicated state in the contract)", byId["6"]?.st === "cancelled", JSON.stringify(byId["6"]));
ok("final keeps st post", byId["7"]?.st === "post", JSON.stringify(byId["7"]));
ok("dead matches still carry home/away/sets/ko", byId["3"]?.home === "Carlos Alcaraz" && byId["3"]?.away === "Jannik Sinner" && Array.isArray(byId["3"]?.sets) && typeof byId["3"]?.ko === "string", JSON.stringify(byId["3"]));

console.log(`\nphase2-g12-espn-dead: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
