// test-ufc-src-2026-11-28.mjs — UFC source legs (Phase 2 wiring, 2026-11-28).
//
// Fixtures are shaped from the LIVE payloads read 28 Nov 2026:
// - fightcenter 600062700 (scheduled, 14 bouts) + 600061665 (finished, 12 bouts)
//   via site.api.espn.com. Finished bouts carry status.result{ displayName,
//   description } + status.period (round) + status.displayClock (time);
//   competition.details is null even when finished.
// - Sherdog /events row shape (itemprop name/startDate/url/location).
// - TheSportsDB eventsnextleague id=4443 (one event, strResult null).
// Run: node test-ufc-src-2026-11-28.mjs (exit 1 on any FAIL)
import {
  srcUfcEvent, srcUfcParseFightcenter, srcUfcParseSherdog, srcUfcParseTsdb,
  SRC_UFC_ON, srcUfcDeriveNext, ufcTick, guardFlush, subReset, subCount,
} from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- live-shaped fixtures ----------
const FC_FINISHED = {
  event: { id: "600061665", uid: "s:3301~l:3321~e:600061665", date: "2026-11-21T15:00:00.000+00:00", name: "UFC Fight Night: Procházka vs. Stirling", shortName: "UFC Fight Night" },
  cards: {
    main: { name: "main", displayName: "Main Card", cardSegment: "main", competitions: [
      { id: "401933000", date: "2026-11-21T18:00:00.000+00:00", type: { id: "973", text: "Light Heavyweight" }, recent: false,
        status: { clock: "298.0", displayClock: "4:58", period: 2, type: { id: "3", name: "STATUS_FINAL", description: "Final", detail: "Final", shortDetail: "Final", state: "post", completed: true },
          result: { id: "356", name: "kotko", displayName: "KO/TKO", shortDisplayName: "KO/TKO", description: "Punch", displayDescription: "Punch", target: { id: "122", name: "head", description: "Head", displayDescription: "Head" } }, featured: false },
        cardSegment: { id: "173", name: "main", description: "Main Card" }, matchNumber: 1, note: "Light Heavyweight - Main Event", details: null,
        competitors: [
          { id: "1", type: "athlete", athlete: { id: "1", displayName: "Jiří Procházka", fullName: "Jiří Procházka" }, order: 1, winner: false },
          { id: "2", type: "athlete", athlete: { id: "2", displayName: "Navajo Stirling", fullName: "Navajo Stirling" }, order: 2, winner: true },
        ] },
      { id: "401933001", date: "2026-11-21T17:30:00.000+00:00", type: { id: "971", text: "Featherweight" }, recent: false,
        status: { clock: "300.0", displayClock: "5:00", period: 3, type: { id: "3", name: "STATUS_FINAL", description: "Final", detail: "Final", shortDetail: "Final", state: "post", completed: true },
          result: { id: "263", name: "decision---unanimous", displayName: "Decision - Unanimous", shortDisplayName: "U Dec" }, featured: false },
        cardSegment: { id: "173", name: "main", description: "Main Card" }, matchNumber: 2, note: "Featherweight", details: null,
        competitors: [
          { id: "3", type: "athlete", athlete: { id: "3", displayName: "Aljamain Sterling", fullName: "Aljamain Sterling" }, order: 1, winner: false },
          { id: "4", type: "athlete", athlete: { id: "4", displayName: "Kevin Vallejos", fullName: "Kevin Vallejos" }, order: 2, winner: true },
        ] },
    ] },
    prelims1: { name: "prelims1", displayName: "Prelims", cardSegment: "prelims1", competitions: [] },
  },
};
const FC_SCHEDULED = {
  event: { id: "600062700", date: "2026-12-05T15:00:00.000+00:00", name: "UFC Fight Night: Adesanya vs Magomedov", shortName: "UFC Fight Night" },
  cards: {
    main: { name: "main", displayName: "Main Card", cardSegment: "main", competitions: [
      { id: "401933595", date: "2026-12-05T18:00:00.000+00:00", type: { id: "972", text: "Middleweight" }, recent: false,
        status: { clock: "0.0", displayClock: "-", period: 0, type: { id: "1", name: "STATUS_SCHEDULED", description: "Scheduled", detail: "Sat, December 5th at 1:00 PM EST", shortDetail: "12/5 - 1:00 PM EST", state: "pre", completed: false }, result: {} },
        cardSegment: { id: "173", name: "main", description: "Main Card" }, matchNumber: 1, note: "Middleweight - Main Event", details: null,
        competitors: [
          { id: "4421784", type: "athlete", athlete: { id: "4421784", displayName: "Shara Magomedov", fullName: "Shara Magomedov" }, order: 1, winner: false },
          { id: "4421785", type: "athlete", athlete: { id: "4421785", displayName: "Israel Adesanya", fullName: "Israel Adesanya" }, order: 2, winner: false },
        ] },
    ] },
    prelims1: { name: "prelims1", displayName: "Prelims", cardSegment: "prelims1", competitions: [] },
  },
};
const SHERDOG_HTML = `<table>
<tr onclick="document.location='/events/CW-216-Cage-Warriors-216-Newcastle-114629';" itemscope itemtype="http://schema.org/Event">
<td><meta itemprop="startDate" content="2026-12-05T00:00:00+00:00"><div class="calendar-date"><div>Dec</div><div>05</div><div>2026</div></div></td>
<td><meta itemprop="name" content="Cage Warriors 216: Newcastle"><a itemprop="url" href="/events/CW-216-Cage-Warriors-216-Newcastle-114629">Cage Warriors 216</a></td>
<td><a href="/events/CW-216-Cage-Warriors-216-Newcastle-114629">Newcastle</a></td>
<td><span itemprop="location">Vertu Motors Arena, Newcastle upon Tyne, England</span></td></tr>
<tr onclick="document.location='/events/UFC-Fight-Night-295-Adesanya-vs-Magomedov-114777';" itemscope itemtype="http://schema.org/Event">
<td><meta itemprop="startDate" content="2026-12-05T00:00:00+00:00"><div class="calendar-date"><div>Dec</div><div>05</div><div>2026</div></div></td>
<td><meta itemprop="name" content="UFC Fight Night 295 - Adesanya vs. Magomedov"><a itemprop="url" href="/events/UFC-Fight-Night-295-Adesanya-vs-Magomedov-114777">UFC Fight Night 295</a></td>
<td><a href="/events/UFC-Fight-Night-295-Adesanya-vs-Magomedov-114777">Adesanya vs. Magomedov</a></td>
<td><span itemprop="location">ANB Arena, Riyadh, Saudi Arabia</span></td></tr>
</table>`;
const TSDB_JSON = { events: [{ idEvent: "2633544", idAPIfootball: null, strTimestamp: "2026-12-05T00:00:00", strEvent: "UFC Fight Night 295 Adesanya vs Magomedov", strEventAlternate: null, strSport: "Fighting", idLeague: "4443", strLeague: "UFC", strSeason: "2026", strDescriptionEN: null, strHomeTeam: null, strAwayTeam: null, intRound: "0", dateEvent: "2026-12-05", dateEventLocal: "2026-12-05", strTime: "00:00:00", strTimeLocal: null, idVenue: "32376", strVenue: "ANB Arena", strCountry: "Saudi Arabia", strCity: "Riyadh", strResult: null, strPostponed: "no", strLocked: "unlocked" }] };

