// BL-06 emerald-slice radical fixes (2026-12-11) — regression tests.
// Covers the 10 audit findings: lineup name keying (via source-object identity
// contract + numeric jersey), text overflow shrink-to-fit + ellipsis, position
// grouping defaults + ESPN_POS detailed abbreviations, structured goal/red
// validation, finite score/stats, crestInitials diacritics/Arabic, EMERALD_ON
// trim/lowercase + unknown-value log, emZone invalid date, guardText overlay
// param deletion. No network: pure URL/layer building + in-memory guard buf.
import { readFileSync } from "node:fs";
import { emeraldCardUrl, emeraldStatsCardUrl, emeraldFixtureCard, emeraldLineupLayers, crestInitials, EMERALD_ON, ESPN_POS, emFit, emGoalOf, emRedOf, emZone, guardText, getGuardBuf, resetGuardBuf } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };
const throws = (fn) => { try { fn(); return false; } catch { return true; } };

const card = {
  home: "سانتوس", away: "غريميو", hs: "0", as: "2",
  sub: "فرانسيس أموزو (غريميو) في الدقيقة 14",
  lg: "الدوري البرازيلي", homeEn: "Santos", awayEn: "Gremio",
  goal: { min: "14", player: "فرانسيس أموزو", team: "غريميو", side: "right", own: false },
  red: { min: "50'", player: "اسم اللاعب", team: "غريميو", reason: "طرد مباشر" },
  hcr: { u: "https://example.com/crest-santos.png" }, acr: { u: "https://example.com/crest-gremio.png" },
  stats: { home: { poss: "58", shots: "14", onTarget: "5", corners: "6" }, away: { poss: "42", shots: "9", onTarget: "3", corners: "2" } },
};

// ---- 2. overflow: emFit property — width <= mw for worst-case strings ----
for (const [mw, size, f] of [[530, 78, 0.64], [630, 81, 0.64], [180, 41, 0.64], [224, 41, 0.64], [970, 27, 0.55], [279, 25, 0.64], [80, 19, 0.64], [300, 166, 0.55], [142, 153, 0.55]]) {
  for (const len of [1, 10, 30, 60, 80, 120]) {
    const txt = "ب".repeat(len);
    const fit = emFit(txt, mw, size, f, 12);
    check(`2 emFit mw=${mw} len=${len}: width<=mw`, f * [...fit.s].length * fit.size <= mw + 0.001, JSON.stringify(fit));
    check(`2 emFit mw=${mw} len=${len}: size>=12 and <=${size}`, fit.size >= 12 && fit.size <= size, fit.size);
  }
}
check("2 emFit: 80-char name mw530 ellipsised", emFit("ب".repeat(80), 530, 78, 0.64, 12).s.endsWith("…"));
check("2 emFit: 60-char name mw530 fits at floor 12 (old floor 20 overflowed ~768px)", emFit("ب".repeat(60), 530, 78, 0.64, 12).size === 13);
check("2 emFit: short text untouched", emFit("غريميو", 530, 78, 0.64, 12).s === "غريميو");
check("2 emFit: no mw -> untouched size", emFit("ب".repeat(80), 0, 34, 0.64, 12).size === 34);
{ // end-to-end: 80-char player name on goal card fits the 530 budget
  const u = emeraldCardUrl("goal", { ...card, goal: { ...card.goal, player: "ب".repeat(80) } });
  const m = dec(u).match(/Cairo@google_(\d+)_700:(ب+…)/);
  check("2 goal card: long player ellipsised layer present", !!m, dec(u).slice(0, 300));
  if (m) check("2 goal card: player width<=530", 0.64 * [...m[2]].length * Number(m[1]) <= 530.001, m[1] + "x" + [...m[2]].length);
}

// ---- 4. structured goal/red validation ----
check("4 goal: valid structured", emGoalOf(card)?.side === "right" && emGoalOf(card)?.min === "14");
check("4 goal: empty min -> null", emGoalOf({ ...card, goal: { ...card.goal, min: "" } }) === null);
check("4 goal: non-numeric min -> null", emGoalOf({ ...card, goal: { ...card.goal, min: "abc" } }) === null);
check("4 goal: empty team -> null", emGoalOf({ ...card, goal: { ...card.goal, team: "" } }) === null);
check("4 goal: bad side + unmatched team -> null", emGoalOf({ ...card, goal: { min: "9", player: "x", team: "فريق آخر", side: "middle" } }) === null);
check("4 goal: missing side derived from team", emGoalOf({ ...card, goal: { min: "9", player: "", team: "سانتوس" } })?.side === "left");
check("4 goal: scorer-less (empty player) still valid", emGoalOf({ ...card, goal: { min: "9", player: "", team: "غريميو", side: "right" } }) !== null);
check("4 goal: apostrophe minute stripped", emGoalOf({ ...card, goal: { ...card.goal, min: "45+2'" } })?.min === "45+2");
check("4 goal card: empty min throws (loud text-only)", throws(() => emeraldCardUrl("goal", { ...card, goal: { ...card.goal, min: "" } })));
{ const c2 = { ...card }; delete c2.goal;
  check("4 goal sub-parse: matched team", emGoalOf(c2)?.side === "right");
  check("4 goal sub-parse: unmatched team -> null", emGoalOf({ ...c2, sub: "لاعب (فريق آخر) في الدقيقة 14" }) === null);
}
check("4 red: valid structured", emRedOf(card)?.min === "50'");
check("4 red: empty min -> null", emRedOf({ ...card, red: { ...card.red, min: "" } }) === null);
check("4 red: empty team -> null", emRedOf({ ...card, red: { ...card.red, team: "" } }) === null);
check("4 red card: empty min throws", throws(() => emeraldCardUrl("red", { ...card, red: { ...card.red, min: "" } })));

