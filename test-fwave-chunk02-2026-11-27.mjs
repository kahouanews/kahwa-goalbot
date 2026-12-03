// test-fwave-chunk02-2026-11-27.mjs — F-WAVE chunk 02 (Opus chunk-2 findings,
// worker.js lines 1801-3600): P0-2..P0-5, P1-6, P1-8..P1-17, P2-18..P2-22.
// P0-1 + P1-7 are owned by the separate gb-phantom-claims agent (phantomAudit)
// and are NOT covered here.
// Run: node test-fwave-chunk02-2026-11-27.mjs  (stubbed fetch + in-memory
// STATE, no live calls). Every section pins the fixed behaviour AND the
// pre-fix failure it replaces, so the file FAILS on current main (negative
// control) and PASSES on the patched worker — except the checks marked GUARD,
// which pin behaviour that is identical before/after (documented in the
// comment above each one).
import { rankingCaption, rankingTick, fifaRankingFetch, espnScorersFallback, espnStatsFor,
  fmStatsFrom, afGoalDecide, afFetch, setAfViaRelay, uefaPotwParse,
  awardsRound, awardsTick, potwCaption, emeraldEndroundCard,
  cardImageFor, crestList, crestMatch, fmBadgeId, cardUrl, toArabic,
  guardFlush } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const eq = (name, got, want) => ok(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));

