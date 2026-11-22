// S4 Section E fixes — 2026-11-22 (chat audit, stream s4)
// E25 Xavi dict entries · E23 grouped Arab ranking caption · E13 Shapeless
// fallback connection id (live SHAPELESS_CONN value). Run: node test-s4-fixes-2026-11-22.mjs
import { playerLookup, pl, translitName, rankingCaption, rankingCardUrl, shapelessPost } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, got) => {
  if (cond) { pass++; console.log("PASS —", name); }
  else { fail++; console.log("FAIL —", name, "got:", JSON.stringify(got)); }
};

// ---------- E25: Xavi (O-83) ----------
// Bare transliteration renders Xavi as "كسافي" (x -> كس); the Arabic press
// spelling is تشافي. The dict must win over the transliteration fallback.
check("E25a playerLookup('Xavi') === تشافي", playerLookup("Xavi") === "تشافي", playerLookup("Xavi"));
check("E25b playerLookup('Xavi Hernández') === تشافي هيرنانديز", playerLookup("Xavi Hernández") === "تشافي هيرنانديز", playerLookup("Xavi Hernández"));
check("E25c playerLookup('Xavi Hernandez') (no accent) resolves too", playerLookup("Xavi Hernandez") === "تشافي هيرنانديز", playerLookup("Xavi Hernandez"));
check("E25d pl('Xavi') renders تشافي in captions", pl("Xavi") === "تشافي", pl("Xavi"));
check("E25e translitName('Xavi') is still the wrong كسافي — dict must cover it", translitName("Xavi") === "كسافي", translitName("Xavi"));
check("E25f neighbours unchanged: Xavi Simons / Xavi Espart", playerLookup("Xavi Simons") === "تشافي سيمونز" && playerLookup("Xavi Espart") === "تشافي إسبارت", [playerLookup("Xavi Simons"), playerLookup("Xavi Espart")]);

// ---------- E23: grouped Arab ranking caption ----------
// Synthetic release: world top 20 + 6 Arab teams at various ranks.
const rows = [
  { team: "Spain", rank: 1, move: 0, pts: 1877.18 }, { team: "Argentina", rank: 2, move: 0, pts: 1873.33 },
  { team: "France", rank: 3, move: 1, pts: 1870.0 }, { team: "England", rank: 4, move: -1, pts: 1840.0 },
  { team: "Morocco", rank: 5, move: 2, pts: 1830.0 }, { team: "Brazil", rank: 6, move: 0, pts: 1820.0 },
  { team: "Portugal", rank: 7, move: 0, pts: 1810.0 }, { team: "Belgium", rank: 8, move: 0, pts: 1800.0 },
  { team: "Netherlands", rank: 9, move: 0, pts: 1790.0 }, { team: "Colombia", rank: 10, move: 0, pts: 1780.0 },
  { team: "Egypt", rank: 26, move: 1, pts: 1650.5 }, { team: "Algeria", rank: 32, move: -1, pts: 1600.25 },
  { team: "Qatar", rank: 51, move: 3, pts: 1500.0 }, { team: "Saudi Arabia", rank: 54, move: 0, pts: 1490.0 },
  { team: "Iraq", rank: 62, move: -2, pts: 1450.0 }, { team: "Tunisia", rank: 64, move: 0, pts: 1440.0 },
];
const d = { rows, updated: { iso: "2026-11-18", ar: "18 نوفمبر 2026" }, next: { iso: "2026-12-19", ar: "19 ديسمبر 2026" }, alg: rows.find((r) => r.team === "Algeria") };
const cap = rankingCaption(d);
const arabLines = cap.split("\n").filter((l) => l.includes("المركز الـ") && /🇲🇦|🇪🇬|🇩🇿|🇶🇦|🇸🇦|🇮🇶|🇹🇳/.test(l));
check("E23a caption has the grouped Arab block header", cap.includes("📋 المنتخبات العربية:"), cap.split("\n").slice(0, 12));
check("E23b grouped block names all 6 Arab teams with flag + rank", arabLines.length >= 6, arabLines);
check("E23c Morocco line carries rank 5 + points", cap.includes("المغرب — المركز الـ5 (1830.00 نقطة)"), arabLines);
check("E23d Algeria line carries rank 32", cap.includes("الجزائر — المركز الـ32 (1600.25 نقطة)"), arabLines);
check("E23e still ONE post: single caption, no second-post marker", !cap.includes("\n\n---"), cap.length);
check("E23f card still builds (world Top 10 + Arab Top 10 pills)", typeof rankingCardUrl(rows, d.updated) === "string" && rankingCardUrl(rows, d.updated).includes("kahwa_ranking_combined3"), rankingCardUrl(rows, d.updated).slice(0, 80));

// ---------- E13: Shapeless fallback connection id ----------
// With no SHAPELESS_CONN env var, shapelessPost must address the LIVE
// connection (156f60a5…), not the stale 1bdd42a2… default. Mock fetch:
// capture the POST body, answer published.
const seen = [];
const store = new Map();
const env = {
  SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "10",
  STATE: { async get(k) { return store.get(k) ?? null; }, async put(k, v) { store.set(k, v); } },
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  seen.push({ url: String(url), body: init?.body ? String(init.body) : "" });
  return { ok: true, status: 200, headers: { get: () => "application/json" },
    json: async () => ({ id: "test-post-id", status: "published" }),
    arrayBuffer: async () => new ArrayBuffer(8) };
};
let res = null;
try { res = await shapelessPost(env, "اختبار اتصال Shapeless", "", "", "post"); }
finally { globalThis.fetch = realFetch; }
const postCall = seen.find((c) => c.url.endsWith("/posts"));
check("E13a shapelessPost returns ok with mocked API", res && res.ok === true, res);
check("E13b POST uses live connection id 156f60a5 (not stale 1bdd42a2)", !!postCall && postCall.body.includes("156f60a5-0199-483a-9dba-3d399b14c51d") && !postCall.body.includes("1bdd42a2"), postCall?.body);

console.log(`\ns4-fixes: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
