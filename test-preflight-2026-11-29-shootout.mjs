// test-preflight-2026-11-29-shootout.mjs — daily Sports pre-flight fix, Sun 29 Nov 2026.
// MEDIUM-1 (crest+gates audit §8): a shootout-decided Argentina QF tonight will
// again report a draw with no winner named. Live proof: last night's
// Vélez–Independiente FT post (Sports page object 122115341901518080,
// 2026-11-29T01:46:48Z) reads "ended in a draw 1–1" while Independiente won the
// shootout 3–1 (FotMob matchDetails 1000024632: header.status.reason
// {short:"Pen", long:"Pen 1 - 3", longKey:"afterpenalties", penalties:[1,3]},
// whoLostOnPenalties "Vélez Sarsfield"). Tonight at risk: Rosario
// Central–Barracas Central 21:00 CET and Boca Juniors–Gimnasia LP 00:30 CET Mon
// (QF ties go straight to pens on a draw). Root cause: the must-cover FT branch
// (the ONLY path for Argentina — no feed actor) built
// toArabic(raw, "mustcover", {isFinal, isPlayoff}) and NEVER passed opts.pens,
// while toArabic CAN render a shootout (L4997–5005) and the MANUAL path threads
// it (L9512: opts.pens = {p1, p2}). Open PR #135 (chunk-5 e1 playoff-structure,
// head 2d890a51, diff fetched 29 Nov) does NOT fix this — it touches only
// standings/playoff-structure (stLogGateSkip, fmArgLeague, stPlayoffParseLeague,
// stPlayoffData, fpReport); no toArabic/FULLTIME/mustcover change.
// Fix (minimal, this PR): pure helper fmShootout(det) reads
// det.header.status.reason.penalties = [home, away] and returns {p1, p2} or
// null; the must-cover FT branch passes ...(pens ? {pens} : {}) into toArabic.
// No pens in opts when there is no shootout, so a regular FT renders
// byte-identically (Instituto–River 0–1 pinned below). Stale-det caveat: on the
// postponed-late ESPN-override path the det may pre-date the shootout — then
// pens is null and the FT renders as before, never a guessed winner.
// Run: node test-preflight-2026-11-29-shootout.mjs (no live calls; the FotMob
// det fragments below are trimmed copies of the live 29 Nov matchDetails
// payloads for 1000024632 and 1000024638).
import { readFileSync } from "node:fs";
import * as W from "./worker.js";
const { toArabic } = W;
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Trimmed live FotMob matchDetails fragments (fetched 29 Nov 2026).
const VELEZ_DET = { header: { teams: [{ name: "Vélez Sarsfield", id: 10079, score: 1 }, { name: "Independiente", id: 10078, score: 1 }], status: { finished: true, scoreStr: "1 - 1", reason: { short: "Pen", shortKey: "penalties_short", long: "Pen 1 - 3", longKey: "afterpenalties", penalties: [1, 3] }, whoLostOnPenalties: "Vélez Sarsfield" } } };
const RIVER_DET = { header: { teams: [{ name: "Instituto", id: 10091, score: 0 }, { name: "River Plate", id: 10076, score: 1 }], status: { finished: true, scoreStr: "0 - 1", reason: { short: "FT", shortKey: "fulltime_short", long: "Full-Time", longKey: "finished" } } } };
const RAW_V = "🏁 FULLTIME. Vélez Sarsfield 1–1 Independiente. Liga Profesional - Clausura - Quarter-finals";
const RAW_R = "🏁 FULLTIME. Instituto 0–1 River Plate. Liga Profesional - Clausura - Quarter-finals";
// Exactly the opts construction the must-cover FT branch now uses.
const branchAr = (raw, det) => { const pens = typeof W.fmShootout === "function" ? W.fmShootout(det) : undefined; return toArabic(raw, "mustcover", { isFinal: false, isPlayoff: true, ...(pens ? { pens } : {}) }); };

