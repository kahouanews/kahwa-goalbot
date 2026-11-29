// test-egypt-wiring.mjs — full Egypt league wiring (2026-11-21, Momo: BOTH-BIG ONLY).
// Owner decision Sat 21 Nov 00:01 CET: Egyptian Premier League posts ONLY when BOTH
// teams are big (Al Ahly / Zamalek / Pyramids). One-big posts NOTHING. 0-big NOTHING.
// Egypt Cup: same both-big for earlier rounds; the FINAL always posts (v137 rule,
// wired onto the FotMob path here). Live source = FotMob (no actor, ESPN dead).
// Covers: (A) isEgyDomestic/egyImportantMatch/isEgyBig, (B) toArabic gate in the
// must-cover raw format, (C) koGatePass Egypt + Saudi, (D) koCaption, (E) fmKoEvent,
// (F) fmFinishedRecs (stubbed bundle), (G) cup-final wiring inputs, (H) BIG/TEAMS
// (Pyramids + El Ahly + 20 FotMob spellings), (I) Mon 23 Nov round-9 replay LIVE
// via the real FotMob bundle, (J) tick integration (source-level).
// Run: node test-egypt-wiring.mjs
import { toArabic, isEgyDomestic, egyImportantMatch, isEgyBig, koGatePass, koCaption, fmKoEvent, fmFinishedRecs, cupFinalRound, isNewLeagueCup, leagueAr, bigTeam, tr, FM_FT_ONLY } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const checkTrue = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, extra); }
};
const checkHas = (name, got, want) => {
  const ok = typeof got === "string" && got.includes(want);
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want substring", JSON.stringify(want)); }
};
const checkNull = (name, got) => check(name, got, null);

const EGY = "Egyptian Premier League", CUP = "Egypt Cup", MC = "mustcover";

// ---------- A. isEgyDomestic / egyImportantMatch / isEgyBig ----------
console.log("== A. Egypt domestic detection + both-big gate ==");
check("isEgyDomestic league -> l1", isEgyDomestic(EGY, MC), "l1");
check("isEgyDomestic cup -> cup", isEgyDomestic(CUP, MC), "cup");
check("isEgyDomestic bare Premier League -> '' (ambiguous, never matches)", isEgyDomestic("Premier League", MC), "");
check("isEgyDomestic Arabic league -> l1", isEgyDomestic("الدوري المصري", MC), "l1");
check("isEgyDomestic EPL -> ''", isEgyDomestic("English Premier League", MC), "");
check("isEgyBig Al Ahly SC", isEgyBig("Al Ahly SC"), true);
check("isEgyBig El Ahly SC (explicit EGY_BIG3 entry)", isEgyBig("El Ahly SC"), true);
check("isEgyBig Pyramids FC", isEgyBig("Pyramids FC"), true);
check("isEgyBig Zamalek SC", isEgyBig("Zamalek SC"), true);
check("isEgyBig El Gouna FC (not big)", isEgyBig("El Gouna FC"), false);
check("isEgyBig Wadi Degla FC (not big)", isEgyBig("Wadi Degla FC"), false);
check("egyImportantMatch league both-big", egyImportantMatch("Al Ahly SC", "Pyramids FC", EGY, MC), true);
check("egyImportantMatch league one-big", egyImportantMatch("El Gouna FC", "Zamalek SC", EGY, MC), false);
check("egyImportantMatch league 0-big", egyImportantMatch("Wadi Degla FC", "Al Ittihad Alexandria", EGY, MC), false);
check("egyImportantMatch league El Ahly spelling", egyImportantMatch("El Ahly SC", "Pyramids FC", EGY, MC), true);
check("egyImportantMatch cup both-big", egyImportantMatch("Al Ahly SC", "Zamalek SC", CUP, MC), true);
check("egyImportantMatch cup 0-big blocked", egyImportantMatch("El Gouna FC", "Wadi Degla FC", CUP, MC), false);
check("egyImportantMatch cup final always (0-big)", egyImportantMatch("El Gouna FC", "Wadi Degla FC", CUP, MC, { isFinal: true }), true);
check("egyImportantMatch non-Egypt -> true (other gates decide)", egyImportantMatch("Real Madrid", "Barcelona", "Spanish La Liga", MC), true);

