// test-preflight-2026-12-10-dict-omonia.mjs — pre-flight dict fix, Thu 10 Dec 2026.
// LOW-5 (FIX-SPECS-2026-12-10 §1): the ESPN spelling "Omonia Nicosia" has no
// TEAMS_EXTRA entry, so teamLookup returns null and a KO/goal/FT caption on the
// Omonia–Celtic tie (UEL MD6, 18:45 CET, WOULD POST on resume via Celtic BIG)
// would hit the pre-publish guard ({{[TP]: -> unresolved-placeholder) and hold
// the post entirely — no post at all, not a wrong name. Same class as LOW-4
// (Internazionale), filed and fixed the same day.
// Arabic grounding: arwiki "أومونيا نيقوسيا" exists, pageid 1369920, en langlink
// "AC Omonia" (coordinator re-verified live). Dict value is the full arwiki
// title (no "نادي" prefix to drop).
// No-collision (spec): key "omonia nicosia" is unclaimed in TEAMS_N.
// Run: node test-preflight-2026-12-10-dict-omonia.mjs (no fetch except the
// stubbed-404 resolveNames path; no STATE)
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

console.log("== 1. source pins: the entry + the pin update ==");
ok('source: "Omonia Nicosia":"أومونيا نيقوسيا" in TEAMS_EXTRA', src.includes('"Omonia Nicosia":"أومونيا نيقوسيا"'));
ok("TEAMS_EXTRA literal has 495 keys (494 + 1)", Object.keys(literal).length === 495, "got " + Object.keys(literal).length);
{
  const pin = readFileSync("./test-fix-everything-slice14-wg04-f03.mjs", "utf8");
  ok("pin file updated to 495", pin.includes("Object.keys(extra).length === 495"), "");
}

console.log("== 2. fail-old / pass-new: the ESPN spelling resolves ==");
ok('teamLookup("Omonia Nicosia") === "أومونيا نيقوسيا"', teamLookup("Omonia Nicosia") === "أومونيا نيقوسيا", JSON.stringify(teamLookup("Omonia Nicosia")));
ok('teamCanon("Omonia Nicosia") === "أومونيا نيقوسيا"', teamCanon("Omonia Nicosia") === "أومونيا نيقوسيا", JSON.stringify(teamCanon("Omonia Nicosia")));
ok('teamKey("Omonia Nicosia").k === "omonia nicosia"', teamKey("Omonia Nicosia").k === "omonia nicosia", JSON.stringify(teamKey("Omonia Nicosia")));
{
  const k = koSharedKey("Omonia Nicosia", "Celtic", "20261210");
  ok("koSharedKey carries the Arabic pair (old code: Latin key)", k.includes("أومونيا نيقوسيا") && k.includes("سلتيك") && !k.includes("omonia nicosia"), k);
  ok("koSharedKey is symmetric across spellings", koSharedKey("Celtic", "Omonia Nicosia", "20261210") === k, koSharedKey("Celtic", "Omonia Nicosia", "20261210"));
}

console.log("== 3. no-collision audit over the full name pool (mirrors 2026-12-04 §2) ==");
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  ok("no-collision audit: ZERO collisions over the whole pool", collisions.length === 0, JSON.stringify(collisions.map(([k]) => k)));
  ok('"omonia nicosia" maps to exactly one Arabic value (أومونيا نيقوسيا)', groups.get("omonia nicosia")?.size === 1 && groups.get("omonia nicosia").has("أومونيا نيقوسيا"), JSON.stringify([...(groups.get("omonia nicosia") || [])]));
  ok('teamLookup("Celtic") still === "سلتيك" (other side untouched)', teamLookup("Celtic") === "سلتيك", JSON.stringify(teamLookup("Celtic")));
}

console.log("== 4. crest arm: regression pins (ESPN 617.png resolves by teamKey) ==");
// NOTE (honest scope, cf. 2026-12-04 §4 correction): the exact arm hits even on
// old code, because the ESPN list entry carries displayName "Omonia Nicosia" —
// teamKey("Omonia Nicosia") == the entry's own key. The live risk this fix
// removes is the Arabic + dedupe split (§2) and the end-round row (§5), not the
// ESPN crest. The Arabic bridge has no second Omonia spelling to unify in this
// PR (teamLookup("AC Omonia") and teamLookup("Omonia") are still null — the
// FotMob spelling has no dict entry, out of scope per the spec, which adds only
// the ESPN spelling); the assertions here are regression pins.
{
  const L = [{ n: ["Omonia Nicosia", "Omonia"], u: "https://a.espncdn.com/i/teamlogos/soccer/500/617.png" }];
  ok('crestMatch finds "Omonia Nicosia" by exact key (ESPN 617.png)', crestMatch(L, "Omonia Nicosia") === "https://a.espncdn.com/i/teamlogos/soccer/500/617.png", JSON.stringify(crestMatch(L, "Omonia Nicosia")));
  ok('crestMatch finds "Omonia" via the list short name (same entry)', crestMatch(L, "Omonia") === "https://a.espncdn.com/i/teamlogos/soccer/500/617.png", JSON.stringify(crestMatch(L, "Omonia")));
  const fotmobOnly = [{ n: ["AC Omonia"], u: "https://images.fotmob.com/image_resources/logo/teamlogo/617.png" }];
  ok('crestMatch("AC Omonia") resolves via BL-04D teamSame (FotMob spelling, E7 PR-1)', crestMatch(fotmobOnly, "Omonia Nicosia") === "https://images.fotmob.com/image_resources/logo/teamlogo/617.png", JSON.stringify(crestMatch(fotmobOnly, "Omonia Nicosia")));
}

console.log("== 5. end-round row for id 617 (REGRESSION pin — spec premise corrected) ==");
// CORRECTION to FIX-SPECS-2026-12-10 §1 ("T2_NAMES has no id-617 entry"): the
// live main blob DOES carry T2_NAMES "617": "أومونيا نيقوسيا" (worker.js
// L14972), so the end-round row resolves on OLD code too — this section is a
// REGRESSION pin, not a fail-old test. The live gap this PR closes is the
// caption/dedupe path (§2), not the end-round row. The pin proves the dict
// entry does not disturb the T2 path and that the row stays deterministic
// (zero fetches on old and new code alike).
{
  let fetchCalls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (...a) => { fetchCalls++; return realFetch(...a); };
  const store = new Map();
  const env = { STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } } };
  const m = await endroundArNames(env, [{ id: 617, en: "Omonia Nicosia" }]);
  ok('endroundArNames id 617 "Omonia Nicosia" === "أومونيا نيقوسيا"', m.get("Omonia Nicosia") === "أومونيا نيقوسيا", JSON.stringify(m.get("Omonia Nicosia")));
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
