// test-egy1-fotmob-standings-2026-12-11.mjs — egy.1 FotMob standings source
// (Momo approved clone fix 11 Dec 2026). ESPN egy.1 standings is HTTP 400 dead
// (live-verified 11 Dec); egy.1 hit the ESPN branch and skipped every slot.
// FotMob league id 519 now feeds standingsRun + stNextRoundCheck, fail-closed.
// No live network: global fetch is stubbed.
import { standingsRun, stNextRoundCheck, stFmTableRows, stFmStandingsParse, ENDROUND_ZONES, ENDROUND_RENDER_URL, TEAMS_EXTRA } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const EGY = ["Pyramids FC", "Al Ahly SC", "Zamalek SC", "Ceramica Cleopatra", "Al Masry", "Smouha SC", "ZED FC", "ENPPI", "National Bank of Egypt", "El Gouna", "Ismaily SC", "Al Ittihad Alexandria", "Pharco FC", "Modern Sport", "Tala'ea El Gaish", "Ghazl El Mahalla", "Arab Contractors", "Wadi Degla", "Haras El Hodoud", "Suez Petrojet"];
const fmRow = (name, i, gp = 10) => { const W = Math.max(0, 10 - Math.floor(i / 2)), D = Math.min(2, gp - W), L = gp - W - D, GF = 20 - i, GA = 5 + i;
  return { name, shortName: name, id: 500000 + i, played: gp, wins: W, draws: D, losses: L, scoresStr: `${GF}-${GA}`, goalConDiff: GF - GA, pts: 3 * W + D, idx: i + 1, deduction: null, qualColor: null }; };
const seasonNow = () => { const d = new Date(); const y0 = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; return `${y0}/${y0 + 1}`; };
const egyPayload = (rows = EGY.map((t, i) => fmRow(t, i))) => ({ details: { id: 519, country: "EGY", selectedSeason: seasonNow(), latestSeason: seasonNow() },
  table: [{ data: { leagueId: 519, ccode: "EGY", table: { all: rows } } }] });
const compositePayload = () => ({ details: { id: 519, country: "EGY", selectedSeason: seasonNow() },
  table: [{ data: { leagueId: 519, ccode: "EGY", composite: true, tables: [
    { leagueId: 923879, leagueName: "Championship Group", table: { all: EGY.slice(0, 6).map((t, i) => fmRow(t, i, 15)) } },
    { leagueId: 923880, leagueName: "relegation group", table: { all: EGY.slice(6).map((t, i) => fmRow(t, i, 15)) } } ] } }] });

// ---------- parser units ----------
{
  const t = stFmStandingsParse(egyPayload(), "egy.1", seasonNow());
  check("parse: single table 20 rows, suf/zone empty", t && t.length === 1 && t[0].rows.length === 20 && t[0].suf === "" && t[0].zone === "");
  const r0 = t[0].rows[0];
  check("parse: ESPN row shape, id blank, crest logo", r0.t === "Pyramids FC" && r0.id === "" && r0.logo === "https://images.fotmob.com/image_resources/logo/teamlogo/500000.png" && r0.r === 1 && r0.PTS === r0.p && r0.note === "", JSON.stringify(r0));
  check("parse: null body (wrong-id form) rejected", stFmStandingsParse(null, "egy.1", seasonNow()) === null);
  const wrongId = egyPayload(); wrongId.details.id = 1000001827;
  check("parse: wrong details.id rejected", stFmStandingsParse(wrongId, "egy.1", seasonNow()) === null);
  const wrongC = egyPayload(); wrongC.details.country = "ENG";
  check("parse: wrong country rejected", stFmStandingsParse(wrongC, "egy.1", seasonNow()) === null);
  check("parse: wrong season rejected", stFmStandingsParse(egyPayload(), "egy.1", "1999/2000") === null);
  const wrongLg = egyPayload(); wrongLg.table[0].data.leagueId = 47;
  check("parse: wrong leagueId rejected", stFmStandingsParse(wrongLg, "egy.1", seasonNow()) === null);
  const badPts = EGY.map((x, i) => fmRow(x, i)); badPts[3].pts += 1;
  check("rows: pts arithmetic violation rejected", stFmTableRows(badPts) === null);
  const badPlayed = EGY.map((x, i) => fmRow(x, i)); badPlayed[0].played += 1;
  check("rows: played!=W+D+L rejected", stFmTableRows(badPlayed) === null);
  const badGd = EGY.map((x, i) => fmRow(x, i)); badGd[1].goalConDiff += 1;
  check("rows: GD mismatch rejected", stFmTableRows(badGd) === null);
  const gap = EGY.map((x, i) => fmRow(x, i)); gap[5].idx = 9;
  check("rows: idx gap rejected", stFmTableRows(gap) === null);
  const dup = EGY.map((x, i) => fmRow(x, i)); dup[4].id = dup[3].id;
  check("rows: duplicate id rejected", stFmTableRows(dup) === null);
  const ded = EGY.map((x, i) => fmRow(x, i)); ded[0].deduction = 3; ded[0].pts -= 3;
  check("rows: deduction honoured", stFmTableRows(ded) !== null);
  const comp = stFmStandingsParse(compositePayload(), "egy.1", seasonNow());
  check("composite: two groups suf :0/:1 + Arabic labels", comp && comp.length === 2 && comp[0].suf === ":0" && comp[1].suf === ":1" && comp[0].zone === "مجموعة التتويج" && comp[1].zone === "مجموعة الهبوط" && comp[0].rows.length === 6 && comp[1].rows.length === 14, JSON.stringify(comp && comp.map((c) => [c.suf, c.zone, c.rows.length])));
  const compBad = compositePayload(); compBad.table[0].data.tables[1].leagueName = "Mystery Group";
  check("composite: unknown group name fails closed", stFmStandingsParse(compBad, "egy.1", seasonNow()) === null);
  check("alias: Suez Petrojet Arabic", TEAMS_EXTRA["Suez Petrojet"] === "بتروجيت");
}

