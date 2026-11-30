// UEFA 36-team league-phase tables on the emerald end-round card (2026-11-25, Momo order).
// Root cause: emeraldEndroundCard throws "bad row count 36" (guard: 2..24 rows), so the
// 25 Nov UCL standings post went text-only (t2Publish catches ANY failure -> emerald_endround_fail).
// Fix (endroundPayloadFromT2): UEFA tables slice to the TOP 12 rows for the card payload;
// zones are computed from the FULL 36 rows then clipped to ranks 1-12 (1-8 R16 + 9-12 playoff).
// Fixtures below are the REAL round-5 tables fetched live from ESPN
// https://site.api.espn.com/apis/v2/sports/soccer/uefa.champions/standings and
// .../uefa.europa/standings on 2026-11-26 ~00:05 CET (36 rows each, round 5, last Slovan 0 pts).
// No live network in this suite: global fetch is stubbed (render-table, Cloudinary).
import { emeraldEndroundCard, endroundZonesFromNotes, endroundPayloadFromT2, endroundPayload, t2Publish, guardFlush, ENDROUND_RENDER_URL, ENDROUND_ZONES } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const pngResp = () => new Response(PNG_1x1, { status: 200, headers: { "content-type": "image/png" } });
let renderCalls = [];
const realFetch = globalThis.fetch;
function stubFetch() {
  renderCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u === ENDROUND_RENDER_URL) { renderCalls.push(JSON.parse(String(opts.body || "{}"))); return pngResp(); }
    if (u.includes("api.cloudinary.com")) return new Response(JSON.stringify({ public_id: "kahwa_br/endround_ucl12", secure_url: "https://res.cloudinary.com/l7scqr2u/image/upload/kahwa_br/endround_ucl12.png" }), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("res.cloudinary.com")) return pngResp();
    return new Response(JSON.stringify({}), { status: 404 });
  };
}
function fakeEnv(extra = {}) {
  const m = new Map();
  return { TABLE_V2: "true", ENABLED: "true", ENDROUND_RENDER_KEY: "test-key", ...extra,
    STATE: { _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const guardEntries = async (env) => { const flushed = []; const fenv = { STATE: { get: async () => "[]", putBatched: async (k, v) => { flushed.push(v); } } }; await guardFlush(fenv); return flushed.flatMap((v) => { try { return JSON.parse(v); } catch { return []; } }); };

const UCL36 = [
  { id: "86", en: "Real Madrid", ar: "Real Madrid", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/86.png", rank: 1, P: 5, W: 5, D: 0, L: 0, GF: 18, GA: 8, GD: 10, PTS: 15, note: "Qualifies for round of 16" },
  { id: "160", en: "Paris Saint-Germain", ar: "Paris Saint-Germain", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/160.png", rank: 2, P: 5, W: 4, D: 1, L: 0, GF: 22, GA: 7, GD: 15, PTS: 13, note: "Qualifies for round of 16" },
  { id: "2572", en: "Como", ar: "Como", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/2572.png", rank: 3, P: 5, W: 4, D: 0, L: 1, GF: 20, GA: 6, GD: 14, PTS: 12, note: "Qualifies for round of 16" },
  { id: "83", en: "Barcelona", ar: "Barcelona", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/83.png", rank: 4, P: 5, W: 4, D: 0, L: 1, GF: 18, GA: 7, GD: 11, PTS: 12, note: "Qualifies for round of 16" },
  { id: "364", en: "Liverpool", ar: "Liverpool", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png", rank: 5, P: 5, W: 4, D: 0, L: 1, GF: 17, GA: 10, GD: 7, PTS: 12, note: "Qualifies for round of 16" },
  { id: "244", en: "Real Betis", ar: "Real Betis", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/244.png", rank: 6, P: 5, W: 4, D: 0, L: 1, GF: 10, GA: 6, GD: 4, PTS: 12, note: "Qualifies for round of 16" },
  { id: "359", en: "Arsenal", ar: "Arsenal", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/359.png", rank: 7, P: 5, W: 3, D: 2, L: 0, GF: 9, GA: 4, GD: 5, PTS: 11, note: "Qualifies for round of 16" },
  { id: "382", en: "Manchester City", ar: "Manchester City", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/382.png", rank: 8, P: 5, W: 3, D: 1, L: 1, GF: 14, GA: 9, GD: 5, PTS: 10, note: "Qualifies for round of 16" },
  { id: "2250", en: "Sporting CP", ar: "Sporting CP", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/2250.png", rank: 9, P: 5, W: 3, D: 1, L: 1, GF: 10, GA: 6, GD: 4, PTS: 10, note: "Knockout phase playoffs - seeded" },
  { id: "124", en: "Borussia Dortmund", ar: "Borussia Dortmund", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/124.png", rank: 10, P: 5, W: 3, D: 1, L: 1, GF: 8, GA: 6, GD: 2, PTS: 10, note: "Knockout phase playoffs - seeded" },
  { id: "362", en: "Aston Villa", ar: "Aston Villa", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/362.png", rank: 11, P: 5, W: 3, D: 0, L: 2, GF: 12, GA: 7, GD: 5, PTS: 9, note: "Knockout phase playoffs - seeded" },
  { id: "110", en: "Internazionale", ar: "Internazionale", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/110.png", rank: 12, P: 5, W: 3, D: 0, L: 2, GF: 10, GA: 6, GD: 4, PTS: 9, note: "Knockout phase playoffs - seeded" },
  { id: "570", en: "Club Brugge", ar: "Club Brugge", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/570.png", rank: 13, P: 5, W: 3, D: 0, L: 2, GF: 11, GA: 10, GD: 1, PTS: 9, note: "Knockout phase playoffs - seeded" },
  { id: "432", en: "Galatasaray", ar: "Galatasaray", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/432.png", rank: 14, P: 5, W: 3, D: 0, L: 2, GF: 9, GA: 9, GD: 0, PTS: 9, note: "Knockout phase playoffs - seeded" },
  { id: "132", en: "Bayern Munich", ar: "Bayern Munich", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/132.png", rank: 15, P: 5, W: 2, D: 2, L: 1, GF: 13, GA: 7, GD: 6, PTS: 8, note: "Knockout phase playoffs - seeded" },
  { id: "436", en: "Fenerbahce", ar: "Fenerbahce", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/436.png", rank: 16, P: 5, W: 2, D: 2, L: 1, GF: 7, GA: 11, GD: -4, PTS: 8, note: "Knockout phase playoffs - seeded" },
  { id: "134", en: "VfB Stuttgart", ar: "VfB Stuttgart", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/134.png", rank: 17, P: 5, W: 2, D: 1, L: 2, GF: 7, GA: 6, GD: 1, PTS: 7, note: "Knockout phase playoffs - unseeded" },
  { id: "1068", en: "Atl\u00e9tico Madrid", ar: "Atl\u00e9tico Madrid", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/1068.png", rank: 18, P: 5, W: 2, D: 1, L: 2, GF: 6, GA: 5, GD: 1, PTS: 7, note: "Knockout phase playoffs - unseeded" },
  { id: "360", en: "Manchester United", ar: "Manchester United", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/360.png", rank: 19, P: 5, W: 2, D: 1, L: 2, GF: 10, GA: 10, GD: 0, PTS: 7, note: "Knockout phase playoffs - unseeded" },
  { id: "2980", en: "Bodo/Glimt", ar: "Bodo/Glimt", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/2980.png", rank: 20, P: 5, W: 2, D: 1, L: 2, GF: 5, GA: 9, GD: -4, PTS: 7, note: "Knockout phase playoffs - unseeded" },
  { id: "4411", en: "LASK Linz", ar: "LASK Linz", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/4411.png", rank: 21, P: 5, W: 2, D: 0, L: 3, GF: 10, GA: 10, GD: 0, PTS: 6, note: "Knockout phase playoffs - unseeded" },
  { id: "437", en: "FC Porto", ar: "FC Porto", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/437.png", rank: 22, P: 5, W: 2, D: 0, L: 3, GF: 7, GA: 7, GD: 0, PTS: 6, note: "Knockout phase playoffs - unseeded" },
  { id: "11420", en: "RB Leipzig", ar: "RB Leipzig", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/11420.png", rank: 23, P: 5, W: 2, D: 0, L: 3, GF: 8, GA: 12, GD: -4, PTS: 6, note: "Knockout phase playoffs - unseeded" },
  { id: "102", en: "Villarreal", ar: "Villarreal", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/102.png", rank: 24, P: 5, W: 2, D: 0, L: 3, GF: 9, GA: 14, GD: -5, PTS: 6, note: "Knockout phase playoffs - unseeded" },
  { id: "104", en: "AS Roma", ar: "AS Roma", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/104.png", rank: 25, P: 5, W: 1, D: 2, L: 2, GF: 12, GA: 10, GD: 2, PTS: 5, note: "Eliminated" },
  { id: "493", en: "Shakhtar Donetsk", ar: "Shakhtar Donetsk", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/493.png", rank: 26, P: 5, W: 1, D: 1, L: 3, GF: 4, GA: 5, GD: -1, PTS: 4, note: "Eliminated" },
  { id: "510", en: "Viking FK", ar: "Viking FK", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/510.png", rank: 27, P: 5, W: 1, D: 1, L: 3, GF: 9, GA: 12, GD: -3, PTS: 4, note: "Eliminated" },
  { id: "114", en: "Napoli", ar: "Napoli", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/114.png", rank: 28, P: 5, W: 1, D: 1, L: 3, GF: 8, GA: 13, GD: -5, PTS: 4, note: "Eliminated" },
  { id: "166", en: "Lille", ar: "Lille", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/166.png", rank: 29, P: 5, W: 1, D: 1, L: 3, GF: 6, GA: 11, GD: -5, PTS: 4, note: "Eliminated" },
  { id: "148", en: "PSV Eindhoven", ar: "PSV Eindhoven", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/148.png", rank: 30, P: 5, W: 1, D: 1, L: 3, GF: 4, GA: 9, GD: -5, PTS: 4, note: "Eliminated" },
  { id: "887", en: "AEK Athens", ar: "AEK Athens", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/887.png", rank: 31, P: 5, W: 1, D: 0, L: 4, GF: 5, GA: 12, GD: -7, PTS: 3, note: "Eliminated" },
  { id: "142", en: "Feyenoord Rotterdam", ar: "Feyenoord Rotterdam", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/142.png", rank: 32, P: 5, W: 1, D: 0, L: 4, GF: 4, GA: 12, GD: -8, PTS: 3, note: "Eliminated" },
  { id: "21922", en: "Sabah FK", ar: "Sabah FK", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/21922.png", rank: 33, P: 5, W: 1, D: 0, L: 4, GF: 5, GA: 14, GD: -9, PTS: 3, note: "Eliminated" },
  { id: "175", en: "Lens", ar: "Lens", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/175.png", rank: 34, P: 5, W: 1, D: 0, L: 4, GF: 5, GA: 19, GD: -14, PTS: 3, note: "Eliminated" },
  { id: "494", en: "Slavia Prague", ar: "Slavia Prague", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/494.png", rank: 35, P: 5, W: 0, D: 1, L: 4, GF: 5, GA: 10, GD: -5, PTS: 1, note: "Eliminated" },
  { id: "521", en: "Slovan Bratislava", ar: "Slovan Bratislava", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/521.png", rank: 36, P: 5, W: 0, D: 0, L: 5, GF: 1, GA: 19, GD: -18, PTS: 0, note: "Eliminated" },
];

const UEL36 = [
  { id: "1929", en: "Benfica", ar: "Benfica", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/1929.png", rank: 1, P: 4, W: 4, D: 0, L: 0, GF: 13, GA: 3, GD: 10, PTS: 12, note: "Qualifies for round of 16" },
  { id: "349", en: "AFC Bournemouth", ar: "AFC Bournemouth", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/349.png", rank: 2, P: 4, W: 4, D: 0, L: 0, GF: 11, GA: 2, GD: 9, PTS: 12, note: "Qualifies for round of 16" },
  { id: "622", en: "Ferencvaros", ar: "Ferencvaros", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/622.png", rank: 3, P: 4, W: 4, D: 0, L: 0, GF: 11, GA: 3, GD: 8, PTS: 12, note: "Qualifies for round of 16" },
  { id: "5807", en: "Union St.-Gilloise", ar: "Union St.-Gilloise", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/5807.png", rank: 4, P: 4, W: 3, D: 1, L: 0, GF: 10, GA: 2, GD: 8, PTS: 10, note: "Qualifies for round of 16" },
  { id: "111", en: "Juventus", ar: "Juventus", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/111.png", rank: 5, P: 4, W: 3, D: 1, L: 0, GF: 11, GA: 4, GD: 7, PTS: 10, note: "Qualifies for round of 16" },
  { id: "435", en: "Olympiacos", ar: "Olympiacos", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/435.png", rank: 6, P: 4, W: 3, D: 1, L: 0, GF: 4, GA: 1, GD: 3, PTS: 10, note: "Qualifies for round of 16" },
  { id: "131", en: "Bayer Leverkusen", ar: "Bayer Leverkusen", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/131.png", rank: 7, P: 4, W: 3, D: 0, L: 1, GF: 8, GA: 1, GD: 7, PTS: 9, note: "Qualifies for round of 16" },
  { id: "1895", en: "Besiktas", ar: "Besiktas", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/1895.png", rank: 8, P: 4, W: 2, D: 1, L: 1, GF: 11, GA: 8, GD: 3, PTS: 7, note: "Qualifies for round of 16" },
  { id: "597", en: "Dinamo Zagreb", ar: "Dinamo Zagreb", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/597.png", rank: 9, P: 4, W: 2, D: 1, L: 1, GF: 5, GA: 4, GD: 1, PTS: 7, note: "Knockout phase playoffs - seeded" },
  { id: "490", en: "Levski Sofia", ar: "Levski Sofia", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/490.png", rank: 10, P: 4, W: 2, D: 1, L: 1, GF: 4, GA: 3, GD: 1, PTS: 7, note: "Knockout phase playoffs - seeded" },
  { id: "366", en: "Sunderland", ar: "Sunderland", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/366.png", rank: 11, P: 4, W: 2, D: 1, L: 1, GF: 4, GA: 4, GD: 0, PTS: 7, note: "Knockout phase playoffs - seeded" },
  { id: "147", en: "NEC Nijmegen", ar: "NEC Nijmegen", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/147.png", rank: 12, P: 4, W: 2, D: 1, L: 1, GF: 8, GA: 9, GD: -1, PTS: 7, note: "Knockout phase playoffs - seeded" },
  { id: "167", en: "Lyon", ar: "Lyon", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/167.png", rank: 13, P: 4, W: 2, D: 1, L: 1, GF: 6, GA: 7, GD: -1, PTS: 7, note: "Knockout phase playoffs - seeded" },
  { id: "140", en: "AZ Alkmaar", ar: "AZ Alkmaar", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/140.png", rank: 14, P: 4, W: 2, D: 0, L: 2, GF: 7, GA: 4, GD: 3, PTS: 6, note: "Knockout phase playoffs - seeded" },
  { id: "441", en: "Anderlecht", ar: "Anderlecht", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/441.png", rank: 15, P: 4, W: 2, D: 0, L: 2, GF: 6, GA: 3, GD: 3, PTS: 6, note: "Knockout phase playoffs - seeded" },
  { id: "1010", en: "OFI Crete", ar: "OFI Crete", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/1010.png", rank: 16, P: 4, W: 2, D: 0, L: 2, GF: 5, GA: 4, GD: 1, PTS: 6, note: "Knockout phase playoffs - seeded" },
  { id: "169", en: "Stade Rennais", ar: "Stade Rennais", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/169.png", rank: 17, P: 4, W: 1, D: 3, L: 0, GF: 4, GA: 3, GD: 1, PTS: 6, note: "Knockout phase playoffs - unseeded" },
  { id: "617", en: "Omonia Nicosia", ar: "Omonia Nicosia", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/617.png", rank: 18, P: 4, W: 2, D: 0, L: 2, GF: 6, GA: 7, GD: -1, PTS: 6, note: "Knockout phase playoffs - unseeded" },
  { id: "21615", en: "Torreense", ar: "Torreense", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/21615.png", rank: 19, P: 4, W: 2, D: 0, L: 2, GF: 7, GA: 9, GD: -2, PTS: 6, note: "Knockout phase playoffs - unseeded" },
  { id: "89", en: "Real Sociedad", ar: "Real Sociedad", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/89.png", rank: 20, P: 4, W: 1, D: 2, L: 1, GF: 9, GA: 4, GD: 5, PTS: 5, note: "Knockout phase playoffs - unseeded" },
  { id: "384", en: "Crystal Palace", ar: "Crystal Palace", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/384.png", rank: 21, P: 4, W: 1, D: 2, L: 1, GF: 9, GA: 6, GD: 3, PTS: 5, note: "Knockout phase playoffs - unseeded" },
  { id: "433", en: "Sparta Prague", ar: "Sparta Prague", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/433.png", rank: 22, P: 4, W: 1, D: 1, L: 2, GF: 6, GA: 6, GD: 0, PTS: 4, note: "Knockout phase playoffs - unseeded" },
  { id: "7911", en: "TSG Hoffenheim", ar: "TSG Hoffenheim", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/7911.png", rank: 23, P: 4, W: 1, D: 1, L: 2, GF: 6, GA: 6, GD: 0, PTS: 4, note: "Knockout phase playoffs - unseeded" },
  { id: "3746", en: "SK Sturm Graz", ar: "SK Sturm Graz", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/3746.png", rank: 24, P: 4, W: 1, D: 1, L: 2, GF: 3, GA: 6, GD: -3, PTS: 4, note: "Knockout phase playoffs - unseeded" },
  { id: "3362", en: "NK Celje", ar: "NK Celje", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/3362.png", rank: 25, P: 4, W: 1, D: 1, L: 2, GF: 5, GA: 9, GD: -4, PTS: 4, note: "Eliminated" },
  { id: "2790", en: "RB Salzburg", ar: "RB Salzburg", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/2790.png", rank: 26, P: 4, W: 1, D: 1, L: 2, GF: 3, GA: 8, GD: -5, PTS: 4, note: "Eliminated" },
  { id: "85", en: "Celta Vigo", ar: "Celta Vigo", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/85.png", rank: 27, P: 4, W: 1, D: 0, L: 3, GF: 4, GA: 6, GD: -2, PTS: 3, note: "Eliminated" },
  { id: "103", en: "AC Milan", ar: "AC Milan", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/103.png", rank: 28, P: 4, W: 1, D: 0, L: 3, GF: 4, GA: 7, GD: -3, PTS: 3, note: "Eliminated" },
  { id: "11505", en: "Jagiellonia Bialystok", ar: "Jagiellonia Bialystok", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/11505.png", rank: 29, P: 4, W: 1, D: 0, L: 3, GF: 4, GA: 7, GD: -3, PTS: 3, note: "Eliminated" },
  { id: "11706", en: "Viktoria Plzen", ar: "Viktoria Plzen", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/11706.png", rank: 30, P: 4, W: 1, D: 0, L: 3, GF: 3, GA: 7, GD: -4, PTS: 3, note: "Eliminated" },
  { id: "176", en: "Marseille", ar: "Marseille", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/176.png", rank: 31, P: 4, W: 1, D: 0, L: 3, GF: 2, GA: 6, GD: -4, PTS: 3, note: "Eliminated" },
  { id: "256", en: "Celtic", ar: "Celtic", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/256.png", rank: 32, P: 4, W: 1, D: 0, L: 3, GF: 6, GA: 11, GD: -5, PTS: 3, note: "Eliminated" },
  { id: "13083", en: "Hapoel Be'er", ar: "Hapoel Be'er", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/13083.png", rank: 33, P: 4, W: 0, D: 1, L: 3, GF: 1, GA: 8, GD: -7, PTS: 1, note: "Eliminated" },
  { id: "987", en: "Lillestrom", ar: "Lillestrom", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/987.png", rank: 34, P: 4, W: 0, D: 1, L: 3, GF: 2, GA: 10, GD: -8, PTS: 1, note: "Eliminated" },
  { id: "2990", en: "Lech Poznan", ar: "Lech Poznan", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/2990.png", rank: 35, P: 4, W: 0, D: 1, L: 3, GF: 2, GA: 12, GD: -10, PTS: 1, note: "Eliminated" },
  { id: "20024", en: "Ararat-Armenia", ar: "Ararat-Armenia", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/20024.png", rank: 36, P: 4, W: 0, D: 0, L: 4, GF: 4, GA: 14, GD: -10, PTS: 0, note: "Eliminated" },
];

// ---------- fixture sanity (real ESPN round-5 shape) ----------
check("fixture UCL36: 36 rows, round 5 (all P=5), last Slovan Bratislava 0 pts",
  UCL36.length === 36 && UCL36.every((r) => r.P === 5) && UCL36[35].en === "Slovan Bratislava" && UCL36[35].PTS === 0,
  "last=" + JSON.stringify(UCL36[35]));
check("fixture UCL36: top 12 = RMA 15, PSG 13, Como/Bar/Liv/Betis 12, Ars 11, MCI/Spo/Dor 10, AVL/Inter 9",
  UCL36.slice(0, 12).map((r) => r.PTS).join(",") === "15,13,12,12,12,12,11,10,10,10,9,9", UCL36.slice(0, 12).map((r) => r.en + " " + r.PTS).join(", "));
check("fixture UEL36: 36 rows, first Benfica 12 pts", UEL36.length === 36 && UEL36[0].en === "Benfica" && UEL36[0].PTS === 12);

// ---------- (a) UCL 36-row: old behaviour throws, new payload slices to top 12 ----------
{
  const env = fakeEnv();
  const payload36 = { league: "uefa.champions", round: 5, rows: UCL36.map((r) => ({ rank: r.rank, team: r.en, played: r.P, W: r.W, D: r.D, L: r.L, GF: r.GF, GA: r.GA, GD: r.GD, pts: r.PTS, form: null })), zones: [] };
  stubFetch();
  let threw = "";
  try { await emeraldEndroundCard(env, { lg: "uefa.champions", lgAr: "دوري أبطال أوروبا", zone: "", rnd: 5, payload: payload36 }); } catch (e) { threw = e.message; }
  check("(a) guard UNCHANGED: a raw 36-row payload still throws 'bad row count 36' (fail-loud, no silent render)", /bad row count 36/.test(threw), threw);

  const C = { lg: "uefa.champions", key: "ucl", ar: "دوري أبطال أوروبا", uefa: 1 };
  const T = { n: 5, sig: "s", psig: "p", rows: UCL36, form: {} };
  const pl = await endroundPayloadFromT2(env, C, T);
  check("(a) UCL payload: 12 rows (sliced from 36)", pl.rows.length === 12, "rows=" + pl.rows.length);
  check("(a) UCL payload: first row Real Madrid 15 pts, 12th Internazionale 9 pts",
    pl.rows[0].team === "Real Madrid" && pl.rows[0].pts === 15 && pl.rows[11].team === "Internazionale" && pl.rows[11].pts === 9,
    JSON.stringify(pl.rows[0]) + " / " + JSON.stringify(pl.rows[11]));
  check("(a) UCL payload: ranks stay 1-12 (no renumbering)", pl.rows.every((r, i) => r.rank === i + 1));
  check("(a) UCL payload: zones == [{1-8 R16 #22D39B}, {9-12 playoff #4FB3FF}]",
    pl.zones.length === 2 && pl.zones[0].start === 1 && pl.zones[0].end === 8 && pl.zones[0].color === "#22D39B" && pl.zones[0].label === "تأهل مباشر لثمن النهائي" && pl.zones[1].start === 9 && pl.zones[1].end === 12 && pl.zones[1].color === "#4FB3FF" && pl.zones[1].label === "الملحق",
    JSON.stringify(pl.zones));
  const zonesOnSliced = endroundZonesFromNotes(UCL36.slice(0, 12), true);
  check("(a) zones from FULL 36 clipped to 1-12 == zones computed on the sliced 12 rows", JSON.stringify(zonesOnSliced) === JSON.stringify(pl.zones), JSON.stringify(zonesOnSliced));
  const zonesFull = endroundZonesFromNotes(UCL36, true);
  check("(a) zones on full 36 are 1-8 R16 + 9-24 playoff + 25-36 eliminated (clipping only drops 13+)", zonesFull.length === 3 && zonesFull[1].end === 24 && zonesFull[2].start === 25, JSON.stringify(zonesFull));

  const url = await emeraldEndroundCard(env, { lg: "uefa.champions", lgAr: "دوري أبطال أوروبا", zone: "", rnd: 5, payload: pl });
  check("(a) sliced payload renders: emerald end-round card URL (std base, 12 rows -> h_1350)", url.includes("/kahwa_emerald_endround.jpg") && url.includes("h_1350") && !url.includes("_tall"), url.slice(0, 160));
  check("(a) render-table received the 12-row payload (not 36)", renderCalls.length === 1 && renderCalls[0].rows.length === 12, "calls=" + renderCalls.length + " rows=" + (renderCalls[0] && renderCalls[0].rows.length));
  globalThis.fetch = realFetch;

  // end-to-end: t2Publish with the 36-row T posts WITH the card (was text-only tonight)
  stubFetch();
  const env2 = fakeEnv();
  const out = [];
  const ok = await t2Publish(env2, C, T, "round", false, out, "test-ucl36");
  check("(a) t2Publish UCL 36-row: returns true WITH the emerald card (emerald_endround=card)", ok === true && out.length === 1 && (out[0].image || "").includes("kahwa_emerald_endround") && out[0].emerald_endround === "card", JSON.stringify(out.map((o) => [o.emerald_endround, (o.image || "").slice(0, 80)])));
  const logged = await guardEntries(env2);
  check("(a) t2Publish UCL 36-row: NO emerald_endround_fail logged", !logged.some((l) => l.what === "emerald_endround_fail"), JSON.stringify(logged).slice(0, 300));
  globalThis.fetch = realFetch;
}

// ---------- (c) UEL 36-row: same code path slices to 12 ----------
{
  const env = fakeEnv();
  const C = { lg: "uefa.europa", key: "uel", ar: "الدوري الأوروبي", uefa: 1 };
  const T = { n: 5, sig: "s", psig: "p", rows: UEL36, form: {} };
  const pl = await endroundPayloadFromT2(env, C, T);
  check("(c) UEL payload: 12 rows, first Benfica 12 pts", pl.rows.length === 12 && pl.rows[0].team === "Benfica" && pl.rows[0].pts === 12, "rows=" + pl.rows.length + " first=" + JSON.stringify(pl.rows[0]));
  check("(c) UEL payload: zones == [{1-8 R16}, {9-12 playoff}]", pl.zones.length === 2 && pl.zones[0].start === 1 && pl.zones[0].end === 8 && pl.zones[1].start === 9 && pl.zones[1].end === 12, JSON.stringify(pl.zones));
  stubFetch();
  const url = await emeraldEndroundCard(env, { lg: "uefa.europa", lgAr: "الدوري الأوروبي", zone: "", rnd: 5, payload: pl });
  check("(c) UEL sliced payload renders an emerald card", url.includes("/kahwa_emerald_endround.jpg"), url.slice(0, 120));
  globalThis.fetch = realFetch;
}

// ---------- (b) ARG / ALG regression: non-UEFA payloads byte-identical ----------
{
  const env = fakeEnv();
  // domestic 16-row T2 table (ARG-shaped: top run + bottom relegation run in the notes)
  const dom16 = Array.from({ length: 16 }, (_, i) => ({ id: String(100 + i), en: "Team" + (i + 1), ar: "Team" + (i + 1), logo: "", rank: i + 1, P: 16, W: 8, D: 4, L: 4, GF: 20, GA: 12, GD: 8, PTS: 28,
    note: i < 2 ? "Champions League" : i >= 14 ? "Relegation" : "" }));
  const Cdom = { lg: "arg.1", key: "arg", ar: "الدوري الأرجنتيني" };
  const plDom = await endroundPayloadFromT2(env, Cdom, { n: 16, sig: "s", psig: "p", rows: dom16, form: {} });
  check("(b) domestic 16-row payload UNCHANGED: still 16 rows", plDom.rows.length === 16, "rows=" + plDom.rows.length);
  check("(b) domestic zones UNCHANGED: endroundZonesFromNotes on the full rows, no clipping",
    JSON.stringify(plDom.zones) === JSON.stringify(endroundZonesFromNotes(dom16, false)) && plDom.zones.length === 2 && plDom.zones[0].end === 2 && plDom.zones[1].start === 15, JSON.stringify(plDom.zones));
  // ALG config entries untouched
  check("(b) ENDROUND_ZONES.arg.1 still 1-8 green, ENDROUND_ZONES.alg still 1-2/3/14-16",
    ENDROUND_ZONES["arg.1"].length === 1 && ENDROUND_ZONES["arg.1"][0].start === 1 && ENDROUND_ZONES["arg.1"][0].end === 8 && ENDROUND_ZONES["arg.1"][0].color === "#35E5A0" &&
    ENDROUND_ZONES.alg.length === 3 && ENDROUND_ZONES.alg[2].start === 14 && ENDROUND_ZONES.alg[2].end === 16, JSON.stringify(ENDROUND_ZONES));
  // endroundPayload (standingsRun path, L6127) untouched: 16-row ALG payload passes the guard
  const algRows = Array.from({ length: 16 }, (_, i) => ({ r: i + 1, en: "Team" + (i + 1), g: 10, W: 6, D: 3, L: 1, GF: 14, GA: 4, GD: 10, PTS: 21 }));
  const ar = new Map(algRows.map((r) => [r.en, r.en])), form = new Map(algRows.map((r) => [r.en, null])), crest = new Map(algRows.map((r) => [r.en, ""]));
  const plAlg = endroundPayload("alg", 10, algRows, ar, form, crest, ENDROUND_ZONES.alg);
  check("(b) endroundPayload ALG 16 rows unchanged (rows + zones as before)", plAlg.rows.length === 16 && plAlg.zones.length === 3, "rows=" + plAlg.rows.length);
  stubFetch();
  const urlAlg = await emeraldEndroundCard(env, { lg: "alg", lgAr: "الرابطة المحترفة الأولى", zone: "", rnd: 10, payload: plAlg });
  check("(b) ALG 16-row payload still renders an emerald card", urlAlg.includes("/kahwa_emerald_endround.jpg"), urlAlg.slice(0, 120));
  globalThis.fetch = realFetch;
}

console.log(`\nENDROUND-UCL36-2026-11-25: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
