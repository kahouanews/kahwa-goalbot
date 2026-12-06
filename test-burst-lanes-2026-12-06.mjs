// test-burst-lanes-2026-12-06.mjs — FIX 1 PR A: priority-ordered, lane-floored cold burst.
// Merged trio design (FIX1-RESERVE-COMPARISON.md §6, option (c)): the src/Algeria
// lane is issued first and never truncated, the ESPN burst is sliced to a derived
// cap, [45, 10, 35] pinned, must-cover room restored to >= 10.
//
// PROOFS in this file:
//   L1  identity: prefix fresh 4, 4+31+10=45, 17 leagues -> 30 boards realized
//       (2 leagues deferred, league-granular), room >= 10. (pure coldBurstPlan)
//   L2  cold-tick invariant: subN <= 35 AND room >= 10 under BOTH stub
//       conditions — 365-OK (prefix 4 -> 30 boards) and 365-down (prefix 6 ->
//       28 boards); Algeria loop ran (s365list > 0).
//   L3  lane floor: src/Algeria lane issued FIRST (before the first ESPN
//       scoreboard) and never truncated (the Algeria game reaches the loop even
//       when the ESPN burst is sliced); details budget 0 in the KO pass
//       (0 detail fetches) while a direct srcFootballAlgDay call still attaches
//       scorers (goal path preserved).
//   L4  anti-starvation: deferred at T is fetched at T+1 (consecutive deferred
//       sets are disjoint — the ring advances by the deferred count per tick);
//       every league fetched at least once over 10 consecutive fully-cold ticks.
//   L5  telemetry: burst_deferred (slugs) + burst_tierA_truncated (synthetic
//       all-Tier-A case) + cold_burst_prefix_overflow (source pin — the path is
//       defense-in-depth, unreachable with real legs) + burst_pressure counter
//       (10 consecutive heavy ticks -> warn; a warm tick resets it).
//   L6  no silent loss: deferred set = whole leagues only (no split league-days);
//       every (league, day) pair fetched at least once over 3 ticks; tick never
//       throws, never marks stale.
//
// Harness: counting fetch stub with an ordered call log + Map-backed STATE
// (canary-style makeEnv; no wrapState, no DO, no network). Run:
//   node test-burst-lanes-2026-12-06.mjs
import {
  kickoffTick, srcFootballAlgDay, subReset, subCount, getGuardBuf, resetGuardBuf,
  ESPN_LG, SUB_LIM, MC_BUDGET_RESERVE, coldBurstPlan, SRC_FLOOR, BOARDS_CAP, fmLgKey,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), "got " + JSON.stringify(got) + " want " + JSON.stringify(want));
const realFetch = globalThis.fetch;

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const todayUTC = ymd(new Date());
const yestUTC = ymd(new Date(Date.now() - 86400000));
const todayDZ = ymd(new Date(Date.now() + 3600000)); // Algiers = UTC+1, no DST
const koISO = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const utcYmdOf = (iso) => iso.slice(0, 10).replace(/-/g, "");

// ---------- env (canary-style: plain Map, JSON-parsing get) ----------
function makeEnv(seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", STATE, _store: store };
}

// ---------- fetch stub ----------
// modes: s365: "ok-empty" | "ok-game" | "down"; bundleToday: bundle object for today's UTC day (or null = empty).
// fmfix: "404" (default) — the FotMob fixtures leg. tsdb: 429 (never reached when a leg succeeds).
// log: ordered list of categories, so fetch ORDER is observable (L3).
function installStub({ s365 = "down", bundleToday = null, bundleYest = null, ko = null, s365Detail = null } = {}) {
  const counts = { bundle: 0, scoreboard: 0, s365list: 0, s365detail: 0, fmfix: 0, fmdetail: 0, tsdb: 0, other: 0 };
  const log = []; // ordered categories (fetch ORDER observable, L3)
  const sbLog = []; // scoreboard (league, day) pairs fetched, in order (L4/L6)
  const bump = (c) => { counts[c]++; log.push(c); };
  const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const KO = ko || koISO(25); // live Algeria game, 25 min ago (inside the 30-min window)
  const algGame = { id: 4890802, startTime: KO, statusGroup: 3, statusText: "مباشر", gameTime: 25, homeCompetitor: { id: 101, name: "مولودية الجزائر", score: 1 }, awayCompetitor: { id: 102, name: "اتحاد العاصمة", score: 0 } };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches?date=")) { bump("bundle"); const day = u.split("date=")[1]; return jsonResp(day === todayUTC ? (bundleToday || { leagues: [] }) : (bundleYest || { leagues: [] })); }
    if (u.includes("365scores.com/web/games/current")) { bump("s365list"); if (s365 === "down") return new Response("{}", { status: 404 }); return jsonResp({ games: s365 === "ok-game" ? [algGame] : [] }); }
    if (u.includes("365scores.com/web/game/")) { bump("s365detail"); return s365Detail ? jsonResp(s365Detail) : new Response("{}", { status: 500 }); }
    if (u.includes("fotmob.com/api/data/fixtures?id=516")) { bump("fmfix"); return new Response("{}", { status: 404 }); }
    if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) { bump("fmdetail"); return jsonResp({ header: { status: { started: true, finished: false, utcTime: KO, liveTime: { short: "25'" } }, teams: [{ name: "MC Alger", score: 1 }, { name: "USM Alger", score: 0 }] } }); }
    if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) { bump("scoreboard"); const m = u.match(/soccer\/([^/]+)\/scoreboard\?dates=(\d+)/); if (m) sbLog.push(m[1] + ":" + m[2]); return jsonResp({ events: [] }); }
    if (u.includes("thesportsdb.com")) { bump("tsdb"); return new Response("{}", { status: 429 }); }
    bump("other"); return new Response("{}", { status: 404 });
  };
  return { counts, log, sbLog, KO };
}

