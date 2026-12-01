// test-tags-short-alias-detect-2026-11-30.mjs — g75-F01 + g75-F02 (goalbot part 75).
//
// F01 (B): single-word club aliases دورتموند / ليفركوزن must auto-detect their
//   club hashtags (#بوروسيا_دورتموند / #باير_ليفركوزن). They were the only two
//   single-word club names in TAGS_SEED with no `detect` decision recorded, so
//   tgIndex left them out of the detection list and posts naming Dortmund or
//   Leverkusen by their short name lost the club hashtag.
// F02 (C): the Bundesliga spelling variant البوندسليجا (ج) must detect the
//   competition tag #الدوري_الألماني, like the seed already does for الليغا/الليجا.
//   tgNorm does not fold غ/ج, so the variant needs its own alias.
//
// Fix (worker.js L7793, TAGS_SEED only): "detect":true on both club entities,
//   "البوندسليجا" added to the bundesliga comp names. No other line changes.
//
// Run: node test-tags-short-alias-detect-2026-11-30.mjs   (exit 1 on any FAIL)
import { TAGS_SEED, tgRetag, tgIndex, tagsValidate, tagsSelftest } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- F01: short club aliases detect ----------
const idx = tgIndex(TAGS_SEED);
check("F01 idx.names contains دورتموند -> #بوروسيا_دورتموند",
  idx.names.some(([n, t]) => n === "دورتموند" && t === "#بوروسيا_دورتموند"));
check("F01 idx.names contains ليفركوزن -> #باير_ليفركوزن",
  idx.names.some(([n, t]) => n === "ليفركوزن" && t === "#باير_ليفركوزن"));
const r1 = tgRetag("دورتموند يفوز على بايرن ميونخ", "post", [], TAGS_SEED, null);
check("F01 tgRetag Dortmund text includes #بوروسيا_دورتموند", r1.includes("#بوروسيا_دورتموند"), JSON.stringify(r1));
check("F01 tgRetag Dortmund text still includes #بايرن_ميونخ", r1.includes("#بايرن_ميونخ"), JSON.stringify(r1));
const r2 = tgRetag("ليفركوزن يتصدر البوندسليغا", "post", [], TAGS_SEED, null);
check("F01 tgRetag Leverkusen text includes #باير_ليفركوزن", r2.includes("#باير_ليفركوزن"), JSON.stringify(r2));

// ---------- F02: البوندسليجا spelling variant ----------
const r3 = tgRetag("ليفركوزن يتصدر البوندسليجا", "post", [], TAGS_SEED, null);
check("F02 tgRetag البوندسليجا text includes #الدوري_الألماني", r3.includes("#الدوري_الألماني"), JSON.stringify(r3));
const r4 = tgRetag("ليفركوزن يتصدر البوندسليغا", "post", [], TAGS_SEED, null);
check("F02 pin: البوندسليغا text still includes #الدوري_الألماني", r4.includes("#الدوري_الألماني"), JSON.stringify(r4));

// ---------- Pins: detect:false clubs still absent; seed still valid ----------
const names = idx.names.map(([n]) => n);
for (const n of ["ليون", "روما", "الأهلي", "الهلال", "النصر", "الاتحاد", "الوداد", "الرجاء"]) {
  check("pin detect:false " + n + " absent from idx.names", !names.includes(n));
}
check("tagsValidate(TAGS_SEED) is []", JSON.stringify(tagsValidate(TAGS_SEED)) === "[]", JSON.stringify(tagsValidate(TAGS_SEED)));
check("tagsSelftest(TAGS_SEED) is []", JSON.stringify(tagsSelftest(TAGS_SEED)) === "[]", JSON.stringify(tagsSelftest(TAGS_SEED)));

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
