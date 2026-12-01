// test-port-wg45-album-2026-12-01.mjs — Port of kahwa-worker PR #105 to kahwa-goalbot:
//   wg45-F03 (cupsTick crest-prep fallback) + wg46-F02 (albDrain / t2RoundAlbum
//   `scorers` diagnostic field: "ok" | "missing" | "none").
// Authority: Momo 1 Dec 2026 08:48 CET: "كمّل، افتح الـ 8 PRs".
// Run: node test-port-wg45-album-2026-12-01.mjs  (stubbed fetch + in-memory
// STATE, no live calls; exit 1 on any FAIL). All live-shape cases FAIL on
// pristine main 72b3d015 and PASS with the fix.
import { albDrain, t2RoundAlbum, cupsTick } from "./worker.js";
import { readFile } from "node:fs/promises";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const eq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));

// ---------- mock env (same pattern as test-luna-g3-albums-awards.mjs) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  // CARD_TEMPLATE "legacy": t2RoundAlbum must take the t2Render path, not the
  // emerald end-round path (EMERALD_ON is true unless CARD_TEMPLATE=legacy).
  // STORY_PLAN "false": publishAlbum must not run postStory in these tests.
  return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", CARD_TEMPLATE: "legacy", STORY_PLAN: "false", ...vars, STATE, _store: store };
}
const IMG = "https://res.cloudinary.com/kahwa/image/upload/v1/table.jpg";
const MSG = "جدول الدوري الإنجليزي بعد الجولة الخامسة\n\n#الدوري_الإنجليزي";

// ---------- fetch stub ----------
let espnStatsMode = "ok"; // "ok" (5 leaders) | "empty" (no leaders -> capture null)
const leaders = (name, team, teamId, value) => ({ athlete: { displayName: name, team: { id: teamId } }, value });
const STATS_OK = { stats: [{ name: "goalsLeaders", leaders: [
  leaders("Erling Haaland", "Manchester City", "359", 14),
  leaders("Mohamed Salah", "Liverpool", "364", 11),
  leaders("Alexander Isak", "Liverpool", "364", 9),
  leaders("Bukayo Saka", "Arsenal", "359", 8),
  leaders("Cole Palmer", "Chelsea", "363", 8),
] }] };
const mkEntry = (id, name, rank, pts) => ({ team: { id: String(id), displayName: name, logos: [] },
  stats: [{ name: "rank", value: rank }, { name: "gamesPlayed", value: 3 }, { name: "wins", value: 2 }, { name: "ties", value: 1 }, { name: "losses", value: 0 }, { name: "pointsFor", value: 5 }, { name: "pointsAgainst", value: 2 }, { name: "pointDifferential", value: 3 }, { name: "points", value: pts }] });
const STANDINGS_CONFED = { seasons: [{ year: 2026 }], children: [
  { name: "Group A", standings: { entries: [mkEntry(101, "Al Ahly", 1, 7), mkEntry(102, "Espérance de Tunis", 2, 5), mkEntry(103, "Wydad AC", 3, 4), mkEntry(104, "Mamelodi Sundowns", 4, 1)] } },
  { name: "Group B", standings: { entries: [mkEntry(201, "Zamalek", 1, 7), mkEntry(202, "RS Berkane", 2, 5), mkEntry(203, "Simba SC", 3, 4), mkEntry(204, "Orlando Pirates", 4, 1)] } },
] };
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("api.buffer.com")) return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }), text: async () => "" };
  if (u.includes("fotmob.com")) return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
  if (u.includes("/statistics")) return { ok: true, status: 200, json: async () => (espnStatsMode === "ok" ? STATS_OK : { stats: [] }), text: async () => "" };
  if (u.includes("/standings")) {
    if (u.includes("caf.champions")) return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
    if (u.includes("caf.confed")) return { ok: true, status: 200, json: async () => STANDINGS_CONFED, text: async () => "" };
  }
  if (u.includes("/scoreboard")) return { ok: true, status: 200, json: async () => ({ events: [] }), text: async () => "" };
  if (u.includes("api.cloudinary.com")) return { ok: true, status: 200, json: async () => ({ public_id: "stub_ok" }), text: async () => "" };
  throw new Error("live fetch forbidden in this test: " + u);
};

const SRC = await readFile(new URL("./worker.js", import.meta.url), "utf8");

// ================= (a) cupsTick: first group standings err -> crest prep runs for the second group =================
console.log("== (a) cupsTick wg45-F03: err on first group must continue, not break ==");
{
  // cafcl + cafcc are the two clubs group comps in-window on 1 Dec 2026.
  // now = 12:00 Algiers -> rot = floor(now/900000) % 2 must be 0 so order is
  // [cafcl, cafcc] (cafcl first = the failing one).
  let now = Date.UTC(2026, 11, 1, 11, 0, 0);
  while (Math.floor(now / 900000) % 2 !== 0) now += 900000;
  check("precondition: rot is 0 (order [cafcl, cafcc])", Math.floor(now / 900000) % 2 === 0);
  const bucket = Math.floor((now + 3600000) / 21600000);
  const env = makeEnv({});
  await env.STATE.put("cxact:" + bucket, JSON.stringify(["cafcl", "cafcc"]));
  let r, threw = null;
  try { r = await cupsTick(env, { force: true, now }); } catch (e) { threw = e; }
  check("cupsTick does not throw", !threw, threw ? threw.message : "");
  check("cupsTick ran", r && r.ran === true, JSON.stringify(r));
  check("both group ticks skipped (no done matches)", r && r.out.filter((x) => x.skip === "no done matches").length === 2, JSON.stringify(r && r.out));
  check("nothing posted (crest branch reached)", r && !r.out.some((x) => x.kind), JSON.stringify(r && r.out));
  // Crest prep for the SECOND group (cafcc): its first 3 rows get crest: keys.
  // The first group (cafcl) must get none — its standings fetch errored.
  eq("crest prep ran for 2nd group team 101", await env.STATE.get("crest:101"), "none");
  eq("crest prep ran for 2nd group team 102", await env.STATE.get("crest:102"), "none");
  eq("crest prep ran for 2nd group team 103", await env.STATE.get("crest:103"), "none");
  eq("crest prep did NOT run for 1st group (no crest:201)", await env.STATE.get("crest:201"), null);
  check("source pin: cupsTick continues on standings err", SRC.includes("if (S.err) continue; await cxCrestPrep(env, S.groups.flatMap((g) => g.rows), 3); break;"));
}

