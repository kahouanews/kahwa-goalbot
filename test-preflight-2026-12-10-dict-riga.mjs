// test-preflight-2026-12-10-dict-riga.mjs — pre-flight dict fix, Thu 10 Dec 2026.
// LOW-6 (FIX-SPECS-2026-12-10 §2): the ESPN spelling "Riga FC" has no
// TEAMS_EXTRA entry, so teamLookup returns null and a KO/goal/FT caption on the
// Riga–Atalanta tie (UECL MD5, 18:45 CET, WOULD POST on resume via Atalanta BIG)
// would hit the pre-publish guard ({{[TP]: -> unresolved-placeholder) and hold
// the post entirely — no post at all, not a wrong name. Same class as LOW-5.
// Arabic grounding: arwiki "نادي ريغا" exists, pageid 8568303, en langlink
// "Riga FC". Dict convention drops the "نادي" prefix (cf. "Dinamo Zagreb":
// "دينامو زغرب"), so the value is "ريغا" — the common press spelling.
// No-collision (spec): key "riga" is unclaimed in TEAMS_N.
// STACKED on the LOW-5 head: this file is written for the head where the
// Omonia entry is already present (TEAMS_EXTRA 494 keys, pin 494), so its
// source pins assert 495 keys / pin 495. Its fail-old run is against the
// LOW-5 head (494 keys, no Riga entry).
// Run: node test-preflight-2026-12-10-dict-riga.mjs (no fetch except the
// counting wrapper in §5; no STATE)
import { readFileSync } from "node:fs";
import { teamKey, teamLookup, teamCanon, koSharedKey, koGatePass, bigTeam, crestMatch, endroundArNames, TEAMS, TEAMS_EXTRA } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// TEAMS_EXTRA literal as the pin test counts it (source extraction, not the module
// export — L127 Object.assign adds Remo + Clube do Remo at runtime, +2).
function extractLiteral(marker) {
  const start = src.indexOf(marker);
  let depth = 0, end = -1;
  for (let i = start + marker.length - 1; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return new Function("return (" + src.slice(start + marker.length - 1, end) + ")")();
}
const literal = extractLiteral("const TEAMS_EXTRA = {");

console.log("== 1. source pins: the entry + the pin update (stacked on LOW-5) ==");
ok('source: "Riga FC":"ريغا" in TEAMS_EXTRA', src.includes('"Riga FC":"ريغا"'));
ok("TEAMS_EXTRA literal has 495 keys (494 + 1)", Object.keys(literal).length === 495, "got " + Object.keys(literal).length);
ok('LOW-5 entry still present ("Omonia Nicosia":"أومونيا نيقوسيا")', src.includes('"Omonia Nicosia":"أومونيا نيقوسيا"'));
{
  const pin = readFileSync("./test-fix-everything-slice14-wg04-f03.mjs", "utf8");
  ok("pin file updated to 495", pin.includes("Object.keys(extra).length === 495"), "");
}

console.log("== 2. fail-old / pass-new: the ESPN spelling resolves ==");
ok('teamLookup("Riga FC") === "ريغا"', teamLookup("Riga FC") === "ريغا", JSON.stringify(teamLookup("Riga FC")));
ok('teamCanon("Riga FC") === "ريغا"', teamCanon("Riga FC") === "ريغا", JSON.stringify(teamCanon("Riga FC")));
ok('teamKey("Riga FC").k === "riga"', teamKey("Riga FC").k === "riga", JSON.stringify(teamKey("Riga FC")));
{
  const k = koSharedKey("Riga FC", "Atalanta", "20261210");
  ok("koSharedKey carries the Arabic pair (old code: Latin key)", k.includes("ريغا") && k.includes("أتالانتا") && !k.includes("riga"), k);
  ok("koSharedKey is symmetric across spellings", koSharedKey("Atalanta", "Riga FC", "20261210") === k, koSharedKey("Atalanta", "Riga FC", "20261210"));
}

console.log("== 3. no-collision audit over the full name pool (mirrors 2026-12-04 §2) ==");
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  ok("no-collision audit: ZERO collisions over the whole pool", collisions.length === 0, JSON.stringify(collisions.map(([k]) => k)));
  ok('"riga" maps to exactly one Arabic value (ريغا)', groups.get("riga")?.size === 1 && groups.get("riga").has("ريغا"), JSON.stringify([...(groups.get("riga") || [])]));
  ok('teamLookup("Atalanta") still === "أتالانتا" (other side untouched)', teamLookup("Atalanta") === "أتالانتا", JSON.stringify(teamLookup("Atalanta")));
  ok('teamLookup("Omonia Nicosia") still === "أومونيا نيقوسيا" (LOW-5 untouched)', teamLookup("Omonia Nicosia") === "أومونيا نيقوسيا", JSON.stringify(teamLookup("Omonia Nicosia")));
}

console.log("== 4. crest arm: regression pins (ESPN 19246.png resolves by teamKey) ==");
// NOTE (honest scope, cf. 2026-12-04 §4 correction): the exact arm hits even on
// old code, because the ESPN list entry carries displayName "Riga FC" —
// teamKey("Riga FC") == the entry's own key. The live risk this fix removes is
// the Arabic + dedupe split (§2), not the ESPN crest. The Arabic bridge has no
// second Riga spelling to unify in this PR (teamLookup("Riga") is still null —
// the bare form has no dict entry, out of scope per the spec, which adds only
// the ESPN spelling); the assertions here are regression pins.
{
  const L = [{ n: ["Riga FC", "Riga"], u: "https://a.espncdn.com/i/teamlogos/soccer/500/19246.png" }];
  ok('crestMatch finds "Riga FC" by exact key (ESPN 19246.png)', crestMatch(L, "Riga FC") === "https://a.espncdn.com/i/teamlogos/soccer/500/19246.png", JSON.stringify(crestMatch(L, "Riga FC")));
  ok('crestMatch finds "Riga" via the list short name (same entry)', crestMatch(L, "Riga") === "https://a.espncdn.com/i/teamlogos/soccer/500/19246.png", JSON.stringify(crestMatch(L, "Riga")));
}

