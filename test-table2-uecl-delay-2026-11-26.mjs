// UECL round-4 table, 52 min late (2026-11-26, Momo order "أبحث بعمق الامر مصيري جدا").
// ROOT CAUSE (proven from live evidence, see REPORT.md in uecl-table-missing-2026-11-26/):
// the table post LANDED at 23:40:45 CET (post 122114743101518080) — ~52 min after the
// last FT (~21:48Z). The delay has two structural legs + one invisibility leg:
//  (1) SIGHTING LAG (~20 min): table2Tick's round-over test trusted ONE source —
//      fotmobDay's per-match status. FotMob's day bundle serves a stale non-finished
//      status to Cloudflare Workers (documented 2026-11-17), so ONE stale "in" entry
//      vetoed the whole round. The worker's own mustCover pipeline had already seen
//      Crystal Palace–Real Sociedad as FT at 22:05:43Z (D1 mc_skip, first-FT times),
//      yet table2Tick could not see "all terminal" until the 22:25Z slot.
//      FIX: corroborate with the ESPN scoreboard (independent source, already t2Day's
//      fallback — but the fallback only runs when fotmobDay returns null/[], never
//      when it returns a stale "in"). t2EspnDone + t2RoundOver.
//  (2) SETTLE (~15 min): the 8-min settle + 15-min slot. For a UEFA league WITH a
//      snap the settle is redundant — t2Stale already waits when ESPN's table has not
//      reflected today's games — so the settle is skipped there only. Without a snap
//      t2Stale cannot guard, so the settle stays. FIX: snap-gated settle skip.
//  (3) INVISIBILITY: the scheduled slot discarded table2Tick's out[] and swallowed
//      throws, and table2Tick's silent `continue`s left no out entry at all — the
//      post looked "missing" for ~50 min with zero guard-log trace. FIX: out entries
//      on every decision point + the handler logs one table2_tick line per non-empty
//      tick (+ table2_throw on failure), same pattern as the NBA/awards slots.
// Fixtures are the REAL tonight shape: FotMob bundle with Crystal Palace "in" (stale),
// ESPN scoreboard with both matches completed, a 12-row UECL table (T2_NAMES ids).
// No live network: global fetch is stubbed.
import { t2EspnDone, t2RoundOver, t2TickSummary, table2Tick, t2Standings, T2_COMPS, teamKey } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
let sbUecl = "DONE"; // DONE | LIVE | FAIL — the ESPN scoreboard fixture for uefa.europa.conf 20261126
const NOW1 = Date.UTC(2026, 10, 26, 22, 10, 0); // 22:10Z — the slot that saw nothing tonight
// Freeze time at NOW1: fotmobDay heals a stale "in" via its 3h KO-age heuristic
// using REAL Date.now() — without this the C1b/C1c fixtures rot the moment real
// time passes KO+3h (23:00Z). Proven by the first A/B run (27 passed, 2 failed
// at ~23:05Z, when the heuristic had already healed the stale Palace entry).
// The worker resolves Date through the global object at call time, so the
// freeze applies to it too (imports above already ran — they capture nothing).
const RealDate = globalThis.Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [NOW1])); }
  static now() { return NOW1; }
};

// ---- fixtures: tonight, 26 Nov 2026, UECL round 4 ----
const FM_BUNDLE = { leagues: [
  { name: "Conference League", ccode: "INT", matches: [
    { id: 6110001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "RB Salzburg" }, away: { name: "Ararat-Armenia" } },
    { id: 6110002, status: { started: true, finished: false, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Crystal Palace" }, away: { name: "Real Sociedad" } },
  ] },
  { name: "Premier League", ccode: "ENG", matches: [
    { id: 6110003, status: { started: true, finished: true, utcTime: "2026-11-26T19:30:00Z" }, home: { name: "Arsenal" }, away: { name: "Chelsea" } },
    { id: 6110004, status: { started: true, finished: true, utcTime: "2026-11-26T19:30:00Z" }, home: { name: "Liverpool" }, away: { name: "Manchester City" } },
  ] },
] };
const sbEvent = (id, date, home, away, completed) => ({ id, date,
  status: { type: { completed, state: completed ? "post" : "in", name: completed ? "STATUS_FULL_TIME" : "STATUS_SECOND_HALF" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { id: "1", displayName: home } },
    { homeAway: "away", team: { id: "2", displayName: away } },
  ] }] });
