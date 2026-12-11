// g113 (per-file fix wave, 2026-11-30): lineupRun__0 L11406-11465 —
// the truth-gate tail, the coach/caption build, and the emerald/legacy
// card build. Three node-proven defects on verbatim live bytes (head
// a0d04e03, chunk byte-identical to live L11406-11465, shift +126):
// (F1) L11415 calls coachOf() unguarded, and coachOf() THROWS on a KV
//   get/put failure (both outside its try/catch) — one KV blip kills the
//   whole lineup tick: the throw escapes lineupRun__0, the scheduler has
//   no .catch on lineupRun, and logTickSkips never runs. Same bug class
//   as gL1-R3 (fixed inside resolveNames); fixed the same way, inside
//   coachOf (its only caller is L11415): KV get -> cache miss, KV put ->
//   return the looked-up name.
// (F2) L11447: the crestless-retry catch never reclassifies luFailWhy —
//   a chain_fail/budget failure on the retry keeps the first attempt's
//   "validate_empty" (deterministic), so the #7 hold never fires and the
//   post goes out text-only with lu: sealed: the card is lost even though
//   the failure was transient. The only throwers in that try are
//   emeraldLineupsUrl (chain, as L11437 labels it) and firstGoodImage
//   (budget rethrow only), so the classification is exact:
//   isPreSendErr(e2) ? "budget" : "chain_fail".
// (F3) L11416/L11426 print `${p.j}.` with no guard — the ESPN path builds
//   j: p.jersey uncoerced (L11360), while the FotMob path coerces to 99
//   and the sort/luXi treat j as optional. A jersey-less starter renders
//   a literal "undefined." in the caption AND the card lines. Fixed to
//   (p.j || 99), the same convention the FotMob path and the sort use.
// Run: node test-perfile-g113-2026-11-30.mjs (exit 1 on any FAIL)
import { lineupRun } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;