// ---------- mock env (recording Map KV + STATE.raw + putBatched) ----------
function makeEnv(vars = {}, opts = {}) {
  const store = new Map();
  const ops = [];
  const puts = []; // [key, value, opts] — for TTL assertions
  const throwKeys = opts.throwKeys || [];
  const STATE = {
    get: async (k, t) => {
      ops.push("get:" + k);
      if (throwKeys.some((p) => String(k).startsWith(p))) throw new Error("KV read fail (simulated): " + k);
      const v = store.has(k) ? store.get(k) : null;
      if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    put: async (k, v, o) => { ops.push("put:" + k); puts.push([k, String(v), o || null]); store.set(k, String(v)); },
    delete: async (k) => { ops.push("delete:" + k); store.delete(k); },
    putBatched: async (k, v) => { ops.push("putBatched:" + k); store.set(k, String(v)); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", ...vars, STATE, _store: store, _ops: ops, _puts: puts };
}
const putOpts = (env, key) => { const p = env._puts.filter((x) => x[0] === key); return p.length ? p[p.length - 1][2] : null; };
const hasPut = (env, key) => env._puts.some((x) => x[0] === key);
const opIdx = (env, op) => env._ops.indexOf(op);

// Drain the module-level guard buffer into a fresh env's store, return rows.
async function drainGuards() {
  const env = makeEnv({});
  await guardFlush(env);
  try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; }
}
const hasGuard = (rows, what) => rows.some((r) => r && r.what === what);

// F3 (2026-12-03, fix-2c): rankingTick now holds a first sight in
// ranking:pending until a second read >=45 min later returns the same
// fingerprint. The P0-3 blocks below pin claim/seal behaviour AFTER the
// gate, so they seed a confirmed pending (hash from the live wiki leg,
// firstSeen 50 min ago) before calling rankingTick.
async function seedConfirmedPending(env) {
  const d0 = await fifaRankingFetch(env);
  await env.STATE.put("ranking:pending", JSON.stringify({ iso: d0.updated.iso, hash: d0.rowsHash, firstSeen: Date.now() - 50 * 60 * 1000 }));
  return d0;
}

// ---------- fetch stub: modes switched per section ----------
let bufferMode = "ok"; // "ok" | "fail"
let hubMode = "md5"; // "md5" | "md6" | "real"
let leaguesPayload = null;
let detailsById = null;
let espnSummaryMode = "ok"; // "og" | "stats-swapped" | "503"
let espnTeamsMode = "full"; // "full" (20 teams) | "short" (3 teams)
let fmBundleMode = "empty"; // "empty" | "testville"
let relayMode = "502-no-header"; // "502-no-header" | "502-header" | "401-no-header"
let cloudMode = "echo"; // "echo" (requested id) | "wrong" | "empty"
let cloudSeen = []; // captured requested public_ids, in order
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const HUB_MD5 = `<h2>Player of the Week</h2><h3>Matchday 5</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
const HUB_MD6 = `<h2>Player of the Week</h2><h3>Matchday 6</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
const WIKI_ROWS = [
  ["Spain", 1, 0, 1877.5], ["Argentina", 2, 0, 1873], ["France", 3, 1, 1870],
  ["England", 4, -1, 1860], ["Brazil", 5, 0, 1850], ["Portugal", 6, 0, 1840],
  ["Netherlands", 7, 0, 1830], ["Belgium", 8, 0, 1820], ["Italy", 9, 0, 1810],
  ["Germany", 10, 0, 1800], ["Morocco", 11, 2, 1790], ["Croatia", 12, 0, 1780],
  ["USA", 13, 0, 1770], ["Mexico", 14, 0, 1760], ["Senegal", 15, 0, 1750],
  ["Colombia", 16, 0, 1740], ["Uruguay", 17, 0, 1730], ["Switzerland", 18, 0, 1720],
  ["Japan", 19, 0, 1710], ["South Korea", 20, 0, 1700], ["Tunisia", 25, 0, 1690],
  ["Egypt", 32, -1, 1680], ["Algeria", 35, 1, 1670], ["Qatar", 40, 0, 1660],
  ["Saudi Arabia", 45, 0, 1650], ["Iraq", 50, 0, 1640], ["Jordan", 55, 0, 1630],
  ["United Arab Emirates", 60, 0, 1620], ["Oman", 65, 0, 1610],
].map(([t, r, m, p]) => `{"${t}", ${r}, ${m}, ${p}}`).join("\n");
let wikiDay = 18; // varied per rankingTick test: the claim key is "ranking:" + updated.iso, and CLAIM_MEM is module-level — distinct days isolate the tests
const wikiContent = () => `data.updated = { day = ${wikiDay}, month = 'November', year = 2026 }\ndata.next = { day = 18, month = 'December', year = 2026 }\n${WIKI_ROWS}`;
const espnTeam = (name, u) => ({ team: { displayName: name, shortDisplayName: name, name, logos: [{ href: u }] } });
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("api.buffer.com")) {
    if (bufferMode === "fail") return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: null } }, errors: [{ message: "boom" }] }), text: async () => "" };
    return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }), text: async () => "" };
  }
  if (u.includes("inside.fifa.com")) return { ok: true, status: 200, text: async () => "<html>no bid</html>", json: async () => ({}) };
  if (u.includes("wikipedia.org")) return { ok: true, status: 200, json: async () => ({ query: { pages: [{ revisions: [{ slots: { main: { content: wikiContent() } } }] }] } }), text: async () => "" };
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    const evs = globalThis.__espnEvents || [];
    return { ok: true, status: 200, json: async () => ({ events: evs }), text: async () => "" };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (espnSummaryMode === "503") return { ok: false, status: 503, headers: { get: () => "" }, json: async () => { throw new Error("not json"); }, text: async () => "" };
    if (espnSummaryMode === "og") return { ok: true, status: 200, json: async () => ({ header: { competitions: [{ details: [{ clock: { displayValue: "55'" }, team: { displayName: "Lille" }, scoringPlay: true, participants: [{ athlete: { displayName: "Alexsandro Ribeiro" } }], penaltyKick: false, ownGoal: true }] }] } }), text: async () => "" };
    if (espnSummaryMode === "stats-swapped") return { ok: true, status: 200, json: async () => ({ boxscore: { teams: [
      { homeAway: "home", team: { displayName: "Barcelona" }, statistics: [{ name: "possessionPct", displayValue: "60" }, { name: "passPct", displayValue: "0.90" }, { name: "totalShots", displayValue: "15" }, { name: "shotsOnTarget", displayValue: "7" }, { name: "totalPasses", displayValue: "600" }, { name: "wonCorners", displayValue: "8" }] },
      { homeAway: "away", team: { displayName: "Real Madrid" }, statistics: [{ name: "possessionPct", displayValue: "40" }, { name: "passPct", displayValue: "0.80" }, { name: "totalShots", displayValue: "10" }, { name: "shotsOnTarget", displayValue: "4" }, { name: "totalPasses", displayValue: "400" }, { name: "wonCorners", displayValue: "5" }] },
    ] } }), text: async () => "" };
    return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
  }
  if (u.includes("site.api.espn.com") && u.includes("/teams")) {
    const full = Array.from({ length: 20 }, (_, i) => espnTeam("Team " + (i + 1), "https://example.com/t" + (i + 1) + ".png"));
    const short = [espnTeam("Arsenal", "https://example.com/ars.png"), espnTeam("Chelsea", "https://example.com/che.png"), espnTeam("Liverpool", "https://example.com/liv.png")];
    const teams = espnTeamsMode === "short" ? short : full;
    return { ok: true, status: 200, json: async () => ({ sports: [{ leagues: [{ teams }] }] }), text: async () => "" };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    const bundle = fmBundleMode === "testville"
      ? { leagues: [{ matches: [{ home: { name: "FC Testville", id: 999001 }, away: { name: "Club X", id: 1 } }] }] }
      : { leagues: [] };
    return { ok: true, status: 200, json: async () => bundle, text: async () => JSON.stringify(bundle) };
  }
  if (u.includes("fotmob.com/api/data/leagues")) {
    return { ok: true, status: 200, json: async () => leaguesPayload, text: async () => JSON.stringify(leaguesPayload) };
  }
  if (u.includes("matchDetails?matchId=")) {
    const id = new URL(u).searchParams.get("matchId");
    const det = detailsById ? detailsById.get(String(id)) : null;
    return det ? { ok: true, status: 200, json: async () => det, text: async () => JSON.stringify(det) }
      : { ok: false, status: 404, json: async () => ({}), text: async () => "" };
  }
  if (u.includes("uefa.com")) {
    const html = hubMode === "md5" ? HUB_MD5 : hubMode === "md6" ? HUB_MD6 : "<html></html>";
    return { ok: true, status: 200, text: async () => html, json: async () => { throw new Error("not json"); } };
  }
  if (u.includes("8787-agq")) { // AF relay (InstaBox): no /render-table path
    const status = relayMode === "401-no-header" ? 401 : 502;
    const stamp = relayMode === "502-header" ? "502" : null;
    return { ok: false, status, headers: { get: (n) => (String(n).toLowerCase() === "x-af-upstream-status" ? stamp : null) }, json: async () => ({}), text: async () => "" };
  }
  if (u.includes("/render-table")) {
    return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
  }
  if (u.includes("api.cloudinary.com")) {
    const fd = init && init.body;
    const requested = fd && typeof fd.get === "function" ? fd.get("public_id") : null;
    if (requested) cloudSeen.push(requested);
    if (cloudMode === "wrong") return new Response(JSON.stringify({ public_id: "kahwa_br/other_WRONG" }), { status: 200 });
    if (cloudMode === "empty") return new Response(JSON.stringify({}), { status: 200 });
    return new Response(JSON.stringify({ public_id: requested || "kahwa_br/endround_test" }), { status: 200 });
  }
  if (u.includes("res.cloudinary.com")) {
    return { ok: false, status: 404, headers: { get: () => "" }, arrayBuffer: async () => new ArrayBuffer(0) };
  }
  throw new Error("live fetch forbidden in this test: " + u);
};