// ---------- mocked network ----------
let espnMode = "ok"; // ok | 404 | 403 | 500 | throw
let sherdogMode = "ok"; // ok | 404 | throw
let tsdbMode = "ok"; // ok | 429 | 404 | throw
let calls = { espn: 0, sherdog: 0, tsdb: 0 };
const resetModes = () => { espnMode = "ok"; sherdogMode = "ok"; tsdbMode = "ok"; calls = { espn: 0, sherdog: 0, tsdb: 0 }; subReset(0); };
const J = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    calls.espn++;
    if (espnMode === "throw") throw new Error("network down");
    if (espnMode === "403") return J({}, 403);
    if (espnMode === "500") return J({}, 500);
    if (espnMode === "404") return J({}, 404);
    if (u.includes("mma/ufc/scoreboard")) return J({ events: [{ id: "600062700", date: new Date(Date.now() + 86400000).toISOString(), name: "UFC Fight Night: Adesanya vs Magomedov" }] }); // 2026-12-11: next event DERIVED from scoreboard, never hardcoded
    if (u.includes("/600062700")) return J(FC_SCHEDULED);
    if (u.includes("/600061665")) return J(FC_FINISHED);
    return J({}, 404); // unknown event id
  }
  if (u.includes("sherdog.com/events")) {
    calls.sherdog++;
    if (sherdogMode === "throw") throw new Error("network down");
    if (sherdogMode === "404") return J("", 404);
    return J(SHERDOG_HTML);
  }
  if (u.includes("thesportsdb.com")) {
    calls.tsdb++;
    if (tsdbMode === "throw") throw new Error("network down");
    if (tsdbMode === "429") return J({}, 429);
    if (tsdbMode === "404") return J({}, 404);
    return J(TSDB_JSON);
  }
  return J({}, 404);
};

