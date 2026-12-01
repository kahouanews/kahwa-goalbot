// test-tags-v2-g76-F01-2026-12-01.mjs — hashtag method v2, g76 F01 (perfile g76)
// (F01 cases split out of the banked test-tags-v2-g76-2026-11-30.mjs so the
// F01 and F02 PRs each carry their own test file.)
//
// F01 tgChoose anti-repeat: the pop branch left a lone specific tag with no
// filler (second consecutive same-comp+club post dropped to 1 tag);
// the filler must re-run after the anti-repeat mutation.
import {
  tgRetag, tgSplit, tagsValidate, tagsSelftest, TAGS_SEED,
} from "./worker.js";

let fails = 0;
function ok(name, cond, extra) {
  if (cond) console.log("PASS " + name);
  else { fails++; console.log("FAIL " + name + (extra !== undefined ? " :: " + JSON.stringify(extra) : "")); }
}

// ---------- seed itself stays valid ----------
ok("seed validates clean", tagsValidate(TAGS_SEED).length === 0, tagsValidate(TAGS_SEED));
ok("seed selftest clean", tagsSelftest(TAGS_SEED).length === 0, tagsSelftest(TAGS_SEED));

// ---------- F01: anti-repeat pop branch keeps >= 2 tags before brand ----------
const msgA = "فوز ريال مدريد\n\n#الدوري_الأوروبي #ريال_مدريد";
const tlA = tgSplit(tgRetag(msgA, "post", [], TAGS_SEED, null))[1];
ok("F01 first post comp+club+brand", JSON.stringify(tlA) === JSON.stringify(["#الدوري_الأوروبي", "#ريال_مدريد", "#مع_قهوة_سبور"]), tlA);
const msgB = "تعادل ريال مدريد\n\n#الدوري_الأوروبي #ريال_مدريد";
const tlB = tgSplit(tgRetag(msgB, "post", [], TAGS_SEED, tlA))[1];
ok("F01 second post still 2 tags before brand (filler re-run)", tlB.length === 3 && tlB[2] === "#مع_قهوة_سبور" && tlB[1] !== "#ريال_مدريد", tlB);
ok("F01 second post differs from first (anti-repeat kept)", JSON.stringify(tlB) !== JSON.stringify(tlA), tlB);
// B-removal branch: 1 specific + filler, brand last, set differs from previous
const tlC1 = tgSplit(tgRetag("مباراة اليوم\n\n#دوري_ابطال_اوروبا", "post", [], TAGS_SEED, null))[1];
const tlC2 = tgSplit(tgRetag("مباراة الغد\n\n#دوري_ابطال_اوروبا", "post", [], TAGS_SEED, tlC1))[1];
ok("F01b B-removal keeps comp+filler+brand", JSON.stringify(tlC2) === JSON.stringify(["#دوري_أبطال_أوروبا", "#football", "#مع_قهوة_سبور"]), tlC2);

console.log(fails === 0 ? "ALL PASS" : fails + " FAILURES");
process.exit(fails ? 1 : 0);