// ---------- shared fixtures ----------
const mkLeagues = (activeRound, rounds) => ({
  fixtures: { fixtureInfo: { activeRound: { roundId: String(activeRound) } },
    allMatches: Object.entries(rounds).flatMap(([rn, ms]) => ms.map((m) => ({ id: m.id, round: String(rn), ...(m.finished === undefined ? {} : { status: { finished: m.finished, started: true, cancelled: false } }) }))) },
});
const ids18 = (prefix) => Array.from({ length: 18 }, (_, i) => ({ id: `${prefix}-${String(i + 1).padStart(2, "0")}`, finished: true }));
const mkDet = (finished) => ({ ...(finished === undefined ? {} : { header: { status: { finished, started: true, cancelled: false } } }), content: { lineup: undefined, playerStats: {} } });
const espnEv = (home, away, id = "999") => ({ id, date: new Date().toISOString(), status: { type: { state: "post" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: home } }, { homeAway: "away", team: { displayName: away } }] }] });
const RK_D = {
  updated: { iso: "2026-11-18", ar: "18 نوفمبر 2026" },
  next: { iso: "2026-12-18", ar: "18 ديسمبر 2026" },
  rows: [
    { team: "Spain", rank: 1, move: 0, pts: 1877.5 }, { team: "Argentina", rank: 2, move: 0, pts: 1873 },
    { team: "France", rank: 3, move: 1, pts: 1870 }, { team: "England", rank: 4, move: -1, pts: 1860 },
    { team: "Brazil", rank: 5, move: 0, pts: 1850 }, { team: "Morocco", rank: 11, move: 2, pts: 1790 },
    { team: "Tunisia", rank: 25, move: 0, pts: 1690 }, { team: "Egypt", rank: 32, move: -1, pts: 1680 },
    { team: "Algeria", rank: 35, move: 1, pts: 1670 }, { team: "Qatar", rank: 40, move: 0, pts: 1660 },
    { team: "Saudi Arabia", rank: 45, move: 0, pts: 1650 }, { team: "Iraq", rank: 50, move: 0, pts: 1640 },
    { team: "Jordan", rank: 55, move: 0, pts: 1630 }, { team: "United Arab Emirates", rank: 60, move: 0, pts: 1620 },
    { team: "Oman", rank: 65, move: 0, pts: 1610 },
  ],
  alg: { team: "Algeria", rank: 35, move: 1, pts: 1670 }, via: "wiki",
};
const pdayKey = "pday:" + new Date().toISOString().slice(0, 10);

// ==================== P0-2: rankingCaption / rankingTick — UAE banned ====================
// UAE (rank 60) is inside the Arab top-10 slice of the canned table; on baseline
// the grouped block prints "الإمارات" and isBanned kills the whole ranking post.
{
  const cap = rankingCaption(RK_D);
  ok("P0-2 caption: no UAE (الإمارات) anywhere", !cap.includes("الإمارات") && !cap.includes("United Arab Emirates"), cap);
  ok("P0-2 caption: Egypt still listed (post survives)", cap.includes("مصر"), cap);
  ok("P0-2 caption: Algeria line kept", cap.includes("الجزائر") && cap.includes("35"), cap);
}
// rankingTick dry-run through the Wiki stub (FIFA leg returns no bid).
{
  wikiDay = 18;
  const env = makeEnv({});
  const out = await rankingTick(env, { dry: true });
  ok("P0-2 dry: ok", out && out.ok === true, JSON.stringify(out));
  ok("P0-2 dry: msg has no الإمارات", out && typeof out.msg === "string" && !out.msg.includes("الإمارات"), String(out && out.msg).slice(0, 200));
  ok("P0-2 dry: msg still lists Egypt", out && typeof out.msg === "string" && out.msg.includes("مصر"));
}

// ==================== P0-3: rankingTick — claimOnce dedupe ====================
// (a) seal write failure: STATE.put throws ONLY for "ranking:last" — the post
// must still report ok and the failure must be logged, not thrown.
{
  wikiDay = 19;
  const sealEnv = makeEnv({});
  // put throws for ranking:last only
  const origPut = sealEnv.STATE.put;
  sealEnv.STATE.put = async (k, v, o) => { if (k === "ranking:last") throw new Error("seal put fail (simulated)"); return origPut(k, v, o); };
  await drainGuards();
  await seedConfirmedPending(sealEnv); // F3: gate first — seed a confirmed pending so the tick reaches the seal write
  let threw = null, out = null;
  try { out = await rankingTick(sealEnv, {}); } catch (e) { threw = e; }
  ok("P0-3 seal: rankingTick does not throw when the seal write fails", threw === null, String(threw));
  ok("P0-3 seal: post still ok", out && out.ok === true, JSON.stringify(out));
  const rows = await drainGuards();
  ok("P0-3 seal: ranking_seal_fail guard line logged", hasGuard(rows, "ranking_seal_fail"), JSON.stringify(rows.map((r) => r.what)));
}
// (b) claim-before-cap order: with a recording STATE, the ranking claim put
// must precede the first pday read (baseline has no ranking put at all).
{
  wikiDay = 20;
  const env = makeEnv({});
  await seedConfirmedPending(env); // F3: gate first — seed a confirmed pending so the tick reaches the claim
  const out = await rankingTick(env, {});
  ok("P0-3 order: post ok", out && out.ok === true, JSON.stringify(out));
  const claimIdx = opIdx(env, "put:ranking:2026-11-20");
  const pdayIdx = opIdx(env, "get:" + pdayKey);
  ok("P0-3 order: claim put precedes dayCap get", claimIdx !== -1 && pdayIdx !== -1 && claimIdx < pdayIdx, "claimIdx=" + claimIdx + " pdayIdx=" + pdayIdx);
}
// (c) pre-seeded claim: a second tick for the same release date is a dup.
{
  wikiDay = 21;
  const env = makeEnv({});
  await env.STATE.put("ranking:2026-11-21", "1");
  await seedConfirmedPending(env); // F3: gate first — seed a confirmed pending so the tick reaches the claim check
  const out = await rankingTick(env, {});
  ok("P0-3 dup: second tick for same release is dup", out && out.dup === true, JSON.stringify(out));
}

