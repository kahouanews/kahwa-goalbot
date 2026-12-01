// test-perfile-g88-daycap-throw-2026-11-30.mjs — g88 F1: unguarded dayCap
// throw in kickoffTick (worker.js live L8988, H-2 pattern).
//
// Defect (proven live 30 Nov 2026, proof-g88-daycap-throw.mjs): dayCap
// THROWS when the pday: read/put fails (capReadN strict=true rethrows),
// and kickoffTick called it with no .catch — the throw escaped
// kickoffTick, so the whole tick died: no out array, every remaining KO
// candidate lost for the tick (not skipped), no skip line anywhere.
// H-2 fixed the same defect class at ranking / POTW / TOTW; this site
// was left unguarded.
//
// Fix (one line, H-2 pattern): .catch on the dayCap call turns the throw
// falsy, so the existing false branch handles both; a cap_throw guard row
// names the cause. No claim is held yet at this site, so nothing to
// release (unlike ranking/POTW/TOTW); no slot was taken (the throw
// precedes the increment), so no capUndo. Skip stays "cap" (already in
// TICK_SKIP_LOG, so logTickSkips surfaces it) — the cap_throw row, not a
// new skip reason, carries the distinguishable cause.
// dayCap itself is unchanged (still throws for unguarded callers).
//
// Harness: two fireable ESPN events (Real Madrid-Barcelona, 10 min old,
// prev "pre") via a stubbed ESPN scoreboard; all other fetches forbidden.
// A second pair (Sevilla-Real Betis, top=false, tier C) pins the
// cap-full false path byte-identical.
// Run: node test-perfile-g88-daycap-throw-2026-11-30.mjs (from repo root).
// Pre-patch (main a0d04e03) this file FAILS: asserts 1, 2, 4 fail
// (kickoffTick rejects; no out array; no cap_throw row); asserts 3, 5, 6
// are guards that pass on main too.
import { kickoffTick, dayCap, guardFlush } from "./worker.js";

const RealDate = globalThis.Date;
const PIN_MS = Date.UTC(2026, 10, 30, 12, 0, 0); // 2026-11-30T12:00:00Z
function freezeDate(ms) { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [ms])); } static now() { return ms; } }; }
freezeDate(PIN_MS);
const PDAY = "pday:2026-11-30";
const realFetch = globalThis.fetch;

let pass = 0, fail = 0;
const check = (n, c, x = "") => { console.log((c ? "PASS" : "FAIL") + " — " + n + (c ? "" : " " + String(x).slice(0, 500))); c ? pass++ : fail++; };

function makeEnv(vars = {}, opts = {}) {
  const store = new Map(Object.entries(opts.seeds || {}));
  const ops = [];
  const STATE = {
    get: async (k) => {
      ops.push("get:" + k);
      if ((opts.throwKeys || []).some((p) => String(k).startsWith(p))) throw new Error("kv down");
      return store.has(k) ? store.get(k) : null;
    },
    put: async (k, v, o) => { ops.push("put:" + k); store.set(k, String(v)); },
    delete: async (k) => { ops.push("delete:" + k); store.delete(k); },
    putBatched: async (k, v) => { ops.push("putBatched:" + k); store.set(k, String(v)); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ENABLED: "true", ...vars, STATE, _store: store, _ops: ops };
}
async function drainGuards() {
  const env = makeEnv({});
  await guardFlush(env);
  try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; }
}

const espnEv = (id, home, away) => ({
  id: String(id), date: "2026-11-30T11:50:00.000Z", // 10 min old: inside MAX_AGE, past the 8-min truth soft-hold override
  status: { type: { state: "in", name: "In Progress", detail: "2nd Half" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: home } },
    { homeAway: "away", team: { displayName: away } },
  ] }],
});
const TOP_EVS = [espnEv(700001, "Real Madrid", "Barcelona"), espnEv(700002, "Real Madrid", "Barcelona")];
const CTIER_EVS = [espnEv(700003, "Sevilla", "Real Betis"), espnEv(700004, "Sevilla", "Real Betis")];
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/scoreboard\?dates=(\d{8})/);
    if (m && m[1] === "esp.1" && m[2] === "20261130")
      return new Response(JSON.stringify({ leagues: [{ name: "Spanish La Liga" }], events: [...TOP_EVS, ...CTIER_EVS] }), { headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ leagues: [], events: [] }), { headers: { "content-type": "application/json" } });
  }
  throw new Error("live fetch forbidden: " + u);
};
const SEEDS = { "ko:20261130:700001": "pre", "ko:20261130:700002": "pre", "ko:20261130:700003": "pre", "ko:20261130:700004": "pre" };

