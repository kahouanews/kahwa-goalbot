// test-tennis-src-2026-11-28.mjs — Tennis sources leg (Phase 2, 2026-11-28).
// LiveScore PRIMARY -> 365Scores ALT1 -> ESPN ATP ALT2, flag SRC_TENNIS
// DEFAULT ON since activation (2026-11-28): UNSET/null/empty = ON, only
// an explicit "0" or "false" = OFF. tennisTick(env) activation tick.
// Harness: mocked globalThis.fetch + in-memory env.STATE (Yanga-test shape).
// NOTE: the LiveScore payloads below are shaped from the round-2 live proof
// instead — Stages array, first stage "Davis Cup", event Eid 1923429
// (Norrie v Jodar). Section (12) re-verifies the parser against the REAL
// live payload saved at activation (ls_tennis_20261128.json, next to this file).
// Run: node test-tennis-src-2026-11-28.mjs (exit 1 on any FAIL)
import {
  srcTennisDay, srcTnParseLiveScore, srcTnParse365, srcTnParseEspn,
  srcTnFetchLiveScore, srcTnFetch365, srcTnFetchEspn, SRC_TENNIS_ON,
  tennisTick, guardFlush, subReset,
} from "./worker.js";
import { readFileSync } from "node:fs";

// Phase 2 g12 (365day, 2026-12-01): the 365Scores leg is dateless (today only),
// so the day under test is TODAY, not the fixed 20261128.
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const DAY = ymd(new Date());

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- inline payloads (shaped from the fixtures / live proof) ----------
const LS_PAYLOAD = {
  Stages: [
    { Sid: 1, Snm: "Davis Cup", Cnm: "Davis Cup", Events: [
      { Eid: "1923429", Eps: "Live", Esd: 1793412000, T1: [{ Nm: "Cameron Norrie" }], T2: [{ Nm: "Alejandro Jodar" }], Tr1: "1", Tr2: "0" },
      { Eid: "1923430", Eps: "NS", Esd: 1793422800, T1: [{ Nm: "Carlos Alcaraz" }], T2: [{ Nm: "Jannik Sinner" }], Tr1: "", Tr2: "" },
    ] },
    { Sid: 2, Snm: "ATP Masters 1000", Cnm: "Paris Masters", Events: [
      { Eid: "1923431", Eps: "FT", Esd: 1793401200, T1: [{ Nm: "Novak Djokovic" }], T2: [{ Nm: "Daniil Medvedev" }], Tr1: "2", Tr2: "1" },
    ] },
  ],
};
const S365_PAYLOAD = { games: [ // shape: verify/s365_alg_current.json (games[].homeCompetitor/awayCompetitor)
  { id: 9000001, startTime: "2026-11-28T14:00:00+00:00", statusGroup: 2, statusText: "2nd Set", homeCompetitor: { id: 1, name: "Carlos Alcaraz", score: 1 }, awayCompetitor: { id: 2, name: "Jannik Sinner", score: 0 } },
  { id: 9000002, startTime: "2026-11-28T17:00:00+00:00", statusGroup: 1, statusText: "", homeCompetitor: { id: 3, name: "Novak Djokovic", score: -1 }, awayCompetitor: { id: 4, name: "Rafael Nadal", score: -1 } },
  { id: 9000003, startTime: "2026-11-28T11:00:00+00:00", statusGroup: 4, statusText: "Postponed", homeCompetitor: { id: 5, name: "Andy Murray", score: -1 }, awayCompetitor: { id: 6, name: "Stan Wawrinka", score: -1 } },
] };
const ESPN_PAYLOAD = { events: [ // shape: ESPN scoreboard (mirror nbaParseEvent)
  { id: "7000001", date: "2026-11-28T15:00:00Z", status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "2nd Set" } }, competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Carlos Alcaraz", id: "101" }, score: "1" },
    { homeAway: "away", team: { displayName: "Jannik Sinner", id: "102" }, score: "0" },
  ] }] },
  { id: "7000002", date: "2026-11-28T18:00:00Z", status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } }, competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Novak Djokovic", id: "103" }, score: "0" },
    { homeAway: "away", team: { displayName: "Daniil Medvedev", id: "104" }, score: "0" },
  ] }] },
  { id: "7000003", date: "2026-11-28T12:00:00Z", status: { type: { state: "pre", name: "STATUS_POSTPONED", detail: "Postponed" } }, competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: "Andy Murray", id: "105" }, score: "0" },
    { homeAway: "away", team: { displayName: "Stan Wawrinka", id: "106" }, score: "0" },
  ] }] },
] };