// ==================== P0-4: espnScorersFallback — own-goal side flip ====================
{
  globalThis.__espnEvents = [espnEv("Lens", "Lille", "991")];
  espnSummaryMode = "og";
  fmBundleMode = "empty";
  const env = makeEnv({});
  const fb = await espnScorersFallback(env, { home: "Lens", away: "Lille", hs: "1", as: "0", league: "Ligue 1" });
  ok("P0-4 OG: credited to Lens (the other side)", Array.isArray(fb && fb.home) && fb.home.length === 1 && fb.away.length === 0, JSON.stringify(fb));
  ok("P0-4 OG: (ع) marker kept", fb && fb.home[0] && fb.home[0].includes("(ع)"), JSON.stringify(fb));
  globalThis.__espnEvents = [];
}

// ==================== P0-5: espnStatsFor / espnScorersFallback — unguarded fetch ====================
{
  globalThis.__espnEvents = [espnEv("Lens", "Lille", "991")];
  espnSummaryMode = "503";
  fmBundleMode = "empty";
  const env = makeEnv({});
  let threwStats = null, statsOut = null;
  try { statsOut = await espnStatsFor(env, { home: "Lens", away: "Lille", hs: "1", as: "0", league: "Ligue 1" }); } catch (e) { threwStats = e; }
  ok("P0-5 stats: 503 summary does not throw", threwStats === null, String(threwStats));
  ok("P0-5 stats: 503 summary returns null", statsOut === null, JSON.stringify(statsOut));
  let threwScorers = null, scorersOut = null;
  try { scorersOut = await espnScorersFallback(env, { home: "Lens", away: "Lille", hs: "1", as: "0", league: "Ligue 1" }); } catch (e) { threwScorers = e; }
  ok("P0-5 scorers: 503 summary does not throw", threwScorers === null, String(threwScorers));
  ok("P0-5 scorers: 503 summary returns null (FotMob fallback empty)", scorersOut === null, JSON.stringify(scorersOut));
  globalThis.__espnEvents = [];
}

// ==================== P1-6: espnStatsFor + fmStatsFrom — swapped orientation ====================
{
  // ESPN fixture is swapped vs sc: scoreboard home=Barcelona, away=Real Madrid.
  globalThis.__espnEvents = [espnEv("Barcelona", "Real Madrid", "992")];
  espnSummaryMode = "stats-swapped";
  fmBundleMode = "empty";
  const env = makeEnv({});
  const st = await espnStatsFor(env, { home: "Real Madrid", away: "Barcelona", hs: "2", as: "1", league: "La Liga" });
  ok("P1-6 espn: home.poss follows sc.home (Real Madrid 40)", st && st.home && st.home.poss === "40", JSON.stringify(st && st.home));
  ok("P1-6 espn: away.poss follows sc.away (Barcelona 60)", st && st.away && st.away.poss === "60", JSON.stringify(st && st.away));
  globalThis.__espnEvents = [];
}
{
  // FotMob branch: det header teams [Barcelona, Real Madrid], stats [60, 40].
  const det = {
    header: { status: { finished: true }, teams: [{ name: "Barcelona" }, { name: "Real Madrid" }] },
    content: { stats: { Periods: { All: { stats: [{ stats: [
      { key: "BallPossesion", stats: [60, 40] },
      { key: "total_shots", stats: [15, 10] },
      { key: "ShotsOnTarget", stats: [7, 4] },
      { key: "corners", stats: [8, 5] },
      { key: "accurate_passes", rawStats: [{ total: 600, value: 540 }, { total: 400, value: 320 }] },
      { key: "passes", stats: [600, 400] },
    ] }] } } } },
  };
  const sc = { home: "Real Madrid", away: "Barcelona" };
  const st = fmStatsFrom(det, "ft", sc);
  ok("P1-6 fm: home.poss follows sc.home (Real Madrid 40)", st && st.home && st.home.poss === "40", JSON.stringify(st && st.home));
  ok("P1-6 fm: away.poss follows sc.away (Barcelona 60)", st && st.away && st.away.poss === "60", JSON.stringify(st && st.away));
  const st2 = fmStatsFrom(det, "ft"); // GUARD: no sc -> today's header behaviour (60)
  ok("P1-6 fm guard: without sc, home.poss stays header-side (60)", st2 && st2.home && st2.home.poss === "60", JSON.stringify(st2 && st2.home));
}

// ==================== P1-8: afGoalDecide — +null === 0 manufactures a contradiction ====================
{
  // afGoalDecide(events, fixture, sc, min, team) -> {v, why}.
  // Event shape is the real API-Football one (test-af-verify.mjs): time.elapsed
  // + time.extra, type: "Goal" (string), team: {name}.
  const afEv = (min, team, detail = "Normal Goal", extra = 0) => ({ time: { elapsed: min, extra }, team: { id: 1, name: team }, player: { id: 9, name: "P. Sanchez" }, type: "Goal", detail });
  const afFx = (gh, ga, hs, as, home = "Al Ahly", away = "Zamalek") => ({
    goals: { home: gh, away: ga }, fixture: { status: { short: "FT" } },
    teams: { home: { name: home }, away: { name: away } },
  });
  const sc = (hs, as) => ({ home: "Al Ahly", away: "Zamalek", hs, as });
  // (a) missing goals entirely (both null): no contradiction can be built.
  const r1 = afGoalDecide([], afFx(null, null, 1, 0), sc("1", "0"), 58, "Al Ahly");
  ok("P1-8 null goals: unknown, not contradicted", r1 && r1.v === "unknown", JSON.stringify(r1));
  // (b) one side null, and the null side is the one that would manufacture it:
  // fixture {1, null} against a claimed 1-1 — baseline reads +null as 0 < 1.
  const r2 = afGoalDecide([afEv(12, "Al Ahly", "Normal Goal")], afFx(1, null, 1, 1), sc("1", "1"), 58, "Al Ahly");
  ok("P1-8 one-null side: unknown, not contradicted", r2 && r2.v === "unknown", JSON.stringify(r2));
  // (c) genuine numbers DO still contradict (guard: the rule is not disabled).
  const r3 = afGoalDecide([afEv(12, "Al Ahly", "Normal Goal"), afEv(40, "Zamalek", "Normal Goal"), afEv(71, "Al Ahly", "Normal Goal")], afFx(0, 0, 1, 0), sc("1", "0"), 58, "Al Ahly");
  ok("P1-8 genuine 0-0: still contradicted (P-AF1)", r3 && r3.v === "contradicted" && r3.why === "P-AF1-finished", JSON.stringify(r3));
  // (d) swapped orientation + nulls: unknown (no manufactured contradiction).
  const r4 = afGoalDecide([], afFx(null, null, 1, 0, "Zamalek", "Al Ahly"), sc("1", "0"), 58, "Zamalek");
  ok("P1-8 swapped+nulls: unknown, not contradicted", r4 && r4.v === "unknown", JSON.stringify(r4));
  // (e) numeric strings are genuine numbers (guard: "0"/"0" still contradicts).
  const r5 = afGoalDecide([afEv(12, "Al Ahly", "Normal Goal"), afEv(40, "Zamalek", "Normal Goal"), afEv(71, "Al Ahly", "Normal Goal")], afFx("0", "0", 1, 0), sc("1", "0"), 58, "Al Ahly");
  ok("P1-8 numeric strings: still contradicted (P-AF1)", r5 && r5.v === "contradicted" && r5.why === "P-AF1-finished", JSON.stringify(r5));
}

