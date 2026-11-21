// China x Bahrain 37' goal — duplicate posts 122111972247518080 (12:38:49Z) + 122111972265518080 (12:38:51Z)
// 1) proves why v65 Fix B missed the pair (ev: keys differ on the scorer name)
// 2) proves the v74 fix: evGoalMinKey (minute + teams) is IDENTICAL for both captions
import { evKey, evGoalMinKey, sha16 } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + " — " + name); cond ? pass++ : fail++; };

const capA = "⚽ هدف! أبْدُوإيلي بهرام يسجل للصين في الدقيقة 37\n\n🔸 🇨🇳 الصين: 1\n🔸 🇧🇭 البحرين: 2\n\n🏆 مباراة ودية\n\n#الصين #البحرين #مباراة_ودية #مع_قهوة_سبور";
const capB = "⚽ هدف! أبْدُوَلي بَهْرَام يسجل للصين في الدقيقة 37\n\n🔸 🇨🇳 الصين: 1\n🔸 🇧🇭 البحرين: 2\n\n🏆 مباراة ودية\n\n#الصين #البحرين #مباراة_ودية #مع_قهوة_سبور";
const day = "2026-11-17";

// 1) root cause: name-based ev: keys differ
const kA = evKey("goal", capA, day), kB = evKey("goal", capB, day);
check("ev: keys DIFFER (root cause: scorer name Abdueli vs Abduweli)", kA !== kB);

// 2) fix: minute keys identical
const gA = evGoalMinKey(capA, day), gB = evGoalMinKey(capB, day);
console.log("  minute key A:", JSON.stringify(gA));
console.log("  minute key B:", JSON.stringify(gB));
check("minute keys IDENTICAL for both captions", gA === gB && gA === "goalmin|2026-11-17|🇧🇭 البحرين|🇨🇳 الصين|37");
check("minute ev: hashes identical", (await sha16(gA)) === (await sha16(gB)));

// 3) Ferguson case: same goal re-reported at a different score -> same minute key
const capC = capA.replace("الصين: 1", "الصين: 2").replace("البحرين: 2", "البحرين: 2");
check("re-report at different score keeps the SAME minute key", evGoalMinKey(capC, day) === gA);

// 4) different minute -> different key (a later goal in the same match still posts)
const capD = capA.replace("الدقيقة 37", "الدقيقة 58");
check("different minute gives a DIFFERENT key", evGoalMinKey(capD, day) !== gA);

// 5) different match, same minute -> different key
const capE = capA.replace("الصين", "اليابان").replace("البحرين", "كوريا");
check("different match gives a DIFFERENT key", evGoalMinKey(capE, day) !== gA);

// 6) added time "45+2" survives
const capF = capA.replace("الدقيقة 37", "الدقيقة 45+2");
check("added-time minute 45+2 extracted", evGoalMinKey(capF, day) === "goalmin|2026-11-17|🇧🇭 البحرين|🇨🇳 الصين|45+2");

// 7) OG caption format also carries the minute
const capOG = "⚽ هدف عكسي! بول ميندي يسجل خطأ في مرماه لصالح السنغال في الدقيقة 90\n\n🔸 🇸🇳 السنغال: 2\n🔸 🇸🇩 السودان: 0\n\n🏆 تصفيات كأس الأمم الإفريقية";
check("own-goal caption yields a minute key", evGoalMinKey(capOG, day) === "goalmin|2026-11-17|🇸🇩 السودان|🇸🇳 السنغال|90");

// 8) no minute -> "" (caller skips the claim, no crash)
check("caption without a minute returns empty", evGoalMinKey("🏁 نهاية المباراة\n\n🔸 🇨🇳 الصين: 1\n🔸 🇧🇭 البحرين: 2", day) === "");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
