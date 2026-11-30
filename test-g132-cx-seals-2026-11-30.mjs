// test-g132-cx-seals-2026-11-30.mjs — g132 (goalbot worker.js L13194–L13294 live a0d04e03):
// seal-before-publish in the cup ticks + TSDB final-tick guards.
// Same root cause as P0-6/P0-7/P0-8 (seal only on confirmed publish), in two
// places the P0-8 fix never reached, plus two cxFinalTick TSDB guards.
// Every section below must FAIL on unpatched main a0d04e03 and PASS with the fix.
// No live network: global fetch is stubbed. Team names are all dict-resolved
// (probe-names.mjs), so no name-resolution network is needed.
import { cxRoundTick, cxFinalPost, cxFinalTick } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;

// ---------- shared stubs ----------
const TEAMS32 = ["Real Madrid", "Barcelona", "Paris Saint-Germain", "Marseille", "Bayern Munich", "Dortmund", "Juventus", "Inter Milan", "Milan", "Atalanta BC", "FC Porto", "SL Benfica", "Ajax Amsterdam", "Feyenoord", "Celtic FC", "SSC Napoli", "Club Brugge", "Shakhtar Donetsk", "Galatasaray SK", "Fenerbahce", "Olympiacos", "Sporting CP", "Red Star Belgrade", "Slavia Prague", "Sparta Prague", "Dinamo Zagreb", "Atlético Madrid", "Athletic Bilbao", "RB Salzburg", "Ferencvaros", "Braga", "Anderlecht"];
const sbEvent = (id, home, away, hs, as) => ({ id, date: "2026-12-20T20:00:00Z",
  status: { type: { state: "post", name: "STATUS_FULL_TIME", description: "", detail: "" } },
  season: { slug: "round-of-32" },
  competitions: [{ competitors: [
    { homeAway: "home", winner: hs > as, score: String(hs), team: { id: "h" + id, displayName: home, logo: "" } },
    { homeAway: "away", winner: as > hs, score: String(as), team: { id: "a" + id, displayName: away, logo: "" } },
  ], notes: [] }] });