// ---------- L1: identity (pure coldBurstPlan) ----------
console.log("== L1. identity: 4+31+10=45, league-granular slice ==");
{
  checkEq("L1 nominal identity 2 bundles + SRC_FLOOR + BOARDS_CAP + reserve = SUB_LIM", 2 + SRC_FLOOR + BOARDS_CAP + MC_BUDGET_RESERVE, SUB_LIM);
  checkEq("L1 SRC_FLOOR is 2 (fotmobDay never fetches; 2 x 365 lists)", SRC_FLOOR, 2);
  checkEq("L1 BOARDS_CAP is 31", BOARDS_CAP, 31);
  const mk = (n, tier = "B", cold = 2) => Array.from({ length: n }, (_, i) => ({ k: "lg" + i, tier, cold, idx: i }));
  // (a) prefix 4, 17 leagues, all cold: 15 included (30 boards), 2 deferred, room 11.
  const a = coldBurstPlan(mk(17), { prefixSubN: 4, ringOffset: 0 });
  checkEq("L1a 17 leagues @prefix 4: 15 included", a.included.length, 15);
  checkEq("L1a 17 leagues @prefix 4: 2 deferred", a.deferred.length, 2);
  checkEq("L1a boards = 30", a.boards, 30);
  checkEq("L1a projected subN = 34", a.projectedSubN, 34);
  checkEq("L1a room = 11", a.room, 11);
  checkEq("L1a no Tier A truncated", a.tierATruncated, false);
  // (b) prefix 6, 16 leagues: 14 included (28 boards), room 11.
  const b = coldBurstPlan(mk(16), { prefixSubN: 6, ringOffset: 0 });
  checkEq("L1b 16 leagues @prefix 6: 14 included", b.included.length, 14);
  checkEq("L1b boards = 28", b.boards, 28);
  checkEq("L1b projected subN = 34", b.projectedSubN, 34);
  checkEq("L1b room = 11", b.room, 11);
  // (c) prefix 2 (KV-warm Algeria), 16 leagues: the BOARDS_CAP binds, not the stop — 15 included (30 boards).
  const c = coldBurstPlan(mk(16), { prefixSubN: 2, ringOffset: 0 });
  checkEq("L1c 16 leagues @prefix 2: 15 included (cap binds)", c.included.length, 15);
  checkEq("L1c boards = 30", c.boards, 30);
  checkEq("L1c projected subN = 32", c.projectedSubN, 32);
  // (d) tier order: Tier A first even when later in index; Tier C before B.
  const d = coldBurstPlan([
    { k: "b0", tier: "B", cold: 2, idx: 0 }, { k: "a0", tier: "A", cold: 2, idx: 1 },
    { k: "c0", tier: "C", cold: 2, idx: 2 }, { k: "a1", tier: "A", cold: 2, idx: 3 },
  ], { prefixSubN: 33, ringOffset: 0 }); // prefix 33 leaves room for only 2 boards (1 league) — the first included must be Tier A
  checkEq("L1d first included is Tier A", d.included[0], "a0");
  check("L1d Tier C sorts before Tier B", d.included.concat(d.deferred).indexOf("c0") < d.included.concat(d.deferred).indexOf("b0"), d.included.join(",") + " / " + d.deferred.join(","));
  // (e) ring rotation: offset 1 shifts the deferred set by exactly the deferred count's step.
  const e0 = coldBurstPlan(mk(16), { prefixSubN: 6, ringOffset: 0 });
  const e1 = coldBurstPlan(mk(16), { prefixSubN: 6, ringOffset: 2 });
  check("L1e ring offset rotates the deferred set", JSON.stringify(e0.deferred) !== JSON.stringify(e1.deferred), e0.deferred.join(",") + " vs " + e1.deferred.join(","));
  checkEq("L1e ring offset 2: deferred set is the previous included tail", e1.deferred, e0.included.slice(-2));
  // (f) Tier A truncation flag: 16 Tier A leagues, prefix 6 -> 2 deferred (14 fit: 6+28=34; the 15th would make 36 > 35).
  const f = coldBurstPlan(mk(16, "A"), { prefixSubN: 6, ringOffset: 0 });
  checkEq("L1f 16 Tier A @prefix 6: 2 deferred", f.deferred.length, 2);
  checkEq("L1f tierATruncated true", f.tierATruncated, true);
  // (g) warm leagues (cold 0) are always included — they cost nothing.
  const g = coldBurstPlan([{ k: "w0", tier: "B", cold: 0, idx: 0 }, ...mk(16).map((l) => ({ ...l, idx: l.idx + 1 }))], { prefixSubN: 6, ringOffset: 0 });
  check("L1g warm league always included", g.included.includes("w0"), g.included.join(","));
  checkEq("L1g warm league costs 0 boards", g.boards, 28);
}

