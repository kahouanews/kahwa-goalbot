// test-fwave-verify-2026-11-27.mjs — F-WAVE verify family (group gb-verify).
//
// Fixes (base main 28d2402c, worker.js blob 84a23681):
//   F-1  verifyPenDecide matched a SCORED penalty (type "Penalty") as a
//        missed one; the P6-pen-scored contradiction needed the SAME named
//        player. Now: confirm on MissedPenalty only; contradict on ANY
//        scored penalty at the minute/team (Penalty event, or a
//        penalty-marked Goal) even when the player is unnamed.
//   F-2  verifyVarDecide contradicted on ANY goal at the minute, no team /
//        player check. Now: the standing goal must match the claimed team
//        (fmSideK2; optional team param, threaded through verifyFeedVar)
//        AND the player when named.
//   F-8 + P0-E  verifyVarDecide confirmed a wholly invented VAR on absence
//        (C6-var-no-goal, incl. finished matches with no settle). Now:
//        confirm only on a positive VAR trace; hold (U6-var-unconfirmed)
//        on absence.
//   P0-F  verifyRedDecide / verifyPenDecide contradicted on finished +
//        unlisted, assuming a complete event list — FotMob's finished
//        snapshot lags at the whistle. Now: hold (U6-red/pen-unlisted).
//   P0-A  orientation inferred from "!= home" (detHomeIsScHome =
//        !detHomeK || detHomeK === homeK): a short-name header
//        (Newcastle vs Newcastle United) flipped every goal's side.
//        Now: three-way fmOrient (home / away / unknown -> hold U6-
//        orientation-unknown), resolved from the other header team when
//        it matches exactly; applied in verifyGoalDecide, verifyFtDecide,
//        verifyHtDecide and fmSideK2 (red/pen/var).
//   P0-D  verifyEspnGoal treated a missing scoringPlay as a goal
//        (d.scoringPlay !== false). Now: require scoringPlay === true,
//        in verifyEspnGoal and espnPressMinute.
//   P1-I  verifyGoalDecide returned score from two sources (stoppage
//        alias: CLAIMED hs-as; C1: FotMob-derived ph-pa). Now: the alias
//        returns the FotMob-derived post-goal score, and only confirms
//        when FotMob supplies score fields (else U6-score-unavailable,
//        like C1's N-P0-1 rule).
//   P1-J  DROPPED with evidence (2026-11-27, A/B regression): the flip
//        was implemented, then reverted — it broke 5 checks in two audit
//        files (test-audit-e2 espn-c4-maignan-og x3; test-audit-press-
//        minutes A2/B2 Durán). Both fixtures model REAL matches with real
//        ESPN event ids and file the OG under the CREDITED team (E2:
//        Maignan OG entry team="Olympiacos", participants=[Maignan];
//        press-minutes: Javi Vázquez OG entry team="Celtic", credited
//        to Celtic) — exactly like FotMob; game data for the same match
//        agrees ("Goal · Olympiacos — Mike Maignan Own Goal"). ESPN's
//        d.team IS the credited team for OGs, so there is nothing to
//        flip. G1/G3 below pin the no-flip behaviour (an OG confirms on
//        d.team as-is, and counts toward the credited team's ordinal).
//
// Pure decider tests use canned FotMob matchDetails (no live calls);
// the ESPN tests stub global fetch (scoreboard + summary). Run:
//   node test-fwave-verify-2026-11-27.mjs
import {
  verifyGoalDecide, verifyFtDecide, verifyHtDecide,
  verifyRedDecide, verifyPenDecide, verifyVarDecide,
  verifyEspnGoal, espnPressMinute,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const vstr = (v) => JSON.stringify(v);

// ---------- Canned FotMob matchDetails ----------
const det = (status, teams, events, lineup) => ({
  header: { status, teams },
  content: { matchFacts: { events: { events: events || [] } }, ...(lineup ? { lineup } : {}) },
});
const goalEv = (time, player, isHome, hs = 0, as = 0, extra = {}) => ({ type: "Goal", time, overloadTime: 0, isHome, homeScore: hs, awayScore: as, player: { name: player }, ...extra });
const live = (short, finished = false) => ({ cancelled: false, started: true, finished, ongoing: !finished, liveTime: { short, long: "", maxTime: 90 } });
const NEW = { home: "Newcastle", away: "Brentford" }; // feed short name
const NEW_FM = [{ name: "Newcastle United", score: 2 }, { name: "Brentford", score: 0 }]; // FotMob full name
const CRB = { home: "CR Belouizdad", away: "CS Constantine" };
const MCA = { home: "MC Alger", away: "JS Kabylie" };

// ---------- P0-A: orientation ----------
console.log("== P0-A orientation ==");
{
  // A1: feed "Newcastle" 2-0 Brentford, goal 60' for Newcastle; FotMob
  // header team[0] is "Newcastle United". Baseline flips the side:
  // hasMatch fails, so the real goal settles unconfirmed (U3-settle)
  // instead of confirming.
  const d = det(live("65'"), NEW_FM, [
    goalEv(20, "A. Player", true, 0, 0),
    goalEv(60, "B. Player", true, 1, 0),
  ]);
  const v = verifyGoalDecide(d, { ...NEW, hs: "2", as: "0" }, 60, "Newcastle");
  check("A1 short-name home goal confirms (C1-minute-team)", v.v === "confirmed" && v.why === "C1-minute-team", vstr(v));
}
{
  // A2: same fixture, FT 2-0 claimed. Baseline: P4-score-mismatch (the
  // fallback goal count is read on flipped sides).
  const d = det(live("FT", true), NEW_FM, [
    goalEv(20, "A. Player", true, 0, 0),
    goalEv(60, "B. Player", true, 1, 0),
  ]);
  const v = verifyFtDecide(d, { ...NEW, hs: "2", as: "0" });
  check("A2 short-name FT confirms (C3-final-score)", v.v === "confirmed" && v.why === "C3-final-score", vstr(v));
}
{
  // A3: same fixture, HT reconstruction (finished, first-half goal 20'
  // home, HT claim 1-0). Baseline flips the event count and contradicts.
  const d = det(live("FT", true), NEW_FM, [
    goalEv(20, "A. Player", true, 0, 0),
    goalEv(60, "B. Player", true, 1, 0),
  ]);
  // Header score is the FT score (2-0), not the HT score: force the event
  // reconstruction by removing the header scores' HT meaning — the header
  // path only fires at liveTime "HT", so a finished det always rebuilds
  // from first-half events.
  const v = verifyHtDecide(d, { ...NEW, hs: "1", as: "0" });
  check("A3 short-name HT reconstructs from events (C5-ht-score-events)", v.v === "confirmed" && v.why === "C5-ht-score-events", vstr(v));
}
{
  // A4: header teams match NEITHER sc team — orientation is genuinely
  // unknown: hold, never confirm on flipped sides and never contradict.
  const d = det(live("65'"), [{ name: "Some Other Club", score: 1 }, { name: "Another Club", score: 0 }], [
    goalEv(60, "B. Player", true, 0, 0),
  ]);
  const v = verifyGoalDecide(d, { ...NEW, hs: "1", as: "0" }, 60, "Newcastle");
  check("A4 unknown orientation holds (U6-orientation-unknown)", v.v === "unknown" && v.why === "U6-orientation-unknown", vstr(v));
}
{
  // A5: swapped-orientation control (FotMob home is the sc away team):
  // still confirms — the three-way test must not break the known flip.
  const d = det(live("54'"), [{ name: "US Biskra", score: 1 }, { name: "ES Setif", score: 1 }], [
    goalEv(32, "Mohammed Belkhadem", true, 0, 0),
  ]);
  const scB = { home: "ES Setif", away: "US Biskra", hs: "0", as: "1" };
  const v = verifyGoalDecide(d, scB, 32, "US Biskra");
  check("A5 swapped orientation control confirms", v.v === "confirmed" && v.why === "C1-minute-team", vstr(v));
}
{
  // A6: FT fallback with unknown orientation holds instead of counting
  // goals on flipped sides (header names match neither sc team, so the
  // header-score path cannot attribute either).
  const d = det(live("FT", true), [{ name: "Some Other Club", score: 1 }, { name: "Another Club", score: 1 }], [
    goalEv(20, "A. Player", true, 0, 0),
    goalEv(40, "B. Player", false, 1, 0),
  ]);
  const v = verifyFtDecide(d, { ...CRB, hs: "1", as: "1" });
  check("A6 FT unknown orientation holds (U6-orientation-unknown)", v.v === "unknown" && v.why === "U6-orientation-unknown", vstr(v));
}

// ---------- F-1: scored penalty must not confirm as missed ----------
console.log("== F-1 scored penalty ==");
{
  // B1: FotMob carries a SCORED penalty (type "Penalty") at 50' for
  // MC Alger. Baseline confirms it as missed (C6-pen-missed).
  const d = det(live("55'"), [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }], [
    { type: "Penalty", time: 50, overloadTime: 0, isHome: true, player: { name: "E. Player" }, homeScore: 0, awayScore: 0 },
  ]);
  const v = verifyPenDecide(d, { ...MCA, hs: "1", as: "0" }, 50, "E. Player", "MC Alger");
  check("B1 scored Penalty event contradicts (P6-pen-scored)", v.v === "contradicted" && v.why === "P6-pen-scored", vstr(v));
}
{
  // B2: UNNAMED claim (penInfo minute-only form) + scored Penalty event:
  // team + minute is enough to contradict.
  const d = det(live("55'"), [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }], [
    { type: "Penalty", time: 50, overloadTime: 0, isHome: true, player: { name: "E. Player" }, homeScore: 0, awayScore: 0 },
  ]);
  const v = verifyPenDecide(d, { ...MCA, hs: "1", as: "0" }, 50, null, null);
  check("B2 unnamed claim + scored pen contradicts (P6-pen-scored)", v.v === "contradicted" && v.why === "P6-pen-scored", vstr(v));
}
{
  // B3: a DIFFERENT teammate scored the penalty (Goal event with the
  // FotMob penalty marker, goalDescription "Penalty"): the old same-
  // player rule missed it.
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], [
    goalEv(50, "Karim Bensaid", true, 0, 0, { goalDescription: "Penalty" }),
  ]);
  const v = verifyPenDecide(d, { ...CRB, hs: "1", as: "0" }, 50, "Amine Haddad", "CR Belouizdad");
  check("B3 teammate's penalty-marked goal contradicts (P6-pen-scored)", v.v === "contradicted" && v.why === "P6-pen-scored", vstr(v));
}
{
  // B4: control — a real MissedPenalty still confirms.
  const d = det(live("55'"), [{ name: "MC Alger", score: 0 }, { name: "JS Kabylie", score: 0 }], [
    { type: "MissedPenalty", time: 50, overloadTime: 0, isHome: true, player: { name: "E. Player" }, homeScore: 0, awayScore: 0 },
  ]);
  const v = verifyPenDecide(d, { ...MCA, hs: "0", as: "0" }, 50, "E. Player", "MC Alger");
  check("B4 MissedPenalty control confirms (C6-pen-missed)", v.v === "confirmed" && v.why === "C6-pen-missed", vstr(v));
}
{
  // B5: control — the same player scoring a normal goal at the minute
  // still contradicts (U18 rule, kept).
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], [
    goalEv(50, "A. Player", true, 0, 0),
  ]);
  const v = verifyPenDecide(d, { ...CRB, hs: "1", as: "0" }, 50, "A. Player", "CR Belouizdad");
  check("B5 same-player goal control contradicts (P6-pen-scored)", v.v === "contradicted" && v.why === "P6-pen-scored", vstr(v));
}
{
  // B6: guard — an unrelated NORMAL goal by the OTHER team at the same
  // minute must NOT contradict a missed-pen claim (no penalty marker,
  // different player, different team).
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 1 }], [
    goalEv(50, "Yacine Mansouri", false, 0, 0),
  ]);
  const v = verifyPenDecide(d, { ...CRB, hs: "0", as: "1" }, 50, "Amine Haddad", "CR Belouizdad");
  check("B6 unrelated other-team goal does not contradict (hold)", v.v === "unknown" && v.why === "U6-pen-settle", vstr(v));
}