// ==================== P1-9: afGoalDecide S-AF — compare against the PRE-goal scoreline ====================
{
  const afEv = (min, team, detail = "Normal Goal", extra = 0) => ({ time: { elapsed: min, extra }, team: { id: 1, name: team }, player: { id: 9, name: "P. Sanchez" }, type: "Goal", detail });
  const afFx = (gh, ga) => ({ goals: { home: gh, away: ga }, fixture: { status: { short: "FT" } }, teams: { home: { name: "Al Ahly" }, away: { name: "Zamalek" } } });
  // Audit scenario: Al Ahly 2-1, claimed 58' Al Ahly; AF 12' Al Ahly / 40' Zamalek / 71' Al Ahly.
  // At 58' the pre-goal score was 1-1 — the claimed goal (71') had not happened yet.
  const r1 = afGoalDecide([afEv(12, "Al Ahly", "Normal Goal"), afEv(40, "Zamalek", "Normal Goal"), afEv(71, "Al Ahly", "Normal Goal")], afFx(2, 1), { home: "Al Ahly", away: "Zamalek", hs: "2", as: "1" }, 58, "Al Ahly");
  ok("P1-9 audit scenario: unknown, not contradicted", r1 && r1.v === "unknown", JSON.stringify(r1));
  // Away-side TRUE mirror: claimed 58' Zamalek, 1-1, AF 12' Al Ahly / 71' Zamalek
  // (the later goal is for the CLAIMED team — the goal may be that goal).
  const r2 = afGoalDecide([afEv(12, "Al Ahly", "Normal Goal"), afEv(71, "Zamalek", "Normal Goal")], afFx(1, 1), { home: "Al Ahly", away: "Zamalek", hs: "1", as: "1" }, 58, "Zamalek");
  ok("P1-9 away mirror: unknown, not contradicted", r2 && r2.v === "unknown", JSON.stringify(r2));
  // Genuine contradiction still caught: AF 12' Al Ahly / 40' Zamalek / 71' Zamalek,
  // claimed 2-1 at 58' — the later goal is for the OTHER team, so the claimed
  // Al Ahly goal is absent from a feed that has processed past the minute.
  const r3 = afGoalDecide([afEv(12, "Al Ahly", "Normal Goal"), afEv(40, "Zamalek", "Normal Goal"), afEv(71, "Zamalek", "Normal Goal")], afFx(2, 1), { home: "Al Ahly", away: "Zamalek", hs: "2", as: "1" }, 58, "Al Ahly");
  ok("P1-9 genuine: still contradicted (S-AF)", r3 && r3.v === "contradicted" && r3.why === "S-AF-absence-later", JSON.stringify(r3));
  // Later goal for the claimed team, nothing else: the claimed goal may BE the
  // 71' goal (minute-shifted) — unknown, never contradicted here.
  const r4 = afGoalDecide([afEv(12, "Al Ahly", "Normal Goal"), afEv(71, "Al Ahly", "Normal Goal")], afFx(2, 1), { home: "Al Ahly", away: "Zamalek", hs: "2", as: "1" }, 58, "Al Ahly");
  ok("P1-9 later-claimed-team: unknown, not contradicted", r4 && r4.v === "unknown", JSON.stringify(r4));
}

// ==================== P1-10: afFetch relay branch — unstamped 5xx is a relay failure ====================
{
  const env = makeEnv({ API_FOOTBALL_KEY: "k", QUOTA_KEY: "q" });
  setAfViaRelay(true);
  // (a) unstamped 502 -> null + af_relay_fail guard line.
  relayMode = "502-no-header";
  await drainGuards();
  const out1 = await afFetch(env, "fixtures?season=2026");
  const rows1 = await drainGuards();
  ok("P1-10 unstamped 502: returns null", out1 === null, JSON.stringify(out1));
  ok("P1-10 unstamped 502: af_relay_fail logged", hasGuard(rows1, "af_relay_fail"), JSON.stringify(rows1.map((r) => r.what)));
  // (b) stamped 502 -> null, NO relay-fail line (upstream's own answer).
  relayMode = "502-header";
  await drainGuards();
  const out2 = await afFetch(env, "fixtures?season=2026");
  const rows2 = await drainGuards();
  ok("P1-10 stamped 502: returns null", out2 === null, JSON.stringify(out2));
  ok("P1-10 stamped 502: no af_relay_fail line", !hasGuard(rows2, "af_relay_fail"), JSON.stringify(rows2.map((r) => r.what)));
  // (c) unstamped 401 -> null + af_relay_fail guard line.
  relayMode = "401-no-header";
  await drainGuards();
  const out3 = await afFetch(env, "fixtures?season=2026");
  const rows3 = await drainGuards();
  ok("P1-10 unstamped 401: returns null", out3 === null, JSON.stringify(out3));
  ok("P1-10 unstamped 401: af_relay_fail logged", hasGuard(rows3, "af_relay_fail"), JSON.stringify(rows3.map((r) => r.what)));
  setAfViaRelay(true); // restore default
}

