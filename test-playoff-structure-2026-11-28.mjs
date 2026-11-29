// test-playoff-structure-2026-11-28.mjs — chunk-5 e1 playoff-structure P0s
// (Fable chunk-5 Pass 2b sub-piece e1: stPlayoffParseLeague + stPlayoffData).
// P0-1: a champion was crowned from a missing ST_PLAYOFF_NEXT entry —
// crown ONLY when the round is structurally the last AND a single tie.
// P0-2: the parser's TBD skip shrank the denominator — the raw slot count
// (`total`) is carried out of the parser and a round with dropped slots
// fails closed before the winners gate; completeness is computed from the
// raw total (an odd total can never be complete).
// P0-3: the next round was taken by array position (rounds[idx + 1]) — it
// is now found BY NAME (stPlayoffKey of the stage), never by position.
// Covers the five required cases: (a) renamed/unmapped stage does NOT
// crown, (b) a 4-tie round with one {} TBD slot fails closed even when the
// 3 parsed ties are finished, (c) next-round lookup by name finds the right
// round when the array is NOT progression-ordered, (d) the happy path still
// works (final crowns, quarterfinal returns winners + pairings), (e)
// complete is false when next.length !== total/2.
// NOTE: the real FotMob leagues feed carries FRACTION stages ("1/8", "1/4",
// "1/2", "1/1") — stPlayoffKey maps those to the same key space, so the
// by-name lookup matches the real feed (the prescribed find line alone
// would never match a fraction stage).
import { stPlayoffKey, stPlayoffParseLeague, stPlayoffData } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };

const H = 3600000, NOW = Date.now();
const LAST_FT = NOW - 5 * H; // stage 5h old (inside the 12h pairings wait)
const LAST_FT_OLD = NOW - 13 * H; // stage 13h old (past the 12h pairings wait)

// LIVE zone split, 26 Nov (ESPN standings): Group A = Instituto, Boca,
// Vélez, Independiente; Group B = Rosario, Gimnasia La Plata, River, Barracas.
const TABLES = [
  { suf: ":0", rows: [{ t: "Instituto (Córdoba)" }, { t: "Boca Juniors" }, { t: "Vélez Sarsfield" }, { t: "Independiente" }] },
  { suf: ":1", rows: [{ t: "Rosario Central" }, { t: "Gimnasia La Plata" }, { t: "River Plate" }, { t: "Barracas Central" }] },
];
const lgM = (home, away, homeId, awayId, winnerId, matchId, finished) => ({
  homeTeam: home, awayTeam: away, homeTeamId: homeId, awayTeamId: awayId,
  winner: winnerId, aggregatedWinner: winnerId,
  matches: [{ matchId, status: { utcTime: new Date(LAST_FT).toISOString(), finished, scoreStr: finished ? "2 - 1" : null } }],
});
const lgRound = (stage, matchups) => ({ stage, participantCount: matchups.length * 2, started: true, matchups });
const evPost = (matchId, stage) => ({ st: "post", stage, id: "fm" + matchId });

// FotMob leagues stub: fmArgLeague fetches /api/data/leagues (memoized per env,
// so every run() gets a fresh env).
let currentLeagues = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (String(url).includes("/api/data/leagues")) return new Response(JSON.stringify(currentLeagues), { status: 200 });
  return new Response(JSON.stringify({}), { status: 404 });
};
const run = async (leagues, evs, poStage, lastFT) => {
  currentLeagues = leagues;
  return stPlayoffData({}, evs, poStage, TABLES, NOW, lastFT);
};

// ---------- stPlayoffKey: fraction stages (real feed format) ----------
ok("key: 1/8 -> 8th-finals", stPlayoffKey("1/8") === "8th-finals", stPlayoffKey("1/8"));
ok("key: 1/4 -> quarterfinals", stPlayoffKey("1/4") === "quarterfinals", stPlayoffKey("1/4"));
ok("key: 1/2 -> semifinals", stPlayoffKey("1/2") === "semifinals", stPlayoffKey("1/2"));
ok("key: 1/1 -> final", stPlayoffKey("1/1") === "final", stPlayoffKey("1/1"));
ok("key: 1/16 -> none (not a playoff round here)", stPlayoffKey("1/16") === "", stPlayoffKey("1/16"));
ok("key: name strings unchanged", stPlayoffKey("Clausura - Quarterfinals") === "quarterfinals" && stPlayoffKey("Clausura - Final") === "final" && stPlayoffKey("Torneo Clausura") === "");