// ---------- L2: cold-tick invariant under BOTH stub conditions ----------
// (straddle: during 00:00-01:00 CET the Algiers/UTC day union is 3 bundles,
// so the prefix is +1 — the board count is unchanged, subN/room shift by 1.
// Same handling as mustcover §I.)
console.log("== L2. cold-tick invariant: subN <= 35, room >= 10, both leg outcomes ==");
const straddle = ymd(new Date(Date.now() + 3600000)) !== ymd(new Date()) ? 1 : 0;
{
  resetGuardBuf();
  const env = makeEnv();
  const s = installStub({ s365: "ok-empty" });
  const out = await kickoffTick(env);
  checkEq("L2a 365-OK: no KO posts on empty boards", out.length, 0);
  checkEq("L2a 365-OK: 30 ESPN scoreboards (15 leagues x 2 days)", s.counts.scoreboard, 30);
  checkEq("L2a 365-OK: bundles = 2 + straddle", s.counts.bundle, 2 + straddle);
  checkEq("L2a 365-OK: Algeria list fetched twice (dz + dzPrev)", s.counts.s365list, 2);
  checkEq("L2a 365-OK: no FotMob-fixtures leg (365 won)", s.counts.fmfix, 0);
  checkEq("L2a 365-OK: no detail fetches (no games)", s.counts.s365detail, 0);
  checkEq("L2a 365-OK: subN = 34 + straddle", subCount(env), 34 + straddle);
  check("L2a 365-OK: room >= 10", SUB_LIM - subCount(env) >= 10, "room=" + (SUB_LIM - subCount(env)));
  check("L2a 365-OK: subN <= 35 (reserve stop)", subCount(env) <= 35, "subN=" + subCount(env));
}
{
  resetGuardBuf();
  const env = makeEnv();
  const s = installStub({ s365: "down" });
  const out = await kickoffTick(env);
  checkEq("L2b 365-down: no KO posts on empty boards", out.length, 0);
  checkEq("L2b 365-down: 28 ESPN scoreboards (14 leagues x 2 days)", s.counts.scoreboard, 28);
  checkEq("L2b 365-down: bundles = 2 + straddle", s.counts.bundle, 2 + straddle);
  checkEq("L2b 365-down: Algeria 365 list attempted twice", s.counts.s365list, 2);
  checkEq("L2b 365-down: FotMob-fixtures leg ran twice (failover)", s.counts.fmfix, 2);
  checkEq("L2b 365-down: TSDB leg ran twice (0 subN)", s.counts.tsdb, 2);
  checkEq("L2b 365-down: subN = 34 + straddle", subCount(env), 34 + straddle);
  check("L2b 365-down: room >= 10", SUB_LIM - subCount(env) >= 10, "room=" + (SUB_LIM - subCount(env)));
  check("L2b 365-down: subN <= 35 (reserve stop)", subCount(env) <= 35, "subN=" + subCount(env));
}

