// Test: espnScorersFallback for Malaysia x Yemen (friendly, league NOT in ESPN_FALLBACK_LG)
// Expect: the FotMob-by-teams path returns Chin 6', Chin 58', Al-Sheraji 77'.
//
// 2026-12-08 (Q-071 fix round): the 17 Nov fixture is out of FotMob's
// today+yesterday window (date-rot), so the FotMob day bundle + matchDetails
// are STUBBED — a deterministic replay of the VERIFIED 17 Nov fixture
// (Malaysia-Yemen, FotMob id 6539353, scorers Chin 6'/58' + Al-Sheraji 77',
// verified live 17 Nov — see worker.js fotmobScorersByTeams) in TODAY's
// window, instead of a live fetch. The stub answers FotMob bundle/details
// URLs; anything else throws (no live net).
import { espnScorersFallback, fotmobScorersByTeams } from "./worker.js";

const store = new Map();
const env = {
  STATE: {
    async get(k, type) {
      const v = store.get(k);
      if (v === undefined) return null;
      if (type === "json") { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    async put(k, v) { store.set(k, v); return; },
  },
};

const jsonResp = (j) => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const goalEv = (time, name, isHome) => ({ type: "Goal", time, timeStr: String(time), isHome, player: { name } });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches?date=")) {
    return jsonResp({ leagues: [{ name: "Friendlies", ccode: "INT", matches: [
      { id: 6539353, home: { name: "Malaysia" }, away: { name: "Yemen" }, status: { started: true, finished: true, utcTime: new Date(Date.now() - 120 * 60000).toISOString() } },
    ] }] });
  }
  if (u.includes("fotmob.com/api/data/matchDetails?matchId=6539353")) {
    return jsonResp({ header: { teams: [{ name: "Malaysia" }, { name: "Yemen" }] }, content: { matchFacts: { events: { events: [
      goalEv(6, "Chin", true), goalEv(58, "Chin", true), goalEv(77, "Al-Sheraji", false),
    ] } } } });
  }
  throw new Error("unexpected fetch: " + u);
};

const sc = { home: "Malaysia", away: "Yemen", hs: "2", as: "1", league: "International Friendly" };
try {
  const fb = await espnScorersFallback(env, sc);
  console.log("espnScorersFallback result:", fb ? "FOUND" : "null");
  if (fb) {
    console.log("--- blk ---");
    console.log(fb.blk);
    console.log("--- home ---", JSON.stringify(fb.home));
    console.log("--- away ---", JSON.stringify(fb.away));
    const ok = fb.blk.includes("6'") && fb.blk.includes("58'") && fb.blk.includes("77'");
    console.log(ok ? "TEST PASS: all 3 goals present" : "TEST FAIL: missing a goal");
  } else {
    console.log("TEST FAIL: fallback returned null");
  }
} catch (e) {
  console.log("TEST ERROR:", e && e.message);
  console.log(e && e.stack ? String(e.stack).split("\n").slice(0, 5).join("\n") : "");
}