// ---------- B. toArabic gate — must-cover raw format (what the tick builds) ----------
console.log("== B. toArabic — must-cover raws ==");
const goalBothBig = toArabic("GOAL! 23' — Emam Ashour scores for Al Ahly SC. Al Ahly SC 1–0 Pyramids FC. Egyptian Premier League", MC);
checkHas("goal both-big posts", goalBothBig, "⚽ هدف!");
checkHas("goal both-big league line", goalBothBig, "الدوري المصري");
checkHas("goal both-big home name", goalBothBig, "الأهلي");
checkHas("goal both-big away name", goalBothBig, "بيراميدز");
checkNull("goal one-big blocked (El Gouna-Zamalek)", toArabic("GOAL! 41' — Player scores for Zamalek SC. El Gouna FC 0–1 Zamalek SC. Egyptian Premier League", MC));
checkNull("goal 0-big blocked (Wadi Degla-Ittihad)", toArabic("GOAL! 12' — Player scores for Wadi Degla FC. Wadi Degla FC 1–0 Al Ittihad Alexandria. Egyptian Premier League", MC));
checkNull("goal one-big blocked (Pyramids vs small)", toArabic("GOAL! 67' — Player scores for Pyramids FC. Pyramids FC 2–0 Smouha SC. Egyptian Premier League", MC));
const ftBothBig = toArabic("🏁 FULLTIME. Al Ahly SC 2–1 Pyramids FC. Egyptian Premier League", MC);
checkHas("FT both-big posts", ftBothBig, "🏁");
checkHas("FT both-big league line", ftBothBig, "الدوري المصري");
checkNull("FT one-big blocked (FT exception does NOT save it)", toArabic("🏁 FULLTIME. El Gouna FC 0–2 Zamalek SC. Egyptian Premier League", MC));
checkNull("FT 0-big blocked", toArabic("🏁 FULLTIME. Wadi Degla FC 1–1 Al Ittihad Alexandria. Egyptian Premier League", MC));
const koBothBig = toArabic("⚽ KICKOFF — Al Ahly SC 0–0 Pyramids FC. Egyptian Premier League", MC);
checkHas("KO both-big posts", koBothBig, "🔔 انطلاق المباراة");
checkHas("KO both-big league line", koBothBig, "الدوري المصري");
checkNull("KO one-big blocked", toArabic("⚽ KICKOFF — El Gouna FC 0–0 Zamalek SC. Egyptian Premier League", MC));
// Cup finals via opts.isFinal (the mustCoverTick wiring passes it from cupFinalRound(det)).
const ftCupFinal = toArabic("🏁 FULLTIME. El Gouna FC 1–0 Wadi Degla FC. Egypt Cup", MC, { isFinal: true });
checkHas("cup-final FT 0-big posts with isFinal", ftCupFinal, "🏁");
checkHas("cup-final FT league line", ftCupFinal, "كأس مصر");
checkNull("cup FT 0-big blocked WITHOUT isFinal", toArabic("🏁 FULLTIME. El Gouna FC 1–0 Wadi Degla FC. Egypt Cup", MC));
const ftCupBothBig = toArabic("🏁 FULLTIME. Al Ahly SC 3–1 Zamalek SC. Egypt Cup", MC);
checkHas("cup FT both-big posts without isFinal", ftCupBothBig, "🏁");
checkNull("cup goal 0-big blocked without isFinal", toArabic("GOAL! 55' — Player scores for El Gouna FC. El Gouna FC 1–0 Wadi Degla FC. Egypt Cup", MC));
checkHas("cup-final goal 0-big posts with isFinal", toArabic("GOAL! 55' — Player scores for El Gouna FC. El Gouna FC 1–0 Wadi Degla FC. Egypt Cup", MC, { isFinal: true }), "⚽ هدف!");
// No regression on the neighbouring bare-name league (EPL): a one-big EPL goal still posts.
checkHas("EPL goal unaffected", toArabic("GOAL! 10' — Mohamed Salah scores for Liverpool. Liverpool 1–0 Brentford. English Premier League", MC), "⚽ هدف!");
check("leagueAr Egyptian Premier League", leagueAr(EGY), "الدوري المصري");
check("leagueAr Egypt Cup", leagueAr(CUP), "كأس مصر");

