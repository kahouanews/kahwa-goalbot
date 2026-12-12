// BL-04E (2026-12-11): cards fix — validate_empty hold + attempt cap + giveup,
// budget_preflight reserve, last-chance unvalidated budget post, crest lookup
// by number (zero-fetch), crestList counted+memoised, pen slot dark-safe,
// crestWarm early wiring + TTL split, lu:card pre-compute cache + xiHash.
// Run: node test-bl04e-cards-2026-12-11.mjs
import { lineupRun, crestFor, crestList, crestWarm, cardImageFor, penCardUrl, guardFlush, subReset, subCount, teamKey, LU_CARD_RESERVE } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;

const HOME = "Zamalek SC", AWAY = "Club Africain";
const FM_ID = 6530902, ESPN_ID = "401932182";
const xiNames = (prefix) => Array.from({ length: 11 }, (_, i) => `${prefix} Player ${i + 1}`);
const starters = (prefix) => xiNames(prefix).map((n, i) => ({ name: n, shirtNumber: i + 1, usualPlayingPositionId: [1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4][i] }));
const rostersFor = (hp = "Zamalek", ap = "Africain") => ({ rosters: [
  { team: { id: "111", displayName: HOME }, homeAway: "home", formation: "4-2-3-1", roster: xiNames(hp).map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } }, jersey: i + 1, starter: true })) },
  { team: { id: "222", displayName: AWAY }, homeAway: "away", formation: "4-4-2", roster: xiNames(ap).map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "FW", "FW"][i] } }, jersey: i + 1, starter: true })) },
] });

