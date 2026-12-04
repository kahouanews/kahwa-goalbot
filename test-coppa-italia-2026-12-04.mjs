// test-coppa-italia-2026-12-04.mjs — Coppa Italia coverage (Momo 4 Dec 2026,
// "إيه، غطّي كأس إيطاليا"): FULL coverage (lineup + KO + goals + FT) for
// one-big Coppa Italia ties, not feed-only.
//
// Diagnosis (3 Dec pre-flight §5 item 6): fmLgKey returned "" for Coppa Italia
// and ESPN_LG carried NO cup keys, so the automated paths were blind by
// design — only the feed path could carry goals/FT for a one-big tie.
// Wiring added here (worker.js):
//   (1) fmLgKey: "Coppa Italia" (ITA) -> "ita.coppa_italia" (anchored +
//       dash-qualified only; "Coppa Italia Serie C" must NOT map).
//   (2) ESPN_LG: { k: "ita.coppa_italia", ar: "كأس إيطاليا" } (no src, no
//       dom) — kickoffTick (ESPN arm) + lineupRun + mustCoverTick now see it.
//   (3) LG_EN: "ita.coppa_italia" -> "Coppa Italia" (lineup luLg +
//       mustCover lgEn display names; leagueAr then gives "كأس إيطاليا").
//   (4) ESPN_FALLBACK_LG: "Coppa Italia" / "Italian Coppa Italia" /
//       "ita.coppa_italia" -> "ita.coppa_italia" (ESPN corroboration for
//       espnLiveCheck/espnFinalCheck/espnStatsFor); "Supercoppa Italiana"
//       stays unmapped (fail-closed).
//   (5) COVERED_LG_PROBES + MAPPING_LIVE_KEYWORDS: coppa probe/keyword so
//       the mapping-health guard watches the new branch.
// Deliberate NON-changes, pinned below: koGatePass needs no edit (one-big
// passes, both-small stays "small"); the cup-final always-pass bypass stays
// new-leagues-only (Momo 2026-11-20 "الجداد فقط") — a both-small Coppa final
// stays dark; standings/scorers skip the cup (no dom).
// ESPN slug ita.coppa_italia is probe-CONFIRMED (W5-F6 probe table, 4 Dec) and
// re-verified live 4 Dec: scoreboard 200, leagues[0].name "Coppa Italia".
// Run: node test-coppa-italia-2026-12-04.mjs (exit 1 on any FAIL)
import { fmLgKey, FM_LG, ESPN_LG, LG_EN, leagueAr, ESPN_FALLBACK_LG, koGatePass, COVERED_LG_PROBES } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "  PASS " : "  FAIL ") + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));

// ---------- 1. fmLgKey: the FotMob map (plain name var + ccode, egypt-guard convention) ----------
const coppaName = "Coppa Italia";
checkEq('"Coppa Italia" + ITA -> ita.coppa_italia', fmLgKey(coppaName, "ITA"), "ita.coppa_italia");
checkEq('"Coppa Italia" (no ccode, legacy) -> ita.coppa_italia', fmLgKey(coppaName), "ita.coppa_italia");
checkEq('"Coppa Italia" + ENG -> "" (ccode gate)', fmLgKey(coppaName, "ENG"), "");
checkEq('"Coppa Italia Serie C" + ITA -> "" (third-tier cup must not map)', fmLgKey("Coppa Italia Serie C", "ITA"), "");
checkEq('"Coppa Italia Femminile" + ITA -> "" (women guard)', fmLgKey("Coppa Italia Femminile", "ITA"), "");
checkEq('"Supercoppa Italiana" + ITA -> "" (super cup is not the Coppa)', fmLgKey("Supercoppa Italiana", "ITA"), "");
checkEq('"Coppa Italia - Round of 16" + ITA -> ita.coppa_italia (dash-qualified)', fmLgKey("Coppa Italia - Round of 16", "ITA"), "ita.coppa_italia");
checkEq('"Serie A" + ITA -> ita.1 (unchanged)', fmLgKey("Serie A", "ITA"), "ita.1");