// ---------- C. koGatePass ----------
console.log("== C. koGatePass ==");
check("koGatePass Egypt both-big passes", koGatePass({ home: "Al Ahly SC", away: "Pyramids FC" }, EGY), "");
check("koGatePass Egypt one-big blocked", koGatePass({ home: "El Gouna FC", away: "Zamalek SC" }, EGY), "egypt");
check("koGatePass Egypt 0-big blocked", koGatePass({ home: "Wadi Degla FC", away: "Al Ittihad Alexandria" }, EGY), "egypt");
check("koGatePass Egypt El Ahly spelling passes", koGatePass({ home: "El Ahly SC", away: "Zamalek SC" }, EGY), "");
check("koGatePass Saudi both-big passes", koGatePass({ home: "Al-Ahli Jeddah", away: "Al-Nassr" }, "Saudi Pro League"), "");
check("koGatePass Saudi one-big blocked (FotMob-loop regression guard)", koGatePass({ home: "Al-Hilal Saudi FC", away: "Al-Fateh" }, "Saudi Pro League"), "saudi");
check("koGatePass Brazil both-big passes (unchanged)", koGatePass({ home: "Santos", away: "Grêmio" }, "Brazilian Serie A"), "");

// ---------- D. koCaption ----------
console.log("== D. koCaption ==");
const cap = koCaption({ home: "Al Ahly SC", away: "Pyramids FC" }, "الدوري المصري");
checkHas("koCaption posts", cap, "🔔 انطلاق المباراة");
checkHas("koCaption home", cap, "الأهلي");
checkHas("koCaption away", cap, "بيراميدز");
checkHas("koCaption league line", cap, "🏆 الدوري المصري");

// ---------- E. fmKoEvent ----------
console.log("== E. fmKoEvent mapping ==");
const mapped = fmKoEvent({ k: "egy.1" }, { id: "fm5996763", ko: Date.parse("2026-11-23T18:00:00.000Z"), st: "pre", done: false, home: "Al Ahly SC", away: "Pyramids FC" });
check("fmKoEvent id kept", mapped?.id, "fm5996763");
check("fmKoEvent date is KO ISO", mapped?.date, "2026-11-23T18:00:00.000Z");
check("fmKoEvent st kept", mapped?.st, "pre");
check("fmKoEvent lgName is LG_EN", mapped?.lgName, "Egyptian Premier League");
check("fmKoEvent home/away kept", mapped?.home + " v " + mapped?.away, "Al Ahly SC v Pyramids FC");
checkNull("fmKoEvent null without teams", fmKoEvent({ k: "egy.1" }, { id: "fm1", ko: Date.now(), st: "pre", home: "", away: "Pyramids FC" }));
checkNull("fmKoEvent null without ko", fmKoEvent({ k: "egy.1" }, { id: "fm1", st: "pre", home: "Al Ahly SC", away: "Pyramids FC" }));
check("fmKoEvent Saudi lgName", fmKoEvent({ k: "sau.1" }, { id: "fm5970153", ko: Date.parse("2026-11-20T17:30:00.000Z"), st: "in", home: "Al-Ahli Jeddah", away: "Al-Nassr" })?.lgName, "Saudi Pro League");