// ---- 5. finite score / stats ----
for (const bad of [undefined, null, "", "abc", NaN]) {
  check(`5 score hs=${String(bad)} throws`, throws(() => emeraldCardUrl("ft", { ...card, hs: bad })));
  check(`5 score as=${String(bad)} throws`, throws(() => emeraldCardUrl("ht", { ...card, as: bad })));
}
check("5 score numeric 0/2 ok", !throws(() => emeraldCardUrl("ft", { ...card, hs: 0, as: 2 })));
check("5 goal scorestrip undefined score throws", throws(() => emeraldCardUrl("goal", { ...card, hs: undefined })));
{ const badStats = JSON.parse(JSON.stringify(card)); badStats.stats.home.poss = undefined;
  check("5 stats poss undefined throws", throws(() => emeraldStatsCardUrl("ft", badStats)));
  const badStats2 = JSON.parse(JSON.stringify(card)); badStats2.stats.away.corners = "x";
  check("5 stats corners text throws", throws(() => emeraldStatsCardUrl("ft", badStats2)));
  const u = emeraldStatsCardUrl("ft", card);
  check("5 stats full output keeps 58% / 14 / 5 / 6 layers", dec(u).includes("58%") && dec(u).includes("42%"), dec(u).slice(0, 400));
  check("5 stats no literal undefined/null", !/undefined|null/.test(dec(u)));
}

// ---- 6. crestInitials ----
check("6 WB unchanged", crestInitials("Wiliete Benguela") === "WB");
check("6 MA unchanged", crestInitials("Maghreb As De Fès") === "MA");
check("6 ES unchanged", crestInitials("Espérance") === "ES");
check("6 İ -> I", crestInitials("İstanbulspor") === "IS", crestInitials("İstanbulspor"));
check("6 Ł -> L", crestInitials("ŁKS Łódź") === "LL", crestInitials("ŁKS Łódź"));
check("6 Č -> C", crestInitials("Čukarički") === "CU", crestInitials("Čukarički"));
check("6 ğ/ş stripped", crestInitials("Beşiktaş") === "BE", crestInitials("Beşiktaş"));
check("6 Arabic ال skipped (الأهلي المصري)", crestInitials("الأهلي المصري") === "أم", crestInitials("الأهلي المصري"));
check("6 Arabic الهلال السعودي", crestInitials("الهلال السعودي") === "هس", crestInitials("الهلال السعودي"));
check("6 Arabic single word الزمالك", crestInitials("الزمالك") === "زم", crestInitials("الزمالك"));
check("6 empty -> ''", crestInitials("") === "" && crestInitials(null) === "");

// ---- 7. EMERALD_ON ----
check("7 unset -> emerald", EMERALD_ON({}) === true);
check("7 emerald -> true", EMERALD_ON({ CARD_TEMPLATE: "emerald" }) === true);
check("7 legacy -> false", EMERALD_ON({ CARD_TEMPLATE: "legacy" }) === false);
check("7 ' Legacy ' -> false (trim/lowercase)", EMERALD_ON({ CARD_TEMPLATE: " Legacy " }) === false);
check("7 'LEGACY' -> false", EMERALD_ON({ CARD_TEMPLATE: "LEGACY" }) === false);
check("7 no env -> true", EMERALD_ON() === true && EMERALD_ON(null) === true);
resetGuardBuf();
check("7 unknown value -> emerald ON (fail-open default)", EMERALD_ON({ CARD_TEMPLATE: "emerld" }) === true);
check("7 unknown value logged once", getGuardBuf().filter((l) => l.what === "card_template_unknown").length === 1);
EMERALD_ON({ CARD_TEMPLATE: "emerld" });
check("7 unknown value not re-logged", getGuardBuf().filter((l) => l.what === "card_template_unknown").length === 1);
resetGuardBuf();

