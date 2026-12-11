// PR #7 (cards radical fix, 2026-11-28): requeue — a TRANSIENT lineup-card
// failure (chain_fail / budget / validate_fail) HOLDS the post for the next
// tick instead of posting text-only and sealing lu: (which lost the card
// forever — the Zamalek 28 Nov failure). Text-only degrade happens only at
// the window end (mins < 5) or on a DETERMINISTIC failure (validate_empty
// after the PR #5 crestless retry, hedged_template).
// Drives lineupRun(env, false) end-to-end on the Zamalek SC vs Club Africain
// CAF CL fixture (the 28 Nov incident) with stubbed FotMob/ESPN/Cloudinary.
// send2 runs in diagnostic mode (no ENABLED2/MAKE_WEBHOOK2): it returns
// settled, seals lu: and keeps the out entry, without posting anything.
// Run: node test-lineup-requeue-2026-11-28.mjs
import { lineupRun } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;

const HOME = "Zamalek SC", AWAY = "Club Africain";
const FM_ID = 6530902, ESPN_ID = "401932182";
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
const xiNames = (prefix) => Array.from({ length: 11 }, (_, i) => `${prefix} Player ${i + 1}`);
const starters = (prefix) => xiNames(prefix).map((n, i) => ({ name: n, shirtNumber: i + 1, usualPlayingPositionId: [1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4][i] }));
const rostersFor = () => ({ rosters: [
  { team: { displayName: HOME }, homeAway: "home", formation: "4-2-3-1", roster: xiNames("Zamalek").map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } }, jersey: i + 1, starter: true })) },
  { team: { displayName: AWAY }, homeAway: "away", formation: "4-4-2", roster: xiNames("Africain").map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "FW", "FW"][i] } }, jersey: i + 1, starter: true })) },
] });

let scen = null; // { koMs, mode: "budget" | "budget-validate" | "badimage" | "goodimage" }
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("api.cloudinary.com")) {
    if (scen.mode === "budget") throw new Error("Too many subrequests by single Worker invocation");
    return { ok: true, status: 200, json: async () => ({ public_id: "kahwa_br/lineup_test" }) };
  }
  if (u.includes("res.cloudinary.com")) {
    if (scen.mode === "budget-validate") throw new Error("Too many subrequests by single Worker invocation");
    if (scen.mode === "badimage") return new Response("<html>not an image</html>", { status: 200, headers: { "content-type": "text/html" } });
    return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]), { status: 200, headers: { "content-type": "image/png" } });
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [{ id: FM_ID, home: { name: HOME, id: 80591 }, away: { name: AWAY, id: 102102 }, status: { utcTime: new Date(scen.koMs).toISOString(), started: false, ongoing: false, finished: false } }] }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (!scen || String(FM_ID) !== String(id)) return { ok: false, status: 404, json: async () => ({}) };
    const side = (name, formation, prefix) => ({ name, formation, coach: { name: prefix + " Coach" }, starters: starters(prefix), unavailable: [] });
    return { ok: true, status: 200, json: async () => ({ general: { matchRound: "Group Stage", leagueRoundName: "Group Stage", leagueName: "CAF Champions League" }, header: { teams: [{ name: HOME, score: 0 }, { name: AWAY, score: 0 }], status: { started: false, finished: false } }, content: { lineup: { lineupType: "standard", homeTeam: side(HOME, "4-2-3-1", "Zamalek"), awayTeam: side(AWAY, "4-4-2", "Africain") } } }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg !== "caf.champions") return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: [{ id: ESPN_ID, date: new Date(scen.koMs).toISOString(), status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: HOME } }, { homeAway: "away", team: { displayName: AWAY } }] }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (!scen) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => rostersFor() };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

