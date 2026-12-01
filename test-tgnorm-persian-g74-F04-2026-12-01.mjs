// test-tgnorm-persian-g74-F04-2026-12-01.mjs — g74 F04 (perfile g74, phase 2 fix-everything)
//
// tgNorm did not unify Persian kaf (U+06A9 ک) / yeh (U+06CC ی), so hashtag
// keys split: Persian-spelled names never matched TAGS_SEED names and their
// hashtags were silently missed. Fix: TG_MAP += ک → ك, ی → ي, and the tgNorm
// character class feeds them in (/[أإآٱةىؤئکی]/g). No change to TG_NONWORD
// (mapped letters land inside U+0621–U+064A). گ/چ/پ/ژ deliberately NOT mapped.
import { tgNorm, tgRetag, tgSplit, TAGS_SEED } from "./worker.js";

let fails = 0;
function ok(name, cond, extra) {
  if (cond) console.log("PASS " + name);
  else { fails++; console.log("FAIL " + name + (extra !== undefined ? " :: " + JSON.stringify(extra) : "")); }
}

ok("F04 tgNorm unifies Persian yeh (Yamal)", tgNorm("لامین یامال") === tgNorm("لامين يامال"), [tgNorm("لامین یامال"), tgNorm("لامين يامال")]);
ok("F04 tgNorm unifies Persian kaf+yeh (Ronaldo)", tgNorm("کریستیانو رونالدو") === tgNorm("كريستيانو رونالدو"), [tgNorm("کریستیانو رونالدو"), tgNorm("كريستيانو رونالدو")]);
// End-to-end: a Persian-spelled club name in the body resolves to the seed tag.
const tags = tgSplit(tgRetag("فاز ریال مدرید باللقب", "post", [], TAGS_SEED, null))[1];
ok("F04 Persian-spelled club name detects the seed tag", tags.includes("#ريال_مدريد"), tags);
// Arabic spelling still resolves exactly as before.
const tagsAr = tgSplit(tgRetag("فاز ريال مدريد باللقب", "post", [], TAGS_SEED, null))[1];
ok("F04 Arabic spelling unchanged", tagsAr.includes("#ريال_مدريد"), tagsAr);

console.log(fails === 0 ? "ALL PASS" : fails + " FAILURES");
process.exit(fails ? 1 : 0);