// ---------- mock env (Yanga harness shape) ----------
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    SRC_UFC: "1", _store: store,
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return store.has(k) ? store.get(k) : "[]";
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

// ---------- (0) flag ----------
// ACTIVATION (2026-11-28): UNSET/null/empty = ON; only explicit "0"/"false" = OFF.
// No new Worker variable is added (64-var cap headroom preserved).
ok("F0 SRC_UFC_ON: 1/true/unset/null/empty on, 0/false off", SRC_UFC_ON({ SRC_UFC: "1" }) && SRC_UFC_ON({ SRC_UFC: "true" }) && SRC_UFC_ON({}) && SRC_UFC_ON({ SRC_UFC: undefined }) && SRC_UFC_ON({ SRC_UFC: null }) && SRC_UFC_ON({ SRC_UFC: "" }) && SRC_UFC_ON(null) && !SRC_UFC_ON({ SRC_UFC: "0" }) && !SRC_UFC_ON({ SRC_UFC: "false" }) && !SRC_UFC_ON({ SRC_UFC: "FALSE" }));

// ---------- (1) fightcenter parse: finished bouts ----------
{
  const ev = srcUfcParseFightcenter(FC_FINISHED);
  ok("P1 event id/name/date", !!ev && ev.id === "600061665" && ev.name === "UFC Fight Night: Procházka vs. Stirling" && ev.date === "2026-11-21T15:00:00.000+00:00", JSON.stringify(ev && { id: ev.id, name: ev.name, date: ev.date }));
  ok("P2 two bouts parsed", !!ev && ev.bouts.length === 2, String(ev && ev.bouts.length));
  const ko = ev.bouts[0];
  ok("P3 KO bout: winner/loser/method/detail/round/time", ko.winner === "Navajo Stirling" && ko.loser === "Jiří Procházka" && ko.method === "KO/TKO" && ko.detail === "Punch" && ko.round === 2 && ko.time === "4:58" && ko.state === "post", JSON.stringify(ko));
  const dec = ev.bouts[1];
  ok("P4 decision bout: method + round 3 + 5:00", dec.winner === "Kevin Vallejos" && dec.loser === "Aljamain Sterling" && dec.method === "Decision - Unanimous" && dec.round === 3 && dec.time === "5:00", JSON.stringify(dec));
}
{
  const ev = srcUfcParseFightcenter(FC_SCHEDULED);
  ok("P5 scheduled event: 1 bout, winner null (not a result)", !!ev && ev.id === "600062700" && ev.bouts.length === 1 && ev.bouts[0].winner === null && ev.bouts[0].loser === null, JSON.stringify(ev && ev.bouts[0]));
  ok("P6 scheduled bout: method/round/time null, fighters known, state pre", ev.bouts[0].method === null && ev.bouts[0].round === null && ev.bouts[0].time === null && ev.bouts[0].state === "pre" && ev.bouts[0].fighters.join("|") === "Shara Magomedov|Israel Adesanya", JSON.stringify(ev.bouts[0]));
}
ok("P7 parse garbage -> null", srcUfcParseFightcenter(null) === null && srcUfcParseFightcenter({}) === null && srcUfcParseFightcenter({ event: {} }) === null && srcUfcParseFightcenter({ event: { id: "1" } }) === null && srcUfcParseFightcenter("nope") === null);