// ---------- L3: lane floor — src/Algeria first, never truncated, details 0 ----------
// The KO time is computed once here and shared by the 365 game (inside the
// stub) and the FotMob bundle (built here), so both legs describe the same fixture.
console.log("== L3. lane floor: Algeria first, never truncated, details 0 ==");
{
  resetGuardBuf();
  const KO = koISO(25); // live Algeria game, 25 min ago (inside the 30-min window)
  const algBundle = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [{ id: 5989004, home: { name: "MC Alger" }, away: { name: "USM Alger" }, status: { started: true, finished: false, ongoing: true, utcTime: KO } }] }] };
  const s = installStub({ s365: "ok-game", bundleToday: algBundle, ko: KO });
  const env = makeEnv({ ["ko:" + utcYmdOf(KO) + ":s365:4890802"]: "pre" }); // pre->in flip fires
  const out = await kickoffTick(env, true); // dry mode (canary (G) pattern)
  check("L3 Algeria game reaches the loop (flip fires or is held visibly)", out.some((x) => x.id === "s365:4890802"), JSON.stringify(out.map((x) => x.lg + ":" + x.id + ":" + (x.why || x.skip))));
  check("L3 Algeria lane issued BEFORE the first ESPN scoreboard", s.log.indexOf("s365list") >= 0 && s.log.indexOf("s365list") < s.log.indexOf("scoreboard"), s.log.slice(0, 8).join(","));
  checkEq("L3 KO pass: 0 detail fetches (details budget 0)", s.counts.s365detail, 0);
  checkEq("L3 KO pass: FotMob-fixtures leg never ran (365 won)", s.counts.fmfix, 0);
  // The ONE matchDetails fetch is fixtureTruth's live-check for the single fired Algeria event — NOT a src-leg detail fetch (the src FM leg never ran, fmfix = 0). The src-leg detail budget is proven by s365detail = 0 above.
  checkEq("L3 KO pass: exactly 1 matchDetails fetch (fixtureTruth live-check, not src details)", s.counts.fmdetail, 1);
  // Control: a DIRECT srcFootballAlgDay call (default opts) still attaches scorers — the goal path is preserved.
  const env2 = makeEnv();
  const s2 = installStub({ s365: "ok-game", ko: KO, s365Detail: { game: { id: 4890802, startTime: KO, statusGroup: 3, statusText: "مباشر", gameTime: 25, homeCompetitor: { id: 101, name: "مولودية الجزائر", score: 1 }, awayCompetitor: { id: 102, name: "اتحاد العاصمة", score: 0 }, events: [{ eventType: { id: 1 }, subTypeId: 1, competitorId: 101, playerId: 555, gameTime: 23 }], members: [{ id: 555, name: "سليم بوشامة" }] } } });
  const day = await srcFootballAlgDay(env2, todayDZ);
  const g = day.games.find((x) => x.id === "s365:4890802");
  check("L3 control: direct srcFootballAlgDay still fetches details", s2.counts.s365detail === 1, "s365detail=" + s2.counts.s365detail);
  check("L3 control: scorer attached via members[] (goal path intact)", !!g && g.scorers?.length === 1 && g.scorers[0].name === "سليم بوشامة", JSON.stringify(g?.scorers));
}

