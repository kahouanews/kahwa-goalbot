// Contract behavioural tests — CONTRACT.md §14 step 6 (C-META-01).
// Clauses covered (exercised with stubbed env/stores, per the contract's
// own test notes):
// C-TTL-01, C-KEY-03 (goal-key part), C-EVK-04 (evKey day part + call-site
// day), C-EVK-07, C-MIN-02, C-HT-01, C-HT-02, C-HT-03, C-HT-04, C-HT-05,
// C-KO-04, C-D1-02 (via d1GuardInsert — see note), C-GATE-01, C-GATE-03,
// C-GATE-07, C-CARD-01.
// Pinned to live main e22932802f2997c252fcf7c14f1cf94e1dae3770 (1 Dec 2026).
// NOTE on C-D1-02: the contract says "a guardLog(env, …) call … issues one
// statement whose text starts with INSERT INTO guard_log". Live code buffers
// guardLog lines in GUARD_BUF; the statement is issued by the flush path
// (d1GuardInsert). The test below proves the flush statement AND that
// guardLog itself never throws — the clause wording is banked TRIO-OWNED.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  bigTeam, TEAMS, isAlgBig7, isSauBig, evClaimTtl, evKey, sha16,
  EMERALD_ON, htGoalGate, claimMinKeys, koDropMark, koDroppedFor,
  d1GuardInsert, guardLog, claimHeld, goalEvKey,
} from "../worker.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const src = readFileSync(join(ROOT, "worker.js"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + extra));
  cond ? pass++ : fail++;
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- C-TTL-01: exact TTL values, seconds ----
ok("C-TTL-01 evClaimTtl(goal) = 48h in seconds", evClaimTtl("goal") === 48 * 3600, String(evClaimTtl("goal")));
for (const k of ["ht", "ft", "red", "var", "pen"]) ok(`C-TTL-01 evClaimTtl(${k}) = 6h in seconds`, evClaimTtl(k) === 6 * 3600, String(evClaimTtl(k)));
ok("C-TTL-01 evClaimTtl(ko) = 30 min in seconds", evClaimTtl("ko") === 30 * 60, String(evClaimTtl("ko")));

// ---- C-CARD-01: EMERALD_ON ----
ok("C-CARD-01 EMERALD_ON(undefined) true", EMERALD_ON(undefined) === true);
ok("C-CARD-01 EMERALD_ON({}) true", EMERALD_ON({}) === true);
ok("C-CARD-01 EMERALD_ON(legacy) false", EMERALD_ON({ CARD_TEMPLATE: "legacy" }) === false);
ok("C-CARD-01 EMERALD_ON(other) true", EMERALD_ON({ CARD_TEMPLATE: "x" }) === true);

// ---- C-GATE-01: bigTeam branches ----
ok("C-GATE-01 bigTeam('') false", bigTeam("") === false);
ok("C-GATE-01 bigTeam('Real Madrid') true", bigTeam("Real Madrid") === true);
ok("C-GATE-01 bigTeam('<BIG> W') false (women)", bigTeam("Real Madrid W") === false);
ok("C-GATE-01 bigTeam('<BIG> U21') false (youth)", bigTeam("Real Madrid U21") === false);
ok("C-GATE-01 bigTeam(unknown) false", bigTeam("FC Whatever XYZ") === false);

// ---- C-GATE-03: Newcastle United (HIGH-1) ----
// Fixture value recorded at live main e2293280; OPEN-22 asks for the value
// at 8588ac77 — if it differs, this test fails loudly instead of silently.
ok("C-GATE-03 bigTeam('Newcastle United') true", bigTeam("Newcastle United") === true);
ok("C-GATE-03 TEAMS['Newcastle United'] fixture value", TEAMS["Newcastle United"] === "نيوكاسل يونايتد", JSON.stringify(TEAMS["Newcastle United"]));