// ---------- (2) Sherdog parse ----------
{
  const rows = srcUfcParseSherdog(SHERDOG_HTML);
  ok("S1 one UFC row (non-UFC row skipped)", rows.length === 1, JSON.stringify(rows));
  ok("S2 row name/date/url/location", rows[0].name === "UFC Fight Night 295 - Adesanya vs. Magomedov" && rows[0].date === "2026-12-05T00:00:00+00:00" && rows[0].url === "/events/UFC-Fight-Night-295-Adesanya-vs-Magomedov-114777" && rows[0].location === "ANB Arena, Riyadh, Saudi Arabia", JSON.stringify(rows[0]));
}
ok("S3 parse garbage -> []", JSON.stringify(srcUfcParseSherdog("")) === "[]" && JSON.stringify(srcUfcParseSherdog("<html>no rows</html>")) === "[]" && JSON.stringify(srcUfcParseSherdog(null)) === "[]");
ok("S4 no UFC rows -> []", JSON.stringify(srcUfcParseSherdog(SHERDOG_HTML.split("UFC").join("Bellator"))) === "[]");

// ---------- (3) TSDB parse ----------
{
  const t = srcUfcParseTsdb(TSDB_JSON);
  ok("T1 next event fields", !!t && t.id === "2633544" && t.name === "UFC Fight Night 295 Adesanya vs Magomedov" && t.date === "2026-12-05" && t.venue === "ANB Arena" && t.country === "Saudi Arabia" && t.result === null, JSON.stringify(t));
}
ok("T2 parse garbage -> null", srcUfcParseTsdb(null) === null && srcUfcParseTsdb({}) === null && srcUfcParseTsdb({ events: [] }) === null && srcUfcParseTsdb({ events: [{}] }) === null);

// ---------- (4) entry: flag OFF short-circuit ----------
{
  resetModes();
  const env = fakeEnv(); env.SRC_UFC = "0";
  const out = await srcUfcEvent(env, "600062700");
  ok("E1 flag OFF -> via off, no fetch at all", out.ok === false && out.via === "off" && out.event === null && calls.espn === 0 && calls.sherdog === 0 && calls.tsdb === 0, JSON.stringify({ out, calls }));
}
{
  resetModes();
  const env = fakeEnv(); delete env.SRC_UFC;
  const out = await srcUfcEvent(env, "600062700");
  ok("E2 flag unset (activation default ON) -> fetches ESPN", out.ok === true && out.via === "espn" && calls.espn === 1, JSON.stringify({ out, calls }));
}

// ---------- (5) entry: ESPN primary ----------
{
  resetModes();
  const env = fakeEnv();
  const out = await srcUfcEvent(env, "600062700");
  ok("E3 ESPN scheduled -> via espn, winner null", out.ok === true && out.via === "espn" && out.event.id === "600062700" && out.event.bouts[0].winner === null && calls.espn === 1 && calls.sherdog === 0, JSON.stringify({ via: out.via, calls }));
  ok("E4 SUB_N counted once per fetch", subCount(env) === 1, String(subCount(env)));
}
{
  resetModes();
  const env = fakeEnv();
  const out = await srcUfcEvent(env, "600061665");
  ok("E5 ESPN finished -> via espn, KO winner parsed", out.ok === true && out.via === "espn" && out.event.bouts[0].winner === "Navajo Stirling" && out.event.bouts[0].method === "KO/TKO", JSON.stringify(out.event && out.event.bouts[0]));
}
{
  resetModes();
  const env = fakeEnv();
  await srcUfcEvent(env, "600062700");
  const c1 = calls.espn;
  const out2 = await srcUfcEvent(env, "600062700");
  ok("E6 KV cache: 2nd call same event makes no 2nd ESPN fetch", c1 === 1 && calls.espn === 1 && out2.ok === true && out2.via === "espn", JSON.stringify(calls));
  ok("E7 KV cache row stored with TTL key", env._store.has("src:ufc:600062700"), [...env._store.keys()].join(","));
}

