// test-fix-g20-f05-2026-12-01.mjs — g20-F05: espnPressMinuteX must count the
// post-goal ordinal chronologically, not in raw details[] order. A
// newest-first details[] must arbitrate the same as a chronological one.
// Run: node test-fix-g20-f05-2026-12-01.mjs
import { espnPressMinuteX } from "./worker.js";
let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "PASS" : "FAIL") + " — " + name + " -> got " + JSON.stringify(got) + " want " + JSON.stringify(want));
  ok ? pass++ : fail++;
};
const sc = { league: "UEFA Champions League", home: "Olympiacos", away: "AC Milan", hs: 2, as: 0 };
const fixture = { id: "704234", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Olympiacos" } }, { homeAway: "away", team: { displayName: "AC Milan" } }] }] };
const g = (dv) => ({ scoringPlay: true, clock: { displayValue: dv }, team: { displayName: "Olympiacos" } });
const realFetch = globalThis.fetch;
const run = async (details) => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("uefa.champions/scoreboard")) return { ok: true, json: async () => ({ events: [fixture] }) };
    if (u.includes("uefa.champions/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details }] } }) };
    return { ok: false, json: async () => null };
  };
  return espnPressMinuteX({}, sc, "70", "Olympiacos");
};
try {
  // FotMob 70', claimed hs 2. ESPN goals at 30' (1st) and 71' (2nd, ±1) -> applied "71".
  check("(a) chronological details[] -> applied 71", await run([g("30'"), g("71'")]), { min: "71", why: "applied" });
  check("(b) NEWEST-FIRST details[] -> applied 71 (same)", await run([g("71'"), g("30'")]), { min: "71", why: "applied" });
  // agree case: ESPN lists it at FotMob's minute in either order
  check("(c) newest-first, ESPN agrees at 70'", await run([g("70'"), g("30'")]), { min: null, why: "agree" });
} finally { globalThis.fetch = realFetch; }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
