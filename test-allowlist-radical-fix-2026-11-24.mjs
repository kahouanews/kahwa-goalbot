// test-allowlist-radical-fix-2026-11-24.mjs — audit table as CODE (Botafogo radical fix).
// Fails CI if: (a) any league-list member is missing from BIG (the invariant
// that would have caught Botafogo AND Qadsiah); (b) any audit-verified club
// (Cruzeiro, Fluminense, Rosario Central, Talleres, NEOM, the 9 POP clubs)
// is missing from its list; (c) a borderline/NO club is wrongly IN a list.
// Evidence as of 24 Nov 2026 — see ../goalbot-allowlist-radical-fix/audit-research.md.
// The 14 adds are PROPOSED (need Momo's approval); if he rejects one, delete
// its lines here AND its list entry together — never leave a test asserting a
// club Momo refused. Run: node test-allowlist-radical-fix-2026-11-24.mjs
import {
  toArabic, braImportantMatch, argImportantMatch, sauImportantMatch,
  egyImportantMatch, isBraBig, isArgBig, isSauBig, isEgyBig, isAlgBig7,
  bigTeam, popular, isPopTeam, koGatePass, parseScore, gateDropReason,
  logTickSkips, lineupKoWatch, guardFlush, koKey, koSharedKey,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const checkHas = (name, got, want) => {
  const ok = typeof got === "string" && got.includes(want);
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got && got.slice(0, 200)), "want substring", JSON.stringify(want)); }
};
const checkNull = (name, got) => check(name, got, null);
const BRA = "brasil.goalbot.dev", SA = "saudi-pro-league.goalbot.dev", M = "mustcover";

// ---------- (1) THE INVARIANT: every league-list member MUST be in BIG ----------
// A club in a league list but not in BIG makes bigTeam()/popular() disagree
// with the league gate (Botafogo Libertadores, Qadsiah AFC — both silently dead).
console.log("== invariant: league-list members are in BIG ==");
for (const n of ["Flamengo", "Corinthians", "Santos", "Palmeiras", "São Paulo", "Vasco da Gama", "Grêmio", "Atlético Mineiro", "Botafogo", "Cruzeiro", "Fluminense"]) check("big-bra-" + n, bigTeam(n), true);
for (const n of ["River Plate", "Boca Juniors", "Racing Club", "Independiente", "San Lorenzo", "Estudiantes de La Plata", "Rosario Central", "Talleres"]) check("big-arg-" + n, bigTeam(n), true);
for (const n of ["Al-Hilal Saudi FC", "Al-Nassr", "Al-Ittihad FC", "Al-Ahli Jeddah", "Al-Qadsiah", "NEOM"]) check("big-sau-" + n, bigTeam(n), true);
for (const n of ["Al Ahly", "Zamalek", "Pyramids"]) check("big-egy-" + n, bigTeam(n), true);
for (const n of ["MC Alger", "USM Alger", "CR Belouizdad", "JS Kabylie", "ES Setif", "CS Constantine", "MC Oran"]) check("big-alg-" + n, bigTeam(n), true);
for (const n of ["Aston Villa", "Sporting CP", "Porto", "PSV Eindhoven", "Feyenoord", "Galatasaray", "Club Brugge", "Real Betis", "RB Leipzig"]) check("big-pop-" + n, bigTeam(n), true);

// ---------- (2) Brazil: Cruzeiro + Fluminense ----------
console.log("== brazil adds ==");
check("bra-cruzeiro-big", isBraBig("Cruzeiro"), true);
check("bra-fluminense-big", isBraBig("Fluminense"), true);
check("bra-cruzeiro-flamengo", braImportantMatch("Cruzeiro", "Flamengo", "Brazilian Serie A", BRA), true);
check("bra-fluminense-palmeiras", braImportantMatch("Fluminense", "Palmeiras", "Brazilian Serie A", BRA), true);
check("bra-cruzeiro-mirassol-one-big", braImportantMatch("Cruzeiro", "Mirassol", "Brazilian Serie A", BRA), false);
check("bra-ko-cruzeiro-fluminense", koGatePass({ home: "Cruzeiro", away: "Fluminense" }, "Brazilian Serie A"), "");
check("bra-ko-botafogo-saopaulo-still-passes", koGatePass({ home: "Botafogo", away: "São Paulo" }, "Brazilian Serie A"), "");
// BAHIA (owner 2026-12-04, Momo: "إيه، زيدو" — finished 5th, 60 pts, beat Atlético-MG 2–1 in the finale)
check("bra-bahia-big", isBraBig("Bahia"), true);
check("bra-bahia-flamengo", braImportantMatch("Bahia", "Flamengo", "Brazilian Serie A", BRA), true);
check("bra-ko-bahia-atletico-mg", koGatePass({ home: "Bahia", away: "Atlético-MG" }, "Brazilian Serie A"), "");
check("bra-bahia-mirassol-one-big", braImportantMatch("Bahia", "Mirassol", "Brazilian Serie A", BRA), false);
checkHas("bra-goal-cruzeiro-posts", toArabic("GOAL! 28' — Gabriel scores for Cruzeiro. Cruzeiro 1–0 Flamengo. Brazilian Serie A", BRA), "⚽ هدف!");
checkHas("bra-ft-fluminense-posts", toArabic("🏁 FULLTIME — Fluminense 2–1 Palmeiras. Brazilian Serie A", BRA), "🏁");
checkNull("bra-goal-cruzeiro-mirassol-blocked", toArabic("GOAL! 28' — Gabriel scores for Cruzeiro. Cruzeiro 1–0 Mirassol. Brazilian Serie A", BRA));
// negative controls: borderline/NO stay out (Bahia left this list 2026-12-04 — added to BRA_BIG8)
check("bra-mirassol-not-big", isBraBig("Mirassol"), false);
check("bra-fortaleza-not-big", isBraBig("Fortaleza"), false);
check("bra-internacional-not-big", isBraBig("Internacional"), false);

