// test-src-sports-tick-2026-11-28.mjs — new-sports dispatcher (activation chain PR, 28 Nov 2026).
// srcSportsTick runs the five fetch-only ticks (handball, tennis, boxing, UFC, F1)
// behind a 5-minute UTC gate, each isolated so one sport can never block the others.
// Wired into the per-minute chain after nbaGameTick (before feedSplitTick).
// Run: node test-src-sports-tick-2026-11-28.mjs (exit 1 on any FAIL)
import { readFileSync } from "node:fs";
import { srcSportsTick, subReset, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const FC_SCHEDULED = JSON.parse(readFileSync(new URL("./ufc_fightcenter_600062700.json", import.meta.url), "utf8"));

// ---------- mocked network ----------
// Modes: "ok" | "throw" per host family. Payloads are minimal-but-real shapes:
// handball 365Scores empty games, tennis LiveScore empty stages, boxing FightMag
// empty posts (falls to BoxingScene RSS -> Wikipedia), UFC real recorded
// fightcenter payload, F1 Jolpica empty races + empty standings (falls to ESPN
// empty scoreboard), OpenF1 sessions list without 11424 (no OpenF1 fetch).
let modes = { fm: "ok", s365: "ok", ls: "ok", espn: "ok", jolpica: "ok", openf1: "ok" };
let fetchCalls = [];
const RSS_EMPTY = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>BoxingScene</title><item><title>Kabayel-Hysa weigh-in results for title matchup</title><description>The two heavyweights hit the scales on Friday.</description><link>https://www.boxingscene.com/articles/kabayel-hysa-weigh-in-results</link><pubDate>Fri, 27 Nov 2026 18:00:00 GMT</pubDate></item></channel></rss>`;
const OPENF1_SESSIONS = [{ session_key: 9854, session_type: "Qualifying", session_name: "Qualifying", date_start: "2026-11-28T18:00:00+00:00", date_end: "2026-11-28T19:00:00+00:00", meeting_key: 1274, circuit_key: 150, circuit_short_name: "Lusail", country_code: "QAT", country_name: "Qatar", location: "Lusail", gmt_offset: "03:00:00", year: 2026, is_cancelled: false }];
const J = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
globalThis.fetch = async (url) => {
  const u = String(url);
  fetchCalls.push(u);
  if (u.includes("fightmag.com")) {
    if (modes.fm === "throw") throw new Error("network down");
    return J([]);
  }
  if (u.includes("boxingscene.com")) return J(RSS_EMPTY);
  if (u.includes("wikipedia.org")) return J("<html><body>Agit Kabayel is a German professional boxer.</body></html>");
  if (u.includes("365scores.com")) {
    if (modes.s365 === "throw") throw new Error("network down");
    return J({ lastUpdateId: 1, ttl: 300, competitions: [{ id: 542, name: "EHF Champions League" }], games: [] });
  }
  if (u.includes("livescore.com")) {
    if (modes.ls === "throw") throw new Error("network down");
    return J({ Stages: [] });
  }
  if (u.includes("site.api.espn.com")) {
    if (modes.espn === "throw") throw new Error("network down");
    if (u.includes("mma/ufc/scoreboard")) return J({ events: [{ id: "600062700", date: new Date(Date.now() + 86400000).toISOString(), name: "UFC Fight Night" }] }); // 2026-12-11 derivation
    if (u.includes("fightcenter")) return J(FC_SCHEDULED);
    return J({ events: [] }); // tennis + F1 ESPN scoreboards: empty
  }
  if (u.includes("api.jolpi.ca")) {
    if (modes.jolpica === "throw") throw new Error("network down");
    if (u.includes("driverStandings.json")) return J({ MRData: { StandingsTable: { StandingsLists: [] } } });
    return J({ MRData: { RaceTable: { Races: [] } } });
  }
  if (u.includes("openf1.org")) {
    if (u.includes("/v1/sessions")) return J(OPENF1_SESSIONS);
    return J({ detail: "No results found." }, 404);
  }
  if (u.includes("ihf.info")) return J("<html><body>International Handball Federation</body></html>");
  if (u.includes("thesportsdb.com")) return J({ events: [] });
  if (u.includes("sherdog.com")) return J("<table></table>");
  return J({}, 404);
};

function fakeEnv(extra = {}) {
  const store = new Map(Object.entries(extra));
  return {
    SRC_HANDBALL: "1", SRC_TENNIS: "1", SRC_BOXING: "1", SRC_UFC: "1", SRC_F1: "1", ...extra, _store: store,
    STATE: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const reset = () => { fetchCalls = []; modes = { fm: "ok", s365: "ok", ls: "ok", espn: "ok", jolpica: "ok", openf1: "ok" }; subReset(0); };
const ON_MIN = Date.UTC(2026, 10, 28, 18, 5, 0);   // UTC minute 05 -> gate open
const OFF_MIN = Date.UTC(2026, 10, 28, 18, 3, 0);  // UTC minute 03 -> gate closed
const HOSTS = ["365scores.com", "livescore.com", "fightmag.com", "site.api.espn.com", "api.jolpi.ca"];

// ---------- (1) off-minute gate: skipped, zero fetches ----------
{
  reset();
  const env = fakeEnv();
  const out = await srcSportsTick(env, { now: OFF_MIN });
  ok("1a off-minute -> skipped:true, reason off_minute, minute 3", out && out.skipped === true && out.reason === "off_minute" && out.minute === 3, JSON.stringify(out));
  ok("1b off-minute -> zero fetches", fetchCalls.length === 0, fetchCalls.join(","));
}

// ---------- (2) on-minute: all five ticks run, each host fetched ----------
{
  reset();
  const env = fakeEnv();
  const out = await srcSportsTick(env, { now: ON_MIN });
  ok("2a on-minute -> not skipped, minute 5", out && out.skipped === false && out.minute === 5, JSON.stringify(out));
  for (const name of ["handball", "tennis", "boxing", "ufc", "f1"]) {
    ok(`2b summary present: ${name}`, out && typeof out[name] === "object" && out[name] !== null, JSON.stringify(out[name]));
  }
  for (const h of HOSTS) {
    ok(`2c host fetched: ${h}`, fetchCalls.some((u) => u.includes(h)), fetchCalls.join(","));
  }
  ok("2d UFC tick parsed the recorded fightcenter payload (14 bouts)", out.ufc && out.ufc.event && Array.isArray(out.ufc.event.bouts) && out.ufc.event.bouts.length === 14, JSON.stringify(out.ufc && out.ufc.event && out.ufc.event.bouts && out.ufc.event.bouts.length));
  ok("2e boxing tick with empty FightMag posts -> ok:true via fightmag, 0 results", out.boxing && out.boxing.ok === true && out.boxing.via === "fightmag" && out.boxing.results.length === 0, JSON.stringify(out.boxing));
}

// ---------- (3) force:true overrides the gate ----------
{
  reset();
  const env = fakeEnv();
  const out = await srcSportsTick(env, { now: OFF_MIN, force: true });
  ok("3a force:true at off-minute -> runs all five", out && out.skipped === false && out.handball && out.tennis && out.boxing && out.ufc && out.f1, JSON.stringify(out));
}

// ---------- (4) one leg throws: others still run, dispatcher never throws ----------
{
  reset(); modes.fm = "throw";
  const env = fakeEnv();
  let threw = false, out = null;
  try { out = await srcSportsTick(env, { now: ON_MIN }); } catch { threw = true; }
  ok("4a one leg throws -> dispatcher never throws", threw === false, "");
  ok("4b one leg throws -> boxing fails over to boxingscene, ok:true", out && out.boxing && out.boxing.ok === true && out.boxing.via === "boxingscene", JSON.stringify(out && out.boxing));
  ok("4c one leg throws -> other four summaries still present", out && out.handball && out.tennis && out.ufc && out.f1, JSON.stringify(out));
  ok("4d one leg throws -> fightmag was attempted (failover ran)", fetchCalls.some((u) => u.includes("fightmag.com")), fetchCalls.join(","));
}

// ---------- (5) all legs throw: five summaries, never throws ----------
{
  reset(); modes = { fm: "throw", s365: "throw", ls: "throw", espn: "throw", jolpica: "throw", openf1: "throw" };
  const env = fakeEnv();
  let threw = false, out = null;
  try { out = await srcSportsTick(env, { now: ON_MIN }); } catch { threw = true; }
  ok("5a all legs throw -> dispatcher never throws", threw === false, "");
  ok("5b all legs throw -> five summaries present", out && out.handball && out.tennis && out.boxing && out.ufc && out.f1, JSON.stringify(out));
}

// ---------- (6) one sport flag OFF: that sport off, others run ----------
{
  reset();
  const env = fakeEnv({ SRC_BOXING: "0" });
  const out = await srcSportsTick(env, { now: ON_MIN });
  ok("6a SRC_BOXING 0 -> boxing via off", out && out.boxing && out.boxing.via === "off", JSON.stringify(out && out.boxing));
  ok("6b SRC_BOXING 0 -> zero fightmag fetches", !fetchCalls.some((u) => u.includes("fightmag.com")), fetchCalls.join(","));
  ok("6c SRC_BOXING 0 -> other four still run", out && out.handball && out.tennis && out.ufc && out.f1, JSON.stringify(out));
}

// ---------- (7) guard lines: one per tick ----------
{
  reset();
  const env = fakeEnv();
  await srcSportsTick(env, { now: ON_MIN });
  await guardFlush(env);
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  for (const tag of ["src_hb_tick", "src_tn_tick", "src_bx_tick", "src_ufc_tick", "src_f1_tick"]) {
    ok(`7 guard line present: ${tag}`, log.some((l) => l.what === tag), JSON.stringify(log.map((l) => l.what)));
  }
}

console.log(`\nsrc-sports-tick: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
