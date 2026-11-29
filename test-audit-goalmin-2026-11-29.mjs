// test-audit-goalmin-2026-11-29.mjs — audit Pass A (E2 score key, E1/E5
// minute arbitration + recheck, E6 HT hold + HT-confirm) for kahwa-goalbot.
// Design: ~/workspace/kahwa-project/audit-passA-fix-2026-11-29/STATUS-BLOCKED.md
// (trio-convergent: Opus + Fable + GPT-6.2, implemented 29 Nov 2026).
//
// Cases (real values where they exist):
//   Gomes (Ipswich–Villa, 28 Nov): FotMob 27', press 26' — the goal post
//     went out at 27', the re-fire after midnight (01:01 CET, next UTC day)
//     must collide on the SCORE key, never re-post.
//   Kabongo (Plzen–Benfica, 26 Nov): brace 44'/46' — two posts, two keys;
//     FotMob's live 45' for the first goal arbitrates to 44' (ESPN/press).
//   Sučić 45+3': a first-half stoppage goal decided at HT confirms on the
//     header score instead of holding in U3/U4.
//   VAR: a disallowed goal then a real goal at the SAME score posts (the
//     real one claims the :b key); a ±1 re-report of the same goal does not.
//   HT hold: the HT post waits ≤8 min for a pending first-half goal, then
//     releases (ht_order_release / ht_gate_timeout), never lost to stale_drop.
//   Index-only policy: a corrected minute NEVER re-fires or edits a caption
//     (GOAL_MIN_EDIT rejected by Momo) — the recheck corrects HT/FT
//     rendering in-memory per composition only.
//
// Run: node test-audit-goalmin-2026-11-29.mjs
import {
  claimGoalScoreKey, goalEvKey, goalEvKeyOld, evClaimTtl, claimHeld,
  claimOnce, espnPressMinuteX, htGoalGate, htGoalGateMc, goalMinRecheck,
  verifyGoalDecide, postedGoalKey, fmScorersFrom, claimMinKeys, evMinKey,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "PASS" : "FAIL") + " — " + name + (ok ? "" : " " + extra)); ok ? pass++ : fail++; };
function makeEnv(vars = {}) {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
    putBatched: async (k, v) => { store.set(k, v); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
  };
  return { ...vars, STATE: kv, _store: store };
}
const BASE_ENV = {
  KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200",
  ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make",
};
const FM_GOMES = "6120001"; // Ipswich–Villa (synthetic id; the goal/score are the real 28 Nov values)
const FM_GOMES_GATE = "6120002"; // same-match shape, fresh id (CLAIM_MEM is module-level: one process, one claim per key)
const FM_PLZEN = "6112282"; // Viktoria Plzen–Benfica, 26 Nov (real)
const FM_PLZEN2 = "6112283"; // same-minute test, fresh id (CLAIM_MEM: A7 already claimed 1-0 for FM_PLZEN)

