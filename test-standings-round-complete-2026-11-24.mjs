// test-standings-round-complete-2026-11-24.mjs — standings round-complete fix
// (Momo: "بعد نهاية كل جولة"). Covers: round-complete gate (all finished vs
// live / pending / too-soon / stale), dedupe by round number, ARG two zones,
// ALG Wikipedia path (+ stale-wiki gate), and the no-repost migration for
// rounds ARG-16 / ALG-10 posted by the old daily code on 24 Nov 2026.
import { standingsRun, stRoundGate, stTableSig, tr, emeraldEndroundCard } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name, extra); } };

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const LAST_FT = NOW - 5 * H; // last finished match 5h ago (settled, >118 min)
const LAST_FT_DAY = ymd(new Date(LAST_FT));

// 2026-11-25 audit: JS El Biar is شبيبة الأبيار, never جمعية الأبيار (no AS El Biar exists).
ok("name: JS El Biar -> شبيبة الأبيار", tr("JS El Biar") === "شبيبة الأبيار", tr("JS El Biar"));
ok("name: جمعية الأبيار gone from the dict", tr("JS El Biar") !== "جمعية الأبيار");

// ---------- pure gate ----------
const ev = (st, ms) => ({ date: iso(ms), st });
ok("gate: all finished + nothing ahead -> ok",
  stRoundGate([ev("post", LAST_FT), ev("post", LAST_FT - 2 * H)], NOW).ok === true);
ok("gate: live match blocks",
  stRoundGate([ev("post", LAST_FT), ev("in", NOW - 30 * 60000)], NOW).skip === "match live");
ok("gate: too soon after FT blocks",
  stRoundGate([ev("post", NOW - 30 * 60000)], NOW).skip === "too soon after FT");
ok("gate: match scheduled within 24h blocks",
  stRoundGate([ev("post", LAST_FT), ev("pre", NOW + 12 * H)], NOW).skip === "matches within 24h");
ok("gate: match scheduled in 30h does not block",
  stRoundGate([ev("post", LAST_FT), ev("pre", NOW + 30 * H)], NOW).ok === true);
ok("gate: postponed match (pre, KO 2 days ago) ignored",
  stRoundGate([ev("post", LAST_FT), ev("pre", NOW - 2 * 24 * H)], NOW).ok === true);
ok("gate: no done matches blocks",
  stRoundGate([ev("pre", NOW + 5 * H)], NOW).skip === "no done matches");
ok("gate: stale round (>14d) blocks",
  stRoundGate([ev("post", NOW - 20 * 24 * H)], NOW).skip === "stale round");
ok("gate: no events blocks",
  stRoundGate([], NOW).skip === "no events");
// OLD gate would have skipped this (nothing played yesterday): the new gate
// posts a round that ended TODAY — that is the whole fix.
ok("gate: round ended today (nothing yesterday) -> ok",
  stRoundGate([ev("post", NOW - 5 * H)], NOW).ok === true);

// ---------- table signature ----------
ok("sig: rnd = max games played",
  stTableSig([{ g: 16, r: 1, p: 34 }, { g: 16, r: 2, p: 33 }]).rnd === 16);
ok("sig: changes when points change",
  stTableSig([{ g: 16, r: 1, p: 34 }]).sig !== stTableSig([{ g: 16, r: 1, p: 31 }]).sig);
ok("sig: same table, same sig",
  stTableSig([{ g: 10, r: 1, p: 21 }, { g: 10, r: 2, p: 20 }]).sig ===
  stTableSig([{ g: 10, r: 1, p: 21 }, { g: 10, r: 2, p: 20 }]).sig);