// ---------- 1-4. throwing store: tick survives, both KOs skip "cap" ----------
{
  const env = makeEnv({}, { seeds: SEEDS, throwKeys: ["pday:"] });
  await drainGuards();
  let out = null, threw = null;
  try { out = await kickoffTick(env, false); } catch (e) { threw = e; }
  check("1. throwing store: kickoffTick RESOLVES (does not reject)", threw === null && Array.isArray(out), "threw=" + String(threw) + " out=" + JSON.stringify(out));
  const skips = Array.isArray(out) ? out.map((o) => o.skip) : null;
  check("2. all four fireable KOs skip as \"cap\" (loop continues past the first throw)", Array.isArray(out) && out.length === 4 && skips.every((s) => s === "cap"), "skips=" + JSON.stringify(skips));
  check("3. no cap slot was taken (throw precedes the increment; no pday: put)", !env._ops.some((o) => o === "put:" + PDAY), "ops=" + JSON.stringify(env._ops.filter((o) => o.includes("pday"))));
  const rows = await drainGuards();
  const ct = rows.filter((r) => r.what === "cap_throw");
  check("4. cap_throw row names kickoff + pday: + error; cap_read_fail pair present", ct.length === 4 && ct.every((r) => String(r.text).startsWith("kickoff :: " + PDAY) && String(r.text).includes("kv down")) && rows.some((r) => r.what === "cap_read_fail"), JSON.stringify(rows.map((r) => r.what + " :: " + String(r.text).slice(0, 80))));
}

// ---------- 5. control: healthy store — same events reach the publish tail ----------
{
  const env = makeEnv({}, { seeds: SEEDS });
  await drainGuards();
  let out = null, threw = null;
  try { out = await kickoffTick(env, false); } catch (e) { threw = e; }
  const skips = Array.isArray(out) ? out.map((o) => o.skip) : null;
  check("5. healthy store: tick resolves, all four reach the publish tail (make_failed), slots taken then refunded", threw === null && Array.isArray(out) && out.length === 4 && skips.every((s) => s === "make_failed") && (await env.STATE.get(PDAY)) === "0", "threw=" + String(threw) + " skips=" + JSON.stringify(skips) + " pday=" + JSON.stringify(await env.STATE.get(PDAY)));
}

// ---------- 6. false path byte-identical: cap full, tier C, no cap_throw ----------
{
  const env = makeEnv({}, { seeds: { [PDAY]: "30", ...SEEDS } });
  await drainGuards();
  let out = null, threw = null;
  try { out = await kickoffTick(env, false); } catch (e) { threw = e; }
  const rows = await drainGuards();
  // Tier-C pair hits the cap-full false branch; the top pair is exempt and
  // proceeds to the publish tail (make_failed) — both pre-existing behaviours.
  check("6. cap full: tier-C pair skips \"cap\" with NO cap_throw row, top pair unaffected", threw === null && Array.isArray(out) && out.filter((o) => o.id === "700003" || o.id === "700004").every((o) => o.skip === "cap") && out.filter((o) => o.id === "700001" || o.id === "700002").every((o) => o.skip === "make_failed") && !rows.some((r) => r.what === "cap_throw"), "threw=" + String(threw) + " out=" + JSON.stringify(out) + " rows=" + JSON.stringify(rows.map((r) => r.what)));
}

globalThis.Date = RealDate;
globalThis.fetch = realFetch;
console.log("DONE pass=" + pass + " fail=" + fail + " (6 asserts)");
if (fail) process.exitCode = 1;
