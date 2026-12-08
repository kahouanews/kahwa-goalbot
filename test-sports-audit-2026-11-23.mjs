// Sports page morning audit, Mon 2026-11-23 — root-cause fixes.
//
// Incidents (all from the 87 posts in the 24 h window 22 Nov 08:35Z –
// 23 Nov 03:07Z, verified against live sources):
//  1. Atalanta–Inter: Esposito's 2nd goal posted TWICE — 20:17:45Z as
//     "فرانشيسكو بيو إسبوسيتو 33'" and 20:19:48Z as "بيو إسبوزيتو 32'".
//     True minute 32'. Root cause: PLAYERS_AR had "Pio Esposito" with
//     ز while the full name "Francesco Pio Esposito" was missing, so it
//     transliterated with س — two spellings defeated every dedupe layer
//     (evKey differs on name+minute; minScorerKey differs on the surname).
//  2. Atalanta–Inter: Sučić's 76' penalty (2-4) NEVER posted, and NO
//     Atalanta–Inter FT post exists at all. Root cause: fmFinishedRecs
//     only covered FM_FT_ONLY (Egypt), so the FT branch only saw the
//     match through mcDay — and Atalanta–Inter had NO lineup post, hence
//     no mcDay record. The FT branch never ran, so the missed-goal sweep
//     (which lives inside it) never ran either.
//  3. River–Lanús lineup: coach posted as "Uruguayan Football
//     Federation". Root cause: FotMob's coach field carried the
//     federation name and lineupRun took it verbatim — no validation
//     that a coach string is a person.
//  4. Marseille–Le Mans FT + several mustCover goal posts carry NO
//     competition line / comp hashtag. Root cause: LG_EN carries prefixed
//     names ("French Ligue 1", "Italian Serie A") and leagueAr did not
//     map them, so toArabic dropped the league (Latin check) on the
//     mustCover path while feed-path posts (bare names) had it.
//  5. Name-table gaps found by the audit: Djené Dakonam (feed sends the
//     reversed "Dakonam Ortega Djené"), Juan Cabal (rendered "Caballero"),
//     Eric Ramires (feed sends surname-only "Ramirez"), Lautaro Rivero
//     (feed sends typo "Lautaruo Rivero"), Santiago Beltrán (feed sends
//     "Sia Santiago Beltrán").
//  6. The ban guard blocked Sučić on BOTH paths independently: the bare
//     Arabic "بيتار" (Beitar) matched the first name of every player
//     called Petar, so isBanned() rejected the Sučić goal caption (feed
//     path line 2070 + mustCover mcPublish) — and would have rejected the
//     FT too, because its scorers block names Sučić. The club is now
//     matched as the full "بيتار القدس" only.
//  NOT an error (verified, kept as-is): "أليكس فينيسيوس" (Alix),
//  "جان فيركريس" (Vercruysse), "ألفادجو سيسيه" (Alphadjo) and
//  "باتريسيو ماسيني" (Patrizio) are the correct Arabic renderings —
//  they are locked in the dict for stability only. The ±1 live-minute
//  deltas (Cissé 62' vs 60', Muñoz 83' vs 82', Kessié 90+2' vs 90+1')
//  are live-feed vs official-minute tolerance; the FT post carries the
//  official minute. The Turkey 30' goal post's missing comp hashtag is
//  by-design hashtag rotation (tgChoose drops the official comp tag when
//  the whole tag set would repeat the previous post).
import { toArabic, resolve, leagueAr, minScorerKey, claimMinKeys, badCoachName, fmFinishedRecs, fmLgKey, mustCoverTick, mcGoalKey, isBanned } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ...vars, STATE, _store: store };
}

// ---------- (a) Esposito: both spellings render with ز, one surname key ----------
// 2026-12-08 (Q-071 fix round): PLAYERS_AR now carries the full name with ز
// too (worker.js:91 'Francesco Pio Esposito':'فرانشيسكو بيو إسبوزيتو'), so
// both renderings use ز — the س/ز split that defeated dedupe on 23 Nov is gone.
{
  const ar33 = toArabic("GOAL! 33' — Francesco Pio Esposito scores for Inter. Atalanta 0–2 Inter. Serie A", "test");
  const ar32 = toArabic("GOAL! 32' — Pio Esposito scores for Inter. Atalanta 0–2 Inter. Serie A", "test");
  check("Esposito 33' caption renders full name with ز", ar33 && ar33.includes("فرانشيسكو بيو إسبوزيتو"), String(ar33));
  check("Esposito 32' caption renders short name with ز (not س)", ar32 && ar32.includes("بيو إسبوزيتو") && !ar32.includes("إسبوسيتو"), String(ar32));
  const k33 = minScorerKey("goal", ar33), k32 = minScorerKey("goal", ar32);
  check("minScorerKey collides across the س/ز spellings", k33 && k33 === k32, `${k33} vs ${k32}`);
}

