// test-audit-e2-verified-scorer-2026-11-27.mjs — Audit E2 (27 Nov 2026 sports morning audit).
// Olympiacos–Milan 26 Nov: TWO wrong scorer names. (i) 31' goal post said "Lorenzo Pirola";
// FotMob/UEFA/AC Milan: Pirola's header hit the bar, rebounded off Maignan — officially a
// Maignan OG. (ii) 49' goal post + FT said "Diogo Silva"; FotMob: Jota Silva. No source
// supports "Diogo Silva". Root cause: verifyGoalDecide C1 matches minute ±1 + team only —
// "names are never compared" — so the feed's wrong names were confirmed and posted.
// Fix: C1/C4 return the matched event's scorer (mscorer + og); run__0 rewrites the caption
// scorer via goalScorerRewrite; PLAYERS_AR gains Jota Silva. Correction only, never a drop.
// Pure tests use canned FotMob details; the ESPN test stubs fetch. Run: node test-audit-e2-verified-scorer-2026-11-27.mjs
import { verifyGoalDecide, verifyEspnGoal, verifyFeedGoal, goalScorerRewrite, goalInfo, toArabic, pl, parseScore } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, extra); }
};

// --- Canned FotMob matchDetails for Olympiacos vs AC Milan (UEL 26 Nov 2026, fm6112266 shape) ---
// 31' Mike Maignan OG (isHome=true: credited to Olympiacos, the home side; pre [0,0] -> post [1,0]).
// 49' Jota Silva (isHome=true; pre [1,0] -> post [2,0]).
const goalEv = (time, isHome, player, hs, as, extra = {}) => ({
  time, timeStr: time, type: "Goal", isHome, player: { id: 1, name: player },
  homeScore: hs, awayScore: as, ...extra,
});
const olyDet = (clockShort, events) => ({
  header: {
    status: { finished: false, started: true, ongoing: true, liveTime: { short: clockShort, long: "", maxTime: 90 } },
    teams: [{ name: "Olympiacos", score: events.filter((g) => g.isHome).length },
             { name: "AC Milan", score: events.filter((g) => !g.isHome).length }],
  },
  content: { matchFacts: { events: { events } } },
});
const ev31 = [goalEv(31, true, "Mike Maignan", 0, 0, { ownGoal: true, suffix: "OG" })];
const ev3149 = [...ev31, goalEv(49, true, "Jota Silva", 1, 0)];
const sc10 = { home: "Olympiacos", away: "AC Milan", hs: "1", as: "0", league: "UEFA Europa League" };
const sc20 = { home: "Olympiacos", away: "AC Milan", hs: "2", as: "0", league: "UEFA Europa League" };

