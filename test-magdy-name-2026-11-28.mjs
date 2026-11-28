import { PLAYERS_AR, playerLookup, translitName, resolveNames } from "./worker.js";
// 2026-11-28 (Pyramids 57' vs MAS Fès): the goal card/caption spelled the scorer
// "عبد الرهمن مجدي" — Momo verified the name is "عبد الرحمان مجدي" (Maghrebi
// spelling WITH the ا). The name had no PLAYERS_AR entry, so it fell through
// to the verified-source chain; the dict entry below is now the first lookup
// in resolveNames (dict beats KV cache + verified sources + translit).
let fail = 0;
const check = (name, cond, got) => {
  if (cond) console.log(`PASS ${name}`);
  else { console.log(`FAIL ${name} (got: ${JSON.stringify(got)})`); fail++; }
};
check("PLAYERS_AR Abdelrahman Magdy", PLAYERS_AR["Abdelrahman Magdy"] === "عبد الرحمان مجدي", PLAYERS_AR["Abdelrahman Magdy"]);
check("playerLookup Abdelrahman Magdy", playerLookup("Abdelrahman Magdy") === "عبد الرحمان مجدي", playerLookup("Abdelrahman Magdy"));
const r = await resolveNames(["PAbdelrahman Magdy@@Pyramids"], null);
check("resolveNames dict path (never reaches translit)", r.got["PAbdelrahman Magdy@@Pyramids"] === "عبد الرحمان مجدي" && r.how["PAbdelrahman Magdy@@Pyramids"] === "dict", r);
// NAME_PARTS "rahman" -> "رحمان": the two-word form "Abdel Rahman Magdy" used
// to transliterate to "عبد راهمان ماغدي" (ه); now the first word is correct (ح).
// The surname still needs the dict entry above.
check("translitName Abdel Rahman Magdy", translitName("Abdel Rahman Magdy") === "عبد رحمان ماغدي", translitName("Abdel Rahman Magdy"));
// Neighbours untouched by either change.
check("neighbour Abderrahmane Meziane", PLAYERS_AR["Abderrahmane Meziane"] === "عبد الرحمن مزيان", PLAYERS_AR["Abderrahmane Meziane"]);
check("neighbour Abdulrahman Ghareeb", PLAYERS_AR["Abdulrahman Ghareeb"] === "عبد الرحمن غريب", PLAYERS_AR["Abdulrahman Ghareeb"]);
// Whole-word "abdelrahman" still hits its own NAME_PARTS key, not the new "rahman" key.
check("translitName Abdelrahman Magdy unchanged", translitName("Abdelrahman Magdy") === "عبد الرحمن ماغدي", translitName("Abdelrahman Magdy"));
if (fail) { console.log(`FAILURES: ${fail}`); process.exit(1); }
