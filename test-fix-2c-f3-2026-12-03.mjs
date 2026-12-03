// test-fix-2c-f3-2026-12-03.mjs — Task 2 (fix-2c-designs) F3: FIFA edition confirm.
// Base: kahwa-goalbot main cf005b08. Covers COMPARISON.md §12 tests 1, 2, 3-6,
// 6b (stale-replay), 7. Test 9 is NOT here: F5 is HELD (3-way split —
// Opus verified-flag vs GPT-v1 pending-marker vs GPT-v2 log-only, PR #78) and
// no F5 code is applied in this batch. Test 7 documents F4's already-live
// season-scoped key (no code change). Test 1 adapted: mif1/msf1 expect ""
// (HEIF §10.1 / B6 not applied); the rest documents live WebP/AVIF behaviour.
// Run: node test-fix-2c-f3-2026-12-03.mjs (stubbed fetch + in-memory STATE, no live calls).
import { firstGoodImage, rankingTick, fifaRankingFetch, sha16, uefaPotwParse,
  endroundZonesFromNotes, endroundPayloadFromT2, totwCaption, guardFlush } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const eq = (name, got, want) => ok(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));

// ---------- mock env (recording Map KV + STATE.raw + putBatched) ----------
function makeEnv(vars = {}, opts = {}) {
  const store = new Map();
  const ops = [];
  const puts = [];
  const STATE = {
    get: async (k, t) => {
      ops.push("get:" + k);
      const v = store.has(k) ? store.get(k) : null;
      if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    put: async (k, v, o) => { ops.push("put:" + k); puts.push([k, String(v), o || null]); store.set(k, String(v)); },
    delete: async (k) => { ops.push("delete:" + k); store.delete(k); },
    putBatched: async (k, v) => { ops.push("putBatched:" + k); store.set(k, String(v)); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", ...vars, STATE, _store: store, _ops: ops, _puts: puts };
}
const putOpts = (env, key) => { const p = env._puts.filter((x) => x[0] === key); return p.length ? p[p.length - 1][2] : null; };
const hasPut = (env, key) => env._puts.some((x) => x[0] === key);
const getPut = (env, key) => { const p = env._puts.filter((x) => x[0] === key); return p.length ? p[p.length - 1][1] : null; };
async function drainGuards() {
  const env = makeEnv({});
  await guardFlush(env);
  try { return JSON.parse((await env.STATE.get("guard:log")) || "[]"); } catch { return []; }
}
const hasGuard = (rows, what) => rows.some((r) => r && r.what === what);

// ---------- fetch stub ----------
let wikiDay = 22;
let wikiPtsSpain = 1877.5; // tweak to change the rows hash (test 5 / 6b)
const WIKI_ROWS = () => [
  ["Spain", 1, 0, wikiPtsSpain], ["Argentina", 2, 0, 1873], ["France", 3, 1, 1870],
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
const wikiContent = () => `data.updated = { day = ${wikiDay}, month = 'November', year = 2026 }\ndata.next = { day = 18, month = 'December', year = 2026 }\n${WIKI_ROWS()}`;
let imgMode = {}; // url -> {ct, bytes}
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("api.buffer.com")) {
    return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }), text: async () => "" };
  }
  if (u.includes("inside.fifa.com")) return { ok: true, status: 200, text: async () => "<html>no bid</html>", json: async () => ({}) };
  if (u.includes("wikipedia.org")) return { ok: true, status: 200, json: async () => ({ query: { pages: [{ revisions: [{ slots: { main: { content: wikiContent() } } }] }] } }), text: async () => "" };
  if (imgMode[u]) {
    const m = imgMode[u];
    return { ok: true, status: 200, headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? m.ct : "") }, arrayBuffer: async () => m.bytes.buffer.slice(m.bytes.byteOffset, m.bytes.byteOffset + m.bytes.byteLength), text: async () => "" };
  }
  throw new Error("live fetch forbidden in this test: " + u);
};
const imgResp = (ct, bytes) => ({ ct, bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes) });
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const WEBP = [..."RIFF".split("").map((c) => c.charCodeAt(0)), 0, 0, 0, 0, ..."WEBP".split("").map((c) => c.charCodeAt(0))];
const AVIF = [0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66];
const MIF1 = [0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31];
const MSF1 = [0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x73, 0x66, 0x31];

