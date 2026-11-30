// test-gL1-R2-names-2026-11-30.mjs — per-file fix wave gL1-R2 (goalbot worker.js L111–220).
// Five defects, all proven live on verbatim worker.js bytes (head eb7ff1b, sha256 f207e942…)
// with node harnesses before fixing; every check below FAILS on main and PASSES with the fix.
//   F1 translitName L168: bare /ال /g glued ANY word ending in ال to the next word
//      ("Bilal Ahmed" -> "بلالأحمد", "Kamal Eddine" -> "كمالالدين").
//   F2 cleanAr L180: (?<!ل) tatweel guard kept a stray "ـ" after ل ("الـمدينة").
//   F3 gemName L213: first line only — a leading newline from Gemini wasted the model attempt.
//   F4 gemName L215-218: ح→ه map ran BEFORE cleanTeamAr, so "اتحاد" became "اتهاد" and the
//      federation strip could never match ("اتحاد ليختنشتاين لكرة القدم" -> "اتهاد ليختنشتاين",
//      which passes goodAr + phonOK 0.45 and would cache + publish).
//   F5 BAD_SCORER_RE L145: "N / A" (spaced) was not a placeholder token.
// No live network: VOICE + fetch are stubbed. (wdLabels was verified live against Wikidata
// separately: Q8682 -> "ريال مدريد", Q7156 -> "نادي برشلونة", Q999999999 -> empty.)
import { translitName, cleanAr, gemName, wdLabels, isBadScorer, playerLookup, teamLookup, teamCanon, lev, phonOK, goodAr, NON_ARABIC_LETTERS, nmReview } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };
const mkVoice = (text) => ({ VOICE: { fetch: async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) }) }, VOICE_TOKEN: "tok" });

// ---- F1: translitName keeps the space after ال-final words, keeps the intended article join ----
ok("F1 Bilal Ahmed keeps space", translitName("Bilal Ahmed") === "بلال أحمد", translitName("Bilal Ahmed"));
ok("F1 Kamal Eddine keeps space", translitName("Kamal Eddine") === "كامال الدين", translitName("Kamal Eddine"));
ok("F1 Jamal Musiala keeps space", translitName("Jamal Musiala") === "جامال موسيالا", translitName("Jamal Musiala"));
ok("F1 Hilal Ali keeps space", translitName("Hilal Ali") === "هيلال علي", translitName("Hilal Ali"));
ok("F1 Al Din still joins (intended)", translitName("Al Din") === "الدين", translitName("Al Din"));
ok("F1 Abdullah untouched", translitName("Abdullah") === "عبد الله", translitName("Abdullah"));
ok("F1 Mohamed Salah untouched", translitName("Mohamed Salah") === "محمد صلاح", translitName("Mohamed Salah"));
ok("F1 Ipswich E3 still holds", translitName("Ipswich") === "إبسويتش", translitName("Ipswich"));

// ---- F2: cleanAr strips tatweel everywhere ----
ok("F2 tatweel after lam stripped", cleanAr("الـمـدينة") === "المدينة", cleanAr("الـمـدينة"));
ok("F2 tatweel after meem stripped", cleanAr("محمـد") === "محمد", cleanAr("محمـد"));
ok("F2 plain name untouched", cleanAr("ليختنشتاين") === "ليختنشتاين", cleanAr("ليختنشتاين"));
ok("F2 Farsi letters still normalized", cleanAr("یوسف کریم") === "يوسف كريم", cleanAr("یوسف کریم"));

// ---- F3: gemName takes the first NON-EMPTY line ----
ok("F3 leading newline still resolves", (await gemName(mkVoice("\nباريس سان جيرمان"), "Paris Saint-Germain", "T")) === "باريس سان جيرمان", await gemName(mkVoice("\nباريس سان جيرمان"), "Paris Saint-Germain", "T"));
ok("F3 normal reply still resolves", (await gemName(mkVoice("باريس سان جيرمان"), "Paris Saint-Germain", "T")) === "باريس سان جيرمان");
ok("F3 blank-only reply is empty", (await gemName(mkVoice("\n\n"), "Paris Saint-Germain", "T")) === "");
ok("F3 non-Arabic reply is empty", (await gemName(mkVoice("Paris Saint-Germain"), "Paris Saint-Germain", "T")) === "");
ok("F3 no VOICE binding is empty", (await gemName({}, "Paris Saint-Germain", "T")) === "");

