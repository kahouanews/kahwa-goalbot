// test-b3-namefits.mjs — B3 §4.3 merged (Opus 2 + Fable nameok).
// D-B3-1 OUTCOME (2026-11-30): the strict skeleton-length Rule R FAILED the merge
// condition — 74/1119 dict pairs (6.61%) false-rejected, in two classes: (a) transliteration
// variants (Slavic ć/č/š -> تش/ش in the dict vs translitName's ك/س, c -> تش, w -> ف,
// geminate collapse — e.g. Mitrović, Kramarić, Calhanoglu, Wirtz), (b) legitimate
// expansions (middle names "الصمد"/"أبو"/"بن غيث", al- articles, full first names "جوزيف"
// for Joe, "إيزيكيل" for Equi, nicknames "الونش"). Per the trio's §4 fallback, nameFits
// is the weaker WORD-COUNT rule (candidate words <= Latin words + 1, the same +1
// tolerance goodAr already applies). The sweep below now measures the word-count rule:
// 3/1119 pairs sit at +2 (0.27% — "Abderaouf Benguit", "Alysson Edward Franco da Rocha",
// and the new Bensaadallah entry; all three short-circuit via the dict and never reach
// this guard). The backstop the length rule lost is covered elsewhere: bare-first gate +
// dict-value clause (Gabriel), dict entry (Vallejo).
// AMENDMENT vs Fable's nameok table (log §1): Fable's nameOK("Remo","ريمو ستارز","T")
// === false is SUPERSEDED — kind T is exempt from nameOK (club names legitimately
// expand: "Deportivo" -> "ديبورتيفو لاكورونيا"). Remo/ريمو ستارز is rejected by the
// needWd phonOK gate instead (test-b3-needwd-remo.mjs).
import { nameFits, skelH, nameOK, goodAr, playerLookup, PLAYERS_AR, NICK } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

// Word-count rule units (D-B3-1 fallback — the strict length rule is gone; see header).
ok('nameFits("Gabriel", "غابرييل جيسوس") === true (word-count passes; Gabriel is caught by the bare-first gate + dict-value clause, not here)',
  nameFits("Gabriel", "غابرييل جيسوس") === true);
ok('nameFits("Gabriel", "غابرييل جيسوس ماغالهايس") === false (3 words > 1+1 — gross case)',
  nameFits("Gabriel", "غابرييل جيسوس ماغالهايس") === false);
ok('nameFits("Gabriel", "غابرييل") === true', nameFits("Gabriel", "غابرييل") === true);
ok('nameFits("Gabriel Magalhães", "غابرييل ماغالهايس") === true (no collateral)', nameFits("Gabriel Magalhães", "غابرييل ماغالهايس") === true);
ok('nameFits("Álex Valle", "ألكس فاليجو") === true (word-count passes; #7 is fixed by the dict entry, not this guard)',
  nameFits("Álex Valle", "ألكس فاليجو") === true);
ok('nameFits("Álex Valle", "ألكس فالي") === true', nameFits("Álex Valle", "ألكس فالي") === true);
ok('nameFits true when either side is empty (no-evidence)', nameFits("", "غابرييل") === true && nameFits("Gabriel", "") === true);
ok('nameFits("Mahrez", "محرز")', nameFits("Mahrez", playerLookup("Riyad Mahrez")) === true);
ok('goodAr("غابرييل جيسوس", "Gabriel", "P") === false (dict-value clause via goodAr)', goodAr("غابرييل جيسوس", "Gabriel", "P") === false);
ok('goodAr("ريمو ستارز", "Remo", "T") === true (nameOK must NOT fire for teams)', goodAr("ريمو ستارز", "Remo", "T") === true);

// Combined nameOK units (word-count rule + dict-value clause).
ok('nameOK("Gabriel","غابرييل جيسوس","P") === false', nameOK("Gabriel", "غابرييل جيسوس", "P") === false);
ok('nameOK("Gabriel","غابرييل","P") === true', nameOK("Gabriel", "غابرييل", "P") === true);
ok('nameOK("Álex Valle","ألكس فاليجو","P") === true (word-count passes; dict entry is the #7 fix)',
  nameOK("Álex Valle", "ألكس فاليجو", "P") === true);
ok('nameOK("Álex Valle","ألكس فالي","P") === true', nameOK("Álex Valle", "ألكس فالي", "P") === true);
ok('nameOK("Remo","ريمو ستارز","T") === true (T exempt — see header)', nameOK("Remo", "ريمو ستارز", "T") === true);
ok('nameOK("Remo","ريمو","T") === true', nameOK("Remo", "ريمو", "T") === true);
ok('nameOK("Gabriel","غابرييل ماغالهايس","P") === false (dict value → another player)', nameOK("Gabriel", "غابرييل ماغالهايس", "P") === false);
ok('nameOK("Gabriel Magalhães","غابرييل ماغالهايس","P") === true (dict maps it)', nameOK("Gabriel Magalhães", "غابرييل ماغالهايس", "P") === true);
ok('nameOK("Kylian Mbappé","كيليان مبابي","P") === true (regression)', nameOK("Kylian Mbappé", "كيليان مبابي", "P") === true);
ok('nameOK("Riyad Mahrez","رياض محرز","P") === true (NICK mononym "محرز" must not misfire the clause)',
  nameOK("Riyad Mahrez", "رياض محرز", "P") === true);
ok('nameOK("Paris Saint-Germain","باريس سان جيرمان","T") === true (regression)', nameOK("Paris Saint-Germain", "باريس سان جيرمان", "T") === true);

// D-B3-1 corpus sweep (MERGE CONDITION): every PLAYERS_AR + NICK pair, value as a
// candidate for its own key. Measures the word-count rule (fallback). Fail the file if
// rejections exceed 1%.
const pairs = [...Object.entries(PLAYERS_AR), ...Object.entries(NICK)];
const rejects = [];
for (const [k, v] of pairs) if (!nameFits(k, v)) rejects.push([k, v]);
const rate = pairs.length ? rejects.length / pairs.length : 0;
console.log(`SWEEP pairs=${pairs.length} rejects=${rejects.length} rate=${(rate * 100).toFixed(2)}%`);
for (const [k, v] of rejects.slice(0, 20)) console.log(`  REJECT ${JSON.stringify(k)} -> ${JSON.stringify(v)}`);
ok(`D-B3-1 sweep: rejection rate ${(rate * 100).toFixed(2)}% <= 1%`, rate <= 0.01);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