const SB_UECL_DONE = { events: [
  sbEvent("700001", "2026-11-26T17:45:00Z", "RB Salzburg", "Ararat-Armenia", true),
  sbEvent("700002", "2026-11-26T20:00:00Z", "Crystal Palace", "Real Sociedad", true),
  // malformed event (one competitor unnamed) — must be skipped, never crash the corroboration
  { id: "700003", date: "2026-11-26T20:00:00Z", status: { type: { completed: true, state: "post", name: "STATUS_FULL_TIME" } },
    competitions: [{ competitors: [{ homeAway: "home", team: { id: "3", displayName: "Ghost FC" } }, { homeAway: "away", team: { id: "4" } }] }] },
] };
const SB_UECL_LIVE = { events: [
  sbEvent("700001", "2026-11-26T17:45:00Z", "RB Salzburg", "Ararat-Armenia", true),
  sbEvent("700002", "2026-11-26T20:00:00Z", "Crystal Palace", "Real Sociedad", false),
] };
// 12-row UECL table, round 4 (P=4). Every id is in T2_NAMES, so t2Standings never calls resolveNames.
const UECL_ROWS = [
  ["2790", "RB Salzburg", 1, 12, "Qualifies for round of 16"], ["622", "Ferencváros", 2, 10, "Qualifies for round of 16"],
  ["433", "Sparta Prague", 3, 9, "Qualifies for round of 16"], ["139", "Ajax", 4, 8, "Qualifies for round of 16"],
  ["2994", "Braga", 5, 7, "Qualifies for round of 16"], ["441", "Anderlecht", 6, 6, "Qualifies for round of 16"],
  ["3611", "Gent", 7, 5, "Qualifies for round of 16"], ["620", "Brann", 8, 4, "Qualifies for round of 16"],
  ["987", "Lillestrom", 9, 4, "Knockout phase playoffs - seeded"], ["2990", "Lech Poznań", 10, 3, "Knockout phase playoffs - seeded"],
  ["20024", "Ararat-Armenia", 11, 1, "Knockout phase playoffs - seeded"], ["2528", "Kairat Almaty", 12, 0, "Eliminated"],
];
const st = (n, v) => ({ name: n, value: v });
const standingsEntry = ([id, en, rank, pts, note]) => ({
  team: { id, displayName: en, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] },
  note: { description: note },
  stats: [st("rank", rank), st("gamesPlayed", 4), st("wins", Math.floor(pts / 3)), st("ties", pts % 3), st("losses", 0),
    st("pointsFor", 8), st("pointsAgainst", 4), st("pointDifferential", 4), st("points", pts)],
});
const ESPN_STANDINGS_UECL = { children: [{ standings: { entries: UECL_ROWS.map(standingsEntry) } }] };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
function stubFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_BUNDLE);
    if (u.includes("/uefa.europa.conf/scoreboard?dates=20261126")) {
      if (sbUecl === "FAIL") return new Response("err", { status: 500 });
      return jsonResp(sbUecl === "LIVE" ? SB_UECL_LIVE : SB_UECL_DONE);
    }
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa.conf/standings")) return jsonResp(ESPN_STANDINGS_UECL);
    return new Response("{}", { status: 404 });
  };
}
function fakeEnv(seeds = {}) {
  const m = new Map(Object.entries(seeds));
  return { TABLE_V2: "true", ENABLED2: "true", ROUND_ALBUM: "true",
    STATE: { _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const UECL = T2_COMPS.find((c) => c.lg === "uefa.europa.conf");
const ENG = T2_COMPS.find((c) => c.lg === "eng.1");
const hist3 = (t) => JSON.stringify([{ t, sig: "round3-sig", psig: "round3-psig", n: 3, kind: "round" }]);
const snapAll3 = () => JSON.stringify(Object.fromEntries(UECL_ROWS.map(([id]) => [id, 3])));
const snapStale = () => JSON.stringify(Object.fromEntries(UECL_ROWS.map(([id]) => [id, id === "2790" || id === "20024" ? 4 : 3])));
const has = (out, pred) => out.find(pred);
const evPalace = { id: "fm6110002", ko: Date.parse("2026-11-26T20:00:00Z"), st: "in", done: false, name: "", teams: [], home: "Crystal Palace", away: "Real Sociedad" };
const evSalzburg = { id: "fm6110001", ko: Date.parse("2026-11-26T17:45:00Z"), st: "post", done: true, name: "", teams: [], home: "RB Salzburg", away: "Ararat-Armenia" };

// ---------- (A) t2EspnDone: ESPN scoreboard -> completed teamKey pairs ----------
{
  stubFetch();
  sbUecl = "DONE";
  const env = fakeEnv();
  const done = await t2EspnDone(env, "uefa.europa.conf", "20261126");
  const kPalace = teamKey("Crystal Palace").k + "|" + teamKey("Real Sociedad").k;
  const kSalz = teamKey("RB Salzburg").k + "|" + teamKey("Ararat-Armenia").k;
  check("(A) DONE fixture: set has Crystal Palace–Real Sociedad (both orientations)", done && done.has(kPalace) && done.has(teamKey("Real Sociedad").k + "|" + teamKey("Crystal Palace").k), "size=" + (done && done.size));
  check("(A) DONE fixture: set has RB Salzburg–Ararat-Armenia (both orientations)", done && done.has(kSalz) && done.has(teamKey("Ararat-Armenia").k + "|" + teamKey("RB Salzburg").k));
  check("(A) DONE fixture: malformed event (unnamed competitor) skipped, set size is exactly 4", done && done.size === 4, "size=" + (done && done.size));
  sbUecl = "LIVE";
  const doneLive = await t2EspnDone(env, "uefa.europa.conf", "20261126");
  check("(A) LIVE fixture: set has Salzburg but NOT Crystal Palace (still playing on ESPN)", doneLive && doneLive.has(kSalz) && !doneLive.has(kPalace), "size=" + (doneLive && doneLive.size));
  sbUecl = "FAIL";
  const doneFail = await t2EspnDone(env, "uefa.europa.conf", "20261126");
  check("(A) ESPN 500: returns null (fail-closed — no corroboration, old behaviour)", doneFail === null, String(doneFail));
  globalThis.fetch = realFetch;
}

// ---------- (B) t2RoundOver: pure round-over verdict ----------
{
  const evBothDone = [evSalzburg, { ...evPalace, done: true, st: "post" }];
  const r1 = t2RoundOver(evBothDone, null);
  check("(B) both fotmob-done, no ESPN: allT true, doneT=2, live=[]", r1.allT && r1.doneT.length === 2 && r1.live.length === 0, JSON.stringify(r1));
  const espn = new Set([teamKey("Crystal Palace").k + "|" + teamKey("Real Sociedad").k, teamKey("Real Sociedad").k + "|" + teamKey("Crystal Palace").k]);
  const r2 = t2RoundOver([evSalzburg, evPalace], espn);
  check("(B) TONIGHT: stale FotMob 'in' + ESPN completed -> allT true, doneT=2 (corroborated match counts as done), live=[]",
    r2.allT && r2.doneT.length === 2 && r2.doneT.some((e) => e.home === "Crystal Palace") && r2.live.length === 0, JSON.stringify(r2));
  const r3 = t2RoundOver([evSalzburg, evPalace], null);
  check("(B) stale 'in', ESPN unreachable (null): allT false, live names Crystal Palace, doneT=1",
    !r3.allT && r3.live.length === 1 && r3.live[0].home === "Crystal Palace" && r3.doneT.length === 1, JSON.stringify(r3));
  const r4 = t2RoundOver([evSalzburg, evPalace], new Set());
  check("(B) stale 'in', ESPN empty set: allT false (empty corroboration adds nothing)", !r4.allT && r4.live.length === 1);
  const wrong = new Set([teamKey("Ajax").k + "|" + teamKey("Braga").k]);
  const r5 = t2RoundOver([evSalzburg, evPalace], wrong);
  check("(B) stale 'in', ESPN set holds a DIFFERENT pair: allT false (no false corroboration)", !r5.allT && r5.live.length === 1);
  const evPostp = { id: "fm6110009", ko: Date.parse("2026-11-26T20:00:00Z"), st: "post", done: false, name: "Postponed", teams: [], home: "X", away: "Y" };
  const r6 = t2RoundOver([evPostp], null);
  check("(B) postponed match: terminal but NOT done (old doneT meaning preserved)", r6.allT && r6.doneT.length === 0 && r6.live.length === 0, JSON.stringify(r6));
  const r7 = t2RoundOver([], null);
  check("(B) empty day: allT false (never a round on zero events)", !r7.allT && r7.doneT.length === 0);
  const evEspnSrc = { id: "700002", ko: Date.parse("2026-11-26T20:00:00Z"), st: "in", done: false, name: "STATUS_SECOND_HALF", teams: ["1", "2"] }; // ESPN-fallback event: no home/away names
  const r8 = t2RoundOver([evSalzburg, evEspnSrc], espn);
  check("(B) ESPN-sourced event (no names) is NOT corroborated by name matching (fail-closed)", !r8.allT && r8.live.length === 1 && r8.live[0].id === "700002", JSON.stringify(r8));
}

// ---------- (C) table2Tick replay of tonight (dry=1, o.lg filter) ----------
{
  stubFetch();
  // C1a: corroboration posts — ESPN says both done, seen 15 min ago (settle satisfied), no snap
  sbUecl = "DONE";
  let env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  let out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  const post = has(out, (e) => e.kind === "round_album" && e.lg === "uefa.europa.conf");
  check("(C1a) TONIGHT REPLAYED: ESPN corroboration -> the 22:10Z tick POSTS the round album (not a 22:40Z post)",
    !!post, JSON.stringify(out));
  check("(C1a) post message is the UECL round-4 caption", !!post && post.message.includes("دوري المؤتمر الأوروبي") && post.message.includes("الجولة 4"), post && post.message.slice(0, 120));
  check("(C1a) dry run leaves no dayKey seal and no hist write (dry is non-destructive)", (await env.STATE.get("t2day:uefa.europa.conf:20261126")) === null, String(await env.STATE.get("t2day:uefa.europa.conf:20261126")));

  // C1b: no corroboration (ESPN still shows Palace live) -> waits, and NAMES the live match
  sbUecl = "LIVE";
  env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  const waitB = has(out, (e) => e.lg === "uefa.europa.conf" && e.wait === "round-not-over");
  check("(C1b) ESPN still live: tick WAITS with round-not-over and names Crystal Palace (tonight's 22:10Z slot, now visible)",
    !!waitB && waitB.live.includes("Crystal Palace") && !has(out, (e) => e.kind === "round_album"), JSON.stringify(out));

  // C1c: ESPN down -> fail-closed wait (old behaviour, but now with a trace)
  sbUecl = "FAIL";
  env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(C1c) ESPN 500: fail-closed wait (round-not-over), no post, no crash",
    !!has(out, (e) => e.wait === "round-not-over") && !has(out, (e) => e.kind === "round_album"), JSON.stringify(out));

  // C2a: UEFA + snap -> settle skipped, posts 1 min after the sighting tick
  sbUecl = "DONE";
  env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 60000), "t2snap:uefa.europa.conf": snapAll3() });
  out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(C2a) UEFA + snap: settle SKIPPED — posts 1 min after sighting (t2Stale guards the table instead)",
    !!has(out, (e) => e.kind === "round_album" && e.lg === "uefa.europa.conf") && !has(out, (e) => e.wait === "settle"), JSON.stringify(out));

  // C2b: UEFA, NO snap -> settle kept (t2Stale cannot guard without a snap)
  env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 60000) });
  out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(C2b) UEFA, NO snap: settle KEPT — waits, no post",
    !!has(out, (e) => e.wait === "settle") && !has(out, (e) => e.kind === "round_album"), JSON.stringify(out));

  // C2c: domestic league + snap -> settle kept (skip is UEFA-only)
  env = fakeEnv({ "t2hist:eng.1": hist3(NOW1 - 2 * 86400000), "t2seen:eng.1:20261126": String(NOW1 - 60000), "t2snap:eng.1": JSON.stringify({ x: 1 }) });
  out = await table2Tick(env, { dry: true, lg: "eng.1", now: NOW1 });
  check("(C2c) domestic + snap: settle KEPT — waits, no post (skip is UEFA-only)",
    !!has(out, (e) => e.lg === "eng.1" && e.wait === "settle") && !has(out, (e) => e.kind === "round_album"), JSON.stringify(out));

  // C2d: first sighting tick leaves a trace (tonight's 22:25Z slot, previously silent)
  env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000) });
  out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(C2d) first sighting: out has settle-start (no longer a silent continue), no post yet",
    !!has(out, (e) => e.lg === "uefa.europa.conf" && e.wait === "settle-start") && !has(out, (e) => e.kind === "round_album"), JSON.stringify(out));

  // C3: ESPN table stale (snap P not moved for the finished teams) -> waits, named
  env = fakeEnv({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000), "t2snap:uefa.europa.conf": snapStale() });
  out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(C3) snap shows the table has NOT reflected today's games: waits espn-table-stale, no post (the guard that makes the settle-skip safe)",
    !!has(out, (e) => e.wait === "espn-table-stale") && !has(out, (e) => e.kind === "round_album"), JSON.stringify(out));

  // C4: identical table already posted -> same-sig refusal, now with a trace (dedupe intact)
  const T = await t2Standings(env, UECL);
  check("(C4) fixture sanity: t2Standings resolves all 12 rows (T2_NAMES), n=4", !T.err && T.rows.length === 12 && T.n === 4, T.err || ("rows=" + (T.rows && T.rows.length) + " n=" + T.n));
  env = fakeEnv({ "t2hist:uefa.europa.conf": JSON.stringify([{ t: NOW1 - 3600000, sig: T.sig, psig: T.psig, n: 4, kind: "round" }]),
    "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  out = await table2Tick(env, { dry: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(C4) same table already posted: refuses with same-sig (never an identical repost), no post",
    !!has(out, (e) => e.skip === "same-sig") && !has(out, (e) => e.kind === "round_album"), JSON.stringify(out));
  globalThis.fetch = realFetch;
}

// ---------- (D) t2TickSummary: the line the scheduled slot now guard-logs ----------
{
  check("(D) empty out -> '' (quiet tick logs nothing)", t2TickSummary([]) === "" && t2TickSummary(null) === "");
  const s1 = t2TickSummary([{ lg: "uefa.europa.conf", wait: "round-not-over", live: "Crystal Palace-Real Sociedad" }]);
  check("(D) round-not-over line names the league, the wait and the live match", s1 === "uefa.europa.conf:round-not-over live=Crystal Palace-Real Sociedad", s1);
  const s2 = t2TickSummary([{ lg: "uefa.europa.conf", kind: "round_album", message: "x" }, { lg: "uefa.europa", skip: "banned team in table" }]);
  check("(D) mixed entries joined with ' | '", s2 === "uefa.europa.conf:round_album | uefa.europa:banned team in table", s2);
  const big = Array.from({ length: 30 }, (_, i) => ({ lg: "lg" + i, wait: "round-not-over", live: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }));
  check("(D) long out truncated to 800 chars", t2TickSummary(big).length <= 800, "len=" + t2TickSummary(big).length);
}

console.log(`\nTABLE2-UECL-DELAY-2026-11-26: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
