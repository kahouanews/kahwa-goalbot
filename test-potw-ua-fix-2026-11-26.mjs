// test-potw-ua-fix-2026-11-26.mjs — POTW 520 fix (Momo order 26 Nov 2026
// "حل الامر الان جذريا"): the goalbot's Chrome desktop User-Agent was itself
// the cause of the UEFA 520. uefa.com's Cloudflare edge returns HTTP 520 for
// ANY UA starting "Mozilla/5.0" from cloud egress IPs — proven 26 Nov 2026 by
// a 9-way header matrix run from Workers egress (Chrome 120/126, Firefox 132,
// bare "Mozilla/5.0" all 520; no UA or "KahwaBot/1.0" all 200; Accept is
// innocent). The fix: uefaPotwFetch now sends "KahwaBot/1.0".
// Run: node test-potw-ua-fix-2026-11-26.mjs  (from the repo root; the MD5
// oracle fixture fixtures-md5-totw-min.json sits beside this file).
//
// Fixture provenance: HUB_HTML is the SAME saved hub fixture as
// test-weekly-awards-2026-11-26.mjs — live UEFA hub article, 26 Nov 2026
// 17:05 UTC (MD1 Ferran Torres, MD2 Barcola, MD3 Foden, MD4 Douvikas) + the
// MD5 line (Gordon) SYNTHETIC in the hub's exact shape, because the live hub
// had not listed MD5 yet (it lags ~1 day); the MD5 winner is verified from
// UEFA's official social announcement + 3 outlets. The 520 body
// ("error code: 520\n", 16 bytes) is the exact body Workers egress received.
//
// Contract under test:
//   uefaPotwFetch(env): sends NO Mozilla/5.0 UA (regression test for the bug);
//     200 + hub HTML -> rounds incl. MD5 Gordon; 520 -> {err:"potw_hub_http_520"};
//     other non-OK -> {err:"potw_hub_http_<status>"}; no "Matchday" ->
//     {err:"potw_hub_no_matchday"}; fetch throws -> {err:"potw_hub_fetch_..."}.
//   awardsTick(env, {dry:true}) with a 520 hub: potw fails closed
//     (err potw_hub_http_520, NO dedupe key, NO post), TOTW still posts 11/11.
import { uefaPotwFetch, awardsTick } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));

// ---------- mock env (v98 pattern: Map KV + STATE.raw) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}

// ---------- worker-helper stubs (exist in worker.js scope once integrated) ----------
globalThis.tagify = (s) => String(s || "");
globalThis.cardImageFor = async () => "";
globalThis.guardLog = async () => {};
globalThis.isBanned = () => false;
globalThis.dayCap = async () => true;
globalThis.claimOnce = async () => true;
globalThis.unclaim = async () => {};
globalThis.bufferPost = async () => true;
globalThis.makeAccept = async () => ({ accepted: false });