// ---------- F. fmFinishedRecs (stubbed FotMob bundle) ----------
console.log("== F. fmFinishedRecs (stubbed bundle) ==");
const realFetch = globalThis.fetch;
const nowMs = Date.now();
const isoAgo = (h) => new Date(nowMs - h * 3600000).toISOString();
const stubBundle = (leagues) => ({ leagues });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches?date=20261123")) {
    return { ok: true, json: async () => stubBundle([
      { name: "Premier League", ccode: "EGY", id: 1000001827, matches: [
        { id: 5996763, home: { name: "Al Ahly SC" }, away: { name: "Pyramids FC" }, status: { utcTime: isoAgo(2), started: true, finished: true, ongoing: false } },
        { id: 5996762, home: { name: "El Gouna FC" }, away: { name: "Zamalek SC" }, status: { utcTime: isoAgo(2), started: true, finished: true, ongoing: false } },
        { id: 5996767, home: { name: "Wadi Degla FC" }, away: { name: "Al Ittihad Alexandria" }, status: { utcTime: isoAgo(6), started: true, finished: true, ongoing: false } },
        { id: 5996770, home: { name: "Zamalek SC" }, away: { name: "Smouha SC" }, status: { utcTime: isoAgo(0.5), started: true, finished: false, ongoing: true } },
      ] },
      { name: "Premier League", ccode: "ENG", id: 47, matches: [
        { id: 999001, home: { name: "Brentford" }, away: { name: "Everton" }, status: { utcTime: isoAgo(2), started: true, finished: true, ongoing: false } },
      ] },
      { name: "Cup", ccode: "EGY", id: 9941, matches: [
        { id: 5996801, home: { name: "Al Masry SC" }, away: { name: "Ceramica Cleopatra" }, status: { utcTime: isoAgo(2), started: true, finished: true, ongoing: false } },
      ] },
    ]) };
  }
  if (u.includes("fotmob.com/api/data/matches?date=20261124")) {
    const ms = Array.from({ length: 8 }, (_, i) => ({ id: 6000000 + i, home: { name: "Al Ahly SC" }, away: { name: "Zamalek SC" }, status: { utcTime: isoAgo(2), started: true, finished: true, ongoing: false } }));
    return { ok: true, json: async () => stubBundle([{ name: "Premier League", ccode: "EGY", id: 1000001827, matches: ms }]) };
  }
  throw new Error("unexpected fetch in fmFinishedRecs stub: " + u);
};
const finRecs = await fmFinishedRecs({}, ["20261123"]);
const finIds = finRecs.map((r) => String(r.fmId)).sort();
// 2026-11-23 (sports audit, Atalanta–Inter): fmFinishedRecs now covers ALL
// covered leagues, not just FM_FT_ONLY (Egypt) — the Egypt-only filter left
// every other league's FT dependent on a lineup having posted. The ENG
// match is now included too; Egypt recs are unchanged.
check("fmFinishedRecs returns 4 (2 league + 1 cup + 1 ENG)", finRecs.length, 4);
check("fmFinishedRecs ids", JSON.stringify(finIds), JSON.stringify(["5996762", "5996763", "5996801", "999001"]));
check("fmFinishedRecs league rec lg=egy.1", finRecs.find((r) => String(r.fmId) === "5996763")?.lg, "egy.1");
check("fmFinishedRecs cup rec lg=egy.cup", finRecs.find((r) => String(r.fmId) === "5996801")?.lg, "egy.cup");
check("fmFinishedRecs ENG rec lg=eng.1", finRecs.find((r) => String(r.fmId) === "999001")?.lg, "eng.1");
check("fmFinishedRecs stale (6h) excluded", !finIds.includes("5996767"), true);
check("fmFinishedRecs ongoing excluded", !finIds.includes("5996770"), true);
check("fmFinishedRecs ENG included (all-leagues policy)", finIds.includes("999001"), true);
check("fmFinishedRecs recs carry lgAr", finRecs.find((r) => String(r.fmId) === "5996763")?.lgAr, "الدوري المصري");
const capRecs = await fmFinishedRecs({}, ["20261124"]);
check("fmFinishedRecs capped at 6", capRecs.length, 6);
check("FM_FT_ONLY is exactly Egypt", JSON.stringify(FM_FT_ONLY), JSON.stringify(["egy.1", "egy.cup"]));
globalThis.fetch = realFetch;

// ---------- G. cup-final wiring inputs ----------
console.log("== G. cup-final wiring inputs ==");
check("cupFinalRound final", cupFinalRound({ general: { matchRound: "final" } }), "final");
check("cupFinalRound Final (case)", cupFinalRound({ general: { matchRound: "Final" } }), "final");
check("cupFinalRound quarter-final", cupFinalRound({ general: { matchRound: "Quarter-final" } }), "quarter-final");
check("cupFinalRound null det", cupFinalRound(null), null);
check("cupFinalRound empty det", cupFinalRound({}), null);
check("isNewLeagueCup Egypt Cup", isNewLeagueCup(CUP, MC), true);
check("isNewLeagueCup Egypt league false", isNewLeagueCup(EGY, MC), false);

