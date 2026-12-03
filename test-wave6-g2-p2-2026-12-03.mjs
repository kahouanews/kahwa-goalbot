// Wave 6 P2 — G2: P2-1 OpenF1 float duration; P2-2 stale F1 round fallback;
// P2-3 FIFA fetch timeouts; P2-4 corrupt ranking:last; P2-5 tennis ESPN empty leg.
// Run against pristine main 6136a11c: the P2-1/2/4/5 checks FAIL, P2-3 FAILs.
import * as W from "./worker.js";
const { srcF1ParseOpenf1, f1Tick, fifaRankingFetchFifa, fifaRankingFetchWiki, rankingTick, rankingSeed, srcTennisDay } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => {
      const v = store.has(k) ? store.get(k) : null;
      return t === "json" && v != null ? JSON.parse(v) : v;
    },
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const realFetch = globalThis.fetch;
const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");

// ---------- G2 P2-1: OpenF1 race payload carries duration as a float ----------
{
  const qatar = [
    { position: 1, driver_number: 12, number_of_laps: 57, points: 25, dnf: false, dns: false, dsq: false, duration: 5038.209, gap_to_leader: 0 },
    { position: 2, driver_number: 63, number_of_laps: 57, points: 18, dnf: false, dns: false, dsq: false, duration: 5069.685, gap_to_leader: 31.476 },
    { position: 3, driver_number: 81, number_of_laps: 57, points: 15, dnf: false, dns: false, dsq: false, duration: 5071.226, gap_to_leader: 32.9 },
    { position: 4, driver_number: 3, number_of_laps: 57, points: 12, dnf: true, dns: false, dsq: false, duration: 5072.463, gap_to_leader: 34.1 },
  ];
  const out = srcF1ParseOpenf1(qatar);
  check("G2-P2-1 winner total time is 1:23:58.209 (not blank)", out[0] && out[0].time === "1:23:58.209", JSON.stringify(out[0]));
  check("G2-P2-1 P2 total time is 1:24:29.685", out[1] && out[1].time === "1:24:29.685", JSON.stringify(out[1]));
  check("G2-P2-1 P3 total time is 1:24:31.226", out[2] && out[2].time === "1:24:31.226", JSON.stringify(out[2]));
  check("G2-P2-1 DNF still labels DNF (not the duration)", out[3] && out[3].time === "DNF", JSON.stringify(out[3]));
  // Pin: the old array-of-laps shape still yields the best lap.
  const laps = [{ position: 1, driver_number: 44, dnf: false, dns: false, dsq: false, duration: [95.123, 93.456, 94.0] }];
  const outL = srcF1ParseOpenf1(laps);
  check("G2-P2-1 pin: array durations still take the best lap", outL[0] && outL[0].time === "1:33.456", JSON.stringify(outL[0]));
}

// ---------- G2 P2-2: fallback round is 23 (Abu Dhabi), not 22 (Qatar, run) ----------
{
  const seen = [];
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const env = makeEnv();
  const s = await f1Tick(env, {});
  check("G2-P2-2 f1Tick fallback round is 23", s.round === "23", JSON.stringify(s));
  check("G2-P2-2 Jolpica fetch asks for /2026/23/, never /2026/22/", seen.some((u) => u.includes("/2026/23/")) && !seen.some((u) => u.includes("/2026/22/")), JSON.stringify(seen));
  globalThis.fetch = realFetch;
}

// ---------- G2 P2-3: FIFA fetches carry a timeout (and the sched API carries headers) ----------
{
  const rows = Array.from({ length: 22 }, (_, i) => ({ TeamName: [{ Locale: "en-GB", Description: "Team" + (i + 1) }], Rank: i + 1, RankingMovement: 0, TotalPoints: 1500 - i }));
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), signal: init && init.signal ? "yes" : "no", headers: !!(init && init.headers) });
    if (String(url).includes("fifa-rankings/world-ranking/men") && !String(url).includes("_next/data")) {
      return { ok: true, text: async () => `<script id="__NEXT_DATA__" type="application/json">{"buildId":"b1"}</script>` };
    }
    if (String(url).includes("_next/data")) {
      return { ok: true, json: async () => ({ pageProps: { pageData: { ranking: { lastUpdateDate: "2026-11-26T00:00:00.000Z", nextUpdateDate: null, dates: [{ dates: [{ iso: "2026-11-26T00:00:00.000Z", id: "sid1" }] }] } } } }) };
    }
    return { ok: true, json: async () => ({ Results: rows }) };
  };
  const env = makeEnv();
  const d = await fifaRankingFetchFifa(env);
  check("G2-P2-3 FIFA page+data fetches carry a signal", seen.length >= 2 && seen.every((s) => s.signal === "yes"), JSON.stringify(seen));
  const sched = seen.find((s) => s.url.includes("rankingScheduleId"));
  check("G2-P2-3 FIFA sched-API fetch carries headers + signal", !!sched && sched.headers && sched.signal === "yes", JSON.stringify(sched));
  check("G2-P2-3 FIFA leg still parses (sanity)", !!d && d.updated && d.updated.iso === "2026-11-26", JSON.stringify(d && d.updated));
  globalThis.fetch = realFetch;
}
{
  const seen = [];
  const content = `data.updated = { day = 26, month = 'November', year = 2026 }\n` +
    Array.from({ length: 22 }, (_, i) => `{"Team${i + 1}", ${i + 1}, 0, ${1500 - i}}`).join(",\n");
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), signal: init && init.signal ? "yes" : "no" });
    return { ok: true, json: async () => ({ query: { pages: [{ revisions: [{ slots: { main: { content } } }] }] } }) };
  };
  const env = makeEnv();
  const w = await fifaRankingFetchWiki(env);
  check("G2-P2-3 wiki leg fetch carries a signal", seen.length > 0 && seen.every((s) => s.signal === "yes"), JSON.stringify(seen));
  check("G2-P2-3 wiki leg still parses (sanity)", !!w && !w.err && w.updated && w.updated.iso === "2026-11-26", JSON.stringify(w && w.updated));
  globalThis.fetch = realFetch;
}