// ---------- integration: standingsRun dry/force + fetch-fail + stNextRoundCheck ----------
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let FM_EGY = egyPayload(), renderPayloads = [], fetchUrls = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url); fetchUrls.push(u);
  const body = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (u === ENDROUND_RENDER_URL) { renderPayloads.push(JSON.parse(String(opts.body || "{}"))); return new Response(PNG_1x1, { status: 200, headers: { "content-type": "image/png" } }); }
  if (u.includes("api.cloudinary.com")) return body({ public_id: "kahwa_br/endround_test", secure_url: "https://res.cloudinary.com/x/image/upload/kahwa_br/endround_test.png" });
  if (u.includes("res.cloudinary.com")) return new Response(PNG_1x1, { status: 200, headers: { "content-type": "image/png" } });
  if (u.includes("fotmob.com/api/data/leagues?id=519")) return FM_EGY === null ? body(null) : body(FM_EGY);
  if (u.includes("fotmob.com")) return body({ leagues: [] });
  if (u.includes("/standings")) return body({ children: [] });
  if (u.includes("en.wikipedia.org")) return body({ parse: { wikitext: "" } });
  return body({ events: [] });
};
function fakeEnv(extra = {}) {
  const m = new Map();
  return { TABLE_V2: "true", ENABLED: "true", ENDROUND_RENDER_KEY: "test-key", ...extra,
    STATE: { _m: m, get: async (k, type) => { const v = m.get(k); return v === undefined ? null : type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
{
  FM_EGY = egyPayload(); renderPayloads = []; fetchUrls = [];
  const env = fakeEnv();
  const out = await standingsRun(env, true, true);
  const posts = out.filter((o) => o.kind === "standings");
  check("run dry/force: egy table posts", posts.length >= 1, JSON.stringify(out.map((o) => o.skip || o.kind)));
  check("run dry/force: FotMob 519 fetched, ESPN egy standings never hit", fetchUrls.some((u) => u.includes("leagues?id=519")) && !fetchUrls.some((u) => u.includes("soccer/egy.1/standings")), fetchUrls.filter((u) => u.includes("egy")).join(" "));
  check("run dry/force: emerald payload zones 1-6, 20 rows, crest present", renderPayloads.length === 1 && JSON.stringify(renderPayloads[0].zones) === JSON.stringify(ENDROUND_ZONES["egy.1"]) && renderPayloads[0].rows.length === 20 && !!renderPayloads[0].rows[0].crestUrl, JSON.stringify(renderPayloads.map((p) => [p.zones, p.rows.length])));
  check("run dry/force: nothing sealed in dry", (await env.STATE.get("st:round:egy.1:10")) === null);
}
{
  FM_EGY = null; renderPayloads = [];
  const env = fakeEnv();
  const out = await standingsRun(env, true, true);
  check("run fetch-fail: egy skips standings fetch, no post, no seal", out.some((o) => o.id === "egy.1" && o.skip === "standings fetch") && !out.some((o) => o.kind === "standings") && (await env.STATE.get("st:round:egy.1:10")) === null, JSON.stringify(out.map((o) => o.id + ":" + (o.skip || o.kind))));
}
{
  // stopped parity: ENABLED!=true, non-dry force -> warm snap, no post/seal/render for egy
  FM_EGY = egyPayload(); renderPayloads = [];
  const env = fakeEnv({ ENABLED: "false" });
  const out = await standingsRun(env, false, true);
  check("stopped: egy not posted/sealed/rendered", !out.some((o) => o.kind === "standings") && (await env.STATE.get("st:round:egy.1:10")) === null && renderPayloads.length === 0, JSON.stringify(out.map((o) => o.id + ":" + (o.skip || o.kind))));
  check("stopped: egy skip is publishing-stopped parity", out.some((o) => o.id === "egy.1" && /publishing stopped/.test(o.skip || "")), JSON.stringify(out.filter((o) => o.id === "egy.1")));
}
{
  // stNextRoundCheck: all teams played 10, next fixture in 12h between two egy teams -> next round, ok
  FM_EGY = egyPayload();
  const now = Date.now();
  const ev = [{ home: "Zamalek SC", away: "Smouha SC", date: new Date(now - 5 * 3600000).toISOString(), st: "post" },
    { home: "Pyramids FC", away: "Al Ahly SC", date: new Date(now + 12 * 3600000).toISOString(), st: "pre" }];
  const rr = await stNextRoundCheck(fakeEnv(), { k: "egy.1", src: "fotmob" }, ev, now);
  check("stNextRoundCheck egy: next-round fixture passes", rr.ok === true, JSON.stringify(rr));
  FM_EGY = null;
  const rr2 = await stNextRoundCheck(fakeEnv(), { k: "egy.1", src: "fotmob" }, ev, now);
  check("stNextRoundCheck egy: fetch failure fail-closed", rr2.ok === false, JSON.stringify(rr2));
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
