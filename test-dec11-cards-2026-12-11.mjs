// Dec11 card bases wiring (2026-12-11) — regression tests. No network.
import { readFileSync } from "node:fs";
import { emeraldCardUrl, penCardUrl, DEC11_BASE, nbaCardUrl, nbaNightCardUrl, nbaMatchCardUrl, emeraldScorersCardUrl, potwCardUrl, totwCardUrl, albumCoverCardUrl, albumSlideCardUrl, NBA_CARD_SUMMARY, NBA_CARD_MATCH } from "./worker.js";
let pass = 0, fail = 0;
const check = (n, c, x = "") => { console.log((c ? "PASS" : "FAIL") + " — " + n + (c ? "" : " " + String(x).slice(0, 200))); c ? pass++ : fail++; };
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

// registry: all 30 Dec11 bases
check("DEC11_BASE has 30 entries", Object.keys(DEC11_BASE).length === 30, Object.keys(DEC11_BASE).length);
check("all ids are kahwa_emerald_*_base_*", Object.values(DEC11_BASE).every((v) => /^kahwa_emerald_.+_base_1080(x1350)?$/.test(v)));
check("bad kahwa_emerald_pen gone from code", !src.includes('"kahwa_emerald_pen"'));

// pen: new base + MAP geometry (minute centre 260,480 -> g_center x-280,y-60)
const pen = penCardUrl({ home: "مصر", away: "المغرب", hs: 1, as: 1, homeEn: "Egypt", awayEn: "Morocco", pen: { min: "67", player: "عمر مرموش", team: "مصر", side: "left" } });
check("pen uses penalty_missed base", pen.endsWith("/kahwa_emerald_penalty_missed_base_1080.jpg"), pen);
check("pen minute at MAP slot", pen.includes("g_center,x_-280,y_-60"), pen);
check("pen scorestrip home right", pen.includes("x_275,y_292") && pen.includes("x_-275,y_292"), pen);
check("pen no comp/label overlay layers beyond 6", (pen.match(/l_text/g) || []).length === 8, pen);
check("pen without minute -> empty", penCardUrl({ home: "مصر", away: "المغرب", hs: 0, as: 0 }) === "");

// NBA night
const night = nbaCardUrl("summary", { day: "20261211", games: [
  { home: "Boston Celtics", away: "Miami Heat", hs: 110, as: 102 },
  { home: "LA Clippers", away: "Denver Nuggets", hs: 99, as: 105, ot: true },
], star: { name: "جيسون تاتوم", team: "بوسطن سيلتيكس", pts: 34 } });
check("nba night base", night.endsWith("/kahwa_emerald_nba_night_base_1080.jpg"), night);
check("nba night winner score accent layer present", night.includes("co_rgb:35E5A0"));
check("nba night >6 games -> empty (no silent truncation)", nbaNightCardUrl({ games: Array(7).fill({ home: "Boston Celtics", away: "Miami Heat", hs: 1, as: 0 }) }) === "");
check("nba night tie -> empty", nbaNightCardUrl({ games: [{ home: "Boston Celtics", away: "Miami Heat", hs: 100, as: 100 }] }) === "");
check("nba night unmapped -> empty", nbaNightCardUrl({ games: [{ home: "X", away: "Miami Heat", hs: 1, as: 0 }] }) === "");
check("NBA_CARD constants point at Dec11", NBA_CARD_SUMMARY === DEC11_BASE.nba_night && NBA_CARD_MATCH === DEC11_BASE.nba_match);

// NBA match
const match = nbaCardUrl("match", { lg: "النهائي الكبير", home: "Boston Celtics", away: "Miami Heat", hs: 110, as: 102, series: "بوسطن يتقدم 2-1", top: { name: "جيسون تاتوم", pts: 34, team: "Boston Celtics" } });
check("nba match base", match.endsWith("/kahwa_emerald_nba_match_base_1080.jpg"), match);
check("nba match unknown kind -> empty", nbaCardUrl("x", {}) === "");
check("nba match tie -> empty", nbaMatchCardUrl({ home: "Boston Celtics", away: "Miami Heat", hs: 9, as: 9 }) === "");