// ---------- P0-2 parser: total is the RAW slot count ----------
{
  const p = stPlayoffParseLeague({ playoff: { rounds: [lgRound("1/4", [
    lgM("Vélez Sarsfield", "Independiente", 10079, 10078, 10079, 1000024632, true),
    lgM("Rosario Central", "Barracas Central", 10084, 213534, 10084, 1000024633, true),
    lgM("Instituto", "River Plate", 10090, 10076, 10090, 1000024638, true),
    {},
  ])] } });
  ok("parse: 4-slot round with one {} TBD -> total 4, matchups 3", p.rounds[0].total === 4 && p.rounds[0].matchups.length === 3, JSON.stringify({ total: p.rounds[0].total, n: p.rounds[0].matchups.length }));
  const q = stPlayoffParseLeague({ playoff: { rounds: [lgRound("1/4", [
    lgM("Vélez Sarsfield", "Independiente", 10079, 10078, 10079, 1000024632, true),
    lgM("Rosario Central", "Barracas Central", 10084, 213534, 10084, 1000024633, true),
  ])] } });
  ok("parse: complete round -> total === matchups", q.rounds[0].total === 2 && q.rounds[0].matchups.length === 2);
  ok("parse: no playoff -> no rounds", stPlayoffParseLeague({}).rounds.length === 0 && stPlayoffParseLeague(null).rounds.length === 0);
}

// ---------- (a) P0-1: renamed/unmapped stage does NOT crown a champion ----------
{
  // The done match is the final, but the feed carries a FURTHER round after
  // it (a 3rd-place round): the final is NOT structurally last. Old code
  // crowned winners[0] because ST_PLAYOFF_NEXT["final"] is null.
  const leagues = { playoff: { rounds: [
    lgRound("1/1", [lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, 10077, 1000024801, true)]),
    lgRound("3rd Place", [lgM("River Plate", "Rosario Central", 10076, 10084, null, 1000024802, false)]),
  ] } };
  const r = await run(leagues, [evPost(1000024801, "Clausura - Final")], "final", LAST_FT_OLD);
  ok("P0-1: final with a further round after it -> skip, NOT champion", r.skip === "playoff next stage unmapped" && !r.champion, JSON.stringify(r));
}
{
  // Last round, but TWO ties (not a single tie): still not a champion.
  const leagues = { playoff: { rounds: [
    lgRound("1/1", [
      lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, 10077, 1000024801, true),
      lgM("River Plate", "Rosario Central", 10076, 10084, 10076, 1000024803, true),
    ]),
  ] } };
  const r = await run(leagues, [evPost(1000024801, "Clausura - Final"), evPost(1000024803, "Clausura - Final")], "final", LAST_FT_OLD);
  ok("P0-1: last round with 2 ties -> skip, NOT champion", r.skip === "playoff next stage unmapped" && !r.champion, JSON.stringify(r));
}

// ---------- (b) P0-2: a 4-tie round with one {} TBD slot fails closed ----------
{
  const leagues = { playoff: { rounds: [
    lgRound("1/4", [
      lgM("Vélez Sarsfield", "Independiente", 10079, 10078, 10079, 1000024632, true),
      lgM("Rosario Central", "Barracas Central", 10084, 213534, 10084, 1000024633, true),
      lgM("Instituto", "River Plate", 10090, 10076, 10090, 1000024638, true),
      {},
    ]),
    lgRound("1/2", [lgM("Vélez Sarsfield", "Rosario Central", 10079, 10084, null, 1000024701, false)]),
  ] } };
  const evs = [1000024632, 1000024633, 1000024638].map((id) => evPost(id, "Clausura - Quarterfinals"));
  const r = await run(leagues, evs, "quarterfinals", LAST_FT);
  ok("P0-2: 4-tie round, 3 finished + 1 TBD -> skip slots incomplete (young)", r.skip === "playoff slots incomplete" && !r.winners, JSON.stringify(r));
  const rOld = await run(leagues, evs, "quarterfinals", LAST_FT_OLD);
  ok("P0-2: same round, stage aged past 12h -> STILL slots incomplete (never ages into a post)", rOld.skip === "playoff slots incomplete" && !rOld.winners, JSON.stringify(rOld));
}

