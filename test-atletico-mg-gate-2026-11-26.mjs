// test-atletico-mg-gate-2026-11-26.mjs — owner order 2026-11-26 00:58 CET (Momo:
// "نعم، صلحوه دوك" — fix it NOW): FotMob spells the club "Atlético-MG" but the
// gate lists only "Atlético Mineiro" — teamKey("Atlético-MG") = "atletico mg"
// never equalled "atletico mineiro", so EVERY Atlético-MG match was gated
// "brazil" (KO/goals/HT/FT) although both clubs are in BRA_BIG8. Guard log:
// ×5 ko_skip "brazil" 23:07–23:24Z + gate_drop 23:06:35Z, Atlético-MG vs
// Corinthians, Série A round 36, 0–0 at HT. Fix: explicit-listing precedent
// (São Paulo/Sao Paulo, Grêmio/Gremio) — add "Atlético-MG" + "Atletico-MG" to
// BRA_BIG8 and BIG, and to TEAMS_EXTRA so tr() renders أتلتيكو مينيرو at post
// time instead of a {{T:...}} placeholder. "mg" NOT added to NM_DROP (needs a
// no-collision proof: América-MG → "america").
import { teamKey, isBraBig, bigTeam, koGatePass, braImportantMatch, tr, toArabic } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };
const BRA = "brasil.goalbot.dev";
const L = "Brazilian Serie A";
const MG = "Atlético-MG", MG2 = "Atletico-MG", MIN = "Atlético Mineiro", COR = "Corinthians";

// ---- teamKey / isBraBig: the MG spelling resolves now ----
ok("teamKey atletico-mg", teamKey(MG).k === "atletico mg");
ok("isBraBig Atlético-MG", isBraBig(MG) === true);
ok("isBraBig Atletico-MG (no accent)", isBraBig(MG2) === true);
ok("isBraBig Atlético Mineiro still true", isBraBig(MIN) === true);
ok("bigTeam Atlético-MG", bigTeam(MG) === true);
ok("bigTeam Atletico-MG", bigTeam(MG2) === true);

// ---- tr(): Arabic name renders at post time (no {{T:}} placeholder) ----
ok("tr Atlético-MG", tr(MG) === "أتلتيكو مينيرو", "got: " + tr(MG));
ok("tr Atletico-MG", tr(MG2) === "أتلتيكو مينيرو", "got: " + tr(MG2));

// ---- koGatePass (kickoffTick + mustCover gate): the live tie passes ----
ok("ko Atlético-MG vs Corinthians passes", koGatePass({ home: MG, away: COR }, L) === "");
ok("ko Atletico-MG vs Corinthians passes", koGatePass({ home: MG2, away: COR }, L) === "");
ok("ko Atlético Mineiro vs Corinthians passes", koGatePass({ home: MIN, away: COR }, L) === "");

// ---- braImportantMatch (feed gate): goal path veto is the same call ----
ok("feed Atlético-MG vs Corinthians passes", braImportantMatch(MG, COR, L, BRA) === true);
ok("feed Corinthians vs Atlético-MG passes", braImportantMatch(COR, MG, L, BRA) === true);

// ---- toArabic (feed path, FT form — no scorer, hermetic): the live tie posts ----
const ft0 = "🏁 FULLTIME — Atlético-MG 1–0 Corinthians. Serie A";
const arFt0 = await toArabic(ft0, BRA);
ok("Atlético-MG FT posts (feed)", arFt0 !== null && arFt0.includes("أتلتيكو مينيرو") && arFt0.includes("كورينثيانز"), "got: " + (arFt0 || "null").slice(0, 120));

// ---- both-big rule unchanged: a non-big club still blocks (Mirassol is the
// non-big example now — Bahia joined BRA_BIG8 2026-12-04) ----
ok("ko Atlético-MG vs Mirassol blocked", koGatePass({ home: MG, away: "Mirassol" }, L) === "brazil");
ok("ko Flamengo vs Mirassol blocked", koGatePass({ home: "Flamengo", away: "Mirassol" }, L) === "brazil");
ok("feed Atlético-MG vs Mirassol blocked", braImportantMatch(MG, "Mirassol", L, BRA) === false);
const ft1 = "🏁 FULLTIME — Atlético-MG 1–0 Mirassol. Serie A";
ok("Atlético-MG vs Mirassol FT stays blocked", (await toArabic(ft1, BRA)) === null);

// ---- Argentina untouched: Boca–Belgrano still blocked ----
ok("ko Boca-Belgrano still blocked", koGatePass({ home: "Boca Juniors", away: "Belgrano" }, "Argentine Liga Profesional de Fútbol") === "argentina");

console.log(`atletico-mg-gate: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
