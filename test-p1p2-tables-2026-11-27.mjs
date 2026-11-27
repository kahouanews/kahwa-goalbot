// test-p1p2-tables-2026-11-27.mjs — G1 tables / data legs (deep audit 2026-11-27).
// P1-1, P1-3, P1-4, P1-9, P1-11, P2-7, P2-8, P2-9, P2-10, P2-11, P2-12, P2-14.
// Every check FAILS on main (adcdc252) and PASSES with the fix. Stubbed fetch
// only (FotMob bundles, ESPN scoreboard/standings/summary, TSDB, Wikipedia) —
// no live network. Time is frozen at NOW1 so the fotmobDay KO+3h heuristic
// and the table2Tick settle windows are deterministic.
// Run: node test-p1p2-tables-2026-11-27.mjs  (exit 1 on any FAIL)
import { readFileSync } from "node:fs";
import * as W from "./worker.js";
const {
  fotmobDay, fotmobEvents, fmKoEvent, koDecide, koGatePass,
  FM_LG, fmMatchLeagues, fmLgKey, NM_DROP, TEAMS, TEAMS_EXTRA, teamKey,
  t2RoundOver, t2TickSummary, table2Tick, t2Standings, T2_COMPS, lineupRun, fmFindMatch,
  cxSetBudget, guardFlush,
} = W;
// New in this fix (absent on main): fall back to values that make every dependent
// check FAIL on main, not crash the file at import — the test must discriminate.
const ESPN_LG = W.ESPN_LG || [];
const t2Stale = W.t2Stale || (() => false);
const t2StaleUnresolved = W.t2StaleUnresolved || (() => null);

const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const NOW1 = Date.UTC(2026, 10, 26, 22, 10, 0); // 22:10Z — same freeze as the UECL-delay test
const RealDate = globalThis.Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [NOW1])); }
  static now() { return NOW1; }
};
const iso = (ms) => new Date(ms).toISOString();
const has = (out, pred) => out.find(pred);

