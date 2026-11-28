// test-caf-crests-2026-11-28.mjs — CAF Champions League / Confederation Cup crests
// (cards radical fix, 28 Nov 2026). Regression tests for the 17:00 CET CAF slate:
// Espérance vs Wiliete KO card shipped with ONE logo (Wiliete missing); the
// Zamalek/Pyramids/RS Berkane/Colombe crests resolve the same way.
// Stubbed fetch (ESPN lists with logos: None for every CAF club — the live
// truth 28 Nov — + FotMob day bundle with FotMob spellings + ids) + in-memory
// STATE. No live calls. Run: node test-caf-crests-2026-11-28.mjs
import { fmBadgeId, crestFor, cardCrests, FM_BADGE_SEED, FM_BADGE_ALIAS } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name, "->", got); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const checkUrl = (name, got, wantId) => check(name, got?.u ?? null, `https://images.fotmob.com/image_resources/logo/teamlogo/${wantId}.png`);

// --- Stub env: in-memory STATE ---
const store = new Map();
const env = { STATE: {
  get: async (k) => (store.has(k) ? store.get(k) : null),
  put: async (k, v) => { store.set(k, v); },
} };

// --- Stub fetch: ESPN CAF lists carry NO logo for any of these clubs (live
// truth 28 Nov: logos '' for Wiliete, Maghreb Fès, Pyramids, Zamalek, Club
// Africain, Yanga, MC Alger, RSB Berkane, Colombe); FotMob day bundle carries
// the FotMob spellings + ids from the real 20261128 bundle. TSDB must NEVER
// be called (deleted by owner order). ---
const fetched = [];
const bundle = { leagues: [
  { id: 1000000001, name: "CAF Champions League", ccode: "CAF", matches: [
    { id: 6530889, home: { id: 8153, name: "Espérance" }, away: { id: 1799393, name: "Wiliete Benguela" }, status: { started: true, finished: false } },
    { id: 6530926, home: { id: 517894, name: "Pyramids" }, away: { id: 102043, name: "MAS Fès" }, status: { started: true, finished: false } },
    { id: 6530901, home: { id: 165084, name: "Yanga" }, away: { id: 6353, name: "MC Alger" }, status: { started: true, finished: false } },
    { id: 6530902, home: { id: 80591, name: "Zamalek SC" }, away: { id: 102102, name: "Club Africain" }, status: { started: true, finished: false } },
    { id: 6530913, home: { id: 316652, name: "RS Berkane" }, away: { id: 822400, name: "Colombe Sportiv Du Dja Et Lobo" }, status: { started: false, finished: false } },
  ] },
  { id: 1000000002, name: "CAF Confederation Cup", ccode: "CAF", matches: [
    { id: 1000022876, home: { id: 102035, name: "FAR Rabat" }, away: { id: 149599, name: "Durban City" }, status: { started: false, finished: false } },
  ] },
  { id: 999999999, name: "Test League", ccode: "TST", matches: [
    { id: 9000011, home: { id: 900001, name: "Newcastle United" }, away: { id: 900005, name: "Somebody" }, status: { started: false, finished: false } },
    { id: 9000012, home: { id: 900002, name: "Newcastle Town" }, away: { id: 900006, name: "Somebody Else" }, status: { started: false, finished: false } },
    { id: 9000013, home: { id: 900003, name: "Manchester City" }, away: { id: 900004, name: "Manchester United" }, status: { started: false, finished: false } },
  ] },
] };
const espnTeams = (lg) => {
  if (lg === "caf.champions") return { sports: [{ leagues: [{ teams: [
    { team: { displayName: "Espérance", shortDisplayName: "Espérance", name: "Espérance", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/8377.png" }] } },
    { team: { displayName: "Wiliete SC", shortDisplayName: "Wiliete SC", name: "Wiliete SC", logos: [] } },
    { team: { displayName: "Pyramids", shortDisplayName: "Pyramids", name: "Pyramids", logos: [] } },
    { team: { displayName: "Maghreb As De Fès", shortDisplayName: "Maghreb As De Fès", name: "Maghreb As De Fès", logos: [] } },
    { team: { displayName: "Zamalek", shortDisplayName: "Zamalek", name: "Zamalek", logos: [] } },
    { team: { displayName: "Club Africain", shortDisplayName: "Club Africain", name: "Club Africain", logos: [] } },
  ] }] }] };
  if (lg === "caf.confed") return { sports: [{ leagues: [{ teams: [
    { team: { displayName: "AS FAR", shortDisplayName: "AS FAR", name: "AS FAR", logos: [] } },
    { team: { displayName: "Durban City", shortDisplayName: "Durban City", name: "Durban City", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/22348.png" }] } },
  ] }] }] };
  return { sports: [{ leagues: [{ teams: [] }] }] };
};
globalThis.fetch = async (url) => {
  const u = String(url);
  fetched.push(u);
  if (u.includes("thesportsdb.com")) throw new Error("TSDB CALLED — must never happen: " + u);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/teams/);
    return { ok: true, json: async () => espnTeams(m ? m[1] : "") };
  }
  if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => bundle };
  throw new Error("unexpected fetch: " + u);
};

console.log("== FM_BADGE_SEED — the 4 CAF clubs (ESPN spellings) ==");
check("seed wiliete", FM_BADGE_SEED["wiliete"], 1799393);
check("seed maghreb fes", FM_BADGE_SEED["maghreb fes"], 102043);
check("seed rsb berkane", FM_BADGE_SEED["rsb berkane"], 316652);
check("seed colombe full", FM_BADGE_SEED["colombe sportiv du dja et lobo"], 822400);

console.log("== FM_BADGE_ALIAS — the 4 CAF clubs (FotMob spellings) ==");
check("alias wiliete benguela", FM_BADGE_ALIAS["wiliete benguela"], 1799393);
check("alias mas fes", FM_BADGE_ALIAS["mas fes"], 102043);
check("alias rs berkane", FM_BADGE_ALIAS["rs berkane"], 316652);
check("alias colombe", FM_BADGE_ALIAS["colombe"], 822400);

console.log("== fmBadgeId — all 8 spellings resolve ==");
check("fm wiliete sc", await fmBadgeId(env, "Wiliete SC"), 1799393);
check("fm wiliete benguela", await fmBadgeId(env, "Wiliete Benguela"), 1799393);
check("fm maghreb fes", await fmBadgeId(env, "Maghreb As De Fès"), 102043);
check("fm mas fes", await fmBadgeId(env, "MAS Fès"), 102043);
check("fm rsb berkane", await fmBadgeId(env, "RSB Berkane"), 316652);
check("fm rs berkane", await fmBadgeId(env, "RS Berkane"), 316652);
check("fm colombe full", await fmBadgeId(env, "Colombe Sportiv Du Dja Et Lobo"), 822400);
check("fm colombe", await fmBadgeId(env, "Colombe"), 822400);

console.log("== fmBadgeId — bundle scan still resolves unseeded CAF clubs (exact match) ==");
check("fm esperance via scan", await fmBadgeId(env, "Espérance"), 8153);
check("fm zamalek via scan", await fmBadgeId(env, "Zamalek SC"), 80591);
check("fm pyramids via scan", await fmBadgeId(env, "Pyramids"), 517894);
check("fm africain via scan", await fmBadgeId(env, "Club Africain"), 102102);

console.log("== crestFor — ESPN has no logo, FotMob badge is the fallback ==");
checkUrl("crest wiliete sc", await crestFor(env, "Wiliete SC", "caf.champions"), 1799393);
checkUrl("crest maghreb fes", await crestFor(env, "Maghreb As De Fès", "caf.champions"), 102043);
checkUrl("crest rsb berkane", await crestFor(env, "RSB Berkane", "caf.champions"), 316652);
checkUrl("crest colombe", await crestFor(env, "Colombe", "caf.champions"), 822400);

console.log("== cardCrests — the one-logo regression: BOTH sides resolve ==");
const card = { homeEn: "Espérance", awayEn: "Wiliete SC" };
await cardCrests(env, card, "caf.champions");
// Espérance HAS an ESPN logo (8377.png) — crestFor correctly returns it, not the FotMob badge.
check("card esperance-wiliete hcr", card.hcr?.u ?? null, "https://a.espncdn.com/i/teamlogos/soccer/500/8377.png");
checkUrl("card esperance-wiliete acr", card.acr, 1799393);
const card2 = { homeEn: "Pyramids", awayEn: "Maghreb As De Fès" };
await cardCrests(env, card2, "caf.champions");
checkUrl("card pyramids-mas hcr", card2.hcr, 517894);
checkUrl("card pyramids-mas acr", card2.acr, 102043);

console.log("== fmBadgeId — prefix fallback (PR #2) ==");
check("fm as far via prefix", await fmBadgeId(env, "AS FAR"), 102035);
check("fm far rabat exact still wins", await fmBadgeId(env, "FAR Rabat"), 102035);
checkUrl("crest as far", await crestFor(env, "AS FAR", "caf.confed"), 102035);
check("fm newcastle ambiguous -> null", await fmBadgeId(env, "Newcastle"), null);
check("fm manchester ambiguous -> null", await fmBadgeId(env, "Manchester"), null);
check("fm newcastle united exact", await fmBadgeId(env, "Newcastle United"), 900001);
check("fm manchester city exact", await fmBadgeId(env, "Manchester City"), 900003);

console.log(`\ncaf-crests-2026-11-28: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
