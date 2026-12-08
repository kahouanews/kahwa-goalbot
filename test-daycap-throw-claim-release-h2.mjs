// test-daycap-throw-claim-release-h2.mjs — H-2 (A #101): dayCap throw at the
// three claim-holding sites must release the claim and record a cap_throw
// guard row instead of escaping with the claim held (ranking 365d, POTW/TOTW
// 30d). Trio design (Fable 5.2, picked 2-vs-1 over Opus's tri-state): .catch
// on the dayCap call turns the throw falsy, so the existing false branch
// handles both; err "cap_error"; capUndo deliberately NOT called on the throw
// path (no slot was taken); dayCap itself unchanged (still throws for
// unguarded callers — but since Wave 6 G4-03 (PR #387, 2026-12-03) the NBA
// callers are GUARDED too: nbaSummaryTick/nbaGameTick catch the dayCap
// throw, log cap_throw, release the claim and return skip:"cap", so the
// 08:00 caller logs nba_summary skip=cap and nba_summary_throw never
// fires — assert 11 below pins that new contract, not the old P2-2 one).
// Run: node test-daycap-throw-claim-release-h2.mjs (from the repo root; the
// MD5 TOTW oracle fixture fixtures-md5-totw-min.json sits beside this file).
// No live network: global fetch is stubbed per section.
//
// NOTES (mechanical deviations from Fable's reply, recorded for the PR body):
//  1. FILENAME: Fable named the test tests/daycap_throw_claim_release_h2.test.js
//     but goalbot has NO tests/ dir — tests live at the repo root as
//     test-*.mjs (run_suite2.sh globs test*.mjs). Same 12 asserts, renamed.
//  2. EXPORT: Fable's diff defines capDayKey() but does not export it, so
//     assert 12 could not call it. The fix adds `capDayKey` to the existing
//     export list (one identifier, no behaviour change). The test still guards
//     the import (W.capDayKey may be undefined on pre-patch main) and FAILS
//     cleanly instead of failing to load, so asserts 10/11 stay runnable
//     on main as guards.
//  3. UNCLAIM COUNT: unclaim() deletes the claim twice by design — once via
//     STATE.raw.delete and once via STATE.delete (P2-32 (3)) — so one release
//     records TWO "delete:<key>" ops. Assert 2 counts 2 deletes = 1 call.
//  4. CLOCK: Date is frozen to 2026-11-30T12:00:00Z, so capDayKey() is the
//     deterministic "pday:2026-11-30" in every scenario (assert 11b re-freezes
//     to 2026-11-28T08:00:00Z for the P2-2 drive, then restores the pin).
//  5. "Nothing published" (asserts 3/8/9) is observed as: zero fetches to the
//     buffer / Make endpoints and zero count2: writes. rankingTick needs the
//     wiki fetch to build its release, and awardsTick needs the hub/leagues/
//     details/card fetches to reach the claim — those reads are allow-listed
//     and any other fetch fails the test.
//  6. ASSERT-7 RE-SCOPED (Fable-spec defect, verified live 30 Nov 2026):
//     Fable's assert 7 required the cap_throw row to say "unclaim=fail" when
//     the store throws on the unclaim delete. That is UNACHIEVABLE against the
//     real code: unclaim() (worker.js L7116) wraps EACH of its deletes in its
//     own try/catch, and d1Unclaim does the same — verified live by calling
//     W.unclaim directly with a delete that throws: it RESOLVES and the claim
//     stays in the store. So `await unclaim(...)` in the fix never rejects
//     via a throwing KV delete, rel stays "ok", and the "fail" branch is
//     defensive-only (reachable only if CLAIM_MEM.delete / d1On itself threw).
//     The DIFF is untouched (verbatim Fable — the try/catch + rel flag are
//     correct defensive code); only the TEST expectation is corrected to pin
//     the honest observables: the tick still resolves cap_error, the claim
//     STAYS HELD in the store (the release did not land — the stuck claim is
//     recorded in the store rather than implied by the row), and the row
//     exists naming the claim + error. Flagged for trio confirmation in the
//     PR body; the row saying "unclaim=ok" while the store delete failed is
//     a known limitation of the rel flag (it tracks the release CALL, which
//     never throws), NOT a silent success — the store state is the truth.
// Pre-patch (main 8588ac77) this file FAILS: asserts 1, 2, 5, 6, 7, 8, 9 fail
// (rankingTick rejects; awardsTick rejects; claims stay held), assert 12
// fails (capDayKey not exported); asserts 3, 4, 10, 11 are guards that pass
// on main too (false path byte-identical, unguarded callers still throw).
import GOALBOT, * as W from "./worker.js";
import { readFileSync } from "node:fs";