// ==================== Test 1 (ADAPTED): isImg fixtures via firstGoodImage ====================
// mif1/msf1 expect "" — HEIF (§10.1, B6) is NOT applied in this batch.
{
  const env = {};
  const cases = [
    ["jpeg", "image/jpeg", JPEG, true], ["png", "image/png", PNG, true],
    ["webp", "image/webp", WEBP, true], ["avif", "image/avif", AVIF, true],
    ["mif1", "image/heif", MIF1, false], ["msf1", "image/heif-sequence", MSF1, false],
    ["html-error", "text/html", [..."<!DOCTYPE html><html>".split("").map((c) => c.charCodeAt(0))], false],
    ["trunc-webp-10b", "image/webp", WEBP.slice(0, 10), false],
  ];
  for (const [name, ct, bytes, accepted] of cases) {
    const url = "https://example.com/t1-" + name;
    imgMode = { [url]: imgResp(ct, bytes) };
    const got = await firstGoodImage([url], env);
    ok("T1 isImg " + name + (accepted ? " accepted" : " rejected (\"\")"), accepted ? got === url : got === "", "got " + JSON.stringify(got));
  }
  imgMode = {};
}

// ==================== Test 2: chain continues past unknown-magic #1 ====================
{
  const env = {};
  const u1 = "https://example.com/t2-unknown.webp";
  const u2 = "https://example.com/t2-good.jpg";
  const u3 = "https://example.com/t2-third.jpg";
  imgMode = {
    [u1]: imgResp("image/webp", [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x58, 0x58, 0x58, 0x58]), // RIFF....XXXX: image/* but unknown magic
    [u2]: imgResp("image/jpeg", JPEG),
    [u3]: imgResp("image/jpeg", JPEG),
  };
  const got = await firstGoodImage([u1, u2, u3], env);
  eq("T2 chain: unknown-magic #1 skipped, valid JPEG #2 returned", got, u2);
  imgMode = {};
}

// ==================== Tests 3-6: ranking confirm gate (wiki leg) ====================
const MIN = 60 * 1000;
{
  // T3 — first sight: no pending, no claim, no post.
  wikiDay = 22; wikiPtsSpain = 1877.5;
  const env = makeEnv({});
  await drainGuards();
  const out = await rankingTick(env, {});
  eq("T3 first sight: reason edition_unconfirmed", out && out.reason, "edition_unconfirmed");
  ok("T3 first sight: not posted", out && out.posted !== true, JSON.stringify(out));
  ok("T3 first sight: ranking:pending written (7d TTL)", hasPut(env, "ranking:pending") && putOpts(env, "ranking:pending") && putOpts(env, "ranking:pending").expirationTtl === 7 * 86400, JSON.stringify(putOpts(env, "ranking:pending")));
  ok("T3 first sight: no claim taken", !hasPut(env, "ranking:2026-11-22"), JSON.stringify(env._puts.map((p) => p[0])));
  ok("T3 first sight: no seal written", !hasPut(env, "ranking:last"));
  const rows3 = await drainGuards();
  ok("T3 first sight: ranking_edition_unconfirmed logged", hasGuard(rows3, "ranking_edition_unconfirmed"), JSON.stringify(rows3.map((r) => r.what)));

  // T4 — same iso+hash, 10 min later: still settling, no claim.
  const pend4 = JSON.parse((await env.STATE.get("ranking:pending")) || "null");
  if (pend4) await env.STATE.put("ranking:pending", JSON.stringify({ ...pend4, firstSeen: Date.now() - 10 * MIN }));
  const out4 = await rankingTick(env, {});
  eq("T4 same iso+hash 10 min: reason edition_settling", out4 && out4.reason, "edition_settling");
  ok("T4 same iso+hash 10 min: no claim taken", !hasPut(env, "ranking:2026-11-22"));

  // T5 — hash changed (Spain pts moved): pending overwritten, no publish.
  wikiPtsSpain = 1877.6;
  await drainGuards();
  const out5 = await rankingTick(env, {});
  eq("T5 hash changed: reason edition_unconfirmed", out5 && out5.reason, "edition_unconfirmed");
  ok("T5 hash changed: no claim taken", !hasPut(env, "ranking:2026-11-22"));
  const pend5 = JSON.parse((await env.STATE.get("ranking:pending")) || "null");
  ok("T5 hash changed: pending hash differs from T3 hash", pend5 && pend5.hash && pend4 && pend5.hash !== pend4.hash, "old=" + (pend4 && pend4.hash) + " new=" + (pend5 && pend5.hash));
  const rows5 = await drainGuards();
  ok("T5 hash changed: ranking_edition_unconfirmed logged (hash_moved)", hasGuard(rows5, "ranking_edition_unconfirmed"), JSON.stringify(rows5.map((r) => r.what)));

  // T6 — same (changed) iso+hash, 50 min later: proceeds to claim + publish, seal carries rowsHash.
  const pend6 = JSON.parse((await env.STATE.get("ranking:pending")) || "null");
  if (pend6) await env.STATE.put("ranking:pending", JSON.stringify({ ...pend6, firstSeen: Date.now() - 50 * MIN }));
  const out6 = await rankingTick(env, {});
  ok("T6 same iso+hash 50 min: posted", out6 && out6.ok === true && out6.posted === true, JSON.stringify(out6));
  ok("T6 same iso+hash 50 min: claim taken", hasPut(env, "ranking:2026-11-22"));
  const seal6 = JSON.parse(getPut(env, "ranking:last") || "null");
  ok("T6 seal carries rowsHash == pending hash", seal6 && pend6 && seal6.rowsHash === pend6.hash, JSON.stringify(seal6));
  ok("T6 seal updated is the edition iso", seal6 && seal6.updated === "2026-11-22", JSON.stringify(seal6));
  wikiPtsSpain = 1877.5;
}