// ---------- mocked network: per-leg mode ok | empty | 500 | throw | 404 ----------
// modes: { ls, s365, espn } — each "ok" | "empty" | "500" | "throw" | "404"
let modes = { ls: "ok", s365: "ok", espn: "ok" };
let calls = { ls: 0, s365: 0, espn: 0 };
const payloadFor = (leg) => leg === "ls" ? LS_PAYLOAD : leg === "s365" ? S365_PAYLOAD : ESPN_PAYLOAD;
const emptyFor = (leg) => leg === "ls" ? { Stages: [] } : leg === "s365" ? { games: [] } : { events: [] };
globalThis.fetch = async (url) => {
  const u = String(url);
  const leg = u.includes("livescore.com") ? "ls" : u.includes("365scores.com") ? "s365" : u.includes("site.api.espn.com") ? "espn" : null;
  if (!leg) return { ok: false, status: 404, json: async () => ({}) };
  calls[leg]++;
  const m = modes[leg];
  if (m === "throw") throw new Error("boom: " + leg);
  if (m === "500") return { ok: false, status: 500, json: async () => ({}) };
  if (m === "404") return { ok: false, status: 404, json: async () => ({}) };
  if (m === "empty") return { ok: true, status: 200, json: async () => emptyFor(leg) };
  return { ok: true, status: 200, json: async () => payloadFor(leg) };
};