// ================= (b/c/d) albDrain scorers diagnostic =================
console.log("== (b/c/d) albDrain wg46-F02: scorers is ok/missing/none ==");
const putAlb = async (env, item) => { await env.STATE.put("albq", JSON.stringify([item])); };
{
  // (d) no scorersLg -> "none"
  espnStatsMode = "ok";
  const env = makeEnv({});
  const t0 = Date.now();
  await putAlb(env, { key: "t2r:eng.1:5:wg45d", images: [IMG], message: MSG, made: t0, due: 0 });
  const d = await albDrain(env, t0, true);
  eq("(d) no scorersLg -> scorers none", d && d.scorers, "none");
  eq("(d) dry still reports via dry", d && d.via, "dry");
}
{
  // (b) scorersLg + no 2nd image + capture null (ESPN returns no leaders) -> "missing"
  espnStatsMode = "empty";
  const env = makeEnv({});
  const t0 = Date.now();
  await putAlb(env, { key: "t2r:eng.1:5:wg45b", images: [IMG], message: MSG, scorersLg: "eng.1", made: t0, due: 0 });
  const d = await albDrain(env, t0, true);
  eq("(b) scorersLg + capture null -> scorers missing", d && d.scorers, "missing");
  eq("(b) no 2nd image added", d && d.n, 1);
}
{
  // (c) scorersLg + no 2nd image + capture ok -> "ok", image appended, lead inserted
  espnStatsMode = "ok";
  const env = makeEnv({});
  const t0 = Date.now();
  await putAlb(env, { key: "t2r:eng.1:5:wg45c", images: [IMG], message: MSG, scorersLg: "eng.1", made: t0, due: 0 });
  const d = await albDrain(env, t0, true);
  eq("(c) scorersLg + capture ok -> scorers ok", d && d.scorers, "ok");
  eq("(c) 2nd image appended", d && d.n, 2);
  check("(c) lead inserted into message", typeof d.message === "string" && d.message.includes("هداف المسابقة"), String(d && d.message).slice(0, 200));
}
{
  // delivered (non-dry, Buffer ok) + permanent (bad_images) returns also carry scorers
  espnStatsMode = "ok";
  const env = makeEnv({});
  const t0 = Date.now();
  await putAlb(env, { key: "t2r:eng.1:5:wg45e", images: [IMG], message: MSG, made: t0, due: 0 });
  const d = await albDrain(env, t0);
  eq("delivered: via chain", d && d.via, "chain");
  eq("delivered: scorers none (no scorersLg)", d && d.scorers, "none");
  const env2 = makeEnv({});
  await putAlb(env2, { key: "t2r:eng.1:5:wg45f", images: ["https://example.com/not-cloudinary.jpg"], message: MSG, made: t0, due: 0 });
  const p = await albDrain(env2, t0);
  eq("permanent: via bad_images", p && p.via, "bad_images");
  eq("permanent: scorers none", p && p.scorers, "none");
  // source pin: all five post-publish returns thread scorers
  const n = (SRC.match(/scorers, \.\.\.res/g) || []).length;
  check("source pin: scorers threaded into all 5 post-publish returns", n === 5, "found " + n);
}

// ================= (e) t2RoundAlbum publish path returns scorers =================
console.log("== (e) t2RoundAlbum wg46-F02: publish-path out entry carries scorers ==");
{
  espnStatsMode = "ok";
  const env = makeEnv({});
  const now = Date.UTC(2026, 11, 1, 11, 0, 0); // 12:00 Algiers -> holdUntil 0 -> publish path, not queued
  const C = { key: "eng.1", uefa: false, ar: "الدوري الإنجليزي", lg: "eng.1" };
  const row = { id: "1", ar: "ليفربول", rank: 1, P: 4, W: 3, D: 1, L: 0, GF: 8, GA: 4, GD: 4, PTS: 10, note: "", logo: "" };
  const T = { rows: [row], n: 4, sig: "sigtest123", psig: "" };
  const out = [];
  let ok = null, threw = null;
  try { ok = await t2RoundAlbum(env, C, T, "round", false, out, "test", null, now); } catch (e) { threw = e; }
  check("t2RoundAlbum does not throw", !threw, threw ? threw.message : "");
  eq("t2RoundAlbum returns true (published)", ok, true);
  const entry = out.find((x) => x.kind === "round_album");
  check("out has a round_album entry", !!entry, JSON.stringify(out));
  eq("t2RoundAlbum out entry scorers ok", entry && entry.scorers, "ok");
  eq("t2RoundAlbum out entry has 2 images", entry && entry.images && entry.images.length, 2);
  check("source pin: t2RoundAlbum out.push carries scorers", SRC.includes('scorers: S ? "ok" : (item.scorersLg ? "missing" : "none")'));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
