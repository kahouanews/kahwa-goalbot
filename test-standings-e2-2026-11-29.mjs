// test-standings-e2-2026-11-29.mjs — chunk-5 e2 (standingsRun) trio fixes (F-wave round 2, batch 1-B).
// Trio designs (28 Nov, convergent — e2-fix-design-{opus,gpt62,fable}-reply.md):
//   Fix 1 (P0-2): zone suffix keyed by the group LETTER, not the array index:
//     suf `:${zn ? "ABCDEF".indexOf(zn) : ci}` — preserves existing :0/:1 seals.
//     (Fable's :A/:B rejected — breaks seals; GPT-6.2's charCodeAt(0)-65 rejected — :NaN when zn is empty.)
//   Fix 2 (P0-3): non-date Wikipedia |update= no longer blocks the table forever:
//     Number.isFinite(upd) gate — the 2h settle still applies.
//   Fix 3 (P1-4): unmapped playoff stage fails closed (skip + guardLog st_playoff_unmapped, NO seal).
//     NOTE: unreachable through the live feed today — stPlayoffKey returns only the four known keys and
//     ST_PLAYOFF_NEXT maps each to a mapped key or null. The guard fires only on a future config drift
//     (a stage added to ST_PLAYOFF_NEXT without ST_PLAYOFF_AR). Tested source-level (§C, precedent:
//     test-algeria-ko-loop-2026-11-28 §H, test-audit-e1-score-keys-2026-11-27 §F); the mapped-stage
//     path is covered by test-standings-playoff-round-2026-11-26.mjs.
//   Fix 4 (P1-5): ESPN standings fetch checks r.ok + Array.isArray(j.children) (guardLog st_standings_fetch)
//     + empty-children guard (guardLog standings_empty, skip "standings empty").
// Covers: (a) swapped children order keeps :0 on Group A; no-letter child falls back to ci (never :NaN);
// (b) "complete" update= posts, stale date still blocks, fresh date passes; (c) guard present + positioned
// before both ST_PLAYOFF_AR[nextKey] uses, no seal in the guard; (d) HTTP 500 / missing children / empty
// children all skip visibly with guard rows (no silent zero tables).
import { standingsRun, guardFlush } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const LAST_FT = NOW - 5 * H; // last finished match 5h ago (settled, >118 min)
const LAST_FT_DAY = ymd(new Date(LAST_FT));
const STALE_DAY = iso(NOW - 3 * 24 * H).slice(0, 10); // dashed ISO — Date.parse("20261126") is NaN, which would (correctly, per Fix 2) pass the gate; the stale-date test needs a REAL parseable date
const TODAY = iso(NOW).slice(0, 10);

function fakeEnv() {
  const m = new Map();
  return {
    TABLE_V2: "true", ENABLED: "true", TABLE_V2_CRON: "slot",
    STATE: {
      _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); },
    },
  };
}
async function readGuard(env) { // flush the module-level GUARD_BUF into this env, read the rows back
  await guardFlush(env);
  return JSON.parse((await env.STATE.get("guard:log")) || "[]");
}
const standingsPosts = (out) => out.filter((o) => o.kind === "standings");

// ---------- fake fetch (mirrors test-standings-playoff-round-2026-11-26) ----------
const sbEv = (home, away, state, ms) => ({
  id: "e" + home + away, date: iso(ms), status: { type: { state } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: home } },
    { homeAway: "away", team: { displayName: away } } ] }],
});
const SB = {
  "arg.1": { events: [sbEv("Boca Juniors", "Independiente Rivadavia", "post", LAST_FT), sbEv("Rosario Central", "San Lorenzo", "post", LAST_FT - 2 * H)] },
  "bra.1": { events: [sbEv("Flamengo", "Palmeiras", "post", LAST_FT), sbEv("Botafogo", "São Paulo", "pre", NOW + 12 * H)] },
  "sau.1": { events: [] },
  "egy.1": { events: [] },
};
const stEnt = (name, rank, pts, gp) => ({ team: { displayName: name }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts },
  { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: 5 },
  { name: "wins", value: 3 }, { name: "ties", value: 1 }, { name: "losses", value: 1 },
  { name: "pointsFor", value: 9 }, { name: "pointsAgainst", value: 4 } ] });