// ---------- (b) claimMinKeys: the 33' post blocks the 32' duplicate ----------
{
  const env = makeEnv();
  const ar33 = toArabic("GOAL! 33' — Francesco Pio Esposito scores for Inter. Atalanta 0–2 Inter. Serie A", "test");
  const ar32 = toArabic("GOAL! 32' — Pio Esposito scores for Inter. Atalanta 0–2 Inter. Serie A", "test");
  const first = await claimMinKeys(env, "goal", ar33, "test", 6 * 3600);
  check("33' goal claims its minute keys", Array.isArray(first) && first.length > 0, JSON.stringify(first));
  const second = await claimMinKeys(env, "goal", ar32, "test", 6 * 3600);
  check("32' rendering of the SAME goal is blocked as a duplicate", second === null, JSON.stringify(second));
  // A different scorer one minute apart must NOT collide (the class-12 guard).
  const other = toArabic("GOAL! 35' — Eljif Elmas scores for Atalanta. Atalanta 1–2 Inter. Serie A", "test");
  const third = await claimMinKeys(env, "goal", other, "test", 6 * 3600);
  check("different scorer at 35' still claims (no false collision)", Array.isArray(third) && third.length > 0, JSON.stringify(third));
}

// ---------- (c) name-table fixes resolve to the corrected Arabic ----------
{
  const env = makeEnv();
  const cases = [
    ["Francesco Pio Esposito", "فرانشيسكو بيو إسبوزيتو"],
    ["Pio Esposito", "بيو إسبوزيتو"],
    ["Djené Dakonam", "دجينيه داكونام"],
    ["Dakonam Ortega Djené", "دجينيه داكونام"],
    ["Juan Cabal", "خوان كابال"],
    ["Juan Caballero", "خوان كابال"],
    ["Eric Ramires", "إيريك راميريس"],
    ["Ramirez", "راميريس"],
    ["Lautaro Rivero", "لاوتارو ريفيرو"],
    ["Lautaruo Rivero", "لاوتارو ريفيرو"],
    ["Santiago Beltrán", "سانتياغو بيلتران"],
    ["Sia Santiago Beltrán", "سانتياغو بيلتران"],
    ["Jean Vercruysse", "جان فيركريس"],
    ["Alix Vinicius", "أليكس فينيسيوس"],
    ["Alphadjo Cissé", "ألفادجو سيسيه"],
    ["Leonardo Ponzio", "ليوناردو بونزيو"],
    ["Franck Kessié", "فرانك كيسي"],
    ["Pau Navarro", "باو نافارو"],
  ];
  for (const [latin, ar] of cases) {
    const got = await resolve(`{{P:${latin}}}`, env);
    check(`resolve ${latin} -> ${ar}`, got === ar, String(got));
  }
}

// ---------- (d) leagueAr maps the LG_EN prefixed names ----------
{
  const cases = [
    ["French Ligue 1", "الدوري الفرنسي"], ["Italian Serie A", "الدوري الإيطالي"],
    ["Spanish La Liga", "الدوري الإسباني"], ["English Premier League", "الدوري الإنجليزي"],
    ["German Bundesliga", "الدوري الألماني"], ["Brazilian Serie A", "الدوري البرازيلي"],
    ["FIFA World Cup Qualification", "تصفيات كأس العالم"],
    ["CONCACAF Nations League", "دوري أمم الكونكاكاف"],
  ];
  for (const [en, ar] of cases) check(`leagueAr ${en} -> ${ar}`, leagueAr(en) === ar, String(leagueAr(en)));
  const ft = toArabic("🏁 FULLTIME. Atalanta 4–4 Inter. Italian Serie A", "mustcover");
  check("mustCover FT caption carries the competition line", ft && ft.includes("🏆 الدوري الإيطالي"), String(ft));
  // toArabic leaves #[[...]] placeholders; resolve() materialises them as #tags.
  check("mustCover FT caption carries the comp hashtag placeholder", ft && ft.includes("#[[الدوري الإيطالي]]"), String(ft));
  const ftResolved = await resolve(ft, makeEnv());
  check("resolved FT caption carries the comp hashtag", ftResolved && ftResolved.includes("#الدوري_الإيطالي"), String(ftResolved));
  check("fmLgKey Serie A/ITA -> ita.1", fmLgKey("Serie A", "ITA") === "ita.1");
}

