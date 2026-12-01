// test-reslice-w21-wg42-f01-2026-12-01.mjs — wg42-F01: a stale-data tick
// permanently suppressed a qualification card: cxGroupTick wrote
// st.q[id] = "old" on a stale tick, and st.q is never cleared, so the card
// was lost for 400 days even on later fresh ticks. Patched: a stale tick
// skips the team WITHOUT persisting anything, so the first later fresh
// tick re-evaluates and posts the card.
// TRIO CALL (undecided, in the PR body too): this posts the qual card
// LATE. If the trio rules qual cards must never post late, revert and
// keep "old" permanent.
// Tick 1 (stale, ko+50h) + tick 2 (fresh, ko+3h) FAIL on pristine
// (tick 2 posts nothing — st.q still {"1":"old","2":"old"}), PASS patched.
// The pin (a non-Arab team still gets permanent "skip" on a fresh tick)
// passes on both.
// Run: node test-reslice-w21-wg42-f01-2026-12-01.mjs (exit 1 on any FAIL)
import { cxGroupTick } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
function fakeEnv(seeds = {}, extra = {}) {
  const m = new Map(Object.entries(seeds));
  return { ...extra, STATE: { get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } } };
}
const entry = (id, en, rank, P, W, D, L, PTS) => ({ team: { id, displayName: en, logos: [{ href: "" }] },
  stats: [{ name: "rank", value: rank }, { name: "gamesPlayed", value: P }, { name: "wins", value: W }, { name: "ties", value: D },
    { name: "losses", value: L }, { name: "pointsFor", value: 10 }, { name: "pointsAgainst", value: 8 },
    { name: "pointDifferential", value: 2 }, { name: "points", value: PTS }],
  note: { description: "" } });
const group = (rows) => ({ children: [{ name: "Group A", standings: { entries: rows } }], seasons: [{ year: 2026 }] });
const ALG = group([
  entry("1", "Algeria", 1, 6, 6, 0, 0, 18), entry("2", "Egypt", 2, 6, 3, 0, 3, 9),
  entry("3", "Morocco", 3, 6, 2, 0, 4, 6), entry("4", "Tunisia", 4, 6, 1, 0, 5, 3)]);
const NGA = group([
  entry("11", "Nigeria", 1, 6, 6, 0, 0, 18), entry("12", "Ghana", 2, 6, 3, 0, 3, 9),
  entry("13", "Senegal", 3, 6, 2, 0, 4, 6), entry("14", "Mali", 4, 6, 1, 0, 5, 3)]);
const KO = Date.parse("2026-12-03T19:00:00Z");
const NOW_STALE = KO + 50 * 3600000; // ko+50h: stale (48h window)
const NOW_FRESH = KO + 3 * 3600000;  // ko+3h: fresh, past the 118min gate
const EV = [{ id: "e1", ko: KO, st: "post", done: true, name: "STATUS_FULL_TIME", teams: [], home: "Algeria", away: "Egypt" }];
function stubFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/cxg_test" });
    if (u.includes("example.com/make2")) return new Response("ok", { status: 200 });
    if (u.includes("caf.nations_qual/standings")) return jsonResp(ALG);
    if (u.includes("caf.nations/standings")) return jsonResp(NGA);
    return new Response("{}", { status: 404 });
  };
}
const C = { id: "w42test", lg: "caf.nations_qual", ar: "تصفيات كأس أمم إفريقيا 2027", logo: "afcon", qualTo: "نهائيات كأس أمم إفريقيا 2027", spots: 2, rr: 1 };

// Tick 1 (stale) then tick 2 (fresh), same env (state persists across ticks)
{
  stubFetch();
  const seeds = {};
  for (const d of ["20261205", "20261204", "20261203", "20261202"]) seeds["t2sb:caf.nations_qual:" + d] = JSON.stringify(EV);
  const env = fakeEnv(seeds, { ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out1 = [];
  const r1 = await cxGroupTick(env, C, NOW_STALE, false, out1, true);
  check("(tick1 stale) returns '' (no post)", r1 === "", "r1=" + JSON.stringify(r1) + " out1=" + JSON.stringify(out1).slice(0, 300));
  const st1 = JSON.parse((await env.STATE.get("cxg:w42test")) || "{}");
  check("(tick1 stale) does NOT persist 'old' for Algeria/Egypt", !st1.q || (!st1.q["1"] && !st1.q["2"]), "st.q=" + JSON.stringify(st1.q));
  const out2 = [];
  const r2 = await cxGroupTick(env, C, NOW_FRESH, false, out2, true);
  check("(tick2 fresh) posts the qualification card (Algeria)", r2 === "posted", "r2=" + JSON.stringify(r2) + " out2=" + JSON.stringify(out2).slice(0, 300));
  const st2 = JSON.parse((await env.STATE.get("cxg:w42test")) || "{}");
  check("(tick2 fresh) seals st.q['1'] = '1' after the confirmed publish", st2.q && st2.q["1"] === "1", "st.q=" + JSON.stringify(st2.q));
  globalThis.fetch = realFetch;
}
// Pin: a non-Arab team (Nigeria) still gets permanent "skip" on a fresh tick (chunk baseline pre-seeded so the qual loop is reached)
{
  stubFetch();
  const seeds = { "cxg:w42pin": JSON.stringify({ k: { A: 6 }, q: {} }) };
  for (const d of ["20261203", "20261202"]) seeds["t2sb:caf.nations:" + d] = JSON.stringify(EV);
  const env = fakeEnv(seeds, { ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const C2 = { id: "w42pin", lg: "caf.nations", ar: "تصفيات كأس أمم إفريقيا 2027", logo: "afcon", qualTo: "نهائيات كأس أمم إفريقيا 2027", spots: 2, rr: 1 };
  const out = [];
  const r = await cxGroupTick(env, C2, NOW_FRESH, false, out, true);
  const st = JSON.parse((await env.STATE.get("cxg:w42pin")) || "{}");
  check("(pin) fresh tick: unwanted team gets permanent 'skip'", st.q && st.q["11"] === "skip", "r=" + JSON.stringify(r) + " st.q=" + JSON.stringify(st.q));
  check("(pin) fresh tick: no card is posted for the unwanted team", r === "", "r=" + JSON.stringify(r));
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