let scen = null; // { koMs, mode, hp, ap }
let fetchCalls = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  fetchCalls.push(u);
  if (scen && scen.mode === "throw") throw new Error("fetch must not run");
  if (u.includes("api.cloudinary.com")) {
    if (scen && scen.mode === "budget") throw new Error("Too many subrequests by single Worker invocation");
    return { ok: true, status: 200, json: async () => ({ public_id: "kahwa_br/lineup_test" }) };
  }
  if (u.includes("res.cloudinary.com")) {
    if (scen && scen.mode === "budget-validate") throw new Error("Too many subrequests by single Worker invocation");
    if (scen && (scen.mode === "badimage" || scen.mode === "pen-missing")) return new Response("<html>not an image</html>", { status: 200, headers: { "content-type": "text/html" } });
    return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]), { status: 200, headers: { "content-type": "image/png" } });
  }
  // LOW-7 (2026-12-12): crest id-arm validates the constructed URL — serve
  // ESPN CDN logos + FotMob badges as real PNGs in this stub.
  if (u.includes("a.espncdn.com/i/teamlogos/") || u.includes("images.fotmob.com/image_resources/logo/teamlogo/"))
    return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]), { status: 200, headers: { "content-type": "image/png" } });
  if (u.includes("fotmob.com/api/data/matches")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [{ id: FM_ID, home: { name: HOME, id: 80591 }, away: { name: AWAY, id: 102102 }, status: { utcTime: new Date(scen.koMs).toISOString(), started: false, ongoing: false, finished: false } }] }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (!scen || String(FM_ID) !== String(id)) return { ok: false, status: 404, json: async () => ({}) };
    const side = (name, formation, prefix, tid) => ({ id: tid, name, formation, coach: { name: prefix + " Coach" }, starters: starters(prefix), unavailable: [] });
    return { ok: true, status: 200, json: async () => ({ general: { matchRound: "Group Stage", leagueRoundName: "Group Stage", leagueName: "CAF Champions League" }, header: { teams: [{ name: HOME, id: 80591, score: 0 }, { name: AWAY, id: 102102, score: 0 }], status: { started: false, finished: false } }, content: { lineup: { lineupType: "standard", homeTeam: side(HOME, "4-2-3-1", scen.hp || "Zamalek", 80591), awayTeam: side(AWAY, "4-4-2", scen.ap || "Africain", 102102) } } }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/teams")) {
    const teams = Array.from({ length: 12 }, (_, i) => ({ team: { id: String(100 + i), displayName: "Team " + i, shortDisplayName: "T" + i, name: "Team " + i, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${100 + i}.png` }] } }));
    return { ok: true, status: 200, json: async () => ({ sports: [{ leagues: [{ teams }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg !== "caf.champions") return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: [{ id: ESPN_ID, date: new Date(scen.koMs).toISOString(), status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } }, competitions: [{ competitors: [{ homeAway: "home", team: { id: "111", displayName: HOME } }, { homeAway: "away", team: { id: "222", displayName: AWAY } }] }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (!scen) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => rostersFor(scen.hp, scen.ap) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

function fakeEnv(store = new Map()) {
  const ttls = new Map();
  return {
    ENABLED: "true",
    _store: store, _ttls: ttls,
    STATE: {
      get: async (k, fmt) => { if (!store.has(k)) return null; const v = store.get(k); if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } } return v; },
      put: async (k, v, o) => { store.set(k, String(v)); if (o && o.expirationTtl) ttls.set(k, o.expirationTtl); },
      putBatched: async (k, v, o) => { store.set(k, String(v)); if (o && o.expirationTtl) ttls.set(k, o.expirationTtl); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
async function guardWhats(env) {
  await guardFlush(env);
  try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; }
}
async function runCase(koMinAhead, mode, opts = {}) {
  scen = { koMs: Date.now() + koMinAhead * 60000, mode, hp: opts.hp, ap: opts.ap };
  fetchCalls = [];
  const env = opts.env || fakeEnv(opts.store);
  if (opts.subN != null) subReset(env, opts.subN);
  const out = await lineupRun(env, false);
  const calls = [...fetchCalls];
  scen = null;
  return { env, out, calls };
}

check("reserve constant is 8", LU_CARD_RESERVE === 8, String(LU_CARD_RESERVE));

// A1. validate_empty T-30 -> HOLD, attempts ledger incremented
{
  const { env, out } = await runCase(30, "badimage");
  const skip = out.find((x) => x.kind === "lineup_skip" && x.skip === "card_retry");
  check("A1 validate_empty T-30: held card_retry", !!skip && skip.luFailWhy === "validate_empty" && !out.some((x) => x.kind === "lineup"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || ""))));
  const led = JSON.parse((await env.STATE.get("luh:fm" + FM_ID)) || "null");
  check("A1 ledger cardAttempts=1", !!led && led.cardAttempts === 1 && led.cardWhy === "validate_empty", JSON.stringify(led));
  check("A1 lu: not sealed", (await env.STATE.get("lu:fm" + FM_ID)) === null);
}
// A2. validate_empty T-4 -> giveup: text-only post, sealed, giveup log, NEVER the bad URL
{
  const { env, out } = await runCase(4, "badimage");
  const post = out.find((x) => x.kind === "lineup");
  check("A2 validate_empty T-4: text-only post (no proven-bad URL)", !!post && post.image === "", JSON.stringify(post && { image: post.image }));
  check("A2 lu: sealed", (await env.STATE.get("lu:fm" + FM_ID)) === "1");
  const gl = await guardWhats(env);
  check("A2 lineup_card_giveup logged", gl.some((l) => l.what === "lineup_card_giveup" && String(l.text).includes("validate_empty")), JSON.stringify(gl.map((l) => l.what)));
}
// B. attempt cap 6 -> giveup even at T-30
{
  const store = new Map();
  store.set("luh:fm" + FM_ID, JSON.stringify({ n: 6, cardAttempts: 6, cardWhy: "validate_empty" }));
  const { env, out } = await runCase(30, "badimage", { store });
  const post = out.find((x) => x.kind === "lineup");
  check("B cap6: text-only post at T-30", !!post && post.image === "", JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || ""))));
  const gl = await guardWhats(env);
  check("B cap6: giveup log attempts=6", gl.some((l) => l.what === "lineup_card_giveup" && String(l.text).includes("attempts=6")), JSON.stringify(gl.filter((l) => l.what === "lineup_card_giveup")));
}
// C. budget_preflight: subN already past reserve at T-30 -> hold, no card build
{
  const { env, out, calls } = await runCase(30, "goodimage", { subN: 40 });
  const skip = out.find((x) => x.kind === "lineup_skip" && x.skip === "card_retry");
  check("C budget_preflight: held with luFailWhy budget_preflight", !!skip && skip.luFailWhy === "budget_preflight" && !out.some((x) => x.kind === "lineup"), JSON.stringify(out.map((x) => x.kind + ":" + (x.skip || "") + ":" + (x.luFailWhy || ""))));
  check("C budget_preflight: no Cloudinary upload attempted", !calls.some((u) => u.includes("api.cloudinary.com")), JSON.stringify(calls.filter((u) => u.includes("cloudinary"))));
}
// D. last chance: budget validate failure T-4 + built URL -> post unvalidated
{
  const { env, out } = await runCase(4, "budget-validate");
  const post = out.find((x) => x.kind === "lineup");
  check("D last-chance budget T-4: post WITH built image", !!post && typeof post.image === "string" && post.image.includes("cloudinary"), JSON.stringify(post && { image: String(post.image).slice(0, 80) }));
  const gl = await guardWhats(env);
  check("D card_validate_budget logged", gl.some((l) => l.what === "card_validate_budget"), JSON.stringify(gl.map((l) => l.what)));
}
// E. crest by number: LOW-7 (2026-12-12) — the constructed URL is validated
// (one fetch, no list scan) before return/cache; crest:src positive written
{
  const env = fakeEnv();
  scen = { mode: "goodimage" }; fetchCalls = [];
  const h = await crestFor(env, "Real Madrid", "", { espnId: 86 });
  const a = await crestFor(env, "Barcelona", "", { fmId: 8634 });
  check("E espnId validated ESPN CDN url", !!h && h.u === "https://a.espncdn.com/i/teamlogos/soccer/500/86.png" && h.src === "espn-id", JSON.stringify({ h, n: fetchCalls.length }));
  check("E fmId validated FotMob badge url", !!a && a.u === "https://images.fotmob.com/image_resources/logo/teamlogo/8634.png" && a.src === "fotmob-id", JSON.stringify({ a, n: fetchCalls.length }));
  check("E id-arm spends exactly 2 validation fetches, no list scan", fetchCalls.length === 2 && !fetchCalls.some((u) => u.includes("/teams")), JSON.stringify(fetchCalls));
  const rec = JSON.parse((await env.STATE.get("crest:src:" + teamKey("Real Madrid").k)) || "null");
  check("E crest:src positive written on id-hit", !!rec && rec.u.includes("86.png") && rec.src === "espn-id", JSON.stringify(rec));
  scen = null;
}
// F. crestList counted + memoised + id kept
{
  const env = fakeEnv();
  scen = { mode: "goodimage" }; fetchCalls = [];
  subReset(env, 0);
  const L1 = await crestList(env, "eng.1");
  const n1 = fetchCalls.filter((u) => u.includes("/teams")).length;
  check("F crestList fetch counted once", subCount(env) === 1 && n1 === 1, `subN=${subCount(env)} fetches=${n1}`);
  check("F crestList entries keep id", Array.isArray(L1) && L1.length === 12 && L1[0].id === "100", JSON.stringify(L1 && L1[0]));
  const L2 = await crestList(env, "eng.1");
  check("F crestList memoised per invocation (no 2nd fetch/count)", fetchCalls.filter((u) => u.includes("/teams")).length === 1 && subCount(env) === 1 && L2 === L1);
  scen = null;
}
// G. pen slot dark-safe
{
  const card = { home: "مصر", away: "نيجيريا", homeEn: "Egypt", awayEn: "Nigeria", hs: "1", as: "1", lg: "كأس إفريقيا", sub: "عمر مرموش (مصر) في الدقيقة 67", pen: { min: "67", player: "عمر مرموش", team: "مصر", side: "left", label: "ضربة جزاء ضائعة" } };
  const url = penCardUrl(card);
  check("G penCardUrl builds over kahwa_emerald_pen", typeof url === "string" && url.includes("kahwa_emerald_pen"), String(url).slice(0, 120));
  const env = fakeEnv();
  scen = { mode: "pen-missing" };
  const missing = await cardImageFor(env, "pen", card, "test", false, null, "caption");
  check("G pen asset missing: text-only ''", missing === "", JSON.stringify(missing));
  const gl = await guardWhats(env);
  check("G pen_card_missing logged, NO emerald_card_fail", gl.some((l) => l.what === "pen_card_missing") && !gl.some((l) => l.what === "emerald_card_fail"), JSON.stringify(gl.map((l) => l.what)));
  const env2 = fakeEnv();
  scen = { mode: "goodimage" };
  const good = await cardImageFor(env2, "pen", card, "test", false, null, "caption");
  check("G pen asset present (stubbed): URL returned", typeof good === "string" && good.includes("kahwa_emerald_pen"), String(good).slice(0, 120));
  scen = null;
}
// H1. crestWarm early wiring: T-120 popular fixture, no lineup yet -> warmed
{
  const { env, out } = await runCase(120, "goodimage");
  const rh = await env.STATE.get("crest:src:" + teamKey(HOME).k);
  const ra = await env.STATE.get("crest:src:" + teamKey(AWAY).k);
  check("H1 warm T-120: both crest:src written, no lineup post", !!rh && !!ra && !out.some((x) => x.kind === "lineup"), JSON.stringify({ rh, ra }));
  check("H1 warm by fm id (80591/102102)", String(rh).includes("80591") && String(ra).includes("102102"), JSON.stringify({ rh, ra }));
}
// H2. warm gate: subCount>=20 -> no warm
{
  const { env } = await runCase(120, "goodimage", { subN: 25 });
  const rh = await env.STATE.get("crest:src:" + teamKey(HOME).k);
  check("H2 warm gate subN>=20: no crest:src", rh === null, String(rh));
}
// H3. TTL split: negative 6h, positive 7d
{
  const env = fakeEnv();
  scen = { mode: "goodimage" };
  await crestWarm(env, "Nonexistent FC", "Real Madrid", "", { away: { espnId: 86 } });
  const negTtl = env._ttls.get("crest:src:" + teamKey("Nonexistent FC").k);
  const posTtl = env._ttls.get("crest:src:" + teamKey("Real Madrid").k);
  check("H3 negative TTL 6h", negTtl === 6 * 3600, String(negTtl));
  check("H3 positive TTL 7d", posTtl === 7 * 86400, String(posTtl));
  scen = null;
}
// I. lu:card cache: build once, validate-only next tick; xiHash change rebuilds
{
  const store = new Map();
  const r1 = await runCase(30, "goodimage", { store });
  const cached = JSON.parse(store.get("lu:card:fm" + FM_ID) || "null");
  check("I lu:card cached after first build", !!cached && !!cached.url && !!cached.xiHash, JSON.stringify(cached));
  check("I lu:card TTL 2h", r1.env._ttls.get("lu:card:fm" + FM_ID) === 7200, String(r1.env._ttls.get("lu:card:fm" + FM_ID)));
  store.delete("lu:fm" + FM_ID); // unseal so the next tick reaches the card again
  const r2 = await runCase(25, "goodimage", { store });
  const post2 = r2.out.find((x) => x.kind === "lineup");
  check("I second tick posts with image, NO rebuild upload", !!post2 && post2.image.includes("cloudinary") && !r2.calls.some((u) => u.includes("api.cloudinary.com")), JSON.stringify(r2.calls.filter((u) => u.includes("cloudinary"))));
  store.delete("lu:fm" + FM_ID);
  const r3 = await runCase(20, "goodimage", { store, hp: "Changed" });
  check("I xiHash change invalidates cache (rebuild upload)", r3.calls.some((u) => u.includes("api.cloudinary.com")), JSON.stringify(r3.calls.filter((u) => u.includes("cloudinary"))));
}

globalThis.fetch = realFetch;
console.log(`\nbl04e-cards-2026-12-11: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