const SB_CDF = { events: TEAMS32.filter((_, i) => i % 2 === 0).map((h, i) => sbEvent("900" + i, h, TEAMS32[2 * i + 1], 2, 1)) };
let tsdbEvent = null;
function stubFetch() {
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("fra.coupe_de_france/scoreboard?dates=")) return jsonResp(SB_CDF);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/cxr_test" });
    if (u.includes("example.com/make2")) return new Response("ok", { status: 200 });
    if (u.includes("thesportsdb.com/api/v1/json/123/lookupevent.php")) return jsonResp({ events: [tsdbEvent] });
    return new Response("{}", { status: 404 });
  };
}
function fakeEnv(seeds = {}, extra = {}) {
  const m = new Map(Object.entries(seeds));
  return { ...extra,
    STATE: { _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const CDF = { id: "cdf", lg: "fra.coupe_de_france", ar: "كأس فرنسا", logo: "cdf", win: [["2026-12-17", "2027-03-08"]], slugs: { "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } };
const NOW_R = Date.parse("2026-12-20T23:05:00Z"); // KO+3h05: >125min gate, past the <3h names-wait
const PK = "cxrp:cdf:round-of-32";

// ---------- F1: cxRoundTick must NOT seal cxrp: when cxPublish refuses ----------
{
  stubFetch();
  const env = fakeEnv(); // no ENABLED: send2 returns stopped (settled:false) -> cxPublish false
  const out1 = [];
  const r1 = await cxRoundTick(env, CDF, NOW_R, false, out1, true);
  check("(F1) tick 1 (publish refused): returns '' (not posted)", r1 === "", "r1=" + JSON.stringify(r1));
  check("(F1) tick 1: round key NOT sealed on a refused publish (retry next tick)",
    (await env.STATE.get(PK)) === null, "pk=" + JSON.stringify(await env.STATE.get(PK)));
  const out2 = [];
  const r2 = await cxRoundTick(env, CDF, NOW_R, false, out2, true);
  check("(F1) tick 2 (same refusal): the tick RETRIES the publish instead of skipping on a stale seal",
    out2.some((e) => typeof e.skip === "string" && e.skip.startsWith("send2 refused")), "out2=" + JSON.stringify(out2));
  check("(F1) tick 2: still not sealed after the second refusal",
    (await env.STATE.get(PK)) === null, "pk=" + JSON.stringify(await env.STATE.get(PK)));
  // Tick 3: publish succeeds (Make stub) — the key seals only now, on confirmed publish.
  const env3 = fakeEnv({}, { ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out3 = [];
  const r3 = await cxRoundTick(env3, CDF, NOW_R, false, out3, true);
  check("(F1) tick 3 (publish succeeds): returns 'posted'", r3 === "posted", "r3=" + JSON.stringify(r3) + " out3=" + JSON.stringify(out3).slice(0, 300));
  check("(F1) tick 3: round key sealed '1' on confirmed publish",
    (await env3.STATE.get(PK)) === "1", "pk=" + JSON.stringify(await env3.STATE.get(PK)));
  globalThis.fetch = realFetch;
}

// ---------- F2: cxFinalPost must NOT seal qk when cxPublish refuses ----------
{
  stubFetch();
  const C = { id: "algsc26", ar: "كأس السوبر الجزائري", logo: "algsc" };
  const b = { t1: "Real Madrid", t2: "Barcelona", s1: 2, s2: 1, p1: null, p2: null, win: "h", ko: Date.parse("2026-11-08T13:00:00Z"), id: "f1" };
  const qk = "cxw:test-f2";
  const env = fakeEnv(); // no ENABLED: send2 stopped -> cxPublish false
  const out1 = [];
  const r1 = await cxFinalPost(env, C, b, false, false, out1, qk);
  check("(F2) tick 1 (publish refused): returns false (not posted)", r1 === false, "r1=" + JSON.stringify(r1));
  check("(F2) tick 1: final key NOT sealed on a refused publish (retry next tick)",
    (await env.STATE.get(qk)) === null, "qk=" + JSON.stringify(await env.STATE.get(qk)));
  const env3 = fakeEnv({}, { ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out3 = [];
  const r3 = await cxFinalPost(env3, C, b, false, false, out3, qk);
  check("(F2) tick 3 (publish succeeds): returns true", r3 === true, "r3=" + JSON.stringify(r3) + " out3=" + JSON.stringify(out3).slice(0, 300));
  check("(F2) tick 3: final key sealed '1' on confirmed publish",
    (await env3.STATE.get(qk)) === "1", "qk=" + JSON.stringify(await env3.STATE.get(qk)));
  globalThis.fetch = realFetch;
}

// ---------- F3: cxFinalTick TSDB — a Z-suffixed strTimestamp must still parse ----------
{
  stubFetch();
  tsdbEvent = { idEvent: "2598880", strTimestamp: "2026-11-08T13:00:00Z", strEvent: "Mamelodi Sundowns vs USM Alger",
    strHomeTeam: "Mamelodi Sundowns", strAwayTeam: "USM Alger", intHomeScore: "1", intAwayScore: "3",
    strHomeTeamBadge: "", strAwayTeamBadge: "", dateEvent: "2026-11-08", strTime: "13:00:00", strStatus: "FT" };
  const F = { id: "cafsc26", src: "tsdb", ev: "2598880", ar: "كأس السوبر الإفريقي", logo: "cafsc", win: [["2026-11-08", "2026-11-09"]], wiki: "2026 CAF Super Cup" };
  const env = fakeEnv();
  const out = [];
  const r = await cxFinalTick(env, F, Date.parse("2026-11-08T15:00:00Z"), true, out, true); // dry preview
  check("(F3) Z-suffixed strTimestamp: the final card is produced (dry preview)",
    r === "posted", "r=" + JSON.stringify(r) + " out=" + JSON.stringify(out).slice(0, 300));
  check("(F3) dry preview seals nothing", (await env.STATE.get("cxf:cafsc26")) === null,
    "qk=" + JSON.stringify(await env.STATE.get("cxf:cafsc26")));
  globalThis.fetch = realFetch;
}

// ---------- F4: cxFinalTick TSDB — a missing away score must never post a fabricated 0 ----------
{
  stubFetch();
  tsdbEvent = { idEvent: "2598880", strTimestamp: "2026-11-08T13:00:00", strEvent: "Mamelodi Sundowns vs USM Alger",
    strHomeTeam: "Mamelodi Sundowns", strAwayTeam: "USM Alger", intHomeScore: "1", intAwayScore: null,
    strHomeTeamBadge: "", strAwayTeamBadge: "", dateEvent: "2026-11-08", strTime: "13:00:00", strStatus: "FT" };
  const F = { id: "cafsc26", src: "tsdb", ev: "2598880", ar: "كأس السوبر الإفريقي", logo: "cafsc", win: [["2026-11-08", "2026-11-09"]], wiki: "2026 CAF Super Cup" };
  const env = fakeEnv();
  const out = [];
  const r = await cxFinalTick(env, F, Date.parse("2026-11-08T15:00:00Z"), true, out, true);
  check("(F4) missing away score: no card is produced (never guess the score)",
    r === "" && !out.some((e) => typeof e.message === "string" && e.message.includes("اتحاد العاصمة 0")),
    "r=" + JSON.stringify(r) + " out=" + JSON.stringify(out).slice(0, 300));
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
