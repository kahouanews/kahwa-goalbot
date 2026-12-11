// BL-07 playerkey XI match (adapted 2026-12-11 from
// test-playerkey-xi-2026-11-28-PREPARED.mjs; xiPlayerMatch dropped — the
// design is the tiered xiPair). XI names are the REAL 28 Nov 2026 CAF MD1
// XIs (ESPN short vs FotMob full, ESPN-VS-FOTMOB-COUNT.md §1a/§1b/§1c).
// Cherimi shirt: the PREPARED fixture assumed #8; live ESPN summary for
// event 401932182 (checked 2026-12-11) carries Osama Mukhtar Al Shremi
// jersey 32 and full numbers for both XIs. FotMob's shirtNumber arm for
// match 6530902 could NOT be re-fetched unsigned (401, x-mas signed), so
// no test here asserts what FotMob carried — number fixtures are
// constructed on both arms and labelled as such.
// Pure test: no network, no env.
import { sameXi, xiDelta, xiPair, xiEntries, jNum, lev1 } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const mkRo = (team, names, js) => [{ team, home: true, f: "", xi: names.map((n, i) => ({ n, j: js ? js[i] : undefined, pos: "M" })), coach: "" }];
const mkMatch = (home, away, hNames, aNames, hJs, aJs) => [mkRo(home, hNames, hJs)[0], mkRo(away, aNames, aJs)[0]];

// --- units: jNum / lev1 ---
check("jNum: 31 -> 31", jNum(31) === 31);
check("jNum: '31' -> 31 (string shirt)", jNum("31") === 31);
check("jNum: 99 sentinel -> 0 unknown", jNum(99) === 0);
check("jNum: 0 -> 0", jNum(0) === 0);
check("jNum: undefined/NaN/garbage -> 0", jNum(undefined) === 0 && jNum(NaN) === 0 && jNum("x") === 0 && jNum(null) === 0);
check("jNum: 1 and 98 valid, 100 invalid", jNum(1) === 1 && jNum(98) === 98 && jNum(100) === 0);
check("lev1: equal", lev1("ramdane", "ramdane"));
check("lev1: deletion ramadane~ramdane", lev1("ramadane", "ramdane"));
check("lev1: substitution khadhraoui~khadraoui", lev1("khadhraoui", "khadraoui"));
check("lev1: insertion", lev1("smyth", "smythe"));
check("lev1: two edits rejected", !lev1("jones", "smyth") && !lev1("shremi", "shuraimi"));
check("lev1: length gap >1 rejected", !lev1("ki", "khelif"));

// --- xiEntries shape (LIST ro, p.n/p.j) ---
{
  const m = xiEntries([{ team: "Wiliete", xi: [{ n: "Elbér", j: "31", pos: "G" }] }]);
  const e = [...m.values()][0][0];
  check("xiEntries: key/toks/sur/j from p.n/p.j", e.k === "elber" && e.sur === "elber" && e.j === 31, JSON.stringify(e));
}

// --- Yanga–MCA: TRUE without numbers, and with all-99 sentinel ---
const yangaEspn = ["Diarra", "Hamad", "Job", "Boka", "Attohoula", "Aziz Ki", "Yahya", "Abuya", "Shalulile", "Mzize", "Kangwanda"];
const yangaFm = ["Djigui Diarra", "Kouassi Attohoula Yao", "Dickson Job", "Ibrahim Hamad", "Chadrack Boka", "Duke Abuya", "Mudathir Yahya", "Albert Kangwanda", "Stéphane Aziz Ki", "Clement Mzize", "Peter Shalulile"];
const mcaEspn = ["Ramadane", "Abdellaoui", "Ghezala", "Khelif", "Halaimia", "Benkhemassa", "Zougrana", "Ferhat", "Benhaoua", "Naidji", "Bangoura"];
const mcaFm = ["Abdelatif Ramdane", "Réda Halaïmia", "Ayoub Ghezala", "Ayoub Abdellaoui", "Marwane Khelif", "Oussama Benhaoua", "Mohamed Zougrana", "Mohammed Benkhemassa", "Zinedine Ferhat", "Mohamed Bangoura", "Zakaria Naidji"];
const yangaA = mkMatch("Young Africans", "MC Alger", yangaEspn, mcaEspn);
const yangaB = mkMatch("Young Africans", "MC Alger", yangaFm, mcaFm);
check("Yanga–MCA no-j: SAME XI", sameXi(yangaA, yangaB));
check("Yanga–MCA no-j symmetric", sameXi(yangaB, yangaA));
const n99 = Array(11).fill(99);
check("Yanga–MCA all-99: SAME XI (sentinel abstains)", sameXi(mkMatch("Young Africans", "MC Alger", yangaEspn, mcaEspn, n99, n99), mkMatch("Young Africans", "MC Alger", yangaFm, mcaFm, n99, n99)));