// ---------- G2 P2-4: corrupt ranking:last reads as null, never throws ----------
{
  const env = makeEnv();
  await env.STATE.put("ranking:last", '{"a":');
  let seedRes = null, seedErr = null;
  globalThis.fetch = async () => ({ ok: true, text: async () => "", json: async () => ({}) });
  try { seedRes = await rankingSeed(env, false); } catch (e) { seedErr = e; }
  check("G2-P2-4 rankingSeed survives corrupt ranking:last", seedErr === null, String(seedErr && seedErr.message));
  check("G2-P2-4 rankingSeed returns a result object (not a throw)", seedRes !== null && typeof seedRes === "object", JSON.stringify(seedRes));
  globalThis.fetch = realFetch;
}
{
  const env = makeEnv({ ENABLED: "true" });
  await env.STATE.put("ranking:last", '{"a":');
  let tickRes = null, tickErr = null;
  const rows = Array.from({ length: 22 }, (_, i) => ({ TeamName: [{ Locale: "en-GB", Description: "Team" + (i + 1) }], Rank: i + 1, RankingMovement: 0, TotalPoints: 1500 - i }));
  globalThis.fetch = async (url) => {
    if (String(url).includes("fifa-rankings/world-ranking/men") && !String(url).includes("_next/data")) {
      return { ok: true, text: async () => `<script id="__NEXT_DATA__" type="application/json">{"buildId":"b1"}</script>` };
    }
    if (String(url).includes("_next/data")) {
      return { ok: true, json: async () => ({ pageProps: { pageData: { ranking: { lastUpdateDate: "2026-11-26T00:00:00.000Z", nextUpdateDate: null, dates: [{ dates: [{ iso: "2026-11-26T00:00:00.000Z", id: "sid1" }] }] } } } }) };
    }
    return { ok: true, json: async () => ({ Results: rows }) };
  };
  try { tickRes = await rankingTick(env, { dry: true }); } catch (e) { tickErr = e; }
  check("G2-P2-4 rankingTick survives corrupt ranking:last", tickErr === null, String(tickErr && tickErr.message));
  check("G2-P2-4 rankingTick returns a result object (not a throw)", tickRes !== null && typeof tickRes === "object", JSON.stringify(tickRes));
  globalThis.fetch = realFetch;
}

// ---------- G2 P2-5: terminal ESPN leg — empty parse is not success ----------
{
  globalThis.fetch = async (url) => {
    if (String(url).includes("livescore.com")) return { ok: true, json: async () => ({ Stages: [] }) };
    if (String(url).includes("365scores")) return { ok: true, json: async () => ({ games: [] }) };
    if (String(url).includes("espn.com")) return { ok: true, json: async () => ({ events: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const env = makeEnv();
  const r = await srcTennisDay(env, today);
  check("G2-P2-5 all-empty day: ok:false via none (not ok:true espn 0)", r.ok === false && r.via === "none" && r.matches.length === 0, JSON.stringify(r));
  globalThis.fetch = realFetch;
}
{
  globalThis.fetch = async (url) => {
    if (String(url).includes("livescore.com")) return { ok: true, json: async () => ({ Stages: [] }) };
    if (String(url).includes("365scores")) return { ok: true, json: async () => ({ games: [] }) };
    if (String(url).includes("espn.com")) {
      return { ok: true, json: async () => ({ events: [{ id: "e1", date: "2026-12-03T10:00:00Z", status: { type: { state: "pre" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Alcaraz" }, score: "0" }, { homeAway: "away", team: { displayName: "Sinner" }, score: "0" }] }] }] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const env = makeEnv();
  const r = await srcTennisDay(env, today);
  check("G2-P2-5 pin: ESPN with a real match still ok:true via espn", r.ok === true && r.via === "espn" && r.matches.length === 1, JSON.stringify(r));
  globalThis.fetch = realFetch;
}

console.log(`\nG2-P2: ${pass} pass / ${fail} fail`);
if (fail) process.exitCode = 1;