// scorers
const sc = emeraldScorersCardUrl({ comp: "الدوري الإنجليزي", date: "حتى 11 ديسمبر", rows: [
  { rank: 1, name: "إيرلينغ هالاند", team: "مانشستر سيتي", goals: 14, crestUrl: "https://a.espncdn.com/i/teamlogos/soccer/500/382.png", teamEn: "Manchester City" },
  { rank: 2, name: "محمد صلاح", team: "ليفربول", goals: 12, teamEn: "Liverpool" },
] });
check("scorers base", sc.endsWith("/kahwa_emerald_scorers_base_1080.jpg"), sc);
check("scorers crest fetch layer", sc.includes("l_fetch:"));
check("scorers >6 rows -> empty", emeraldScorersCardUrl({ rows: Array(7).fill({ rank: 1, name: "أ", team: "ب", goals: 1 }) }) === "");
check("scorers bad goals -> empty", emeraldScorersCardUrl({ rows: [{ rank: 1, name: "أ", team: "ب", goals: "x" }] }) === "");
check("scorers emerald branch wired + holds removed", src.includes("emeraldScorersCardUrl({ comp: L.ar") && !src.includes("scorers-held") && !src.includes("posted && !EMERALD_ON(env)) { try { await scorersCard"));

// POTW / TOTW (Arabic resolution via AWARDS_AR/playerLookup — use names the caption path accepts; unresolved must fail closed)
check("potw renders Dec11 base", potwCardUrl({ name: "Kylian Mbappé", club: "Real Madrid", round: 6 }).endsWith("/kahwa_emerald_player_of_week_base_1080.jpg"));
check("potw unresolved name -> empty", potwCardUrl({ name: "Zzz Qqq", club: "Nowhere FC", round: 6 }) === "");
check("totw wrong xi size -> empty", totwCardUrl({ xi: [], round: 6 }) === "");
const xi = [
  { name: "A", team: "T", slot: "GK", rating: 8 }, { name: "B", team: "T", slot: "RB", rating: 8 },
  { name: "C", team: "T", slot: "CB", rating: 8 }, { name: "D", team: "T", slot: "CB", rating: 8 },
  { name: "E", team: "T", slot: "LB", rating: 8 }, { name: "F", team: "T", slot: "MF", rating: 8 },
  { name: "G", team: "T", slot: "MF", rating: 8 }, { name: "H", team: "T", slot: "MF", rating: 8 },
  { name: "I", team: "T", slot: "FW", rating: 8 }, { name: "J", team: "T", slot: "FW", rating: 8 },
  { name: "K", team: "T", slot: "FW", rating: 8 },
];
check("totw unresolved names -> empty (fail closed)", totwCardUrl({ xi, round: 6 }) === "");
const xiAr = xi.map((p) => ({ ...p, name: "Kylian Mbappé", team: "Real Madrid" }));
check("totw renders Dec11 base", totwCardUrl({ xi: xiAr, round: 6 }).endsWith("/kahwa_emerald_team_of_week_base_1080.jpg"));

// album builders only
check("album cover base", albumCoverCardUrl({ comp: "الدوري الإنجليزي", title: "ألبوم الجولة 15", sub: "النتائج والترتيب" }).endsWith("/kahwa_emerald_round_album_cover_base_1080.jpg"));
check("album slide base", albumSlideCardUrl({ caption: "أبرز لقطات الجولة", sub: "1/5" }).endsWith("/kahwa_emerald_round_album_slide_base_1080.jpg"));
check("album cover no title -> empty", albumCoverCardUrl({}) === "");
check("album builders not wired into publishing", !src.includes("albumCoverCardUrl(") || (src.match(/albumCoverCardUrl\(/g) || []).length === 1);

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
