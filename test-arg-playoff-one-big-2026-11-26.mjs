// test-arg-playoff-one-big-2026-11-26.mjs — owner order 2026-11-26 00:33 CET (Momo:
// "غطيو المباراة كاملة" — cover Boca Juniors vs Independiente Rivadavia FULLY):
// a Clausura/Apertura PLAYOFF (knockout) tie passes on ONE big team.
// The regular season keeps both-big: Boca–Belgrano (regular) stays blocked,
// River–Boca (both-big) stays passing. Cup rules untouched (final always,
// other cup rounds both-big).
import { toArabic, koGatePass, argImportantMatch, isArgPlayoffRound } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };
const M = "mustcover";
const L = "Argentine Liga Profesional de Fútbol"; // ESPN display name (LG_EN)
const PO = "Liga Profesional - Clausura - 8th Finals"; // live FotMob name, 26 Nov 2026
const BOCA = "Boca Juniors", RIV = "Independiente Rivadavia", BEL = "Belgrano";

// ---- isArgPlayoffRound: round detection ----
ok("playoff 8th-finals", isArgPlayoffRound("Liga Profesional - Clausura - 8th Finals") === true);
ok("playoff quarter-finals", isArgPlayoffRound("Clausura - Quarter-finals") === true);
ok("playoff semi-finals", isArgPlayoffRound("Clausura - Semi-finals") === true);
ok("playoff final", isArgPlayoffRound("Clausura - Final") === true);
ok("playoff lowercase det form", isArgPlayoffRound("clausura - 8th finals") === true);
ok("regular bare league not playoff", isArgPlayoffRound("Liga Profesional") === false);
ok("regular clausura not playoff", isArgPlayoffRound("Liga Profesional - Clausura") === false);
ok("espn display name not playoff", isArgPlayoffRound(L) === false);
ok("empty/null not playoff", isArgPlayoffRound("") === false && isArgPlayoffRound(null) === false);

// ---- argImportantMatch (feed gate): the Boca–Rivadavia tie ----
ok("boca-rivadavia playoff passes (league string)", argImportantMatch(BOCA, RIV, PO, "feed") === true);
ok("boca-rivadavia playoff passes (mustCover opts)", argImportantMatch(BOCA, RIV, L, M, { isPlayoff: true }) === true);
ok("boca-rivadavia no signal stays blocked", argImportantMatch(BOCA, RIV, L, M) === false);
ok("boca-belgrano regular stays blocked", argImportantMatch(BOCA, BEL, "Liga Profesional", "feed") === false);
ok("boca-belgrano clausura regular stays blocked", argImportantMatch(BOCA, BEL, "Liga Profesional - Clausura", "feed") === false);
ok("boca-belgrano playoff passes (one-big)", argImportantMatch(BOCA, BEL, PO, "feed") === true);
ok("river-boca regular passes (both-big)", argImportantMatch("River Plate", BOCA, "Liga Profesional", "feed") === true);
ok("river-boca espn name passes", argImportantMatch("River Plate", BOCA, L, M) === true);

// ---- koGatePass (kickoffTick + mustCover gate) ----
ok("ko boca-rivadavia playoff stage passes", koGatePass({ home: BOCA, away: RIV, stage: "Clausura - 8th Finals" }, L) === "");
ok("ko boca-rivadavia isPlayoff on ev passes", koGatePass({ home: BOCA, away: RIV, isPlayoff: true }, L) === "");
ok("ko boca-belgrano regular blocked", koGatePass({ home: BOCA, away: BEL }, L) === "argentina");
ok("ko boca-belgrano playoff stage passes", koGatePass({ home: BOCA, away: BEL, stage: "Clausura - 8th Finals" }, L) === "");
ok("ko river-boca passes", koGatePass({ home: "River Plate", away: BOCA }, L) === "");
ok("ko two small regular blocked", koGatePass({ home: RIV, away: BEL }, L) === "argentina");
ok("ko two small playoff blocked", koGatePass({ home: RIV, away: BEL, stage: "Clausura - 8th Finals" }, L) === "argentina");

// ---- toArabic (feed path): goals + FT ----
let ar = toArabic("GOAL! 33' — M. Merentiel scores for Boca Juniors. Boca Juniors 1–0 Independiente Rivadavia. Liga Profesional - Clausura - 8th Finals", M, false, null);
ok("feed goal boca-rivadavia playoff posts", !!ar && ar.includes("بوكا جونيورز"), ar);
ar = toArabic("GOAL! 33' — M. Merentiel scores for Boca Juniors. Boca Juniors 1–0 Independiente Rivadavia. Argentine Liga Profesional de Fútbol", M, false, null);
ok("feed goal boca-rivadavia espn name stays blocked", ar === null, ar);
ar = toArabic("GOAL! 12' — E. Cavani scores for Boca Juniors. Boca Juniors 1–0 Belgrano. Argentine Liga Profesional de Fútbol", M, false, null);
ok("feed goal boca-belgrano regular stays blocked", ar === null, ar);
ar = toArabic("GOAL! 12' — E. Cavani scores for Boca Juniors. Boca Juniors 1–0 Belgrano. Liga Profesional - Clausura - 8th Finals", M, false, null);
ok("feed goal boca-belgrano playoff posts", !!ar && ar.includes("بوكا جونيورز"), ar);
ar = toArabic("🏁 FULLTIME — Boca Juniors 2–1 Independiente Rivadavia. Liga Profesional - Clausura - 8th Finals", M, false, null);
ok("feed ft boca-rivadavia playoff posts", !!ar && ar.includes("بوكا جونيورز"), ar);
ar = toArabic("GOAL! 32' — P. Díaz scores for River Plate. River Plate 1–0 Boca Juniors. Argentine Liga Profesional de Fútbol", M, false, null);
ok("superclasico goal still posts", !!ar && ar.includes("ريفر بليت"), ar);

console.log(`arg-playoff-one-big: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