// ---------- mock env (Yanga-test shape) ----------
function fakeEnv(on = true) {
  const store = new Map();
  const captured = [];
  return {
    captured, _store: store, SRC_TENNIS: on ? "1" : "0",
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
async function guardLines(env) {
  await guardFlush(env);
  const put = env.captured.find(([k]) => k === "guard:log");
  return put ? JSON.parse(put[1]) : [];
}
const setup = (m) => { modes = { ...m }; calls = { ls: 0, s365: 0, espn: 0 }; subReset(0); };

// ---------- (1) LiveScore parse — Davis Cup stage shape ----------
{
  const m = srcTnParseLiveScore(LS_PAYLOAD);
  ok("LS1 three matches across two stages", m.length === 3, JSON.stringify(m.length));
  const davis = m[0];
  ok("LS2 Davis Cup first: Eid 1923429 Norrie v Jodar, live, sets [1,0]", davis.id === "1923429" && davis.home === "Cameron Norrie" && davis.away === "Alejandro Jodar" && davis.st === "in" && davis.sets[0] === 1 && davis.sets[1] === 0, JSON.stringify(davis));
  ok("LS3 NS match is pre with null sets", m[1].st === "pre" && m[1].sets[0] === null && m[1].sets[1] === null, JSON.stringify(m[1]));
  ok("LS4 FT match is post with sets [2,1]", m[2].st === "post" && m[2].sets[0] === 2 && m[2].sets[1] === 1, JSON.stringify(m[2]));
  ok("LS5 ko is an ISO string", typeof davis.ko === "string" && davis.ko.startsWith("2026-"), davis.ko);
}

// ---------- (2) 365Scores parse ----------
{
  const m = srcTnParse365(S365_PAYLOAD);
  ok("365-1 three matches", m.length === 3, JSON.stringify(m.length));
  ok("365-2 live match sets [1,0] st in", m[0].sets[0] === 1 && m[0].sets[1] === 0 && m[0].st === "in", JSON.stringify(m[0]));
  ok("365-3 scheduled match: score -1 -> null sets, st pre", m[1].sets[0] === null && m[1].sets[1] === null && m[1].st === "pre", JSON.stringify(m[1]));
  ok("365-4 postponed (statusGroup 4) -> st postponed", m[2].st === "postponed", JSON.stringify(m[2]));
  ok("365-5 Arabic-ready names pass through, ko ISO kept", m[0].home === "Carlos Alcaraz" && m[0].ko === "2026-11-28T14:00:00.000Z", JSON.stringify(m[0]));
}

// ---------- (3) ESPN parse ----------
{
  const m = srcTnParseEspn(ESPN_PAYLOAD);
  ok("ESPN-1 postponed event is kept with st postponed (3 of 3)", m.length === 3 && m[2].st === "postponed", JSON.stringify(m)); // 2026-12-01 (g45-F03): postponed is emitted, not dropped
  ok("ESPN-2 live match sets [1,0] st in", m[0].id === "7000001" && m[0].sets[0] === 1 && m[0].sets[1] === 0 && m[0].st === "in", JSON.stringify(m[0]));
  ok("ESPN-3 scheduled match st pre", m[1].st === "pre" && m[1].home === "Novak Djokovic", JSON.stringify(m[1]));
}

// ---------- (4) parsers never throw on garbage ----------
{
  let threw = false;
  try {
    for (const bad of [null, undefined, {}, [], "x", 42, { Stages: "x" }, { Stages: [null] }, { Stages: [{ Events: [null, {}] }] }]) srcTnParseLiveScore(bad);
    for (const bad of [null, {}, { games: "x" }, { games: [null, {}] }]) srcTnParse365(bad);
    for (const bad of [null, {}, { events: "x" }, { events: [null, {}, { competitions: [] }] }]) srcTnParseEspn(bad);
  } catch { threw = true; }
  ok("PARSERS-1 garbage input never throws", !threw);
  ok("PARSERS-2 garbage input returns []", srcTnParseLiveScore(null).length === 0 && srcTnParse365({}).length === 0 && srcTnParseEspn({ events: [{}] }).length === 0);
}

// ---------- (5) flag OFF short-circuit — no fetch at all ----------
// Activation (2026-11-28): UNSET/null/empty = ON; only "0"/"false" = OFF.
{
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const env = fakeEnv(false);
  ok("FLAG-1 SRC_TENNIS_ON is false for \"0\" and \"false\", true when unset/null/empty/\"1\"", SRC_TENNIS_ON(env) === false && SRC_TENNIS_ON({ SRC_TENNIS: "false" }) === false && SRC_TENNIS_ON({}) === true && SRC_TENNIS_ON({ SRC_TENNIS: null }) === true && SRC_TENNIS_ON({ SRC_TENNIS: "" }) === true && SRC_TENNIS_ON({ SRC_TENNIS: "1" }) === true);
  const out = await srcTennisDay(env, DAY);
  ok("FLAG-2 off returns { ok:false, via:'off', matches:[] }", out.ok === false && out.via === "off" && Array.isArray(out.matches) && out.matches.length === 0, JSON.stringify(out));
  ok("FLAG-3 off makes zero fetches", calls.ls === 0 && calls.s365 === 0 && calls.espn === 0, JSON.stringify(calls));
}

// ---------- (6) happy path: primary wins, no alt fetch ----------
{
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const env = fakeEnv(true);
  const out = await srcTennisDay(env, DAY);
  ok("HAPPY-1 via livescore, ok, 3 matches", out.ok === true && out.via === "livescore" && out.matches.length === 3, JSON.stringify(out.via) + " " + out.matches.length);
  ok("HAPPY-2 alts never fetched", calls.s365 === 0 && calls.espn === 0, JSON.stringify(calls));
  ok("HAPPY-3 LiveScore result cached under srcTn:ls: (TTL 300)", env._store.has("srcTn:ls:" + DAY), [...env._store.keys()].join(","));
}

// ---------- (7) failover order ----------
{
  setup({ ls: "500", s365: "ok", espn: "ok" });
  const env = fakeEnv(true);
  const out = await srcTennisDay(env, DAY);
  ok("FO-1 primary 500 -> alt1 (365scores)", out.ok === true && out.via === "365scores" && out.matches.length === 3, JSON.stringify(out.via));
  ok("FO-2 espn never fetched after alt1 succeeds", calls.espn === 0, JSON.stringify(calls));
}
{
  setup({ ls: "throw", s365: "404", espn: "ok" });
  const env = fakeEnv(true);
  const out = await srcTennisDay(env, DAY);
  ok("FO-3 primary throw + alt1 404 -> alt2 (espn)", out.ok === true && out.via === "espn" && out.matches.length === 3, JSON.stringify(out.via)); // 2026-12-01 (g45-F03): ESPN now keeps the postponed match
}
{
  setup({ ls: "500", s365: "throw", espn: "500" });
  const env = fakeEnv(true);
  const out = await srcTennisDay(env, DAY);
  ok("FO-4 all legs fail -> { ok:false, via:'none', matches:[] }", out.ok === false && out.via === "none" && out.matches.length === 0, JSON.stringify(out));
  ok("FO-5 all three legs were attempted once", calls.ls === 1 && calls.s365 === 1 && calls.espn === 1, JSON.stringify(calls));
}

// ---------- (8) empty day -> ok with matches:[] ----------
{
  setup({ ls: "empty", s365: "ok", espn: "ok" });
  const env = fakeEnv(true);
  const out = await srcTennisDay(env, DAY);
  ok("EMPTY-1 empty LiveScore day fails over to 365scores (3 matches)", out.ok === true && out.via === "365scores" && out.matches.length === 3, JSON.stringify(out)); // 2026-12-01 (g46-F01): an empty parse is not a successful leg
  ok("EMPTY-2 empty day fails over to alt1 (365scores), espn not fetched", calls.s365 === 1 && calls.espn === 0, JSON.stringify(calls)); // 2026-12-01 (g46-F01)
}

// ---------- (9) 500 on LiveScore never throws + guard log ----------
{
  setup({ ls: "500", s365: "ok", espn: "ok" });
  const env = fakeEnv(true);
  let threw = false, res = null;
  try { res = await srcTnFetchLiveScore(env, DAY); } catch { threw = true; }
  ok("ERR-1 srcTnFetchLiveScore 500 returns null, never throws", !threw && res === null, JSON.stringify(res));
  const lines = await guardLines(env);
  ok("ERR-2 500 is guard-logged as src_tn_fail", lines.some((l) => l.what === "src_tn_fail" && l.text.includes("500")), JSON.stringify(lines.map((l) => l.what + ":" + l.text)));
}
{
  setup({ ls: "throw", s365: "throw", espn: "throw" });
  const env = fakeEnv(true);
  let threw = false, out = null;
  try { out = await srcTennisDay(env, DAY); } catch { threw = true; }
  ok("ERR-3 all-throw day never throws, via none", !threw && out && out.via === "none", JSON.stringify(out));
}

// ---------- (10) KV cache: second call reuses the cached day, no refetch ----------
{
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const env = fakeEnv(true);
  const first = await srcTennisDay(env, DAY);
  setup({ ls: "500", s365: "500", espn: "500" }); // network now dead
  const second = await srcTennisDay(env, DAY);
  ok("CACHE-1 cached day survives a dead network (via livescore, 3 matches)", second.ok === true && second.via === "livescore" && second.matches.length === 3, JSON.stringify(second.via));
  ok("CACHE-2 no refetch on the cached day", calls.ls === 0 && calls.s365 === 0 && calls.espn === 0, JSON.stringify(calls));
  ok("CACHE-3 cached matches equal the first fetch", JSON.stringify(second.matches) === JSON.stringify(first.matches));
}

// ---------- (11) direct fetchers ----------
{
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const env = fakeEnv(true);
  const a = await srcTnFetch365(env, DAY);
  const b = await srcTnFetchEspn(env, DAY);
  ok("FETCH-1 srcTnFetch365 returns 3 parsed matches", Array.isArray(a) && a.length === 3, JSON.stringify(a?.length));
  ok("FETCH-2 srcTnFetchEspn returns 3 parsed matches (postponed kept)", Array.isArray(b) && b.length === 3, JSON.stringify(b?.length)); // 2026-12-01 (g45-F03)
  const bad = await srcTnFetchLiveScore(env, "");
  ok("FETCH-3 empty day string returns null, never throws", bad === null);
}

// ---------- (12) activation: flag default ON, tennisTick, live payload ----------
// ACT-1: UNSET flag -> leg fetches (default ON since activation).
{
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const env = fakeEnv(true); delete env.SRC_TENNIS;
  const out = await srcTennisDay(env, DAY);
  ok("ACT-1 unset flag -> default ON, via livescore, 3 matches", out.ok === true && out.via === "livescore" && out.matches.length === 3, JSON.stringify(out.via) + " " + out.matches.length);
  ok("ACT-2 unset flag actually fetched (ls called once)", calls.ls === 1, JSON.stringify(calls));
}
// ACT-3: explicit "false" -> off, zero fetches (same as "0").
{
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const env = fakeEnv(true); env.SRC_TENNIS = "false";
  const out = await srcTennisDay(env, DAY);
  ok("ACT-3 flag \"false\" -> off, zero fetches", out.ok === false && out.via === "off" && calls.ls === 0 && calls.s365 === 0 && calls.espn === 0, JSON.stringify(out) + " " + JSON.stringify(calls));
}
// ACT-4: tennisTick happy path -> summary + src_tn_tick guard line.
{
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const env = fakeEnv(true);
  const out = await tennisTick(env);
  ok("ACT-4 tennisTick returns { ok:true, via:'livescore', matches:3, live:1, finished:1 }", out.ok === true && out.via === "livescore" && out.matches === 3 && out.live === 1 && out.finished === 1, JSON.stringify(out));
  const lines = await guardLines(env);
  ok("ACT-5 tennisTick guard-logs src_tn_tick with via + counts", lines.some((l) => l.what === "src_tn_tick" && l.text.includes("via=livescore") && l.text.includes("matches=3") && l.text.includes("live=1") && l.text.includes("finished=1")), JSON.stringify(lines.map((l) => l.what + ":" + l.text)));
}
// ACT-6: tennisTick with flag off -> ok:false via 'off', zero fetches, still guard-logged.
{
  setup({ ls: "ok", s365: "ok", espn: "ok" });
  const env = fakeEnv(false);
  const out = await tennisTick(env);
  ok("ACT-6 tennisTick flag off -> { ok:false, via:'off', matches:0 }, zero fetches", out.ok === false && out.via === "off" && out.matches === 0 && calls.ls === 0 && calls.s365 === 0 && calls.espn === 0, JSON.stringify(out) + " " + JSON.stringify(calls));
  const lines = await guardLines(env);
  ok("ACT-7 tennisTick flag off still guard-logs src_tn_tick", lines.some((l) => l.what === "src_tn_tick" && l.text.includes("via=off")), JSON.stringify(lines.map((l) => l.what)));
}
// ACT-8: tennisTick never throws when all legs are down -> ok:false summary.
{
  setup({ ls: "throw", s365: "500", espn: "throw" });
  const env = fakeEnv(true);
  let threw = false, out = null;
  try { out = await tennisTick(env); } catch { threw = true; }
  ok("ACT-8 tennisTick all legs down never throws, { ok:false, via:'none', matches:0 }", !threw && out && out.ok === false && out.via === "none" && out.matches === 0, JSON.stringify(out));
  const lines = await guardLines(env);
  ok("ACT-9 tennisTick all-down still guard-logs src_tn_tick", lines.some((l) => l.what === "src_tn_tick" && l.text.includes("via=none")), JSON.stringify(lines.map((l) => l.what)));
}
// ACT-10: srcTnParseLiveScore against the REAL live payload saved at
// activation (ls_tennis_20261128.json — HTTP 200, 13,953 B, 28 Nov 2026).
{
  const live = JSON.parse(readFileSync(new URL("./ls_tennis_20261128.json", import.meta.url), "utf8"));
  const m = srcTnParseLiveScore(live);
  ok("ACT-10 live payload parses 28 matches across 9 stages", m.length === 28, JSON.stringify(m.length));
  const norrie = m.find((x) => x.id === "1923429");
  ok("ACT-11 live Norrie v Jodar FT 0-2 parsed (Davis Cup Play-offs)", !!norrie && norrie.home === "Cameron Norrie" && norrie.away === "Rafael Jodar" && norrie.st === "post" && norrie.sets[0] === 0 && norrie.sets[1] === 2 && norrie.ko === "2026-11-28T11:20:00.000Z", JSON.stringify(norrie));
  const post = m.filter((x) => x.st === "post").length, pre = m.filter((x) => x.st === "pre").length;
  ok("ACT-12 live status split: 19 finished (FT), 6 scheduled (NS)", post === 19 && pre === 6, `post=${post} pre=${pre}`);
  ok("ACT-13 every live match has home/away names and a sets pair", m.every((x) => x.home && x.away && Array.isArray(x.sets) && x.sets.length === 2), JSON.stringify(m.filter((x) => !x.home || !x.away).length));
}

console.log(`\ntennis-src: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