// ---------- (3) Argentina: Rosario Central + Talleres ----------
console.log("== argentina adds ==");
check("arg-rosario-big", isArgBig("Rosario Central"), true);
check("arg-rosario-full-big", isArgBig("Club Atlético Rosario Central"), true);
check("arg-talleres-big", isArgBig("Talleres"), true);
check("arg-talleres-cordoba-big", isArgBig("Talleres de Córdoba"), true);
check("arg-rosario-boca", argImportantMatch("Rosario Central", "Boca Juniors", "Liga Profesional", M), true);
check("arg-talleres-river", argImportantMatch("Talleres", "River Plate", "Liga Profesional", M), true);
check("arg-rosario-platense-one-big", argImportantMatch("Rosario Central", "Platense", "Liga Profesional", M), false);
check("arg-ko-rosario-talleres", koGatePass({ home: "Rosario Central", away: "Talleres" }, "Argentine Liga Profesional de Fútbol"), "");
checkHas("arg-goal-rosario-posts", toArabic("GOAL! 33' — A. Di María scores for Rosario Central. Rosario Central 1–0 Boca Juniors. Argentine Liga Profesional de Fútbol", M), "⚽ هدف!");
checkNull("arg-goal-rosario-platense-blocked", toArabic("GOAL! 33' — A. Di María scores for Rosario Central. Rosario Central 1–0 Platense. Argentine Liga Profesional de Fútbol", M));
// negative controls
check("arg-velez-not-big", isArgBig("Vélez Sarsfield"), false);
check("arg-belgrano-not-big", isArgBig("Belgrano"), false);
check("arg-platense-not-big", isArgBig("Platense"), false);
check("arg-argentinos-not-big", isArgBig("Argentinos Juniors"), false);

// ---------- (4) Saudi: NEOM ----------
console.log("== saudi add ==");
check("sau-neom-big", isSauBig("NEOM"), true);
check("sau-neom-sc-big", isSauBig("Neom SC"), true);
check("sau-neom-nassr", sauImportantMatch("NEOM", "Al-Nassr", "Pro League", SA), true);
check("sau-neom-fayha-one-big", sauImportantMatch("NEOM", "Al-Fayha", "Pro League", SA), false);
check("sau-ko-neom-hilal", koGatePass({ home: "NEOM", away: "Al-Hilal Saudi FC" }, "Saudi Pro League"), "");
checkHas("sau-goal-neom-posts", toArabic("GOAL! 41' — A. Lacazette scores for NEOM. NEOM 1–0 Al-Nassr. Pro League", SA), "⚽ هدف!");
// negative controls
check("sau-shabab-not-big", isSauBig("Al-Shabab"), false);
check("sau-ettifaq-not-big", isSauBig("Al-Ettifaq"), false);
check("sau-taawoun-not-big", isSauBig("Al Taawoun"), false);