// ---------- (e) coach validation rejects federation names ----------
{
  check("badCoachName rejects 'Uruguayan Football Federation'", badCoachName("Uruguayan Football Federation") === true);
  check("badCoachName rejects 'Fédération Française de Football'", badCoachName("Fédération Française de Football") === true);
  check("badCoachName rejects empty coach", badCoachName("") === true);
  check("badCoachName accepts a real coach", badCoachName("Leonardo Ponzio") === false);
  check("badCoachName accepts Mauricio Pellegrino", badCoachName("Mauricio Pellegrino") === false);
}

// ---------- (f/g) fmFinishedRecs + mustCoverTick: the Atalanta–Inter recovery ----------
// Canned FotMob data: Atalanta 4–4 Inter, finished, KO 2 h ago (inside the
// 5 h FT freshness window), NO lineup record anywhere. Seven of the eight
// goals are pre-claimed as already posted; Sučić 76' is the missing one.
const FM_ID = "9999991";
const KO_MS = Date.now() - 2 * 3600 * 1000;
const KO_ISO = new Date(KO_MS).toISOString();
const KO_YMD = KO_ISO.slice(0, 10).replace(/-/g, "");
// Verified against LIVE FotMob matchDetails for Atalanta–Inter (match
// 5749751, 22 Nov 2026): timeStr is a bare NUMBER (no apostrophe) except
// stoppage time, which is the string '90 + 1' — the sweep's smin strips
// whitespace, so "90+1'" renders correctly. Note FotMob says De
// Ketelaere's 2nd was 81' (the page posted 80' from the live feed) and
// Kessié 90+1' (page: 90+2') — the live-vs-official ±1 tolerance.
const GOALS = [
  { time: 16, timeStr: 16, player: "Francesco Pio Esposito", isHome: false, hs: 0, as: 0 },
  { time: 32, timeStr: 32, player: "Francesco Pio Esposito", isHome: false, hs: 0, as: 1 },
  { time: 35, timeStr: 35, player: "Eljif Elmas", isHome: true, hs: 0, as: 2 },
  { time: 52, timeStr: 52, player: "Francesco Pio Esposito", isHome: false, hs: 1, as: 2 },
  { time: 72, timeStr: 72, player: "Charles De Ketelaere", isHome: true, hs: 1, as: 3 },
  { time: 76, timeStr: 76, player: "Petar Sučić", isHome: false, hs: 2, as: 3, pen: true },
  { time: 81, timeStr: 81, player: "Charles De Ketelaere", isHome: true, hs: 2, as: 4 },
  { time: 90, timeStr: "90 + 1", player: "Franck Kessié", isHome: true, hs: 3, as: 4, pen: true },
];
const bundleFor = (dateYmd) => dateYmd === KO_YMD
  ? { leagues: [{ name: "Serie A", ccode: "ITA", matches: [{ id: +FM_ID, status: { finished: true, cancelled: false, utcTime: KO_ISO }, home: { name: "Atalanta" }, away: { name: "Inter" } }] }] }
  : { leagues: [] };
