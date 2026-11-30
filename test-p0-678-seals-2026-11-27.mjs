// test-p0-678-seals-2026-11-27.mjs — P0-6 / P0-7 / P0-8: a day/round seal written
// where the post did not go out (goalbot deep audit 2026-11-27, group C).
// ONE root cause in three places: seal only on confirmed publish or on a
// terminal content verdict (the playoff branch of standingsRun already does
// this). Every section below must FAIL on main fa44fb9a and PASS with the fix:
//   P0-6 table2Tick seals t2day on a TRANSIENT t2Standings error (no retry).
//   P0-7 table2Tick seals t2day before/regardless of publish outcome
//         (album branch seals before t2RoundAlbum; plain branch ignores
//         t2Publish's false; legacy t2RoundAlbum returns true on a
//         publishAlbum cap/fail refusal).
//   P0-8 standingsRun seals st:round even when send2 refused (day cap).
// No live network: global fetch is stubbed. UECL fixtures are the real
// 26 Nov 2026 round-4 shape from test-table2-uecl-delay-2026-11-26.mjs.
import { table2Tick, standingsRun, T2_COMPS } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const has = (out, pred) => out.find(pred);

// ---------- shared UECL fixtures (26 Nov 2026, round 4) ----------
const FM_BUNDLE = { leagues: [
  { name: "Conference League", ccode: "INT", matches: [
    { id: 6110001, status: { started: true, finished: true, utcTime: "2026-11-26T17:45:00Z" }, home: { name: "RB Salzburg" }, away: { name: "Ararat-Armenia" } },
    { id: 6110002, status: { started: true, finished: false, utcTime: "2026-11-26T20:00:00Z" }, home: { name: "Crystal Palace" }, away: { name: "Real Sociedad" } },
  ] },
] };
const sbEvent = (id, date, home, away, completed) => ({ id, date,
  status: { type: { completed, state: completed ? "post" : "in", name: completed ? "STATUS_FULL_TIME" : "STATUS_SECOND_HALF" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { id: "1", displayName: home } },
    { homeAway: "away", team: { id: "2", displayName: away } },
  ] }] });
const SB_UECL_DONE = { events: [
  sbEvent("700001", "2026-11-26T17:45:00Z", "RB Salzburg", "Ararat-Armenia", true),
  sbEvent("700002", "2026-11-26T20:00:00Z", "Crystal Palace", "Real Sociedad", true),
] };
// 12-row UECL table, round 4 (P=4). Every id is in T2_NAMES, so t2Standings never calls resolveNames.
const UECL_ROWS = [
  ["2790", "RB Salzburg", 1, 12, "Qualifies for round of 16"], ["622", "Ferencváros", 2, 10, "Qualifies for round of 16"],
  ["433", "Sparta Prague", 3, 9, "Qualifies for round of 16"], ["139", "Ajax", 4, 8, "Qualifies for round of 16"],
  ["2994", "Braga", 5, 7, "Qualifies for round of 16"], ["441", "Anderlecht", 6, 6, "Qualifies for round of 16"],
  ["3611", "Gent", 7, 5, "Qualifies for round of 16"], ["620", "Brann", 8, 4, "Qualifies for round of 16"],
  ["987", "Lillestrom", 9, 4, "Knockout phase playoffs - seeded"], ["2990", "Lech Poznań", 10, 3, "Knockout phase playoffs - seeded"],
  ["20024", "Ararat-Armenia", 11, 1, "Knockout phase playoffs - seeded"], ["2528", "Kairat Almaty", 12, 0, "Eliminated"],
];
const st = (n, v) => ({ name: n, value: v });
const standingsEntry = ([id, en, rank, pts, note]) => ({
  team: { id, displayName: en, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] },
  note: { description: note },
  stats: [st("rank", rank), st("gamesPlayed", 4), st("wins", Math.floor(pts / 3)), st("ties", pts % 3), st("losses", 0),
    st("pointsFor", 8), st("pointsAgainst", 4), st("pointDifferential", 4), st("points", pts)],
});
const ESPN_STANDINGS_UECL = { children: [{ standings: { entries: UECL_ROWS.map(standingsEntry) } }] };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