// ==================== P1-11: uefaPotwParse — team matching beyond exact strings ====================
{
  // Bold is a substring of the line's team name: "Barcelona" inside "FC Barcelona".
  const html = `<h2>Player of the Week</h2><h3>Matchday 1</h3><p>Lamine Yamal (Sabah 1-4 FC <b>Barcelona</b>)</p>`;
  const r = uefaPotwParse(html)[1];
  ok("P1-11 substring: bold Barcelona matches FC Barcelona", r && r.club === "FC Barcelona", JSON.stringify(r));
  ok("P1-11 substring: winner is the away side", r && r.winnerAway === true, JSON.stringify(r));
  ok("P1-11 substring: scoreWin is away-first 4-1", r && r.scoreWin === "4-1", JSON.stringify(r));
  // &nbsp; variant: the bold team matches after &nbsp; cleaning; the round is parsed.
  const html2 = `<h2>Player of the Week</h2><h3>Matchday 1</h3><p>Lamine Yamal (Sabah 1-4 FC&nbsp;<b>Barcelona</b>)</p>`;
  const r2 = uefaPotwParse(html2)[1];
  ok("P1-11 nbsp: bold Barcelona matches FC&nbsp;Barcelona", r2 && r2.club.replace(/&nbsp;/g, " ") === "FC Barcelona", JSON.stringify(r2));
  ok("P1-11 nbsp: winner is the away side", r2 && r2.winnerAway === true, JSON.stringify(r2));
  // GUARD: ambiguous bold ("Paris" matches both sides) is still skipped on both.
  const html3 = `<h2>Player of the Week</h2><h3>Matchday 1</h3><p>Player (Paris Saint-Germain 2-1 <b>Paris</b> FC)</p>`;
  const w3 = uefaPotwParse(html3);
  ok("P1-11 ambiguity guard: bold matching both sides is skipped", w3 && Object.keys(w3).length === 0, JSON.stringify(w3));
}

// ==================== P1-12: awardsRound — derive the round from the matches ====================
{
  // Hub lags: activeRound 6, but MD6 is fully finished -> the just-finished round is 6.
  leaguesPayload = mkLeagues(6, { 5: ids18("m5"), 6: ids18("m6") });
  const env = makeEnv({});
  const r1 = await awardsRound(env, 2026);
  ok("P1-12 hub lag: derived round is 6", r1 && r1.round === 6, JSON.stringify(r1));
  // Early flip: activeRound 7, MD6 has one unfinished match -> round 5.
  const m6 = ids18("m6"); m6[0] = { ...m6[0], finished: false };
  leaguesPayload = mkLeagues(7, { 5: ids18("m5"), 6: m6 });
  const r2 = await awardsRound(env, 2026);
  ok("P1-12 early flip: round is 5 (no unfinished error)", r2 && r2.round === 5 && !r2.err, JSON.stringify(r2));
  // GUARD: normal case — active 6, MD5 finished, MD6 in progress -> round 5 both.
  const m6b = ids18("m6"); m6b[0] = { ...m6b[0], finished: false };
  leaguesPayload = mkLeagues(6, { 5: ids18("m5"), 6: m6b });
  const r3 = await awardsRound(env, 2026);
  ok("P1-12 guard: normal case still round 5", r3 && r3.round === 5, JSON.stringify(r3));
  leaguesPayload = null;
}

// ==================== P1-14: awardsTick — claim first, then dayCap ====================
// Round 6 (hub md6, leagues active 7, MD6 finished). The recording STATE proves
// the claim put precedes the first pday read; baseline takes the cap first.
{
  hubMode = "md6";
  leaguesPayload = mkLeagues(7, { 6: ids18("m6") });
  detailsById = new Map(ids18("m6").map((m) => [m.id, mkDet(true)]));
  const env = makeEnv({});
  const out = await awardsTick(env, {});
  ok("P1-14 order: POTW posted", out && out.potw && out.potw.posted === true, JSON.stringify(out && out.potw));
  const claimIdx = opIdx(env, "put:awards:potw:2026-27:6");
  const pdayIdx = opIdx(env, "get:" + pdayKey);
  ok("P1-14 order: claim put precedes dayCap get", claimIdx !== -1 && pdayIdx !== -1 && claimIdx < pdayIdx, "claimIdx=" + claimIdx + " pdayIdx=" + pdayIdx);
  leaguesPayload = null; detailsById = null;
}

// ==================== P1-13: awardsTick — thrown dup check fails CLOSED ====================
// Round 5 (hub md5, leagues active 6, MD5 finished). STATE.get throws ONLY for
// the POTW dup key; TOTW is pre-seeded as genuinely done. Patched: POTW is
// {dup:true, err:"dup_check_fail"} and the cursor is NOT advanced past round 5.
// Baseline: POTW posts anyway and the cursor advances to 6.
{
  hubMode = "md5";
  leaguesPayload = mkLeagues(6, { 5: ids18("m5") });
  detailsById = new Map(ids18("m5").map((m) => [m.id, mkDet(true)]));
  const env = makeEnv({}, { throwKeys: ["awards:potw:"] });
  await env.STATE.put("awards:totw:2026-27:5", "1");
  const out = await awardsTick(env, {});
  ok("P1-13 thrown dup check: POTW marked dup with err", out && out.potw && out.potw.dup === true && out.potw.err === "dup_check_fail", JSON.stringify(out && out.potw));
  ok("P1-13 thrown dup check: cursor NOT advanced past round 5", (await env.STATE.get("awardsCursor:2026-27")) !== "6", "cursor=" + await env.STATE.get("awardsCursor:2026-27"));
  leaguesPayload = null; detailsById = null;
}