// ---------- L4: anti-starvation ----------
console.log("== L4. anti-starvation: deferred at T fetched at T+1; all leagues in 10 cold ticks ==");
const espnKeys = ESPN_LG.filter((x) => !x.src).map((x) => x.k);
{
  resetGuardBuf();
  const env = makeEnv();
  const s = installStub({ s365: "down" });
  const out1 = await kickoffTick(env);
  const fetched1 = new Set(s.sbLog.map((p) => p.split(":")[0]));
  const deferred1 = espnKeys.filter((k) => !fetched1.has(k));
  checkEq("L4a tick 1: 14 leagues fetched", fetched1.size, 14);
  checkEq("L4a tick 1: 3 leagues deferred (17 ESPN leagues, prefix 6)", deferred1.length, 3);
  check("L4a tick 1: burst_deferred guard-logged", getGuardBuf().some((l) => l.what === "burst_deferred"), getGuardBuf().map((l) => l.what).join(","));
  checkEq("L4a tick 1: no KO posts", out1.length, 0);
  // Tick 2, same env (warm caches where boards existed — empty boards are never
  // cached, so every tick is cold; the ring is what rotates the deferred set).
  resetGuardBuf();
  s.sbLog.length = 0;
  const out2 = await kickoffTick(env);
  const fetched2 = new Set(s.sbLog.map((p) => p.split(":")[0]));
  check("L4a tick 2: ALL tick-1-deferred leagues fetched", deferred1.every((k) => fetched2.has(k)), "deferred1=" + deferred1.join(",") + " fetched2=" + [...fetched2].join(","));
  checkEq("L4a tick 2: no KO posts", out2.length, 0);
}
{
  resetGuardBuf();
  const env = makeEnv();
  const s = installStub({ s365: "down" });
  const union = new Set();
  let prevDeferred = null, disjoint = true;
  for (let t = 0; t < 10; t++) {
    delete env.__fmBundle; // simulate a fresh tick (bundle memo dies with the invocation)
    s.sbLog.length = 0;
    await kickoffTick(env);
    const fetched = new Set(s.sbLog.map((p) => p.split(":")[0]));
    for (const k of fetched) union.add(k);
    const deferred = espnKeys.filter((k) => !fetched.has(k));
    checkEq("L4b tick " + (t + 1) + ": 3 deferred", deferred.length, 3);
    if (prevDeferred && deferred.some((k) => prevDeferred.includes(k))) disjoint = false;
    prevDeferred = deferred;
  }
  checkEq("L4b 10 fully-cold ticks: every league fetched at least once", union.size, 17);
  check("L4b consecutive deferred sets are disjoint", disjoint, "");
}

// ---------- L5: telemetry ----------
console.log("== L5. telemetry: burst_deferred / tierA_truncated / prefix_overflow / pressure ==");
{
  resetGuardBuf();
  const env = makeEnv();
  installStub({ s365: "down" });
  await kickoffTick(env);
  const line = getGuardBuf().find((l) => l.what === "burst_deferred");
  check("L5a burst_deferred guard-logged", !!line, getGuardBuf().map((l) => l.what).join(","));
  check("L5a burst_deferred text names a deferred league", !!line && espnKeys.some((k) => String(line.text).includes(k)), String(line?.text));
}
{
  // Synthetic all-Tier-A day: every ESPN league has a match today in the bundle.
  resetGuardBuf();
  const FM = [["Premier League", "ENG"], ["LaLiga", "ESP"], ["Serie A", "ITA"], ["Bundesliga", "GER"], ["Ligue 1", "FRA"], ["Liga Profesional", "ARG"], ["Champions League", "INT"], ["Europa League", "INT"], ["Conference League", "INT"], ["UEFA Nations League", "INT"], ["Africa Cup of Nations Qualification", "INT"], ["CAF Champions League", "INT"], ["CAF Confed Cup", "INT"], ["AFC Champions League Elite", "INT"], ["Série A", "BRA"], ["Coppa Italia", "ITA"]];
  const KO = new Date(todayDZ.slice(0, 4) + "-" + todayDZ.slice(4, 6) + "-" + todayDZ.slice(6, 8) + "T11:00:00.000Z").toISOString(); // NOON Algiers today — pinned to today's Algiers date. (Was koISO(-120), "KO in 2h": after 22:00 CET that rolls past midnight Algiers, so burstTiers (KO date == today) saw ZERO Tier A leagues while the test's own date-free tierA count still said 16 — L5b failed 84/85 on 6 Dec ~22:15 CET, identically on pristine e96abaa, i.e. a fixture time bug, not a code regression. Tier A cares only about the KO date; noon today is always today in Algiers.)
  const bundleToday = { leagues: FM.map(([name, ccode], i) => ({ name, ccode, matches: [{ id: 7000000 + i, home: { name: "Home " + i }, away: { name: "Away " + i }, status: { started: false, finished: false, utcTime: KO } }] })) };
  // The test computes the Tier A set with the SAME rule the code uses (fmLgKey + KO date).
  const tierA = new Set();
  for (const L of bundleToday.leagues) { const k = fmLgKey(L.name, L.ccode); if (k && espnKeys.includes(k)) tierA.add(k); }
  const env = makeEnv();
  const s = installStub({ s365: "down", bundleToday });
  await kickoffTick(env);
  const fetched = new Set(s.sbLog.map((p) => p.split(":")[0]));
  const deferred = espnKeys.filter((k) => !fetched.has(k));
  checkEq("L5b all-Tier-A day: 3 leagues deferred (prefix 6)", deferred.length, 3);
  const truncated = getGuardBuf().some((l) => l.what === "burst_tierA_truncated");
  check("L5b burst_tierA_truncated fires iff >= 15 leagues are Tier A (tierA=" + tierA.size + ")", tierA.size >= 15 ? truncated : !truncated, "tierA=" + [...tierA].join(",") + " deferred=" + deferred.join(","));
  check("L5b burst_deferred also fires", getGuardBuf().some((l) => l.what === "burst_deferred"), "");
}
{
  // cold_burst_prefix_overflow is defense-in-depth: the real prefix can never
  // exceed 35 (2 bundles + <=4 Algeria lists), so it is pinned at source level.
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("L5c prefix-overflow alarm exists", src.includes("cold_burst_prefix_overflow"), "");
  check("L5c prefix-overflow branch skips the ESPN burst", src.includes("cold_burst_prefix_overflow") && /prefixSubN\s*>\s*SUB_LIM\s*-\s*MC_BUDGET_RESERVE/.test(src), "");
}
{
  // burst_pressure: 10 fake leagues push the burst to 12 deferred (24 boards
  // >= BOARDS_CAP/4 = 8) for 10 consecutive ticks -> warn; a warm tick resets it.
  resetGuardBuf();
  const env = makeEnv();
  const s = installStub({ s365: "down" });
  const fakes = Array.from({ length: 10 }, (_, i) => ({ k: "zz." + i }));
  try {
    ESPN_LG.push(...fakes);
    for (let t = 0; t < 10; t++) {
      delete env.__fmBundle;
      s.sbLog.length = 0;
      await kickoffTick(env);
    }
  } finally {
    for (let i = 0; i < 10; i++) ESPN_LG.pop();
  }
  checkEq("L5d pressure counter = 10 after 10 heavy ticks", await env.STATE.get("burst:pressure:n"), "10");
  check("L5d burst_pressure guard-logged at 10", getGuardBuf().some((l) => l.what === "burst_pressure"), getGuardBuf().map((l) => l.what).join(","));
  // Warm tick: seed every kosb: key (all 26 leagues x 2 days) -> no deferral -> reset.
  const seeds = {};
  for (const L of [...espnKeys, ...fakes.map((f) => f.k)]) for (const d of [todayUTC, yestUTC]) seeds["kosb:" + L + ":" + d] = "[]";
  for (const [k, v] of Object.entries(seeds)) await env._store.set(k, v);
  delete env.__fmBundle;
  s.sbLog.length = 0;
  await kickoffTick(env);
  checkEq("L5d warm tick: 0 scoreboard fetches (all warm)", s.sbLog.length, 0);
  checkEq("L5d warm tick resets the pressure counter", await env.STATE.get("burst:pressure:n"), "0");
}