// ---------- A. E2: the score key (Gomes 27'->26', VAR, brace, TTL) ----------
{
  const env = makeEnv(BASE_ENV);
  const c1 = await claimGoalScoreKey(env, FM_GOMES, "1-0", "27", "feed");
  check("A1 Gomes first post claims the score key ev:goal:fm<id>:1-0", c1.ok === true && c1.key === "ev:goal:fm" + FM_GOMES + ":1-0", JSON.stringify(c1));
  check("A2 the score claim stores the minute as its value (feed:27)", (await env.STATE.get(c1.key)) === "feed:27", String(await env.STATE.get(c1.key)));
  const c2 = await claimGoalScoreKey(env, FM_GOMES, "1-0", "26", "feed");
  check("A3 Gomes re-fire at the corrected 26' collides (|27-26|<=3): no re-post", c2.ok === false && c2.why === "dup_goal_corrected" && c2.oldMin === 27, JSON.stringify(c2));
  check("A4 the re-fire claims NOTHING new (only the one score key exists)", [...env._store.keys()].filter((k) => k.startsWith("ev:goal:fm" + FM_GOMES)).length === 1, [...env._store.keys()].join(","));
}
{
  const env = makeEnv(BASE_ENV); // migration: pre-deploy post holds only the minute key
  await claimOnce(env, goalEvKeyOld(FM_GOMES, "27"), 21600, "feed:27");
  const c = await claimGoalScoreKey(env, FM_GOMES, "1-0", "27", "feed");
  check("A5 migration read: pre-deploy minute key held -> dup_migrated, no score claim", c.ok === false && c.why === "dup_migrated", JSON.stringify(c));
  check("A6 migration: the score key was NOT claimed (deploy boundary cannot double-post)", (await claimHeld(env, goalEvKey(FM_GOMES, "1-0"))).held === false);
}
{
  const env = makeEnv(BASE_ENV); // VAR: disallowed goal, then a real goal at the SAME score
  const d1 = await claimGoalScoreKey(env, FM_PLZEN, "1-0", "44", "feed");
  check("A7 VAR first goal (later disallowed) claims 1-0", d1.ok === true && d1.key === "ev:goal:fm" + FM_PLZEN + ":1-0", JSON.stringify(d1));
  const d2 = await claimGoalScoreKey(env, FM_PLZEN, "1-0", "48", "feed");
  check("A8 VAR real goal, same score, 4' later (|48-44|>3): posts on the :b key", d2.ok === true && d2.key === "ev:goal:fm" + FM_PLZEN + ":1-0:b" && d2.disallowed === true, JSON.stringify(d2));
  const d3 = await claimGoalScoreKey(env, FM_PLZEN, "1-0", "45", "feed");
  check("A9 VAR same goal re-reported 1' off (|45-44|<=3): suppressed, no third key", d3.ok === false && d3.why === "dup_goal_corrected", JSON.stringify(d3));
}
{
  const env = makeEnv(BASE_ENV); // Kabongo brace + two goals, same minute
  const b1 = await claimGoalScoreKey(env, FM_PLZEN, "3-0", "44", "mustcover");
  const b2 = await claimGoalScoreKey(env, FM_PLZEN, "4-0", "46", "mustcover");
  check("A10 Kabongo brace 44'/46': two posts, two different score keys", b1.ok === true && b2.ok === true && b1.key !== b2.key, b1.key + " / " + b2.key);
  const s1 = await claimGoalScoreKey(env, FM_PLZEN2, "1-0", "30", "feed");
  const s2 = await claimGoalScoreKey(env, FM_PLZEN2, "1-1", "30", "feed");
  check("A11 two goals, same minute, different scores: both post", s1.ok === true && s2.ok === true && s1.key !== s2.key, s1.key + " / " + s2.key);
}
{
  check("A12 goal seal TTL is 48h (172800), not 6h", evClaimTtl("goal") === 172800, String(evClaimTtl("goal")));
  check("A13 HT/FT/red seals stay 6h (21600)", evClaimTtl("ht") === 21600 && evClaimTtl("ft") === 21600 && evClaimTtl("red") === 21600, [evClaimTtl("ht"), evClaimTtl("ft"), evClaimTtl("red")].join(","));
}

// ---------- B. E1/E5: minute keys take the fixture KO day ----------
{
  const ar = "⚽ هدف! مورغان غوميز يسجل لإيبسويتش في الدقيقة 27\n🔸 إيبسويتش: 1\n🔸 أستون فيلا: 0";
  check("B1 evMinKey embeds the passed event day", evMinKey("goal", ar, "2026-11-28").includes("2026-11-28"), evMinKey("goal", ar, "2026-11-28"));
  const env = makeEnv(BASE_ENV);
  const keys = await claimMinKeys(env, "goal", ar, "feed", 172800, "1-0", "2026-11-28");
  check("B2 claimMinKeys(eventDay=KO day) claims keys (day-scoped — see B4)", Array.isArray(keys) && keys.length > 0, JSON.stringify(keys));
  const dup = await claimMinKeys(env, "goal", ar, "feed", 172800, "1-0", "2026-11-28");
  check("B3 same fixture day re-fire: minute keys collide (dup)", dup === null, JSON.stringify(dup));
  const nextDay = await claimMinKeys(env, "goal", ar, "feed", 172800, "1-0", "2026-11-29");
  check("B4 a different day keys differently (the day scope is real — disjoint key sets)", Array.isArray(nextDay) && nextDay.length > 0 && nextDay.every((k) => !keys.includes(k)), JSON.stringify(nextDay));
}

