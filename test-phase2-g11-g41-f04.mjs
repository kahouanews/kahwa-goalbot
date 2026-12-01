// test-phase2-g11-g41-f04.mjs — Round 3 g11 (g41-F04, 2026-12-01).
// srcF1FmtLap floored the minutes first and rounded the seconds after, so
// a lap just below a whole minute rounded across the boundary:
// srcF1FmtLap(59.9999) === "0:60.000". Fix: round total ms before splitting
// into M:SS.mmm. srcF1FmtLap is not exported, so the regression goes through
// the exported srcF1ParseOpenf1, which formats the best lap via srcF1FmtLap.
// Run: node test-phase2-g11-g41-f04.mjs (exit 1 on any FAIL)
import { srcF1ParseOpenf1 } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const row = (pos, driver_number, durations) => ({ position: pos, driver_number, number_of_laps: 25, dnf: false, dns: false, dsq: false, duration: durations, gap_to_leader: [], meeting_key: 1274, session_key: 9854 });
const timeOf = (durations) => srcF1ParseOpenf1([row(1, 4, durations)])[0].time;

ok("F04-1 59.9999s formats as 1:00.000 (never 0:60.000)", timeOf([59.9999]) === "1:00.000", timeOf([59.9999]));
ok("F04-2 119.9999s formats as 2:00.000 (never 1:60.000)", timeOf([119.9999]) === "2:00.000", timeOf([119.9999]));
ok("F04-3 59.9995s (0.5ms below the minute) formats as 1:00.000", timeOf([59.9995]) === "1:00.000", timeOf([59.9995]));
ok("F04-4 control: 107.934 formats as 1:47.934", timeOf([107.934]) === "1:47.934", timeOf([107.934]));
ok("F04-5 control: 59.999 formats as 0:59.999", timeOf([59.999]) === "0:59.999", timeOf([59.999]));
ok("F04-6 control: 7.123 formats as 0:07.123", timeOf([7.123]) === "0:07.123", timeOf([7.123]));
ok("F04-7 control: 0 formats as 0:00.000", timeOf([0]) === "0:00.000", timeOf([0]));
ok("F04-8 best lap is the min across durations, then formatted", timeOf([115.473, 111.379, 59.9999]) === "1:00.000", timeOf([115.473, 111.379, 59.9999]));

console.log(`\nphase2-g11-g41-f04: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
