// test-phase2-g11-g41-f01.mjs — Round 3 g11 (g41-F01, 2026-12-01).
// srcF1ParseEspn ranked events by `status.type.state` against the STATUS_*
// values that live in `status.type.name` — so every event ranked 0 and the
// primary tie-break was dead. Live ESPN vocabulary is pre | in | post
// (verify/espn_f1_20261128.json: type.state 'post', type.name 'STATUS_FINAL').
// Regression: a finished sprint (earlier date) must beat a scheduled GP
// (later date) at equal competitor counts, and no row may carry time "pre".
// Run: node test-phase2-g11-g41-f01.mjs (exit 1 on any FAIL)
import { srcF1ParseEspn } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const comp = (driver) => [{ order: 1, athlete: { displayName: driver }, team: { displayName: "Red Bull" } }, { order: 2, athlete: { displayName: "Second Driver" }, team: { displayName: "McLaren" } }];
const ev = (id, name, date, state, statusName, detail, driver) => ({
  id, name, date,
  status: { type: { state, name: statusName, detail } },
  competitions: [{ competitors: comp(driver) }],
});

// Finished sprint (earlier) + scheduled GP (later), equal competitor counts.
const SPRINT_THEN_GP = { events: [
  ev("704000001", "Qatar Grand Prix — Sprint", "2026-11-28T18:00:00Z", "post", "STATUS_FINAL", "Final", "Sprint Winner"),
  // No detail on the scheduled GP: with no competitor-level detail the row's
  // time falls back to the raw state, so the buggy pick leaks time "pre".
  ev("704000002", "Qatar Grand Prix", "2026-11-29T15:00:00Z", "pre", "STATUS_SCHEDULED", "", "GP Pole Sitter"),
] };

{
  const r = srcF1ParseEspn(SPRINT_THEN_GP);
  ok("F01-1 finished sprint (post, earlier) beats scheduled GP (pre, later) at equal competitor counts", r.length === 2 && r[0].driver === "Sprint Winner", JSON.stringify(r.map((x) => x.driver)));
  ok("F01-2 no returned row carries time \"pre\"", r.every((x) => x.time !== "pre"), JSON.stringify(r.map((x) => x.time)));
  ok("F01-3 picked row is the finished session (time Final, status post)", r[0].time === "Final" && r[0].status === "post", JSON.stringify(r[0]));
}

// Rank order: post > in > pre, regardless of date.
{
  const payload = { events: [
    ev("1", "GP", "2026-11-29T15:00:00Z", "pre", "STATUS_SCHEDULED", "3:00 PM", "Pre Driver"),
    ev("2", "Quali", "2026-11-28T18:00:00Z", "in", "STATUS_IN_PROGRESS", "Q2", "In Driver"),
    ev("3", "Sprint", "2026-11-28T14:00:00Z", "post", "STATUS_FINAL", "Final", "Post Driver"),
  ] };
  const r = srcF1ParseEspn(payload);
  ok("F01-4 rank order is post > in > pre (date does not override state)", r.length === 2 && r[0].driver === "Post Driver", JSON.stringify(r.map((x) => x.driver)));
}

// Single finished event still parses (control).
{
  const r = srcF1ParseEspn({ events: [ev("9", "Qatar Grand Prix", "2026-11-27T13:30:00Z", "post", "STATUS_FINAL", "Final", "Kimi Antonelli")] });
  ok("F01-5 single post event parses, status post", r.length === 2 && r[0].driver === "Kimi Antonelli" && r[0].status === "post", JSON.stringify(r[0]));
}

console.log(`\nphase2-g11-g41-f01: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
