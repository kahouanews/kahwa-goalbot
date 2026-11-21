// Test: espnScorersFallback for Malaysia x Yemen (friendly, league NOT in ESPN_FALLBACK_LG)
// Expect: the FotMob-by-teams path returns Chin 6', Chin 58', Al-Sheraji 77'.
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