// ---------- 2. FM_LG reverse map already knew it — forward map now agrees ----------
check('FM_LG["ita.coppa_italia"] is ["Coppa Italia", "ITA"] (pre-existing)', JSON.stringify(FM_LG["ita.coppa_italia"]) === JSON.stringify(["Coppa Italia", "ITA"]), JSON.stringify(FM_LG["ita.coppa_italia"]));

// ---------- 3. ESPN_LG: the KO/lineup/must-cover reachability switch ----------
{
  const e = ESPN_LG.find((x) => x.k === "ita.coppa_italia");
  check('ESPN_LG carries ita.coppa_italia (old code: absent — no KO/lineup path could see it)', !!e, JSON.stringify(e));
  checkEq('ESPN_LG coppa ar is "كأس إيطاليا"', e && e.ar, "كأس إيطاليا");
  check('ESPN_LG coppa has NO src (ESPN scoreboard arm, not fotmob/tsdb)', !!e && !e.src, JSON.stringify(e));
  check('ESPN_LG coppa has NO dom (standings/scorers skip it, same as uefa.*)', !!e && !e.dom, JSON.stringify(e));
}

// ---------- 4. LG_EN + leagueAr: display names on the lineup/must-cover paths ----------
checkEq('LG_EN["ita.coppa_italia"] is "Coppa Italia"', LG_EN["ita.coppa_italia"], "Coppa Italia");
checkEq('leagueAr("Coppa Italia") is "كأس إيطاليا"', leagueAr("Coppa Italia"), "كأس إيطاليا");

// ---------- 5. ESPN_FALLBACK_LG: ESPN corroboration for the must-cover verify legs ----------
checkEq('ESPN_FALLBACK_LG("Coppa Italia") -> ita.coppa_italia', ESPN_FALLBACK_LG("Coppa Italia"), "ita.coppa_italia");
checkEq('ESPN_FALLBACK_LG("Italian Coppa Italia") -> ita.coppa_italia', ESPN_FALLBACK_LG("Italian Coppa Italia"), "ita.coppa_italia");
checkEq('ESPN_FALLBACK_LG("ita.coppa_italia") -> ita.coppa_italia (canonical passthrough)', ESPN_FALLBACK_LG("ita.coppa_italia"), "ita.coppa_italia");
checkEq('ESPN_FALLBACK_LG("Supercoppa Italiana") -> "" (fail-closed)', ESPN_FALLBACK_LG("Supercoppa Italiana"), "");

// ---------- 6. koGatePass: one-big passes, both-small stays dark ----------
// Juventus is BIG; Sassuolo / Como / Cremonese are not. The gate itself never
// blocked Coppa (the tie never REACHED it) — these pin the one-big rule for
// the newly reachable ties; sections 1+3 are what fail on old code.
checkEq('koGatePass Juventus vs Sassuolo ("Coppa Italia") -> "" (one-big passes)', koGatePass({ home: "Juventus", away: "Sassuolo", lgName: "Coppa Italia" }, "Coppa Italia"), "");
checkEq('koGatePass Juventus vs Sassuolo ("Italian Coppa Italia") -> "" (ESPN display form)', koGatePass({ home: "Juventus", away: "Sassuolo", lgName: "Italian Coppa Italia" }, "Italian Coppa Italia"), "");
checkEq('koGatePass Como vs Cremonese ("Coppa Italia") -> "small" (both-small stays dark)', koGatePass({ home: "Como", away: "Cremonese", lgName: "Coppa Italia" }, "Coppa Italia"), "small");
checkEq('koGatePass Como vs Cremonese FINAL -> "small" (cup-final always-pass stays new-leagues-only)', koGatePass({ home: "Como", away: "Cremonese", lgName: "Coppa Italia" }, "Coppa Italia", true), "small");

// ---------- 7. Mapping-health guard watches the new branch ----------
{
  const probe = COVERED_LG_PROBES.find((p) => p[0] === "ita.coppa_italia");
  check('COVERED_LG_PROBES carries the coppa probe', !!probe, JSON.stringify(probe));
  checkEq('mapping-health static layer: fmLgKey("Coppa Italia", "ITA") === "ita.coppa_italia"', probe ? fmLgKey(probe[1], probe[2]) : "", "ita.coppa_italia");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