// ---------- (6) entry: failover order ----------
{
  resetModes(); espnMode = "404";
  const env = fakeEnv();
  const out = await srcUfcEvent(env, "600062700");
  ok("F1 ESPN 404 -> Sherdog (via sherdog, bouts [] — list page has no bout data)", out.ok === true && out.via === "sherdog" && out.event.id === "600062700" && out.event.name.includes("Adesanya") && Array.isArray(out.event.bouts) && out.event.bouts.length === 0 && calls.espn === 1 && calls.sherdog === 1 && calls.tsdb === 0, JSON.stringify({ out, calls }));
}
{
  resetModes(); espnMode = "404"; sherdogMode = "404";
  const env = fakeEnv();
  const out = await srcUfcEvent(env, "600062700");
  ok("F2 ESPN+Sherdog fail -> TSDB (via tsdb)", out.ok === true && out.via === "tsdb" && out.event.name === "UFC Fight Night 295 Adesanya vs Magomedov" && calls.tsdb === 1, JSON.stringify({ out, calls }));
}
{
  resetModes(); espnMode = "404"; sherdogMode = "404"; tsdbMode = "429";
  const env = fakeEnv();
  const out = await srcUfcEvent(env, "600062700");
  ok("F3 all fail (TSDB 429) -> via none, ok false, no throw", out.ok === false && out.via === "none" && out.event === null, JSON.stringify(out));
}

// ---------- (7) entry: HTTP errors never throw ----------
{
  resetModes(); espnMode = "403";
  const env = fakeEnv();
  let out = null, threw = false;
  try { out = await srcUfcEvent(env, "600062700"); } catch { threw = true; }
  ok("H1 ESPN 403 never throws, falls through to Sherdog", !threw && out.ok === true && out.via === "sherdog", JSON.stringify(out));
}
{
  resetModes(); espnMode = "500";
  const env = fakeEnv();
  let out = null, threw = false;
  try { out = await srcUfcEvent(env, "600062700"); } catch { threw = true; }
  ok("H2 ESPN 500 never throws, falls through to Sherdog", !threw && out.ok === true && out.via === "sherdog", JSON.stringify(out));
}
{
  resetModes(); espnMode = "throw"; sherdogMode = "throw"; tsdbMode = "throw";
  const env = fakeEnv();
  let out = null, threw = false;
  try { out = await srcUfcEvent(env, "600062700"); } catch { threw = true; }
  ok("H3 every leg throwing -> via none, no throw", !threw && out.ok === false && out.via === "none", JSON.stringify(out));
}

// ---------- (8) entry: unknown / empty ids ----------
{
  resetModes(); sherdogMode = "404"; tsdbMode = "404";
  const env = fakeEnv();
  let out = null, threw = false;
  try { out = await srcUfcEvent(env, "999999999"); } catch { threw = true; }
  ok("U1 unknown event id -> ok false, via none, no throw", !threw && out.ok === false && out.via === "none" && out.event === null, JSON.stringify(out));
}
{
  resetModes();
  const env = fakeEnv();
  let out = null, threw = false;
  try { out = await srcUfcEvent(env, ""); } catch { threw = true; }
  ok("U2 empty event id -> ok false, via none, no fetch, no throw", !threw && out.ok === false && out.via === "none" && calls.espn === 0 && calls.sherdog === 0 && calls.tsdb === 0, JSON.stringify({ out, calls }));
}

