// v95 — radical fix for the 2026-11-18 French Guiana incident.
// Verifies: (1) all 60 previously-missing national teams resolve via the dict,
// (2) the incident teams + scorer resolve exactly, (3) flags exist incl. short forms,
// (4) fmLgKey covers CONCACAF Nations League, (5) LG_EN + leagueAr give the competition,
// (6) the full goal caption renders correctly (names + flags + competition).
import { teamLookup, teamKey, NAT_ISO, fmLgKey, LG_EN, leagueAr, playerLookup, toArabic } from "./worker.js";
let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log("  PASS", label); } else { fail++; console.log("  FAIL", label); } };

// --- 1. The incident teams ---
ok(teamLookup("Saint Vincent and the Grenadines") === "سانت فنسنت والغرينادين", "Saint Vincent and the Grenadines -> سانت فنسنت والغرينادين");
ok(teamLookup("Saint Vincent and The Grenadines") === "سانت فنسنت والغرينادين", "Saint Vincent and The Grenadines (FotMob caps) -> same");
ok(teamLookup("St Vincent and the Grenadines") === "سانت فنسنت والغرينادين", "St Vincent and the Grenadines -> same");
ok(teamLookup("Saint Vincent") === "سانت فنسنت", "Saint Vincent (short) -> سانت فنسنت");
ok(teamLookup("French Guiana") === "غويانا الفرنسية", "French Guiana -> غويانا الفرنسية");
ok(teamLookup("Saint Vincent and the Grenadines") !== "سانت إتيان", "REGRESSION: Saint Vincent is NOT سانت إتيان");
ok(teamLookup("French Guiana") !== "فرينكه غويانا", "REGRESSION: French Guiana is NOT فرينكه غويانا (translit)");

// --- 2. Scorer ---
ok(playerLookup("Jean-Yves Monimofou") === "جان إيف مونيموفو", "Jean-Yves Monimofou -> جان إيف مونيموفو");

// --- 3. Flags (incl. short forms) ---
ok(NAT_ISO[teamKey("Saint Vincent and the Grenadines").k] === "vc", "flag: Saint Vincent and the Grenadines -> vc");
ok(NAT_ISO[teamKey("Saint Vincent").k] === "vc", "flag: Saint Vincent (short) -> vc");
ok(NAT_ISO[teamKey("St Vincent").k] === "vc", "flag: St Vincent -> vc");
ok(NAT_ISO[teamKey("French Guiana").k] === "gf", "flag: French Guiana -> gf");

// --- 4. fmLgKey covers CONCACAF ---
ok(fmLgKey("CONCACAF Nations League B Grp. 4") === "concacaf.nations", 'fmLgKey("CONCACAF Nations League B Grp. 4") -> concacaf.nations');
ok(fmLgKey("CONCACAF Gold Cup") === "concacaf.gold", 'fmLgKey("CONCACAF Gold Cup") -> concacaf.gold');
ok(fmLgKey("CONCACAF Champions Cup") === "concacaf.champions", 'fmLgKey("CONCACAF Champions Cup") -> concacaf.champions');
ok(fmLgKey("UEFA Nations League A Grp. 4") === "uefa.nations", "fmLgKey UEFA Nations League unchanged");

// --- 5. Competition name ---
ok(LG_EN["concacaf.nations"] === "CONCACAF Nations League", 'LG_EN["concacaf.nations"] -> CONCACAF Nations League');
ok(leagueAr("CONCACAF Nations League") === "دوري أمم الكونكاكاف", 'leagueAr("CONCACAF Nations League") -> دوري أمم الكونكاكاف');
ok(leagueAr(LG_EN["concacaf.nations"]) === "دوري أمم الكونكاكاف", "leagueAr(LG_EN[concacaf.nations]) -> دوري أمم الكونكاكاف (fmLiveRecs lgAr path)");

// --- 6. All 60 previously-missing teams now resolve ---
const MISSING60 = ["El Salvador","Guatemala","Trinidad and Tobago","Pakistan","Bangladesh","Nepal","Sri Lanka","Myanmar","Afghanistan","Cambodia","Laos","Brunei","Mongolia","Macau","Taiwan","Maldives","Bhutan","Timor Leste","Guam","Saint Kitts and Nevis","Antigua and Barbuda","Saint Vincent and the Grenadines","Turks and Caicos Islands","Guyana","Suriname","Belize","Nicaragua","Dominican Republic","Cuba","Bermuda","Barbados","Grenada","Saint Lucia","Dominica","Aruba","Bahamas","Puerto Rico","US Virgin Islands","British Virgin Islands","Cayman Islands","Anguilla","Montserrat","Martinique","Guadeloupe","French Guiana","Sint Maarten","Saint Martin","Bonaire","Fiji","Papua New Guinea","Solomon Islands","Vanuatu","New Caledonia","Tahiti","Samoa","American Samoa","Tonga","Cook Islands","Kiribati","Tuvalu"];
const stillMissing = MISSING60.filter(n => !teamLookup(n));
ok(stillMissing.length === 0, `all 60 previously-missing teams resolve (still missing: ${stillMissing.join(", ") || "none"})`);

// --- 7. Full goal caption (end-to-end, as mustCoverTick builds it) ---
const raw = "GOAL! 24' \u2014 Jean-Yves Monimofou scores for French Guiana. French Guiana 1\u20130 Saint Vincent and the Grenadines. CONCACAF Nations League";
const ar = toArabic(raw, "mustcover");
console.log("\n--- rendered caption ---");
console.log(ar);
console.log("------------------------");
ok(ar.includes("غويانا الفرنسية"), "caption has غويانا الفرنسية");
ok(ar.includes("سانت فنسنت والغرينادين"), "caption has سانت فنسنت والغرينادين");
ok(!ar.includes("سانت إتيان"), "caption does NOT contain سانت إتيان");
ok(!ar.includes("فرينكه"), "caption does NOT contain فرينكه");
ok(ar.includes("دوري أمم الكونكاكاف"), "caption has the competition (دوري أمم الكونكاكاف)");
ok(ar.includes("🇬🇫") && ar.includes("🇻🇨"), "caption has both flags 🇬🇫 🇻🇨");
ok(ar.includes("جان إيف مونيموفو"), "caption has the scorer جان إيف مونيموفو");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
