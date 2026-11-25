// test-argentina.mjs — owner rule 2026-11-20 (Momo): Argentina Primera División
// — only high-viewership matches: BOTH teams must be big (league AND cup v1);
// one-big posts NOTHING (goals AND FTs). Super cups are one-match finals: always.
// No feed actor exists (ESPN + FotMob only). FotMob name is "Liga Profesional"
// (round suffixes vary); "Primera División" is CHILE on FotMob — never match it.
import { toArabic, koGatePass, teamLookup } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };
const M = "mustcover"; // must-cover actor: ESPN display name in the league slot
const L = "Argentine Liga Profesional de Fútbol"; // ESPN display name (LG_EN)
const FM = "Liga Profesional - Clausura - 8th Finals"; // live FotMob name 20 Nov 2026

// ---- POST: both-big goals + FTs ----
let ar = toArabic("GOAL! 32' — P. Díaz scores for River Plate. River Plate 1–0 Boca Juniors. Argentine Liga Profesional de Fútbol", M, false, null);
ok("superclasico goal posts", !!ar && ar.includes("ريفر بليت") && ar.includes("بوكا جونيورز") && ar.includes("الدوري الأرجنتيني"), ar);
ar = toArabic("GOAL! 58' — A. Martínez scores for Boca Juniors. Boca Juniors 2–1 Racing Club. Liga Profesional - Clausura - 8th Finals", M, false, null);
ok("fotmob league name posts", !!ar && ar.includes("بوكا جونيورز") && ar.includes("راسينغ كلوب") && ar.includes("الدوري الأرجنتيني"), ar);
ar = toArabic("GOAL! 44' — J. Correa scores for Independiente. Independiente 1–0 Racing Club. Argentine Liga Profesional de Fútbol", M, false, null);
ok("avellaneda derby goal posts", !!ar && ar.includes("إنديبندينتي") && ar.includes("راسينغ كلوب"), ar);
ar = toArabic("GOAL! 71' — T. Belmonte scores for San Lorenzo. San Lorenzo 1–0 Estudiantes de La Plata. Argentine Liga Profesional de Fútbol", M, false, null);
ok("san lorenzo-estudiantes goal posts", !!ar && ar.includes("سان لورينزو") && ar.includes("إستوديانتس"), ar);
ar = toArabic("🏁 FULLTIME — Boca Juniors 2–1 River Plate. Argentine Liga Profesional de Fútbol", M, true, null);
ok("both-big FT posts", !!ar && ar.includes("بوكا جونيورز") && ar.includes("ريفر بليت"), ar);
ar = toArabic("🏁 FULLTIME — San Lorenzo 0–0 Racing Club. Argentine Liga Profesional de Fútbol", M, true, null);
ok("both-big FT draw posts", !!ar, ar);
ar = toArabic("GOAL! 21' — C. Palacios scores for Boca Juniors. Boca Juniors 1–0 Club Atlético River Plate. Argentine Liga Profesional de Fútbol", M, false, null);
ok("full-name variants post", !!ar && ar.includes("بوكا جونيورز") && ar.includes("ريفر بليت"), ar);

// ---- POST: super cup (one-match final, always) + Copa Argentina both-big ----
// NOTE (Algeria precedent): "always" is proven for FTs — a 0-big super-cup GOAL is still
// blocked by the pre-existing small-match gate (same latent limit as the Algeria gate).
ar = toArabic("GOAL! 15' — M. Borja scores for River Plate. River Plate 1–0 Boca Juniors. Supercopa Argentina", M, false, null);
ok("supercopa argentina both-big goal posts", !!ar, ar);
ar = toArabic("🏁 FULLTIME — Vélez Sarsfield 1–0 Talleres. Supercopa Argentina", M, true, null);
ok("supercopa argentina small-club FT posts", !!ar && ar.startsWith("🏁"), ar);
ar = toArabic("GOAL! 63' — L. González scores for Boca Juniors. Boca Juniors 1–0 River Plate. Copa Argentina", M, false, null);
ok("copa argentina both-big posts", !!ar && ar.includes("كأس الأرجنتين"), ar);

// ---- BLOCK: one-big goals AND FTs ----
ar = toArabic("GOAL! 12' — E. Cavani scores for Boca Juniors. Boca Juniors 1–0 Belgrano. Argentine Liga Profesional de Fútbol", M, false, null);
ok("one-big goal blocked (boca-belgrano)", ar === null, ar);
ar = toArabic("GOAL! 27' — M. Borja scores for River Plate. River Plate 1–0 Vélez Sarsfield. Argentine Liga Profesional de Fútbol", M, false, null);
ok("one-big goal blocked (river-velez)", ar === null, ar);
ar = toArabic("🏁 FULLTIME — Belgrano 0–1 River Plate. Argentine Liga Profesional de Fútbol", M, true, null);
ok("one-big FT blocked (belgrano-river)", ar === null, ar);
ar = toArabic("GOAL! 50' — J. Ávalos scores for Independiente. Independiente 1–0 Argentinos Juniors. Liga Profesional - Clausura - 8th Finals", M, false, null);
ok("one-big fotmob goal POSTS in a playoff tie (2026-11-26 rule — was blocked before)", ar !== null, ar);

