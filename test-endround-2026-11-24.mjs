// End-round emerald card wiring (2026-11-24) — Momo: the end-round card MUST exist like the others.
// Covers: (a) endpoint success -> card URL with the overlay layer over the emerald base,
// (b) endpoint failure -> text-only post, NO legacy card, guard log emerald_endround_fail,
// (c) CARD_TEMPLATE=legacy restores the exact legacy standings path,
// (d) ALG null-form rows render (form null on every row),
// (e) ARG posts BOTH zones (Group A + Group B) with cards,
// (f) t2Form league-only filter (Apertura + Clausura + playoffs -> Clausura only),
// (g) t2Publish + t2RoundAlbum wired the same way (T2 leagues),
// (h) real-table payload shape (endround-real-tables/*.json).
// No live network: global fetch is stubbed (render-table, Cloudinary, ESPN, Wikipedia, FotMob).
import { standingsRun, t2Publish, t2RoundAlbum, emeraldEndroundCard, endroundZonesFromNotes, endroundPayload, t2LeagueGames, endroundArNames, endroundForm, guardFlush, EMERALD_ON, ENDROUND_RENDER_URL, ENDROUND_ZONES } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };

// 1x1 transparent PNG (valid magic bytes; the card builder only checks the PNG header)
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const pngResp = () => new Response(PNG_1x1, { status: 200, headers: { "content-type": "image/png" } });

const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const LAST_FT = NOW - 5 * H;
const LAST_FT_DAY = ymd(new Date(LAST_FT));

// ---------- (f) t2LeagueGames: latest regular tournament only ----------
{
  const ev = (date, g, s) => ({ t: Date.parse(date), g, s });
  const clausura = ["2026-11-08", "2026-11-01", "2026-10-27", "2026-10-16", "2026-10-09", "2026-09-20", "2026-09-13", "2026-09-06", "2026-08-30", "2026-08-23", "2026-08-16", "2026-08-09", "2026-08-02", "2026-07-26", "2026-07-19", "2026-07-12"]
    .map((d, i) => ev(d + "T20:00:00Z", ["W", "D", "L", "W", "W", "D", "D", "W", "L", "D", "W", "W", "D", "L", "W", "D"][i], "Torneo Clausura"));
  const apertura = Array.from({ length: 16 }, (_, i) => ev(`2026-0${1 + Math.floor(i / 5)}-1${i % 9}T20:00:00Z`, "D", "Torneo Apertura"));
  const playoff = [ev("2026-11-23T01:00:00Z", "W", "Clausura - Round of 16")];
  const all = [...playoff, ...clausura, ...apertura].sort((a, b) => b.t - a.t); // 33 events, newest first — the live Instituto schedule
  const lg = t2LeagueGames(all);
  check("(f) t2LeagueGames: 33 events -> 16 Clausura league games only", lg.length === 16, "got " + lg.length);
  check("(f) t2LeagueGames: newest-first, last-5 = WDLWW", lg.slice(0, 5).map((x) => x.g).join("") === "WDLWW", lg.slice(0, 5).map((x) => x.g).join(""));
  check("(f) t2LeagueGames: no seasonType info -> all events kept (old behaviour)", t2LeagueGames([{ t: 1, g: "W", s: "" }, { t: 2, g: "D", s: "" }]).length === 2);
  check("(f) t2LeagueGames: single tournament -> unchanged", t2LeagueGames(clausura).length === 16);
  check("(f) t2LeagueGames: playoff-only group falls back to all", t2LeagueGames(playoff).length === 1);
}