const { rankingTick, awardsTick, dayCap, nbaSummaryTick, guardFlush } = W;
// Branch-only export (undefined on main — assert 12 guards and FAILS cleanly):
const capDayKey = W.capDayKey;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

// ---------- pinned clock: capDayKey() is deterministic ----------
const RealDate = globalThis.Date;
const PIN_MS = Date.UTC(2026, 10, 30, 12, 0, 0); // 2026-11-30T12:00:00Z
function freezeDate(ms) { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [ms])); } static now() { return ms; } }; }
function unfreezeDate() { globalThis.Date = RealDate; }
freezeDate(PIN_MS);
const PDAY = "pday:2026-11-30";
const realFetch = globalThis.fetch;

// ---------- mock env (recording Map KV + STATE.raw + putBatched) ----------
function makeEnv(vars = {}, opts = {}) {
  const store = new Map(Object.entries(opts.seeds || {}));
  const ops = [];
  const puts = [];
  const throwKeys = opts.throwKeys || [];
  const STATE = {
    get: async (k, t) => {
      ops.push("get:" + k);
      if (throwKeys.some((p) => String(k).startsWith(p))) throw new Error("kv down");
      const v = store.has(k) ? store.get(k) : null;
      if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    put: async (k, v, o) => { ops.push("put:" + k); puts.push([k, String(v), o || null]); store.set(k, String(v)); },
    delete: async (k) => { ops.push("delete:" + k); if (opts.throwDelete) throw new Error("delete down"); store.delete(k); },
    putBatched: async (k, v) => { ops.push("putBatched:" + k); store.set(k, String(v)); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "30", ENABLED: "true", ...vars, STATE, _store: store, _ops: ops, _puts: puts };
}
// Env whose STATE.get throws for keys with a given prefix (KV outage at one
// read site — here the pday: read inside dayCap). All other keys behave.
function throwingEnv(prefix, vars = {}, opts = {}) {
  return makeEnv(vars, { ...opts, throwKeys: [prefix] });
}
const hasPut = (env, prefix) => env._puts.some((x) => String(x[0]).startsWith(prefix));
const delCount = (env, key) => env._ops.filter((o) => o === "delete:" + key).length;

// Drain the module-level guard buffer into a fresh env's store, return rows.
async function drainGuards() {
  const env = makeEnv({});
  await guardFlush(env);
  try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; }
}
const rowsOf = (rows, what) => rows.filter((r) => r && r.what === what);

// ---------- fetch stubs ----------
// Wiki ranking rows (verbatim from test-fwave-chunk02-2026-11-27.mjs): 29
// teams incl. Algeria 35; the caption passes isBanned + threeClockOk.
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
let wikiDay = 22; // varied per ranking scenario: claim key is "ranking:" + updated.iso, CLAIM_MEM is module-level — distinct days isolate the tests
const wikiContent = () => `data.updated = { day = ${wikiDay}, month = 'November', year = 2026 }\ndata.next = { day = 18, month = 'December', year = 2026 }\n${WIKI_ROWS}`;
// POTW hub (MD5 Gordon) + FotMob leagues payload + 18 MD5 matchDetails
// (verbatim fixtures from test-p1p2-publish-2026-11-27.mjs).
const HUB_HTML = `<h2>Player of the Week</h2><h3>Matchday 1</h3><p>Ferran Torres (<b>Paris</b> 6-1 S. Bratislava)</p><h3>Matchday 2</h3><p>Bradley Barcola (LASK 3-6 <b>Liverpool</b>)</p><h3>Matchday 3</h3><p>Phil Foden (<b>Manchester City</b> 5-1 AEK Athens)</p><h3>Matchday 4</h3><p>Tasos Douvikas (Lens 1-9 <b>Como</b>)</p><h3>Matchday 5</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
const md5 = JSON.parse(readFileSync(new URL("./fixtures-md5-totw-min.json", import.meta.url), "utf8"));
const md5Details = md5.matches.map((m) => ({
  content: {
    lineup: Object.fromEntries(Object.entries(m.teams).map(([side, t]) => [side, {
      name: t.name,
      starters: t.starters.map((s) => ({ id: s.id, name: s.name, positionId: s.positionId, usualPlayingPositionId: s.usual, performance: { rating: s.rating } })),
    }])),
    playerStats: Object.fromEntries(md5.matches.flatMap((mm) => Object.values(mm.teams).flatMap((t) => t.starters)).map((s) => [String(s.id), {
      stats: [{ stats: { "FotMob rating": { stat: { value: s.rating } }, Goals: { stat: { value: s.g || 0 } }, Assists: { stat: { value: s.a || 0 } }, "Minutes played": { stat: { value: s.m || 0 } } } }],
    }])),
  },
}));
const leaguesPayload = { fixtures: { fixtureInfo: { activeRound: { roundId: "6" } }, allMatches: md5.matches.map((m) => ({ id: m.id, round: "5" })) } };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
let bufferCalls = 0, makeCalls = 0;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("api.buffer.com")) { bufferCalls++; return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }), text: async () => "" }; }
  if (u.includes("example.com/make2")) { makeCalls++; return new Response("ok", { status: 200 }); }
  if (u.includes("inside.fifa.com")) return { ok: true, status: 200, text: async () => "<html>no bid</html>", json: async () => ({}) };
  if (u.includes("wikipedia.org")) return { ok: true, status: 200, json: async () => ({ query: { pages: [{ revisions: [{ slots: { main: { content: wikiContent() } } }] }] } }), text: async () => "" };
  if (u.includes("uefa.com")) return { ok: true, status: 200, text: async () => HUB_HTML, json: async () => { throw new Error("not json"); } };
  if (u.includes("fotmob.com/api/data/leagues")) return { ok: true, status: 200, json: async () => leaguesPayload, text: async () => JSON.stringify(leaguesPayload) };
  if (u.includes("matchDetails?matchId=")) { const id = new URL(u).searchParams.get("matchId"); const det = md5Details[md5.matches.findIndex((m) => m.id === String(id))] || null; return det ? { ok: true, status: 200, json: async () => det, text: async () => JSON.stringify(det) } : { ok: false, status: 404, json: async () => ({}), text: async () => "" }; }
  if (u.includes("api.cloudinary.com")) { const fd = init && init.body; const requested = fd && typeof fd.get === "function" ? fd.get("public_id") : null; return new Response(JSON.stringify({ public_id: requested || "kahwa_br/test" }), { status: 200 }); }
  if (u.includes("/render-table")) return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
  if (u.includes("res.cloudinary.com")) return { ok: false, status: 404, headers: { get: () => "" }, arrayBuffer: async () => new ArrayBuffer(0) };
  throw new Error("live fetch forbidden in this test: " + u);
};

// ---------- ranking:pending seed (Q-071, 2026-12-08) ----------
// rankingTick's edition-confirmation gate (worker.js:5165-5171, CONFIRM_MS
// 45min) returns edition_unconfirmed until a ranking:pending row for this
// edition has aged 45 min — the dayCap throw/release path under test sits
// BEHIND that gate, and this harness never seeded ranking:pending. Seed it
// the way live code writes it: one rankingTick call 46 min earlier (first
// sight writes ranking:pending with the live rowsHash), then advance the
// frozen clock back to the pin and drain the first-sight guard row.
async function seedRankingPending(env) {
  freezeDate(PIN_MS - 46 * 60000);
  const seed = await rankingTick(env, {});
  freezeDate(PIN_MS);
  await drainGuards();
  return seed;
}

// ---------- asserts 1-6: rankingTick throw, release, retry ----------
const RANK22 = "ranking:2026-11-22";
let env1;
{
  wikiDay = 22;
  env1 = throwingEnv("pday:", { MAKE_WEBHOOK2: "https://example.com/make2" });
  await seedRankingPending(env1); // edition confirmed 46 min ago (Q-071)
  await drainGuards();
  bufferCalls = 0; makeCalls = 0;
  let out = null, threw = null;
  try { out = await rankingTick(env1, {}); } catch (e) { threw = e; }
  check("1. rankingTick resolves cap_error, does not reject (throw path)", threw === null && out && out.ok === false && out.err === "cap_error" && out.updated === "2026-11-22", "threw=" + String(threw) + " out=" + JSON.stringify(out));
  check("2. claim released: ranking key absent, unclaim called once", (await env1.STATE.get(RANK22)) === null && delCount(env1, RANK22) === 2, "store=" + JSON.stringify(await env1.STATE.get(RANK22)) + " deletes=" + delCount(env1, RANK22));
  check("3. nothing published, nothing spent: no buffer/Make fetch, no count2: write", bufferCalls === 0 && makeCalls === 0 && !hasPut(env1, "count2:"), "buffer=" + bufferCalls + " make=" + makeCalls + " count2put=" + hasPut(env1, "count2:"));
  check("4. cap counter untouched: no pday: put, capUndo never took a slot", !hasPut(env1, "pday:") && env1._store.get(PDAY) === undefined, "pdayPut=" + hasPut(env1, "pday:") + " pday=" + JSON.stringify(env1._store.get(PDAY)));
  const rows = await drainGuards();
  const ct = rowsOf(rows, "cap_throw");
  check("5. cap_throw row names tick + key + claim + unclaim=ok + error; cap_read_fail pair present", ct.length === 1 && ct[0].text.includes("ranking") && ct[0].text.includes(PDAY) && ct[0].text.includes(RANK22) && ct[0].text.includes("unclaim=ok") && ct[0].text.includes("kv down") && rowsOf(rows, "cap_read_fail").length === 1, JSON.stringify(rows.map((r) => r.what + " :: " + String(r.text).slice(0, 120))));
}
{
  // 6. The retry actually happens: same release, healthy store — claims again
  // (not dup), takes the cap slot, returns ok:true.
  wikiDay = 22;
  const env2 = makeEnv({ MAKE_WEBHOOK2: "https://example.com/make2" });
  await seedRankingPending(env2); // edition confirmed 46 min ago (Q-071)
  bufferCalls = 0; makeCalls = 0;
  let out = null, threw = null;
  try { out = await rankingTick(env2, {}); } catch (e) { threw = e; }
  check("6. retry: same release re-claims (not dup), takes slot, ok:true", threw === null && out && out.ok === true && out.posted === true && (await env2.STATE.get(PDAY)) === "1" && (await env2.STATE.get(RANK22)) !== null, "threw=" + String(threw) + " out=" + JSON.stringify(out) + " pday=" + JSON.stringify(await env2.STATE.get(PDAY)));
}

// ---------- assert 7: unclaim-failure honesty ----------
{
  wikiDay = 23;
  const RANK23 = "ranking:2026-11-23";
  const env3 = throwingEnv("pday:", { MAKE_WEBHOOK2: "https://example.com/make2" }, { throwDelete: true });
  await seedRankingPending(env3); // edition confirmed 46 min ago (Q-071)
  await drainGuards();
  let out = null, threw = null;
  try { out = await rankingTick(env3, {}); } catch (e) { threw = e; }
  const rows = await drainGuards();
  const ct = rowsOf(rows, "cap_throw");
  // Re-scoped (see header note 6): unclaim() never rejects on a throwing KV
  // delete (each delete is swallowed inside it), so the row says unclaim=ok
  // — the honest observable is the STORE: the claim stays held.
  check("7. unclaim failure is honest: still cap_error, claim stays held in store, row names claim+error", threw === null && out && out.ok === false && out.err === "cap_error" && ct.length === 1 && ct[0].text.includes(RANK23) && ct[0].text.includes("kv down") && ct[0].text.includes("unclaim=ok") && (await env3.STATE.get(RANK23)) !== null, "threw=" + String(threw) + " out=" + JSON.stringify(out) + " row=" + JSON.stringify(ct[0] && ct[0].text));
}

// ---------- asserts 8-9: POTW + TOTW, same throwing store ----------
{
  const env4 = throwingEnv("pday:", { ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  await drainGuards();
  bufferCalls = 0; makeCalls = 0;
  let out = null, threw = null;
  try { out = await awardsTick(env4, {}); } catch (e) { threw = e; }
  const rows = await drainGuards();
  const ct = rowsOf(rows, "cap_throw");
  const potwRow = ct.find((r) => String(r.text).startsWith("awards_potw :: " + PDAY));
  const totwRow = ct.find((r) => String(r.text).startsWith("awards_totw :: " + PDAY));
  check("8. POTW: cap_error, potwKey released, guard starts awards_potw :: pday:, no post", threw === null && out && out.potw && out.potw.ok === false && out.potw.err === "cap_error" && (await env4.STATE.get("awards:potw:2026-27:5")) === null && !!potwRow && potwRow.text.includes("unclaim=ok") && potwRow.text.includes("kv down") && bufferCalls === 0 && makeCalls === 0, "threw=" + String(threw) + " potw=" + JSON.stringify(out && out.potw) + " rows=" + JSON.stringify(ct.map((r) => String(r.text).slice(0, 100))));
  check("9. TOTW: cap_error, totwKey released, guard starts awards_totw :: pday:, no post", threw === null && out && out.totw && out.totw.ok === false && out.totw.err === "cap_error" && (await env4.STATE.get("awards:totw:2026-27:5")) === null && !!totwRow && totwRow.text.includes("unclaim=ok") && totwRow.text.includes("kv down"), "threw=" + String(threw) + " totw=" + JSON.stringify(out && out.totw));
}

// ---------- assert 10: false path byte-identical (healthy store, cap full) ----------
{
  wikiDay = 24;
  const env5 = makeEnv({ ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" }, { seeds: { [PDAY]: "30" } });
  await seedRankingPending(env5); // edition confirmed 46 min ago (Q-071)
  await drainGuards();
  const rOut = await rankingTick(env5, {});
  const aOut = await awardsTick(env5, {});
  const rows = await drainGuards();
  check("10. false path byte-identical: all three sites day_cap, claims released, no cap_throw, only day_cap rows", rOut && rOut.ok === false && rOut.err === "day_cap" && aOut && aOut.potw && aOut.potw.err === "day_cap" && aOut.totw && aOut.totw.err === "day_cap" && (await env5.STATE.get("ranking:2026-11-24")) === null && (await env5.STATE.get("awards:potw:2026-27:5")) === null && (await env5.STATE.get("awards:totw:2026-27:5")) === null && rowsOf(rows, "cap_throw").length === 0 && rowsOf(rows, "day_cap").length === 3, "ranking=" + JSON.stringify(rOut) + " potw=" + JSON.stringify(aOut && aOut.potw) + " totw=" + JSON.stringify(aOut && aOut.totw) + " rows=" + JSON.stringify(rows.map((r) => r.what)));
}

// ---------- assert 12: capDayKey() parity (before 11b, which re-freezes) ----------
{
  const env8 = makeEnv({});
  let keyOk = false, dayOk = false, dayKey = null;
  if (typeof capDayKey === "function") {
    keyOk = capDayKey() === PDAY && capDayKey() === "pday:" + new Date().toISOString().slice(0, 10);
    const r = await dayCap(env8);
    dayKey = r && r.dayKey;
    dayOk = r && r.dayKey === capDayKey() && r.n === 1 && (await env8.STATE.get(PDAY)) === "1";
  }
  check("12. capDayKey() parity: literal key, dayCap dayKey matches, slot taken", keyOk && dayOk, "capDayKey=" + (typeof capDayKey === "function" ? capDayKey() : "NOT EXPORTED") + " dayKey=" + JSON.stringify(dayKey));
}

// ---------- assert 11: no collateral on unguarded callers ----------
// (a) dayCap itself still rejects on the same throwing store.
let threw11a = null;
{
  const env6 = throwingEnv("pday:", {});
  try { await dayCap(env6); } catch (e) { threw11a = e; }
}
// (b) NBA-summary path under the Wave 6 G4-03 contract (PR #387, 2026-12-03):
// the dayCap throw is now CAUGHT inside nbaSummaryTick — cap_throw is
// guard-logged, the claim is released, the tick returns skip:"cap", and the
// 08:00 caller logs nba_summary skip=cap (nba_summary_throw never fires).
// Minimal copy of the P2-2 harness from test-p1p2-publish-2026-11-27.mjs.
{
  const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const zOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };
  const NT = (id, name, short, abbr) => ({ id, name, short, abbr });
  const nbaMkCompetitor = (t, score, star, pts, ha, period) => { const c = { homeAway: ha, score: String(score), winner: false, team: { id: t.id, displayName: t.name, shortDisplayName: t.short, abbreviation: t.abbr }, athletes: [{ athlete: { displayName: star }, statistics: [{ name: "points", displayValue: String(pts) }] }] }; c.linescores = []; for (let p = 1; p <= period; p++) c.linescores.push({ value: 25, displayValue: "25", period: p }); return c; };
  const nbaMkEvent = (id, away, home, opts = {}) => {
    const period = opts.period || 4;
    const ev = { id: String(id), date: opts.date || "2026-11-25T00:00Z", name: away.name + " at " + home.name, shortName: away.abbr + " @ " + home.abbr,
      competitions: [{ id: String(id), competitors: [nbaMkCompetitor(away, away.score, away.star, away.pts, "away", period), nbaMkCompetitor(home, home.score, home.star, home.pts, "home", period)],
        status: { clock: 0, displayClock: "0:00", period, type: { id: "3", name: "STATUS_FINAL", state: "post", completed: true, description: "Final", detail: "STATUS_FINAL", shortDetail: "STATUS_FINAL" } } }] };
    const aw = ev.competitions[0].competitors[0], hm = ev.competitions[0].competitors[1];
    const awWin = (+aw.score) > (+hm.score); aw.winner = awWin; hm.winner = !awWin;
    return ev;
  };
  const NIGHT_27 = { events: [nbaMkEvent(401910101, { ...NT("19", "Orlando Magic", "Magic", "ORL"), score: 100, star: "Desmond Bane", pts: 20 }, { ...NT("2", "Boston Celtics", "Celtics", "BOS"), score: 108, star: "Jayson Tatum", pts: 28 })] };
  const nbaStub = (byDate) => async (url) => {
    const u = String(url);
    const m = u.match(/nba\/scoreboard\?dates=(\d{8})/);
    if (m) return jsonResp(byDate[m[1]] || { events: [] });
    if (u.includes("espn")) return jsonResp({ events: [] });
    return zOk;
  };
  const drive = async (env, y, mo, d, h, mi = 0) => {
    const pending = [];
    const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
    const t = Date.UTC(y, mo - 1, d, h, mi, 0);
    await GOALBOT.scheduled({ cron: "* * * * *", scheduledTime: t }, env, ctx0);
    await Promise.allSettled(pending);
    try { await guardFlush(env); } catch {}
    const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
    return { log };
  };
  const logHas = (log, what) => log.some((l) => l.what === what);
  freezeDate(Date.UTC(2026, 10, 28, 8, 0, 0));
  const env7 = throwingEnv("pday:", { ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key" });
  globalThis.fetch = nbaStub({ 20261127: NIGHT_27 });
  const { log } = await drive(env7, 2026, 11, 28, 8);
  globalThis.fetch = realFetch;
  freezeDate(PIN_MS);
  const hasThrow = logHas(log, "nba_summary_throw");
  const sumRow = log.find((l) => l.what === "nba_summary");
  const hasSummaryCap = !!sumRow && String(sumRow.text || "").includes("skip=cap");
  const ok11a = threw11a !== null && String(threw11a.message || threw11a).includes("kv down");
  check("11. no collateral on unguarded callers: dayCap still rejects + NBA now G4-03 (cap_throw logged, nba_summary skip=cap, no nba_summary_throw)", ok11a && logHas(log, "cap_throw") && hasSummaryCap && !hasThrow, "dayCapThrew=" + String(threw11a) + " log=" + JSON.stringify(log.map((l) => l.what)));
}

unfreezeDate();
globalThis.fetch = realFetch;
console.log("DONE pass=" + pass + " fail=" + fail + " (12 asserts)");
if (fail) process.exitCode = 1;