// ---------- F-2: VAR contradiction needs team + player ----------
console.log("== F-2 VAR contradiction ==");
{
  // C1: VAR claimed for CRB (Amine Haddad) at 32'; the goal that stood at
  // 32' is CS Constantine's (Yacine Mansouri). Baseline contradicts.
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 1 }], [
    goalEv(32, "Yacine Mansouri", false, 0, 0),
  ]);
  const v = verifyVarDecide(d, { ...CRB, hs: "0", as: "1" }, 32, "Amine Haddad");
  check("C1 other-team stood goal does not contradict (hold)", v.v === "unknown" && v.why === "U6-var-unconfirmed", vstr(v));
}
{
  // C2: same team, DIFFERENT player stood at 32'. Baseline contradicts;
  // the disallowance could still be real (a second goal at 32').
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], [
    goalEv(32, "Karim Bensaid", true, 0, 0),
  ]);
  const v = verifyVarDecide(d, { ...CRB, hs: "1", as: "0" }, 32, "Amine Haddad");
  check("C2 same-team different-player stood goal does not contradict (hold)", v.v === "unknown" && v.why === "U6-var-unconfirmed", vstr(v));
}
{
  // C3: control — the SAME player's goal stood: still contradicts.
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], [
    goalEv(32, "A. Player", true, 0, 0),
  ]);
  const v = verifyVarDecide(d, { ...CRB, hs: "1", as: "0" }, 32, "A. Player");
  check("C3 same-player stood goal control contradicts (P6-var-goal-stood)", v.v === "contradicted" && v.why === "P6-var-goal-stood", vstr(v));
}
{
  // C4: team param — VAR claimed for CS Constantine, the stood goal is
  // CR Belouizdad's: no contradiction even though a goal stood.
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], [
    goalEv(32, "Amine Haddad", true, 0, 0),
  ]);
  const v = verifyVarDecide(d, { ...CRB, hs: "1", as: "0" }, 32, "Yacine Mansouri", "CS Constantine");
  check("C4 team-param mismatch does not contradict (hold)", v.v === "unknown" && v.why === "U6-var-unconfirmed", vstr(v));
}
{
  // C5: control — team param + player both match the stood goal.
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 1 }], [
    goalEv(32, "Yacine Mansouri", false, 0, 0),
  ]);
  const v = verifyVarDecide(d, { ...CRB, hs: "0", as: "1" }, 32, "Yacine Mansouri", "CS Constantine");
  check("C5 team-param + player match control contradicts (P6-var-goal-stood)", v.v === "contradicted" && v.why === "P6-var-goal-stood", vstr(v));
}
{
  // C6: UNNAMED VAR claim + a stood goal: nothing attributes the goal to
  // the claim — hold, never contradict on an unattributed goal.
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], [
    goalEv(32, "A. Player", true, 0, 0),
  ]);
  const v = verifyVarDecide(d, { ...CRB, hs: "1", as: "0" }, 32, null);
  check("C6 unnamed VAR + stood goal does not contradict (hold)", v.v === "unknown" && v.why === "U6-var-unconfirmed", vstr(v));
}

