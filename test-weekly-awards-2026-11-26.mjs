// test-weekly-awards-2026-11-26.mjs — weekly awards (UCL POTW + TOTW), integrated
// 26 Nov 2026 under Momo's plain-words named override (18:20 CET). Imports the
// integrated functions from ./worker.js (same pattern as test-nba-2026-11-24.mjs).
// Run: node test-weekly-awards-2026-11-26.mjs  (from the repo root; the MD5 oracle
// fixture fixtures-md5-totw-min.json sits beside this file).
//
// Fixture provenance:
//   - POTW hub text: the LIVE UEFA hub article, fetched 26 Nov 2026 17:05 UTC
//     (MD1 Ferran Torres, MD2 Barcola, MD3 Foden, MD4 Douvikas). The MD5 line
//     (Gordon) is SYNTHETIC, written in the hub's exact shape — the live hub had
//     not listed MD5 yet at fetch time (it lags ~1 day); the MD5 winner itself is
//     verified from UEFA's official social announcement + 3 outlets (REPORT §2).
//   - TOTW oracle: REAL FotMob matchDetails for all 18 MD5 matches, fetched live
//     26 Nov 2026, stripped to the fields the algorithm reads
//     (fixtures-md5-totw-min.json, 47 KB, 396 starters). Expected XI = FotMob's
//     own published TOTW Round 5 (Facebook, 26 Nov 2026), 11/11 names + ratings.
//
// Contract under test:
//   uefaPotwParse(html): "### Matchday N" + winner line -> {round:{name,club,score,opp}}.
//   fmTotwSlot(pos, usual): match position decides (Valverde pos 32 -> RB, not MF).
//   fmTotwPick(cands): 4-3-3, best rating per slot, tie-break goals -> assists ->
//     minutes; a short slot -> {err:"totw_slot_short_<slot>"} (fail-closed).
//   fmTotwFromDetails(details): starters only (subs excluded), rating from
//     performance.rating with playerStats fallback.
//   potwCaption / totwCaption: Arabic, winner + match line / XI by lines + top
//     rating; method note "حسب التقييمات", no source line, no photo credit.
//   awardsTick(env, {dry:true}): round = activeRound-1 from the live FotMob
//     leagues payload; POTW from the hub; TOTW from the 18 matchDetails; dry
//     returns captions + XI and writes NO state, posts NOTHING.
import { uefaPotwParse, fmTotwSlot, fmTotwPick, fmTotwFromDetails, potwCaption, totwCaption, awardsTick } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));
const checkHas = (name, got, want) => check(name, typeof got === "string" && got.includes(want), "got " + JSON.stringify(got) + " want substring " + JSON.stringify(want));

// ---------- mock env (v98 pattern: Map KV + STATE.raw) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}

// ---------- worker-helper stubs (exist in worker.js scope once integrated) ----------
globalThis.tagify = (s) => String(s || "");
globalThis.cardImageFor = async () => "";
globalThis.guardLog = async () => {};
globalThis.isBanned = () => false;
globalThis.dayCap = async () => true;
globalThis.claimOnce = async () => true;
globalThis.unclaim = async () => {};
globalThis.bufferPost = async () => true;
globalThis.makeAccept = async () => ({ accepted: false });