// ================= Section A: ESPN path (arg.1 River-Boca, dry + legacy) =================
// Both-big tie, so the gate passes; ESPN summary carries the XI (no coach
// field -> coachOf runs) and may carry a jersey-less starter (F3).
const RIVER = "River Plate", BOCA = "Boca Juniors";
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
let scenA = null; // { koMs, noJerseyIdx (roster index without a jersey, -1 = none) }
// NOTE: scenB/uploadsB MUST be declared here, before the fetch stub below:
// section A awaits lineupRun at top level, which suspends module evaluation
// — a `let` declared after that await would still be in TDZ when the stub
// runs, and `if (scenB)` would throw ReferenceError on every fetch.
let scenB = null; // { koMs, mode: "retry-chain" | "retry-budget" | "badimage" }
let uploadsB = 0;
const xiA = (prefix, noJerseyIdx = -1) => Array.from({ length: 11 }, (_, i) => {
  const p = { athlete: { displayName: `${prefix} Player ${i + 1}`, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } }, starter: true };
  if (i !== noJerseyIdx) p.jersey = i + 1; // a missing jersey field: ESPN omits it for some athletes
  return p;
});
const rostersA = (home, away, noJerseyIdx) => ({ rosters: [
  { team: { displayName: home }, homeAway: "home", formation: "4-3-3", roster: xiA("Home", noJerseyIdx) },
  { team: { displayName: away }, homeAway: "away", formation: "4-4-2", roster: xiA("Away", -1) },
] });
globalThis.fetch = async (url) => {
  const u = String(url);
  // Section B router (set when scenB is active; see below)
  if (scenB) return fetchB(u);
  if (u.includes("fotmob.com/api/data/matches")) {
    if (!scenA) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "Liga Profesional - Clausura", ccode: "ARG", primaryId: 112, matches: [{ id: 1000023197, home: { name: RIVER }, away: { name: BOCA }, status: { utcTime: new Date(scenA.koMs).toISOString(), started: false, ongoing: false, finished: false }, tournamentStage: "Clausura" }] }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) return { ok: false, status: 404, json: async () => ({}) };
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (!scenA) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg !== "arg.1") return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: [{ id: "401933757", date: new Date(scenA.koMs).toISOString(), status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: RIVER } }, { homeAway: "away", team: { displayName: BOCA } }] }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (!scenA) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => rostersA(RIVER, BOCA, scenA.noJerseyIdx) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};
function fakeEnvA({ throwCoachPut = false } = {}) {
  const store = new Map();
  return {
    CARD_TEMPLATE: "legacy",
    STATE: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { if (throwCoachPut && String(k).startsWith("coach2:")) throw new Error("KV put failed"); store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const lineupMsg = (out) => (((out || []).find((x) => x.kind === "lineup")) || {}).message || "";

// == A1. F1: a KV failure inside coachOf must not kill the lineup tick ==
console.log("== A1. F1: coachOf KV failure ==");
{
  scenA = { koMs: Date.now() + 30 * 60000, noJerseyIdx: -1 };
  const env = fakeEnvA({ throwCoachPut: true });
  let threw = null, out = null;
  try { out = await lineupRun(env, true); } catch (e) { threw = e; }
  scenA = null;
  check("F1: lineupRun resolves (no throw escapes)", threw === null, threw && String(threw.message || threw));
  check("F1: the lineup still posts", !!out && out.some((x) => x.kind === "lineup"), JSON.stringify((out || []).map((x) => x.kind)));
  check("F1: no coach line (lookup failed -> omitted, not fatal)", !!out && !lineupMsg(out).includes("المدرب"), lineupMsg(out).slice(0, 200));
}

// == A2. F3: a jersey-less ESPN starter renders "99.", never "undefined." ==
console.log("== A2. F3: jersey-less starter ==");
{
  scenA = { koMs: Date.now() + 30 * 60000, noJerseyIdx: 5 };
  const env = fakeEnvA();
  const out = await lineupRun(env, true);
  scenA = null;
  const msg = lineupMsg(out);
  check("F3: the lineup posts", msg.length > 0, JSON.stringify(out.map((x) => x.kind)));
  check("F3: no literal \"undefined.\" in the caption", !msg.includes("undefined."), msg.slice(0, 400));
  check("F3: the jersey-less starter shows 99.", msg.includes("99."), msg.slice(0, 400));
}

// ================= Section B: emerald path (caf.champions Zamalek-Africain, live) =================
// Same harness as test-lineup-requeue-2026-11-28 (Zamalek SC vs Club Africain):
// firstGoodImage sees a non-image (badimage) -> validate_empty -> ONE
// crestless rebuild. The rebuild's Cloudinary upload is stubbed to fail so
// the retry itself throws: chain_fail (persistent 500) or budget.
const HOME = "Zamalek SC", AWAY = "Club Africain";
const FM_ID = 6530902, ESPN_ID = "401932182";
const xiNamesB = (prefix) => Array.from({ length: 11 }, (_, i) => `${prefix} Player ${i + 1}`);
const startersB = (prefix) => xiNamesB(prefix).map((n, i) => ({ name: n, shirtNumber: i + 1, usualPlayingPositionId: [1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4][i] }));
const rostersB = () => ({ rosters: [
  { team: { displayName: HOME }, homeAway: "home", formation: "4-2-3-1", roster: xiNamesB("Zamalek").map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } }, jersey: i + 1, starter: true })) },
  { team: { displayName: AWAY }, homeAway: "away", formation: "4-4-2", roster: xiNamesB("Africain").map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "FW", "FW"][i] } }, jersey: i + 1, starter: true })) },
] });
// (scenB/uploadsB are declared at the top of this file — see the TDZ note there)
async function fetchB(u) {
  if (u.includes("api.cloudinary.com")) {
    uploadsB++;
    if (scenB.mode === "retry-chain") { if (uploadsB === 1) return { ok: true, status: 200, json: async () => ({ public_id: "kahwa_br/lineup_test" }) }; return { ok: false, status: 500, json: async () => ({}) }; }
    if (scenB.mode === "retry-budget") { if (uploadsB === 1) return { ok: true, status: 200, json: async () => ({ public_id: "kahwa_br/lineup_test" }) }; throw new Error("Too many subrequests by single Worker invocation"); }
    return { ok: true, status: 200, json: async () => ({ public_id: "kahwa_br/lineup_test" }) };
  }
  if (u.includes("res.cloudinary.com")) return new Response("<html>not an image</html>", { status: 200, headers: { "content-type": "text/html" } });
  if (u.includes("fotmob.com/api/data/matches")) {
    if (!scenB) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [{ id: FM_ID, home: { name: HOME, id: 80591 }, away: { name: AWAY, id: 102102 }, status: { utcTime: new Date(scenB.koMs).toISOString(), started: false, ongoing: false, finished: false } }] }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (!scenB || String(FM_ID) !== String(id)) return { ok: false, status: 404, json: async () => ({}) };
    const side = (name, formation, prefix) => ({ name, formation, coach: { name: prefix + " Coach" }, starters: startersB(prefix), unavailable: [] });
    return { ok: true, status: 200, json: async () => ({ general: { matchRound: "Group Stage", leagueRoundName: "Group Stage", leagueName: "CAF Champions League" }, header: { teams: [{ name: HOME, score: 0 }, { name: AWAY, score: 0 }], status: { started: false, finished: false } }, content: { lineup: { lineupType: "standard", homeTeam: side(HOME, "4-2-3-1", "Zamalek"), awayTeam: side(AWAY, "4-4-2", "Africain") } } }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (!scenB) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg !== "caf.champions") return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: [{ id: ESPN_ID, date: new Date(scenB.koMs).toISOString(), status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: HOME } }, { homeAway: "away", team: { displayName: AWAY } }] }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (!scenB) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => rostersB() };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
}
function fakeEnvB() {
  const store = new Map();
  return { ENABLED: "true", _store: store, STATE: {
    get: async (k, fmt) => { if (!store.has(k)) return null; const v = store.get(k); if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } } return v; },
    put: async (k, v) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); } } };
}
function mcRecB(env) {
  for (const [k, v] of env._store) {
    if (!k.startsWith("mcday:")) continue;
    try { const recs = JSON.parse(v); const r = (Array.isArray(recs) ? recs : []).find((x) => String(x.espnId) === ESPN_ID || String(x.fmId) === String(FM_ID)); if (r) return r; } catch {}
  }
  return null;
}
async function runCaseB(koMinAhead, mode) {
  scenB = { koMs: Date.now() + koMinAhead * 60000, mode };
  uploadsB = 0;
  const env = fakeEnvB();
  const out = await lineupRun(env, false);
  const ups = uploadsB;
  scenB = null;
  return { env, out, ups };
}