// ---------- L6: no silent loss ----------
console.log("== L6. no silent loss: whole leagues only; full coverage over 3 ticks ==");
{
  resetGuardBuf();
  const env = makeEnv();
  const s = installStub({ s365: "ok-empty" });
  const out = await kickoffTick(env);
  checkEq("L6a no KO posts", out.length, 0);
  const perLeague = {};
  for (const p of s.sbLog) { const [k] = p.split(":"); perLeague[k] = (perLeague[k] || 0) + 1; }
  const fetched = Object.keys(perLeague);
  checkEq("L6a 15 leagues fetched (prefix 4)", fetched.length, 15);
  check("L6a every fetched league has BOTH days", fetched.every((k) => perLeague[k] === 2), JSON.stringify(perLeague));
  const deferred = espnKeys.filter((k) => !fetched.includes(k));
  checkEq("L6a exactly 2 leagues deferred", deferred.length, 2);
  check("L6a deferred league has ZERO scoreboard fetches (whole-league deferral)", deferred.every((k) => !(k in perLeague)), deferred.join(","));
}
{
  resetGuardBuf();
  const env = makeEnv();
  const s = installStub({ s365: "ok-empty" });
  const union = new Set();
  let threw = null;
  for (let t = 0; t < 3; t++) {
    try { const out = await kickoffTick(env); if (!Array.isArray(out)) throw new Error("kickoffTick did not return an array"); } catch (e) { threw = e; break; }
    for (const p of s.sbLog) union.add(p);
    s.sbLog.length = 0;
  }
  check("L6b tick never throws", threw === null, String(threw));
  checkEq("L6b union over 3 ticks covers all 17 leagues x 2 days", union.size, 34);
}

globalThis.fetch = realFetch;
console.log(fail === 0 ? "ALL PASS (" + pass + " checks)" : "FAILURES: " + fail + " of " + (pass + fail));
process.exit(fail ? 1 : 0);