// ---------- F-8 + P0-E: no VAR confirmation on absence ----------
console.log("== F-8/P0-E VAR absence ==");
{
  // D1: live, no VAR event, no goal at 32', clock past the settle
  // window. Baseline confirms the invented VAR (C6-var-no-goal).
  const d = det(live("55'"), [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], [
    goalEv(20, "A. Player", true, 0, 0),
  ]);
  const v = verifyVarDecide(d, { ...CRB, hs: "0", as: "0" }, 32, "Bilal Cherif");
  check("D1 invented VAR (live, settle passed) holds (U6-var-unconfirmed)", v.v === "unknown" && v.why === "U6-var-unconfirmed", vstr(v));
}
{
  // D2: FINISHED match, empty event list — baseline confirms with NO
  // settle at all (the FotMob-lag case: the finished snapshot may
  // predate the incident).
  const d = det(live("FT", true), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], []);
  const v = verifyVarDecide(d, { ...CRB, hs: "1", as: "0" }, 32, "B. Player");
  check("D2 invented VAR (finished, empty list) holds (U6-var-unconfirmed)", v.v === "unknown" && v.why === "U6-var-unconfirmed", vstr(v));
}
{
  // D3: control — a listed VAR goal-cancelled event still confirms.
  const d = det(live("55'"), [{ name: "MC Alger", score: 0 }, { name: "JS Kabylie", score: 0 }], [
    { type: "VAR", time: 32, overloadTime: 0, isHome: true, player: { name: "E. Player" }, VAR: { pendingDecision: false, decision: { key: ["var_goal_cancelled", "foul"], value: ["Goal ruled out", "foul"] } } },
  ]);
  const v = verifyVarDecide(d, { ...MCA, hs: "0", as: "0" }, 32, "E. Player");
  check("D3 listed VAR control confirms (C6-var-goal-cancelled)", v.v === "confirmed" && v.why === "C6-var-goal-cancelled", vstr(v));
}
{
  // D4: control — inside the settle window still holds as U6-var-settle.
  const d = det(live("35'"), [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], []);
  const v = verifyVarDecide(d, { ...CRB, hs: "0", as: "0" }, 32, "A. Player");
  check("D4 settle-window control holds (U6-var-settle)", v.v === "unknown" && v.why === "U6-var-settle", vstr(v));
}