// ---- C-GATE-07: isAlgBig7 / isSauBig ----
ok("C-GATE-07 isAlgBig7 member true", isAlgBig7("MC Alger") === true);
ok("C-GATE-07 isAlgBig7 youth false", isAlgBig7("MC Alger U21") === false);
ok("C-GATE-07 isAlgBig7 women false", isAlgBig7("MC Alger W") === false);
ok("C-GATE-07 isAlgBig7 empty false", isAlgBig7("") === false);
ok("C-GATE-07 isSauBig member true", isSauBig("Al Hilal") === true);
ok("C-GATE-07 isSauBig empty false", isSauBig("") === false);

// ---- C-KEY-03 (goal key): rendering-independent, score-keyed ----
ok("C-KEY-03 goalEvKey trims score (same key)", goalEvKey(123, "2-1") === goalEvKey(123, " 2-1 "));
ok("C-KEY-03 goalEvKey differs by score", goalEvKey(123, "2-1") !== goalEvKey(123, "1-1"));
ok("C-KEY-03 goalEvKey differs by match", goalEvKey(123, "2-1") !== goalEvKey(124, "2-1"));

// ---- C-EVK-04: text-key fallback uses the event day ----
{
  const ar = "هدف! أحمد يسجل في الدقيقة 50'\n\n🔸 المغرب: 1\n🔸 النيجر: 0";
  const k1 = await sha16(evKey("goal", ar, "2026-11-17"));
  const k2 = await sha16(evKey("goal", ar, "2026-11-17"));
  const k3 = await sha16(evKey("goal", ar, "2026-11-18"));
  ok("C-EVK-04 same event day => same text key", k1 === k2);
  ok("C-EVK-04 different event day => different text key", k1 !== k3);
  ok("C-EVK-04 call site passes indexedAt day (L6291)", src.includes("new Date(p.indexedAt).toISOString().slice(0, 10)"));
}

// ---- C-EVK-07: claimHeld shape ----
{
  const mem = new Map();
  const env = { STATE: { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { mem.set(k, v); } } };
  ok("C-EVK-07 claimHeld miss => {held:false, unknown:false}", eq(await claimHeld(env, "ev:zzz"), { held: false, unknown: false }));
  mem.set("ev:zzz", "1");
  ok("C-EVK-07 claimHeld hit => {held:true, unknown:false}", eq(await claimHeld(env, "ev:zzz"), { held: true, unknown: false }));
}

// ---- C-MIN-02: minute keys are day-scoped; ±1 minute collides ----
{
  const cap = (min) => `هدف! أحمد يسجل في الدقيقة ${min}'\n\n🔸 المغرب: 1\n🔸 النيجر: 0\n\n🏆 تصفيات كأس أمم إفريقيا`;
  const r1 = await claimMinKeys({}, "goal", cap(50), "actor-s14", 30 * 60, "", "2026-12-01");
  ok("C-MIN-02 first minute claim returns keys", Array.isArray(r1) && r1.length > 0, JSON.stringify(r1));
  const r2 = await claimMinKeys({}, "goal", cap(51), "actor-s14", 30 * 60, "", "2026-12-01");
  ok("C-MIN-02 ±1 minute re-fire collides (null)", r2 === null, JSON.stringify(r2));
  const r3 = await claimMinKeys({}, "goal", cap(50), "actor-s14", 30 * 60, "", "2026-12-02");
  ok("C-MIN-02 same minute, next event day => fresh keys", Array.isArray(r3) && r3.length > 0, JSON.stringify(r3));
  const r4 = await claimMinKeys({}, "goal", cap(50), "actor-s14", 30 * 60, "", "2026-12-01");
  ok("C-MIN-02 same minute, same event day => dup (null)", r4 === null, JSON.stringify(r4));
}

