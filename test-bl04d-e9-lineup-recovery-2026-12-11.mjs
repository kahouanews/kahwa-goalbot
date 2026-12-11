// test-bl04d-e9-lineup-recovery-2026-12-11.mjs — BL-04D E9 (Momo fateful):
// lineup recovery BEFORE kickoff only, stop at KO, NEVER after KO; official
// XI only, LU_HEDGE=0/off (no predicted/expected lineup). Root causes fixed:
// the window ran to mins < -5 (a lagging "pre" could post after KO), a slow
// card build could cross KO and still send, ESPN summary/id failures skipped
// instead of falling back to FotMob's standard XI, an ESPN XI proven stale by
// an unavailable starter was dropped instead of swapped for FotMob's affirmed
// XI, recovery failures seeded no must-cover record, and attempts/losses left
// no diagnostics. Harness mirrors test-lineup-uel-2026-11-26.mjs.
// Run: node test-bl04d-e9-lineup-recovery-2026-12-11.mjs
import { lineupRun, luBeforeKo, luAttempt, luLost, mcWrite, mcDay, guardFlush, translitName } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const HOME = "Torreense", AWAY = "Celtic";
let scen = null;
const xi = (prefix) => Array.from({ length: 11 }, (_, i) => ({
  athlete: { displayName: `${prefix} Player ${i + 1}`, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } },
  jersey: i + 1, starter: true,
}));
const rostersFor = (home, away) => ({ rosters: [
  { team: { displayName: home }, homeAway: "home", formation: "4-3-3", roster: xi("Home") },
  { team: { displayName: away }, homeAway: "away", formation: "4-4-2", roster: xi("Away") },
] });
const fmStarters = (prefix) => Array.from({ length: 11 }, (_, i) => ({
  name: `${prefix} Player ${i + 1}`, shirtNumber: String(i + 1), usualPlayingPositionId: [0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3][i],
}));
const fmLineupBlock = (home, away, type) => ({
  lineupType: type,
  homeTeam: { name: home, formation: "4-3-3", coach: { name: "Home Coach" }, starters: fmStarters(scen?.fmHomePrefix || "Home"), unavailable: scen?.fmUnav ? [{ name: scen.fmUnav }] : [] },
  awayTeam: { name: away, formation: "4-4-2", coach: { name: "Away Coach" }, starters: fmStarters(scen?.fmAwayPrefix || "Away"), unavailable: [] },
});
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    const m = { id: scen.fmId, home: { name: scen.home }, away: { name: scen.away },
      status: { utcTime: new Date(scen.koMs).toISOString(), started: false, ongoing: false, finished: false } };
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "Europa League", ccode: "INT", primaryId: 73, matches: [m] }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (!scen || String(scen.fmId) !== String(id)) return { ok: false, status: 404, json: async () => ({}) };
    const det = { general: { matchRound: "5", leagueName: "Europa League" },
      header: { teams: [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }],
        status: { utcTime: new Date(scen.koMs).toISOString(), started: false, finished: false, cancelled: false } },
      content: {} };
    if (scen.fmXi === "full") det.content.lineup = fmLineupBlock(scen.home, scen.away, scen.fmType);
    return { ok: true, status: 200, json: async () => det };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (!scen || scen.noEspnId) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg !== "uefa.europa") return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: [{ id: scen.espnId, date: new Date(scen.koMs).toISOString(),
      status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } },
      competitions: [{ competitors: [
        { homeAway: "home", team: { displayName: scen.home } },
        { homeAway: "away", team: { displayName: scen.away } },
      ] }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (!scen) return { ok: false, status: 404, json: async () => ({}) };
    if (scen.espnSummaryDelayMs) await new Promise((r) => setTimeout(r, scen.espnSummaryDelayMs));
    if (scen.espnSummaryThrow) throw new Error("espn summary down");
    if (scen.espnXi === "full") return { ok: true, status: 200, json: async () => rostersFor(scen.home, scen.away) };
    return { ok: true, status: 200, json: async () => ({ rosters: [] }) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};
function fakeEnv(extra = {}, sharedStore = null) {
  const store = sharedStore || new Map();
  const captured = [];
  return {
    captured, store, CARD_TEMPLATE: "legacy", ENABLED: "true", ...extra,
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
const lineupCount = (out) => out.filter((x) => x.kind === "lineup").length;
const skipOf = (out) => out.filter((x) => x.skip).map((x) => x.skip);
const guardWhats = (env) => env.captured.filter(([k]) => k === "guard:log").flatMap(([, v]) => { try { return JSON.parse(v).map((l) => l.what); } catch { return []; } });
async function run(s, envExtra = {}, opts = {}) {
  scen = s;
  const env = fakeEnv(envExtra, opts.store || null);
  const out = await lineupRun(env, opts.dry === true);
  await guardFlush(env);
  scen = null;
  return { out, env };
}
const mk = (o) => ({ home: HOME, away: AWAY, fmId: 6112359, espnId: "401915512",
  koMs: Date.now() + 30 * 60000, fmType: "standard", espnXi: "full", fmXi: "full", ...o });
const mcRec = (store) => {
  for (const [k, v] of store) {
    if (!k.startsWith("mcday:")) continue;
    try { const r = JSON.parse(v).find((x) => x.home === HOME && x.away === AWAY); if (r) return r; } catch {}
  }
  return null;
};
const clearSb = (store) => { for (const k of [...store.keys()]) if (k.startsWith("sb:")) store.delete(k); }; // next tick: scoreboard cache expired (the fixture KO itself never moves in prod; the mock moves koMs between ticks)
const luaRec = (store) => { try { return JSON.parse(store.get("lua:fm6112359") || "null"); } catch { return null; } };

// ---------- (1) luBeforeKo boundary: strict, fail-closed ----------
{
  const ko = Date.now() + 60000, e = { date: new Date(ko).toISOString() };
  ok("(1) 1ms before KO is before", luBeforeKo(e, ko - 1) === true);
  ok("(1) exactly at KO is NOT before", luBeforeKo(e, ko) === false);
  ok("(1) after KO is NOT before", luBeforeKo(e, ko + 1) === false);
  ok("(1) invalid KO date fails closed", luBeforeKo({ date: "garbage" }, ko) === false && luBeforeKo({}, ko) === false && luBeforeKo(null, ko) === false);
}

// ---------- (2) before-KO recovery: predicted holds (LU_HEDGE=0), standard lands, posts official ----------
{
  const store = new Map();
  const r1 = await run(mk({ fmType: "predicted" }), { LU_HEDGE: "0" }, { store });
  ok("(2) T-30 predicted, LU_HEDGE=0: NO post, fm_hold", lineupCount(r1.out) === 0 && skipOf(r1.out).includes("fm_hold"), JSON.stringify(skipOf(r1.out)));
  const lua1 = luaRec(store);
  ok("(2) luAttempt ledger: n=1 lastWhy=fm_hold", !!lua1 && lua1.n === 1 && lua1.lastWhy === "fm_hold", JSON.stringify(lua1));
  const seed1 = mcRec(store);
  ok("(2) mcWrite seed on recovery failure: luPosted=false why=fm_hold", !!seed1 && seed1.luPosted === false && seed1.luFailWhy === "fm_hold", JSON.stringify(seed1));
  ok("(2) lu: not sealed while recovering", !store.has("lu:fm6112359"));
  clearSb(store);
  const r2 = await run(mk({ fmType: "standard", koMs: Date.now() + 10 * 60000 }), { LU_HEDGE: "0" }, { store });
  const post = r2.out.find((x) => x.kind === "lineup");
  ok("(2) T-10 standard lands: official lineup posts (recovery before KO)", lineupCount(r2.out) === 1 && !!post && post.message.includes("التشكيلة الرسمية") && !post.message.includes("متوقعة"), JSON.stringify(skipOf(r2.out)));
  const lua2 = luaRec(store);
  ok("(2) luAttempt ledger: n=2 lastWhy=posted", !!lua2 && lua2.n === 2 && lua2.lastWhy === "posted", JSON.stringify(lua2));
  const seed2 = mcRec(store);
  ok("(2) mc record updated in place: luPosted=true, one row", !!seed2 && seed2.luPosted === true, JSON.stringify(seed2));
}

// ---------- (3) at/after KO: stop, never post, luLost once, seed kept ----------
{
  const store = new Map();
  await run(mk({ fmType: "predicted", koMs: Date.now() + 5 * 60000 }), { LU_HEDGE: "0" }, { store }); // attempt before KO, held
  clearSb(store);
  const rKo = await run(mk({ fmType: "standard", koMs: Date.now() - 60000 }), {}, { store }); // official XI now available, but KO passed
  ok("(3) after KO with standard XI: NO late lineup", lineupCount(rKo.out) === 0, JSON.stringify(rKo.out.map((x) => x.kind + ":" + (x.skip || ""))));
  ok("(3) after_ko skip surfaced", skipOf(rKo.out).includes("after_ko"), JSON.stringify(skipOf(rKo.out)));
  ok("(3) luLost guard line emitted once", guardWhats(rKo.env).filter((w) => w === "lineup_lost").length === 1, JSON.stringify(guardWhats(rKo.env)));
  const seed = mcRec(store);
  ok("(3) coverage seed survives the loss: luPosted=false why=after_ko", !!seed && seed.luPosted === false && seed.luFailWhy === "after_ko", JSON.stringify(seed));
  clearSb(store);
  const rKo2 = await run(mk({ fmType: "standard", koMs: Date.now() - 5 * 60000 }), {}, { store });
  ok("(3) second after-KO tick: still NO post, no second luLost", lineupCount(rKo2.out) === 0 && guardWhats(rKo2.env).filter((w) => w === "lineup_lost").length === 0, JSON.stringify(guardWhats(rKo2.env)));
  const rFresh = await run(mk({ fmType: "standard", koMs: Date.now() - 60000 }), {}, {});
  ok("(3) after KO, never attempted: NO post, no luLost noise", lineupCount(rFresh.out) === 0 && guardWhats(rFresh.env).filter((w) => w === "lineup_lost").length === 0, JSON.stringify(skipOf(rFresh.out)));
  const rDry = await run(mk({ fmType: "standard", koMs: Date.now() - 60000 }), {}, { dry: true });
  ok("(3) dry preview after KO: NO post either", lineupCount(rDry.out) === 0, JSON.stringify(skipOf(rDry.out)));
}

// ---------- (4) LU_HEDGE off: unavailable/empty type at deadline still holds, never expected ----------
{
  const r = await run(mk({ fmType: "unavailable", koMs: Date.now() + 10 * 60000 }), { LU_HEDGE: "0" }, {});
  ok("(4) T-10 unavailable, LU_HEDGE=0: NO expected post, fm_hold", lineupCount(r.out) === 0 && skipOf(r.out).includes("fm_hold"), JSON.stringify(skipOf(r.out)));
  const r2 = await run(mk({ fmType: "", koMs: Date.now() + 10 * 60000 }), {}, {});
  ok("(4) T-10 empty type, LU_HEDGE unset: NO post, fm_hold", lineupCount(r2.out) === 0 && skipOf(r2.out).includes("fm_hold"), JSON.stringify(skipOf(r2.out)));
  const store = new Map();
  const r3 = await run(mk({ espnXi: "empty", fmType: "predicted" }), { LU_HEDGE: "0" }, { store });
  ok("(4) ESPN empty + FotMob predicted: NO post, no_xi + seed", lineupCount(r3.out) === 0 && skipOf(r3.out).includes("no_xi") && mcRec(store)?.luFailWhy === "no_xi", JSON.stringify(skipOf(r3.out)));
}

// ---------- (5) espn->fm fallback: summary throw / no ESPN id recover from standard XI ----------
{
  const r = await run(mk({ espnSummaryThrow: true }), {}, {});
  ok("(5) ESPN summary throws + FotMob standard: lineup posts via fallback", lineupCount(r.out) === 1, JSON.stringify(skipOf(r.out)));
  const store = new Map();
  const r2 = await run(mk({ espnSummaryThrow: true, fmType: "predicted" }), {}, { store });
  ok("(5) ESPN summary throws + FotMob predicted: NO post, espn_fetch + seed", lineupCount(r2.out) === 0 && skipOf(r2.out).includes("espn_fetch") && mcRec(store)?.luFailWhy === "espn_fetch", JSON.stringify(skipOf(r2.out)));
  const r3 = await run(mk({ noEspnId: true }), {}, {});
  ok("(5) no ESPN id + FotMob standard: lineup posts via fallback", lineupCount(r3.out) === 1, JSON.stringify(skipOf(r3.out)));
  const store4 = new Map();
  const r4 = await run(mk({ noEspnId: true, fmType: "lastStarting11" }), {}, { store: store4 });
  ok("(5) no ESPN id + FotMob lastStarting11: NO post, no_eid + seed", lineupCount(r4.out) === 0 && skipOf(r4.out).includes("no_eid") && mcRec(store4)?.luFailWhy === "no_eid", JSON.stringify(skipOf(r4.out)));
}

// ---------- (6) unavailable swap: stale ESPN XI replaced by FotMob standard XI ----------
{
  const r = await run(mk({ fmHomePrefix: "Zed", fmAwayPrefix: "Yed", fmUnav: "Home Player 1" }), {}, {});
  const post = r.out.find((x) => x.kind === "lineup");
  ok("(6) ESPN XI has unavailable starter, FotMob standard clean: posts FotMob XI", lineupCount(r.out) === 1 && !!post && post.message.includes(translitName("Zed Player 1")) && !post.message.includes(translitName("Home Player 1")), JSON.stringify(skipOf(r.out)));
  ok("(6) swap is guard-logged", guardWhats(r.env).filter((w) => w === "lineup_unavailable_swap").length === 1, JSON.stringify(guardWhats(r.env)));
  const store = new Map();
  const r2 = await run(mk({ fmUnav: "Home Player 1" }), {}, { store }); // FotMob XI itself contains the unavailable starter
  ok("(6) no clean FotMob XI to swap to: NO post, unavailable + seed", lineupCount(r2.out) === 0 && skipOf(r2.out).includes("unavailable") && mcRec(store)?.luFailWhy === "unavailable", JSON.stringify(skipOf(r2.out)));
}

// ---------- (7) KO crossed mid-run (slow ESPN summary): stop before card/send ----------
{
  const store = new Map();
  const r = await run(mk({ koMs: Date.now() + 800, espnSummaryDelayMs: 1600 }), {}, { store });
  ok("(7) KO crossed during fetch: NO post, after_ko", lineupCount(r.out) === 0 && skipOf(r.out).includes("after_ko"), JSON.stringify(r.out.map((x) => x.kind + ":" + (x.skip || ""))));
  ok("(7) luLost + seed after_ko", guardWhats(r.env).filter((w) => w === "lineup_lost").length === 1 && mcRec(store)?.luFailWhy === "after_ko", JSON.stringify(guardWhats(r.env)));
}

// ---------- (8) mcWrite index replace + luAttempt/luLost units ----------
{
  const env = fakeEnv();
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rec = { day, espnId: "401915512", fmId: "6112359", home: HOME, away: AWAY, lg: "uefa.europa", lgAr: "x", ko: new Date(Date.now() + 3600000).toISOString(), luPosted: false, luFailWhy: "fm_hold" };
  await mcWrite(env, rec);
  await mcWrite(env, { ...rec, luPosted: true, luFailWhy: "" });
  const recs = await mcDay(env, day);
  ok("(8) mcWrite replaces day-index entry (seed -> posted, one row)", recs.length === 1 && recs[0].luPosted === true, JSON.stringify(recs));
  const e = { id: "fm1", home: HOME, away: AWAY, date: rec.ko };
  ok("(8) luAttempt increments once per attempt, outcome does not inflate", (await luAttempt(env, e, "uefa.europa", 30)) === 1 && (await luAttempt(env, e, "uefa.europa", 29, "no_xi")) === 1 && (await luAttempt(env, e, "uefa.europa", 25)) === 2);
  ok("(8) luLost emits once per fixture", (await luLost(env, e, "uefa.europa", "no_xi")) === true && (await luLost(env, e, "uefa.europa", "no_xi")) === false);
}

console.log(`\nbl04d-e9-lineup-recovery: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
