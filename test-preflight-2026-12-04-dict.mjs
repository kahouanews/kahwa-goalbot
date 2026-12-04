// test-preflight-2026-12-04-dict.mjs — pre-flight dictionary fix, Fri 4 Dec 2026.
// Two predicted errors (CREST-GATES-AUDIT-2026-12-04 §8 LOW-1/LOW-2):
// (a) "SC Paderborn 07" misses Arabic + splits every key because "07" is
//     not in NM_DROP (teamKey -> "paderborn 07"; only bare "Paderborn" ->
//     بادربورن exists). Bayern–Paderborn posts TONIGHT on resume, so
//     Paderborn's rendering/dedupe is at live risk when an ESPN spelling
//     reaches the renderer/rescue (Arabic lookup null -> transliteration
//     fallback; koSharedKey/teamCanon split "paderborn 07" vs "paderborn").
//     Fix: "07" in NM_DROP (mirrors the 26 Nov "1899" Hoffenheim fix), WITH
//     the no-collision proof (§2). CORRECTION to the audit (§8 LOW-1): the
//     ESPN crest arm does NOT miss — crestMatch's exact arm hits via ESPN's
//     own displayName "SC Paderborn 07" (proven by running §4 on old code) —
//     so §4 here is regression pins + the teamCanon unification, not a
//     crest rescue.
// (b) "Chapecoense" has no Arabic entry. arwiki title CONFIRMED this morning
//     (ar.wikipedia.org/wiki/نادي_شابيكوينسي; repo convention drops the نادي
//     prefix): "Chapecoense": "شابيكوينسي". NOTE: yesterday's suggested
//     تشابيكوينسي was WRONG — arwiki uses ش, not تش. No Chapecoense match
//     until next season; filed in this batch anyway.
// Run: node test-preflight-2026-12-04-dict.mjs (stubbed fetch + in-memory STATE, no live calls)
// The ger.1 stub below carries the LIVE 4 Dec ESPN entries for the tonight tie
// (Bayern Munich id 132, SC Paderborn 07 id 3307; espn-teams-ger.1.json).
import { readFileSync } from "node:fs";
import { teamKey, teamLookup, teamCanon, koSharedKey, crestFor, crestMatch, crestList, fmBadgeId, NM_DROP, TEAMS, TEAMS_EXTRA } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv() {
  const store = new Map();
  return { store, STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v, o) => { store.set(k, v); } } };
}
const DAY = "20261204";
const realFetch = globalThis.fetch;
const fetched = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  fetched.push(u);
  if (u.includes("/soccer/ger.1/teams")) {
    return { ok: true, json: async () => ({ sports: [{ leagues: [{ teams: [
      { team: { displayName: "Bayern Munich", shortDisplayName: "Bayern", name: "Bayern Munich", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/132.png" }] } },
      { team: { displayName: "SC Paderborn 07", shortDisplayName: "Paderborn", name: "SC Paderborn 07", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/3307.png" }] } },
    ] }] }] }) };
  }
  if (u.includes("site.api.espn.com")) return { ok: true, json: async () => ({ sports: [{ leagues: [{ teams: [] }] }] }) };
  return { ok: false, status: 404, json: async () => ({}) };
};

console.log("== 1. Paderborn: key, Arabic, shared KO key ==");
ok('source: NM_DROP contains "07"', NM_DROP.has("07"));
ok('source: NM_DROP has 44 entries (43 + 07)', NM_DROP.size === 44, "size=" + NM_DROP.size);
ok('teamKey("SC Paderborn 07") is "paderborn" (old code: "paderborn 07")', teamKey("SC Paderborn 07").k === "paderborn", JSON.stringify(teamKey("SC Paderborn 07")));
ok('teamKey("Paderborn") is still "paderborn"', teamKey("Paderborn").k === "paderborn");
ok('teamLookup("SC Paderborn 07") is بادربورن (old code: null)', teamLookup("SC Paderborn 07") === "بادربورن", JSON.stringify(teamLookup("SC Paderborn 07")));
ok("shared KO key agrees across spellings (ESPN vs FotMob)", koSharedKey("Bayern Munich", "SC Paderborn 07", DAY) === koSharedKey("Bayern Munich", "Paderborn", DAY), koSharedKey("Bayern Munich", "SC Paderborn 07", DAY));
ok("shared KO key is the Arabic pair", koSharedKey("Bayern Munich", "SC Paderborn 07", DAY) === "ko:shared:20261204:بادربورن:بايرن ميونخ", koSharedKey("Bayern Munich", "SC Paderborn 07", DAY));

console.log("== 2. no-collision proof over the full name pool (mirrors 26 Nov §2) ==");
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  ok("no-collision audit: ZERO collisions over the whole pool", collisions.length === 0, JSON.stringify(collisions.map(([k]) => k)));
  ok('no pool name carries a standalone "07" token (nothing else changes)', !names.some((n) => /\b07\b/.test(n)));
  ok('"paderborn" maps to exactly one Arabic value (بادربورن)', groups.get("paderborn")?.size === 1 && groups.get("paderborn").has("بادربورن"), JSON.stringify([...(groups.get("paderborn") || [])]));
  ok('"temouchent" still maps to exactly one Arabic value (pre-existing pin)', groups.get("temouchent")?.size === 1 && groups.get("temouchent").has("شباب عين تموشنت"), JSON.stringify([...(groups.get("temouchent") || [])]));
  // "1907" is a distinct token: Como 1907 unaffected; "04" untouched: Schalke 04 keeps its exact entry.
  ok('teamKey("Como 1907") is still "como" ("1907" != "07")', teamKey("Como 1907").k === "como", JSON.stringify(teamKey("Como 1907")));
  ok('teamKey("Schalke 04") is still "schalke 04" ("04" untouched)', teamKey("Schalke 04").k === "schalke 04", JSON.stringify(teamKey("Schalke 04")));
  ok('teamKey("FSV Mainz 05") is still "mainz 05"', teamKey("FSV Mainz 05").k === "mainz 05", JSON.stringify(teamKey("FSV Mainz 05")));
  // Intended merges (same club, two spellings, one Arabic value).
  ok('"SC Paderborn 07" == "Paderborn" by key', teamKey("SC Paderborn 07").k === teamKey("Paderborn").k);
  ok('"1899 Hoffenheim" == "Hoffenheim" still (26 Nov precedent)', teamKey("1899 Hoffenheim").k === teamKey("Hoffenheim").k && teamKey("Hoffenheim").k === "hoffenheim");
}

console.log("== 3. Chapecoense: arwiki-grounded Arabic entry ==");
ok('TEAMS_EXTRA["Chapecoense"] is شابيكوينسي', TEAMS_EXTRA["Chapecoense"] === "شابيكوينسي");
ok('teamLookup("Chapecoense") is شابيكوينسي (old code: null)', teamLookup("Chapecoense") === "شابيكوينسي", JSON.stringify(teamLookup("Chapecoense")));
ok('teamLookup("Chapecoense") is NOT تشابيكوينسي (yesterday\'s wrong spelling)', teamLookup("Chapecoense") !== "تشابيكوينسي");
ok('teamKey("Chapecoense") is "chapecoense"', teamKey("Chapecoense").k === "chapecoense");
ok("fmBadgeId(\"Chapecoense\") is the existing seed 197693 (Arabic was the gap, not the crest)", (await fmBadgeId(makeEnv(), "Chapecoense")) === 197693);

console.log("== 4. crest arm: regression pins + teamCanon unification (audit correction) ==");
// CORRECTION to the audit (§8 LOW-1 said "MISS both ESPN arms"): the exact arm
// DOES hit even on old code, because ESPN's own list entry carries displayName
// "SC Paderborn 07" — teamKey("SC Paderborn 07") == teamKey of the entry's own
// displayName. Verified by running this file on old code (§4 all PASS there).
// The live risk the "07" fix removes is the ARABIC + DEDUPE split (§1, and
// teamCanon below), not the ESPN crest — the crest assertions here are
// regression pins, and the FotMob scan arm heals by the same key fix (the scan
// matches on teamKey: "Paderborn" in the bundle is "paderborn", which old code
// could never equal from "paderborn 07").
{
  const env = makeEnv();
  ok('teamCanon("SC Paderborn 07") is بادربورن (old code: "paderborn 07")', teamCanon("SC Paderborn 07") === "بادربورن", JSON.stringify(teamCanon("SC Paderborn 07")));
  ok("teamCanon agrees across spellings (ESPN vs FotMob)", teamCanon("SC Paderborn 07") === teamCanon("Paderborn"));
  const pad = await crestFor(env, "SC Paderborn 07", "bundesliga.goalbot.dev");
  ok("Paderborn crest still resolves on the ESPN arm (regression pin)", pad && pad.src === "espn", JSON.stringify(pad));
  ok("Paderborn crest URL is the live ESPN logo 3307", pad && pad.u === "https://a.espncdn.com/i/teamlogos/soccer/500/3307.png", JSON.stringify(pad));
  const bay = await crestFor(env, "Bayern Munich", "bundesliga.goalbot.dev");
  ok("Bayern side still resolves on the ESPN arm", bay && bay.src === "espn" && bay.u === "https://a.espncdn.com/i/teamlogos/soccer/500/132.png", JSON.stringify(bay));
  ok("the ger.1 teams list was actually fetched", fetched.some((u) => u.includes("/soccer/ger.1/teams")));
  const L = await crestList(makeEnv(), "ger.1");
  ok('crestMatch finds "SC Paderborn 07" by exact key', crestMatch(L, "SC Paderborn 07") === "https://a.espncdn.com/i/teamlogos/soccer/500/3307.png", JSON.stringify(crestMatch(L, "SC Paderborn 07")));
  ok('crestMatch finds "SC Paderborn 07" via the Arabic bridge too', crestMatch(L, "Paderborn") === "https://a.espncdn.com/i/teamlogos/soccer/500/3307.png", JSON.stringify(crestMatch(L, "Paderborn")));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