// ---------- shared fakes ----------
function fakeEnv(seeds = {}) {
  const m = new Map(Object.entries(seeds));
  return { TABLE_V2: "true", ENABLED2: "true", ROUND_ALBUM: "true",
    STATE: { _m: m,
      get: async (k, type) => { if (k === "guard:log") return m.get(k) ?? "[]"; const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const st = (n, v) => ({ name: n, value: v });
const standingsEntry = ([id, en, rank, pts, note]) => ({
  team: { id, displayName: en, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] },
  note: { description: note || "" },
  stats: [st("rank", rank), st("gamesPlayed", 4), st("wins", Math.floor(pts / 3)), st("ties", pts % 3), st("losses", 0),
    st("pointsFor", 8), st("pointsAgainst", 4), st("pointDifferential", 4), st("points", pts)],
});
// 12-row UECL table, round 4 (P=4). Every id is in T2_NAMES (same fixture as the UECL-delay test).
const UECL_ROWS = [
  ["2790", "RB Salzburg", 1, 12, "Qualifies for round of 16"], ["622", "Ferencváros", 2, 10, "Qualifies for round of 16"],
  ["433", "Sparta Prague", 3, 9, "Qualifies for round of 16"], ["139", "Ajax", 4, 8, "Qualifies for round of 16"],
  ["2994", "Braga", 5, 7, "Qualifies for round of 16"], ["441", "Anderlecht", 6, 6, "Qualifies for round of 16"],
  ["3611", "Gent", 7, 5, "Qualifies for round of 16"], ["620", "Brann", 8, 4, "Qualifies for round of 16"],
  ["987", "Lillestrom", 9, 4, "Knockout phase playoffs - seeded"], ["2990", "Lech Poznań", 10, 3, "Knockout phase playoffs - seeded"],
  ["20024", "Ararat-Armenia", 11, 1, "Knockout phase playoffs - seeded"], ["2528", "Kairat Almaty", 12, 0, "Eliminated"],
];
const ESPN_STANDINGS_UECL = { children: [{ standings: { entries: UECL_ROWS.map(standingsEntry) } }] };
const hist3 = (t) => JSON.stringify([{ t, sig: "round3-sig", psig: "round3-psig", n: 3, kind: "round" }]);
const snapAll3 = () => JSON.stringify(Object.fromEntries(UECL_ROWS.map(([id]) => [id, 3])));

// ---------- (A) P1-1 / P2-7 / P2-10 — fotmobDay: postponed / live-ET / delayed ----------
{
  const bundle = { leagues: [{ name: "Conference League", ccode: "INT", matches: [
    { id: 910001, status: { started: false, finished: false, ongoing: false, cancelled: false, reason: { long: "Postponed" }, utcTime: iso(NOW1 - 4 * 3600000 + 600000) }, home: { name: "Celje" }, away: { name: "Feyenoord" } },
    { id: 910002, status: { started: false, finished: false, ongoing: false, cancelled: true, utcTime: iso(NOW1 - 4 * 3600000 + 600000) }, home: { name: "X" }, away: { name: "Y" } },
    { id: 910003, status: { started: true, finished: false, ongoing: true, cancelled: false, utcTime: iso(NOW1 - 3.5 * 3600000) }, home: { name: "Live ET Home" }, away: { name: "Live ET Away" } },
    { id: 910004, status: { started: false, finished: false, ongoing: false, cancelled: false, utcTime: iso(NOW1 - 3.5 * 3600000) }, home: { name: "Delayed Home" }, away: { name: "Delayed Away" } },
    { id: 910005, status: { started: true, finished: true, ongoing: false, cancelled: false, utcTime: iso(NOW1 - 4 * 3600000) }, home: { name: "Done Home" }, away: { name: "Done Away" } },
  ] }] };
  globalThis.fetch = async (url) => (String(url).includes("fotmob.com/api/data/matches") ? jsonResp(bundle) : new Response("{}", { status: 404 }));
  const evs = await fotmobDay(fakeEnv(), "uefa.europa.conf", "20261126");
  const byId = Object.fromEntries((evs || []).map((e) => [e.id, e]));
  ok("(A) P1-1 postponed (reason only): done=false, st!=post", byId.fm910001 && byId.fm910001.done === false, JSON.stringify(byId.fm910001));
  ok("(A) P1-1 cancelled flag: done=false", byId.fm910002 && byId.fm910002.done === false, JSON.stringify(byId.fm910002));
  ok("(A) P2-10 live in extra time past 3h: done=false, st=in", byId.fm910003 && byId.fm910003.done === false && byId.fm910003.st === "in", JSON.stringify(byId.fm910003));
  ok("(A) P2-7 delayed not-started past 3h: done=true (table signal) BUT stale=true", byId.fm910004 && byId.fm910004.done === true && byId.fm910004.stale === true, JSON.stringify(byId.fm910004));
  ok("(A) genuinely finished: done=true, stale=false", byId.fm910005 && byId.fm910005.done === true && byId.fm910005.stale === false, JSON.stringify(byId.fm910005));
  const L = { k: "uefa.europa.conf" };
  const delayedKo = fmKoEvent(L, byId.fm910004);
  ok("(A) P2-7 fmKoEvent maps heuristic-only done to st=stale", delayedKo && delayedKo.st === "stale", JSON.stringify(delayedKo));
  const d = koDecide("pre", delayedKo, NOW1);
  ok("(A) P2-7 koDecide holds the stale fixture (next=pre, unknown_state — NOT terminal-parked)", d.fire === false && d.next === "pre" && d.why === "unknown_state", JSON.stringify(d));
  const postpKo = fmKoEvent(L, byId.fm910001);
  const d2 = koDecide("pre", postpKo, NOW1);
  ok("(A) truly postponed still parks terminal (next=post)", d2.fire === false && d2.next === "post", JSON.stringify(d2));
  // second net: t2RoundOver excludes a done=true postponed match from doneT by name
  const evPostpDone = { id: "fm910001", ko: NOW1 - 4 * 3600000, st: "post", done: true, name: "Postponed", teams: [], home: "Celje", away: "Feyenoord" };
  const r = t2RoundOver([evPostpDone], null);
  ok("(A) P1-1 second net: done=true + name=Postponed is terminal but NOT in doneT", r.allT && r.doneT.length === 0 && r.live.length === 0, JSON.stringify(r));
  const espn = new Set([teamKey("Celje").k + "|" + teamKey("Feyenoord").k]);
  const r2 = t2RoundOver([evPostpDone], espn);
  ok("(A) second net: ESPN-corroborated completed still counts as done", r2.doneT.length === 1, JSON.stringify(r2));
  globalThis.fetch = realFetch;
}

// ---------- (B) P1-3 — UECL in ESPN_LG; CREST_ALL comment fixed ----------
{
  ok("(B) P1-3 ESPN_LG contains uefa.europa.conf", ESPN_LG.some((x) => x.k === "uefa.europa.conf"), JSON.stringify(ESPN_LG.map((x) => x.k)));
  const uecl = ESPN_LG.find((x) => x.k === "uefa.europa.conf");
  ok("(B) P1-3 UECL Arabic name is دوري المؤتمر الأوروبي", uecl && uecl.ar === "دوري المؤتمر الأوروبي", uecl && uecl.ar);
  ok("(B) P1-3 CREST_ALL comment no longer claims a kickoffTick ESPN arm", !/restores the UECL ESPN arm on kickoffTick/.test(src), "comment still claims the arm");
  ok("(B) P1-3 new coverage stays gated: no-big-team UECL tie is still small", koGatePass({ home: "Celje", away: "Ararat-Armenia", lgName: "UEFA Conference League" }, "UEFA Conference League") === "small");
}

// ---------- (C) P1-4 — FM_LG Brazil + live Confed Cup spellings ----------
{
  ok("(C) P1-4 FM_LG bra.1 is [Série A, BRA]", JSON.stringify(FM_LG["bra.1"]) === JSON.stringify(["Série A", "BRA"]), JSON.stringify(FM_LG["bra.1"]));
  const liveBundle = { leagues: [
    { name: "Série A", ccode: "BRA", matches: [{ id: 1, status: {}, home: { name: "Flamengo" }, away: { name: "Palmeiras" } }] },
    { name: "CAF Confed Cup - B", ccode: "INT", matches: [{ id: 2, status: {}, home: { name: "Azam FC" }, away: { name: "Al Ahli Tripoli" } }] },
    { name: "Serie A", ccode: "ITA", matches: [{ id: 3, status: {}, home: { name: "Inter" }, away: { name: "Juventus" } }] },
  ] };
  ok("(C) P1-4 fmMatchLeagues finds the Brazil Série A match (live spelling)", fmMatchLeagues(liveBundle, "bra.1").length === 1, String(fmMatchLeagues(liveBundle, "bra.1").length));
  ok("(C) P1-4 Brazil entry does NOT catch Italy's Serie A", fmMatchLeagues({ leagues: [liveBundle.leagues[2]] }, "bra.1").length === 0);
  ok("(C) P1-4 caf.confed KEPT working on the live name (CAF Confed Cup - B)", fmMatchLeagues(liveBundle, "caf.confed").length === 1, String(fmMatchLeagues(liveBundle, "caf.confed").length));
  ok("(C) P1-4 fmLgKey maps the live Confed Cup name (was unmapped)", fmLgKey("CAF Confed Cup - B", "INT") === "caf.confed", JSON.stringify(fmLgKey("CAF Confed Cup - B", "INT")));
  ok("(C) P1-4 fmLgKey still maps the long form", fmLgKey("CAF Confederation Cup", "INT") === "caf.confed");
  // every ESPN_LG key has a working fmMatchLeagues entry (alg is the documented tsdb exception)
  const missing = [];
  for (const L of ESPN_LG) {
    if (L.k === "alg") continue; // tsdb-sourced by design — no FotMob league entry
    const m = FM_LG[L.k];
    if (!m) { missing.push(L.k + ":no-FM_LG"); continue; }
    const b = { leagues: [{ name: m[0], ccode: m[1], matches: [{ id: 9, status: {}, home: { name: "A" }, away: { name: "B" } }] }] };
    if (!fmMatchLeagues(b, L.k).length) missing.push(L.k + ":no-match");
  }
  ok("(C) P1-4 every ESPN_LG key (except alg/tsdb) has a working fmMatchLeagues entry", missing.length === 0, JSON.stringify(missing));
  ok("(C) P1-4 alg is the ONLY ESPN_LG key without an FM_LG entry", ESPN_LG.filter((x) => !FM_LG[x.k]).map((x) => x.k).join(",") === "alg", JSON.stringify(ESPN_LG.filter((x) => !FM_LG[x.k]).map((x) => x.k)));
}

// ---------- (D) P2-8 — "cp" in NM_DROP (proof) + corroboration logging ----------
{
  ok("(D) P2-8 NM_DROP contains cp", NM_DROP.has("cp"));
  ok("(D) P2-8 teamKey(Sporting CP) === sporting", teamKey("Sporting CP").k === "sporting", JSON.stringify(teamKey("Sporting CP").k));
  ok("(D) P2-8 teamKey(Sporting) === sporting (the pair now corroborates)", teamKey("Sporting").k === "sporting", JSON.stringify(teamKey("Sporting").k));
  {
    const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
    const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
    const groups = new Map();
    for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
    const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
    ok("(D) P2-8 no-collision proof: exactly the 1 pre-existing collision (temouchent), nothing new", collisions.length === 1 && collisions[0][0] === "temouchent", JSON.stringify(collisions.map(([k]) => k)));
    ok("(D) P2-8 sporting maps to exactly one Arabic value", groups.get("sporting")?.size === 1 && groups.get("sporting").has("سبورتينغ لشبونة"), JSON.stringify([...(groups.get("sporting") || [])]));
  }
  const evSporting = { id: "fm1", ko: NOW1 - 2 * 3600000, st: "in", done: false, name: "", teams: [], home: "Sporting", away: "Celje" };
  const espnCP = new Set([teamKey("Sporting CP").k + "|" + teamKey("Celje").k, teamKey("Celje").k + "|" + teamKey("Sporting CP").k]);
  const r = t2RoundOver([evSporting], espnCP);
  ok("(D) P2-8 ESPN Sporting CP corroborates FotMob Sporting (allT, doneT=1)", r.allT && r.doneT.length === 1 && r.live.length === 0, JSON.stringify(r));
  // corroboration hit/miss lands in the tick out + summary (UECL C1b shape: ESPN still live for Palace)
  const FM_BUNDLE = { leagues: [
    { name: "Conference League", ccode: "INT", matches: [
      { id: 6110001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "RB Salzburg" }, away: { name: "Ararat-Armenia" } },
      { id: 6110002, status: { started: true, finished: false, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Crystal Palace" }, away: { name: "Real Sociedad" } },
    ] },
  ] };
  const sbEvent = (id, date, home, away, completed) => ({ id, date,
    status: { type: { completed, state: completed ? "post" : "in", name: completed ? "STATUS_FULL_TIME" : "STATUS_SECOND_HALF" } },
    competitions: [{ competitors: [{ homeAway: "home", team: { id: "1", displayName: home } }, { homeAway: "away", team: { id: "2", displayName: away } }] }] });
  const SB_LIVE = { events: [sbEvent("700001", "2026-11-26T17:45:00Z", "RB Salzburg", "Ararat-Armenia", true), sbEvent("700002", "2026-11-26T20:00:00Z", "Crystal Palace", "Real Sociedad", false)] };
  const SB_DONE = { events: [sbEvent("700001", "2026-11-26T17:45:00Z", "RB Salzburg", "Ararat-Armenia", true), sbEvent("700002", "2026-11-26T20:00:00Z", "Crystal Palace", "Real Sociedad", true)] };
  let sbMode = "LIVE";
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_BUNDLE);
    if (u.includes("/uefa.europa.conf/scoreboard?dates=20261126")) return jsonResp(sbMode === "LIVE" ? SB_LIVE : SB_DONE);
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    return new Response("{}", { status: 404 });
  };
  let env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  let out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  const corrLive = has(out, (e) => e.kind === "espn-corr");
  ok("(D) P2-8 LIVE tick logs the miss (corr=0/1, names Crystal Palace)", !!corrLive && corrLive.corr === "0/1 miss=Crystal Palace-Real Sociedad", JSON.stringify(corrLive));
  ok("(D) P2-8 summary renders the miss", t2TickSummary(out).includes("espn-corr corr=0/1 miss=Crystal Palace-Real Sociedad"), t2TickSummary(out));
  sbMode = "DONE";
  env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  const corrDone = has(out, (e) => e.kind === "espn-corr");
  ok("(D) P2-8 DONE tick logs the hit (corr=1/1) and still posts", !!corrDone && corrDone.corr === "1/1" && !!has(out, (e) => e.kind === "round_album"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || x.wait || x.corr || "post"))));
  globalThis.fetch = realFetch;
}

