// test-b3-translit-pins.mjs — B3 §4.3 (Fable's geminate file, kept as PINS of current output).
// translitName is NOT changed in B3 (Opus's deferral, Q4 majority 2–1: keep translit;
// Fable's geminate fix is a separate follow-up PR). These assertions pin the CURRENT
// output so the follow-up can diff against it. The gap they name: for #4 (Tendeng),
// #6 (Bensaadallah) and #8 (Nnadi) the published Arabic does NOT reproduce from the
// proposed Latin keys — those three dict entries are approved spellings, not proven
// fixes, until rev:names / FotMob starters[] confirm the source strings (see PR body).
import { translitName } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

ok('Vacant -> فاكانت (#2 mechanism)', translitName("Vacant") === "فاكانت");
ok('Dhirar Bensaadallah -> دهيرار بينسادالاه (#6 mechanism, NOT the printed Arabic)',
  translitName("Dhirar Bensaadallah") === "دهيرار بينسادالاه");
ok('Tochukwu Nnadi -> توتشوكو نادي (#8 mechanism, NOT the printed Arabic)',
  translitName("Tochukwu Nnadi") === "توتشوكو نادي");
ok('Nnadi -> نادي (known-unfixed; the follow-up PR flips it to "ننادي")',
  translitName("Nnadi") === "نادي");
ok('Remo -> ريمو (#1 mechanism)', translitName("Remo") === "ريمو");
ok('Gabriel -> غابريل (#11 mechanism)', translitName("Gabriel") === "غابريل");
ok('Alex Valle -> أليكس فالي (correct surname; the printed "فاليجو" did NOT come from translit)',
  translitName("Alex Valle") === "أليكس فالي");
ok('Che Malone -> تشي مالوني (#4 mechanism)', translitName("Che Malone") === "تشي مالوني");
ok('Naouirou Ahamada -> ناويرو أهامادا (#4 mechanism, hamza form — NOT the dict spelling "أحمادا")',
  translitName("Naouirou Ahamada") === "ناويرو أهامادا");
ok('Hogner -> هونير (proves the printed "هوغنر" is NOT translit — the resolver source is the fault)',
  translitName("Hogner") === "هونير");
ok('Saad -> سعد', translitName("Saad") === "سعد");
ok('Baal -> بال', translitName("Baal") === "بال");
ok('Ipswich -> إبسويتش', translitName("Ipswich") === "إبسويتش");
ok('<TBD> -> تبد (B1 cross-reference)', translitName("<TBD>") === "تبد");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