// ---------- H. BIG / TEAMS ----------
console.log("== H. BIG / TEAMS ==");
check("bigTeam Pyramids", bigTeam("Pyramids"), true);
check("bigTeam Pyramids FC", bigTeam("Pyramids FC"), true);
check("bigTeam El Ahly SC (TEAMS entry + BIG_AR)", bigTeam("El Ahly SC"), true);
check("bigTeam Al Ahly SC (unchanged)", bigTeam("Al Ahly SC"), true);
check("bigTeam El Gouna FC (not big)", bigTeam("El Gouna FC"), false);
check("tr El Gouna FC", tr("El Gouna FC"), "الجونة");
check("tr Wadi Degla FC", tr("Wadi Degla FC"), "وادي دجلة");
check("tr Al Ittihad Alexandria", tr("Al Ittihad Alexandria"), "الاتحاد السكندري");
check("tr Smouha SC", tr("Smouha SC"), "سموحة");
check("tr National Bank", tr("National Bank"), "البنك الأهلي");
check("tr ZED FC", tr("ZED FC"), "زد");
check("tr Abo Qir Semad", tr("Abo Qir Semad"), "أبو قير للأسمدة");
check("tr Al Masry SC", tr("Al Masry SC"), "المصري");
check("tr Asyut Petroleum", tr("Asyut Petroleum"), "بترول أسيوط");
check("tr Al Mokawloon Al Arab", tr("Al Mokawloon Al Arab"), "المقاولون العرب");
check("tr Olympic El Qanah FC", tr("Olympic El Qanah FC"), "أولمبي القناة");
check("tr Al Sharkeyah-ENPPI", tr("Al Sharkeyah-ENPPI"), "إنبي");
check("tr Ceramica Cleopatra", tr("Ceramica Cleopatra"), "سيراميكا كليوباترا");
check("tr Ghazl Al Mahalla", tr("Ghazl Al Mahalla"), "غزل المحلة");
check("tr Modern Sport FC", tr("Modern Sport FC"), "مودرن سبورت");
check("tr Tala'ea El Gaish", tr("Tala'ea El Gaish"), "طلائع الجيش");
check("tr Petrojet-Suez", tr("Petrojet-Suez"), "بتروجيت");
check("tr El Ahly SC", tr("El Ahly SC"), "الأهلي المصري");
check("tr Pyramids FC", tr("Pyramids FC"), "بيراميدز");

// ---------- I. Mon 23 Nov round-9 replay — LIVE FotMob bundle ----------
console.log("== I. Round-9 replay (live FotMob bundle 20261123) ==");
{
  let bundle = null;
  try {
    const r = await fetch("https://www.fotmob.com/api/data/matches?date=20261123", { headers: { "User-Agent": "Mozilla/5.0" } });
    if (r.ok) bundle = await r.json();
  } catch {}
  if (!bundle) {
    console.log("  (FotMob unreachable — replay skipped, not counted as failure)");
  } else {
    const egy = (bundle.leagues || []).find((L) => L.ccode === "EGY" && L.name === "Premier League");
    checkTrue("replay: EGY Premier League present (id 1000001827)", !!egy && egy.id === 1000001827, "got: " + JSON.stringify(egy && { name: egy.name, id: egy.id }));
    const ms = (egy?.matches || []).map((m) => ({ id: String(m.id), home: m.home?.name || "", away: m.away?.name || "", ko: m.status?.utcTime || "" }));
    check("replay: round 9 has 3 fixtures", ms.length, 3);
    const verdict = (m) => (isEgyBig(m.home) && isEgyBig(m.away) ? "POST" : "BLOCK");
    const ahly = ms.find((m) => m.home === "Al Ahly SC" && m.away === "Pyramids FC");
    checkTrue("replay: Al Ahly-Pyramids found (19:00 CET)", !!ahly, JSON.stringify(ms));
    check("replay: Al Ahly-Pyramids POST", verdict(ahly || {}), "POST");
    check("replay: Al Ahly-Pyramids KO raw posts", !!toArabic("⚽ KICKOFF — Al Ahly SC 0–0 Pyramids FC. Egyptian Premier League", MC), true);
    check("replay: Al Ahly-Pyramids FT raw posts", !!toArabic("🏁 FULLTIME. Al Ahly SC 2–1 Pyramids FC. Egyptian Premier League", MC), true);
    const gouna = ms.find((m) => m.home === "El Gouna FC" && m.away === "Zamalek SC");
    checkTrue("replay: El Gouna-Zamalek found (16:00 CET)", !!gouna, JSON.stringify(ms));
    check("replay: El Gouna-Zamalek BLOCK", verdict(gouna || {}), "BLOCK");
    checkNull("replay: El Gouna-Zamalek KO raw blocked", toArabic("⚽ KICKOFF — El Gouna FC 0–0 Zamalek SC. Egyptian Premier League", MC));
    checkNull("replay: El Gouna-Zamalek FT raw blocked", toArabic("🏁 FULLTIME. El Gouna FC 0–2 Zamalek SC. Egyptian Premier League", MC));
    const wadi = ms.find((m) => m.home === "Wadi Degla FC" && m.away === "Al Ittihad Alexandria");
    checkTrue("replay: Wadi Degla-Ittihad found (16:00 CET)", !!wadi, JSON.stringify(ms));
    check("replay: Wadi Degla-Ittihad BLOCK", verdict(wadi || {}), "BLOCK");
    checkNull("replay: Wadi Degla-Ittihad FT raw blocked", toArabic("🏁 FULLTIME. Wadi Degla FC 1–1 Al Ittihad Alexandria. Egyptian Premier League", MC));
  }
}