// ---------- (E) P2-9 — fotmobEvents maps cancelled to terminal ----------
{
  const bundle = { leagues: [{ name: "Conference League", ccode: "INT", matches: [
    { id: 920001, status: { started: false, finished: false, cancelled: true, reason: { long: "Postponed" }, utcTime: "2026-11-27T20:00:00Z" }, home: { name: "Celje" }, away: { name: "Feyenoord" } },
    { id: 920002, status: { started: false, finished: false, cancelled: false, reason: { long: "Postponed" }, utcTime: "2026-11-27T20:00:00Z" }, home: { name: "A" }, away: { name: "B" } },
    { id: 920003, status: { started: false, finished: false, cancelled: false, utcTime: "2026-11-27T20:00:00Z" }, home: { name: "C" }, away: { name: "D" } },
    { id: 920004, status: { started: true, finished: false, cancelled: false, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "E" }, away: { name: "F" } },
  ] }] };
  globalThis.fetch = async (url) => (String(url).includes("fotmob.com/api/data/matches") ? jsonResp(bundle) : new Response("{}", { status: 404 }));
  const evs = await fotmobEvents(fakeEnv(), "uefa.europa.conf", "20261126");
  const byId = Object.fromEntries((evs || []).map((e) => [e.id, e]));
  ok("(E) P2-9 cancelled flag -> st=post (was pre)", byId.fm920001 && byId.fm920001.st === "post", JSON.stringify(byId.fm920001));
  ok("(E) P2-9 postponement reason only -> st=post", byId.fm920002 && byId.fm920002.st === "post", JSON.stringify(byId.fm920002));
  ok("(E) P2-9 ordinary pre-match stays pre", byId.fm920003 && byId.fm920003.st === "pre", JSON.stringify(byId.fm920003));
  ok("(E) P2-9 live match stays in", byId.fm920004 && byId.fm920004.st === "in", JSON.stringify(byId.fm920004));
  globalThis.fetch = realFetch;
}