console.log("== 5. end-round row for id 19246 (REGRESSION pin — spec premise corrected) ==");
// CORRECTION to FIX-SPECS-2026-12-10 §2 ("T2_NAMES has no id-19246 entry"): the
// live main blob DOES carry T2_NAMES "19246": "ريغا" (worker.js L14972), so the
// end-round row resolves on OLD code too — this section is a REGRESSION pin,
// not a fail-old test. The live gap this PR closes is the caption/dedupe path
// (§2), not the end-round row. The pin proves the dict entry does not disturb
// the T2 path and that the row stays deterministic (zero fetches either way).
{
  let fetchCalls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (...a) => { fetchCalls++; return realFetch(...a); };
  const store = new Map();
  const env = { STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } } };
  const m = await endroundArNames(env, [{ id: 19246, en: "Riga FC" }]);
  ok('endroundArNames id 19246 "Riga FC" === "ريغا"', m.get("Riga FC") === "ريغا", JSON.stringify(m.get("Riga FC")));
  ok("end-round row is deterministic: zero fetches", fetchCalls === 0, "calls=" + fetchCalls);
  globalThis.fetch = realFetch;
}

console.log("== 6. full-slate koGatePass re-run: 44 ties, 8 PASS / 36 dark (unchanged) ==");
{
  const T = (lg, h, a) => ({ lg, h, a, gate: koGatePass({ home: h, away: a, lgName: lg }, lg) });
  const slate = [
    ...["Anderlecht|TSG Hoffenheim", "Ararat-Armenia|NEC Nijmegen", "AZ Alkmaar|SK Sturm Graz", "Hapoel Be'er|Juventus", "Jagiellonia Bialystok|Crystal Palace", "Marseille|Celta Vigo", "NK Celje|Olympiacos", "Omonia Nicosia|Celtic", "Stade Rennais|Dinamo Zagreb", "AC Milan|Sunderland", "AFC Bournemouth|Viktoria Plzen", "Bayer Leverkusen|Besiktas", "Benfica|OFI Crete", "Lech Poznan|Ferencvaros", "Levski Sofia|Lillestrom", "Lyon|Union St.-Gilloise", "RB Salzburg|Sparta Prague", "Real Sociedad|Torreense"].map((s) => { const [h, a] = s.split("|"); return T("UEFA Europa League", h, a); }),
    ...["Kairat Almaty|Universitatea Craiova", "F.C. København|FC Lugano", "Getafe|Inter D'Escaldes", "Iberia 1999|Red Star Belgrade", "KuPS Kuopio|CSKA Sofia", "Lincoln Red Imps|FC Midtjylland", "Riga FC|Atalanta", "SC Freiburg|Panathinaikos", "SK Brann|Braga", "Trabzonspor|Jablonec", "AGF|FC Twente", "Brighton & Hove Albion|AS Monaco", "Egnatia|Kauno Zalgiris", "FC Thun|KAA Gent", "Hajduk Split|FC Nordsjælland", "Heart of Midlothian|Borac Banja Luka", "Mjällby AIF|Pafos", "Sint-Truidense|Ajax Amsterdam"].map((s) => { const [h, a] = s.split("|"); return T("UEFA Conference League", h, a); }),
    ...["Abha|Al Riyadh", "Al Faisaly|Al Khaleej", "Al Diriyah|Al Fayha"].map((s) => { const [h, a] = s.split("|"); return T("Saudi Pro League", h, a); }),
    ...["Asyut Petroleum|ZED FC", "Petrojet|Pyramids", "Abu Qir Semad|Smouha", "Ghazl El Mahalla|Al Ahly"].map((s) => { const [h, a] = s.split("|"); return T("Egyptian Premier League", h, a); }),
    T("Algerian Ligue 1", "MC Alger", "ES Sétif"),
  ];
  const passN = slate.filter((r) => r.gate === "").length;
  ok("slate is 44 ties", slate.length === 44, "got " + slate.length);
  ok("WOULD-POST is 8", passN === 8, "got " + passN);
  ok("DARK is 36", slate.length - passN === 36, "got " + (slate.length - passN));
  const gateOf = (h) => slate.find((r) => r.h === h).gate;
  ok('Omonia Nicosia–Celtic gate is "" (PASS)', gateOf("Omonia Nicosia") === "", JSON.stringify(gateOf("Omonia Nicosia")));
  ok('Riga FC–Atalanta gate is "" (PASS)', gateOf("Riga FC") === "", JSON.stringify(gateOf("Riga FC")));
  ok("Hapoel Be'er–Juventus gate is \"banned\"", gateOf("Hapoel Be'er") === "banned", JSON.stringify(gateOf("Hapoel Be'er")));
  ok("Asyut Petroleum–ZED FC gate is \"egypt\"", gateOf("Asyut Petroleum") === "egypt", JSON.stringify(gateOf("Asyut Petroleum")));
  ok("Abha–Al Riyadh gate is \"saudi\"", gateOf("Abha") === "saudi", JSON.stringify(gateOf("Abha")));
  ok('MC Alger–ES Sétif gate is "" (PASS)', gateOf("MC Alger") === "", JSON.stringify(gateOf("MC Alger")));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