const realFetch = globalThis.fetch;
let standingsThrowOnce = false; // P0-6: the ESPN standings endpoint fails once, then recovers
function stubFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return jsonResp(FM_BUNDLE);
    if (u.includes("/uefa.europa.conf/scoreboard?dates=20261126")) return jsonResp(SB_UECL_DONE);
    if (u.includes("/scoreboard?dates=")) return jsonResp({ events: [] });
    if (u.includes("/uefa.europa.conf/standings")) {
      if (standingsThrowOnce) { standingsThrowOnce = false; throw new Error("espn down"); }
      return jsonResp(ESPN_STANDINGS_UECL);
    }
    if (u.includes("api.cloudinary.com")) return jsonResp({ public_id: "kahwa_br/t2c_test" });
    if (u.includes("example.com/make3")) return new Response("ok", { status: 200 });
    return new Response("{}", { status: 404 });
  };
}
function fakeEnv(seeds = {}, extra = {}) {
  const m = new Map(Object.entries(seeds));
  return { TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "true", TABLE_V2_STORY: "false", ...extra,
    STATE: { _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const NOW1 = Date.UTC(2026, 10, 26, 22, 10, 0); // 22:10Z — round over, 15 min after the sighting tick
const RealDate = globalThis.Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [NOW1])); }
  static now() { return NOW1; }
};
const DAY_KEY = "t2day:uefa.europa.conf:20261126";
const PDAY_KEY = "pday:2026-11-26"; // dayCap reads new Date().toISOString().slice(0,10) — frozen to 2026-11-26
const hist3 = (t) => JSON.stringify([{ t, sig: "round3-sig", psig: "round3-psig", n: 3, kind: "round" }]);
const postableSeeds = () => ({ "t2hist:uefa.europa.conf": hist3(NOW1 - 2 * 86400000), "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
const tablePost = (out) => has(out, (e) => e.lg === "uefa.europa.conf" && (e.kind === "table2" || e.kind === "round_album"));

// ---------- P0-6: transient standings error must NOT seal the day ----------
{
  stubFetch();
  standingsThrowOnce = true;
  const env = fakeEnv(postableSeeds());
  // Tick 1 (sim = dry publish but keep state, so seals are observable): ESPN fails once.
  const out1 = await table2Tick(env, { dry: true, sim: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-6) tick 1: transient standings error is logged as a skip, no post",
    !!has(out1, (e) => e.lg === "uefa.europa.conf" && e.skip === "standings fetch") && !tablePost(out1), JSON.stringify(out1));
  const sealed1 = await env.STATE.get(DAY_KEY);
  check("(P0-6) tick 1: dayKey NOT sealed on a transient error (retry next tick)",
    sealed1 === null, "dayKey=" + JSON.stringify(sealed1));
  // Tick 2: ESPN recovered — the round table must post now.
  const out2 = await table2Tick(env, { dry: true, sim: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-6) tick 2 (ESPN recovered): the round table POSTS",
    !!tablePost(out2), JSON.stringify(out2));
  check("(P0-6) tick 2: dayKey sealed 'round' on confirmed publish",
    (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  globalThis.fetch = realFetch;
}

// ---------- P0-7a: album branch (emerald) — day cap refuses, day must NOT seal ----------
{
  stubFetch();
  const env = fakeEnv({ ...postableSeeds(), [PDAY_KEY]: "30" }); // DAILY_CAP 30 exhausted
  const out1 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-7a) tick 1 (cap exhausted): album refused, no post",
    !!has(out1, (e) => e.lg === "uefa.europa.conf" && e.skip === "send2 refused (banned word or daily cap)") && !tablePost(out1), JSON.stringify(out1));
  const sealed1 = await env.STATE.get(DAY_KEY);
  check("(P0-7a) tick 1: dayKey NOT sealed when the album did not go out",
    sealed1 === null, "dayKey=" + JSON.stringify(sealed1));
  // Tick 2: cap healthy again — the round table must post now.
  await env.STATE.put(PDAY_KEY, "0");
  const out2 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-7a) tick 2 (cap healthy): the round album POSTS",
    !!has(out2, (e) => e.lg === "uefa.europa.conf" && e.kind === "round_album"), JSON.stringify(out2));
  check("(P0-7a) tick 2: dayKey sealed 'round' on confirmed publish",
    (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  globalThis.fetch = realFetch;
}

// ---------- P0-7b: plain branch (emerald) — t2Publish false must NOT seal ----------
{
  stubFetch();
  const env = fakeEnv({ ...postableSeeds(), [PDAY_KEY]: "30" }, { ROUND_ALBUM: "false" });
  const out1 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-7b) tick 1 (cap exhausted): t2Publish refused, no post",
    !!has(out1, (e) => e.lg === "uefa.europa.conf" && e.skip === "send2 refused (banned word or daily cap)") && !tablePost(out1), JSON.stringify(out1));
  const sealed1 = await env.STATE.get(DAY_KEY);
  check("(P0-7b) tick 1: dayKey NOT sealed when t2Publish returned false",
    sealed1 === null, "dayKey=" + JSON.stringify(sealed1));
  await env.STATE.put(PDAY_KEY, "0");
  const out2 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-7b) tick 2 (cap healthy): the round table POSTS",
    !!has(out2, (e) => e.lg === "uefa.europa.conf" && e.kind === "table2" && e.t2kind === "round"), JSON.stringify(out2));
  check("(P0-7b) tick 2: dayKey sealed 'round' on confirmed publish",
    (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  globalThis.fetch = realFetch;
}

// ---------- P0-7c: album branch (LEGACY card) — publishAlbum cap refusal must NOT seal ----------
// Legacy t2RoundAlbum used to return true even when publishAlbum reported
// {via:"cap"} (day cap) — the caller-side seal then fired on a post that
// never went out. MAKE_WEBHOOK3 is stubbed 200 so the healthy tick CAN post.
{
  stubFetch();
  const env = fakeEnv({ ...postableSeeds(), [PDAY_KEY]: "35" }, { CARD_TEMPLATE: "legacy", MAKE_WEBHOOK3: "https://example.com/make3" });
  const out1 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-7c) tick 1 (cap exhausted): legacy album refused (via cap), no post",
    !!has(out1, (e) => e.lg === "uefa.europa.conf" && e.kind === "round_album" && e.via === "cap") && !has(out1, (e) => e.kind === "round_album" && (e.via === "chain" || e.via === "make_first_card")), JSON.stringify(out1));
  const sealed1 = await env.STATE.get(DAY_KEY);
  check("(P0-7c) tick 1: dayKey NOT sealed when publishAlbum reported cap",
    sealed1 === null, "dayKey=" + JSON.stringify(sealed1));
  await env.STATE.put(PDAY_KEY, "0");
  const out2 = await table2Tick(env, { dry: false, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-7c) tick 2 (cap healthy): the legacy round album POSTS via Make",
    !!has(out2, (e) => e.lg === "uefa.europa.conf" && e.kind === "round_album" && e.via === "make_first_card"), JSON.stringify(out2));
  check("(P0-7c) tick 2: dayKey sealed 'round' on confirmed publish",
    (await env.STATE.get(DAY_KEY)) === "round", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  globalThis.fetch = realFetch;
}

