// test-fix-g20-f04-2026-12-01.mjs — g20-F04: verifyEspnGoal / espnPressMinuteX
// must find a fixture that straddles UTC midnight (on yesterday's ESPN
// scoreboard, not today's). Run: node test-fix-g20-f04-2026-12-01.mjs
import { verifyEspnGoal, espnPressMinuteX } from "./worker.js";
let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "PASS" : "FAIL") + " — " + name + " -> got " + JSON.stringify(got) + " want " + JSON.stringify(want));
  ok ? pass++ : fail++;
};
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const today = ymd(new Date());
const yest = ymd(new Date(Date.now() - 86400000));
const sc = { league: "UEFA Champions League", home: "Olympiacos", away: "AC Milan", hs: 2, as: 0 };
const fixture = { id: "704234", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Olympiacos" } }, { homeAway: "away", team: { displayName: "AC Milan" } }] }] };
const jota49 = { scoringPlay: true, clock: { displayValue: "49'" }, team: { displayName: "Olympiacos" }, participants: [{ athlete: { displayName: "Jota Silva" } }], ownGoal: false };
const realFetch = globalThis.fetch;
try {
  // scoreboard: fixture ONLY on yesterday's board; summary lists Jota 49'
  const seen = [];
  globalThis.fetch = async (url) => {
    const u = String(url); seen.push(u);
    if (u.includes("uefa.champions/scoreboard")) {
      const d = new URL(u).searchParams.get("dates");
      return { ok: true, json: async () => ({ events: d === yest ? [fixture] : [] }) };
    }
    if (u.includes("uefa.champions/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details: [jota49] }] } }) };
    return { ok: false, json: async () => null };
  };
  // (a) verifyEspnGoal finds the midnight-straddling fixture via yesterday's board
  const v = await verifyEspnGoal({}, sc, 49, "Olympiacos");
  check("(a) verifyEspnGoal confirms via yesterday board", { v: v.v, why: v.why, mscorer: v.mscorer }, { v: "confirmed", why: "C4-espn-minute-team", mscorer: "Jota Silva" });
  check("(a2) yesterday board was fetched", seen.some((u) => u.includes("dates=" + yest)), true);
  // (b) espnPressMinuteX arbitrates via yesterday's board too (details: 30' ord1, 71' ord2 -> applied 71 vs FotMob 70, claimed hs 2)
  const det2 = [
    { scoringPlay: true, clock: { displayValue: "30'" }, team: { displayName: "Olympiacos" } },
    { scoringPlay: true, clock: { displayValue: "71'" }, team: { displayName: "Olympiacos" } },
  ];
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("uefa.champions/scoreboard")) {
      const d = new URL(u).searchParams.get("dates");
      return { ok: true, json: async () => ({ events: d === yest ? [fixture] : [] }) };
    }
    if (u.includes("uefa.champions/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details: det2 }] } }) };
    return { ok: false, json: async () => null };
  };
  const px = await espnPressMinuteX({}, sc, "70", "Olympiacos");
  check("(b) espnPressMinuteX arbitrates via yesterday board", px, { min: "71", why: "applied" });
  // (c) control: fixture on TODAY's board -> confirms, and yesterday's board is NOT fetched
  const seen2 = [];
  globalThis.fetch = async (url) => {
    const u = String(url); seen2.push(u);
    if (u.includes("uefa.champions/scoreboard")) return { ok: true, json: async () => ({ events: [fixture] }) };
    if (u.includes("uefa.champions/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details: [jota49] }] } }) };
    return { ok: false, json: async () => null };
  };
  const v2 = await verifyEspnGoal({}, sc, 49, "Olympiacos");
  check("(c) today-board fixture confirms", { v: v2.v, why: v2.why }, { v: "confirmed", why: "C4-espn-minute-team" });
  check("(c2) yesterday board NOT fetched when today hits", seen2.some((u) => u.includes("dates=" + yest)), false);
} finally { globalThis.fetch = realFetch; }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