// --- Cherimi (Club Africain arm): strings alone cannot prove it ---
const caEspn = ["Mouhib Chamakh", "Ismaila Simpara", "Yassine Bouabid", "Houssem Ben Ali", "Ghaith Zaalouni", "Mootez Zaddem", "Saidou Khan", "Hamza Khadhraoui", "Philippe Kinzumbi", "Taddeus Nkeng", "Osama Mukhtar Al Shremi"];
const caFm = ["Abdelmouhib Chamakh", "Ghaith Zaalouni", "Yassine Bouabid", "Ismaila Simpara", "Houssem Ben Ali", "Phillippe Kinzumbi", "Saidou Khan", "Mootez Zaddem", "Hamza Khadraoui", "Osamah Al Shuraimi", "Taddeus Nkeng"];
const zamEspn = ["Mohamed Awad", "Mahmoud El-Wensh", "Mohamed Ismail", "Ahmed Fatouh", "Omar Gaber", "Adam Kaied", "Abdallah Said", "Mohamed Shehata", "Ahmed Sherif", "Chico Banza", "Oday Dabbagh"];
const zamFm = ["Mohamed Awad", "Omar Gaber", "Mohamed Ismail", "Mahmoud El Wensh", "Ahmed Fatouh", "Mohamed Shehata", "Abdalla El Said", "Oday Dabbagh", "Adam Kaied", "Chico Banza", "Ahmed Sherif"];
{
  const a = mkMatch("Zamalek", "Club Africain", zamEspn, caEspn);
  const b = mkMatch("Zamalek", "Club Africain", zamFm, caFm);
  check("Cherimi no-j: NOT same XI", !sameXi(a, b));
  check("Cherimi no-j: xiDelta 1/11 differ", xiDelta(a, b).includes("1/11 differ"), xiDelta(a, b));
}
{
  // #8 on Cherimi both arms + one T1 anchor agreeing (Nkeng #34 both)
  const aJ = Array(11).fill(undefined); aJ[9] = 34; aJ[10] = 8;
  const bJ = Array(11).fill(undefined); bJ[9] = 8; bJ[10] = 34;
  check("Cherimi #8 + anchor: SAME XI (T5)", sameXi(mkMatch("Zamalek", "Club Africain", zamEspn, caEspn, undefined, aJ), mkMatch("Zamalek", "Club Africain", zamFm, caFm, undefined, bJ)));
  // #8 only, no anchor agreeing -> number untrusted
  const aJ2 = Array(11).fill(undefined); aJ2[10] = 8;
  const bJ2 = Array(11).fill(undefined); bJ2[9] = 8;
  check("Cherimi #8 no anchor: NOT same XI", !sameXi(mkMatch("Zamalek", "Club Africain", zamEspn, caEspn, undefined, aJ2), mkMatch("Zamalek", "Club Africain", zamFm, caFm, undefined, bJ2)));
}
{
  // Constructed full-number variant: ESPN jerseys (live-checked 2026-12-11,
  // event 401932182) placed on BOTH arms; FotMob names on arm B. This does
  // NOT assert FotMob carried these numbers.
  const zamJ = [22, 28, 24, 13, 4, 18, 19, 17, 31, 32, 27];
  const zamFmJ = [22, 4, 24, 28, 13, 17, 19, 27, 18, 32, 31];
  const caJ = [1, 36, 4, 33, 17, 30, 28, 7, 18, 34, 32];
  const caFmJ = [1, 17, 4, 36, 33, 18, 28, 30, 7, 32, 34];
  check("Zamalek–CA constructed full numbers (Cherimi #32): SAME XI", sameXi(mkMatch("Zamalek", "Club Africain", zamEspn, caEspn, zamJ, caJ), mkMatch("Zamalek", "Club Africain", zamFm, caFm, zamFmJ, caFmJ)));
}

