// LOW-7 (12 Dec 2026 preflight): crestFor id-arm blind-constructed an ESPN
// CDN URL from the team id, returned it unverified and positive-cached it in
// KV for 7 days. ESPN ids with no logo (CR Belouizdad 20853, Red Arrows 8062
// — logos: [] in caf.confed/teams, CDN 404 live-verified 12 Dec) therefore
// poisoned crest:src:<key> and bypassed the FotMob seed (belouizdad:101633).
// Fix: validate the constructed URL (GET + image content-type + magic
// bytes, subN-counted, budget-guarded) before return/cache; on miss fall
// through to KV -> ESPN lists -> FotMob seed/alias/bundle. A positive KV
// entry written by the old unverified id-arm (src espn-id/fotmob-id, no
// verified mark) is validated before being returned and healed if dead.
// Run: node test-low7-crest-id-arm-2026-12-12.mjs
import { crestFor, crestWarm, teamKey } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const DEAD = new Set(["20853", "8062"]); // ESPN ids with logos: [] (404 live)
let fetchCalls = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  fetchCalls.push(u);
  const espn = u.match(/a\.espncdn\.com\/i\/teamlogos\/soccer\/500\/(\d+)\.png/);
  if (espn) {
    if (DEAD.has(espn[1])) return new Response("x", { status: 404, headers: { "content-type": "text/html" } });
    return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
  }
  const fm = u.match(/images\.fotmob\.com\/image_resources\/logo\/teamlogo\/(\d+)\.png/);
  if (fm) {
    if (fm[1] === "999999999") return new Response("x", { status: 404, headers: { "content-type": "text/html" } });
    return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
  }
  if (u.includes("site.api.espn.com") && u.includes("/teams"))
    return { ok: true, status: 200, json: async () => ({ sports: [{ leagues: [{ teams: [] }] }] }) };
  if (u.includes("fotmob.com/api/data/matches"))
    return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

function fakeEnv(store = new Map()) {
  return {
    _store: store,
    STATE: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const crestKey = (name) => "crest:src:" + teamKey(name).k;
const crestRec = (store, name) => { const v = store.get(crestKey(name)); return v ? JSON.parse(v) : null; };

// 1. CRB espnId 20853 (404) -> FotMob seed 101633, no positive KV for dead URL
{
  const store = new Map(); const env = fakeEnv(store); fetchCalls = [];
  const c = await crestFor(env, "CR Belouizdad", "", { espnId: "20853" });
  check("crb: dead espn-id falls through to FotMob seed", !!c && c.u.includes("teamlogo/101633.png"), JSON.stringify(c));
  const r = crestRec(store, "CR Belouizdad");
  check("crb: KV holds no positive dead URL", !r || !String(r.u).includes("20853"), JSON.stringify(r));
}
// 2. Red Arrows espnId 8062 (404, no seed) -> null, no positive KV
{
  const store = new Map(); const env = fakeEnv(store);
  const c = await crestFor(env, "Red Arrows", "", { espnId: "8062" });
  check("red arrows: dead espn-id, no seed -> null", c === null, JSON.stringify(c));
  const r = crestRec(store, "Red Arrows");
  check("red arrows: no positive KV written", !r || !r.u, JSON.stringify(r));
}
// 3. Liverpool espnId 364 (200) -> ESPN URL + positive verified KV
{
  const store = new Map(); const env = fakeEnv(store);
  const c = await crestFor(env, "Liverpool", "", { espnId: "364" });
  check("liverpool: valid espn-id returns ESPN CDN URL", !!c && c.u.includes("500/364.png") && c.src === "espn-id", JSON.stringify(c));
  const r = crestRec(store, "Liverpool");
  check("liverpool: positive KV marked verified", !!r && r.u.includes("500/364.png") && r.v === 1, JSON.stringify(r));
  // name-only second call: KV fast path, zero fetches
  const env2 = fakeEnv(store); fetchCalls = [];
  const c2 = await crestFor(env2, "Liverpool");
  check("liverpool: verified KV returns with zero fetches", !!c2 && c2.src === "kv" && fetchCalls.length === 0, JSON.stringify({ c2, n: fetchCalls.length }));
}
// 4. crestWarm CRB–Red Arrows (tonight's trigger) does not poison KV
{
  const store = new Map(); const env = fakeEnv(store);
  const out = await crestWarm(env, "CR Belouizdad", "Red Arrows", "", { home: { espnId: "20853" }, away: { espnId: "8062" } });
  check("warm: home seed, away null", !!out.h && out.h.u.includes("101633") && out.a === null, JSON.stringify(out));
  const rh = crestRec(store, "CR Belouizdad"), ra = crestRec(store, "Red Arrows");
  check("warm: belouizdad KV is the seed, not the dead URL", !!rh && rh.u.includes("101633"), JSON.stringify(rh));
  check("warm: red arrows KV negative", !!ra && ra.u === "", JSON.stringify(ra));
}
// 5. Poisoned KV healing: old unverified espn-id entry, dead URL
{
  const store = new Map();
  store.set(crestKey("CR Belouizdad"), JSON.stringify({ u: "https://a.espncdn.com/i/teamlogos/soccer/500/20853.png", src: "espn-id", t: Date.now() }));
  const env = fakeEnv(store);
  const c = await crestFor(env, "CR Belouizdad");
  check("poison: dead KV entry not returned, seed wins", !!c && c.u.includes("teamlogo/101633.png"), JSON.stringify(c));
  const r = crestRec(store, "CR Belouizdad");
  check("poison: KV overwritten with the seed", !!r && r.u.includes("101633"), JSON.stringify(r));
}
// 6. Unverified KV entry that is actually alive: returned + marked verified
{
  const store = new Map();
  store.set(crestKey("Liverpool"), JSON.stringify({ u: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png", src: "espn-id", t: Date.now() }));
  const env = fakeEnv(store);
  const c = await crestFor(env, "Liverpool");
  check("poison-alive: live KV entry returned", !!c && c.u.includes("500/364.png"), JSON.stringify(c));
  const r = crestRec(store, "Liverpool");
  check("poison-alive: KV marked verified after validation", !!r && r.v === 1, JSON.stringify(r));
}
// 7. fmId arm: stale FotMob id (404) falls through to the seed too
{
  const store = new Map(); const env = fakeEnv(store);
  const c = await crestFor(env, "CR Belouizdad", "", { fmId: "999999999" });
  check("fmid: dead fotmob-id falls through to seed", !!c && c.u.includes("teamlogo/101633.png"), JSON.stringify(c));
  const r = crestRec(store, "CR Belouizdad");
  check("fmid: KV holds no positive dead URL", !r || !String(r.u).includes("999999999"), JSON.stringify(r));
}

globalThis.fetch = realFetch;
console.log(`\nlow7-crest-id-arm-2026-12-12: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