// ---------- (9) LIVE payloads (coordinator-verified 28 Nov 2026, HTTP 200) ----------
// Files copied from wiring-activation/verify/ next to this test.
const LIVE_SCHED = JSON.parse(readFileSync(new URL("./ufc_fightcenter_600062700.json", import.meta.url), "utf8"));
const LIVE_FIN = JSON.parse(readFileSync(new URL("./ufc_fightcenter_600061400_finished.json", import.meta.url), "utf8"));
{
  const ev = srcUfcParseFightcenter(LIVE_SCHED);
  ok("L1 live scheduled 600062700: 14 bouts, all pre, winner null", !!ev && ev.id === "600062700" && ev.name === "UFC Fight Night: Adesanya vs Magomedov" && ev.date === "2026-12-05T15:00:00.000+00:00" && ev.bouts.length === 14 && ev.bouts.every((b) => b.winner === null && b.loser === null && b.method === null && b.round === null && b.time === null && b.state === "pre"), "bouts=" + (ev && ev.bouts.length));
  ok("L2 live scheduled main event fighters", ev.bouts[0].fighters.join("|") === "Shara Magomedov|Israel Adesanya" && ev.bouts[0].weight === "Middleweight", JSON.stringify(ev.bouts[0]));
}
{
  const ev = srcUfcParseFightcenter(LIVE_FIN);
  ok("L3 live finished 600061400: 13 bouts, all post", !!ev && ev.id === "600061400" && ev.name === "UFC 334: Gane vs. Hokit" && ev.bouts.length === 13 && ev.bouts.every((b) => b.state === "post"), "bouts=" + (ev && ev.bouts.length));
  const gane = ev.bouts[0];
  ok("L4 live finished main: Gane UD round 5 5:00", gane.winner === "Ciryl Gane" && gane.loser === "Josh Hokit" && gane.method === "Decision - Unanimous" && gane.round === 5 && gane.time === "5:00", JSON.stringify(gane));
  const harrison = ev.bouts[1];
  ok("L5 live finished co-main: Harrison Submission/RNC round 4 1:29", harrison.winner === "Kayla Harrison" && harrison.loser === "Amanda Nunes" && harrison.method === "Submission" && harrison.detail === "Rear Naked Choke" && harrison.round === 4 && harrison.time === "1:29", JSON.stringify(harrison));
  const thompson = ev.bouts.find((b) => b.winner === "Stephen Thompson");
  ok("L6 live finished KO: Thompson KO/TKO Kick round 3 2:54", !!thompson && thompson.method === "KO/TKO" && thompson.detail === "Kick" && thompson.round === 3 && thompson.time === "2:54", JSON.stringify(thompson));
  const draw = ev.bouts.find((b) => b.method === "Draw");
  ok("L7 live finished draw bout: method Draw, winner/loser null (no winner flag)", !!draw && draw.winner === null && draw.loser === null && draw.round === 3 && draw.time === "5:00" && draw.fighters.join("|") === "Kevin Holland|Uroš Medić", JSON.stringify(draw));
}

// ---------- (10) activation tick ----------
const guardWhats = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]"); };
{
  resetModes();
  const env = fakeEnv(); delete env.SRC_UFC; // default ON, no flag set
  const derived = await srcUfcDeriveNext(env);
  ok("A0 next event DERIVED from ESPN scoreboard (600062700), no hardcoded constant", !!derived && derived.id === "600062700", JSON.stringify(derived));
  const out = await ufcTick(env);
  ok("A1 ufcTick default-ON -> summary ok/espn + event (mock fixture: 1 bout)", out.ok === true && out.via === "espn" && !!out.event && out.event.id === "600062700" && out.event.bouts.length === 1 && calls.espn === 2, JSON.stringify({ ok: out.ok, via: out.via, bouts: out.event && out.event.bouts.length, calls }));
  const lines = await guardWhats(env);
  const tick = lines.find((l) => l.what === "src_ufc_tick");
  ok("A2 ufcTick guard-logs src_ufc_tick (via/bouts/finished)", !!tick && /via=espn/.test(tick.text) && /bouts=1/.test(tick.text) && /finished=0/.test(tick.text), JSON.stringify(tick));
}
{
  resetModes();
  const env = fakeEnv(); env.SRC_UFC = "0";
  const out = await ufcTick(env);
  ok("A3 ufcTick flag 0 -> ok false, via off, zero fetches", out.ok === false && out.via === "off" && out.event === null && calls.espn === 0 && calls.sherdog === 0 && calls.tsdb === 0, JSON.stringify({ out, calls }));
}
{
  resetModes(); espnMode = "throw"; sherdogMode = "throw"; tsdbMode = "throw";
  const env = fakeEnv(); // flag unset = ON
  let out = null, threw = false;
  try { out = await ufcTick(env); } catch { threw = true; }
  ok("A4 ufcTick all legs down -> ok false, via none, NEVER throws", !threw && out.ok === false && out.via === "none" && out.event === null, JSON.stringify(out));
  const lines = await guardWhats(env);
  ok("A5 ufcTick all-down still guard-logs src_ufc_tick via=none bouts=0", lines.some((l) => l.what === "src_ufc_tick" && /via=none/.test(l.text) && /bouts=0/.test(l.text)), JSON.stringify(lines.map((l) => l.what + ":" + l.text)));
}

console.log(`\nufc-src: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