console.log("== 1. fmShootout is exported and reads the FotMob shootout ==");
ok("fmShootout is exported (function)", typeof W.fmShootout === "function", typeof W.fmShootout);
ok('fmShootout(Vélez det) === {p1:1, p2:3} (home 1, away 3)', eq(typeof W.fmShootout === "function" ? W.fmShootout(VELEZ_DET) : undefined, { p1: 1, p2: 3 }), JSON.stringify(typeof W.fmShootout === "function" ? W.fmShootout(VELEZ_DET) : undefined));
ok("fmShootout(River det) === null (no penalties array)", (typeof W.fmShootout === "function" ? W.fmShootout(RIVER_DET) : "missing") === null, JSON.stringify(typeof W.fmShootout === "function" ? W.fmShootout(RIVER_DET) : "missing"));
ok("fmShootout(null) === null (never throws)", (typeof W.fmShootout === "function" ? W.fmShootout(null) : "missing") === null);
ok("fmShootout({}) === null (never throws)", (typeof W.fmShootout === "function" ? W.fmShootout({}) : "missing") === null);
ok("fmShootout(equal pens [2,2]) === null (undecided is not a winner)", eq(typeof W.fmShootout === "function" ? W.fmShootout({ header: { status: { reason: { penalties: [2, 2] } } } }) : "missing", null));
ok("fmShootout(non-numeric pens) === null", eq(typeof W.fmShootout === "function" ? W.fmShootout({ header: { status: { reason: { penalties: ["x", 3] } } } }) : "missing", null));
ok("fmShootout(away-wins [4,5]) === {p1:4, p2:5} (order preserved, home first)", eq(typeof W.fmShootout === "function" ? W.fmShootout({ header: { status: { reason: { penalties: [4, 5] } } } }) : "missing", { p1: 4, p2: 5 }));

console.log("== 2. the must-cover FT branch rendering: Vélez names the shootout winner ==");
{
  const ar = branchAr(RAW_V, VELEZ_DET);
  ok("branch FT Vélez is non-null", ar !== null);
  ok('branch FT Vélez headline names Independiente as the shootout winner ("بفوز إنديبندينتي")', !!ar && ar.includes("بفوز إنديبندينتي"), JSON.stringify(ar && ar.split("\n")[0]));
  ok('branch FT Vélez carries the shootout score 3–1 ("بركلات الترجيح 3–1")', !!ar && ar.includes("بركلات الترجيح 3–1"), JSON.stringify(ar && ar.split("\n")[0]));
  ok('branch FT Vélez keeps the 1–1 draw in the headline ("بعد التعادل 1–1")', !!ar && ar.includes("بعد التعادل 1–1"), JSON.stringify(ar && ar.split("\n")[0]));
  ok('branch FT Vélez does NOT say "ended in a draw" (the live-post bug)', !!ar && !ar.includes("بالتعادل بين"), JSON.stringify(ar && ar.split("\n")[0]));
  ok('branch FT Vélez score lines carry the shootout in parens ("(1)" / "(3)")', !!ar && ar.includes("(1)") && ar.includes("(3)"), JSON.stringify(ar && ar.split("\n").slice(2, 5).join(" | ")));
}

console.log("== 3. no regression: a regular FT renders byte-identically ==");
{
  const withBranch = branchAr(RAW_R, RIVER_DET);
  const plain = toArabic(RAW_R, "mustcover", { isFinal: false, isPlayoff: true });
  ok("branch FT River === plain toArabic FT River (byte-identical, no pens passed)", withBranch === plain, JSON.stringify(withBranch && withBranch.split("\n")[0]));
  ok('branch FT River still names River as the 0–1 winner', !!withBranch && withBranch.includes("بفوز ريفر بليت"), JSON.stringify(withBranch && withBranch.split("\n")[0]));
  const velezPlain = toArabic(RAW_V, "mustcover", { isFinal: false, isPlayoff: true });
  ok('plain toArabic Vélez (no pens) still says "draw" — the old branch behaviour, pinned as the bug', !!velezPlain && velezPlain.includes("بالتعادل بين"), JSON.stringify(velezPlain && velezPlain.split("\n")[0]));
}

console.log("== 4. source pins (the fix is in the file, not just in behaviour) ==");
ok("source: fmShootout helper defined", src.includes("function fmShootout(det)"));
ok("source: FT branch calls fmShootout(det)", src.includes("const pens = fmShootout(det);"));
ok("source: FT branch threads pens into toArabic opts", src.includes("...(pens ? { pens } : {})"));
ok("source: fmShootout exported", src.includes("fmScorersFrom, fmShootout") || src.includes("fmShootout,"));
ok("source: manual path still threads opts.pens (unchanged reference)", src.includes("opts.pens = { p1: +e.p1, p2: +e.p2 }"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