// ---- F4: gemName strips the federation name BEFORE the ح→ه map ----
ok("F4 Liechtenstein federation stripped", (await gemName(mkVoice("اتحاد ليختنشتاين لكرة القدم"), "Liechtenstein", "T")) === "ليختنشتاين", await gemName(mkVoice("اتحاد ليختنشتاين لكرة القدم"), "Liechtenstein", "T"));
ok("F4 Luxembourg federation stripped", (await gemName(mkVoice("منتخب لوكسمبورغ لكرة القدم"), "Luxembourg", "T")) === "لوكسمبورغ");
ok("F4 club نادي prefix stripped", (await gemName(mkVoice("نادي برشلونة"), "Barcelona", "T")) === "برشلونة");
ok("F4 European plain letters kept", (await gemName(mkVoice("صامويل إيتو"), "Samuel Eto", "P")) === "سامويل إيتو", await gemName(mkVoice("صامويل إيتو"), "Samuel Eto", "P"));
ok("F4 Arabic-origin ح kept", (await gemName(mkVoice("محمد صلاح"), "Mohamed Salah", "P")) === "محمد صلاح");
ok("F4 clean name passes downstream gate", phonOK("Liechtenstein", "ليختنشتاين", 0.45) && goodAr("ليختنشتاين", "Liechtenstein", "T"));

// ---- F5: BAD_SCORER_RE catches the spaced N / A ----
ok("F5 N / A is a placeholder", isBadScorer("N / A"));
ok("F5 N/A still a placeholder", isBadScorer("N/A"));
ok("F5 <TBD> still a placeholder", isBadScorer("<TBD>"));
ok("F5 Unknown still a placeholder", isBadScorer("Unknown"));
ok("F5 real scorer passes", !isBadScorer("S. Akkal") && !isBadScorer("M. Belkhadem"));
ok("F5 Unknown Player NOT a placeholder (out of scope, documented)", !isBadScorer("Unknown Player"));

// ---- range regression locks (verified clean live, must not move) ----
ok("playerLookup initial form works", playerLookup("K. Mbappé") === "مبابي", playerLookup("K. Mbappé"));
ok("playerLookup surname alone is never enough", playerLookup("Mbappé") === null && playerLookup("Salah") === null);
ok("teamLookup youth suffix", teamLookup("Real Madrid U19") === "ريال مدريد تحت 19 سنة", teamLookup("Real Madrid U19"));
ok("teamLookup women suffix", teamLookup("Arsenal Women") === "أرسنال للسيدات", teamLookup("Arsenal Women"));
ok("teamLookup 1. FC Köln == FC Köln", teamLookup("1. FC Köln") === "كولن" && teamLookup("FC Köln") === "كولن");
ok("teamCanon Mainz collapse", teamCanon("FSV Mainz 05") === "ماينز" && teamCanon("Mainz") === "ماينز");
ok("teamCanon unknown falls back to Latin key", teamCanon("Unknown FC XYZ") === "unknown xyz", teamCanon("Unknown FC XYZ"));
ok("lev kitten/sitting is 3", lev("kitten", "sitting") === 3);
ok("phonOK true name passes", phonOK("Mohamed Salah", "محمد صلاح"));
ok("goodAr rejects non-Arabic letters", !goodAr("لۆتارو بلانكو", "Lautaro Blanco", "P"));
ok("goodAr rejects literal-translation player names", !goodAr("القديس محمد", "Mohamed", "P"));
ok("NON_ARABIC_LETTERS rejects Kurdish ۆ", NON_ARABIC_LETTERS.test("لۆتارو بلانكو"));

// ---- nmReview: repeat miss updates in place, never wipes a/how (in range, verified live) ----
{
  const store = new Map();
  const env = { STATE: { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } } };
  await nmReview(env, "Club Brugge", "T", "", "crest-miss");
  await nmReview(env, "Club Brugge", "T", "كلوب بروج", "wiki");
  await nmReview(env, "Club Brugge", "T", "", "");
  const L = JSON.parse(store.get("rev:names"));
  ok("nmReview repeat counts 3", L.length === 1 && L[0].c === 3, JSON.stringify(L));
  ok("nmReview empty repeat keeps a/how", L[0].a === "كلوب بروج" && L[0].how === "wiki", JSON.stringify(L));
}

// ---- wdLabels: stubbed fetch, parsing only ----
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({ json: async () => ({ entities: { Q8682: { sitelinks: { arwiki: { title: "ريال مدريد" } }, labels: { ar: { value: "ريال مدريد" } }, descriptions: { en: { value: "association football club in Madrid, Spain" } } }, Q7156: { sitelinks: {}, labels: { ar: { value: "نادي برشلونة" } }, descriptions: { en: { value: "football club" } } } } }) });
  const o = await wdLabels(["Q8682", "Q7156"]);
  ok("wdLabels arwiki title wins", o.Q8682?.ar === "ريال مدريد", JSON.stringify(o));
  ok("wdLabels falls back to Arabic label", o.Q7156?.ar === "نادي برشلونة", JSON.stringify(o));
  ok("wdLabels empty ids is empty", JSON.stringify(await wdLabels([])) === "{}");
  globalThis.fetch = realFetch;
}

console.log(`gL1-R2-names: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
