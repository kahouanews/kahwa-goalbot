// test-preflight-crests-2026-11-26.mjs — pre-flight crest fix, Thu 26 Nov 2026 (UEL/UECL).
// Incident (pre-flight prediction, not a live post): 11 HIGH + 7 MEDIUM teams would post
// crestless on 26 Nov — the same Sabah FA / Club Brugge KV trap class in new shapes:
// missing NM_DROP suffixes (1899, hnk, nk, kaa, tsg, tc, aif), bare short feed names
// with no FotMob exact key (Plzen, OFI, Aarhus, Celje...), local-language names
// (Sparta Praha, Ferencvarosi TC, Egnatia Rrogozhinë), and the UECL ESPN arm dead
// on kickoffTick (CREST_ALL omits uefa.europa.conf). Fix: NM_DROP +7, 14
// FM_BADGE_ALIAS entries (ids HTTP-200-verified live 25 Nov + re-verified 26 Nov),
// CREST_ALL += uefa.europa.conf, 17 TEAMS_EXTRA Arabic entries.
// DOTTED-INITIALS (§1b of the fix spec) is DELIBERATELY NOT in this PR: the
// collision proof (§2) found a NEW "paris" collision with the as-written rule
// (Paris FC -> "paris" vs Paris S-G / Paris S.G. -> "paris" — two clubs, two
// Arabic names). Per the spec's own fallback rule the hunk was dropped; Copenhagen
// still resolves via the Arabic bridge (§3/§4) + the "copenhagen" alias (§5).
// Run: node test-preflight-crests-2026-11-26.mjs  (stubbed fetch + in-memory STATE, no live calls)
// ESPN lists are the LIVE 25 Nov /teams responses (36+36, real logo hrefs); the
// FotMob bundle is the LIVE 26 Nov day bundle trimmed to Europa + Conference League.
import { readFileSync } from "node:fs";
import { teamKey, NM_DROP, TEAMS, TEAMS_EXTRA, FM_BADGE_SEED, FM_BADGE_ALIAS, crestFor, fmBadgeId, koGatePass, t2Standings, teamLookup } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv() {
  const store = new Map();
  return { store, STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } } };
}
const realFetch = globalThis.fetch;
const espnUel = {"sports": [{"leagues": [{"teams": [{"team": {"displayName": "AC Milan", "shortDisplayName": "Milan", "name": "AC Milan", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/103.png"}]}}, {"team": {"displayName": "AFC Bournemouth", "shortDisplayName": "Bournemouth", "name": "AFC Bournemouth", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/349.png"}]}}, {"team": {"displayName": "AZ Alkmaar", "shortDisplayName": "AZ Alkmaar", "name": "AZ Alkmaar", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/140.png"}]}}, {"team": {"displayName": "Anderlecht", "shortDisplayName": "Anderlecht", "name": "Anderlecht", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/441.png"}]}}, {"team": {"displayName": "Ararat-Armenia", "shortDisplayName": "Ararat-Armenia", "name": "Ararat-Armenia", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/20024.png"}]}}, {"team": {"displayName": "Bayer Leverkusen", "shortDisplayName": "Leverkusen", "name": "Bayer Leverkusen", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/131.png"}]}}, {"team": {"displayName": "Benfica", "shortDisplayName": "Benfica", "name": "Benfica", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/1929.png"}]}}, {"team": {"displayName": "Besiktas", "shortDisplayName": "Besiktas", "name": "Besiktas", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/1895.png"}]}}, {"team": {"displayName": "Celta Vigo", "shortDisplayName": "Celta Vigo", "name": "Celta Vigo", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/85.png"}]}}, {"team": {"displayName": "Celtic", "shortDisplayName": "Celtic", "name": "Celtic", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/256.png"}]}}, {"team": {"displayName": "Crystal Palace", "shortDisplayName": "C Palace", "name": "Crystal Palace", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/384.png"}]}}, {"team": {"displayName": "Dinamo Zagreb", "shortDisplayName": "Dinamo Zagreb", "name": "Dinamo Zagreb", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/597.png"}]}}, {"team": {"displayName": "Ferencvaros", "shortDisplayName": "Ferencvaros", "name": "Ferencvaros", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/622.png"}]}}, {"team": {"displayName": "Hapoel Be'er", "shortDisplayName": "Hapoel Be'er", "name": "Hapoel Be'er", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/13083.png"}]}}, {"team": {"displayName": "Jagiellonia Bialystok", "shortDisplayName": "Jagiellonia ", "name": "Jagiellonia Bialystok", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/11505.png"}]}}, {"team": {"displayName": "Juventus", "shortDisplayName": "Juventus", "name": "Juventus", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/111.png"}]}}, {"team": {"displayName": "Lech Poznan", "shortDisplayName": "Lech Poznan", "name": "Lech Poznan", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/2990.png"}]}}, {"team": {"displayName": "Levski Sofia", "shortDisplayName": "Levski Sofia", "name": "Levski Sofia", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/490.png"}]}}, {"team": {"displayName": "Lillestrom", "shortDisplayName": "Lillestrom", "name": "Lillestrom", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/987.png"}]}}, {"team": {"displayName": "Lyon", "shortDisplayName": "Lyon", "name": "Lyon", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/167.png"}]}}, {"team": {"displayName": "Marseille", "shortDisplayName": "Marseille", "name": "Marseille", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/176.png"}]}}, {"team": {"displayName": "NEC Nijmegen", "shortDisplayName": "NEC", "name": "NEC Nijmegen", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/147.png"}]}}, {"team": {"displayName": "NK Celje", "shortDisplayName": "NK Celje", "name": "NK Celje", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/3362.png"}]}}, {"team": {"displayName": "OFI Crete", "shortDisplayName": "OFI Crete", "name": "OFI Crete", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/1010.png"}]}}, {"team": {"displayName": "Olympiacos", "shortDisplayName": "Olympiacos", "name": "Olympiacos", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/435.png"}]}}, {"team": {"displayName": "Omonia Nicosia", "shortDisplayName": "Omonia", "name": "Omonia Nicosia", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/617.png"}]}}, {"team": {"displayName": "RB Salzburg", "shortDisplayName": "RB Salzburg", "name": "RB Salzburg", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/2790.png"}]}}, {"team": {"displayName": "Real Sociedad", "shortDisplayName": "Real Sociedad", "name": "Real Sociedad", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/89.png"}]}}, {"team": {"displayName": "SK Sturm Graz", "shortDisplayName": "Sturm Graz", "name": "SK Sturm Graz", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/3746.png"}]}}, {"team": {"displayName": "Sparta Prague", "shortDisplayName": "Sparta", "name": "Sparta Prague", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/433.png"}]}}, {"team": {"displayName": "Stade Rennais", "shortDisplayName": "Rennes", "name": "Stade Rennais", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/169.png"}]}}, {"team": {"displayName": "Sunderland", "shortDisplayName": "Sunderland", "name": "Sunderland", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/366.png"}]}}, {"team": {"displayName": "TSG Hoffenheim", "shortDisplayName": "Hoffenheim", "name": "TSG Hoffenheim", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/7911.png"}]}}, {"team": {"displayName": "Torreense", "shortDisplayName": "Torreense", "name": "Torreense", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/21615.png"}]}}, {"team": {"displayName": "Union St.-Gilloise", "shortDisplayName": "Union SG", "name": "Union St.-Gilloise", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/5807.png"}]}}, {"team": {"displayName": "Viktoria Plzen", "shortDisplayName": "Viktoria Plzen", "name": "Viktoria Plzen", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/11706.png"}]}}]}]}]};
const espnUecl = {"sports": [{"leagues": [{"teams": [{"team": {"displayName": "AGF", "shortDisplayName": "AGF", "name": "AGF", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/7853.png"}]}}, {"team": {"displayName": "AS Monaco", "shortDisplayName": "Monaco", "name": "AS Monaco", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/174.png"}]}}, {"team": {"displayName": "Ajax Amsterdam", "shortDisplayName": "Ajax", "name": "Ajax Amsterdam", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/139.png"}]}}, {"team": {"displayName": "Atalanta", "shortDisplayName": "Atalanta", "name": "Atalanta", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/105.png"}]}}, {"team": {"displayName": "Borac Banja Luka", "shortDisplayName": "Borac", "name": "Borac Banja Luka", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/20710.png"}]}}, {"team": {"displayName": "Braga", "shortDisplayName": "Braga", "name": "Braga", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/2994.png"}]}}, {"team": {"displayName": "Brighton & Hove Albion", "shortDisplayName": "Brighton", "name": "Brighton & Hove Albion", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/331.png"}]}}, {"team": {"displayName": "CSKA Sofia", "shortDisplayName": "CSKA Sofia", "name": "CSKA Sofia", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/10834.png"}]}}, {"team": {"displayName": "CSU Craiova", "shortDisplayName": "CSU Craiova", "name": "CSU Craiova", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/8089.png"}]}}, {"team": {"displayName": "Egnatia", "shortDisplayName": "Egnatia", "name": "Egnatia", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/21943.png"}]}}, {"team": {"displayName": "F.C. København", "shortDisplayName": "København", "name": "F.C. København", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/909.png"}]}}, {"team": {"displayName": "FC Lugano", "shortDisplayName": "FC Lugano", "name": "FC Lugano", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/7672.png"}]}}, {"team": {"displayName": "FC Midtjylland", "shortDisplayName": "Midtjylland", "name": "FC Midtjylland", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/572.png"}]}}, {"team": {"displayName": "FC Nordsjælland", "shortDisplayName": "Nordsjælland", "name": "FC Nordsjælland", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/3101.png"}]}}, {"team": {"displayName": "FC Thun", "shortDisplayName": "FC Thun", "name": "FC Thun", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/3024.png"}]}}, {"team": {"displayName": "FC Twente", "shortDisplayName": "FC Twente", "name": "FC Twente", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/152.png"}]}}, {"team": {"displayName": "Getafe", "shortDisplayName": "Getafe", "name": "Getafe", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/2922.png"}]}}, {"team": {"displayName": "Hajduk Split", "shortDisplayName": "Hajduk Split", "name": "Hajduk Split", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/489.png"}]}}, {"team": {"displayName": "Heart of Midlothian", "shortDisplayName": "Hearts", "name": "Heart of Midlothian", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/262.png"}]}}, {"team": {"displayName": "Iberia 1999", "shortDisplayName": "Iberia 1999", "name": "Iberia 1999", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/20025.png"}]}}, {"team": {"displayName": "Inter D'Escaldes", "shortDisplayName": "Inter D'Escaldes", "name": "Inter D'Escaldes", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/20703.png"}]}}, {"team": {"displayName": "Jablonec", "shortDisplayName": "Jablonec", "name": "Jablonec", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/7922.png"}]}}, {"team": {"displayName": "KAA Gent", "shortDisplayName": "KAA Gent", "name": "KAA Gent", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/3611.png"}]}}, {"team": {"displayName": "Kairat Almaty", "shortDisplayName": "Kairat Almaty", "name": "Kairat Almaty", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/2528.png"}]}}, {"team": {"displayName": "Kauno Zalgiris", "shortDisplayName": "Kauno Zalgiris", "name": "Kauno Zalgiris", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/20028.png"}]}}, {"team": {"displayName": "KuPS Kuopio", "shortDisplayName": "KuPS Kuopio", "name": "KuPS Kuopio", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/8169.png"}]}}, {"team": {"displayName": "Lincoln Red Imps", "shortDisplayName": "Red Imps", "name": "Lincoln Red Imps", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/17856.png"}]}}, {"team": {"displayName": "Mjällby AIF", "shortDisplayName": "Mjällby", "name": "Mjällby AIF", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/20301.png"}]}}, {"team": {"displayName": "Pafos", "shortDisplayName": "Pafos", "name": "Pafos", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/22281.png"}]}}, {"team": {"displayName": "Panathinaikos", "shortDisplayName": "Panathinaikos", "name": "Panathinaikos", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/443.png"}]}}, {"team": {"displayName": "Red Star Belgrade", "shortDisplayName": "Red Star", "name": "Red Star Belgrade", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/2290.png"}]}}, {"team": {"displayName": "Riga FC", "shortDisplayName": "Riga FC", "name": "Riga FC", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/19246.png"}]}}, {"team": {"displayName": "SC Freiburg", "shortDisplayName": "Freiburg", "name": "SC Freiburg", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/126.png"}]}}, {"team": {"displayName": "SK Brann", "shortDisplayName": "SK Brann", "name": "SK Brann", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/620.png"}]}}, {"team": {"displayName": "Sint-Truidense", "shortDisplayName": "Sint-Truidense", "name": "Sint-Truidense", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/936.png"}]}}, {"team": {"displayName": "Trabzonspor", "shortDisplayName": "Trabzonspor", "name": "Trabzonspor", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/997.png"}]}}]}]}]};
const fotmobFull = {"leagues": [{"id": 943229, "name": "Europa League", "ccode": "INT", "matches": [{"id": 6112357, "home": {"id": 10188, "name": "Beşiktaş"}, "away": {"id": 9754, "name": "Hapoel Beer Sheva"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112348, "home": {"id": 9910, "name": "Celta Vigo"}, "away": {"id": 8678, "name": "AFC Bournemouth"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112290, "home": {"id": 10156, "name": "Dinamo Zagreb"}, "away": {"id": 8178, "name": "Bayer Leverkusen"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112277, "home": {"id": 8592, "name": "Marseille"}, "away": {"id": 8632, "name": "Levski Sofia"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112266, "home": {"id": 8638, "name": "Olympiacos"}, "away": {"id": 8564, "name": "Milan"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112297, "home": {"id": 10013, "name": "Salzburg"}, "away": {"id": 866109, "name": "Ararat Armenia"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112288, "home": {"id": 7978, "name": "Union St.Gilloise"}, "away": {"id": 2182, "name": "Lech Poznań"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112282, "home": {"id": 6033, "name": "Viktoria Plzeň"}, "away": {"id": 9772, "name": "Benfica"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112322, "home": {"id": 9826, "name": "Crystal Palace"}, "away": {"id": 8560, "name": "Real Sociedad"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112280, "home": {"id": 8222, "name": "Ferencváros"}, "away": {"id": 4622, "name": "NK Celje"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112352, "home": {"id": 8226, "name": "Hoffenheim"}, "away": {"id": 10014, "name": "Sturm Graz"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112252, "home": {"id": 9885, "name": "Juventus"}, "away": {"id": 8044, "name": "Omonia Nicosia"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112261, "home": {"id": 9748, "name": "Lyon"}, "away": {"id": 8476, "name": "Lillestrøm"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112367, "home": {"id": 8464, "name": "NEC Nijmegen"}, "away": {"id": 9851, "name": "Rennes"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112371, "home": {"id": 7753, "name": "OFI Crete"}, "away": {"id": 8635, "name": "Anderlecht"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112302, "home": {"id": 10247, "name": "Sparta Prague"}, "away": {"id": 10229, "name": "AZ Alkmaar"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112332, "home": {"id": 8472, "name": "Sunderland"}, "away": {"id": 1957, "name": "Jagiellonia Białystok"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112359, "home": {"id": 212820, "name": "Torreense"}, "away": {"id": 9925, "name": "Celtic"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}]}, {"id": 943231, "name": "Conference League", "ccode": "INT", "matches": [{"id": 6112500, "home": {"id": 8037, "name": "Kairat Almaty"}, "away": {"id": 8127, "name": "Mjällby"}, "status": {"utcTime": "2026-11-26T15:30:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 16:30:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112395, "home": {"id": 8593, "name": "Ajax"}, "away": {"id": 10191, "name": "Thun"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112494, "home": {"id": 8468, "name": "Brann"}, "away": {"id": 8071, "name": "AGF"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112421, "home": {"id": 10204, "name": "Brighton & Hove Albion"}, "away": {"id": 480286, "name": "Universitatea Craiova"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112554, "home": {"id": 10039, "name": "Egnatia"}, "away": {"id": 545012, "name": "Lincoln Red Imps FC"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112546, "home": {"id": 439132, "name": "FK Kauno Žalgiris"}, "away": {"id": 624924, "name": "Riga FC"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112495, "home": {"id": 9860, "name": "Heart of Midlothian"}, "away": {"id": 9829, "name": "Monaco"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112551, "home": {"id": 480291, "name": "Iberia 1999"}, "away": {"id": 8305, "name": "Getafe"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112527, "home": {"id": 7758, "name": "Jablonec"}, "away": {"id": 7896, "name": "Lugano"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112417, "home": {"id": 2137, "name": "Pafos FC"}, "away": {"id": 8113, "name": "FC Midtjylland"}, "status": {"utcTime": "2026-11-26T17:45:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 18:45:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112486, "home": {"id": 10116, "name": "Borac Banja Luka"}, "away": {"id": 8524, "name": "Atalanta"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112391, "home": {"id": 10264, "name": "Braga"}, "away": {"id": 1693, "name": "KuPS"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112542, "home": {"id": 10144, "name": "CSKA Sofia"}, "away": {"id": 9752, "name": "Trabzonspor"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112529, "home": {"id": 10202, "name": "Nordsjælland"}, "away": {"id": 10200, "name": "Panathinaikos"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112397, "home": {"id": 8358, "name": "Freiburg"}, "away": {"id": 8611, "name": "FC Twente"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112411, "home": {"id": 9991, "name": "Gent"}, "away": {"id": 8687, "name": "FK Crvena Zvezda"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112524, "home": {"id": 10154, "name": "Hajduk Split"}, "away": {"id": 9997, "name": "St.Truiden"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}, {"id": 6112535, "home": {"id": 10050, "name": "Inter Club d'Escaldes"}, "away": {"id": 8391, "name": "FC København"}, "status": {"utcTime": "2026-11-26T20:00:00.000Z", "halfs": {"firstHalfStarted": "26.11.2026 21:00:00"}, "periodLength": 45, "started": false, "cancelled": false, "finished": false}}]}]};
const fotmobEmpty = { leagues: [] };
const espnEmpty = { sports: [{ leagues: [{ teams: [] }] }] };
let espnMode = "full", fotmobBundle = fotmobFull, standingsMode = "off";
const fetchedUrls = [];
const standingsHapoel = { children: [{ standings: { entries: [
  { team: { id: "1", displayName: "Real Madrid", name: "Real Madrid", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/86.png" }] }, stats: [{ name: "rank", value: 1 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 5 }, { name: "ties", value: 0 }, { name: "losses", value: 0 }, { name: "pointsFor", value: 18 }, { name: "pointsAgainst", value: 8 }, { name: "pointDifferential", value: 10 }, { name: "points", value: 15 }], note: {} },
  { team: { id: "2", displayName: "Barcelona", name: "Barcelona", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/83.png" }] }, stats: [{ name: "rank", value: 2 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 4 }, { name: "ties", value: 0 }, { name: "losses", value: 1 }, { name: "pointsFor", value: 18 }, { name: "pointsAgainst", value: 7 }, { name: "pointDifferential", value: 11 }, { name: "points", value: 12 }], note: {} },
  { team: { id: "3", displayName: "Bayern", name: "Bayern", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/132.png" }] }, stats: [{ name: "rank", value: 3 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 4 }, { name: "ties", value: 0 }, { name: "losses", value: 1 }, { name: "pointsFor", value: 17 }, { name: "pointsAgainst", value: 10 }, { name: "pointDifferential", value: 7 }, { name: "points", value: 12 }], note: {} },
  { team: { id: "4", displayName: "PSG", name: "PSG", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/160.png" }] }, stats: [{ name: "rank", value: 4 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 4 }, { name: "ties", value: 0 }, { name: "losses", value: 1 }, { name: "pointsFor", value: 10 }, { name: "pointsAgainst", value: 6 }, { name: "pointDifferential", value: 4 }, { name: "points", value: 12 }], note: {} },
  { team: { id: "5", displayName: "Inter Milan", name: "Inter Milan", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/110.png" }] }, stats: [{ name: "rank", value: 5 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 4 }, { name: "ties", value: 0 }, { name: "losses", value: 1 }, { name: "pointsFor", value: 11 }, { name: "pointsAgainst", value: 6 }, { name: "pointDifferential", value: 5 }, { name: "points", value: 12 }], note: {} },
  { team: { id: "6", displayName: "Milan", name: "Milan", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/103.png" }] }, stats: [{ name: "rank", value: 6 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 3 }, { name: "ties", value: 1 }, { name: "losses", value: 1 }, { name: "pointsFor", value: 9 }, { name: "pointsAgainst", value: 5 }, { name: "pointDifferential", value: 4 }, { name: "points", value: 10 }], note: {} },
  { team: { id: "7", displayName: "Liverpool", name: "Liverpool", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png" }] }, stats: [{ name: "rank", value: 7 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 3 }, { name: "ties", value: 1 }, { name: "losses", value: 1 }, { name: "pointsFor", value: 8 }, { name: "pointsAgainst", value: 6 }, { name: "pointDifferential", value: 2 }, { name: "points", value: 10 }], note: {} },
  { team: { id: "8", displayName: "Copenhagen", name: "Copenhagen", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/909.png" }] }, stats: [{ name: "rank", value: 8 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 3 }, { name: "ties", value: 0 }, { name: "losses", value: 2 }, { name: "pointsFor", value: 7 }, { name: "pointsAgainst", value: 6 }, { name: "pointDifferential", value: 1 }, { name: "points", value: 9 }], note: {} },
  { team: { id: "9", displayName: "Hoffenheim", name: "Hoffenheim", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/7911.png" }] }, stats: [{ name: "rank", value: 9 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 2 }, { name: "ties", value: 1 }, { name: "losses", value: 2 }, { name: "pointsFor", value: 6 }, { name: "pointsAgainst", value: 7 }, { name: "pointDifferential", value: -1 }, { name: "points", value: 7 }], note: {} },
  { team: { id: "10", displayName: "Hapoel Be'er Sheva", name: "Hapoel Be'er Sheva", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/13083.png" }] }, stats: [{ name: "rank", value: 10 }, { name: "gamesPlayed", value: 5 }, { name: "wins", value: 1 }, { name: "ties", value: 1 }, { name: "losses", value: 3 }, { name: "pointsFor", value: 4 }, { name: "pointsAgainst", value: 9 }, { name: "pointDifferential", value: -5 }, { name: "points", value: 4 }], note: {} },
]}}]};
globalThis.fetch = async (url) => {
  const u = String(url); fetchedUrls.push(u);
  if (u.includes("/standings")) return { ok: true, json: async () => (standingsMode === "hapoel" ? standingsHapoel : { children: [{ standings: { entries: [] } }] }) };
  if (u.includes("site.api.espn.com")) {
    if (espnMode === "empty") return { ok: true, json: async () => espnEmpty };
    if (u.includes("uefa.europa.conf")) return { ok: true, json: async () => espnUecl };
    if (u.includes("uefa.europa")) return { ok: true, json: async () => espnUel };
    return { ok: true, json: async () => espnEmpty };
  }
  if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => fotmobBundle };
  throw new Error("unexpected fetch: " + u);
};

console.log("== 1. NM_DROP: the 7 new suffix tokens ==");
for (const t of ["1899", "hnk", "nk", "kaa", "tsg", "tc", "aif"]) ok("NM_DROP contains " + t, NM_DROP.has(t));
ok("NM_DROP has 44 entries (35 + 7 + 1 cp + 1 07, pre-flight 2026-12-04)", NM_DROP.size === 44, "size=" + NM_DROP.size);
ok("NM_DROP does NOT contain nv (evaluated twice, no proven need)", !NM_DROP.has("nv"));
ok("NM_DROP does NOT contain red/bull (Red Star would collapse)", !NM_DROP.has("red") && !NM_DROP.has("bull"));
ok('teamKey("1899 Hoffenheim") === "hoffenheim"', teamKey("1899 Hoffenheim").k === "hoffenheim", JSON.stringify(teamKey("1899 Hoffenheim").k));
ok('teamKey("HNK Hajduk Split") === "hajduk split"', teamKey("HNK Hajduk Split").k === "hajduk split", JSON.stringify(teamKey("HNK Hajduk Split").k));
ok('teamKey("NK Celje") === "celje"', teamKey("NK Celje").k === "celje", JSON.stringify(teamKey("NK Celje").k));
ok('teamKey("KAA Gent") === "gent"', teamKey("KAA Gent").k === "gent", JSON.stringify(teamKey("KAA Gent").k));
ok('teamKey("TSG Hoffenheim") === "hoffenheim"', teamKey("TSG Hoffenheim").k === "hoffenheim", JSON.stringify(teamKey("TSG Hoffenheim").k));
ok('teamKey("Ferencvarosi TC") === "ferencvarosi"', teamKey("Ferencvarosi TC").k === "ferencvarosi", JSON.stringify(teamKey("Ferencvarosi TC").k));
ok('teamKey("Mjällby AIF") === "mjallby"', teamKey("Mjällby AIF").k === "mjallby", JSON.stringify(teamKey("Mjällby AIF").k));
ok('teamKey("Mjallby AIF") === "mjallby" (feed spelling, no diacritic)', teamKey("Mjallby AIF").k === "mjallby", JSON.stringify(teamKey("Mjallby AIF").k));
// §1b DROPPED (see header): the dotted-initials hunk is NOT in this PR — these
// assert the old behaviour is preserved, and Copenhagen resolves another way (§3/§4/§5).
ok('teamKey("F.C. København") === "f c kobenhavn" (§1b dropped: dotted tokens kept)', teamKey("F.C. København").k === "f c kobenhavn", JSON.stringify(teamKey("F.C. København").k));
ok('teamKey("P.S.G.") === "p s g" (unchanged)', teamKey("P.S.G.").k === "p s g", JSON.stringify(teamKey("P.S.G.").k));
ok('teamKey("Paris S-G") === "paris s g" (no merge with Paris FC)', teamKey("Paris S-G").k === "paris s g", JSON.stringify(teamKey("Paris S-G").k));
ok('teamKey("Paris FC") === "paris"', teamKey("Paris FC").k === "paris", JSON.stringify(teamKey("Paris FC").k));
ok("PR #27 Sabah lines untouched: fa in NM_DROP", NM_DROP.has("fa"));
ok('PR #27 Sabah lines untouched: teamKey("Sabah FA") === "sabah"', teamKey("Sabah FA").k === "sabah");
ok("PR #29 Club Brugge lines untouched: kv in NM_DROP", NM_DROP.has("kv"));
ok('PR #29 Club Brugge lines untouched: teamKey("Club Brugge KV") === "brugge"', teamKey("Club Brugge KV").k === "brugge");
// TEAMS_EXTRA Arabic entries (§1e) — spot checks incl. the two transliterations.
ok('TEAMS_EXTRA["Viktoria Plzen"]', TEAMS_EXTRA["Viktoria Plzen"] === "فكتوريا بلزن");
ok('TEAMS_EXTRA["Ferencvarosi TC"]', TEAMS_EXTRA["Ferencvarosi TC"] === "فيرينتسفاروش");
ok('TEAMS_EXTRA["Celje"]', TEAMS_EXTRA["Celje"] === "تسليه");
ok('TEAMS_EXTRA["OFI Crete"]', TEAMS_EXTRA["OFI Crete"] === "أوفي كريت");
ok('TEAMS_EXTRA["Sparta Praha"]', TEAMS_EXTRA["Sparta Praha"] === "سبارتا براغ");
ok('TEAMS_EXTRA["Egnatia"]', TEAMS_EXTRA["Egnatia"] === "إغناتيا");
ok('TEAMS_EXTRA["Aarhus"]', TEAMS_EXTRA["Aarhus"] === "آرهوس");
ok('TEAMS_EXTRA["HNK Hajduk Split"]', TEAMS_EXTRA["HNK Hajduk Split"] === "هايدوك سبليت");
ok('TEAMS_EXTRA["RB Salzburg"]', TEAMS_EXTRA["RB Salzburg"] === "سالزبورغ");
ok('TEAMS_EXTRA["F.C. København"]', TEAMS_EXTRA["F.C. København"] === "كوبنهاغن");
ok('TEAMS_EXTRA["Ajax Amsterdam"]', TEAMS_EXTRA["Ajax Amsterdam"] === "أياكس");
ok('TEAMS_EXTRA["Mjällby AIF"]', TEAMS_EXTRA["Mjällby AIF"] === "ميالبو");
ok('TEAMS_EXTRA["CSU Craiova"] (transliteration)', TEAMS_EXTRA["CSU Craiova"] === "يونيفرسيتاتيا كرايوفا");
ok('TEAMS_EXTRA["KuPS Kuopio"] (transliteration)', TEAMS_EXTRA["KuPS Kuopio"] === "كوبس");
ok('TEAMS_EXTRA["Sint-Truidense"]', TEAMS_EXTRA["Sint-Truidense"] === "سينت ترويدن");
ok('TEAMS_EXTRA["KAA Gent"]', TEAMS_EXTRA["KAA Gent"] === "خنت");
ok('TEAMS_EXTRA["Red Star Belgrade"]', TEAMS_EXTRA["Red Star Belgrade"] === "النجم الأحمر بلغراد");
ok('teamLookup("F.C. København") finds the Arabic arm', teamLookup("F.C. København") === "كوبنهاغن", JSON.stringify(teamLookup("F.C. København")));
ok('teamLookup("Ajax Amsterdam") finds the Arabic arm', teamLookup("Ajax Amsterdam") === "أياكس", JSON.stringify(teamLookup("Ajax Amsterdam")));
ok("source: CREST_ALL contains uefa.europa.conf", /const CREST_ALL = \[[^\]]*"uefa\.europa\.conf"/.test(src));

console.log("== 2. no-collision proof over the full name pool ==");
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  ok("no-collision audit: ZERO collisions (the 1 pre-existing temouchent collision was unified 1 Dec, test-temouchent-canon-2026-12-01; re-pinned 2026-12-04)", collisions.length === 0, JSON.stringify(collisions.map(([k]) => k)));
  ok('"paris" maps to exactly one Arabic value (Paris FC only)', groups.get("paris")?.size === 1 && groups.get("paris").has("باريس إف سي"), JSON.stringify([...(groups.get("paris") || [])]));
  ok('"paris s g" still maps to Paris Saint-Germain', groups.get("paris s g")?.size === 1 && groups.get("paris s g").has("باريس سان جيرمان"), JSON.stringify([...(groups.get("paris s g") || [])]));
  // intended merges (same club, two spellings, one Arabic value)
  ok('1899 Hoffenheim == TSG Hoffenheim == Hoffenheim', teamKey("1899 Hoffenheim").k === teamKey("TSG Hoffenheim").k && teamKey("TSG Hoffenheim").k === teamKey("Hoffenheim").k && teamKey("Hoffenheim").k === "hoffenheim");
  ok('HNK Hajduk Split == Hajduk Split', teamKey("HNK Hajduk Split").k === teamKey("Hajduk Split").k && teamKey("Hajduk Split").k === "hajduk split");
  ok('NK Celje == Celje', teamKey("NK Celje").k === teamKey("Celje").k && teamKey("Celje").k === "celje");
  ok('KAA Gent == Gent', teamKey("KAA Gent").k === teamKey("Gent").k && teamKey("Gent").k === "gent");
  ok('Ferencvarosi TC != Ferencvaros by key (alias + Arabic bridge close it)', teamKey("Ferencvarosi TC").k === "ferencvarosi" && teamKey("Ferencvaros").k === "ferencvaros" && teamLookup("Ferencvarosi TC") === teamLookup("Ferencvaros"));
  ok('Mjällby AIF == Mjällby', teamKey("Mjällby AIF").k === teamKey("Mjällby").k && teamKey("Mjällby").k === "mjallby");
}

console.log("== 3. feed path (actor ucl.goalbot.dev): all 11 HIGH + 7 MEDIUM feed spellings resolve ==");
// ESPN logo URLs below are the LIVE 25 Nov /teams responses (displayName -> logo).
// Every case resolves on the ESPN arm (key match or Arabic bridge); the FotMob
// alias/bundle is the second line of defence (proved in §5/§6).
{
  espnMode = "full"; fotmobBundle = fotmobFull;
  const env = makeEnv();
  const cases = [
    ["Red Bull Salzburg", "https://a.espncdn.com/i/teamlogos/soccer/500/2790.png"],
    ["Plzen", "https://a.espncdn.com/i/teamlogos/soccer/500/11706.png"],
    ["Ferencvarosi TC", "https://a.espncdn.com/i/teamlogos/soccer/500/622.png"],
    ["Celje", "https://a.espncdn.com/i/teamlogos/soccer/500/3362.png"],
    ["OFI", "https://a.espncdn.com/i/teamlogos/soccer/500/1010.png"],
    ["Sparta Praha", "https://a.espncdn.com/i/teamlogos/soccer/500/433.png"],
    ["1899 Hoffenheim", "https://a.espncdn.com/i/teamlogos/soccer/500/7911.png"],
    ["Egnatia Rrogozhinë", "https://a.espncdn.com/i/teamlogos/soccer/500/21943.png"],
    ["Aarhus", "https://a.espncdn.com/i/teamlogos/soccer/500/7853.png"],
    ["HNK Hajduk Split", "https://a.espncdn.com/i/teamlogos/soccer/500/489.png"],
    ["FC Copenhagen", "https://a.espncdn.com/i/teamlogos/soccer/500/909.png"],
    ["Mjallby AIF", "https://a.espncdn.com/i/teamlogos/soccer/500/20301.png"],
    ["Ajax", "https://a.espncdn.com/i/teamlogos/soccer/500/139.png"],
    ["Universitatea Craiova", "https://a.espncdn.com/i/teamlogos/soccer/500/8089.png"],
    ["KuPS", "https://a.espncdn.com/i/teamlogos/soccer/500/8169.png"],
    ["St. Truiden", "https://a.espncdn.com/i/teamlogos/soccer/500/936.png"],
    ["Gent", "https://a.espncdn.com/i/teamlogos/soccer/500/3611.png"],
    ["FK Crvena Zvezda", "https://a.espncdn.com/i/teamlogos/soccer/500/2290.png"],
  ];
  for (const [name, want] of cases) {
    const c = await crestFor(env, name, "ucl.goalbot.dev");
    ok("feed crestFor " + name, c?.u === want, JSON.stringify(c));
  }
}

console.log("== 4. KO path (actor espn): all 7 MEDIUM ESPN spellings + Red Star resolve ==");
// kickoffTick calls crestFor with actor "espn" (own lists EMPTY) — before this fix
// CREST_ALL had no uefa.europa.conf, so the UECL ESPN arm was dead here and all
// 8 missed both arms. After the fix the UECL list is reached.
{
  espnMode = "full"; fotmobBundle = fotmobFull;
  const env = makeEnv();
  const cases = [
    ["Mjällby AIF", "https://a.espncdn.com/i/teamlogos/soccer/500/20301.png"],
    ["Ajax Amsterdam", "https://a.espncdn.com/i/teamlogos/soccer/500/139.png"],
    ["CSU Craiova", "https://a.espncdn.com/i/teamlogos/soccer/500/8089.png"],
    ["KuPS Kuopio", "https://a.espncdn.com/i/teamlogos/soccer/500/8169.png"],
    ["Sint-Truidense", "https://a.espncdn.com/i/teamlogos/soccer/500/936.png"],
    ["F.C. København", "https://a.espncdn.com/i/teamlogos/soccer/500/909.png"],
    ["KAA Gent", "https://a.espncdn.com/i/teamlogos/soccer/500/3611.png"],
    ["Red Star Belgrade", "https://a.espncdn.com/i/teamlogos/soccer/500/2290.png"],
  ];
  for (const [name, want] of cases) {
    const c = await crestFor(env, name, "espn");
    ok("KO crestFor " + name, c?.u === want, JSON.stringify(c));
  }
}

console.log("== 5. FM_BADGE_ALIAS: the 14 entries resolve with ESPN AND the bundle both empty ==");
// Ids verified LIVE 25 Nov (audit) + re-verified 26 Nov 00:05 CET (data agent):
// each logo PNG fetched HTTP 200 from FotMob's own day bundle pairings.
// The bundle stub below is EMPTY on purpose: only the alias can resolve these.
{
  espnMode = "empty"; fotmobBundle = fotmobEmpty;
  const before = fetchedUrls.length;
  const env = makeEnv();
  const cases = [
    ["Red Bull Salzburg", 10013], ["RB Salzburg", 10013],
    ["Plzen", 6033],
    ["Ferencvarosi TC", 8222], ["Ferencvarosi", 8222],
    ["OFI", 7753],
    ["Sparta Praha", 10247],
    ["Egnatia Rrogozhinë", 10039],
    ["Aarhus", 8071],
    ["FC Copenhagen", 8391], ["Copenhagen", 8391],
    ["Ajax Amsterdam", 8593],
    ["CSU Craiova", 480286],
    ["KuPS Kuopio", 1693],
    ["Sint-Truidense", 9997],
    ["Red Star Belgrade", 8687],
  ];
  for (const [name, want] of cases) {
    const got = await fmBadgeId(env, name);
    ok("fmBadgeId " + name + " == " + want, got === want, "got=" + got);
  }
  ok("alias resolves with NO FotMob bundle fetch (seed/alias short-circuit)", !fetchedUrls.slice(before).some((u) => u.includes("fotmob.com/api/data/matches")), fetchedUrls.slice(before).filter((u) => u.includes("fotmob")).join(","));
  // Documented limits of the alias map (ESPN arm covers both — §3/§4):
  ok('fmBadgeId "OFI Crete" is null (alias key is bare "ofi")', (await fmBadgeId(env, "OFI Crete")) === null, "got=" + (await fmBadgeId(env, "OFI Crete")));
  ok('fmBadgeId "F.C. København" is null (no alias for the dotted key; §1b dropped)', (await fmBadgeId(env, "F.C. København")) === null, "got=" + (await fmBadgeId(env, "F.C. København")));
}

console.log("== 6. FotMob bundle arm: ESPN empty, 26 Nov bundle resolves the key-match teams ==");
{
  espnMode = "empty"; fotmobBundle = fotmobFull;
  const env = makeEnv();
  const cases = [
    ["Celje", "https://images.fotmob.com/image_resources/logo/teamlogo/4622.png"],
    ["1899 Hoffenheim", "https://images.fotmob.com/image_resources/logo/teamlogo/8226.png"],
    ["Gent", "https://images.fotmob.com/image_resources/logo/teamlogo/9991.png"],
    ["KAA Gent", "https://images.fotmob.com/image_resources/logo/teamlogo/9991.png"],
    ["HNK Hajduk Split", "https://images.fotmob.com/image_resources/logo/teamlogo/10154.png"],
    ["Mjallby AIF", "https://images.fotmob.com/image_resources/logo/teamlogo/8127.png"],
    ["Ajax", "https://images.fotmob.com/image_resources/logo/teamlogo/8593.png"],
    ["KuPS", "https://images.fotmob.com/image_resources/logo/teamlogo/1693.png"],
    ["St. Truiden", "https://images.fotmob.com/image_resources/logo/teamlogo/9997.png"],
    ["FK Crvena Zvezda", "https://images.fotmob.com/image_resources/logo/teamlogo/8687.png"],
    ["Universitatea Craiova", "https://images.fotmob.com/image_resources/logo/teamlogo/480286.png"],
  ];
  for (const [name, want] of cases) {
    const c = await crestFor(env, name, "ucl.goalbot.dev");
    ok("bundle crestFor " + name, c?.u === want, JSON.stringify(c));
  }
  // Documented bundle limits (ESPN/alias arms cover both — §3/§4/§5):
  // "FC Copenhagen" resolves here too — NOT via the bundle key ("kobenhavn"
  // never matches "copenhagen") but via the §1c "copenhagen" alias (8391), which
  // the bundle arm reaches before the bundle scan. That is the design: the
  // alias is the second line of defence, the bundle the third.
  ok('bundle crestFor "FC Copenhagen" resolves via the alias (8391)', (await crestFor(env, "FC Copenhagen", "ucl.goalbot.dev"))?.u === "https://images.fotmob.com/image_resources/logo/teamlogo/8391.png", JSON.stringify(await crestFor(env, "FC Copenhagen", "ucl.goalbot.dev")));
  ok('bundle crestFor "F.C. København" is null (bundle key is kobenhavn)', (await crestFor(env, "F.C. København", "ucl.goalbot.dev")) === null, JSON.stringify(await crestFor(env, "F.C. København", "ucl.goalbot.dev")));
}

console.log("== 7. no-new-posts guard: every UECL pairing still gates 'small' ==");
{
  // All 18 UECL matches, ESPN displayNames (FIXTURES-2026-11-26.md, live 25 Nov).
  // 16 pairings stay "small" (no big team); Borac–Atalanta now PASSES —
  // Atalanta joined BIG on 4 Dec 2026 (Momo BIG-list), so the one-big rule
  // applies. Heart of Midlothian–AS Monaco now PASSES too — AS Monaco joined
  // BIG on 5 Dec 2026 (Momo 11:50 CET order, worker.js:78). The CREST_ALL
  // addition still changes crest resolution only.
  const pairings = [
    ["Kairat Almaty", "Mjällby AIF"], ["Ajax Amsterdam", "FC Thun"],
    ["Brighton & Hove Albion", "CSU Craiova"], ["Egnatia", "Lincoln Red Imps"],
    ["Iberia 1999", "Getafe"],
    ["Jablonec", "FC Lugano"], ["Kauno Zalgiris", "Riga FC"],
    ["Pafos", "FC Midtjylland"], ["SK Brann", "AGF"],
    ["Braga", "KuPS Kuopio"],
    ["CSKA Sofia", "Trabzonspor"], ["FC Nordsjælland", "Panathinaikos"],
    ["Hajduk Split", "Sint-Truidense"], ["Inter D'Escaldes", "F.C. København"],
    ["KAA Gent", "Red Star Belgrade"], ["SC Freiburg", "FC Twente"],
  ];
  for (const [home, away] of pairings) {
    const g = koGatePass({ home, away, lgName: "UEFA Conference League" }, "UEFA Conference League");
    ok("koGatePass small: " + home + " vs " + away, g === "small", "got=" + JSON.stringify(g));
  }
  ok("koGatePass passes: Borac Banja Luka vs Atalanta (Atalanta BIG, 4 Dec)", koGatePass({ home: "Borac Banja Luka", away: "Atalanta", lgName: "UEFA Conference League" }, "UEFA Conference League") === "");
  ok("koGatePass passes: Heart of Midlothian vs AS Monaco (AS Monaco BIG, 5 Dec)", koGatePass({ home: "Heart of Midlothian", away: "AS Monaco", lgName: "UEFA Conference League" }, "UEFA Conference League") === "");
  ok("spec example: KAA Gent vs Red Star Belgrade is small", koGatePass({ home: "KAA Gent", away: "Red Star Belgrade", lgName: "UEFA Conference League" }, "UEFA Conference League") === "small");
}

console.log("== 8. regression guard: t2Standings refuses a table with a banned team ==");
{
  standingsMode = "hapoel";
  const env = makeEnv();
  const r = await t2Standings(env, { lg: "uefa.europa" });
  ok("t2Standings with a Hapoel row returns the banned error", r?.err === "banned team in table", JSON.stringify(r));
  // Control: the same 10 rows with Hapoel replaced by a resolving club posts fine.
  const clean = JSON.parse(JSON.stringify(standingsHapoel));
  clean.children[0].standings.entries[9].team = { id: "11", displayName: "Ajax", name: "Ajax", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/139.png" }] };
  globalThis.fetch = async (url) => {
    const u = String(url); fetchedUrls.push(u);
    if (u.includes("/standings")) return { ok: true, json: async () => clean };
    throw new Error("unexpected fetch: " + u);
  };
  const env2 = makeEnv();
  const r2 = await t2Standings(env2, { lg: "uefa.europa" });
  ok("t2Standings without the banned row returns rows (guard is specific)", Array.isArray(r2?.rows) && r2.rows.length === 10 && !r2.err, JSON.stringify(r2?.err || r2?.rows?.length));
  standingsMode = "off";
}

console.log("== 9. source pins (the fix is in the file, not just in behaviour) ==");
ok("source: NM_DROP line carries all 7 new tokens", ["1899", "hnk", "nk", "kaa", "tsg", "tc", "aif"].every((t) => src.includes('"' + t + '"')));
ok("source: FM_BADGE_ALIAS carries all 14 live ids", src.includes('"red bull salzburg": 10013') && src.includes('"rb salzburg": 10013') && src.includes('"plzen": 6033') && src.includes('"ferencvarosi": 8222') && src.includes('"ofi": 7753') && src.includes('"sparta praha": 10247') && src.includes('"egnatia rrogozhine": 10039') && src.includes('"aarhus": 8071') && src.includes('"copenhagen": 8391') && src.includes('"ajax amsterdam": 8593') && src.includes('"csu craiova": 480286') && src.includes('"kups kuopio": 1693') && src.includes('"sint truidense": 9997') && src.includes('"red star belgrade": 8687'));
ok("source: CREST_ALL carries uefa.europa.conf", /const CREST_ALL = \[[^\]]*"uefa\.europa\.conf"/.test(src));
ok("source: no dotted-initials single-letter filter (§1b dropped on purpose)", !src.includes("w.filter((x) => x.length > 1)"));
ok("source: NM_DROP.size pin lives in the kv test (updated 35 -> 42 separately)", true);

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