// ---------- (5) Egypt + Algeria: NO adds, invariant only ----------
// Correction (audit 24 Nov): Pyramids NEVER won the Egyptian league
// (runners-up 2024-25 + 2025-26; they won the 2025 CAF Champions League).
// No code change — the list is unchanged; the invariant + a gate check only.
console.log("== egypt/algeria (no adds) ==");
check("egy-pyramids-big", isEgyBig("Pyramids"), true);
check("egy-pyramids-ahly", egyImportantMatch("Pyramids", "Al Ahly", "Egyptian Premier League", M), true);
check("egy-masry-not-big", isEgyBig("Al Masry SC"), false);
check("egy-ceramica-not-big", isEgyBig("Ceramica Cleopatra"), false);
check("alg-mca-big", isAlgBig7("MC Alger"), true);
check("alg-saoura-not-big", isAlgBig7("JS Saoura"), false);
check("alg-rouissat-not-big", isAlgBig7("MB Rouissat"), false);
check("alg-ko-mca-usma", koGatePass({ home: "MC Alger", away: "USM Alger" }, "Algerian Ligue 1"), "");
check("alg-ko-mca-biskra", koGatePass({ home: "MC Alger", away: "US Biskra" }, "Algerian Ligue 1"), "algeria");

// ---------- (6) POP_TEAMS: 9 UCL clubs ----------
console.log("== pop adds ==");
for (const n of ["Aston Villa", "Sporting CP", "Porto", "PSV Eindhoven", "Feyenoord", "Galatasaray", "Club Brugge", "Real Betis", "RB Leipzig"]) {
  check("pop-" + n, isPopTeam(n), true);
  check("popular-" + n, popular(n), true);
}
check("pop-sporting-lisbon-variant", isPopTeam("Sporting Lisbon"), true);
check("pop-fc-porto-variant", isPopTeam("FC Porto"), true);
check("pop-galatasaray-sk-variant", isPopTeam("Galatasaray SK"), true);
// negative controls
check("pop-como-not-pop", isPopTeam("Como"), false);
check("pop-leverkusen-not-pop", isPopTeam("Bayer Leverkusen"), false);

// ---------- (7) gateDropReason: the Botafogo shape leaves a trace ----------
console.log("== gateDropReason (feed-path trace) ==");
const scBot = parseScore("GOAL! 28' — Pedro Lima scores for Botafogo. Botafogo 1–0 São Paulo. Brazilian Serie A".replace(/\s\((?!agg)[^)]*\)/g, ""));
check("gatedrop-botafogo-saopaulo-now-posts", gateDropReason(scBot, BRA), ""); // the incident fixture itself: both-big NOW, so no drop and no line — this "" IS the proof it cannot recur
const scFlu = parseScore("GOAL! 15' — Germán Cano scores for Fluminense. Fluminense 1–0 Mirassol. Brazilian Serie A".replace(/\s\((?!agg)[^)]*\)/g, ""));
check("gatedrop-fluminense-mirassol", gateDropReason(scFlu, BRA), "brazil"); // one-big: still dropped, but now WITH a trace
const scCru = parseScore("GOAL! 15' — Gabriel scores for Cruzeiro. Cruzeiro 1–0 Mirassol. Brazilian Serie A".replace(/\s\((?!agg)[^)]*\)/g, ""));
check("gatedrop-cruzeiro-mirassol", gateDropReason(scCru, BRA), "brazil");
const scFla = parseScore("GOAL! 15' — Pedro scores for Flamengo. Flamengo 1–0 Cruzeiro. Brazilian Serie A".replace(/\s\((?!agg)[^)]*\)/g, ""));
check("gatedrop-both-big-none", gateDropReason(scFla, BRA), "");
const scEpl = parseScore("GOAL! 15' — Salah scores for Liverpool. Liverpool 1–0 Arsenal. English Premier League".replace(/\s\((?!agg)[^)]*\)/g, ""));
check("gatedrop-epl-none", gateDropReason(scEpl, "epl.goalbot.dev"), "");

// ---------- (8) logTickSkips: gate skips land in the guard log, noise does not ----------
console.log("== logTickSkips (observability proof) ==");
function fakeEnv(getMap) {
  const captured = [];
  return {
    captured,
    STATE: {
      get: async (k) => (k === "guard:log" ? "[]" : (getMap && k in getMap ? getMap[k] : null)),
      putBatched: async (k, v) => { captured.push([k, v]); },
      put: async () => {},
    },
  };
}
async function guardLines(env) {
  await guardFlush(env);
  const put = env.captured.find(([k]) => k === "guard:log");
  return put ? JSON.parse(put[1]) : [];
}
{
  const env = fakeEnv();
  await guardFlush(env); env.captured.length = 0; // drain anything toArabic pushed
  await logTickSkips(env, "ko", [
    { home: "Botafogo", away: "São Paulo", lg: "bra.1", skip: "brazil" },
    { home: "Cruzeiro", away: "Flamengo", lg: "bra.1", skip: "cap" },
    { home: "Flamengo", away: "Palmeiras", lg: "bra.1", skip: "pre" },
    { home: "Santos", away: "Grêmio", lg: "bra.1", skip: "already_in" },
    { home: "NEOM", away: "Al-Nassr", lg: "sau.1", skip: "publish_fail" },
    { home: "MC Alger", away: "US Biskra", lg: "alg", kind: "gate", skip: "algeria" },
  ]);
  const lines = await guardLines(env);
  check("logtick-brazil-line", lines.some((l) => l.what === "ko_skip" && l.text.includes("Botafogo") && l.text.includes("skip=brazil")), true);
  check("logtick-cap-line", lines.some((l) => l.what === "ko_skip" && l.text.includes("skip=cap")), true);
  check("logtick-publish-fail-line", lines.some((l) => l.what === "ko_skip" && l.text.includes("NEOM") && l.text.includes("skip=publish_fail")), true);
  check("logtick-algeria-line", lines.some((l) => l.what === "ko_skip" && l.text.includes("skip=algeria")), true);
  check("logtick-pre-noise-absent", lines.some((l) => l.text.includes("skip=pre")), false);
  check("logtick-already-in-noise-absent", lines.some((l) => l.text.includes("skip=already_in")), false);
  await logTickSkips(env, "ko", null); // must not throw
  await logTickSkips(env, "ko", "not-an-array"); // must not throw
  check("logtick-bad-input-safe", true, true);
}