// ==================== P1-15: potwCaption / totwCaption called once, reused ====================
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const potwCalls = (src.match(/potwCaption\(w, rnd\.round\)/g) || []).length;
  const totwCalls = (src.match(/totwCaption\(picked\.xi, rnd\.round\)/g) || []).length;
  ok("P1-15 source: potwCaption(w, rnd.round) appears exactly once", potwCalls === 1, "count=" + potwCalls);
  ok("P1-15 source: totwCaption(picked.xi, rnd.round) appears exactly once", totwCalls === 1, "count=" + totwCalls);
  // Behavioural guard (passes both): a dry POTW message equals tagify of one
  // potwCaption call, i.e. gate and published string come from the same text.
  const w = { name: "Anthony Gordon", club: "Barcelona", opp: "Sabah", hs: 1, as: 4, winnerAway: true, scoreWin: "4-1" };
  const cap = potwCaption(w, 5);
  ok("P1-15 guard: potwCaption builds a non-empty caption", typeof cap === "string" && cap.length > 20, String(cap).slice(0, 120));
}

// ==================== P1-16: emeraldEndroundCard — canonical hash + public_id assert ====================
{
  const env = makeEnv({ ENDROUND_RENDER_KEY: "test-key" });
  const row = (rank, team) => ({ rank, team, played: 10, W: 6, D: 2, L: 2, GF: 15, GA: 8, GD: 7, pts: 20, form: "WWDLW" });
  const payloadA = { league: "alg", round: 10, rows: [row(1, "A"), row(2, "B")], zones: [{ name: "أ", from: 1, to: 2 }] };
  // Same logical payload, keys in a different order (top-level and inside rows).
  const rowB = (rank, team) => ({ pts: 20, form: "WWDLW", GD: 7, GA: 8, GF: 15, L: 2, D: 2, W: 6, played: 10, team, rank });
  const payloadB = { zones: [{ to: 2, from: 1, name: "أ" }], rows: [rowB(1, "A"), rowB(2, "B")], round: 10, league: "alg" };
  const endO = (payload, rnd, zone) => ({ lgAr: "الدوري الجزائري", zone, rnd, payload });
  cloudMode = "echo"; cloudSeen = [];
  const urlA = await emeraldEndroundCard(env, endO(payloadA, 10, "أ"));
  const urlB = await emeraldEndroundCard(env, endO(payloadB, 10, "أ"));
  ok("P1-16 canonical: key-order permutation gives the same public_id", cloudSeen.length === 2 && cloudSeen[0] === cloudSeen[1], JSON.stringify(cloudSeen));
  ok("P1-16 canonical: both calls return a URL", typeof urlA === "string" && urlA.includes("http") && typeof urlB === "string" && urlB.includes("http"), urlA + " / " + urlB);
  // Round and zone are part of the hash: same payload, different rnd -> different id.
  cloudSeen = [];
  await emeraldEndroundCard(env, endO(payloadA, 16, "أ"));
  await emeraldEndroundCard(env, endO(payloadA, 17, "أ"));
  ok("P1-16 layers: round 16 vs 17 give different public_ids", cloudSeen.length === 2 && cloudSeen[0] !== cloudSeen[1], JSON.stringify(cloudSeen));
  cloudSeen = [];
  await emeraldEndroundCard(env, endO(payloadA, 10, "أ"));
  await emeraldEndroundCard(env, endO(payloadA, 10, "ب"));
  ok("P1-16 layers: zone أ vs ب give different public_ids", cloudSeen.length === 2 && cloudSeen[0] !== cloudSeen[1], JSON.stringify(cloudSeen));
  // A mismatched public_id from Cloudinary is rejected (prefix assert).
  cloudMode = "wrong";
  let threw = null;
  try { await emeraldEndroundCard(env, endO(payloadA, 10, "أ")); } catch (e) { threw = e; }
  ok("P1-16 assert: wrong public_id throws", threw !== null && /public_id mismatch/.test(String(threw && threw.message || threw)), String(threw));
  // GUARD: an empty Cloudinary reply throws on both (no public_id at all).
  cloudMode = "empty";
  let threw2 = null;
  try { await emeraldEndroundCard(env, endO(payloadA, 10, "أ")); } catch (e) { threw2 = e; }
  ok("P1-16 guard: empty Cloudinary reply throws", threw2 !== null, String(threw2));
  cloudMode = "echo";
}

// ==================== P1-17: cardImageFor legacy branch — total card failure is card_fail ====================
{
  const env = makeEnv({ CARD_TEMPLATE: "legacy" });
  const card = { home: "Real Madrid", away: "Barcelona", hs: "1", as: "0", hcr: { u: "https://example.com/crest-h.png" }, acr: { u: "https://example.com/crest-a.png" } };
  const merged = "https://res.cloudinary.com/l7scqr2u/image/upload/q_87/kahwa_ft_dev1.jpg";
  await drainGuards();
  const img = await cardImageFor(env, "ft", card, "test", false, merged, "");
  const rows = await drainGuards();
  ok("P1-17 legacy: image is empty when validation fails", img === "", JSON.stringify(img));
  ok("P1-17 legacy: card_fail logged (not crest-only)", hasGuard(rows, "card_fail"), JSON.stringify(rows.map((r) => r.what)));
  ok("P1-17 legacy: no crest_card_fail line", !hasGuard(rows, "crest_card_fail"), JSON.stringify(rows.map((r) => r.what)));
}

// ==================== P2-18: crestList — reject partial lists, 24h TTL ====================
{
  espnTeamsMode = "short"; // 3 teams — below any plausible league size
  const env = makeEnv({});
  await drainGuards();
  const list = await crestList(env, "eng.1");
  const rows = await drainGuards();
  ok("P2-18 partial: 3-team list is still returned", Array.isArray(list) && list.length === 3, JSON.stringify(list && list.length));
  ok("P2-18 partial: 3-team list is NOT cached", !hasPut(env, "crestl:eng.1"), JSON.stringify(env._puts.map((p) => p[0])));
  ok("P2-18 partial: crest_partial guard logged", hasGuard(rows, "crest_partial"), JSON.stringify(rows.map((r) => r.what)));
  espnTeamsMode = "full"; // 20 teams — cached, 24h TTL
  const env2 = makeEnv({});
  const list2 = await crestList(env2, "eng.1");
  ok("P2-18 full: 20-team list returned", Array.isArray(list2) && list2.length === 20, JSON.stringify(list2 && list2.length));
  const ttl = putOpts(env2, "crestl:eng.1");
  ok("P2-18 full: cached with 24h TTL (86400)", ttl && ttl.expirationTtl === 86400, JSON.stringify(ttl));
}