// ---------- P0-7d: terminal verdicts STILL seal (no behaviour change) ----------
// same-sig: the identical table was already posted — sealing is correct.
{
  stubFetch();
  const T = await (async () => {
    const { t2Standings } = await import("./worker.js");
    return t2Standings(fakeEnv(), T2_COMPS.find((c) => c.lg === "uefa.europa.conf"));
  })();
  const env = fakeEnv({ "t2hist:uefa.europa.conf": JSON.stringify([{ t: NOW1 - 3600000, sig: T.sig, psig: T.psig, n: 4, kind: "round" }]),
    "t2seen:uefa.europa.conf:20261126": String(NOW1 - 15 * 60000) });
  const out = await table2Tick(env, { dry: true, sim: true, lg: "uefa.europa.conf", now: NOW1 });
  check("(P0-7d) same-sig: refuses, no post (terminal verdict unchanged)",
    !!has(out, (e) => e.skip === "same-sig") && !tablePost(out), JSON.stringify(out));
  check("(P0-7d) same-sig: dayKey sealed 'same-sig'",
    (await env.STATE.get(DAY_KEY)) === "same-sig", "dayKey=" + JSON.stringify(await env.STATE.get(DAY_KEY)));
  globalThis.fetch = realFetch;
}

globalThis.Date = RealDate; // standings section runs in real time, like test-standings-round-complete

