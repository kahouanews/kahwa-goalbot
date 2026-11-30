// PR #9 (cards radical fix, 2026-11-28): assetWarm — prewarm crest resolution
// into KV at lineup time (quiet tick) so the busy KO tick reads both crests
// with ZERO fetches (crestFor KV-first, crest:src:<teamKey> = {u, src, t},
// 7-day TTL). A warmed NEGATIVE (u "") skips the ESPN lists and goes straight
// to FotMob; a FotMob hit on the negative path self-heals the record.
// Drives crestWarm/crestFor directly (stubbed ESPN/FotMob) + lineupRun
// end-to-end (the 28 Nov Zamalek vs Club Africain fixture, PR #7 pattern).
// Run: node test-crest-warm-2026-11-28.mjs
import { crestFor, crestWarm, guardFlush, lineupRun, teamKey } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;

const HOME = "Zamalek SC", AWAY = "Club Africain";
const FM_ID = 6530902, ESPN_ID = "401932182";
const FM_HOME = 80591, FM_AWAY = 102102;
const xiNames = (prefix) => Array.from({ length: 11 }, (_, i) => `${prefix} Player ${i + 1}`);
const starters = (prefix) => xiNames(prefix).map((n, i) => ({ name: n, shirtNumber: i + 1, usualPlayingPositionId: [1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4][i] }));
const rostersFor = () => ({ rosters: [
  { team: { displayName: HOME }, homeAway: "home", formation: "4-2-3-1", roster: xiNames("Zamalek").map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } }, jersey: i + 1, starter: true })) },
  { team: { displayName: AWAY }, homeAway: "away", formation: "4-4-2", roster: xiNames("Africain").map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "FW", "FW"][i] } }, jersey: i + 1, starter: true })) },
] });