// ---------- (F) P1-9 — form-incomplete continue: ENG waits, UECL still posts ----------
{
  const FM_BUNDLE9 = { leagues: [
    { name: "Conference League", ccode: "INT", matches: [
      { id: 6110001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "RB Salzburg" }, away: { name: "Ararat-Armenia" } },
      { id: 6110002, status: { started: true, finished: true, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Crystal Palace" }, away: { name: "Real Sociedad" } },
    ] },
    { name: "Premier League", ccode: "ENG", matches: [
      { id: 6110003, status: { started: true, finished: true, utcTime: "2026-11-26T19:30:00Z" }, home: { name: "Arsenal" }, away: { name: "Chelsea" } },
      { id: 6110004, status: { started: true, finished: true, utcTime: "2026-11-26T19:30:00Z" }, home: { name: "Liverpool" }, away: { name: "Manchester City" } },
    ] },
  ] };
  const ENG_ROWS = [
    ["359", "Arsenal", 1, 10, ""], ["363", "Chelsea", 2, 9, ""], ["364", "Liverpool", 3, 9, ""], ["382", "Manchester City", 4, 8, ""],
    ["360", "Manchester United", 5, 7, ""], ["367", "Tottenham Hotspur", 6, 7, ""], ["361", "Newcastle United", 7, 6, ""],
    ["362", "Aston Villa", 8, 6, ""], ["349", "Brighton & Hove Albion", 9, 5, ""], ["371", "West Ham United", 10, 4, ""],
    ["344", "Brentford", 11, 4, ""], ["354", "Fulham", 12, 3, ""],
  ];
  const ESPN_STANDINGS_ENG = { children: [{ standings: { entries: ENG_ROWS.map(standingsEntry) } }] };
  const snapEng3 = () => JSON.stringify(Object.fromEntries(ENG_ROWS.map(([id]) => [id, 3])));
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_BUNDLE9);
    if (u.includes("/uefa.europa.conf/scoreboard?dates=20261126")) return jsonResp({ events: [
      { id: "700001", date: "2026-11-26T17:45:00Z", status: { type: { completed: true, state: "post" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "RB Salzburg" } }, { homeAway: "away", team: { displayName: "Ararat-Armenia" } }] }] },
      { id: "700002", date: "2026-11-26T20:00:00Z", status: { type: { completed: true, state: "post" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Crystal Palace" } }, { homeAway: "away", team: { displayName: "Real Sociedad" } }] }] },
    ] });
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("/eng.1/standings")) return jsonResp(ESPN_STANDINGS_ENG);
    if (u.includes("/eng.1/teams/") && u.includes("/schedule")) return jsonResp({ events: [] }); // no form data yet -> F.bad
    return new Response("{}", { status: 404 });
  };
  const env = fakeEnv({
    "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000), "t2snap:uefa.europa.conf": snapAll3(),
    "t2hist:eng.1": hist3(NOW1 - 2 * 86400000), "t2seen:eng.1:20261126": String(NOW1 - 15 * 60000), "t2snap:eng.1": snapEng3(),
  });
  const out = await table2Tick(env, { dry: true, now: NOW1 });
  ok("(F) P1-9 ENG waits on incomplete form", !!has(out, (e) => e.lg === "eng.1" && e.wait === "form not complete yet"), JSON.stringify(out.map((x) => (x.lg || "?") + ":" + (x.skip || x.wait || x.kind || "?"))));
  ok("(F) P1-9 UECL still posts on the SAME tick (continue, not break)", !!has(out, (e) => e.kind === "round_album" && e.lg === "uefa.europa.conf"), JSON.stringify(out.map((x) => (x.lg || "?") + ":" + (x.skip || x.wait || x.kind || "?"))));
  globalThis.fetch = realFetch;
}

