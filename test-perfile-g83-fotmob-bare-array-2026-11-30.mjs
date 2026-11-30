// test-perfile-g83-fotmob-bare-array-2026-11-30.mjs — per-file fix g83 (worker.js L8396-8402, L8421-8427)
// F1: the live FotMob fixtures endpoint (fixtures?id=516) returns a BARE JSON ARRAY,
// not {fixtures} or {leagues[].matches[]} — srcFbFmMatches dropped every live
// fixture, so the whole FotMob leg parsed to [] (dead leg). Verified live 30 Nov
// 2026: two identical fetches, sha256 47fe0f8d2a1df2e66d6ff4731db089f44ed9a9c3ba785b6be00964e821de32fd.
// F4: srcFbFotmobScorers orientation had no branch for a first header team that is
// unnamed/unkeyable while the second is identified — a determinable case that
// returned [] (scorers lost). Run: node test-perfile-g83-fotmob-bare-array-2026-11-30.mjs (exit 1 on any FAIL)
import {
  srcFbParseFotmob, srcFbFetchFotmob, srcFootballAlgDay, subReset,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const YMD = "20261130"; // Algiers day of the verbatim live fixtures below

// ---------- verbatim live payload: GET https://www.fotmob.com/api/data/fixtures?id=516, 30 Nov 2026 ----------
// Bare array (4 items: 3x 30 Nov + 1x 1 Dec). Values copied byte-for-byte from the live response.
const fmLiveBare = [
  {
    "id": "5989888",
    "pageUrl": "/matches/aso-chlef-vs-js-el-biar/vjlksshv#5989888",
    "opponent": {
      "id": "2121859",
      "name": "JS El Biar",
      "score": 2
    },
    "home": {
      "id": "2121859",
      "name": "JS El Biar",
      "score": 2
    },
    "away": {
      "id": "101629",
      "name": "ASO Chlef",
      "score": 0
    },
    "displayTournament": true,
    "notStarted": false,
    "tournament": {
      "stage": ""
    },
    "status": {
      "utcTime": "2026-11-30T13:00:00.000Z",
      "halfs": {
        "firstHalfStarted": "30.11.2026 14:01:45",
        "secondHalfStarted": "30.11.2026 15:06:36"
      },
      "periodLength": 45,
      "finished": true,
      "started": true,
      "cancelled": false,
      "awarded": false,
      "scoreStr": "2 - 0",
      "reason": {
        "short": "FT",
        "shortKey": "fulltime_short",
        "long": "Full-Time",
        "longKey": "finished"
      }
    }
  },
  {
    "id": "5989886",
    "pageUrl": "/matches/us-biskra-vs-mb-rouissat/sdgs6amb#5989886",
    "opponent": {
      "id": "316409",
      "name": "US Biskra",
      "score": 0
    },
    "home": {
      "id": "316409",
      "name": "US Biskra",
      "score": 0
    },
    "away": {
      "id": "1792386",
      "name": "MB Rouissat",
      "score": 0
    },
    "displayTournament": true,
    "notStarted": false,
    "tournament": {
      "stage": ""
    },
    "status": {
      "utcTime": "2026-11-30T13:00:00.000Z",
      "halfs": {
        "firstHalfStarted": "30.11.2026 14:04:42",
        "secondHalfStarted": "30.11.2026 15:06:51"
      },
      "periodLength": 45,
      "finished": true,
      "started": true,
      "cancelled": false,
      "awarded": false,
      "scoreStr": "0 - 0",
      "reason": {
        "short": "FT",
        "shortKey": "fulltime_short",
        "long": "Full-Time",
        "longKey": "finished"
      }
    }
  },
  {
    "id": "5989887",
    "pageUrl": "/matches/es-setif-vs-usm-khenchela/d40wrgqh#5989887",
    "opponent": {
      "id": "1387869",
      "name": "USM Khenchela",
      "score": 1
    },
    "home": {
      "id": "1387869",
      "name": "USM Khenchela",
      "score": 1
    },
    "away": {
      "id": "45655",
      "name": "ES Sétif",
      "score": 1
    },
    "displayTournament": true,
    "notStarted": false,
    "tournament": {
      "stage": ""
    },
    "status": {
      "utcTime": "2026-11-30T13:00:00.000Z",
      "halfs": {
        "firstHalfStarted": "30.11.2026 14:01:45",
        "secondHalfStarted": "30.11.2026 15:05:55"
      },
      "periodLength": 45,
      "finished": true,
      "started": true,
      "cancelled": false,
      "awarded": false,
      "scoreStr": "1 - 1",
      "reason": {
        "short": "FT",
        "shortKey": "fulltime_short",
        "long": "Full-Time",
        "longKey": "finished"
      }
    }
  },
  {
    "id": "5989889",
    "pageUrl": "/matches/cr-temouchent-vs-olympique-akbou/p0fk4e4e#5989889",
    "opponent": {
      "id": "1660716",
      "name": "Olympique Akbou",
      "score": 0
    },
    "home": {
      "id": "1660716",
      "name": "Olympique Akbou",
      "score": 0
    },
    "away": {
      "id": "319205",
      "name": "CR Temouchent",
      "score": 0
    },
    "displayTournament": true,
    "notStarted": true,
    "tournament": {
      "stage": ""
    },
    "status": {
      "utcTime": "2026-12-01T13:00:00Z",
      "started": false,
      "cancelled": false,
      "finished": false
    }
  }
];

// ---------- (1) F1: parse accepts the live bare-array shape ----------
{
  const games = srcFbParseFotmob(fmLiveBare);
  ok("1a bare-array parse returns all 4 live fixtures", games.length === 4, JSON.stringify(games.length));
  const biar = games.find((g) => g.id === "fm5989888");
  ok("1b verbatim 30 Nov finished: JS El Biar 2-0 ASO Chlef, st post", !!biar && biar.hs === 2 && biar.as === 0 && biar.st === "post" && biar.home === "JS El Biar" && biar.away === "ASO Chlef", JSON.stringify(biar));
  const biskra = games.find((g) => g.id === "fm5989886");
  ok("1c verbatim 30 Nov finished: US Biskra 0-0 MB Rouissat, st post", !!biskra && biskra.hs === 0 && biskra.as === 0 && biskra.st === "post", JSON.stringify(biskra));
  const khenchela = games.find((g) => g.id === "fm5989887");
  ok("1d verbatim 30 Nov finished: USM Khenchela 1-1 ES Setif, st post", !!khenchela && khenchela.hs === 1 && khenchela.as === 1 && khenchela.st === "post", JSON.stringify(khenchela));
  const akbou = games.find((g) => g.id === "fm5989889");
  ok("1e verbatim 1 Dec pre: Olympique Akbou vs CR Temouchent, st pre, ko kept", !!akbou && akbou.st === "pre" && akbou.ko === Date.parse("2026-12-01T13:00:00Z"), JSON.stringify(akbou));
  ok("1f old shapes still parse ({fixtures} + {leagues[].matches[]})", srcFbParseFotmob({ fixtures: fmLiveBare }).length === 4 && srcFbParseFotmob({ leagues: [{ matches: fmLiveBare }] }).length === 4);
  ok("1g parse never throws on junk", srcFbParseFotmob(null).length === 0 && srcFbParseFotmob({}).length === 0 && srcFbParseFotmob("x").length === 0 && srcFbParseFotmob([]).length === 0);
}

// ---------- mocked network + env (same shape as test-football-src-2026-11-28) ----------
const fmDetailsBiar = { // matchDetails for 5989888: 2 goals, header teams in base orientation
  header: { teams: [{ name: "JS El Biar" }, { name: "ASO Chlef" }] },
  content: { matchFacts: { events: { events: [
    { type: "Goal", time: 17, isHome: true, player: { name: "First Scorer" } },
    { type: "Goal", time: 63, isHome: true, player: { name: "Second Scorer" } },
  ] } } },
};
const fmDetailsKhenchela = { // matchDetails for 5989887: 1-1, one goal each side
  header: { teams: [{ name: "USM Khenchela" }, { name: "ES Sétif" }] },
  content: { matchFacts: { events: { events: [
    { type: "Goal", time: 41, isHome: true, player: { name: "Khenchela Scorer" } },
    { type: "Goal", time: 78, isHome: false, player: { name: "Setif Scorer" } },
  ] } } },
};
const mode = { s365: "fail" }; // 365 down -> the FotMob leg must serve the day
const resp = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });
const mockFetch = async (url) => {
  const u = String(url);
  if (u.includes("365scores.com/web/games/current")) return resp(500, {});
  if (u.includes("365scores.com/web/game/")) return resp(500, {});
  if (u.includes("fotmob.com/api/data/fixtures")) return resp(200, fmLiveBare); // LIVE shape: bare array
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    if (u.includes("matchId=5989888")) return resp(200, fmDetailsBiar);
    if (u.includes("matchId=5989887")) return resp(200, fmDetailsKhenchela);
    return resp(200, { header: { teams: [] }, content: { matchFacts: { events: { events: [] } } } });
  }
  if (u.includes("thesportsdb.com")) return resp(200, { events: [] });
  return resp(404, {});
};
globalThis.fetch = mockFetch;
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    _store: store,
    SRC_FOOTBALL: initial.SRC_FOOTBALL,
    STATE: {
      get: async (k, fmt) => {
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const fresh = (flag = "1") => { subReset(0); return fakeEnv({ SRC_FOOTBALL: flag }); };

// ---------- (2) F1 end-to-end: 365 down -> FotMob leg serves the day from the bare array ----------
{
  const env = fresh();
  const out = await srcFootballAlgDay(env, YMD);
  ok("2a failover reaches fotmob on the live bare-array shape", out.ok === true && out.via === "fotmob", JSON.stringify(out.via));
  ok("2b fotmob leg returns the 3 games of the Algiers day (1 Dec filtered out)", out.games.length === 3, JSON.stringify(out.games.map((g) => g.id)));
  const biar = out.games.find((g) => g.id === "fm5989888");
  ok("2c details scorers attach through the revived leg (2 home goals)", !!biar && biar.scorers.length === 2 && biar.scorers[0].name === "First Scorer" && biar.scorers[0].min === 17 && biar.scorers[0].team === "JS El Biar", JSON.stringify(biar?.scorers));
  const khenchela = out.games.find((g) => g.id === "fm5989887");
  ok("2d details scorers attach for the 1-1 (one each side)", !!khenchela && khenchela.scorers.length === 2 && khenchela.scorers[1].name === "Setif Scorer" && khenchela.scorers[1].team === "ES Sétif", JSON.stringify(khenchela?.scorers));
}

// ---------- (3) F4: orientation when the FIRST header team is unnamed ----------
// Fixtures (bare array) + details keyed by matchId; the header's first team has no
// name while the second is identified. Before the fix both cases returned [].
const fmF4Fixtures = [
  { id: 8000001, home: { name: "JS Kabylie", score: 0 }, away: { name: "MC Alger", score: 1 },
    status: { utcTime: "2026-11-30T17:00:00.000Z", started: true, finished: true } },
  { id: 8000002, home: { name: "JS Kabylie", score: 1 }, away: { name: "MC Alger", score: 0 },
    status: { utcTime: "2026-11-30T19:30:00.000Z", started: true, finished: true } },
];
const fmF4DetailsAway = { // header [unnamed, MC Alger] -> unnamed must be home; away goal (isHome false) belongs to MC Alger
  header: { teams: [{ name: "" }, { name: "MC Alger" }] },
  content: { matchFacts: { events: { events: [
    { type: "Goal", time: 85, isHome: false, player: { name: "Mohamed Benkhemassa" } },
  ] } } },
};
const fmF4DetailsHome = { // header [unnamed, JS Kabylie] -> unnamed must be away; home-side goal (isHome false: header[0] is the away side) belongs to JS Kabylie
  header: { teams: [{ name: "" }, { name: "JS Kabylie" }] },
  content: { matchFacts: { events: { events: [
    { type: "Goal", time: 85, isHome: false, player: { name: "Aimen Mahious" } },
  ] } } },
};
{
  const saveFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/fixtures")) return resp(200, fmF4Fixtures);
    if (u.includes("matchId=8000001")) return resp(200, fmF4DetailsAway);
    if (u.includes("matchId=8000002")) return resp(200, fmF4DetailsHome);
    return resp(404, {});
  };
  const env = fresh();
  const games = await srcFbFetchFotmob(env, YMD);
  const a = games.find((g) => g.id === "fm8000001");
  ok("3a unnamed first header team + identified away: scorer credited to MC Alger (was [] before fix)", !!a && a.scorers.length === 1 && a.scorers[0].name === "Mohamed Benkhemassa" && a.scorers[0].min === 85 && a.scorers[0].team === "MC Alger", JSON.stringify(a?.scorers));
  const b = games.find((g) => g.id === "fm8000002");
  ok("3b unnamed first header team + identified home: scorer credited to JS Kabylie (was [] before fix)", !!b && b.scorers.length === 1 && b.scorers[0].name === "Aimen Mahious" && b.scorers[0].min === 85 && b.scorers[0].team === "JS Kabylie", JSON.stringify(b?.scorers));
  globalThis.fetch = saveFetch;
}

console.log(`\nperfile-g83-fotmob-bare-array: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
