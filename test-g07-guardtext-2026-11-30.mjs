// g07 — pre-publish guard (worker.js L333–440, live eb7ff1bd) regression test.
// Five fixes, all node-proven as defects on verbatim live bytes BEFORE the fix
// (see reports/g07.md for the proof-harness output):
//  F1 (هق false positives): "المراهق"/"الشاهق"/"وشاهق" used to block a post
//      (arabic-typo) — "مراهق" is standard press vocabulary for teenage
//      players and "شاهق" is valid; only the 4-letter bare "شاهق" was saved
//      by the length floor. Fixed with the HAQ_OK allowlist.
//  F2 (deny-list prefix escape): "بالعباراة"/"والعباراة"/"فالعباراة"/
//      "للعباراة" used to publish the misspelling — membership was tested
//      only on the fully-stripped base ("عباراة", not in the set) while the
//      intermediate "العباراة" is. Fixed with a per-strip membership test
//      plus the bare stem "عباراة" in the deny set (covers للعباراة, whose
//      strip path never passes through "العباراة").
//  F3 (Persian-letter order): ی/ک normalisation ran LAST in GUARD_FIX, so
//      phrase patterns needing Arabic ي/ك never matched Persian-letter input
//      and the wrong name published ("قصر الكريستال", "لامين جمال").
//      Fixed by moving normalisation to the FRONT of GUARD_FIX.
//  F4 (جى variant): "بي اس جى"/"باريس اس جى" (alif maksura) passed through
//      unchanged and unblocked. Fixed like the existing سيتى precedent.
//  F5 (القديس سان جيرمان): missed by every pattern, so the post BLOCKED
//      instead of being fixed to PSG. Fixed with the L338 sibling pattern.
// Unicode escapes are used for Persian vs Arabic letters so the distinction
// is unambiguous: U+06A9 KEHEH (Persian kaf), U+06CC FARSI YEH,
// U+0643 KAF, U+064A YEH, U+0649 ALEF MAKSURA (ى).
// Repo convention: top-level test-*.mjs. NOT YET RUN — authored 30 Nov 2026
// under the g07 execution-risk block; run `node test-g07-guardtext-2026-11-30.mjs`
// after the block clears (expected: all PASS, exit 0).
import { guardText } from "./worker.js";

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log("PASS — " + name); }
  else { fail++; console.log("FAIL — " + name + " :: " + extra); }
}
const hasTypo = (g, w) => g.issues.some((i) => i === "arabic-typo:" + w);
const anyTypo = (g) => g.issues.some((i) => i.startsWith("arabic-typo"));

// ---------- F1: valid هق words must NOT block ----------
check("F1a المراهق passes", !guardText("المراهق لامين يامال سجل هدفا").block, JSON.stringify(guardText("المراهق لامين يامال سجل هدفا").issues));
check("F1b الشاهق passes", !guardText("سجل الشاهق هدفا برأسه").block, JSON.stringify(guardText("سجل الشاهق هدفا برأسه").issues));
check("F1c وشاهق passes", !guardText("قفزة وشاهق من المدافع").block, JSON.stringify(guardText("قفزة وشاهق من المدافع").issues));
check("F1d bare شاهق passes (control)", !guardText("هدف شاهق من رأسية قوية").block);
check("F1e منافسهق STILL blocked", hasTypo(guardText("سجل منافسهق هدفا"), "منافسهق"));
check("F1f المنافسهق STILL blocked", hasTypo(guardText("سجل المنافسهق هدفا"), "المنافسهق"));
check("F1g والمنافسهق STILL blocked", hasTypo(guardText("سجل والمنافسهق هدفا"), "والمنافسهق"));

