// test-b3-dict-names.mjs — B3 §4.3 merged (Opus 1 + Fable names-table + GPT Q3 rows).
// One assertion per audit error #1–#11 through the public lookup functions.
// Values per B3-TRIO-COMPARISON.md §4: Ahamada "ناويرو أحمادا" (G-B3-2, 2–1),
// Tendeng long key keeps the LONG value (G-B3-3, 2–1), both Komsan spellings (G-B3-4).
// #4/#6/#8 caveat (PR "READ FIRST"): these three entries are approved SPELLINGS, not
// proven fixes — the 30 Nov source strings are unconfirmed (D-B3-5: live rev:names
// unreachable from this shell). If FotMob's real source strings differ, the entries
// may never fire and each becomes a one-line key correction.
import { playerLookup, teamLookup, pl, tr, badCoachName, bareNameOverride } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

// #1 Gabriel — NO global NICK entry (comparison: take Fable). The bare token resolves
// team-scoped via PLAYERS_TEAM, and never guesses a surname anywhere else.
ok('#1 pl("Gabriel","Arsenal") === "غابرييل"', pl("Gabriel", "Arsenal") === "غابرييل");
ok('#1 pl("Gabriel","Flamengo") stays a placeholder', pl("Gabriel", "Flamengo") === "{{P:Gabriel@@Flamengo}}");
ok('#1 playerLookup("Gabriel") === null (no global bare key)', playerLookup("Gabriel") === null);
ok('#1 playerLookup("Gabriel") !== playerLookup("Gabriel Jesus")', playerLookup("Gabriel") !== playerLookup("Gabriel Jesus"));
ok('#1 Gabriel Magalhães keeps full name', playerLookup("Gabriel Magalhães") === "غابرييل ماغالهايس");
ok('#1 Gabriel Jesus keeps full name', playerLookup("Gabriel Jesus") === "غابرييل جيسوس");
// #1 shirt pin at the render site (hunk 10, G-B3-5) — wrapped in pl() so the dict resolves it.
ok('#1 shirt #6 renders Magalhães', pl(bareNameOverride("Arsenal", 6) || "Gabriel", "Arsenal") === "غابرييل ماغالهايس");
ok('#1 shirt #9 renders Jesus', pl(bareNameOverride("Arsenal", 9) || "Gabriel", "Arsenal") === "غابرييل جيسوس");
// #2 "فاكانت" / Komsan — the coach line now falls back instead of transliterating "Vacant".
ok('#2 Samy Komsan', playerLookup("Samy Komsan") === "سامي قمصان");
ok('#2 Sami Komsan (second spelling)', playerLookup("Sami Komsan") === "سامي قمصان");
ok('#2 badCoachName("Vacant")', badCoachName("Vacant") === true);
// #3 Högner / Kovač — pre-existing dict entry still resolves (the fix is upstream, in coachOf).
ok('#3 Niko Kovač', playerLookup("Niko Kovač") === "نيكو كوفاتش");
// #4 USMA — Che Malone.
ok('#4 Che Malone', playerLookup("Che Malone") === "تشي مالون");
// #5 Bensaadallah.
ok('#5 Dhirar Bensaadallah', playerLookup("Dhirar Bensaadallah") === "ضرار بن سعد الله");
// #6 Tendeng — long key keeps the LONG value (G-B3-3), short key mandatory.
ok('#6 Etane Junior Aimé Tendeng (long value)', playerLookup("Etane Junior Aimé Tendeng") === "إيتان جونيور إيميه تيندينغ");
ok('#6 Etane Tendeng (short form)', playerLookup("Etane Tendeng") === "إيتان تيندينغ");
// #7 Valle.
ok('#7 Álex Valle', playerLookup("Álex Valle") === "ألكس فالي");
ok('#7 Alex Valle (unaccented)', playerLookup("Alex Valle") === "ألكس فالي");
// #8 Ahamada.
ok('#8 Naouirou Ahamada', playerLookup("Naouirou Ahamada") === "ناويرو أحمادا");
// #9 Abdelli — the dict itself held the wrong value; pin the old one out.
ok('#9 Himad Abdelli', playerLookup("Himad Abdelli") === "حيماد عبدلي");
ok('#9 old wrong value is gone', playerLookup("Himad Abdelli") !== "حمد عبدلي");
// #10 Nnadi.
ok('#10 Tochukwu Nnadi', playerLookup("Tochukwu Nnadi") === "توتشوكو ننادي");
// #11 Remo — both keys, including the tr() call standingsRun actually uses.
ok('#11 teamLookup("Remo")', teamLookup("Remo") === "ريمو");
ok('#11 teamLookup("Clube do Remo")', teamLookup("Clube do Remo") === "ريمو");
ok('#11 tr("Remo")', tr("Remo") === "ريمو");
ok('#11 tr("Remo") is not a placeholder (poisoned t3:remo bypassed)', tr("Remo") !== "{{T:Remo}}");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