function fakeEnv() {
  const store = new Map();
  return {
    ENABLED: "true", // B1 (2026-11-30): send2 gate STRICT — live publishes need ENABLED==="true"
    _store: store,
    STATE: {
      get: async (k, fmt) => { if (!store.has(k)) return null; const v = store.get(k); if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } } return v; },
      put: async (k, v) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
function mcRec(env) {
  for (const [k, v] of env._store) {
    if (!k.startsWith("mcday:")) continue;
    try { const recs = JSON.parse(v); const r = (Array.isArray(recs) ? recs : []).find((x) => String(x.espnId) === ESPN_ID || String(x.fmId) === String(FM_ID)); if (r) return r; } catch {}
  }
  return null;
}
async function runCase(koMinAhead, mode) {
  scen = { koMs: Date.now() + koMinAhead * 60000, mode };
  const env = fakeEnv();
  const out = await lineupRun(env, false);
  scen = null;
  return { env, out };
}

// The lineup loop's event id is the FotMob id ("fm6530902" — caf.champions is a
// FotMob-src league, so koFetchDay reads the bundle, not the ESPN scoreboard),
// so the lu: marker key is lu:fm6530902, not lu:401932182. And the stage for an
// upload-time budget throw is "chain_fail" (the emeraldLineupsUrl catch labels
// every URL-build/upload failure chain_fail); the "budget" stage is only set
// by the firstGoodImage catch — exercised by the budget-validate mode below.
// 1a. TRANSIENT (chain_fail, upload throw) + mins 30 -> HOLD
{
  const { env, out } = await runCase(30, "budget");
  check("hold/chain_fail: no lineup post sent", !out.some((x) => x.kind === "lineup"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || x.why || ""))));
  const skip = out.find((x) => x.kind === "lineup_skip" && x.skip === "card_retry");
  check("hold/chain_fail: lineup_skip card_retry with luFailWhy chain_fail", !!skip && skip.luFailWhy === "chain_fail", JSON.stringify(skip));
  check("hold/chain_fail: lu: NOT sealed", (await env.STATE.get("lu:fm" + FM_ID)) === null, String(await env.STATE.get("lu:fm" + FM_ID)));
  const rec = mcRec(env);
  check("hold/chain_fail: mcday luPosted false + luFailWhy chain_fail", !!rec && rec.luPosted === false && rec.luFailWhy === "chain_fail", JSON.stringify(rec));
}
// 1b. TRANSIENT (budget, validation throw) + mins 30 -> HOLD
{
  const { env, out } = await runCase(30, "budget-validate");
  check("hold/budget: no lineup post sent", !out.some((x) => x.kind === "lineup"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || x.why || ""))));
  const skip = out.find((x) => x.kind === "lineup_skip" && x.skip === "card_retry");
  check("hold/budget: lineup_skip card_retry with luFailWhy budget", !!skip && skip.luFailWhy === "budget", JSON.stringify(skip));
  check("hold/budget: lu: NOT sealed", (await env.STATE.get("lu:fm" + FM_ID)) === null, String(await env.STATE.get("lu:fm" + FM_ID)));
  const rec = mcRec(env);
  check("hold/budget: mcday luPosted false + luFailWhy budget", !!rec && rec.luPosted === false && rec.luFailWhy === "budget", JSON.stringify(rec));
}
// 2. TRANSIENT (budget) + mins 3 (window end) -> DEGRADE now: text-only post, lu: sealed
{
  const { env, out } = await runCase(3, "budget");
  const post = out.find((x) => x.kind === "lineup");
  check("window-end: text-only lineup posted", !!post && post.image === "", JSON.stringify(post && { image: post.image }));
  check("window-end: lu: sealed", (await env.STATE.get("lu:fm" + FM_ID)) === "1", String(await env.STATE.get("lu:fm" + FM_ID)));
  check("window-end: no card_retry skip", !out.some((x) => x.kind === "lineup_skip" && x.skip === "card_retry"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || ""))));
  const rec = mcRec(env);
  check("window-end: mcday luPosted true + luFailWhy chain_fail", !!rec && rec.luPosted === true && rec.luFailWhy === "chain_fail", JSON.stringify(rec));
}
// 3. validate_empty + mins 30 -> HOLD (BL-04E Q1, 2026-12-11: validate_empty
// joined the transient hold list — posting text-only here sealed lu: and lost
// the card forever; degrade now only at mins<5 or the attempt cap)
{
  const { env, out } = await runCase(30, "badimage");
  check("validate_empty: no lineup post sent (held)", !out.some((x) => x.kind === "lineup"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || ""))));
  check("validate_empty: lu: NOT sealed", (await env.STATE.get("lu:fm" + FM_ID)) === null, String(await env.STATE.get("lu:fm" + FM_ID)));
  const skip = out.find((x) => x.kind === "lineup_skip" && x.skip === "card_retry");
  check("validate_empty: card_retry skip with luFailWhy validate_empty", !!skip && skip.luFailWhy === "validate_empty", JSON.stringify(skip));
  const rec = mcRec(env);
  check("validate_empty: mcday luPosted false + luFailWhy validate_empty", !!rec && rec.luPosted === false && rec.luFailWhy === "validate_empty", JSON.stringify(rec));
}
// 4. CONTROL (card OK) + mins 30 -> normal card post, sealed
{
  const { env, out } = await runCase(30, "goodimage");
  const post = out.find((x) => x.kind === "lineup");
  check("control: lineup posted WITH image", !!post && typeof post.image === "string" && post.image.length > 0 && post.image.includes("cloudinary"), JSON.stringify(post && { image: String(post.image).slice(0, 80) }));
  check("control: lu: sealed", (await env.STATE.get("lu:fm" + FM_ID)) === "1", String(await env.STATE.get("lu:fm" + FM_ID)));
  const rec = mcRec(env);
  check("control: mcday luPosted true + luFailWhy empty", !!rec && rec.luPosted === true && (rec.luFailWhy || "") === "", JSON.stringify(rec));
}

globalThis.fetch = realFetch;
console.log(`\nlineup-requeue-2026-11-28: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