// ---------- F2: prefixed deny words must block ----------
check("F2a بالعباراة blocked", hasTypo(guardText("فاز الفريق بالعباراة القوية"), "بالعباراة"));
check("F2b والعباراة blocked", hasTypo(guardText("انتهت والعباراة بفوز الفريق"), "والعباراة"));
check("F2c فالعباراة blocked", hasTypo(guardText("فالعباراة كان الفوز"), "فالعباراة"));
check("F2d للعباراة blocked", hasTypo(guardText("ذهب للعباراة اليوم"), "للعباراة"));
check("F2e bare عباراة blocked", hasTypo(guardText("انتهت عباراة اليوم"), "عباراة"));
check("F2f bare العباراة STILL blocked", hasTypo(guardText("انتهت العباراة بفوز الفريق"), "العباراة"));
check("F2g بالقايد blocked", hasTypo(guardText("سجل بالقايد هدفا"), "بالقايد"));
check("F2h قايد STILL blocked", hasTypo(guardText("سجل قايد هدفا"), "قايد"));
check("F2i الكتاب clean (no false positive)", !anyTypo(guardText("قرأ الكتاب اليوم")));
check("F2j الله clean (no false positive)", !anyTypo(guardText("بسم الله فاز الفريق")));

// ---------- F3: Persian-letter input must be fixed like Arabic ----------
const KAF = "قصر ال" + "\u06A9" + "ريستال فاز اليوم"; // قصر الكريستال, Persian kaf
check("F3a Persian-kaf قصر الكريستال -> كريستال بالاس", guardText(KAF).text.includes("كريستال بالاس"), JSON.stringify(guardText(KAF).text));
const YEH = "لام" + "\u06CC" + "ن جمال سجل هدفا"; // لامين, Persian yeh
check("F3b Persian-yeh لامين جمال -> لامين يامال", guardText(YEH).text.includes("لامين يامال"), JSON.stringify(guardText(YEH).text));
check("F3c Arabic قصر الكريستال STILL fixed", guardText("قصر الكريستال فاز اليوم").text.includes("كريستال بالاس"));
check("F3d Arabic لامين جمال STILL fixed", guardText("لامين جمال سجل هدفا").text.includes("لامين يامال"));
check("F3e Persian-yeh قايد STILL blocked as typo", hasTypo(guardText("سجل ق" + "ا" + "\u06CC" + "د هدفا"), "قايد"));

// ---------- F4: جى (alif maksura) PSG variants ----------
// Note: "جى" below is ج + U+0649 ALEF MAKSURA, written literally.
check("F4a بي اس جى -> PSG", guardText("فاز بي اس جى اليوم").text.includes("باريس سان جيرمان"), JSON.stringify(guardText("فاز بي اس جى اليوم").text));
check("F4b باريس اس جى -> PSG", guardText("فاز باريس اس جى اليوم").text.includes("باريس سان جيرمان"));
check("F4c بي اس جي STILL fixed", guardText("فاز بي اس جي اليوم").text.includes("باريس سان جيرمان"));

// ---------- F5: القديس سان جيرمان fixed, not blocked ----------
{
  const g = guardText("فاز القديس سان جيرمان اليوم");
  check("F5a القديس سان جيرمان -> PSG, no block", g.text.includes("باريس سان جيرمان") && !g.block, JSON.stringify(g));
}
{
  const g = guardText("فاز القديس جيرمان اليوم");
  check("F5b القديس جيرمان STILL fixed (control)", g.text.includes("باريس سان جيرمان") && !g.block, JSON.stringify(g));
}

// ---------- Controls: correct text passes, other guards intact ----------
check("C1 correct PSG + City pass clean", !guardText("باريس سان جيرمان فاز على مانشستر سيتي").block);
check("C2 لامين يامال passes clean", !guardText("سجل لامين يامال هدفا رائعا").block);
check("C3 مبروووك STILL blocked (triple letter)", hasTypo(guardText("مبروووك للفريق"), "مبروووك"));
check("C4 Latin STILL blocks", guardText("فاز الفريق Today").block);
check("C5 transliterated-english STILL blocks", guardText("شاهد هايلايت المباراة").block);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