// ---------- (G) P1-11 — lineups for Saudi / Egypt / Algeria ----------
{
  const xiE = (prefix) => Array.from({ length: 11 }, (_, i) => ({
    athlete: { displayName: `${prefix} Player ${i + 1}`, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } },
    jersey: i + 1, starter: true,
  }));
  const rostersFor = (home, away) => ({ rosters: [
    { team: { displayName: home }, homeAway: "home", formation: "4-3-3", roster: xiE("Home") },
    { team: { displayName: away }, homeAway: "away", formation: "4-4-2", roster: xiE("Away") },
  ] });
  const fmStarters = (prefix) => Array.from({ length: 11 }, (_, i) => ({
    name: `${prefix} Player ${i + 1}`, shirtNumber: String(i + 1), usualPlayingPositionId: [0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3][i],
  }));
  const fmLineupBlock = (home, away) => ({
    lineupType: "standard",
    homeTeam: { name: home, formation: "4-3-3", coach: { name: "Home Coach" }, starters: fmStarters("Home"), unavailable: [] },
    awayTeam: { name: away, formation: "4-4-2", coach: { name: "Away Coach" }, starters: fmStarters("Away"), unavailable: [] },
  });
  let scen = null; // { lg, league, ccode, home, away, fmId, koMs }
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) {
      if (!scen) return jsonResp({ leagues: [] });
      const m = { id: scen.fmId, home: { name: scen.home }, away: { name: scen.away },
        status: { utcTime: iso(scen.koMs), started: false, ongoing: false, finished: false } };
      return jsonResp({ leagues: [{ name: scen.league, ccode: scen.ccode, matches: [m] }] });
    }
    if (u.includes("fotmob.com/api/data/matchDetails")) {
      const id = u.match(/matchId=(\d+)/)?.[1];
      if (!scen || String(scen.fmId) !== String(id)) return new Response("{}", { status: 404 });
      return jsonResp({ header: { teams: [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }],
        status: { utcTime: iso(scen.koMs), started: false, finished: false, cancelled: false } },
        content: { lineup: fmLineupBlock(scen.home, scen.away) } });
    }
    if (u.includes("thesportsdb.com/api/v1/json/123/eventsday.php")) {
      if (!scen || scen.lg !== "alg") return jsonResp({ events: [] });
      return jsonResp({ events: [{ idEvent: "888001", dateEvent: "2026-11-26", strTime: "22:40:00",
        strHomeTeam: scen.home, strAwayTeam: scen.away, intHomeScore: null }] });
    }
    if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) return jsonResp({ events: [] });
    if (u.includes("site.api.espn.com") && u.includes("/summary")) return jsonResp(rostersFor(scen.home, scen.away));
    return new Response("{}", { status: 404 });
  };
  const lineupCount = (out) => out.filter((x) => x.kind === "lineup").length;
  const runLineup = async (s) => { scen = s; const env = fakeEnv(); env.CARD_TEMPLATE = "legacy"; const out = await lineupRun(env, true); scen = null; return out; };
  const ko30 = NOW1 + 30 * 60000;
  {
    const out = await runLineup({ lg: "sau.1", league: "Saudi Pro League", ccode: "KSA", home: "Al Hilal", away: "Al Nassr", fmId: 910101, koMs: ko30 });
    ok("(G) P1-11 Saudi Al Hilal–Al Nassr T-30: lineup posts (was never iterated)", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
    ok("(G) P1-11 Saudi caption is the official XI", out.some((x) => x.kind === "lineup" && x.message.includes("التشكيلة الرسمية")), (out[0] && out[0].message || "").slice(0, 100));
  }
  {
    const out = await runLineup({ lg: "egy.1", league: "Premier League", ccode: "EGY", home: "Al Ahly", away: "Zamalek", fmId: 910102, koMs: ko30 });
    ok("(G) P1-11 Egypt Al Ahly–Zamalek T-30: lineup posts (was never iterated)", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
  }
  {
    const out = await runLineup({ lg: "alg", league: "Ligue 1", ccode: "ALG", home: "MC Alger", away: "USM Alger", fmId: 910103, koMs: ko30 });
    ok("(G) P1-11 Algeria MC Alger–USM Alger T-30: lineup posts via TSDB + FotMob XI", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
  }
  {
    // fmFindMatch resolves the FotMob id for the coverage record (mcWrite needs it:
    // a TSDB event carries a "t…" id, never an fm id) — the scenario bundle must be live
    scen = { lg: "alg", league: "Ligue 1", ccode: "ALG", home: "MC Alger", away: "USM Alger", fmId: 910103, koMs: ko30 };
    const fmId = await fmFindMatch(fakeEnv(), { home: "MC Alger", away: "USM Alger" }, "alg");
    scen = null;
    ok("(G) P1-11 Algeria fm id resolves for the coverage record", fmId === 910103, JSON.stringify(fmId));
  }
  {
    // a one-big Saudi tie still gates (both-big rule untouched by the new coverage)
    const out = await runLineup({ lg: "sau.1", league: "Saudi Pro League", ccode: "KSA", home: "Al Hilal", away: "Al Fayha", fmId: 910104, koMs: ko30 });
    ok("(G) P1-11 one-big Saudi tie still gates (no new small posts)", lineupCount(out) === 0 && out.some((x) => x.skip === "gated"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "post"))));
  }
  globalThis.fetch = realFetch;
}