console.log("== verifyGoalDecide returns the verified scorer (E2.1) ==");
// 1. Pirola/Maignan: claimed 31' Olympiacos goal 1-0, FotMob has Maignan OG 31' -> confirmed + mscorer Maignan + og.
{
  const v = verifyGoalDecide(olyDet("35'", ev31), sc10, 31, "Olympiacos");
  check("pirola-maignan-og-confirmed", v.v === "confirmed" && v.why === "C1-minute-team", JSON.stringify(v));
  check("pirola-maignan-mscorer", v.mscorer === "Mike Maignan", JSON.stringify(v));
  check("pirola-maignan-og", v.og === true, JSON.stringify(v));
}
// 2. Jota/Diogo Silva: claimed 49' Olympiacos goal 2-0, FotMob has Jota Silva 49' -> confirmed + mscorer Jota, NOT an OG.
{
  const v = verifyGoalDecide(olyDet("52'", ev3149), sc20, 49, "Olympiacos");
  check("jota-silva-confirmed", v.v === "confirmed" && v.why === "C1-minute-team", JSON.stringify(v));
  check("jota-silva-mscorer", v.mscorer === "Jota Silva", JSON.stringify(v));
  check("jota-silva-not-og", !v.og, JSON.stringify(v));
}
// 3. Vázquez OG (unchanged): a correctly-named OG still confirms, with the OG scorer attached.
{
  const vazDet = {
    header: {
      status: { finished: false, started: true, ongoing: true, liveTime: { short: "70'", long: "", maxTime: 90 } },
      teams: [{ name: "Real Madrid", score: 0 }, { name: "Barcelona", score: 1 }],
    },
    content: { matchFacts: { events: { events: [goalEv(65, false, "Lucas Vázquez", 0, 0, { ownGoal: true, suffix: "OG" })] } } },
  };
  const v = verifyGoalDecide(vazDet, { home: "Real Madrid", away: "Barcelona", hs: "0", as: "1" }, 65, "Barcelona");
  check("vazquez-og-confirmed", v.v === "confirmed" && v.why === "C1-minute-team", JSON.stringify(v));
  check("vazquez-og-mscorer", v.mscorer === "Lucas Vázquez", JSON.stringify(v));
  check("vazquez-og-flag", v.og === true, JSON.stringify(v));
}
// 4. Normal goal (unchanged): name matches FotMob's -> confirmed, mscorer is the same name, no og flag.
{
  const ev3 = [...ev3149, goalEv(70, true, "Ayoub El Kaabi", 2, 0)];
  const v = verifyGoalDecide(olyDet("75'", ev3), { home: "Olympiacos", away: "AC Milan", hs: "3", as: "0" }, 70, "Olympiacos");
  check("normal-goal-confirmed", v.v === "confirmed" && v.why === "C1-minute-team", JSON.stringify(v));
  check("normal-goal-mscorer", v.mscorer === "Ayoub El Kaabi", JSON.stringify(v));
  check("normal-goal-no-og", !v.og, JSON.stringify(v));
}
// 5. A name mismatch NEVER drops a real goal (transliteration variants): the verdict stays confirmed.
{
  const v = verifyGoalDecide(olyDet("35'", ev31), sc10, 31, "Olympiacos");
  check("name-mismatch-never-drops", v.v === "confirmed", JSON.stringify(v));
}
// 6. Stoppage-alias also carries the scorer (Nusa-pattern alias path).
{
  const aliasDet = olyDet("90'", [goalEv(90, true, "Jota Silva", 1, 0, { overloadTime: 4 })]);
  const v = verifyGoalDecide(aliasDet, sc20, 90, "Olympiacos");
  check("stoppage-alias-mscorer", v.v === "confirmed" && v.why === "C1-stoppage-alias" && v.mscorer === "Jota Silva", JSON.stringify(v));
}