// ---------- (a/b) emeraldEndroundCard: URL build + failure modes ----------
const T2_ROWS = [
  { rank: 1, team: "شبيبة القبائل", played: 10, W: 6, D: 3, L: 1, GF: 14, GA: 4, GD: 10, pts: 21, form: null, crestUrl: "https://images.fotmob.com/image_resources/logo/teamlogo/101630.png" },
  { rank: 2, team: "شباب بلوزداد", played: 9, W: 6, D: 2, L: 1, GF: 13, GA: 8, GD: 5, pts: 20, form: null },
];
const PAYLOAD = { league: "alg", round: 10, rows: T2_ROWS, zones: ENDROUND_ZONES.alg };
let renderCalls = [];
const realFetch = globalThis.fetch;
function stubFetch(mode) {
  renderCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u === ENDROUND_RENDER_URL) {
      renderCalls.push(JSON.parse(String(opts.body || "{}")));
      if (mode === "fail500") return new Response("boom", { status: 500 });
      if (mode === "badpng") return new Response("not an image", { status: 200, headers: { "content-type": "image/png" } });
      return pngResp();
    }
    if (u.includes("api.cloudinary.com")) return new Response(JSON.stringify({ public_id: "kahwa_br/endround_test123", secure_url: "https://res.cloudinary.com/l7scqr2u/image/upload/kahwa_br/endround_test123.png" }), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("res.cloudinary.com")) return pngResp();
    return new Response(JSON.stringify({}), { status: 404 });
  };
}
{
  stubFetch("ok");
  const env = { ENDROUND_RENDER_KEY: "test-key" };
  const url = await emeraldEndroundCard(env, { lg: "alg", lgAr: "الرابطة المحترفة الأولى", zone: "", rnd: 10, payload: PAYLOAD });
  check("(a) endround card: emerald endround base (not legacy kahwa_table)", url.includes("/kahwa_emerald_endround.jpg") && !url.includes("kahwa_table"), url.slice(0, 160));
  check("(a) endround card: ONE overlay layer l_kahwa_br:endround_", url.includes("l_kahwa_br:endround_"), url.slice(0, 200));
  check("(a) endround card: overlay is canvas-sized 1080x1350", url.includes("l_kahwa_br:endround_test123,w_1080,h_1350,c_fit"), url.slice(0, 220));
  check("(a) endround card: title 'نهاية الجولة 10' at fs93", dec(url).includes("نهاية الجولة 10") && url.includes("Cairo@google_93_700:"), dec(url).slice(0, 300));
  check("(a) endround card: comp line present", dec(url).includes("الرابطة المحترفة الأولى"), dec(url).slice(0, 300));
  check("(a) endround card: zones legend labels joined", dec(url).includes("دوري أبطال إفريقيا") && dec(url).includes("الهبوط"), dec(url).slice(0, 400));
  check("(a) endround card: ~4 layers (overlay + title + comp + legend)", (url.match(/\/fl_layer_apply/g) || []).length === 4, "layers=" + (url.match(/\/fl_layer_apply/g) || []).length);
  check("(a) endround card: no legacy base string anywhere", !["kahwa_table", "kahwa_br/t2_", "kahwa_lineup"].some((b) => url.includes(b)), url.slice(0, 200));
  check("(a) endround card: render-table got the payload (2 rows, ALG zones)", renderCalls.length === 1 && renderCalls[0].rows.length === 2 && renderCalls[0].zones.length === 3, JSON.stringify(renderCalls[0] || {}).slice(0, 200));
  // tall base for >20 rows
  const big = { ...PAYLOAD, rows: Array.from({ length: 24 }, (_, i) => ({ ...T2_ROWS[0], rank: i + 1 })) };
  const urlTall = await emeraldEndroundCard(env, { lg: "alg", lgAr: "الرابطة المحترفة الأولى", zone: "", rnd: 10, payload: big });
  check("(a) endround card: 24 rows -> tall base + h_1620 overlay", urlTall.includes("/kahwa_emerald_endround_tall.jpg") && urlTall.includes("h_1620"), urlTall.slice(0, 200));
  // failure modes throw (caller loud-fails; the card never degrades to legacy)
  stubFetch("fail500");
  let threw = false; try { await emeraldEndroundCard(env, { lg: "alg", lgAr: "x", zone: "", rnd: 10, payload: PAYLOAD }); } catch (e) { threw = /HTTP 500/.test(e.message); }
  check("(b) endround card: endpoint 500 throws", threw);
  stubFetch("badpng");
  threw = false; try { await emeraldEndroundCard(env, { lg: "alg", lgAr: "x", zone: "", rnd: 10, payload: PAYLOAD }); } catch (e) { threw = /bad PNG/.test(e.message); }
  check("(b) endround card: bad PNG throws", threw);
  stubFetch("ok");
  threw = false; try { await emeraldEndroundCard({}, { lg: "alg", lgAr: "x", zone: "", rnd: 10, payload: PAYLOAD }); } catch (e) { threw = /no ENDROUND_RENDER_KEY/.test(e.message); }
  check("(b) endround card: missing key throws (never renders without auth)", threw);
  globalThis.fetch = realFetch;
}