// ---------- P0-F: finished + unlisted holds, never contradicts ----------
console.log("== P0-F finished lag ==");
{
  // E1: red absent in a FINISHED match. Baseline contradicts (the list
  // is assumed complete); FotMob's finished snapshot can predate a
  // 90+3' card.
  const d = det(live("FT", true), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }], [
    goalEv(20, "A. Player", true, 0, 0),
    goalEv(40, "B. Player", false, 1, 0),
  ]);
  const v = verifyRedDecide(d, { ...CRB, hs: "1", as: "1" }, 50, "A. Player", "CR Belouizdad");
  check("E1 finished red unlisted holds (U6-red-unlisted)", v.v === "unknown" && v.why === "U6-red-unlisted", vstr(v));
}
{
  // E2: same for a missed penalty in a finished match.
  const d = det(live("FT", true), [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }], [
    goalEv(20, "A. Player", true, 0, 0),
    goalEv(40, "B. Player", false, 1, 0),
  ]);
  const v = verifyPenDecide(d, { ...CRB, hs: "1", as: "1" }, 50, "A. Player", "CR Belouizdad");
  check("E2 finished pen unlisted holds (U6-pen-unlisted)", v.v === "unknown" && v.why === "U6-pen-unlisted", vstr(v));
}
{
  // E3/E4: controls — a listed red / missed pen in a finished match
  // still confirms.
  const dR = det(live("FT", true), [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }], [
    { type: "Card", time: 50, overloadTime: 0, isHome: true, card: "Red", player: { name: "E. Player" } },
  ]);
  check("E3 finished red listed control confirms (C6-red-card)", verifyRedDecide(dR, { ...MCA, hs: "1", as: "0" }, 50, "E. Player", "MC Alger").v === "confirmed");
  const dP = det(live("FT", true), [{ name: "MC Alger", score: 0 }, { name: "JS Kabylie", score: 0 }], [
    { type: "MissedPenalty", time: 50, overloadTime: 0, isHome: true, player: { name: "E. Player" }, homeScore: 0, awayScore: 0 },
  ]);
  check("E4 finished pen listed control confirms (C6-pen-missed)", verifyPenDecide(dP, { ...MCA, hs: "0", as: "0" }, 50, "E. Player", "MC Alger").v === "confirmed");
}