// == B1. F2a: retry dies with a chain failure -> HOLD as chain_fail (not validate_empty) ==
console.log("== B1. F2a: crestless retry chain_fail ==");
{
  const { env, out, ups } = await runCaseB(30, "retry-chain");
  check("F2a: the retry did hit the upload path (3 uploads: 1 + 1 + xurlBig retry)", ups === 3, "uploads=" + ups);
  check("F2a: no lineup post sent (held)", !out.some((x) => x.kind === "lineup"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || ""))));
  const skip = out.find((x) => x.kind === "lineup_skip" && x.skip === "card_retry");
  check("F2a: lineup_skip card_retry with luFailWhy chain_fail", !!skip && skip.luFailWhy === "chain_fail", JSON.stringify(skip));
  check("F2a: lu: NOT sealed", (await env.STATE.get("lu:fm" + FM_ID)) === null, String(await env.STATE.get("lu:fm" + FM_ID)));
  const rec = mcRecB(env);
  check("F2a: mcday luPosted false + luFailWhy chain_fail", !!rec && rec.luPosted === false && rec.luFailWhy === "chain_fail", JSON.stringify(rec));
}

// == B2. F2b: retry dies with a budget error -> HOLD as budget ==
console.log("== B2. F2b: crestless retry budget ==");
{
  const { env, out, ups } = await runCaseB(30, "retry-budget");
  check("F2b: the retry did hit the upload path (2 uploads: 1 + budget throw)", ups === 2, "uploads=" + ups);
  check("F2b: no lineup post sent (held)", !out.some((x) => x.kind === "lineup"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || ""))));
  const skip = out.find((x) => x.kind === "lineup_skip" && x.skip === "card_retry");
  check("F2b: lineup_skip card_retry with luFailWhy budget", !!skip && skip.luFailWhy === "budget", JSON.stringify(skip));
  check("F2b: lu: NOT sealed", (await env.STATE.get("lu:fm" + FM_ID)) === null, String(await env.STATE.get("lu:fm" + FM_ID)));
  const rec = mcRecB(env);
  check("F2b: mcday luPosted false + luFailWhy budget", !!rec && rec.luPosted === false && rec.luFailWhy === "budget", JSON.stringify(rec));
}

// == B3. Control: retry validates empty too -> still deterministic validate_empty, text-only ==
console.log("== B3. control: retry validates empty ==");
{
  const { env, out } = await runCaseB(30, "badimage");
  const post = out.find((x) => x.kind === "lineup");
  check("control: validate_empty held (BL-04E Q1, no text-only post)", !post, JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || ""))));
  check("control: lu: NOT sealed (BL-04E Q1 hold)", (await env.STATE.get("lu:fm" + FM_ID)) === null, String(await env.STATE.get("lu:fm" + FM_ID)));
  check("control: card_retry skip validate_empty (BL-04E Q1)", out.some((x) => x.kind === "lineup_skip" && x.skip === "card_retry" && x.luFailWhy === "validate_empty"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || ""))));
  const rec = mcRecB(env);
  check("control: mcday luPosted false + luFailWhy validate_empty (BL-04E Q1)", !!rec && rec.luPosted === false && rec.luFailWhy === "validate_empty", JSON.stringify(rec));
}

globalThis.fetch = realFetch;
console.log(`\nperfile-g113-2026-11-30: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