console.log("== verifyEspnGoal returns the verified scorer (E2.1, ESPN C4) ==");
// 7. ESPN C4: FotMob unlisted, ESPN lists Jota Silva 49' for Olympiacos -> confirmed + mscorer.
{
  const realFetch = globalThis.fetch;
  const espnStub = (detail) => async (url) => {
    const u = String(url);
    if (u.includes("uefa.europa/scoreboard")) return { ok: true, json: async () => ({ events: [{ id: "704234", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Olympiacos" } }, { homeAway: "away", team: { displayName: "AC Milan" } }] }] }] }) };
    if (u.includes("uefa.europa/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details: [detail] }] } }) };
    return { ok: false, json: async () => null };
  };
  const jota49 = { scoringPlay: true, clock: { displayValue: "49'" }, team: { displayName: "Olympiacos" }, participants: [{ athlete: { displayName: "Jota Silva" } }], ownGoal: false };
  globalThis.fetch = espnStub(jota49);
  const v = await verifyEspnGoal({}, sc20, 49, "Olympiacos");
  check("espn-c4-jota-confirmed", v.v === "confirmed" && v.why === "C4-espn-minute-team", JSON.stringify(v));
  check("espn-c4-jota-mscorer", v.mscorer === "Jota Silva", JSON.stringify(v));
  check("espn-c4-jota-not-og", !v.og, JSON.stringify(v));
  // 8. ESPN C4 OG: ESPN lists Maignan OG 31' -> confirmed + mscorer Maignan + og.
  const maignan31 = { scoringPlay: true, clock: { displayValue: "31'" }, team: { displayName: "Olympiacos" }, participants: [{ athlete: { displayName: "Mike Maignan" } }], ownGoal: true };
  globalThis.fetch = espnStub(maignan31);
  const vOg = await verifyEspnGoal({}, sc10, 31, "Olympiacos");
  check("espn-c4-maignan-og-confirmed", vOg.v === "confirmed" && vOg.why === "C4-espn-minute-team", JSON.stringify(vOg));
  check("espn-c4-maignan-mscorer", vOg.mscorer === "Mike Maignan", JSON.stringify(vOg));
  check("espn-c4-maignan-og", vOg.og === true, JSON.stringify(vOg));
  globalThis.fetch = realFetch;
}

console.log("== verifyFeedGoal carries mscorer through (E2.1 e2e) ==");
// 9. Full feed path (stubbed bundle + details): Pirola claim confirms as Maignan OG, mid carried.
{
  const realFetch = globalThis.fetch;
  const bundle = { leagues: [{ name: "UEFA Europa League", ccode: "EUR", matches: [
    { id: 6112266, home: { name: "Olympiacos" }, away: { name: "AC Milan" }, status: { started: true, finished: false } },
  ] }] };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("matches?date=")) return { ok: true, json: async () => bundle };
    if (u.includes("matchDetails?matchId=6112266")) return { ok: true, json: async () => olyDet("35'", ev31) };
    return { ok: false, json: async () => null };
  };
  const v = await verifyFeedGoal({}, sc10, 31, "Olympiacos", "test.actor");
  check("feed-pirola-maignan", v.v === "confirmed" && v.why === "C1-minute-team" && v.mscorer === "Mike Maignan" && v.og === true && v.mid === 6112266, JSON.stringify(v));
  globalThis.fetch = realFetch;
}

console.log("== goalScorerRewrite (E2.1, caption + card) ==");
// 10. Pirola -> Maignan OG: the normal-goal first line is re-rendered as an own goal (dict Arabic for Maignan).
{
  const raw = "Lorenzo Pirola 31' — Goal for Olympiacos. Olympiacos 1–0 AC Milan. UEFA Europa League";
  const ar = toArabic(raw, "test");
  const card = { goal: { min: "31", player: pl("Lorenzo Pirola", "Olympiacos"), team: "أولمبياكوس", teamEn: "Olympiacos", side: "left", own: false }, sub: `${pl("Lorenzo Pirola", "Olympiacos")} (أولمبياكوس) في الدقيقة 31` };
  const out = goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Mike Maignan", true);
  const first = out.split("\n")[0];
  check("rewrite-pirola-first-line", first === "⚽ هدف عكسي! مايك ماينيان يسجل خطأ في مرماه لصالح أولمبياكوس في الدقيقة 31", first);
  check("rewrite-pirola-card-player", card.goal.player === "مايك ماينيان", JSON.stringify(card.goal));
  check("rewrite-pirola-card-own", card.goal.own === true, JSON.stringify(card.goal));
  check("rewrite-pirola-card-sub", card.sub === "هدف عكسي — مايك ماينيان لصالح أولمبياكوس في الدقيقة 31", card.sub);
}
// 11. Diogo -> Jota Silva: plain name swap (placeholder -> dict Arabic "جوتا سيلفا"), normal-goal form kept.
{
  const raw = "Diogo Silva 49' — Goal for Olympiacos. Olympiacos 2–0 AC Milan. UEFA Europa League";
  const ar = toArabic(raw, "test");
  const card = { goal: { min: "49", player: pl("Diogo Silva", "Olympiacos"), team: "أولمبياكوس", teamEn: "Olympiacos", side: "left", own: false }, sub: `${pl("Diogo Silva", "Olympiacos")} (أولمبياكوس) في الدقيقة 49` };
  const out = goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Jota Silva", false);
  const first = out.split("\n")[0];
  check("rewrite-jota-first-line", first === "⚽ هدف! جوتا سيلفا يسجل لـأولمبياكوس في الدقيقة 49", first);
  check("rewrite-jota-card-player", card.goal.player === "جوتا سيلفا", JSON.stringify(card.goal));
  check("rewrite-jota-card-own-false", card.goal.own === false, JSON.stringify(card.goal));
  check("rewrite-jota-card-sub", card.sub === "جوتا سيلفا (أولمبياكوس) في الدقيقة 49", card.sub);
}
// 12. Vázquez OG (unchanged): same name + same OG-ness -> byte-identical caption, card untouched.
{
  const raw = "Lucas Vázquez 65' — Own goal, for Barcelona. Real Madrid 0–1 Barcelona. La Liga";
  const ar = toArabic(raw, "test");
  const card = { goal: { min: "65", player: pl("Lucas Vázquez", "Barcelona"), team: "برشلونة", teamEn: "Barcelona", side: "right", own: true }, sub: `هدف عكسي — ${pl("Lucas Vázquez", "Barcelona")} لصالح برشلونة في الدقيقة 65` };
  const before = JSON.stringify(card);
  const out = goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Lucas Vázquez", true);
  check("rewrite-vazquez-unchanged", out === ar && JSON.stringify(card) === before, out.split("\n")[0]);
}
// 13. Normal goal (unchanged): same name, not an OG -> byte-identical.
{
  const raw = "Ayoub El Kaabi 70' — Goal for Olympiacos. Olympiacos 3–0 AC Milan. UEFA Europa League";
  const ar = toArabic(raw, "test");
  const card = { goal: { min: "70", player: pl("Ayoub El Kaabi", "Olympiacos"), team: "أولمبياكوس", teamEn: "Olympiacos", side: "left", own: false }, sub: `${pl("Ayoub El Kaabi", "Olympiacos")} (أولمبياكوس) في الدقيقة 70` };
  const before = JSON.stringify(card);
  const out = goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Ayoub El Kaabi", false);
  check("rewrite-normal-unchanged", out === ar && JSON.stringify(card) === before, out.split("\n")[0]);
}
// 14. OG with the right name already but wrong shape cannot happen via the actor (actor OG -> OG form);
//    the verified-OG + actor-OG + different-name case is a plain swap, line stays OG form.
{
  const raw = "Lorenzo Pirola 31' — Own goal, for Olympiacos. Olympiacos 1–0 AC Milan. UEFA Europa League";
  const ar = toArabic(raw, "test");
  // toArabic's OG branch calls pl(name) with NO team, so the real card carries the bare placeholder.
  const card = { goal: { min: "31", player: pl("Lorenzo Pirola"), team: "أولمبياكوس", teamEn: "Olympiacos", side: "left", own: true }, sub: `هدف عكسي — ${pl("Lorenzo Pirola")} لصالح أولمبياكوس في الدقيقة 31` };
  const out = goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Mike Maignan", true);
  const first = out.split("\n")[0];
  check("rewrite-og-name-swap", first === "⚽ هدف عكسي! مايك ماينيان يسجل خطأ في مرماه لصالح أولمبياكوس في الدقيقة 31", first);
  check("rewrite-og-name-swap-card", card.goal.player === "مايك ماينيان" && card.goal.own === true, JSON.stringify(card.goal));
}

console.log("== PLAYERS_AR hardening (E2.3) ==");
// 15. Jota Silva resolves from the dict FIRST (shadows any stale name cache — Lautaro Blanco pattern).
check("dict-jota-silva", pl("Jota Silva", "Olympiacos") === "جوتا سيلفا", pl("Jota Silva", "Olympiacos"));
check("dict-maignan", pl("Mike Maignan", "AC Milan") === "مايك ماينيان", pl("Mike Maignan", "AC Milan"));
// 16. "Diogo Silva" has no dict entry (it is not a real name here) — nothing legitimises it.
check("dict-no-diogo-silva", pl("Diogo Silva", "Olympiacos").startsWith("{{P:Diogo Silva"), pl("Diogo Silva", "Olympiacos"));
check("parseScore-sanity", (() => { const s = parseScore("Lorenzo Pirola 31' — Goal for Olympiacos. Olympiacos 1–0 AC Milan. UEFA Europa League"); return !!s && s.home === "Olympiacos" && s.hs === "1" && s.as === "0" && s.away === "AC Milan" && s.league === "UEFA Europa League"; })(), "");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