// ---------- J. tick integration (source-level) ----------
console.log("== J. tick integration (source-level) ==");
const src = readFileSync("./worker.js", "utf8");
checkTrue("mustCoverTick calls fmFinishedRecs", src.includes("await fmFinishedRecs(env, [day])"));
checkTrue("mustCoverTick merges finished recs deduped by fmId", src.includes("haveF.has(String(r.fmId))"));
checkTrue("mustCoverTick computes isFinal from cupFinalRound(det)", src.includes("cupFinalRound(det) === \"final\""));
checkTrue("mustCoverTick FT+HT+goals branches pass { isFinal, isPlayoff }", (src.match(/toArabic\(raw, "mustcover", \{ isFinal, isPlayoff \}\)/g) || []).length === 2); // was 3 before the 2026-11-29 shootout fix: the FT branch now passes { isFinal, isPlayoff, ...(pens ? { pens } : {}) } — HT + goals still pass exactly { isFinal, isPlayoff }
checkTrue("mustCoverTick FT branch threads shootout pens", src.includes('toArabic(raw, "mustcover", { isFinal, isPlayoff, ...(pens ? { pens } : {}) })')); // 2026-11-29 (pre-flight MEDIUM-1): Vélez–Independiente 1–1, pens 1–3 — the FT branch must name the shootout winner; no pens in opts when there is no shootout
checkTrue("mustCoverTick Egypt structured guard", src.includes("isEgyDomestic(lgEn, \"mustcover\") && !egyImportantMatch(home, away, lgEn, \"mustcover\", { isFinal })"));
checkTrue("kickoffTick has the FotMob loop (src fotmob)", src.includes("ESPN_LG.filter((x) => x.src === \"fotmob\")"));
checkTrue("kickoffTick loop uses fmKoEvent", src.includes("fmKoEvent(L, e)"));
checkTrue("ESPN_LG has egy.1 src fotmob", src.includes('{ k: "egy.1", ar: "الدوري المصري", src: "fotmob", dom: 1 }'));
checkTrue("fmFinishedRecs exported", src.includes("fmFinishedRecs, fmDetails, fmDayBundle, fmBundleFetchedAt, fmKoEvent, FM_FT_ONLY")); // 2026-11-26 (sports audit): fmDetails joined the export list between fmFinishedRecs and fmKoEvent; 2026-11-28 (cards radical fix #6): fmDayBundle joined there too (SUB_N test hook); 2026-11-29 (Auxerre fix): fmBundleFetchedAt joined there too (snapshot fetch time, diagnostic only — grep-verified: no test file imports it)
checkTrue("isEgyBig exported", src.includes("cupFinalRound, isEgyBig,"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