// ---------- (c) P0-3: next round found BY NAME, not by array position ----------
{
  // An extra element sits between the done round and the next round: the
  // old idx+1 code would have taken the 3rd-place round's pairing as "next".
  const leagues = { playoff: { rounds: [
    lgRound("1/8", [
      lgM("Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 1000023194, true),
      lgM("Boca Juniors", "Independiente Rivadavia", 10077, 161729, 10077, 1000023197, true),
    ]),
    lgRound("3rd Place", [lgM("River Plate", "Rosario Central", 10076, 10084, null, 1000024802, false)]),
    lgRound("1/4", [lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, null, 1000024632, false)]),
  ] } };
  const evs = [1000023194, 1000023197].map((id) => evPost(id, "Clausura - 8th Finals"));
  const r = await run(leagues, evs, "8th-finals", LAST_FT);
  ok("P0-3: extra element between rounds -> next is the QF pairing, not the decoy", !r.skip && r.next.length === 1 && r.next[0].home === "Vélez Sarsfield" && r.next[0].away === "Boca Juniors", JSON.stringify(r));
  ok("P0-3: winners + nextKey correct through the decoy", !r.skip && r.winners.length === 2 && r.nextKey === "quarterfinals" && r.champion === null, JSON.stringify(r));
}
{
  // Rounds REVERSED (next round BEFORE the done round): idx+1 is out of
  // bounds, the by-name find still lands on the QF round.
  const leagues = { playoff: { rounds: [
    lgRound("1/4", [lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, null, 1000024632, false)]),
    lgRound("1/8", [
      lgM("Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 1000023194, true),
      lgM("Boca Juniors", "Independiente Rivadavia", 10077, 161729, 10077, 1000023197, true),
    ]),
  ] } };
  const evs = [1000023194, 1000023197].map((id) => evPost(id, "Clausura - 8th Finals"));
  const r = await run(leagues, evs, "8th-finals", LAST_FT);
  ok("P0-3: reversed array -> next still found by name", !r.skip && r.next.length === 1 && r.next[0].home === "Vélez Sarsfield", JSON.stringify(r));
}
{
  // No next round in the feed at all: explicit skip, not "pairings pending".
  const leagues = { playoff: { rounds: [
    lgRound("1/8", [
      lgM("Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 1000023194, true),
      lgM("Boca Juniors", "Independiente Rivadavia", 10077, 161729, 10077, 1000023197, true),
    ]),
  ] } };
  const evs = [1000023194, 1000023197].map((id) => evPost(id, "Clausura - 8th Finals"));
  const r = await run(leagues, evs, "8th-finals", LAST_FT);
  ok("P0-3: next round absent -> skip next round not found", r.skip === "playoff next round not found", JSON.stringify(r));
}

// ---------- (d) happy path: final crowns, quarterfinal returns winners + pairings ----------
{
  const leagues = { playoff: { rounds: [
    lgRound("1/8", [lgM("Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 1000023194, true)]),
    lgRound("1/4", [lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, 10079, 1000024632, true)]),
    lgRound("1/2", [lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, 10079, 1000024701, true)]),
    lgRound("1/1", [lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, 10077, 1000024801, true)]),
  ] } };
  const r = await run(leagues, [evPost(1000024801, "Clausura - Final")], "final", LAST_FT_OLD);
  ok("happy: final (structurally last, single tie) crowns Boca", !r.skip && r.champion === "Boca Juniors" && r.nextKey === null && r.winners.length === 1 && r.winners[0].name === "Boca Juniors", JSON.stringify(r));
}
{
  const leagues = { playoff: { rounds: [
    lgRound("1/4", [
      lgM("Vélez Sarsfield", "Independiente", 10079, 10078, 10079, 1000024632, true),
      lgM("Rosario Central", "Barracas Central", 10084, 213534, 10084, 1000024633, true),
      lgM("Instituto", "River Plate", 10090, 10076, 10090, 1000024638, true),
      lgM("Boca Juniors", "Gimnasia LP", 10077, 10103, 10077, 1000024641, true),
    ]),
    lgRound("1/2", [
      lgM("Vélez Sarsfield", "Rosario Central", 10079, 10084, null, 1000024701, false),
      lgM("Instituto", "Boca Juniors", 10090, 10077, null, 1000024702, false),
    ]),
  ] } };
  const evs = [1000024632, 1000024633, 1000024638, 1000024641].map((id) => evPost(id, "Clausura - Quarterfinals"));
  const r = await run(leagues, evs, "quarterfinals", LAST_FT);
  ok("happy: QF returns 4 winners + 2 SF pairings", !r.skip && r.winners.length === 4 && r.next.length === 2 && r.nextKey === "semifinals" && r.champion === null, JSON.stringify(r));
  ok("happy: QF pairings are the SF ties", !r.skip && r.next[0].home === "Vélez Sarsfield" && r.next[1].home === "Instituto" && r.next[1].away === "Boca Juniors", JSON.stringify(r.next));
}

// ---------- (e) complete is false when next.length !== total/2 ----------
{
  // 4-tie round done, next round drawn with only 1 of 2 ties (other slot {}).
  const leagues = { playoff: { rounds: [
    lgRound("1/8", [
      lgM("Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 1000023194, true),
      lgM("Barracas Central", "Defensa y Justicia", 213534, 161730, 213534, 1000023196, true),
      lgM("Independiente", "Argentinos Juniors", 10078, 10086, 10078, 1000023199, true),
      lgM("Rosario Central", "Gimnasia Mendoza", 10084, 568727, 10084, 1000023195, true),
    ]),
    lgRound("1/4", [lgM("Vélez Sarsfield", "Independiente", 10079, 10078, null, 1000024632, false), {}]),
  ] } };
  const evs = [1000023194, 1000023196, 1000023199, 1000023195].map((id) => evPost(id, "Clausura - 8th Finals"));
  const rOld = await run(leagues, evs, "8th-finals", LAST_FT_OLD);
  ok("complete: 1 of 2 next pairings, aged -> winners with EMPTY next (list alone)", !rOld.skip && rOld.winners.length === 4 && rOld.next.length === 0 && rOld.nextKey === "quarterfinals", JSON.stringify(rOld));
  const rYoung = await run(leagues, evs, "8th-finals", LAST_FT);
  ok("complete: 1 of 2 next pairings, young -> pairings pending (wait)", rYoung.skip === "playoff pairings pending", JSON.stringify(rYoung));
}
{
  // ODD total (3 ties): total/2 is 1.5 — complete can never be true, even
  // with 2 next-round pairings drawn.
  const leagues = { playoff: { rounds: [
    lgRound("1/8", [
      lgM("Vélez Sarsfield", "Belgrano", 10079, 10092, 10079, 1000023194, true),
      lgM("Boca Juniors", "Independiente Rivadavia", 10077, 161729, 10077, 1000023197, true),
      lgM("Rosario Central", "Barracas Central", 10084, 213534, 10084, 1000024633, true),
    ]),
    lgRound("1/4", [
      lgM("Vélez Sarsfield", "Boca Juniors", 10079, 10077, null, 1000024632, false),
      lgM("Rosario Central", "River Plate", 10084, 10076, null, 1000024639, false),
    ]),
  ] } };
  const evs = [1000023194, 1000023197, 1000024633].map((id) => evPost(id, "Clausura - 8th Finals"));
  const r = await run(leagues, evs, "8th-finals", LAST_FT_OLD);
  ok("complete: odd total (3) -> next is empty even with 2 pairings drawn", !r.skip && r.winners.length === 3 && r.next.length === 0, JSON.stringify(r));
}

globalThis.fetch = realFetch;
console.log(`playoff-structure: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
