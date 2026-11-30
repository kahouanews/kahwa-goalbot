// test-perfile-g81-goalmin-2026-11-30.mjs — per-file fix g81 (kahwa-goalbot
// worker.js p81, HEAD 625b9a4f): claimGoalScoreKey minute-comparison defects.
//
// F1 (A, duplicate post): the stored minute was parsed with parseInt while
//   the new minute used goalMin (true minutes) — parseInt("90+4") is 90,
//   goalMin("90+4") is 94. A same-goal stoppage re-report 90+4 -> 97
//   (|94-97|=3, inside the trio's ±3 same-goal window) computed |90-97|=7
//   and wrongly claimed the :b key, re-posting the goal.
// F2 (A, duplicate post): the "no minute to compare: suppress, never guess
//   a :b" guard (!Number.isFinite(newMin)) was DEAD — goalMin maps every
//   garbage input ("", undefined, null, "abc", "27'") to 0, which IS finite.
//   A re-fire with a missing/garbage minute always guessed :b (|27-0|>3)
//   and re-posted an already-posted goal.
// Fix: minTrue() — strict true-minute parse (digits, optional "+digits"
//   stoppage); NaN for anything else, on BOTH sides of the comparison.
//   Stored claim values are byte-identical (still the raw minute string).
//
// Run: node test-perfile-g81-goalmin-2026-11-30.mjs
import {
  claimGoalScoreKey, goalEvKey, claimOnce,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "PASS" : "FAIL") + " — " + name + (ok ? "" : " " + extra)); ok ? pass++ : fail++; };
function makeEnv(vars = {}) {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
  };
  return { ...vars, STATE: kv, _store: store };
}
const BASE_ENV = {
  KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200",
  ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make",
};
const hasB = (env, fm) => [...env._store.keys()].some((k) => k === "ev:goal:fm" + fm + ":1-0:b" || k === "ev:goal:fm" + fm + ":2-1:b");

// ---------- F1: stoppage minutes compare as TRUE minutes on both sides ----------
{
  const env = makeEnv(BASE_ENV); // 90+4 (true 94) -> 97 (true 97): |94-97|=3, same goal
  const c1 = await claimGoalScoreKey(env, "6131001", "2-1", "90+4", "feed");
  check("F1a first claim 90+4 posts on the plain key", c1.ok === true && c1.key === "ev:goal:fm6131001:2-1", JSON.stringify(c1));
  const c2 = await claimGoalScoreKey(env, "6131001", "2-1", "97", "feed");
  check("F1a re-fire 90+4 -> 97 suppresses (|94-97|=3, dup_goal_corrected, oldMin 94)", c2.ok === false && c2.why === "dup_goal_corrected" && c2.oldMin === 94, JSON.stringify(c2));
  check("F1a no :b key was claimed", !hasB(env, "6131001"), [...env._store.keys()].join(","));
}
{
  const env = makeEnv(BASE_ENV); // 45+2 (true 47) -> 50 (true 50): |47-50|=3, same goal
  await claimGoalScoreKey(env, "6131002", "1-0", "45+2", "feed");
  const c = await claimGoalScoreKey(env, "6131002", "1-0", "50", "feed");
  check("F1b re-fire 45+2 -> 50 suppresses (|47-50|=3, oldMin 47)", c.ok === false && c.why === "dup_goal_corrected" && c.oldMin === 47, JSON.stringify(c));
  check("F1b no :b key was claimed", !hasB(env, "6131002"), [...env._store.keys()].join(","));
}
{
  const env = makeEnv(BASE_ENV); // same true minute, different form: "90+4" vs "94"
  await claimGoalScoreKey(env, "6131003", "1-0", "90+4", "feed");
  const c = await claimGoalScoreKey(env, "6131003", "1-0", "94", "feed");
  check("F1c re-fire 90+4 -> 94 suppresses (same true minute, oldMin 94)", c.ok === false && c.why === "dup_goal_corrected" && c.oldMin === 94, JSON.stringify(c));
}
{
  const env = makeEnv(BASE_ENV); // VAR path still works in stoppage time: 90+4 (94) -> 90+8 (98): |94-98|=4 > 3
  await claimGoalScoreKey(env, "6131004", "1-0", "90+4", "feed");
  const c = await claimGoalScoreKey(env, "6131004", "1-0", "90+8", "feed");
  check("F1d VAR real goal 90+4 -> 90+8 still posts on :b (|94-98|=4)", c.ok === true && c.key === "ev:goal:fm6131004:1-0:b" && c.disallowed === true, JSON.stringify(c));
}

// ---------- F2: missing/garbage minute never guesses a :b ----------
for (const [label, min] of [["", ""], ["abc", "abc"], ["undefined", undefined], ["null", null], ["27-apostrophe", "27'"]]) {
  const env = makeEnv(BASE_ENV);
  const fm = "61310" + (10 + ["", "abc", undefined, null, "27'"].indexOf(min) + 1) + "5";
  const first = await claimGoalScoreKey(env, fm, "1-0", "27", "feed");
  const c = await claimGoalScoreKey(env, fm, "1-0", min, "feed");
  check(`F2 re-fire min=${label} suppresses as dup (never :b), setup ok`, first.ok === true && c.ok === false && c.why === "dup" && c.key === "ev:goal:fm" + fm + ":1-0", JSON.stringify(c));
  check(`F2 re-fire min=${label} claimed no :b key`, ![...env._store.keys()].some((k) => k.endsWith(":b")), [...env._store.keys()].join(","));
}
{
  const env = makeEnv(BASE_ENV); // bare-actor stored value (feed fallback claim): still suppresses, no :b
  const fm = "6131020";
  await claimOnce(env, goalEvKey(fm, "1-0"), 172800, "feed");
  const c = await claimGoalScoreKey(env, fm, "1-0", "30", "feed");
  check("F2e bare-actor stored value ('feed', no minute) suppresses as dup", c.ok === false && c.why === "dup", JSON.stringify(c));
  check("F2e bare-actor case claimed no :b key", ![...env._store.keys()].some((k) => k.endsWith(":b")), [...env._store.keys()].join(","));
}

// ---------- Controls: the pinned VAR / correction behaviour is unchanged ----------
{
  const env = makeEnv(BASE_ENV);
  await claimGoalScoreKey(env, "6131030", "1-0", "44", "feed");
  const v = await claimGoalScoreKey(env, "6131030", "1-0", "48", "feed");
  check("CTRL VAR 44 -> 48 still posts on :b", v.ok === true && v.key === "ev:goal:fm6131030:1-0:b" && v.disallowed === true, JSON.stringify(v));
}
{
  const env = makeEnv(BASE_ENV);
  await claimGoalScoreKey(env, "6131031", "1-0", "27", "feed");
  const w = await claimGoalScoreKey(env, "6131031", "1-0", "26", "feed");
  check("CTRL correction 27 -> 26 still suppresses (dup_goal_corrected, oldMin 27)", w.ok === false && w.why === "dup_goal_corrected" && w.oldMin === 27, JSON.stringify(w));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