// --- Espérance–Wiliete nicknames ---
const esp = ["Béchir Ben Saïd", "Mohamed Dräger", "Hamza Jelassi", "Raed Chikhaoui", "Adem Alilet", "Jesús Castillo", "Lucas Ribeiro", "Hadj Mahmoud", "Abdramane Konaté", "Imad Faraj", "Youcef Belaïli"];
const wilEspn = ["Jorge Mota Faial Delgado", "Emanoel Ferreira Cavalcante Júnior", "Arão Manuel Lologi", "Giovani Chipopolo", "Jorge Mendes Corte Real Carneiro", "Mendinho", "Janderson De Oliveira Maia", "Gilberto", "Bito", "Buba Jammeh", "Mabululu"];
const wilEspnJ = [31, 27, 5, undefined, 7, 10, undefined, 11, 28, undefined, undefined];
const wilFm = ["Elbér", "Karanga", "Wiwi", "Júnior Goiano", "Giovani Chipopolo", "Bito", "Janderson", "Mindinho", "Gilberto", "Mabululu", "Buba Jammeh"];
const wilFmJ = [31, 7, 5, 27, undefined, 28, undefined, 10, 11, undefined, undefined];
check("Espérance–Wiliete shirts: SAME XI", sameXi(mkMatch("Esperance", "Wiliete", esp, wilEspn, undefined, wilEspnJ), mkMatch("Esperance", "Wiliete", esp, wilFm, undefined, wilFmJ)));
check("Espérance–Wiliete without shirts: NOT same", !sameXi(mkMatch("Esperance", "Wiliete", esp, wilEspn), mkMatch("Esperance", "Wiliete", esp, wilFm)));
{
  const eJ = wilEspnJ.map((j, i) => ([0, 1, 2, 4].includes(i) ? 99 : j));
  const fJ = wilFmJ.map((j, i) => ([0, 1, 2, 3].includes(i) ? 99 : j));
  check("Espérance–Wiliete nicknames-99: NOT same (sentinel abstains)", !sameXi(mkMatch("Esperance", "Wiliete", esp, wilEspn, undefined, eJ), mkMatch("Esperance", "Wiliete", esp, wilFm, undefined, fJ)));
}
{
  const fJ = [...wilFmJ]; fJ[5] = 29; // Bito T1 anchor clashes 28 vs 29 -> trust gate closes
  check("Espérance–Wiliete anchor-clash: NOT same (T5 untrusted)", !sameXi(mkMatch("Esperance", "Wiliete", esp, wilEspn, undefined, wilEspnJ), mkMatch("Esperance", "Wiliete", esp, wilFm, undefined, fJ)));
}