// ==================== Test 6b: GPT stale-replay guard ====================
{
  wikiDay = 24; wikiPtsSpain = 1877.5;
  const env = makeEnv({});
  const d = await fifaRankingFetch(env); // wiki leg (FIFA leg returns no bid)
  ok("T6b precondition: wiki leg returns rowsHash", d && typeof d.rowsHash === "string" && d.rowsHash.length > 0, JSON.stringify(d && d.rowsHash));
  // Previous seal: OLD iso, SAME fingerprint — endpoint re-serving the old table.
  await env.STATE.put("ranking:last", JSON.stringify({ updated: "2026-11-10", kind: "official", postedAt: new Date().toISOString(), top1: "Spain", via: "buffer:test", rowsHash: d.rowsHash, src: "wiki" }));
  await env.STATE.put("ranking:pending", JSON.stringify({ iso: d.updated.iso, hash: d.rowsHash, firstSeen: Date.now() - 50 * MIN }));
  await drainGuards();
  const out = await rankingTick(env, {});
  eq("T6b stale replay: reason edition_stale_replay", out && out.reason, "edition_stale_replay");
  ok("T6b stale replay: no claim taken", !hasPut(env, "ranking:" + d.updated.iso), JSON.stringify(env._puts.map((p) => p[0])));
  ok("T6b stale replay: no post", out && out.posted !== true, JSON.stringify(out));
  const rowsB = await drainGuards();
  ok("T6b stale replay: ranking_edition_stale_replay logged", hasGuard(rowsB, "ranking_edition_stale_replay"), JSON.stringify(rowsB.map((r) => r.what)));
  // A read with a changed hash proceeds: seed pending with the NEW hash, old firstSeen.
  wikiPtsSpain = 1877.4;
  const d2 = await fifaRankingFetch(env);
  ok("T6b changed hash differs", d2 && d2.rowsHash !== d.rowsHash, (d2 && d2.rowsHash) + " vs " + d.rowsHash);
  await env.STATE.put("ranking:pending", JSON.stringify({ iso: d2.updated.iso, hash: d2.rowsHash, firstSeen: Date.now() - 50 * MIN }));
  const out2 = await rankingTick(env, {});
  ok("T6b changed hash: proceeds to claim + publish", out2 && out2.ok === true && out2.posted === true, JSON.stringify(out2));
  wikiPtsSpain = 1877.5;
}

// ==================== Test 7: F4 documents already-live season-scoped key ====================
{
  const html = `<h2>Player of the Week</h2><h3>Matchday 5</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
  const rounds = uefaPotwParse(html);
  ok("T7 potw parse: round 5 found, winner Gordon", rounds && rounds[5] && rounds[5].name === "Anthony Gordon", JSON.stringify(rounds && rounds[5]));
  ok("T7 potw parse: rounds carry no season field by design", rounds && rounds[5] && !("season" in rounds[5]), JSON.stringify(rounds && rounds[5]));
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  ok("T7 dedupe key is season-scoped awards:potw:${AWARDS_SEASON}:${rnd.round}",
    src.includes("`awards:potw:${AWARDS_SEASON}:${rnd.round}`"), "key template not found");
  ok("T7 AWARDS_SEASON const exists (2026-27)", src.includes('AWARDS_SEASON = "2026-27"') || src.includes("AWARDS_SEASON = '2026-27'"));
}


console.log(`\nTOTAL pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