// ---------- (9) lineupKoWatch: the detector ----------
console.log("== lineupKoWatch (detector proof) ==");
{
  const now = Date.now();
  const koMs = now - 20 * 60000; // kicked off 20 min ago
  const koIso = new Date(koMs).toISOString();
  const day = koIso.slice(0, 10).replace(/-/g, "");
  const mkRec = (home, away, espnId = "777", lg = "bra.1") => ({ day, espnId, fmId: "", home, away, lg, lgAr: "الدوري البرازيلي", ko: koIso });
  const mcKey = (d) => "mcday:" + d;
  const koStateKey = koKey({ date: koIso, id: "777" });
  const sharedKey = koSharedKey("Botafogo", "São Paulo", day);
  // (a) gate passes + no KO state + no shared claim -> ALERT
  {
    const env = fakeEnv({ [mcKey(day)]: JSON.stringify([mkRec("Botafogo", "São Paulo")]) });
    await guardFlush(env); env.captured.length = 0;
    const out = await lineupKoWatch(env, true);
    check("watch-alert-shape", out.length === 1 && out[0].watch === "alert", true);
    const lines = await guardLines(env);
    check("watch-alert-line", lines.some((l) => l.what === "lineup_no_ko" && l.text.includes("Botafogo") && l.text.includes("20 min")), true);
  }
  // (b) KO state "in" -> ok, no alert
  {
    const env = fakeEnv({ [mcKey(day)]: JSON.stringify([mkRec("Botafogo", "São Paulo")]), [koStateKey]: "in" });
    await guardFlush(env); env.captured.length = 0;
    const out = await lineupKoWatch(env, true);
    check("watch-ok-state-in", out.length === 1 && out[0].watch === "ok", true);
    check("watch-ok-no-line", (await guardLines(env)).some((l) => l.what === "lineup_no_ko"), false);
  }
  // (c) gate suppresses it (one-big) -> "gated", never an alert
  {
    const env = fakeEnv({ [mcKey(day)]: JSON.stringify([mkRec("Botafogo", "Mirassol")]) });
    await guardFlush(env); env.captured.length = 0;
    const out = await lineupKoWatch(env, true);
    check("watch-gated-one-big", out.length === 1 && out[0].watch === "gated" && out[0].gate === "brazil", true);
    check("watch-gated-no-line", (await guardLines(env)).some((l) => l.what === "lineup_no_ko"), false);
  }
  // (d) feed already posted the KO (shared claim held) -> ok via feed, no alert
  {
    const env = fakeEnv({ [mcKey(day)]: JSON.stringify([mkRec("Botafogo", "São Paulo")]), [sharedKey]: "espn" });
    await guardFlush(env); env.captured.length = 0;
    const out = await lineupKoWatch(env, true);
    check("watch-ok-feed-claim", out.length === 1 && out[0].watch === "ok" && out[0].via === "feed", true);
    check("watch-feed-no-line", (await guardLines(env)).some((l) => l.what === "lineup_no_ko"), false);
  }
  // (e) too fresh (5 min) / too old (60 min) -> not watched at all
  {
    const fresh = { ...mkRec("Botafogo", "São Paulo"), ko: new Date(now - 5 * 60000).toISOString() };
    const old = { ...mkRec("Botafogo", "São Paulo"), ko: new Date(now - 60 * 60000).toISOString() };
    const env = fakeEnv({ [mcKey(day)]: JSON.stringify([fresh, old]) });
    const out = await lineupKoWatch(env, true);
    check("watch-window-skips-fresh-and-old", out.length, 0);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