// ---- C-HT-01..05: HT ordering gate (7:59/8:00 boundary) ----
{
  const mem = new Map();
  const env = { STATE: { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { mem.set(k, v); } } };
  ok("C-HT-02 goal missing, HT 5 min old => HOLD", eq(await htGoalGate(env, 777001, "1-0", 5, true), { hold: true, released: false }));
  ok("C-HT-02 goal missing, HT 7 min old => HOLD", eq(await htGoalGate(env, 777001, "1-0", 7, true), { hold: true, released: false }));
  ok("C-HT-03 goal missing, HT 8 min old => RELEASE", eq(await htGoalGate(env, 777001, "1-0", 8, true), { hold: false, released: true }));
  ok("C-HT-04 HT 0-0 passes straight through", eq(await htGoalGate(env, 777001, "0-0", 5, true), { hold: false, released: false }));
  ok("C-HT-05 no HT score fails open", eq(await htGoalGate(env, 777001, null, 5, true), { hold: false, released: false }));
  ok("C-HT-02 pending=false passes (no goal pending)", eq(await htGoalGate(env, 777001, "1-0", 5, false), { hold: false, released: false }));
  mem.set("ev:goal:fm777002:1-0", "1");
  ok("C-HT-01 goal score key held => HT passes", eq(await htGoalGate(env, 777002, "1-0", 5, true), { hold: false, released: false }));
  mem.set("ev:goal:fm777003:1-0", "1");
  ok("C-HT-01 2-0 with only 1-0 held => still HOLD", eq(await htGoalGate(env, 777003, "2-0", 5, true), { hold: true, released: false }));
  mem.set("ev:goal:fm777003:2-0", "1");
  ok("C-HT-01 2-0 with 1-0 and 2-0 held => passes", eq(await htGoalGate(env, 777003, "2-0", 5, true), { hold: false, released: false }));
}

// ---- C-KO-04: drop marker holds follow-ups for 6h (gate #2) ----
{
  const kv = new Map();
  let wrote = null;
  const env = { STATE: { get: async (k) => (kv.has(k) ? kv.get(k) : null), put: async (k, v, o) => { kv.set(k, v); wrote = { k, ttl: o && o.expirationTtl }; } } };
  await koDropMark(env, "Real Madrid", "Barcelona", "20261201");
  ok("C-KO-04 koDropMark writes ko:drop: key with 6h TTL", wrote && wrote.k === "ko:drop:20261201:barcelona:real madrid" && wrote.ttl === 21600, JSON.stringify(wrote));
  ok("C-KO-04 follow-up same day held", (await koDroppedFor(env, { home: "Real Madrid", away: "Barcelona" }, "20261201")) === true);
  ok("C-KO-04 follow-up next day held (yesterday rule)", (await koDroppedFor(env, { home: "Real Madrid", away: "Barcelona" }, "20261202")) === true);
  ok("C-KO-04 follow-up day+2 not held", (await koDroppedFor(env, { home: "Real Madrid", away: "Barcelona" }, "20261203")) === false);
  ok("C-KO-04 other fixture not held", (await koDroppedFor(env, { home: "Real Madrid", away: "Sevilla" }, "20261201")) === false);
}

// ---- C-D1-02: guard_log write (via the flush path d1GuardInsert) ----
{
  const seen = [];
  const envDb = { DB: {
    prepare: (sql) => { seen.push(sql); return { bind: (...p) => ({ run: async () => ({ meta: { changes: 1 } }), all: async () => ({ results: [] }), first: async () => null }) }; },
    batch: async (stmts) => stmts.map(() => ({ meta: { changes: 1 } })),
  } };
  let threw = false;
  try { await guardLog({}, "probe_x", "hello", ["a"]); } catch { threw = true; }
  ok("C-D1-02 guardLog never throws (buffers)", threw === false);
  await d1GuardInsert(envDb, [{ t: new Date().toISOString(), what: "probe_x", text: "hello", issues: ["a"] }]);
  ok("C-D1-02 flush issues INSERT INTO guard_log", seen.length === 1 && seen[0].startsWith("INSERT INTO guard_log"), JSON.stringify(seen));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
