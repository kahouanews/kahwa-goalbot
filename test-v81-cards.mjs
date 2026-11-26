// v81 — Saudi Arabia x Uzbekistan red card posted TWICE (2026-11-17):
//   122112016581518080 16:44:02Z "🟥 بطاقة حمراء (السعودية) في الدقيقة 50" (NO player name — wrong minute, nameless)
//   122112016959518080 16:46:44Z "🟥 بطاقة حمراء لعلي لاجامي (السعودية) في الدقيقة 51" (correct)
// ESPN confirms ONE red card, at 51'. The two renderings differ by one minute AND by the name,
// so the v74 goal-only minute key never applied (cards had no minute claim at all) and the
// name-based ev: keys differ too. v81: (1) evMinKey generalized to ALL minute-bearing kinds,
// claimed by BOTH paths; (2) claimMinKeys claims min-1/min/min+1 so a one-minute skew still
// collides; (3) toArabic returns null for a red card with no player name (the named rendering
// follows from the other path).
import { toArabic, evKey, evMinKey, evGoalMinKey, claimMinKeys, sha16 } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const day = "2026-11-17";
const cap50 = "🟥 بطاقة حمراء (السعودية) في الدقيقة 50\n\n🔸 🇸🇦 السعودية: 1\n🔸 🇺🇿 أوزبكستان: 2\n\n🏆 مباراة ودية\n\n#السعودية #أوزبكستان #مباراة_ودية #مع_قهوة_سبور";
const cap51 = "🟥 بطاقة حمراء لعلي لاجامي (السعودية) في الدقيقة 51\n\n🔸 🇸🇦 السعودية: 1\n🔸 🇺🇿 أوزبكستان: 2\n\n🏆 مباراة ودية\n\n#السعودية #أوزبكستان #مباراة_ودية #مع_قهوة_سبور";

// 1) root cause: name-based ev: keys differ (minute + name both differ)
check("ev: keys DIFFER for the two card renderings (root cause)", evKey("red", cap50, day) !== evKey("red", cap51, day));

// 2) evMinKey: red captions yield a redmin key with the minute
check("redmin key for the 50' card", evMinKey("red", cap50, day) === "redmin|2026-11-17|🇸🇦 السعودية|🇺🇿 أوزبكستان|50", evMinKey("red", cap50, day));
check("redmin key for the 51' card", evMinKey("red", cap51, day) === "redmin|2026-11-17|🇸🇦 السعودية|🇺🇿 أوزبكستان|51", evMinKey("red", cap51, day));

// 3) the ±1 tolerance: claiming the 50' card blocks the 51' card (and vice versa)
const fakeEnv = () => {
  const m = new Map();
  return { KV_BUDGET: "false", STATE: {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, v); },
    delete: async (k) => { m.delete(k); },
  } };
};
const env = fakeEnv();
const k50 = await claimMinKeys(env, "red", cap50, "test");
check("claiming the 50' card returns 3 keys (49/50/51)", Array.isArray(k50) && k50.length === 3, JSON.stringify(k50));
const k51 = await claimMinKeys(env, "red", cap51, "test");
check("claiming the 51' card afterwards returns null (dup — blocked)", k51 === null, JSON.stringify(k51));
// a genuinely different card later in the same match still posts
const cap70 = cap51.replace("الدقيقة 51", "الدقيقة 70").replace("لعلي لاجامي", "لمحمد كنو");
const k70 = await claimMinKeys(env, "red", cap70, "test");
check("a different card at 70' still claims fine (3 keys: 2 scorer + 1 exact scorer-less, 2026-11-21 class-12 fix; 2026-11-26 window {gm, gm-1})", Array.isArray(k70) && k70.length === 3, JSON.stringify(k70));

// 4) goals keep the v74 key (backward compatible) and gain the same tolerance
const g37 = evGoalMinKey("⚽ هدف! أبْدُوإيلي بهرام يسجل للصين في الدقيقة 37\n\n🔸 🇨🇳 الصين: 1\n🔸 🇧🇭 البحرين: 2", day);
check("evGoalMinKey unchanged (v74 key)", g37 === "goalmin|2026-11-17|🇧🇭 البحرين|🇨🇳 الصين|37", g37);
const env2 = fakeEnv();
await claimMinKeys(env2, "goal", "⚽ هدف! أبْدُوإيلي بهرام يسجل للصين في الدقيقة 37\n\n🔸 🇨🇳 الصين: 1\n🔸 🇧🇭 البحرين: 2", "test");
const g38 = await claimMinKeys(env2, "goal", "⚽ هدف! أبْدُوَلي بَهْرَام يسجل للصين في الدقيقة 38\n\n🔸 🇨🇳 الصين: 1\n🔸 🇧🇭 البحرين: 2", "test");
check("a goal re-reported at 38' is blocked by the 37' claim (±1)", g38 === null, JSON.stringify(g38));

// 5) no minute -> no claim (empty array, caller skips)
const env3 = fakeEnv();
check("caption without a minute claims nothing", JSON.stringify(await claimMinKeys(env3, "red", "🏁 نهاية المباراة\n\n🔸 🇸🇦 السعودية: 1\n🔸 🇺🇿 أوزبكستان: 2", "test")) === "[]");

// 6) toArabic: nameless red card -> null (skipped); named red card posts
const rawNoName = "🟥 Red Card 50' (Saudi Arabia). Saudi Arabia 1–2 Uzbekistan. Friendlies";
const rawNamed = "🟥 Red Card 51' — A. Lajami (Saudi Arabia). Saudi Arabia 1–2 Uzbekistan. Friendlies";
check("nameless red card returns null (skipped)", toArabic(rawNoName, "afc") === null, JSON.stringify(toArabic(rawNoName, "afc")));
const named = toArabic(rawNamed, "afc");
check("named red card posts", typeof named === "string" && named.length > 0, JSON.stringify(named));
check("named red card carries علي لاجامي + 51", typeof named === "string" && named.includes("علي لاجامي") && named.includes("51"), JSON.stringify(named));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