// fetch stub: scen = { fmBundle: [{name,id}...], espnLogos: {teamName: url} (esp.1 only), mode }
let scen = { fmBundle: [], espnLogos: {}, mode: "good" };
let fetchCalls = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  fetchCalls.push(u);
  if (scen.mode === "throw") throw new Error("fetch must not run after warming");
  if (u.includes("api.cloudinary.com")) return { ok: true, status: 200, json: async () => ({ public_id: "kahwa_br/lineup_test" }) };
  if (u.includes("res.cloudinary.com")) return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]), { status: 200, headers: { "content-type": "image/png" } });
  if (u.includes("fotmob.com/api/data/matches")) {
    const koMs = Date.now() + 30 * 60000;
    const matches = (scen.fmBundle || []).length ? [{ id: FM_ID, home: { name: HOME, id: FM_HOME }, away: { name: AWAY, id: FM_AWAY }, status: { utcTime: new Date(koMs).toISOString(), started: false, ongoing: false, finished: false } }] : [];
    const leagues = [{ name: "CAF Champions League", ccode: "INT", primaryId: 12, matches }];
    if ((scen.extraBundle || []).length) leagues.push({ name: "Test League", ccode: "TST", primaryId: 99, matches: scen.extraBundle.map((t) => ({ id: t.id, home: { name: t.name, id: t.id }, away: { name: "Other FC", id: 900099 }, status: { utcTime: new Date(koMs).toISOString(), started: false, ongoing: false, finished: false } })) });
    return { ok: true, status: 200, json: async () => ({ leagues }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (String(FM_ID) !== String(id)) return { ok: false, status: 404, json: async () => ({}) };
    const side = (name, formation, prefix) => ({ name, formation, coach: { name: prefix + " Coach" }, starters: starters(prefix), unavailable: [] });
    return { ok: true, status: 200, json: async () => ({ general: { matchRound: "Group Stage", leagueRoundName: "Group Stage", leagueName: "CAF Champions League" }, header: { teams: [{ name: HOME, score: 0 }, { name: AWAY, score: 0 }], status: { started: false, finished: false } }, content: { lineup: { lineupType: "standard", homeTeam: side(HOME, "4-2-3-1", "Zamalek"), awayTeam: side(AWAY, "4-4-2", "Africain") } } }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/teams")) {
    const lg = u.match(/soccer\/([^/]+)\/teams/)?.[1] || "";
    if (lg === "esp.1") {
      const team = (displayName, logo) => ({ team: { displayName, shortDisplayName: displayName, name: displayName, logos: logo ? [{ href: logo }] : [] } });
      return { ok: true, status: 200, json: async () => ({ sports: [{ leagues: [{ teams: [team("Real Madrid", scen.espnLogos["Real Madrid"]), team("FC Barcelona", scen.espnLogos["FC Barcelona"])] }] }] }) };
    }
    return { ok: true, status: 200, json: async () => ({ sports: [{ leagues: [{ teams: [] }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg === "caf.champions") return { ok: true, status: 200, json: async () => ({ events: [{ id: ESPN_ID, date: new Date(Date.now() + 30 * 60000).toISOString(), status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: HOME } }, { homeAway: "away", team: { displayName: AWAY } }] }] }] }) };
    if (lg === "esp.1") {
      const ev = (id, h, a) => ({ id, date: new Date(Date.now() + 30 * 60000).toISOString(), status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: h, logo: scen.espnLogos[h] || "" } }, { homeAway: "away", team: { displayName: a, logo: scen.espnLogos[a] || "" } }] }] });
      return { ok: true, status: 200, json: async () => ({ events: [ev("401234567", "Real Madrid", "FC Barcelona")] }) };
    }
    return { ok: true, status: 200, json: async () => ({ events: [] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) return { ok: true, status: 200, json: async () => rostersFor() };
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

function fakeEnv(store = new Map()) {
  return {
    ENABLED: "true", // B1 (2026-11-30): send2/table2Tick gate STRICT — live publishes need ENABLED==="true"
    _store: store,
    STATE: {
      get: async (k, fmt) => { if (!store.has(k)) return null; const v = store.get(k); if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } } return v; },
      put: async (k, v) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const crestKey = (name) => "crest:src:" + teamKey(name).k;
const crestRec = async (env, name) => { const v = await env.STATE.get(crestKey(name)); return v ? JSON.parse(v) : null; };

// 1. FotMob path: ESPN has no CAF logos (real 28 Nov data) — both resolve via FotMob
{
  const store = new Map();
  const env = fakeEnv(store);
  scen = { fmBundle: [{ name: HOME, id: FM_HOME }, { name: AWAY, id: FM_AWAY }], espnLogos: {}, mode: "good" };
  fetchCalls = [];
  const out = await crestWarm(env, HOME, AWAY);
  check("warm/fotmob: both crests resolved", !!out.h && !!out.a && out.h.u.includes("80591") && out.a.u.includes("102102"), JSON.stringify(out));
  check("warm/fotmob: src fotmob both sides", out.h.src === "fotmob" && out.a.src === "fotmob", JSON.stringify({ h: out.h.src, a: out.a.src }));
  const rh = await crestRec(env, HOME), ra = await crestRec(env, AWAY);
  check("warm/fotmob: KV records written", !!rh && !!ra && rh.u.includes("80591") && ra.u.includes("102102"), JSON.stringify({ rh, ra }));
  check("warm/fotmob: KV records carry src fotmob", rh.src === "fotmob" && ra.src === "fotmob", JSON.stringify({ rh: rh.src, ra: ra.src }));
  // guard line flushed to KV guard:log (no D1 binding in the test env)
  await guardFlush(env);
  const gl = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  check("warm/fotmob: crest_warm guard line logged", gl.some((l) => l.what === "crest_warm" && String(l.text || "").includes("Zamalek SC")), JSON.stringify(gl.map((l) => l.what).slice(0, 5)));
}
// 2. KV-first: fresh env, fetch THROWING — both crests return from KV, src "kv"
{
  const store = new Map();
  const env1 = fakeEnv(store);
  scen = { fmBundle: [{ name: HOME, id: FM_HOME }, { name: AWAY, id: FM_AWAY }], espnLogos: {}, mode: "good" };
  await crestWarm(env1, HOME, AWAY);
  const env2 = fakeEnv(store);
  scen = { fmBundle: [], espnLogos: {}, mode: "throw" };
  fetchCalls = [];
  const h = await crestFor(env2, HOME);
  const a = await crestFor(env2, AWAY);
  check("kv-first: home returns from KV with src kv (0 fetches)", !!h && h.src === "kv" && h.u.includes("80591") && fetchCalls.length === 0, JSON.stringify({ h, n: fetchCalls.length }));
  check("kv-first: away returns from KV with src kv", !!a && a.src === "kv" && a.u.includes("102102"), JSON.stringify(a));
}
// 3. ESPN path: Real Madrid vs Barcelona resolve from the esp.1 scoreboard
{
  const store = new Map();
  const env = fakeEnv(store);
  scen = { fmBundle: [], espnLogos: { "Real Madrid": "https://a.espncdn.com/i/teamlogos/soccer/500/86.png", "FC Barcelona": "https://a.espncdn.com/i/teamlogos/soccer/500/83.png" }, mode: "good" };
  const out = await crestWarm(env, "Real Madrid", "FC Barcelona");
  check("warm/espn: both crests resolved from ESPN", !!out.h && !!out.a && out.h.u.includes("86.png") && out.a.u.includes("83.png"), JSON.stringify(out));
  check("warm/espn: src espn both sides", out.h.src === "espn" && out.a.src === "espn", JSON.stringify({ h: out.h.src, a: out.a.src }));
  const rh = await crestRec(env, "Real Madrid");
  check("warm/espn: KV record carries src espn", !!rh && rh.src === "espn" && rh.u.includes("86.png"), JSON.stringify(rh));
}
// 4. Negative: a team resolving nowhere records u "" / src "none"; the
//    negative path skips ESPN entirely (0 ESPN fetches) and self-heals
//    when FotMob later carries the badge. ("Newcastle" is the vehicle:
//    no seed/alias exists for it, and the bundle scan's whole-word prefix
//    rule matches it to "Newcastle United" only when that team is present.
//    Wiliete itself now resolves via the PR #1 seed, so it can no longer
//    go negative — the mechanism is what is tested here.)
{
  const store = new Map();
  const env = fakeEnv(store);
  scen = { fmBundle: [], extraBundle: [], espnLogos: {}, mode: "good" };
  const out = await crestWarm(env, "Newcastle", "Nonexistent FC");
  check("warm/negative: both sides null", out.h === null && out.a === null, JSON.stringify(out));
  const rw = await crestRec(env, "Newcastle");
  check("warm/negative: KV record u empty + src none", !!rw && rw.u === "" && rw.src === "none", JSON.stringify(rw));
  // negative path: fresh env, ESPN stub counting — must make ZERO ESPN fetches
  const env2 = fakeEnv(store);
  scen = { fmBundle: [], extraBundle: [], espnLogos: {}, mode: "good" };
  fetchCalls = [];
  const w2 = await crestFor(env2, "Newcastle");
  check("warm/negative: still null with FotMob empty", w2 === null, JSON.stringify(w2));
  check("warm/negative: zero ESPN fetches on the negative path", !fetchCalls.some((u) => u.includes("site.api.espn.com")), JSON.stringify(fetchCalls.filter((u) => u.includes("espn"))));
  // self-heal: FotMob bundle now carries Newcastle United (id 900001).
  // NOTE: a FRESH env — the day-bundle memo lives per-invocation on env,
  // so env2 still holds the empty bundle from the check above (same trap
  // as the PR #3 test-harness bug); the KV record is in the shared store.
  const env3 = fakeEnv(store);
  scen = { fmBundle: [], extraBundle: [{ name: "Newcastle United", id: 900001 }], espnLogos: {}, mode: "good" };
  fetchCalls = [];
  const w3 = await crestFor(env3, "Newcastle");
  check("warm/negative: self-heals via FotMob once the badge exists", !!w3 && w3.u.includes("900001") && w3.src === "fotmob", JSON.stringify(w3));
  const rw3 = await crestRec(env3, "Newcastle");
  check("warm/negative: KV record rewritten positive", !!rw3 && rw3.u.includes("900001") && rw3.src === "fotmob", JSON.stringify(rw3));
}
// 5. lineupRun integration: the quiet lineup tick warms both crests into KV
{
  const store = new Map();
  const env = fakeEnv(store);
  scen = { fmBundle: [{ name: HOME, id: FM_HOME }, { name: AWAY, id: FM_AWAY }], espnLogos: {}, mode: "good" };
  const out = await lineupRun(env, false);
  const post = out.find((x) => x.kind === "lineup");
  check("lineupRun: lineup posted WITH image", !!post && typeof post.image === "string" && post.image.includes("cloudinary"), JSON.stringify(post && { image: String(post.image).slice(0, 80) }));
  const rh = await crestRec(env, HOME), ra = await crestRec(env, AWAY);
  check("lineupRun: crest:src records warmed for both teams", !!rh && !!ra && rh.u.includes("80591") && ra.u.includes("102102"), JSON.stringify({ rh, ra }));
}

globalThis.fetch = realFetch;
console.log(`\ncrest-warm-2026-11-28: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