// ---------- (g) zones from ESPN notes ----------
{
  const rows = [
    { note: "Champions League" }, { note: "Champions League" }, { note: "" }, { note: "Relegation" }, { note: "Relegation" },
  ].map((r, i) => ({ ...r, rank: i + 1 }));
  const z = endroundZonesFromNotes(rows, false);
  check("(g) zones from notes: top run 1-2 + bottom run 4-5, middle dropped", z.length === 2 && z[0].start === 1 && z[0].end === 2 && z[1].start === 4 && z[1].end === 5, JSON.stringify(z));
  check("(g) zones from notes: colours are #RRGGBB + Arabic labels", z.every((x) => /^#[0-9A-F]{6}$/.test(x.color) && x.label), JSON.stringify(z));
  const zu = endroundZonesFromNotes([{ note: "Qualifies for round of 16" }, { note: "Eliminated" }].map((r, i) => ({ ...r, rank: i + 1 })), true);
  check("(g) zones from notes (UEFA): every contiguous run kept", zu.length === 2, JSON.stringify(zu));
}

// ---------- (h) real-table payload shape ----------
{
  // Fixture vendored in-repo (Q-071 G3): was ../../cards-swap-2026-11-24/ (external, CANNOT-VERIFY from a clean checkout).
  const dir = new URL("./cards-swap-2026-11-24/endround-real-tables/", import.meta.url);
  const load = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  for (const [f, lg, rnd, n] of [["arg16.json", "arg.1", 16, 15], ["arg16-group-b.json", "arg.1", 16, 15], ["alg10.json", "alg", 10, 16]]) {
    const d = load(f);
    const bad = d.rows.filter((r) => r.played !== r.W + r.D + r.L || r.GD !== r.GF - r.GA || r.pts !== 3 * r.W + r.D || (r.form !== null && !/^[WDL]{1,5}$/.test(r.form)));
    check(`(h) real table ${f}: ${n} rows, round ${rnd}, 0 contract violations`, d.league === lg && d.round === rnd && d.rows.length === n && bad.length === 0, `bad=${bad.length}`);
  }
  const alg = load("alg10.json");
  check("(h) real table alg10: form null on ALL 16 rows (never invented)", alg.rows.every((r) => r.form === null));
  check("(h) real table alg10: played uneven 9/10 rendered as-is", alg.rows.some((r) => r.played === 9) && alg.rows.some((r) => r.played === 10));
  const gb = load("arg16-group-b.json");
  check("(h) real table arg16-group-b: 12/15 Arabic names unverified (resolveNames at render time)", gb.rows.filter((r) => !r.teamAr).length === 12, "unverified=" + gb.rows.filter((r) => !r.teamAr).length);
}

// ---------- (c/d/e) standingsRun end-to-end (stubbed fetch) ----------
function fakeEnv(extra = {}) {
  const m = new Map();
  return { TABLE_V2: "true", ENABLED: "true", ENDROUND_RENDER_KEY: "test-key", ...extra,
    STATE: { _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const sbEv = (home, away, state, ms) => ({ id: "e" + home + away, date: iso(ms), status: { type: { state } },
  competitions: [{ competitors: [{ homeAway: "home", team: { displayName: home } }, { homeAway: "away", team: { displayName: away } }] }] });
const SB = {
  "arg.1": { events: [sbEv("Instituto", "Huracán", "post", LAST_FT), sbEv("Gimnasia La Plata", "Newell's Old Boys", "post", LAST_FT - 2 * H)] },
  "bra.1": { events: [sbEv("Flamengo", "Palmeiras", "post", LAST_FT), sbEv("Botafogo", "São Paulo", "pre", NOW + 12 * H)] },
  "sau.1": { events: [] }, "egy.1": { events: [] },
};
const stEnt = (id, name, rank, pts, gp, w, d, l, gf, ga) => ({ team: { id: String(id), displayName: name, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts }, { name: "gamesPlayed", value: gp }, { name: "pointDifferential", value: gf - ga },
  { name: "wins", value: w }, { name: "ties", value: d }, { name: "losses", value: l }, { name: "pointsFor", value: gf }, { name: "pointsAgainst", value: ga }] });
const STANDINGS = {
  "arg.1": { children: [
    { name: "Group A", standings: { entries: [stEnt(2975, "Instituto (Córdoba)", 1, 34, 16, 10, 4, 2, 26, 15), stEnt(5, "Boca Juniors", 2, 33, 16, 9, 6, 1, 24, 14), stEnt(21, "Vélez Sarsfield", 3, 28, 16, 7, 7, 2, 25, 17), stEnt(8950, "Defensa y Justicia", 4, 28, 16, 8, 4, 4, 21, 15)] } },
    { name: "Group B", standings: { entries: [stEnt(10084, "Rosario Central", 1, 35, 16, 11, 2, 3, 30, 14), stEnt(10086, "Argentinos Juniors", 2, 31, 16, 9, 4, 3, 27, 18), stEnt(10083, "San Lorenzo", 3, 27, 16, 8, 3, 5, 22, 19), stEnt(10076, "River Plate", 4, 25, 16, 7, 4, 5, 24, 20)] } },
  ] },
  "bra.1": { children: [{ name: "2026", standings: { entries: [stEnt(1, "Flamengo", 1, 70, 34, 22, 4, 8, 60, 30), stEnt(2, "Palmeiras", 2, 68, 34, 21, 5, 8, 58, 31)] } }] },
};
let wikiUpdate = iso(LAST_FT).slice(0, 10);
const wikiText = () => `{{#invoke:Sports table|main|style=WDL
|update=${wikiUpdate}
|team_order=JSK,MCA,CRB,ESS
|name_JSK=[[JS Kabylie]]
|win_JSK=6|draw_JSK=3|loss_JSK=1|gf_JSK=14|ga_JSK=4
|name_MCA=[[MC Alger]]
|win_MCA=5|draw_MCA=2|loss_MCA=2|gf_MCA=10|ga_MCA=4
|name_CRB=[[CR Belouizdad]]
|win_CRB=5|draw_CRB=2|loss_CRB=2|gf_CRB=9|ga_CRB=5
|name_ESS=[[ES Sétif]]
|win_ESS=4|draw_ESS=2|loss_ESS=3|gf_ESS=8|ga_ESS=7
}}`;
const schedEv = (date, s, me, op) => ({ date, seasonType: { name: s }, competitions: [{ status: { type: { completed: true } }, competitors: [
  { team: { id: "2975" }, score: { value: me } }, { team: { id: "10" }, score: { value: op } }] }] });
function scheduleFor(id) { // 16 Clausura + 16 Apertura + 1 playoff; Clausura last-5 oldest-first = WDLWD (newest-first DWLDW)
  const res = ["W", "D", "L", "W", "W", "D", "D", "W", "L", "D", "W", "W", "D", "L", "W", "D"];
  const evs = res.map((g, i) => schedEv(`2026-${String(7 + Math.floor(i / 5)).padStart(2, "0")}-${String(5 + (i % 5) * 5).padStart(2, "0")}T20:00:00Z`, "Torneo Clausura", g === "W" ? 2 : g === "D" ? 1 : 0, g === "L" ? 2 : g === "D" ? 1 : 0));
  for (let i = 0; i < 16; i++) evs.push(schedEv(`2026-0${1 + Math.floor(i / 5)}-1${i % 9}T20:00:00Z`, "Torneo Apertura", 1, 1));
  evs.push(schedEv("2026-11-23T01:00:00Z", "Clausura - Round of 16", 2, 1));
  return { events: evs };
}
let lastRenderPayloads = [];
function standingsFetch(mode) {
  lastRenderPayloads = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    const body = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (u === ENDROUND_RENDER_URL) {
      lastRenderPayloads.push(JSON.parse(String(opts.body || "{}")));
      if (mode === "fail500") return new Response("boom", { status: 500 });
      return pngResp();
    }
    if (u.includes("api.cloudinary.com")) return new Response(JSON.stringify({ public_id: "kahwa_br/endround_live1", secure_url: "https://res.cloudinary.com/l7scqr2u/image/upload/kahwa_br/endround_live1.png" }), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("res.cloudinary.com")) return pngResp();
    if (u.includes("/teams/") && u.includes("/schedule")) return body(scheduleFor((u.match(/\/teams\/(\d+)\/schedule/) || [])[1] || ""));
    if (u.includes("fotmob.com")) return body({ leagues: [] });
    if (u.includes("thesportsdb.com/api/v1/json/123/eventsday.php")) {
      const d = (u.match(/[?&]d=(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
      const isFtDay = d === iso(LAST_FT).slice(0, 10);
      return body({ events: isFtDay ? [{ idEvent: "1", dateEvent: d, strTime: iso(LAST_FT).slice(11, 19), intHomeScore: "1", intAwayScore: "1", strHomeTeam: "JS Kabylie", strAwayTeam: "MC Alger" }] : [] });
    }
    if (u.includes("thesportsdb.com")) return body({ events: null });
    if (u.includes("/scoreboard?dates=")) { const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || ""; return body(SB[lg] || { events: [] }); }
    if (u.includes("/standings")) { const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || ""; return body(STANDINGS[lg] || { children: [] }); }
    if (u.includes("en.wikipedia.org") && u.includes("Algerian")) return body({ parse: { wikitext: wikiText() } });
    if (u.includes("en.wikipedia.org")) return body({ query: { pages: [] } });
    if (u.includes("wikidata.org") || u.includes("ar.wikipedia.org")) return body({ query: { search: [] }, search: [] });
    return body({}, 404);
  };
}
async function settleSnapshots(env) {
  const out1 = await standingsRun(env, false, false);
  for (const k of [...env.STATE._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env.STATE._m.get(k)); s.t = Date.now() - 3 * H; env.STATE._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
  return out1;
}
const standingsPosts = (out) => out.filter((o) => o.kind === "standings");
const guardEntries = async (env) => { const flushed = []; const fenv = { STATE: { get: async () => "[]", putBatched: async (k, v) => { flushed.push(v); } } }; await guardFlush(fenv); return flushed.flatMap((v) => { try { return JSON.parse(v); } catch { return []; } }); };

// --- success: ARG both zones + ALG, all with cards ---
{
  standingsFetch("ok");
  const env = fakeEnv();
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out);
  check("(e) standingsRun: ARG posts BOTH zones with cards", posts.filter((p) => p.message.includes("الدوري الأرجنتيني") && p.image && p.image.includes("kahwa_emerald_endround")).length === 2, JSON.stringify(posts.map((p) => [p.message.split("\n")[0], (p.image || "").slice(0, 60)])));
  check("(e) standingsRun: ARG zone A + zone B captions", posts.some((p) => p.message.includes("المجموعة أ")) && posts.some((p) => p.message.includes("المجموعة ب")));
  check("(d) standingsRun: ALG posts round 10 WITH a card (not text-only)", posts.some((p) => p.message.includes("الرابطة المحترفة الأولى") && p.image && p.image.includes("kahwa_emerald_endround")), JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  check("(d) standingsRun: ALG payload form null on every row", lastRenderPayloads.some((pl) => pl.league === "alg" && pl.rows.every((r) => r.form === null)), JSON.stringify(lastRenderPayloads.map((pl) => pl.league)));
  check("(d) standingsRun: ALG payload played uneven (10/9) as-is", lastRenderPayloads.some((pl) => pl.league === "alg" && pl.rows.some((r) => r.played === 10) && pl.rows.some((r) => r.played === 9)));
  const algPl = lastRenderPayloads.find((pl) => pl.league === "alg");
  check("(d) standingsRun: ALG payload carries FotMob crest URLs (seeded FM_BADGE_SEED)", algPl && algPl.rows.every((r) => (r.crestUrl || "").startsWith("https://images.fotmob.com/image_resources/logo/teamlogo/")), JSON.stringify(algPl && algPl.rows.map((r) => r.crestUrl)));
  const argA = lastRenderPayloads.find((pl) => pl.league === "arg.1" && pl.rows.some((r) => r.team === "بوكا جونيورز"));
  check("(e) standingsRun: ARG payload carries ESPN crest URLs", argA && argA.rows.every((r) => (r.crestUrl || "").startsWith("https://a.espncdn.com/")), JSON.stringify(argA && argA.rows.map((r) => r.crestUrl)));
  check("(e) standingsRun: ARG Group A form oldest-first (Instituto WDLWD)", argA && argA.rows[0].form === "WDLWD", JSON.stringify(argA && argA.rows.map((r) => [r.team, r.form])));
  check("(e) standingsRun: ARG payload zones 1-8 green", argA && argA.zones.length === 1 && argA.zones[0].start === 1 && argA.zones[0].end === 8 && argA.zones[0].color === "#35E5A0", JSON.stringify(argA && argA.zones));
  // 2026-11-26 (PR #39 rework): Rosario Central is VERIFIED now (TEAMS_EXTRA, Arabic Wikipedia روزاريو سنترال) — the still-unverified Group B example is Argentinos Juniors.
  check("(e) standingsRun: unverified Group B name falls back to English, never guessed", lastRenderPayloads.some((pl) => pl.league === "arg.1" && pl.rows.some((r) => r.team === "Argentinos Juniors")) && lastRenderPayloads.some((pl) => pl.league === "arg.1" && pl.rows.some((r) => r.team === "ريفر بليت")), JSON.stringify(lastRenderPayloads.flatMap((pl) => pl.rows.map((r) => r.team))));
  check("(e) standingsRun: no legacy kahwa_table URL on any post", posts.every((p) => !(p.image || "").includes("kahwa_table")), JSON.stringify(posts.map((p) => p.image)));
  const logged = await guardEntries(env);
  check("(e) standingsRun: NO emerald_endround_blocked for arg/alg (cards exist now)", !logged.some((l) => l.what === "emerald_endround_blocked" && (l.issues || []).some((x) => x === "arg.1" || x === "alg")), JSON.stringify(logged).slice(0, 300));
  globalThis.fetch = realFetch;
}

// --- failure: endpoint 500 -> text-only + emerald_endround_fail, NEVER legacy ---
{
  standingsFetch("fail500");
  const env = fakeEnv();
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out);
  check("(b) standingsRun failure: ARG + ALG still post (text-only)", posts.filter((p) => p.message.includes("الدوري الأرجنتيني")).length === 2 && posts.some((p) => p.message.includes("الرابطة المحترفة الأولى")), JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  check("(b) standingsRun failure: image is '' on every post (no card, no legacy substitute)", posts.every((p) => p.image === ""), JSON.stringify(posts.map((p) => p.image)));
  const logged = await guardEntries(env);
  check("(b) standingsRun failure: guard log carries emerald_endround_fail", logged.some((l) => l.what === "emerald_endround_fail"), JSON.stringify(logged).slice(0, 400));
  check("(b) standingsRun failure: guard log carries NO legacy fallback", !logged.some((l) => /legacy|kahwa_table/.test(l.what || "")), JSON.stringify(logged).slice(0, 300));
  globalThis.fetch = realFetch;
}

// --- (c) legacy flip restores the legacy standings path ---
{
  standingsFetch("ok");
  const env = fakeEnv({ CARD_TEMPLATE: "legacy" });
  await settleSnapshots(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out);
  check("(c) legacy flip: ARG posts use the legacy kahwa_table card", posts.filter((p) => p.message.includes("الدوري الأرجنتيني") && (p.image || "").includes("kahwa_table")).length === 2, JSON.stringify(posts.map((p) => (p.image || "").slice(0, 120))));
  check("(c) legacy flip: no emerald endround URL anywhere", posts.every((p) => !(p.image || "").includes("kahwa_emerald_endround")), JSON.stringify(posts.map((p) => p.image)));
  check("(c) legacy flip: render-table NEVER called", lastRenderPayloads.length === 0, "calls=" + lastRenderPayloads.length);
  globalThis.fetch = realFetch;
}

// --- (g) t2Publish + t2RoundAlbum wired the same way ---
{
  const T = { n: 34, sig: "s", psig: "p",
    rows: [
      { id: "1", en: "Arsenal", ar: "أرسنال", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/359.png", rank: 1, P: 34, W: 22, D: 8, L: 4, GF: 60, GA: 30, GD: 30, PTS: 74, note: "Champions League" },
      { id: "2", en: "Liverpool", ar: "ليفربول", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png", rank: 2, P: 34, W: 21, D: 9, L: 4, GF: 58, GA: 32, GD: 26, PTS: 72, note: "Champions League" },
      { id: "3", en: "Chelsea", ar: "تشيلسي", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/363.png", rank: 3, P: 34, W: 18, D: 10, L: 6, GF: 50, GA: 35, GD: 15, PTS: 64, note: "" },
      { id: "4", en: "Ipswich", ar: "إبسويتش", logo: "", rank: 4, P: 34, W: 5, D: 8, L: 21, GF: 25, GA: 60, GD: -35, PTS: 23, note: "Relegation" },
    ], form: { 1: "WDLWW", 2: "WWLWD" } };
  const C = { lg: "eng.1", key: "eng", ar: "الدوري الإنجليزي الممتاز" };
  stubFetch("ok");
  const env = fakeEnv();
  const outP = [];
  const okP = await t2Publish(env, C, T, "round", false, outP, "test");
  check("(g) t2Publish: returns true with the emerald end-round card", okP === true && outP.length === 1 && (outP[0].image || "").includes("kahwa_emerald_endround"), JSON.stringify(outP.map((o) => (o.image || "").slice(0, 100))));
  check("(g) t2Publish: form reversed to oldest-first in the payload", renderCalls.length === 1 && renderCalls[0].rows[0].form === "WWLDW", JSON.stringify(renderCalls[0] && renderCalls[0].rows.map((r) => r.form)));
  check("(g) t2Publish: zones from notes (1-2 UCL, 4 relegation)", renderCalls[0].zones.length === 2 && renderCalls[0].zones[0].end === 2 && renderCalls[0].zones[1].start === 4, JSON.stringify(renderCalls[0].zones));
  check("(g) t2Publish: history marked, no story", outP[0].round === 34 && outP[0].story === "", JSON.stringify(outP[0]));
  const outA = [];
  const okA = await t2RoundAlbum(env, C, T, "round", false, outA, "test", { fetched: 0 }, Date.now());
  check("(g) t2RoundAlbum: posts the card immediately (kind round_album)", okA === true && outA.length === 1 && outA[0].kind === "round_album" && (outA[0].image || "").includes("kahwa_emerald_endround"), JSON.stringify(outA.map((o) => [o.kind, (o.image || "").slice(0, 80)])));
  // failure -> text-only + loud fail, history still marked
  stubFetch("fail500");
  const env2 = fakeEnv();
  const outP2 = [];
  const okP2 = await t2Publish(env2, C, T, "round", false, outP2, "test");
  check("(g) t2Publish failure: still returns true, text-only, history marked", okP2 === true && outP2.length === 1 && outP2[0].image === "", JSON.stringify(outP2));
  const logged = await guardEntries(env2);
  check("(g) t2Publish failure: guard log emerald_endround_fail", logged.some((l) => l.what === "emerald_endround_fail"), JSON.stringify(logged).slice(0, 300));
  globalThis.fetch = realFetch;
}

console.log(`\nENDROUND-2026-11-24: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