const ARG_A = [stEnt("Instituto (Córdoba)", 1, 34, 16), stEnt("Boca Juniors", 2, 33, 16), stEnt("Vélez Sarsfield", 3, 28, 16), stEnt("Independiente", 7, 23, 16)];
const ARG_B = [stEnt("Rosario Central", 1, 34, 16), stEnt("Gimnasia La Plata", 3, 31, 16), stEnt("River Plate", 4, 26, 16), stEnt("Barracas Central", 5, 26, 16)];
let standingsMode = "normal"; // normal | http500 | nochildren | empty
let argChildren = "AB"; // AB | BA | AnoLetter
const STANDINGS = () => {
  const kids = argChildren === "BA"
    ? [{ name: "Group B", standings: { entries: ARG_B } }, { name: "Group A", standings: { entries: ARG_A } }]
    : argChildren === "AnoLetter"
    ? [{ name: "Group A", standings: { entries: ARG_A } }, { name: "League Table", standings: { entries: ARG_B } }]
    : [{ name: "Group A", standings: { entries: ARG_A } }, { name: "Group B", standings: { entries: ARG_B } }];
  return { "arg.1": { children: kids }, "bra.1": { children: [{ name: "2026", standings: { entries: [stEnt("Flamengo", 1, 70, 34), stEnt("Palmeiras", 2, 68, 34)] } }] } };
};
let wikiUpdate = STALE_DAY; // ALG wiki STALE by default (ALG must skip, so only ARG posts)
const wikiText = () => `{{#invoke:Sports table|main|style=WDL
|update=${wikiUpdate}
|team_order=JSK,MCA,CRB,ESS,JEB
|name_JSK=[[JS Kabylie]]
|win_JSK=6|draw_JSK=3|loss_JSK=1|gf_JSK=14|ga_JSK=4
|name_MCA=[[MC Alger]]
|win_MCA=5|draw_MCA=2|loss_MCA=2|gf_MCA=10|ga_MCA=4
|name_CRB=[[CR Belouizdad]]
|win_CRB=5|draw_CRB=2|loss_CRB=2|gf_CRB=9|ga_CRB=5
|name_ESS=[[ES Sétif]]
|win_ESS=4|draw_ESS=2|loss_ESS=3|gf_ESS=8|ga_ESS=7
|name_JEB=[[JS El Biar]]
|win_JEB=4|draw_JEB=0|loss_JEB=6|gf_JEB=10|ga_JEB=14
}}`;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  const body = (o, status = 200) => new Response(JSON.stringify(o), { status });
  if (u.includes("thesportsdb.com/api/v1/json/123/eventsday.php")) {
    const d = (u.match(/[?&]d=(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
    const isFtDay = d === iso(LAST_FT).slice(0, 10);
    return body({ events: isFtDay ? [{ idEvent: "1", dateEvent: d, strTime: iso(LAST_FT).slice(11, 19), intHomeScore: "1", intAwayScore: "1", strHomeTeam: "JS Kabylie", strAwayTeam: "MC Alger" }] : [] });
  }
  if (u.includes("thesportsdb.com")) return body({ events: null });
  if (u.includes("/scoreboard?dates=")) {
    const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || "";
    return body(SB[lg] || { events: [] });
  }
  if (u.includes("/standings")) {
    const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || "";
    if (lg === "arg.1" && standingsMode === "http500") return new Response("server error", { status: 500 });
    if (lg === "arg.1" && standingsMode === "nochildren") return body({});
    if (lg === "arg.1" && standingsMode === "empty") return body({ children: [] });
    return body(STANDINGS()[lg] || { children: [] });
  }
  if (u.includes("en.wikipedia.org") && u.includes("Algerian")) return body({ parse: { wikitext: wikiText() } });
  if (u.includes("en.wikipedia.org")) return body({ query: { pages: {} } });
  return body({}, 404);
};

async function settleSnapshots(env) { // run once to store snapshots, then age them 3h so the settle passes
  const out1 = await standingsRun(env, false, false);
  ok("settle: first run stores snapshots, posts nothing", standingsPosts(out1).length === 0, JSON.stringify(out1.map((o) => o.skip || o.kind)));
  for (const k of [...env.STATE._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env.STATE._m.get(k)); s.t = Date.now() - 3 * H; env.STATE._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
}

// ---------- §A Fix 1 (P0-2): suffix by group letter ----------
// A1: ESPN lists Group B FIRST — the :0 seal must still match Group A, not the first child.
{
  argChildren = "BA"; standingsMode = "normal"; wikiUpdate = STALE_DAY;
  const env = fakeEnv();
  await env.STATE.put("st:round:arg.1:0:16", "1"); // Group A round 16 already sealed under :0
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out).filter((p) => p.message.includes("الدوري الأرجنتيني"));
  ok("a1: exactly ONE arg post (Group B only)", posts.length === 1, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("a1: the post is Group B (المجموعة ب)", posts[0] && posts[0].message.includes("المجموعة ب"), posts[0]?.message);
  ok("a1: the post is NOT Group A", posts[0] && !posts[0].message.includes("المجموعة أ"), posts[0]?.message);
  ok("a1: Group A skipped as already posted round 16", out.some((o) => (o.skip || "") === "already posted round 16"), JSON.stringify(out.map((o) => o.skip || o.kind)));
  ok("a1: Group B round key written under :1", (await env.STATE.get("st:round:arg.1:1:16")) === "1");
  await guardFlush(env); // drain the module-level buffer (sau/egy standings_empty rows)
}

// A2: a child with no group letter falls back to the array index (ci) — never :NaN
// (pins the convergent Opus choice against the REJECTED GPT-6.2 charCodeAt(0)-65, which yields :NaN).
{
  argChildren = "AnoLetter"; standingsMode = "normal"; wikiUpdate = STALE_DAY;
  const env = fakeEnv();
  await settleSnapshots(env);
  const snapKeys = [...env.STATE._m.keys()].filter((x) => x.startsWith("st:snap:arg.1"));
  ok("a2: two arg snap keys", snapKeys.length === 2, JSON.stringify(snapKeys));
  ok("a2: no :NaN suffix (the rejected GPT-6.2 shape)", !snapKeys.some((k) => k.includes("NaN")), JSON.stringify(snapKeys));
  ok("a2: suffixes are :0 and :1 (ci fallback)", snapKeys.includes("st:snap:arg.1:0") && snapKeys.includes("st:snap:arg.1:1"), JSON.stringify(snapKeys));
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out).filter((p) => p.message.includes("الدوري الأرجنتيني"));
  ok("a2: both tables post (2 posts)", posts.length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("a2: one post is Group A, the other carries no zone label", posts.some((p) => p.message.includes("المجموعة أ")) && posts.some((p) => !p.message.includes("المجموعة")), JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  await guardFlush(env);
}

// ---------- §B Fix 2 (P0-3): non-date Wikipedia |update= ----------
// B1: update= "complete" (the real season-end value) — the table posts, never skipped forever.
{
  wikiUpdate = "complete"; standingsMode = "normal"; argChildren = "AB";
  const env = fakeEnv();
  await env.STATE.put("st:round:arg.1:0:16", "1");
  await env.STATE.put("st:round:arg.1:1:16", "1"); // seal ARG so only ALG posts
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out);
  ok("b1: no 'wiki not updated yet' skip for alg", !out.some((o) => o.id === "alg" && o.skip === "wiki not updated yet"), JSON.stringify(out.filter((o) => o.id === "alg")));
  ok("b1: ALG posts (الرابطة المحترفة الأولى)", posts.some((p) => p.message.includes("الرابطة المحترفة الأولى")), JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  await guardFlush(env);
}

// B2: a STALE date still blocks (the gate still works for real dates).
{
  wikiUpdate = STALE_DAY; standingsMode = "normal"; argChildren = "AB";
  const env = fakeEnv();
  const out = await standingsRun(env, false, false);
  ok("b2: stale date still skips 'wiki not updated yet'", out.some((o) => o.id === "alg" && o.skip === "wiki not updated yet"), JSON.stringify(out.filter((o) => o.id === "alg")));
  await guardFlush(env);
}

// B3: a FRESH date passes the gate (reaches the settle, snapshot written).
{
  wikiUpdate = TODAY; standingsMode = "normal"; argChildren = "AB";
  const env = fakeEnv();
  const out = await standingsRun(env, false, false);
  ok("b3: fresh date does NOT skip 'wiki not updated yet'", !out.some((o) => o.id === "alg" && o.skip === "wiki not updated yet"), JSON.stringify(out.filter((o) => o.id === "alg")));
  ok("b3: fresh date reaches the settle (snapshot written)", (await env.STATE.get("st:snap:alg")) !== null);
  await guardFlush(env);
}

// ---------- §C Fix 3 (P1-4): unmapped playoff stage — source-level ----------
// (Unreachable through the live feed today — see the header note. Precedent:
// test-algeria-ko-loop-2026-11-28 §H, test-audit-e1-score-keys-2026-11-27 §F.)
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const fnStart = src.indexOf("async function standingsRun");
  const fnEnd = src.indexOf("\nasync function ", fnStart + 10);
  const fn = src.slice(fnStart, fnEnd);
  const anchor = "const nextKey = poData.nextKey;";
  const guardCore = 'if (nextKey && !ST_PLAYOFF_AR[nextKey]) { await guardLog(env, "st_playoff_unmapped", "", [L.k, String(nextKey)]); out.push({ id: L.k, skip: `unmapped playoff stage ${nextKey}` }); continue; }';
  const ai = fn.indexOf(anchor);
  const gi = fn.indexOf(guardCore);
  const headUse = fn.indexOf("ST_PLAYOFF_AR[nextKey]", gi);
  ok("c1: unmapped-stage guard present in standingsRun", gi > 0, "guard idx=" + gi);
  ok("c2: guard sits right after the nextKey anchor, before the first ST_PLAYOFF_AR use", ai > 0 && gi > ai && headUse > gi, `anchor=${ai} guard=${gi} firstUse=${headUse}`);
  ok("c3: guard writes NO seal (no STATE.put / d1RoundPut on the guard line)", gi > 0 && !fn.slice(gi, fn.indexOf("\n", gi)).includes("STATE.put") && !fn.slice(gi, fn.indexOf("\n", gi)).includes("d1RoundPut"));
  ok("c4: the guard covers BOTH uses — no second unguarded ST_PLAYOFF_AR[nextKey] before it", (fn.slice(0, gi).match(/ST_PLAYOFF_AR\[nextKey\]/g) || []).length === 0);
}

// ---------- §D Fix 4 (P1-5): ESPN standings fetch ----------
// D1: HTTP 500 — visible skip + guard row (the old code's .json() path logged nothing).
{
  standingsMode = "http500"; argChildren = "AB"; wikiUpdate = STALE_DAY;
  const env = fakeEnv();
  const out = await standingsRun(env, false, false);
  ok("d1: 500 -> visible skip 'standings fetch' for arg.1", out.some((o) => o.id === "arg.1" && o.skip === "standings fetch"), JSON.stringify(out.filter((o) => o.id === "arg.1")));
  ok("d1: 500 -> NO arg standings post", !standingsPosts(out).some((p) => p.message.includes("الدوري الأرجنتيني")));
  const rows = await readGuard(env);
  ok("d1: 500 -> guard row st_standings_fetch for arg.1", rows.some((r) => r.what === "st_standings_fetch" && (r.issues || []).includes("arg.1")), JSON.stringify(rows.map((r) => r.what)));
}

// D2: HTTP 200 with NO children key — visible skip + guard row (old code: silent zero tables).
{
  standingsMode = "nochildren"; argChildren = "AB"; wikiUpdate = STALE_DAY;
  const env = fakeEnv();
  const out = await standingsRun(env, false, false);
  ok("d2: no-children body -> visible skip 'standings fetch' for arg.1", out.some((o) => o.id === "arg.1" && o.skip === "standings fetch"), JSON.stringify(out.filter((o) => o.id === "arg.1")));
  ok("d2: no-children body -> an out entry exists for arg.1 (no silent zero tables)", out.some((o) => o.id === "arg.1"));
  const rows = await readGuard(env);
  ok("d2: no-children body -> guard row st_standings_fetch for arg.1", rows.some((r) => r.what === "st_standings_fetch" && (r.issues || []).includes("arg.1")), JSON.stringify(rows.map((r) => r.what)));
}

// D3: HTTP 200 with EMPTY children — visible skip 'standings empty' + guard row.
{
  standingsMode = "empty"; argChildren = "AB"; wikiUpdate = STALE_DAY;
  const env = fakeEnv();
  const out = await standingsRun(env, false, false);
  ok("d3: empty children -> visible skip 'standings empty' for arg.1", out.some((o) => o.id === "arg.1" && o.skip === "standings empty"), JSON.stringify(out.filter((o) => o.id === "arg.1")));
  const rows = await readGuard(env);
  ok("d3: empty children -> guard row standings_empty for arg.1", rows.some((r) => r.what === "standings_empty" && (r.issues || []).includes("arg.1")), JSON.stringify(rows.map((r) => r.what)));
}

globalThis.fetch = realFetch;
console.log(`standings-e2: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