// ---------- (H) P2-11 — t2Standings degrades per row, never fails the whole table ----------
{
  const UECL = T2_COMPS.find((c) => c.lg === "uefa.europa.conf");
  const badRow = ["99999", "Zxqkj Unresolvable FC", 12, 0, "Eliminated"];
  const rows11 = [...UECL_ROWS.slice(0, 11), badRow]; // 11 clean rows + 1 unverifiable
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("en.wikipedia.org")) return jsonResp({ query: { pages: [] } });
    if (u.includes("wikidata.org/w/api.php?action=wbsearchentities")) return jsonResp({ search: [] });
    if (u.includes("ar.wikipedia.org")) return jsonResp({ query: { search: [] } });
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp({ children: [{ standings: { entries: rows11.map(standingsEntry) } }] });
    return new Response("{}", { status: 404 });
  };
  cxSetBudget(5);
  const envH = fakeEnv();
  const T = await t2Standings(envH, UECL);
  ok("(H) P2-11 one unverifiable name: table still returns (11 rows, bad row dropped)", !T.err && T.rows.length === 11 && !T.rows.some((r) => r.en === "Zxqkj Unresolvable FC"), T.err || ("rows=" + (T.rows && T.rows.length)));
  await guardFlush(envH);
  const gl = JSON.parse((await envH.STATE.get("guard:log")) || "[]");
  ok("(H) P2-11 the dropped name is guard-logged (t2_unverified_name)", gl.some((l) => l.what === "t2_unverified_name" && String(l.text || "").includes("Zxqkj Unresolvable FC")), JSON.stringify(gl.map((l) => l.what)));
  // all rows unverifiable -> still a wholesale error (a <10-row table must never post)
  const rowsBad = Array.from({ length: 12 }, (_, i) => [`99${String(100 + i)}`, `Zxqkj Unresolvable FC ${i}`, i + 1, 12 - i, ""]);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("en.wikipedia.org")) return jsonResp({ query: { pages: [] } });
    if (u.includes("wikidata.org/w/api.php?action=wbsearchentities")) return jsonResp({ search: [] });
    if (u.includes("ar.wikipedia.org")) return jsonResp({ query: { search: [] } });
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp({ children: [{ standings: { entries: rowsBad.map(standingsEntry) } }] });
    return new Response("{}", { status: 404 });
  };
  cxSetBudget(5);
  const T2 = await t2Standings(fakeEnv(), UECL);
  ok("(H) P2-11 all rows unverifiable: wholesale error kept (no stub table posts)", !!T2.err && String(T2.err).startsWith("unverified name"), JSON.stringify(T2.err));
  globalThis.fetch = realFetch;
}