// --- negative controls ---
const yangaDiff = mkMatch("Young Africans", "MC Alger", yangaEspn.map((n) => (n === "Mzize" ? "Kibu Denis" : n)), mcaEspn);
check("Mzize swap: NOT same XI", !sameXi(yangaDiff, yangaB));
check("Mzize swap: xiDelta 1/11 differ", xiDelta(yangaDiff, yangaB).includes("1/11 differ"), xiDelta(yangaDiff, yangaB));
const fillers = ["Diarra", "Hamad", "Job", "Abuya", "Shalulile", "Mzize", "Kangwanda", "Aziz Ki", "Yahya"];
const dialloA = mkMatch("Young Africans", "MC Alger", [...fillers, "Amad Diallo", "Ibrahim Diallo"], mcaEspn);
const dialloB = mkMatch("Young Africans", "MC Alger", [...fillers, "A. Diallo", "Ibrahim Diallo"], mcaEspn);
check("Diallo same-surname collision: NOT same XI", !sameXi(dialloA, dialloB));
check("Diallo: xiDelta 1/11 differ", xiDelta(dialloA, dialloB).includes("1/11 differ"), xiDelta(dialloA, dialloB));
{
  // Salah: surname tier vetoed by different valid shirts; without numbers
  // it pairs — documented limitation of surname evidence.
  const base = [...fillers, "Kibu Denis"];
  const a = mkMatch("Young Africans", "MC Alger", [...base, "Mohamed Salah"], mcaEspn, [...Array(10).fill(undefined), 11], undefined);
  const b = mkMatch("Young Africans", "MC Alger", [...base, "Ahmed Salah"], mcaEspn, [...Array(10).fill(undefined), 22], undefined);
  check("Salah shirt veto: NOT same XI", !sameXi(a, b));
  check("Salah no numbers: SAME XI (documented limitation)", sameXi(mkMatch("Young Africans", "MC Alger", [...base, "Mohamed Salah"], mcaEspn), mkMatch("Young Africans", "MC Alger", [...base, "Ahmed Salah"], mcaEspn)));
}
{
  const dup = [...fillers, "Mohamed Ali", "Mohamed Ali"];
  check("duplicate identical names: SAME XI (T1 count-paired)", sameXi(mkMatch("Young Africans", "MC Alger", dup, mcaEspn), mkMatch("Young Africans", "MC Alger", [...dup].reverse(), mcaEspn)));
}
check("shuffled order: SAME XI", sameXi(yangaA, mkMatch("Young Africans", "MC Alger", [...yangaFm].reverse(), [...mcaFm].reverse())));
check("identical XIs: SAME", sameXi(yangaA, yangaA));
check("different team names: NOT same", !sameXi(yangaA, mkMatch("Young Africans", "Esperance", yangaEspn, mcaEspn)));
check("empty ro: NOT same", !sameXi([], yangaB));
{
  // size delta: 11 vs 10
  const a = mkMatch("Young Africans", "MC Alger", yangaEspn, mcaEspn);
  const b = mkMatch("Young Africans", "MC Alger", yangaEspn.slice(0, 10), mcaEspn);
  check("size delta: NOT same XI", !sameXi(a, b));
  check("size delta: xiDelta reports differ", xiDelta(a, b).includes("differ"), xiDelta(a, b));
}
{
  // string shirt "31" with a T1 anchor agreeing (Bito #28)
  const a = [{ team: "Wiliete", xi: [{ n: "Jorge Mota Faial Delgado", j: "31" }, { n: "Bito", j: 28 }] }];
  const b = [{ team: "Wiliete", xi: [{ n: "Elbér", j: 31 }, { n: "Bito", j: 28 }] }];
  check("string shirt '31' + anchor: SAME XI", sameXi(a, b));
}
{
  // test-lineup-uel 18b: same given name, different surname, same shirt
  const roA = [{ team: "Torreense", xi: [{ n: "John Smith", j: 1 }, { n: "Paul Jones", j: 2 }] }, { team: "Celtic", xi: [{ n: "Mike Brown", j: 3 }] }];
  const roB = [{ team: "Torreense", xi: [{ n: "John Smith", j: 9 }, { n: "Paul Jones", j: 10 }] }, { team: "Celtic", xi: [{ n: "Mike Brown", j: 11 }] }];
  const roC = [{ team: "Torreense", xi: [{ n: "John Smith", j: 1 }, { n: "Paul Smyth", j: 2 }] }, { team: "Celtic", xi: [{ n: "Mike Brown", j: 3 }] }];
  check("18b identical names: SAME", sameXi(roA, roA));
  check("18b same names different numbers: SAME (T1 veto-immune)", sameXi(roA, roB));
  check("18b Paul Jones vs Paul Smyth same #2: NOT same", !sameXi(roA, roC));
  check("18b xiDelta 1/2 differ", xiDelta(roA, roC).includes("1/2 differ"), xiDelta(roA, roC));
}
{
  // veto immunity at T2: subset pair with different valid shirts still pairs
  const a = [{ team: "Young Africans", xi: [{ n: "Diarra", j: 1 }, { n: "Bito", j: 28 }] }];
  const b = [{ team: "Young Africans", xi: [{ n: "Djigui Diarra", j: 2 }, { n: "Bito", j: 28 }] }];
  check("T2 subset veto-immune: SAME XI", sameXi(a, b));
}
{
  // duplicate valid number on one side closes the T5 trust gate
  const a = [{ team: "Wiliete", xi: [{ n: "Jorge Mota Faial Delgado", j: 31 }, { n: "Bito", j: 28 }, { n: "Gilberto", j: 28 }] }];
  const b = [{ team: "Wiliete", xi: [{ n: "Elbér", j: 31 }, { n: "Bito", j: 28 }, { n: "Gilberto", j: 11 }] }];
  check("duplicate valid number: T5 untrusted, NOT same", !sameXi(a, b));
}
{
  // xiPair tiers are observable
  const A = [...xiEntries(mkRo("Wiliete", wilEspn, wilEspnJ)).values()][0];
  const B = [...xiEntries(mkRo("Wiliete", wilFm, wilFmJ)).values()][0];
  const r = xiPair(A, B);
  check("xiPair Wiliete: 11/11 matched", r.matched === 11, JSON.stringify(r.aOnly));
  check("xiPair Wiliete: nickname pairs land on T5", r.pairs.filter((p) => p.tier === 5).length >= 4, JSON.stringify(r.pairs.map((p) => p.tier)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