// ---------- fake env + fetch stub ----------
function fakeEnv() {
  const m = new Map();
  return {
    TABLE_V2: "true", ENABLED: "true", TABLE_V2_CRON: "slot",
    STATE: {
      _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); },
    },
  };
}
const sbEv = (home, away, state, ms) => ({
  id: "e" + home + away, date: iso(ms), status: { type: { state } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: home } },
    { homeAway: "away", team: { displayName: away } } ] }],
});
const SB = {
  "arg.1": { events: [sbEv("Instituto", "Huracán", "post", LAST_FT), sbEv("Gimnasia La Plata", "Newell's Old Boys", "post", LAST_FT - 2 * H)] },
  "bra.1": { events: [sbEv("Flamengo", "Palmeiras", "post", LAST_FT), sbEv("Botafogo", "São Paulo", "pre", NOW + 12 * H)] },
  "sau.1": { events: [] },
  "egy.1": { events: [] },
};
const stEnt = (name, rank, pts, gp) => ({ team: { displayName: name }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts },
  { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: 5 } ] });
const STANDINGS = {
  "arg.1": { children: [
    { name: "Group A", standings: { entries: [stEnt("Instituto", 1, 34, 16), stEnt("Boca Juniors", 2, 33, 16), stEnt("Vélez Sarsfield", 3, 28, 16), stEnt("Defensa y Justicia", 4, 28, 16)] } },
    { name: "Group B", standings: { entries: [stEnt("Rosario Central", 1, 35, 16), stEnt("Argentinos Juniors", 2, 31, 16), stEnt("San Lorenzo", 3, 27, 16), stEnt("Independiente", 4, 25, 16)] } },
  ] },
  "bra.1": { children: [{ name: "2026", standings: { entries: [stEnt("Flamengo", 1, 70, 34), stEnt("Palmeiras", 2, 68, 34)] } }] },
};
let wikiUpdate = iso(LAST_FT).slice(0, 10); // wiki updated through the last FT day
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
  if (u.includes("fotmob.com")) return body({ leagues: [] });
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
    return body(STANDINGS[lg] || { children: [] });
  }
  if (u.includes("en.wikipedia.org") && u.includes("Algerian")) return body({ parse: { wikitext: wikiText() } });
  if (u.includes("en.wikipedia.org")) return body({ query: { pages: {} } });
  return body({}, 404);
};