// ---------- P0-8: standingsRun seals the round key even when send2 refused ----------
// ARG round 16 (two zones) + ALG wiki round 10, settled snapshots aged 3h.
// Tick 1: day cap exhausted -> send2 refuses everywhere. Tick 2: cap healthy.
{
  const H = 3600000, NOW = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
  const LAST_FT = NOW - 5 * H;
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
  const wikiUpdate = iso(LAST_FT).slice(0, 10);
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
  const sEnv = () => {
    const m = new Map();
    return { TABLE_V2: "true", ENABLED: "true", TABLE_V2_CRON: "slot",
      STATE: { _m: m,
        get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
        put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
        delete: async (k) => { m.delete(k); } } };
  };
  const sPosts = (out) => out.filter((o) => o.kind === "standings");
  const pdayToday = "pday:" + new Date().toISOString().slice(0, 10);
  const env = sEnv();
  // Settle run: stores snapshots, posts nothing; age them 3h so the settle passes.
  const out0 = await standingsRun(env, false, false);
  check("(P0-8) settle: first run stores snapshots, posts nothing", sPosts(out0).length === 0, JSON.stringify(out0.map((o) => o.skip || o.kind)));
  for (const k of [...env.STATE._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env.STATE._m.get(k)); s.t = Date.now() - 3 * H; env.STATE._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
  // Tick 1: day cap exhausted — send2 refuses every table.
  await env.STATE.put(pdayToday, "30");
  const out1 = await standingsRun(env, false, false);
  check("(P0-8) tick 1 (cap exhausted): NO standings post goes out",
    sPosts(out1).length === 0, JSON.stringify(out1.map((o) => o.skip || o.kind)));
  check("(P0-8) tick 1: refusal is logged, not silent",
    out1.some((o) => (o.skip || "").includes("send2 refused")), JSON.stringify(out1.map((o) => o.skip || o.kind)));
  const rkA = await env.STATE.get("st:round:arg.1:0:16"), rkB = await env.STATE.get("st:round:arg.1:1:16"), rkAlg = await env.STATE.get("st:round:alg:10");
  check("(P0-8) tick 1: round keys NOT sealed when send2 refused (ARG A+B, ALG)",
    rkA === null && rkB === null && rkAlg === null, `A=${rkA} B=${rkB} ALG=${rkAlg}`);
  // Tick 2: cap healthy — the round tables must post now.
  await env.STATE.delete("stlock");
  await env.STATE.put(pdayToday, "0");
  const out2 = await standingsRun(env, false, false);
  const posts2 = sPosts(out2);
  check("(P0-8) tick 2 (cap healthy): ARG posts BOTH zones",
    posts2.filter((p) => p.message.includes("الدوري الأرجنتيني")).length === 2, JSON.stringify(posts2.map((p) => p.message.split("\n")[0])));
  check("(P0-8) tick 2 (cap healthy): ALG posts round 10",
    posts2.some((p) => p.message.includes("الرابطة المحترفة الأولى") && p.message.includes("الجولة 10")), JSON.stringify(posts2.map((p) => p.message.split("\n")[0])));
  check("(P0-8) tick 2: round keys sealed on confirmed publish",
    (await env.STATE.get("st:round:arg.1:0:16")) === "1" && (await env.STATE.get("st:round:arg.1:1:16")) === "1" && (await env.STATE.get("st:round:alg:10")) === "1",
    `A=${await env.STATE.get("st:round:arg.1:0:16")} B=${await env.STATE.get("st:round:arg.1:1:16")} ALG=${await env.STATE.get("st:round:alg:10")}`);
  await env.STATE.delete("stlock");
  const out3 = await standingsRun(env, false, false);
  check("(P0-8) tick 3: second run re-posts NOTHING (dedupe by round intact)",
    sPosts(out3).length === 0, JSON.stringify(out3.map((o) => o.skip || o.kind)));
  globalThis.fetch = realFetch;
}

console.log(`\nP0-678-SEALS-2026-11-27: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