const detFor = () => ({
  header: { status: { finished: true, cancelled: false }, teams: [{ name: "Atalanta", score: 4 }, { name: "Inter", score: 4 }] },
  general: { matchTimeUTCDate: KO_ISO },
  content: {
    matchFacts: {
      events: {
        events: GOALS.map((g) => ({
          type: "Goal", time: g.time, timeStr: g.timeStr, overloadTime: g.time,
          player: { name: g.player }, isHome: g.isHome, isGoal: true,
          homeScore: g.hs, awayScore: g.as,
          goalDescription: g.pen ? "Penalty" : undefined, suffix: g.pen ? "Pen" : undefined,
        })),
      },
    },
  },
});
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/api/data/matches?date=")) return { ok: true, json: async () => bundleFor(u.split("date=")[1]) };
  if (u.includes("/api/data/matchDetails?matchId=")) return { ok: true, json: async () => detFor() };
  return { ok: false, json: async () => null };
};
try {
  // (f) fmFinishedRecs finds the finished Serie A match with no lineup…
  {
    const env = makeEnv();
    const recs = await fmFinishedRecs(env, [KO_YMD]);
    check("fmFinishedRecs returns finished Serie A match (no lineup needed)", recs.some((r) => r.fmId === FM_ID), JSON.stringify(recs.map((r) => r.fmId)));
  }
  // …and skips it once its FT is already posted (mcft:). A match whose FT
  // the feed already posted (ev:ft:) is deliberately NOT skipped here —
  // the FT branch still has to run its missed-goal sweep for it.
  {
    const env = makeEnv();
    await env.STATE.put(`mcft:${FM_ID}`, "1");
    const recs = await fmFinishedRecs(env, [KO_YMD]);
    check("fmFinishedRecs skips a match whose FT is already posted (mcft:)", !recs.some((r) => r.fmId === FM_ID), JSON.stringify(recs.map((r) => r.fmId)));
    const env2 = makeEnv();
    await env2.STATE.put(`ev:ft:fm${FM_ID}`, "1");
    const recs2 = await fmFinishedRecs(env2, [KO_YMD]);
    check("fmFinishedRecs still returns a match whose FT the feed posted (sweep must run)", recs2.some((r) => r.fmId === FM_ID), JSON.stringify(recs2.map((r) => r.fmId)));
  }
  // (f2) the ban guard must not block a player called Petar — the bare
  // "بيتار" matched every Petar, so Sučić's goal (and the FT naming him)
  // was blocked on BOTH paths. The club stays banned as "بيتار القدس".
  {
    check("isBanned does NOT block a Petar Sučić goal", isBanned("⚽ هدف! بيتار سوتشيتش يسجل لإنتر ميلان في الدقيقة 76") === false);
    check("isBanned does NOT block Petar Musa", isBanned("بيتار موسى يسجل") === false);
    check("isBanned still blocks Beitar Jerusalem", isBanned("بيتار القدس يفوز على مكابي تل أبيب") === true);
    check("isBanned still blocks Maccabi Tel Aviv", isBanned("مكابي تل أبيب") === true);
    const ftWithSucic = toArabic("🏁 FULLTIME. Atalanta 4–4 Inter. Italian Serie A", "mustcover");
    check("isBanned does NOT block an FT naming Sučić in its scorers", isBanned(ftWithSucic + "\nبيتار سوتشيتش 76'") === false);
  }
  // (g) mustCoverTick dry-run: the sweep re-posts the missing Sučić goal
  // and the FT posts — the exact recovery the live match never got.
  {
    const env = makeEnv();
    const evsAsc = [...GOALS].sort((a, b) => a.time - b.time);
    for (let si = 0; si < evsAsc.length; si++) {
      if (evsAsc[si].player === "Petar Sučić") continue; // the missing one
      const sg = { timeStr: evsAsc[si].timeStr, time: evsAsc[si].time, overloadTime: evsAsc[si].time, player: { name: evsAsc[si].player }, isHome: evsAsc[si].isHome, homeScore: evsAsc[si].hs, awayScore: evsAsc[si].as };
      await env.STATE.put(mcGoalKey(FM_ID, sg, "Atalanta", "Inter", si), "1");
    }
    const out = await mustCoverTick(env, true);
    const swept = out.filter((o) => o.kind === "goal" && o.sweep);
    check("sweep re-posts exactly one missing goal", swept.length === 1, JSON.stringify(swept));
    check("swept goal is Sučić 76' (pen)", swept.length === 1 && swept[0].player === "Petar Sučić" && swept[0].min === "76", JSON.stringify(swept));
    const ft = out.filter((o) => o.kind === "ft");
    check("FT posts for the finished match", ft.length === 1 && ft[0].posted === true, JSON.stringify(ft));
    check("no duplicate FT/goal out entries for the same match", out.filter((o) => o.fmId === FM_ID).length === 2, JSON.stringify(out));
  }
  // (g2) when the feed already posted the FT, mustCover still sweeps the
  // missing goal but does not re-post the FT.
  {
    const env = makeEnv();
    await env.STATE.put(`ev:ft:fm${FM_ID}`, "1");
    const evsAsc = [...GOALS].sort((a, b) => a.time - b.time);
    for (let si = 0; si < evsAsc.length; si++) {
      if (evsAsc[si].player === "Petar Sučić") continue;
      const sg = { timeStr: evsAsc[si].timeStr, time: evsAsc[si].time, overloadTime: evsAsc[si].time, player: { name: evsAsc[si].player }, isHome: evsAsc[si].isHome, homeScore: evsAsc[si].hs, awayScore: evsAsc[si].as };
      await env.STATE.put(mcGoalKey(FM_ID, sg, "Atalanta", "Inter", si), "1");
    }
    const out = await mustCoverTick(env, true);
    const swept = out.filter((o) => o.kind === "goal" && o.sweep);
    check("feed-FT case: sweep still re-posts the missing goal", swept.length === 1 && swept[0].player === "Petar Sučić", JSON.stringify(swept));
    const ft = out.filter((o) => o.kind === "ft");
    check("feed-FT case: FT is skipped, not duplicated", ft.length === 1 && ft[0].skip === "feed-ft", JSON.stringify(ft));
  }
} finally {
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