// ---------- ESPN: P0-D scoringPlay + P1-J own-goal flip ----------
console.log("== P0-D / P1-J ESPN ==");
const realFetch = globalThis.fetch;
const espnSc = { home: "Al Nassr FC", away: "Al-Sadd", league: "AFC Champions League Elite", hs: "2", as: "1" };
let espnDetails = [];
globalThis.fetch = async (u) => {
  u = String(u);
  if (u.includes("site.api.espn.com")) {
    if (u.includes("/scoreboard")) return { ok: true, status: 200, json: async () => ({ events: [{ id: "401912584", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Al Nassr" } }, { homeAway: "away", team: { displayName: "Al Sadd" } }] }] }] }) };
    if (u.includes("/summary")) return { ok: true, status: 200, json: async () => ({ header: { competitions: [{ details: espnDetails }] } }) };
    return { ok: false, status: 404, json: async () => ({}) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};
const espnD = (min, team, extra = {}) => ({ clock: { displayValue: `${min}'` }, team: { displayName: team }, ...extra });
{
  // F1: a 62' entry for Al Nassr with NO scoringPlay field at all (a
  // card-like details entry). Baseline defaults it to a goal and
  // confirms the phantom (C4-espn-minute-team).
  espnDetails = [espnD(62, "Al Nassr", { participants: [{ athlete: { displayName: "A. Player" } }] })];
  const v = await verifyEspnGoal({}, espnSc, 62, "Al Nassr FC");
  check("F1 entry without scoringPlay does not confirm (U4-espn-unlisted)", v.v === "unknown" && v.why === "U4-espn-unlisted", vstr(v));
}
{
  // F2: control — scoringPlay:true at the minute/team still confirms.
  espnDetails = [espnD(62, "Al Nassr", { scoringPlay: true, participants: [{ athlete: { displayName: "A. Player" } }] })];
  const v = await verifyEspnGoal({}, espnSc, 62, "Al Nassr FC", "A. Player");
  check("F2 scoringPlay:true control confirms (C4-espn-minute-team)", v.v === "confirmed" && v.why === "C4-espn-minute-team", vstr(v));
}
{
  // F3: control — scoringPlay:false still does not confirm.
  espnDetails = [espnD(62, "Al Nassr", { scoringPlay: false, participants: [{ athlete: { displayName: "A. Player" } }] })];
  const v = await verifyEspnGoal({}, espnSc, 62, "Al Nassr FC");
  check("F3 scoringPlay:false control does not confirm (U4-espn-unlisted)", v.v === "unknown" && v.why === "U4-espn-unlisted", vstr(v));
}
{
  // G1 (P1-J DROPPED): ESPN files an own goal under the CREDITED team
  // (Al Nassr benefits; the Sadd defender is only the participant) —
  // the claim credits Al Nassr and the entry matches on d.team as-is,
  // NO flip. Passes on baseline too: this pins the no-flip behaviour
  // (a flip would misattribute the goal to Al Sadd and break the
  // confirm, as it did to test-audit-e2's Maignan OG).
  espnDetails = [espnD(62, "Al Nassr", { scoringPlay: true, ownGoal: true, participants: [{ athlete: { displayName: "A. Defender" } }] })];
  const v = await verifyEspnGoal({}, espnSc, 62, "Al Nassr FC", "A. Defender");
  check("G1 ESPN OG confirms for the credited team (C4-espn-minute-team, og)", v.v === "confirmed" && v.why === "C4-espn-minute-team" && v.og === true && v.mscorer === "A. Defender", vstr(v));
}
{
  // G2: control — a normal (non-OG) ESPN goal still matches on d.team.
  espnDetails = [espnD(62, "Al Nassr", { scoringPlay: true, participants: [{ athlete: { displayName: "A. Player" } }] })];
  const v = await verifyEspnGoal({}, espnSc, 62, "Al Nassr FC", "A. Player");
  check("G2 normal ESPN goal control confirms", v.v === "confirmed" && v.why === "C4-espn-minute-team" && !v.og, vstr(v));
}
{
  // F4: espnPressMinute — a scoringPlay-less 52' entry must not inflate
  // the ordinal: Nassr's real goals are 13' (ord 1) and 53' (ord 2,
  // claimed hs=2); the press minute is 53'. Baseline counts the 52'
  // card as ord 2, so the 53' goal reads ord 3 and arbitration fails.
  espnDetails = [
    espnD(13, "Al Nassr", { scoringPlay: true, participants: [{ athlete: { displayName: "P. One" } }] }),
    espnD(52, "Al Nassr", { participants: [{ athlete: { displayName: "A. Player" } }] }),
    espnD(53, "Al Nassr", { scoringPlay: true, participants: [{ athlete: { displayName: "A. Player" } }] }),
  ];
  const pm = await espnPressMinute({}, espnSc, "52", "Al Nassr FC");
  check("F4 press-minute ignores scoringPlay-less entries (returns 53)", pm === "53", JSON.stringify(pm));
}
{
  // G3 (P1-J DROPPED): espnPressMinute — an OG by an Al Sadd player is
  // credited to Al Nassr, so it counts toward NASSR's ordinal (ord 2),
  // not Sadd's. Nassr's goals: 20' (ord 1), 43' OG (ord 2, claimed
  // hs=2; FotMob minute 44', ESPN 43' differs by exactly 1, so the
  // press minute is 43'), 45' (ord 3). Passes on baseline too: this
  // pins the no-flip ordinal — a flip would drop the OG from Nassr's
  // list, making the 45' goal ord 2 and returning 45' instead, as it
  // did to test-audit-press-minutes' Durán A2/B2.
  const scNassr2 = { home: "Al Nassr FC", away: "Al-Sadd", league: "AFC Champions League Elite", hs: "2", as: "0" };
  espnDetails = [
    espnD(20, "Al Nassr", { scoringPlay: true, participants: [{ athlete: { displayName: "N. One" } }] }),
    espnD(43, "Al Nassr", { scoringPlay: true, ownGoal: true, participants: [{ athlete: { displayName: "S. Defender" } }] }),
    espnD(45, "Al Nassr", { scoringPlay: true, participants: [{ athlete: { displayName: "N. Two" } }] }),
  ];
  const pm = await espnPressMinute({}, scNassr2, "44", "Al Nassr FC");
  check("G3 press-minute counts the OG toward the credited team's ordinal (returns 43)", pm === "43", JSON.stringify(pm));
}
globalThis.fetch = realFetch;

// ---------- P1-I: single verified score source ----------
console.log("== P1-I alias score source ==");
{
  // H1: stoppage alias with FotMob scores (Leipzig shape: pre [2,1],
  // claimed [3,1]) — the returned score must be the FotMob-derived
  // post-goal scoreline "3-1". (Value-identical on baseline: the alias
  // predicate already forces hs===ph; this pins the single-source
  // invariant for the dedupe key going forward.)
  const d = det(live("90+4'"), [{ name: "RB Leipzig", score: 3 }, { name: "Lens", score: 1 }], [
    goalEv(90, "Antonio Nusa", true, 2, 1, { timeStr: "90 + 4", overloadTime: 4 }),
  ]);
  const v = verifyGoalDecide(d, { home: "RB Leipzig", away: "Lens", hs: "3", as: "1" }, 90, "RB Leipzig");
  check("H1 alias returns the FotMob-derived score (3-1)", v.v === "confirmed" && v.why === "C1-stoppage-alias" && v.score === "3-1" && v.mmin === "90+4", vstr(v));
}
{
  // H2: stoppage alias whose FotMob event carries NO score fields — the
  // claimed score is unverified, so the alias must not confirm on it.
  // Baseline confirms with the CLAIMED score ("1-0"); patched holds.
  // (Overload 4' so the event is outside C1's ±1 window and the alias
  // path is exercised; the hold returns before P1, which would otherwise
  // misfire on the claim's own score-less event via defaulted 0s.)
  const d = det(live("90+4'"), [{ name: "RB Leipzig", score: 1 }, { name: "Lens", score: 0 }], [
    { type: "Goal", time: 90, overloadTime: 4, isHome: true, player: { name: "Antonio Nusa" } },
  ]);
  const v = verifyGoalDecide(d, { home: "RB Leipzig", away: "Lens", hs: "1", as: "0" }, 90, "RB Leipzig");
  check("H2 score-less alias holds (U6-score-unavailable)", v.v === "unknown" && v.why === "U6-score-unavailable", vstr(v));
}
{
  // H3: control — alias with scores + agreeing arithmetic still confirms.
  const d = det(live("90+4'"), [{ name: "RB Leipzig", score: 3 }, { name: "Lens", score: 1 }], [
    goalEv(90, "Antonio Nusa", true, 2, 1, { timeStr: "90 + 4", overloadTime: 4 }),
  ]);
  const v = verifyGoalDecide(d, { home: "RB Leipzig", away: "Lens", hs: "3", as: "1" }, 90, "RB Leipzig");
  check("H3 alias control confirms (C1-stoppage-alias)", v.v === "confirmed" && v.why === "C1-stoppage-alias", vstr(v));
}
{
  // H4: control — alias arithmetic disagreeing still does not confirm.
  const d = det(live("90+4'"), [{ name: "RB Leipzig", score: 3 }, { name: "Lens", score: 0 }], [
    goalEv(90, "Antonio Nusa", true, 2, 0, { timeStr: "90 + 4", overloadTime: 4 }),
  ]);
  const v = verifyGoalDecide(d, { home: "RB Leipzig", away: "Lens", hs: "3", as: "1" }, 90, "RB Leipzig");
  check("H4 alias arithmetic-disagree control does not alias-confirm", !(v.v === "confirmed" && v.why === "C1-stoppage-alias"), vstr(v));
}

console.log(`\nfwave-verify: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