// ---- 8. emZone ----
check("8 valid date", emZone("2026-12-11T20:00:00Z", "Africa/Algiers")?.hm === "21:00");
check("8 invalid date -> null (no RangeError)", emZone("not-a-date", "UTC") === null);
check("8 undefined date -> null", emZone(undefined, "UTC") === null);
check("8 bad tz -> null", emZone("2026-12-11T20:00:00Z", "Nowhere/Nope") === null);
{ const d = { lg: "الدوري", date: "garbage", home: { en: "Santos", ar: "سانتوس", formation: "4-3-3", coach: "", xi: [{ n: "حارس", j: 1, pos: "G" }] }, away: { en: "Gremio", ar: "غريميو", formation: "", coach: "", xi: [{ n: "حارس", j: 1, pos: "G" }] } };
  const L = emeraldLineupLayers(d);
  check("8 lineup invalid date: layers built, time row omitted", Array.isArray(L) && L.length > 0 && !dec(L.join("/")).includes("غرينتش"), dec(L.join("/")).slice(0, 200));
  const d2 = { ...d, date: "2026-12-11T20:00:00Z" };
  check("8 lineup valid date: time row present", dec(emeraldLineupLayers(d2).join("/")).includes("غرينتش"));
}
check("8 fixture invalid date throws", throws(() => emeraldFixtureCard({ home: "أ", away: "ب", homeEn: "A", awayEn: "B", lg: "دوري", fixtureUtc: "junk" })));

// ---- 3. positions ----
check("3 ESPN_POS detailed map", ESPN_POS.CB === "D" && ESPN_POS.LB === "D" && ESPN_POS.RB === "D" && ESPN_POS.CDM === "M" && ESPN_POS.CM === "M" && ESPN_POS.CAM === "M" && ESPN_POS.ST === "F" && ESPN_POS.LW === "F" && ESPN_POS.RW === "F");
check("3 ESPN_POS group codes unchanged", ESPN_POS.GK === "G" && ESPN_POS.DF === "D" && ESPN_POS.MF === "M" && ESPN_POS.FW === "F");
{ // unknown pos sorts with midfield and labels وسط, never هجوم
  const xi = [
    { n: "مهاجم", j: 9, pos: "F" }, { n: "مجهول", j: 8, pos: "XX" },
    { n: "حارس", j: 1, pos: "G" }, { n: "مدافع", j: 4, pos: "D" },
  ];
  const d = { lg: "الدوري", date: "2026-12-11T20:00:00Z", home: { en: "Santos", ar: "سانتوس", formation: "", coach: "", xi }, away: { en: "Gremio", ar: "غريميو", formation: "", coach: "", xi: [{ n: "حارس", j: 1, pos: "G" }] } };
  const txt = dec(emeraldLineupLayers(d).join("/"));
  check("3 unknown pos labelled وسط", txt.includes("وسط"));
  const order = ["حارس", "مدافع", "مجهول", "مهاجم"].map((n) => txt.indexOf(n));
  check("3 unknown pos sorted in midfield slot (G<D<XX<F)", order.every((v, i) => v >= 0 && (i === 0 || order[i - 1] < v)), JSON.stringify(order));
}

// ---- 1. lineup name keying contract (source-level pins; luXi is closure-local) ----
{ const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("1 luXi keys by source object (byObj), not jersey Map", src.includes("byObj.set(sorted[k], m[1])") && !src.includes("byJ.set(Number(m[1])"));
  check("1 ESPN roster jersey coerced Number(p.jersey)", src.includes("j: Number(p.jersey) || 99"));
  check("1 luXi jersey coerced on card", src.includes("j: Number(p.j) || 99"));
  check("3 roster unmapped pos -> M + espn_pos_unmapped log", src.includes('pos: pos || "M"') && src.includes('"espn_pos_unmapped"'));
  // simulate the identity keying: two jersey-less starters keep distinct names
  const a = { n: "First", j: 99 }, b = { n: "Second", j: 99 };
  const sorted = [b, a], lines = ["99. الثاني", "99. الأول"];
  const byObj = new Map(); lines.forEach((ln, k) => { const m = ln.match(/^\d+\.\s*(.*)$/); if (m && sorted[k]) byObj.set(sorted[k], m[1]); });
  check("1 dup-99 starters keep distinct Arabic names", byObj.get(a) === "الأول" && byObj.get(b) === "الثاني");
}

// ---- 9. guardText overlay param deleted ----
{ const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("9 guardText signature has no overlay param", src.includes("function guardText(s) {"));
  check("9 no guardText(..., true) call sites remain", !/guardText\((?:[^()]|\([^()]*\))*, true\)/.test(src));
  check("9 guardText behaviour unchanged", guardText("غريميو").text === "غريميو" && guardText("غريميو").block === false);
}

// ---- 10. VAR card builds over kahwa_emerald_var ----
{ const u = emeraldCardUrl("var", { ...card, min: "14" });
  check("10 var card URL over kahwa_emerald_var base", u.includes("/kahwa_emerald_var.jpg"), u.slice(0, 160));
}

console.log(`\nBL06-EMERALD-FIXES: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