// ---------- fixtures ----------
const HUB_HTML = `<h2>Player of the Week</h2>
<h3>Matchday 1</h3><p>Ferran Torres (<b>Paris</b> 6-1 S. Bratislava)</p>
<h3>Matchday 2</h3><p>Bradley Barcola (LASK 3-6 <b>Liverpool</b>)</p>
<h3>Matchday 3</h3><p>Phil Foden (<b>Manchester City</b> 5-1 AEK Athens)</p>
<h3>Matchday 4</h3><p>Tasos Douvikas (Lens 1-9 <b>Como</b>)</p>
<h3>Matchday 5</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
const md5 = JSON.parse(readFileSync(new URL("./fixtures-md5-totw-min.json", import.meta.url), "utf8"));
// Rebuild full-shape matchDetails from the minimal fixture for fmTotwFromDetails.
const md5Details = md5.matches.map((m) => ({
  content: {
    lineup: Object.fromEntries(Object.entries(m.teams).map(([side, t]) => [side, {
      name: t.name,
      starters: t.starters.map((s) => ({ id: s.id, name: s.name, positionId: s.positionId, usualPlayingPositionId: s.usual, performance: { rating: s.rating } })),
    }])),
    playerStats: Object.fromEntries(md5.matches.flatMap((mm) => Object.values(mm.teams).flatMap((t) => t.starters)).map((s) => [String(s.id), {
      stats: [{ stats: { "FotMob rating": { stat: { value: s.rating } }, Goals: { stat: { value: s.g || 0 } }, Assists: { stat: { value: s.a || 0 } }, "Minutes played": { stat: { value: s.m || 0 } } } }],
    }])),
  },
}));
// FotMob leagues payload (minimal, live shape): activeRound 6, 18 MD5 fixtures.
const leaguesPayload = {
  fixtures: {
    fixtureInfo: { activeRound: { roundId: "6" } },
    allMatches: md5.matches.map((m) => ({ id: m.id, round: "5" })),
  },
};
// NOTE: no globalThis.fmDetails mock — worker.js defines fmDetails at module scope,
// which shadows any global. The fetch mock below serves matchDetails from the fixture.
globalThis.fetch = async (url) => {
  const u = String(url);
  const j = async () => (u.includes("uefa.com") ? null : leaguesPayload);
  if (u.includes("uefa.com")) return { ok: true, status: 200, text: async () => HUB_HTML, json: async () => { throw new Error("not json"); } };
  if (u.includes("fotmob.com/api/data/leagues")) return { ok: true, status: 200, json: j, text: async () => JSON.stringify(leaguesPayload) };
  if (u.includes("matchDetails?matchId=")) { // worker.js fmDetails fetches this URL
    const id = new URL(u).searchParams.get("matchId");
    const det = md5Details[md5.matches.findIndex((m) => m.id === String(id))] || null;
    return det ? { ok: true, status: 200, json: async () => det, text: async () => JSON.stringify(det) } : { ok: false, status: 404, json: async () => ({}), text: async () => "" };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
};

// ---------- 1. POTW hub parser ----------
{
  const rounds = uefaPotwParse(HUB_HTML);
  checkEq("potw md1 winner", rounds[1] && rounds[1].name, "Ferran Torres");
  checkEq("potw md1 scoreWin (winner home)", rounds[1] && rounds[1].scoreWin, "6-1");
  checkEq("potw md2 club", rounds[2] && rounds[2].club, "Liverpool");
  checkEq("potw md2 scoreWin (winner away, flipped)", rounds[2] && rounds[2].scoreWin, "6-3");
  checkEq("potw md2 winnerAway", rounds[2] && rounds[2].winnerAway, true);
  checkEq("potw md3 score", rounds[3] && rounds[3].score, "5-1");
  checkEq("potw md4 winner", rounds[4] && rounds[4].name, "Tasos Douvikas");
  checkEq("potw md4 scoreWin", rounds[4] && rounds[4].scoreWin, "9-1");
  checkEq("potw md5 winner (synthetic line, hub shape)", rounds[5] && rounds[5].name, "Anthony Gordon");
  checkEq("potw md5 opp", rounds[5] && rounds[5].opp, "Sabah");
  checkEq("potw md5 scoreWin (winner away, flipped)", rounds[5] && rounds[5].scoreWin, "4-1");
  checkEq("potw no md6", rounds[6], undefined);
  // A winner line WITHOUT a bold club is skipped, never guessed.
  checkEq("potw no-bold line skipped", uefaPotwParse("<h3>Matchday 1</h3><p>John Doe (TeamA 2-0 TeamB)</p>")[1], undefined);
}

// ---------- 2. slot mapping (match position decides) ----------
{
  checkEq("slot valverde pos32 -> RB", fmTotwSlot(32, 2), "RB");
  checkEq("slot hermoso pos37 -> CB", fmTotwSlot(37, 1), "CB");
  checkEq("slot raum pos38 -> LB", fmTotwSlot(38, 1), "LB");
  checkEq("slot guler pos85 -> MF", fmTotwSlot(85, 2), "MF");
  checkEq("slot gordon pos87 -> FW", fmTotwSlot(87, 3), "FW");
  checkEq("slot mbappe pos115 -> FW", fmTotwSlot(115, 3), "FW");
  checkEq("slot gk pos11", fmTotwSlot(11, 0), "GK");
  checkEq("slot unknown pos999", fmTotwSlot(999, 2), "MF");
}

// ---------- 3. TOTW oracle (MD5, real FotMob data) ----------
const EXPECTED_XI = [
  ["Alisson Becker", "Liverpool", "GK", 8.8], ["Federico Valverde", "Real Madrid", "RB", 8.9],
  ["Mario Hermoso", "Roma", "CB", 8.9], ["Jacobo Ramón", "Como", "CB", 8.4],
  ["David Raum", "RB Leipzig", "LB", 8.7], ["Bruno Fernandes", "Manchester United", "MF", 8.9],
  ["Arda Güler", "Real Madrid", "MF", 8.8], ["Luis Milla", "Como", "MF", 8.7],
  ["Kylian Mbappé", "Real Madrid", "FW", 9.5], ["Alexander Isak", "Liverpool", "FW", 9.2],
  ["Anthony Gordon", "Barcelona", "FW", 9.2],
];
{
  const cands = fmTotwFromDetails(md5Details);
  checkEq("totw candidates = 396 starters", cands.length, 396);
  check("totw no subs in candidates", !cands.some((c) => c.name === "Jude Bellingham"), "Bellingham (sub, 8.8) must be excluded");
  const picked = fmTotwPick(cands);
  checkEq("totw pick ok", picked.err, undefined);
  const got = new Map((picked.xi || []).map((p) => [p.name + "|" + p.slot, p.rating]));
  for (const [name, team, slot, rating] of EXPECTED_XI) {
    const g = got.get(name + "|" + slot);
    checkEq(`totw xi ${name} ${slot} ${rating}`, g, rating);
  }
  checkEq("totw xi size", (picked.xi || []).length, 11);
  // Fail-closed: a short slot errors instead of posting a partial XI.
  const short = fmTotwPick(cands.filter((c) => c.slot !== "GK"));
  checkEq("totw short GK errors", short.err, "totw_slot_short_GK");
}

// ---------- 4. captions ----------
{
  const potw = potwCaption({ name: "Anthony Gordon", club: "Barcelona", opp: "Sabah", scoreWin: "4-1" }, 5);
  checkHas("potw caption has winner", potw, "أنتوني جوردون");
  checkHas("potw caption has round", potw, "الجولة 5");
  checkHas("potw caption has winner-first score", potw, "4-1");
  check("potw caption has no source line", !/365|fotmob|sofascore|المصدر/i.test(potw), potw);
  const cands = fmTotwFromDetails(md5Details);
  const { xi } = fmTotwPick(cands);
  const totw = totwCaption(xi, 5);
  checkHas("totw caption has mbappe", totw, "مبابي");
  checkHas("totw caption says by ratings", totw, "حسب التقييمات");
  checkHas("totw caption has top rating", totw, "9.5");
  check("totw caption has no source line", !/365|fotmob|sofascore|المصدر/i.test(totw), totw);
}

// ---------- 5. dry-run tick (no post, no state write) ----------
{
  const env = makeEnv({});
  const out = await awardsTick(env, { dry: true });
  checkEq("tick dry ok", out.ok, true);
  checkEq("tick round = 5 (activeRound 6 - 1)", out.round, 5);
  checkEq("tick potw dry winner", out.potw && out.potw.winner && out.potw.winner.name, "Anthony Gordon");
  checkEq("tick totw dry xi 11", out.totw && out.totw.xi && out.totw.xi.length, 11);
  checkEq("tick dry wrote no state", env._store.size, 0);
  // Second dry run is identical (no dedupe key written in dry mode).
  const out2 = await awardsTick(env, { dry: true });
  checkEq("tick dry repeat same round", out2.round, 5);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