// ==================== P2-19: crestMatch — exact teamKey hit first ====================
{
  const L = [{ n: ["Paris Saint-Germain"], u: "u1" }, { n: ["PSG"], u: "u2" }];
  const hit = crestMatch(L, "Paris Saint-Germain");
  ok("P2-19 PSG: exact teamKey hit wins over the Arabic-name arm", hit === "u1", JSON.stringify(hit));
  // Documented limitation (passes both): "CR Témouchent" vs "Témouchent" is a
  // teamKey collision (NM_DROP drops "cr"), not an Arabic-arm collision — the
  // key arm cannot disambiguate it, so it still returns null by design.
  const LT = [{ n: ["CR Témouchent"], u: "t1" }, { n: ["Témouchent"], u: "t2" }];
  const hitT = crestMatch(LT, "CR Témouchent");
  ok("P2-19 temouchent guard: key collision still returns null (documented)", hitT === null, JSON.stringify(hitT));
}

// ==================== P2-20: fmBadgeId — Estudiantes disambiguation + scan key ====================
{
  const env = makeEnv({});
  // GUARDs (pass both): the seed covers both Estudiantes entries, so the
  // public behaviour is pinned against a naive-key regression.
  ok("P2-20 seed guard: Estudiantes (RC) is 213591", (await fmBadgeId(env, "Estudiantes (RC)")) === 213591, String(await fmBadgeId(env, "Estudiantes (RC)")));
  ok("P2-20 seed guard: Estudiantes de Río Cuarto is 213591", (await fmBadgeId(env, "Estudiantes de Río Cuarto")) === 213591, String(await fmBadgeId(env, "Estudiantes de Río Cuarto")));
  ok("P2-20 seed guard: plain Estudiantes is La Plata 10094", (await fmBadgeId(env, "Estudiantes")) === 10094, String(await fmBadgeId(env, "Estudiantes")));
  // Scan path (guard, passes both): an unseeded club found in the FotMob bundle.
  fmBundleMode = "testville";
  const env2 = makeEnv({});
  const id = await fmBadgeId(env2, "FC Testville");
  ok("P2-20 scan: unseeded club found in the bundle", id === 999001, String(id));
  ok("P2-20 scan: KV memo written under the teamKey", (await env2.STATE.get("fmid:testville")) === "999001", await env2.STATE.get("fmid:testville"));
  fmBundleMode = "empty";
}

// ==================== P2-21: cardUrl — "undefined" scorer inflation (GUARD only) ====================
// The 9-char "undefined" can never move fs (the formula clamps at 36 long
// before 9 chars matter) and is never rendered (st() skips undefined), so the
// effect is unobservable at runtime; the fix is hygiene. Pin the URL shape.
{
  const card = { home: "Real Madrid", away: "Barcelona", hs: "2", as: "1", hsc: "Bellingham 12'", asc: undefined, lgn: "LaLiga", hcr: { u: "u1" }, acr: { u: "u2" } };
  const url1 = cardUrl("ft", card);
  const url2 = cardUrl("ft", { ...card, asc: "" });
  ok("P2-21 guard: URL contains no literal undefined", typeof url1 === "string" && !url1.includes("undefined"), url1.slice(0, 120));
  ok("P2-21 guard: undefined asc gives the same URL as empty asc", url1 === url2, url1.slice(0, 80) + " vs " + url2.slice(0, 80));
}

// ==================== P2-22: toArabic VAR rebuild — league line + minute fail-closed ====================
{
  // 4-line block: reason line L[2], league line L[3] — the league must survive.
  const cap4 = toArabic("❌⚽ VAR: Goal Disallowed 82' [Fermín López]\nReal Madrid 1–1 Barcelona\nThe equaliser came late\nLa Liga", "espn");
  ok("P2-22 4-line: league line kept (الدوري الإسباني)", typeof cap4 === "string" && cap4.includes("الدوري الإسباني"), JSON.stringify(cap4));
  ok("P2-22 4-line: minute still 82", typeof cap4 === "string" && cap4.includes("82"), JSON.stringify(cap4));
  // Reason-first 4-line: scoreline at L[2], league at L[3].
  const cap4b = toArabic("❌⚽ VAR: Goal Disallowed 82' [Fermín López]\nThe equaliser came late\nReal Madrid 1–1 Barcelona\nLa Liga", "espn");
  ok("P2-22 reason-first: scoreline found at L[2], league kept", typeof cap4b === "string" && cap4b.includes("الدوري الإسباني") && cap4b.includes("82"), JSON.stringify(cap4b));
  // No minute anywhere -> fail closed (null), never a literal "?" minute.
  const capQ = toArabic("❌⚽ VAR: Goal Disallowed [Fermín López]\nReal Madrid 1–1 Barcelona\nLa Liga", "espn");
  ok("P2-22 no-minute: fails closed (null)", capQ === null, JSON.stringify(capQ));
  // GUARD (passes both): the 3-line path is unchanged — CARD.min stays 82.
  const cap3 = toArabic("❌⚽ VAR: Goal Disallowed 82' [Kaiky Pereira]\nSporting CP 2–2 Manchester United\nUEFA Champions League", "espn");
  ok("P2-22 3-line guard: rebuilds to VARX, minute 82", typeof cap3 === "string" && cap3.includes("إلغاء الهدف") && cap3.includes("82"), JSON.stringify(cap3));
}

console.log(`\nTOTAL pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