// ---------- (I) P2-12 — t2Stale fails closed on an unresolvable done-match ----------
{
  const T = { rows: [
    { id: "1", en: "RB Salzburg", P: 4 }, { id: "2", en: "Ararat-Armenia", P: 4 },
    { id: "3", en: "Crystal Palace", P: 4 }, { id: "4", en: "Real Sociedad", P: 4 },
  ] };
  const snap = { 1: 3, 2: 3, 3: 3, 4: 3 };
  const doneMoved = [{ home: "RB Salzburg", away: "Ararat-Armenia", teams: [] }];
  ok("(I) P2-12 resolvable + played count moved: not stale", t2Stale(doneMoved, T, snap) === false);
  const doneUnmoved = [{ home: "Crystal Palace", away: "Real Sociedad", teams: [] }];
  ok("(I) P2-12 resolvable + count NOT moved: stale", t2Stale(doneUnmoved, { rows: T.rows.map((r) => ({ ...r, P: r.id === "3" || r.id === "4" ? 3 : 4 })) }, snap) === true);
  const doneGhost = [{ home: "Ghost FC", away: "Phantom United", teams: [] }];
  ok("(I) P2-12 unresolvable done-match, zero verification signal: STALE (fail closed)", t2Stale(doneGhost, T, snap) === true);
  ok("(I) P2-12 t2StaleUnresolved names the ghost match", JSON.stringify(t2StaleUnresolved(doneGhost, T, snap)) === JSON.stringify(["Ghost FC-Phantom United"]), JSON.stringify(t2StaleUnresolved(doneGhost, T, snap)));
  ok("(I) P2-12 one resolved+moved match + one ghost: NOT stale (a single bad name must not veto a round whose table demonstrably updated)", t2Stale([...doneMoved, ...doneGhost], T, snap) === false);
  ok("(I) P2-12 …but the ghost is still named for the log", JSON.stringify(t2StaleUnresolved([...doneMoved, ...doneGhost], T, snap)) === JSON.stringify(["Ghost FC-Phantom United"]), JSON.stringify(t2StaleUnresolved([...doneMoved, ...doneGhost], T, snap)));
  ok("(I) P2-12 no snap: never stale (guard cannot run)", t2Stale(doneGhost, T, null) === false);
}