const standingsPosts = (out) => out.filter((o) => o.kind === "standings");
async function settleSnapshots(env) { // run once to store snapshots, then age them 3h so the settle passes
  const out1 = await standingsRun(env, false, false);
  ok("settle: first run stores snapshot, posts nothing", standingsPosts(out1).length === 0, JSON.stringify(out1.map((o) => o.skip || o.kind)));
  for (const k of [...env.STATE._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env.STATE._m.get(k)); s.t = Date.now() - 3 * H; env.STATE._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
}

// ---------- full run: ARG two zones + ALG wiki + BRA blocked ----------
{
  const env = fakeEnv();
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out);
  ok("full: ARG posts BOTH zones (2 posts)", posts.filter((p) => p.message.includes("الدوري الأرجنتيني")).length === 2, JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("full: ARG zone A caption", posts.some((p) => p.message.includes("المجموعة أ") && p.message.includes("الجولة 16")));
  ok("full: ARG zone B caption", posts.some((p) => p.message.includes("المجموعة ب") && p.message.includes("الجولة 16")));
  ok("full: ALG posts round 10", posts.some((p) => p.message.includes("الرابطة المحترفة الأولى") && p.message.includes("الجولة 10")), JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  ok("full: ALG names JS El Biar شبيبة الأبيار", posts.some((p) => p.message.includes("شبيبة الأبيار")), JSON.stringify(posts.map((p) => p.message)));
  ok("full: no post says جمعية الأبيار", !posts.some((p) => p.message.includes("جمعية الأبيار")));
  ok("full: BRA blocked (match within 24h)", out.some((o) => o.id === "bra.1" && o.skip === "matches within 24h"), JSON.stringify(out.filter((o) => o.id === "bra.1")));
  ok("full: T2 leagues skipped (no eng.1 entry)", !out.some((o) => o.id === "eng.1"));
  ok("full: round keys written", (await env.STATE.get("st:round:arg.1:0:16")) === "1" && (await env.STATE.get("st:round:arg.1:1:16")) === "1" && (await env.STATE.get("st:round:alg:10")) === "1");
  await env.STATE.delete("stlock");
  const out2 = await standingsRun(env, false, false);
  ok("full: second run re-posts NOTHING (dedupe by round)", standingsPosts(out2).length === 0, JSON.stringify(out2.map((o) => o.skip || o.kind)));
  ok("full: second run says already posted round", out2.some((o) => (o.skip || "").includes("already posted round")));
}

// ---------- migration: ARG-16 / ALG-10 already posted by the old code ----------
{
  const env = fakeEnv();
  await settleSnapshots(env);
  await env.STATE.put(`st:arg.1:${LAST_FT_DAY}`, "1"); // old date keys from today's 10:00 posts
  await env.STATE.put(`st:alg:${LAST_FT_DAY}`, "1");
  const out = await standingsRun(env, false, false);
  ok("migration: ARG-16 NOT re-posted", !standingsPosts(out).some((p) => p.message.includes("الدوري الأرجنتيني")), JSON.stringify(standingsPosts(out).map((p) => p.message.split("\n")[0])));
  ok("migration: ALG-10 NOT re-posted", !standingsPosts(out).some((p) => p.message.includes("الرابطة المحترفة الأولى")));
  ok("migration: legacy skip recorded", out.some((o) => (o.skip || "").includes("already posted (legacy key)")));
  ok("migration: new round keys sealed", (await env.STATE.get("st:round:arg.1:0:16")) === "1" && (await env.STATE.get("st:round:arg.1:1:16")) === "1" && (await env.STATE.get("st:round:alg:10")) === "1");
}

// ---------- ALG wiki stale: table not updated through the last FT ----------
{
  const env = fakeEnv();
  wikiUpdate = iso(LAST_FT - 3 * 24 * H).slice(0, 10);
  const out = await standingsRun(env, false, false);
  ok("wiki-stale: ALG skipped, no post", !standingsPosts(out).some((p) => p.message.includes("الرابطة المحترفة الأولى")) && out.some((o) => o.id === "alg" && o.skip === "wiki not updated yet"), JSON.stringify(out.filter((o) => o.id === "alg")));
  wikiUpdate = iso(LAST_FT).slice(0, 10);
}

// ---------- emerald end-round card carries the group label (2026-11-25 audit) ----------
// The 24 Nov ARG post showed Group A only as "ترتيب الدوري الأرجنتيني" with no
// group label. The caption label is covered above; this proves the CARD (the
// part readers see first) also carries it — subtitle "الدوري الأرجنتيني · المجموعة أ".
{
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const cardFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("instabox.tech/render-table"))
      return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
    if (u.includes("api.cloudinary.com"))
      return new Response(JSON.stringify({ public_id: "kahwa_br/endround_test" }), { status: 200 });
    return cardFetch(url);
  };
  const rows = [
    { rank: 1, team: "إنستيتوتو", played: 16, W: 10, D: 4, L: 2, GF: 22, GA: 10, GD: 12, pts: 34, form: "WWDLW" },
    { rank: 2, team: "بوكا جونيورز", played: 16, W: 9, D: 6, L: 1, GF: 24, GA: 14, GD: 10, pts: 33, form: "WDWWW" },
  ];
  const envKey = { ENDROUND_RENDER_KEY: "test-key" };
  const urlA = await emeraldEndroundCard(envKey, { lg: "arg.1", lgAr: "الدوري الأرجنتيني", zone: "أ", rnd: 16,
    payload: { league: "arg.1", round: 16, rows, zones: [{ start: 1, end: 8, color: "#35E5A0", label: "تأهل لثمن النهائي" }] } });
  const decA = decodeURIComponent(urlA);
  ok("card: ARG Group A subtitle carries المجموعة أ", decA.includes("المجموعة أ") && decA.includes("الدوري الأرجنتيني"), decA.slice(0, 200));
  const urlNoZone = await emeraldEndroundCard(envKey, { lg: "arg.1", lgAr: "الدوري الأرجنتيني", zone: "", rnd: 16,
    payload: { league: "arg.1", round: 16, rows, zones: [] } });
  ok("card: no zone -> no المجموعة on the card", !decodeURIComponent(urlNoZone).includes("المجموعة"));
  globalThis.fetch = cardFetch;
}

globalThis.fetch = realFetch;
console.log(`standings-round-complete: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