// ---------- fixtures ----------
const HUB_HTML = `<h2>Player of the Week</h2>
<h3>Matchday 1</h3><p>Ferran Torres (<b>Paris</b> 6-1 S. Bratislava)</p>
<h3>Matchday 2</h3><p>Bradley Barcola (LASK 3-6 <b>Liverpool</b>)</p>
<h3>Matchday 3</h3><p>Phil Foden (<b>Manchester City</b> 5-1 AEK Athens)</p>
<h3>Matchday 4</h3><p>Tasos Douvikas (Lens 1-9 <b>Como</b>)</p>
<h3>Matchday 5</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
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
const leaguesPayload = {
  fixtures: {
    fixtureInfo: { activeRound: { roundId: "6" } },
    allMatches: md5.matches.map((m) => ({ id: m.id, round: "5" })),
  },
};

// Hub mock modes: "ok" | "520" | "403" | "no-matchday" | "throw".
let hubMode = "ok";
let lastUefaHeaders = null;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("uefa.com")) {
    lastUefaHeaders = (opts && opts.headers) || null;
    if (hubMode === "520") return { ok: false, status: 520, text: async () => "error code: 520\n", json: async () => { throw new Error("not json"); } };
    if (hubMode === "403") return { ok: false, status: 403, text: async () => "", json: async () => ({}) };
    if (hubMode === "no-matchday") return { ok: true, status: 200, text: async () => "<html><body>hello</body></html>", json: async () => { throw new Error("not json"); } };
    if (hubMode === "throw") throw new Error("network down");
    return { ok: true, status: 200, text: async () => HUB_HTML, json: async () => { throw new Error("not json"); } };
  }
  if (u.includes("fotmob.com/api/data/leagues")) return { ok: true, status: 200, json: async () => leaguesPayload, text: async () => JSON.stringify(leaguesPayload) };
  if (u.includes("matchDetails?matchId=")) {
    const id = new URL(u).searchParams.get("matchId");
    const det = md5Details[md5.matches.findIndex((m) => m.id === String(id))] || null;
    return det ? { ok: true, status: 200, json: async () => det, text: async () => JSON.stringify(det) } : { ok: false, status: 404, json: async () => ({}), text: async () => "" };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
};

// ---------- 1. the fix: no Mozilla UA is sent to uefa.com ----------
{
  const env = makeEnv({});
  hubMode = "ok";
  const res = await uefaPotwFetch(env);
  checkEq("fetch returns rounds", !!res.rounds, true);
  checkEq("fetch md5 winner is Gordon", res.rounds[5] && res.rounds[5].name, "Anthony Gordon");
  checkEq("fetch md5 club", res.rounds[5] && res.rounds[5].club, "Barcelona");
  checkEq("fetch md5 scoreWin", res.rounds[5] && res.rounds[5].scoreWin, "4-1");
  const ua = lastUefaHeaders && (lastUefaHeaders["user-agent"] || lastUefaHeaders["User-Agent"] || "");
  checkEq("ua sent is KahwaBot/1.0", ua, "KahwaBot/1.0");
  check("ua does NOT start with Mozilla/5.0 (the 520 trigger)", typeof ua === "string" && !ua.startsWith("Mozilla/5.0"), ua);
  // Source-level pin: the UEFA_UA definition itself must not carry a browser UA
  // (other fetches in worker.js legitimately use Mozilla/5.0 — scope is UEFA only).
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const m = /const UEFA_UA = \{[^;]*\};/.exec(src);
  check("UEFA_UA definition exists", !!m, "");
  check("UEFA_UA definition has no Mozilla", !!m && !/Mozilla/.test(m[0]), m ? m[0].slice(0, 200) : "");
  check("UEFA_UA definition has KahwaBot/1.0", !!m && /KahwaBot\/1\.0/.test(m[0]), "");
}

// ---------- 2. fail-closed on fetch failures ----------
{
  const env = makeEnv({});
  hubMode = "520";
  const r520 = await uefaPotwFetch(env);
  checkEq("520 -> potw_hub_http_520", r520.err, "potw_hub_http_520");
  hubMode = "403";
  const r403 = await uefaPotwFetch(env);
  checkEq("403 -> potw_hub_http_403", r403.err, "potw_hub_http_403");
  hubMode = "no-matchday";
  const rnm = await uefaPotwFetch(env);
  checkEq("no Matchday -> potw_hub_no_matchday", rnm.err, "potw_hub_no_matchday");
  hubMode = "throw";
  const rth = await uefaPotwFetch(env);
  check("throw -> potw_hub_fetch_...", typeof rth.err === "string" && rth.err.startsWith("potw_hub_fetch_"), rth.err);
  hubMode = "ok";
}

// ---------- 3. tick level: 520 hub fails POTW closed, TOTW still posts ----------
{
  const env = makeEnv({});
  hubMode = "520";
  const out = await awardsTick(env, { dry: true });
  checkEq("tick dry ok", out.ok, true);
  checkEq("tick round = 5", out.round, 5);
  checkEq("tick potw err is 520", out.potw && out.potw.err, "potw_hub_http_520");
  checkEq("tick totw dry xi 11 despite 520", out.totw && out.totw.xi && out.totw.xi.length, 11);
  checkEq("tick dry wrote no state", env._store.size, 0);
  // And with the hub healthy the same tick returns the MD5 winner.
  hubMode = "ok";
  const out2 = await awardsTick(env, { dry: true });
  checkEq("tick potw dry winner with hub ok", out2.potw && out2.potw.winner && out2.potw.winner.name, "Anthony Gordon");
  checkEq("tick totw dry xi 11 with hub ok", out2.totw && out2.totw.xi && out2.totw.xi.length, 11);
  checkEq("tick dry wrote no state (2nd run)", env._store.size, 0);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