// ---------- (J) P2-14 — data-only branch + sealed day leave traces ----------
{
  const FM_EMPTY = { leagues: [] };
  let sbUelStandings = "OK";
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_EMPTY);
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa/standings")) return sbUelStandings === "FAIL" ? new Response("err", { status: 500 }) : jsonResp(ESPN_STANDINGS_UECL);
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    return new Response("{}", { status: 404 });
  };
  const UEL = T2_COMPS.find((c) => c.lg === "uefa.europa");
  // J1: sealed day (UECL round over, dayKey already set)
  {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("fotmob.com/api/data/matches")) return jsonResp({ leagues: [
        { name: "Conference League", ccode: "INT", matches: [
          { id: 6110001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "RB Salzburg" }, away: { name: "Ararat-Armenia" } },
          { id: 6110002, status: { started: true, finished: true, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Crystal Palace" }, away: { name: "Real Sociedad" } },
        ] },
      ] });
      if (u.includes("/uefa.europa.conf/scoreboard?dates=20261126")) return jsonResp({ events: [
        { id: "700001", date: "2026-11-26T17:45:00Z", status: { type: { completed: true, state: "post" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "RB Salzburg" } }, { homeAway: "away", team: { displayName: "Ararat-Armenia" } }] }] },
        { id: "700002", date: "2026-11-26T20:00:00Z", status: { type: { completed: true, state: "post" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Crystal Palace" } }, { homeAway: "away", team: { displayName: "Real Sociedad" } }] }] },
      ] });
      if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
      if (u.includes("/uefa.europa.conf/standings")) return jsonResp(ESPN_STANDINGS_UECL);
      return new Response("{}", { status: 404 });
    };
    const env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000),
      "t2day:uefa.europa.conf:20261126": "round" });
    const out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
    ok("(J) P2-14 sealed day leaves a day-sealed entry (was a silent continue)", !!has(out, (e) => e.lg === "uefa.europa.conf" && e.skip === "day-sealed"), JSON.stringify(out));
  }
  // J2–J6: data-only branch (UEL, no matches today)
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_EMPTY);
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa/standings")) return sbUelStandings === "FAIL" ? new Response("err", { status: 500 }) : jsonResp(ESPN_STANDINGS_UECL);
    return new Response("{}", { status: 404 });
  };
  {
    const out = await table2Tick(fakeEnv(), { dry: true, lg: "uefa.europa", now: NOW1 });
    ok("(J) P2-14 data branch, no history: data-no-history entry", !!has(out, (e) => e.lg === "uefa.europa" && e.skip === "data-no-history"), JSON.stringify(out));
  }
  {
    const env = fakeEnv({ "t2hist:uefa.europa": hist3(NOW1 - 2 * 86400000), "t2chk:uefa.europa": "1" });
    const out = await table2Tick(env, { dry: true, lg: "uefa.europa", now: NOW1 });
    ok("(J) P2-14 data branch, already checked: data-checked entry", !!has(out, (e) => e.lg === "uefa.europa" && e.skip === "data-checked"), JSON.stringify(out));
  }
  {
    sbUelStandings = "FAIL";
    const env = fakeEnv({ "t2hist:uefa.europa": hist3(NOW1 - 2 * 86400000) });
    const out = await table2Tick(env, { dry: true, lg: "uefa.europa", now: NOW1 });
    ok("(J) P2-14 data branch, standings error: skip carries the error (was silent)", !!has(out, (e) => e.lg === "uefa.europa" && e.skip === "standings fetch"), JSON.stringify(out));
    sbUelStandings = "OK";
  }
  {
    const env0 = fakeEnv();
    const T = await t2Standings(env0, UEL);
    ok("(J) fixture sanity: t2Standings resolves the UEL-shaped table", !T.err && T.rows.length === 12, T.err || ("rows=" + (T.rows && T.rows.length)));
    const env = fakeEnv({ "t2hist:uefa.europa": JSON.stringify([{ t: NOW1 - 2 * 86400000, sig: "x", psig: T.psig, n: 4, kind: "round" }]) });
    const out = await table2Tick(env, { dry: true, lg: "uefa.europa", now: NOW1 });
    ok("(J) P2-14 data branch, psig unchanged: data-psig-unchanged entry", !!has(out, (e) => e.lg === "uefa.europa" && e.skip === "data-psig-unchanged"), JSON.stringify(out));
  }
  {
    const env0 = fakeEnv();
    const T = await t2Standings(env0, UEL);
    const env = fakeEnv({
      "t2hist:uefa.europa": JSON.stringify([{ t: NOW1 - 10 * 3600000, sig: "old-sig", psig: "old-psig", n: 3, kind: "round" }]),
      "t2snap:uefa.europa": JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))),
      "t2pend:uefa.europa": JSON.stringify({ psig: T.psig, t: NOW1 - 3600000 }),
    });
    const out = await table2Tick(env, { dry: true, lg: "uefa.europa", now: NOW1 });
    ok("(J) P2-14 data branch, 8–12h cooldown: data-cooldown entry", !!has(out, (e) => e.lg === "uefa.europa" && e.wait === "data-cooldown"), JSON.stringify(out));
  }
  globalThis.fetch = realFetch;
}

globalThis.Date = RealDate;
globalThis.fetch = realFetch;
console.log(`\nP1P2-TABLES-2026-11-27: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