// ---- BLOCK: 0-big matches (live negative control: Vélez–Belgrano, 20 Nov) ----
ar = toArabic("🏁 FULLTIME — Vélez Sarsfield 1–1 Belgrano. Liga Profesional - Clausura - 8th Finals", M, true, null);
ok("0-big FT blocked (velez-belgrano, live control)", ar === null, ar);
ar = toArabic("GOAL! 33' — M. Pellegrino scores for Vélez Sarsfield. Vélez Sarsfield 1–0 Belgrano. Liga Profesional - Clausura - 8th Finals", M, false, null);
ok("0-big goal blocked (velez-belgrano)", ar === null, ar);
ar = toArabic("🏁 FULLTIME — Talleres 2–0 Platense. Argentine Liga Profesional de Fútbol", M, true, null);
ok("one-big FT blocked (talleres-platense, talleres big, platense not)", ar === null, ar);
ar = toArabic("🏁 FULLTIME — Argentinos Juniors 1–1 Huracán. Argentine Liga Profesional de Fútbol", M, true, null);
ok("0-big FT blocked (argentinos-huracan)", ar === null, ar);
ar = toArabic("GOAL! 19' — A. Moreyra scores for Unión. Unión 1–0 Lanús. Argentine Liga Profesional de Fútbol", M, false, null);
ok("0-big goal blocked (union-lanus)", ar === null, ar);

// ---- BLOCK: lookalike guards (must NOT be mistaken for big clubs) ----
ar = toArabic("GOAL! 40' — J. Fernández scores for Estudiantes (RC). Estudiantes (RC) 1–0 River Plate. Argentine Liga Profesional de Fútbol", M, false, null);
ok("estudiantes RC is not big (vs river blocked)", ar === null, ar);
ar = toArabic("GOAL! 55' — L. Sequeira scores for Independiente Rivadavia. Independiente Rivadavia 1–0 River Plate. Argentine Liga Profesional de Fútbol", M, false, null);
ok("independiente rivadavia is not big (vs river blocked)", ar === null, ar);
ar = toArabic("🏁 FULLTIME — Independiente Rivadavia 0–0 Barracas Central. Argentine Liga Profesional de Fútbol", M, true, null);
ok("rivadavia-barracas FT blocked", ar === null, ar);
ar = toArabic("GOAL! 48' — M. Merentiel scores for Boca Juniors. Boca Juniors 1–0 Belgrano. Copa Argentina", M, false, null);
ok("copa argentina one-big blocked", ar === null, ar);

// ---- Chile trap: "Primera División" is Chile — never the Argentine label ----
ar = toArabic("GOAL! 30' — M. Borja scores for River Plate. River Plate 1–0 Boca Juniors. Primera División", M, false, null);
ok("chile primera division not labelled argentine", !!ar && !ar.includes("الدوري الأرجنتيني"), ar);

// ---- DIV2: Primera Nacional (Argentine 2nd division) blocked ----
ar = toArabic("GOAL! 22' — F. González scores for Atlanta. Atlanta 1–0 San Martín (T). Primera Nacional", M, false, null);
ok("primera nacional (div2) blocked", ar === null, ar);

// ---- Kickoff gate (koGatePass takes an event object + league name) ----
ok("koGatePass both-big passes", koGatePass({ home: "River Plate", away: "Boca Juniors" }, "Argentine Liga Profesional de Fútbol") === "");
ok("koGatePass one-big blocked", koGatePass({ home: "Boca Juniors", away: "Belgrano" }, "Argentine Liga Profesional de Fútbol") === "argentina");
ok("koGatePass italy control passes", koGatePass({ home: "Inter", away: "Lecce" }, "Italian Serie A") === "");

// ---- Name lookups ----
ok("teamLookup river", teamLookup("River Plate") === "ريفر بليت", teamLookup("River Plate"));
ok("teamLookup boca", teamLookup("Boca Juniors") === "بوكا جونيورز", teamLookup("Boca Juniors"));
ok("teamLookup estudiantes RC guard", teamLookup("Estudiantes (RC)") === "إستوديانتس ريو كوارتو", teamLookup("Estudiantes (RC)"));
ok("teamLookup rivadavia guard", teamLookup("Independiente Rivadavia") === "إنديبندينتي ريفادافيا", teamLookup("Independiente Rivadavia"));

console.log(`argentina: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