// ---------- C. E1/E5: goalMinRecheck (Kabongo live-wrong 45' -> 44') ----------
const espnD = (min, team, extra = {}) => ({ clock: { displayValue: `${min}'` }, team: { displayName: team }, scoringPlay: true, ...extra });
const espnScoreboard = (lg) => {
  if (lg === "uefa.europa") return { events: [
    { id: "401915518", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Viktoria Plzen" } }, { homeAway: "away", team: { displayName: "Benfica" } }] }] },
  ] };
  return { events: [] };
};
const espnSummary = (eventId) => {
  if (eventId === "401915518") return [espnD(30, "Viktoria Plzen"), espnD(43, "Viktoria Plzen"), espnD(44, "Viktoria Plzen"), espnD(46, "Viktoria Plzen")];
  return [];
};
globalThis.fetch = async (u) => {
  u = String(u);
  if (u.includes("site.api.espn.com")) {
    if (u.includes("/scoreboard")) { const lg = u.split("/soccer/")[1].split("/scoreboard")[0]; return { ok: true, status: 200, json: async () => espnScoreboard(lg) }; }
    if (u.includes("/summary")) { const id = new URL(u).searchParams.get("event"); return { ok: true, status: 200, json: async () => ({ header: { competitions: [{ details: espnSummary(id) }] } }) }; }
  }
  return { ok: false, status: 404, json: async () => ({}) };
};
const goalEv = (time, isHome, player, hs, as, extra = {}) => ({
  time, timeStr: time, type: "Goal", isHome, player: { id: 1, name: player },
  homeScore: hs, awayScore: as, ...extra,
});
const detFor = (events, clockShort, hs, as, home, away, finished = false) => ({
  header: {
    status: { started: true, ongoing: !finished, finished, cancelled: false, liveTime: { short: clockShort, long: clockShort } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
const PLZEN_DET_LIVE45 = detFor([ // FotMob LIVE at post time: first Kabongo goal at 45' (final: 44')
  goalEv(30, true, "Patrik Hrošovský", 0, 0),
  goalEv(43, true, "Prince Adu", 1, 0),
  goalEv(45, true, "Christophe Kabongo", 2, 0),
  goalEv(46, true, "Christophe Kabongo", 3, 0),
], "47'", 4, 0, "Viktoria Plzen", "Benfica");
const SC_PLZEN = { home: "Viktoria Plzen", away: "Benfica", hs: 4, as: 0, league: "UEFA Europa League" };
const postedLiveWrong = new Map([
  [postedGoalKey("Viktoria Plzen", "Patrik Hrošovský"), ["30"]],
  [postedGoalKey("Viktoria Plzen", "Prince Adu"), ["43"]],
  [postedGoalKey("Viktoria Plzen", "Christophe Kabongo"), ["45", "46"]],
]);
{
  const env = makeEnv(BASE_ENV);
  const out = await goalMinRecheck(env, FM_PLZEN, postedLiveWrong, SC_PLZEN);
  const kab = out.get(postedGoalKey("Viktoria Plzen", "Christophe Kabongo"));
  check("C1 goalMinRecheck: Kabongo live-wrong 45' arbitrates to 44' (ESPN/press)", Array.isArray(kab) && kab[0] === "44" && kab[1] === "46", JSON.stringify(kab));
  check("C2 goalMinRecheck: agreed minutes untouched (30'/43'/46')", out.get(postedGoalKey("Viktoria Plzen", "Patrik Hrošovský"))[0] === "30" && out.get(postedGoalKey("Viktoria Plzen", "Prince Adu"))[0] === "43", JSON.stringify([...out.entries()]));
  check("C3 goalMinRecheck returns a NEW map (input untouched — the correction is per-composition)", postedLiveWrong.get(postedGoalKey("Viktoria Plzen", "Christophe Kabongo"))[0] === "45", JSON.stringify(postedLiveWrong.get(postedGoalKey("Viktoria Plzen", "Christophe Kabongo"))));
  const fbFixed = fmScorersFrom(PLZEN_DET_LIVE45, { home: "Viktoria Plzen", away: "Benfica", hs: "4", as: "0" }, out);
  check("C4 HT/FT shows the corrected minute: Kabongo 44', no 45'", !!fbFixed && fbFixed.blk.includes("44'") && !fbFixed.blk.includes("45'"), fbFixed ? fbFixed.blk : "null");
  const fbRaw = fmScorersFrom(PLZEN_DET_LIVE45, { home: "Viktoria Plzen", away: "Benfica", hs: "4", as: "0" }, postedLiveWrong);
  check("C5 without the recheck the HT would still show the wrong 45' (the recheck is the fix)", !!fbRaw && fbRaw.blk.includes("45'"), fbRaw ? fbRaw.blk : "null");
}
{
  const env = makeEnv(BASE_ENV);
  const px = await espnPressMinuteX(env, { home: "Viktoria Plzen", away: "Benfica", hs: 3, as: 0, league: "UEFA Europa League" }, "45", "Viktoria Plzen");
  check("C6 espnPressMinuteX returns {min, why}: 45'->44' applied (ordinal 3)", px.min === "44" && px.why === "applied", JSON.stringify(px));
  const px2 = await espnPressMinuteX(env, { home: "Viktoria Plzen", away: "Benfica", hs: 4, as: 0, league: "UEFA Europa League" }, "46", "Viktoria Plzen");
  check("C7 espnPressMinuteX agree: 46' stays, why=agree", px2.min === null && px2.why === "agree", JSON.stringify(px2));
}

// ---------- D. E6: HT-confirm (Sučić 45+3') + HT hold ----------
const SUCIC_DET = detFor([ // header already 1-2 at HT; the 45+3' goal has NOT landed in FotMob's events yet (lag)
  goalEv(16, false, "Francesco Pio Esposito", 0, 0),
  goalEv(35, true, "Eljif Elmas", 0, 1),
], "HT", 1, 2, "Atalanta", "Inter");
{
  const sc = { home: "Atalanta", away: "Inter", hs: 1, as: 2, league: "Serie A" };
  const v = verifyGoalDecide(SUCIC_DET, sc, "45+3", "Inter", "Petar Sučić");
  check("D1 Sučić 45+3' at HT confirms on the header score (C1-ht-header-score)", v.v === "confirmed" && v.why === "C1-ht-header-score" && v.score === "1-2", JSON.stringify(v));
  const v2 = verifyGoalDecide(detFor([
    goalEv(16, false, "Francesco Pio Esposito", 0, 0),
    goalEv(35, true, "Eljif Elmas", 0, 1),
  ], "HT", 1, 1, "Atalanta", "Inter"), sc, "45+3", "Inter", "Petar Sučić");
  check("D2 header does NOT include the goal (1-1 vs claimed 1-2): NOT confirmed", v2.v !== "confirmed", JSON.stringify(v2));
  const v3 = verifyGoalDecide(SUCIC_DET, sc, "44", "Inter", "Petar Sučić");
  check("D3 non-stoppage minute (44') at HT: the HT-confirm rule does not fire", v3.why !== "C1-ht-header-score", JSON.stringify(v3));
}
{
  const env = makeEnv(BASE_ENV); // HT 1-0, the goal NOT posted yet
  const g1 = await htGoalGate(env, FM_GOMES_GATE, "1-0", 2);
  check("D4 HT hold: goal missing + HT 2 min old -> hold", g1.hold === true && g1.released === false, JSON.stringify(g1));
  const g2 = await htGoalGate(env, FM_GOMES_GATE, "1-0", 9);
  check("D5 HT hold timeout: goal missing + HT 9 min old -> release (ht_order_release)", g2.hold === false && g2.released === true, JSON.stringify(g2));
  const g3 = await htGoalGate(env, FM_GOMES_GATE, "0-0", 1);
  check("D6 HT 0-0 passes the gate straight away", g3.hold === false && g3.released === false, JSON.stringify(g3));
  await claimOnce(env, goalEvKey(FM_GOMES_GATE, "1-0"), 172800, "feed:27");
  const g4 = await htGoalGate(env, FM_GOMES_GATE, "1-0", 1);
  check("D7 HT gate releases at once when the goal's score key is claimed", g4.hold === false && g4.released === false, JSON.stringify(g4));
}
{
  const env = makeEnv(BASE_ENV); // mustCover wrapper: durable htwait clock
  const m1 = await htGoalGateMc(env, FM_GOMES_GATE, "1-0");
  check("D8 htGoalGateMc first sight: hold + htwait marker set", m1.hold === true && (await env.STATE.get("htwait:" + FM_GOMES_GATE)) != null, JSON.stringify(m1));
  await env.STATE.put("htwait:" + FM_GOMES_GATE, String(Date.now() - 9 * 60000));
  const m2 = await htGoalGateMc(env, FM_GOMES_GATE, "1-0");
  check("D9 htGoalGateMc after 9 min: release (ht_gate_timeout)", m2.hold === false && m2.released === true, JSON.stringify(m2));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
