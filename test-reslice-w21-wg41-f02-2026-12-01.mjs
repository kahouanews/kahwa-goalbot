// test-reslice-w21-wg41-f02-2026-12-01.mjs — wg41-F02: a throw inside the
// cups tick aborted the whole tick (cxChain's Cloudinary upload had no
// try/catch, and cupsTick's per-competition loop had none either).
// Patched: (1) cxChain.up returns null on a fetch throw, so the existing
// {err: "cloudinary chain step N"} path handles it (mirror of t2Render
// g125 F1); (2) the cupsTick order loop catches per competition, records
// "cup tick error …" and continues with the next competition.
// (A)/(B) FAIL on pristine, PASS patched.
// Run: node test-reslice-w21-wg41-f02-2026-12-01.mjs (exit 1 on any FAIL)
import { cxChain, cupsTick } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
const layer = (txt) => `l_text:Cairo@google_30_700:${txt},co_rgb:FFFFFF/fl_layer_apply,g_center,x_0,y_0`;
function fakeEnv(seeds = {}, extra = {}) {
  const m = new Map(Object.entries(seeds));
  return { ...extra, STATE: { get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } } };
}

// (A) cxChain with a throwing fetch -> patched {err: "cloudinary chain step 1"}, pristine throws
{
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  let r, threw = null;
  try { r = await cxChain({}, "kahwa_br/cxm_qual_v2", [layer("ليفربول")], "cxm"); } catch (e) { threw = e; }
  check("(A) cxChain fetch throw -> {err: 'cloudinary chain step 1'}", !threw && r && r.err === "cloudinary chain step 1",
    threw ? "threw " + threw.constructor.name + ": " + threw.message : JSON.stringify(r));
  globalThis.fetch = realFetch;
}

// (B) cupsTick order loop: comp 1 throws (corrupt cxst standings cache), comp 2 must still post.
// Two real group comps in-window on 2026-12-03 (cafcl, cafcc); the rotation
// picks which runs first, so the corrupt seed follows the computed order.
// 2026-12-03 (Wave 6 G5-F6 supersedes the old vehicle): the trigger used to
// be a corrupt cxg: state, but G5-F6 guards that parse (corrupt cxg: reads
// as empty, and the comp now posts its fresh round instead of dying — the
// old behaviour permanently killed one competition's group posts on a single
// corrupt value). The containment purpose is unchanged, so the vehicle is
// now a corrupt cxst: standings cache: cxStandings' STATE.get(ck, "json")
// still throws on it (unguarded parse, not a G5-F6 site), inside the loop,
// and cupsTick's per-competition catch must contain it.
{
  const NOW = Date.parse("2026-12-03T22:00:00Z");
  const KO = Date.parse("2026-12-03T19:00:00Z"); // lastKO = KO, now-lastKO = 3h: past the 118min gate, inside the 48h fresh window
  const bucket = Math.floor((NOW + 3600000) / 21600000);
  const rot = Math.floor(NOW / 900000) % 2;
  const firstId = rot === 0 ? "cafcl" : "cafcc";
  const secondId = rot === 0 ? "cafcc" : "cafcl";
  const LG = { cafcl: "caf.champions", cafcc: "caf.confed" };
  const NAMES = { cafcl: ["Algeria", "Egypt", "Morocco", "Tunisia"], cafcc: ["Libya", "Mauritania", "Sudan", "Somalia"] };
  const ev = [{ id: "e1", ko: KO, st: "post", done: true, name: "STATUS_FULL_TIME", teams: [] }];
  const seeds = {
    ["cxact:" + bucket]: JSON.stringify(["cafcl", "cafcc"]),
    ["cxst:" + LG[firstId]]: "{corrupt", // corrupt standings cache JSON: cxStandings throws on STATE.get(ck, "json")
    ["t2sb:" + LG.cafcl + ":20261203"]: JSON.stringify(ev),
    ["t2sb:" + LG.cafcl + ":20261202"]: JSON.stringify(ev),
    ["t2sb:" + LG.cafcc + ":20261203"]: JSON.stringify(ev),
    ["t2sb:" + LG.cafcc + ":20261202"]: JSON.stringify(ev),
  };
  const entry = (id, en, rank) => ({ team: { id, displayName: en, logos: [{ href: "" }] },
    stats: [{ name: "rank", value: rank }, { name: "gamesPlayed", value: 6 }, { name: "wins", value: 3 }, { name: "ties", value: 0 },
      { name: "losses", value: 3 }, { name: "pointsFor", value: 10 }, { name: "pointsAgainst", value: 8 },
      { name: "pointDifferential", value: 2 }, { name: "points", value: 9 }],
    note: { description: "" } });
  const standingsFor = (id) => ({ children: [{ name: "Group A", standings: { entries: NAMES[id].map((en, i) => entry(String(i + 1), en, i + 1)) } }], seasons: [{ year: 2026 }] });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/cxg_test" });
    if (u.includes("example.com/make2")) return new Response("ok", { status: 200 });
    if (u.includes("caf.champions/standings")) return jsonResp(standingsFor("cafcl"));
    if (u.includes("caf.confed/standings")) return jsonResp(standingsFor("cafcc"));
    return new Response("{}", { status: 404 });
  };
  const env = fakeEnv(seeds, { ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  let r = null, threw = null;
  try { r = await cupsTick(env, { now: NOW, force: true }); } catch (e) { threw = e; }
  check("(B) cupsTick returns normally (comp 1 throw contained)", !threw && r && r.ran === true,
    threw ? "threw " + threw.constructor.name + ": " + threw.message : JSON.stringify(r));
  const out = (r && r.out) || [];
  check("(B) out carries a 'cup tick error …' skip for comp 1 (" + firstId + ")",
    out.some((e) => e.id === firstId && typeof e.skip === "string" && e.skip.startsWith("cup tick error")), JSON.stringify(out).slice(0, 400));
  const sealed = JSON.parse((await env.STATE.get("cxg:" + secondId)) || "{}");
  check("(B) comp 2 (" + secondId + ") still posts (cxg sealed k.A=6)", sealed.k && sealed.k.A === 6, JSON.stringify(sealed));
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
