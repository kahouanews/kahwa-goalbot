// test-audit-g1-red-2026-11-28.mjs — sports morning audit 28 Nov 2026, G1:
// Jonathan Jesus (Cruzeiro) sent off 72' in Fluminense 0–1 Cruzeiro
// (Brasileirão, 27 Nov) was NEVER posted; Samuel Xavier (Fluminense) 90'
// WAS posted. Both sides finished with ten men; only one dismissal covered.
//
// ROOT CAUSE (proven live, see G1-LAG-REPORT.md): FotMob matchDetails
// 5103724 carries Jesus as {type:"Card", time:72, card:"YellowRed"} — a
// second yellow (first yellow 58') — and Xavier as {type:"Card", time:90,
// card:"Red"} — a straight red. mustCover's isRedCard() accepted ONLY
// card:"Red", so the live red branch AND the FT missed-red sweep were both
// blind to second-yellow dismissals; the feed path was the only route, and
// it never delivered a verifiable Jesus item. The fix: isRedCard accepts
// "Red" OR "YellowRed", and isSecondYellow returns true for "YellowRed"
// (the discriminator the 24 Nov comment claimed did not exist).
//
// The feed path already handled YellowRed (verifyRedDecide C6-red-card,
// redInfo "Second Yellow (off)") — section A pins that it WOULD have
// confirmed Jesus, isolating the miss to feed delivery + mustCover blindness.
// NOT an E1-style collision: the two reds differ in minute (72' vs 90'),
// player and team, and section H proves both claim cleanly on one store.
//
// Harness: copied from test-red-mustcover-2026-11-24.mjs (same makeEnv /
// seedMcDay / detFor / wireFetch shape). Fixture: Fluminense vs Cruzeiro,
// fmId 5103724, lg "bra.1" (both teams big — the Brazil both-big gate passes).
import {
  mustCoverTick, toArabic, mcRedKey, isRedCard, isSecondYellow,
  evKey, sha16, resolve, tagify, getCard, LG_EN,
  claimMinKeys, verifyRedDecide,
} from "./worker.js";

let n = 0, fails = 0;
function check(name, ok, detail = "") {
  n++;
  if (ok) console.log(`ok ${n} - ${name}`);
  else { fails++; console.log(`FAIL ${n} - ${name} ${detail}`); }
}

// ---------- harness (copied from test-red-mustcover-2026-11-24.mjs) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
  };
  return { ...vars, STATE: kv, _store: store };
}
const BASE_ENV = {
  KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200",
  ENABLED: "true", MAKE_WEBHOOK: "https://hook.example/make",
};
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const seedMcDay = async (env, fmId, lg) => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: fmId, fmId, lg }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};
const detFor = (events, clockShort, hs, as, home = "Fluminense", away = "Cruzeiro") => ({
  header: {
    status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: clockShort, long: clockShort } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
const detForFT = (events, hs, as, home, away) => ({
  header: {
    status: { started: true, ongoing: false, finished: true, cancelled: false, liveTime: { short: "FT", long: "FT" } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
  content: { matchFacts: { events: { events } } },
});
const detById = new Map();
let bundleRec = null;
const posted = [];
function wireFetch() {
  globalThis.fetch = async (u, o) => {
    u = String(u);
    if (u.includes("fotmob.com")) {
      if (u.includes("matchDetails?matchId=")) {
        const id = u.match(/matchId=(\d+)/)[1];
        const det = detById.get(id);
        return det ? { ok: true, status: 200, json: async () => det } : { ok: false, status: 404, json: async () => ({}) };
      }
      if (u.includes("matches?date=")) {
        const b = bundleRec ? { leagues: [{ name: bundleRec.lgName, ccode: "INT", matches: [{ id: bundleRec.fmId, home: { name: bundleRec.home }, away: { name: bundleRec.away }, status: { started: true, finished: !!bundleRec.finished } }] }] } : { leagues: [] };
        return { ok: true, status: 200, json: async () => b };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (u.includes("site.api.espn.com")) {
      if (u.includes("/scoreboard")) return { ok: true, status: 200, json: async () => ({ events: [] }) };
      if (u.includes("/summary")) return { ok: true, status: 200, json: async () => ({ header: { competitions: [{ details: [] }] } }) };
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (u.includes("api.buffer.com")) { try { const b = JSON.parse(o?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {} return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "buf-test-1", status: "sent" } } } }) }; }
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
    if (u.includes("public.api.bsky.app")) return { ok: true, status: 200, json: async () => ({ feed: [] }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
}
wireFetch();

// ---------- canned events — REAL FotMob shapes, match 5103724 ----------
// Live payload (fetched 28 Nov 2026): Jesus Yellow 58' + YellowRed 72';
// Xavier Yellow 90' + Red 90'; Kaio Jorge goal 3' (assist Bruno Rodrigues).
const KAIO_GOAL3 = { type: "Goal", time: 3, timeStr: "3", isHome: false, player: { name: "Kaio Jorge" }, homeScore: 0, awayScore: 0 };
const JESUS_YELLOW58 = { type: "Card", card: "Yellow", time: 58, timeStr: "58", isHome: false, player: { name: "Jonathan Jesus" }, homeScore: 0, awayScore: 1, cardReason: { defaultText: "Foul" } };
const JESUS_RED72 = { type: "Card", card: "YellowRed", time: 72, timeStr: "72", isHome: false, player: { name: "Jonathan Jesus" }, homeScore: 0, awayScore: 1, cardReason: { defaultText: "Foul" } };
const XAVIER_YELLOW90 = { type: "Card", card: "Yellow", time: 90, timeStr: "90", isHome: true, player: { name: "Samuel Xavier" }, homeScore: 0, awayScore: 1, cardReason: { defaultText: "Dissent" } };
const XAVIER_RED90 = { type: "Card", card: "Red", time: 90, timeStr: "90", isHome: true, player: { name: "Samuel Xavier" }, homeScore: 0, awayScore: 1, cardReason: { defaultText: "Abusive language" } };
const FLU_CRU = [KAIO_GOAL3, JESUS_YELLOW58, JESUS_RED72, XAVIER_YELLOW90, XAVIER_RED90];

// ---------- A: the discriminator layer — the shipped bug, reproduced ----------
// The OLD filter (card === "Red" only) sees exactly ONE dismissal in this
// match; the fixed isRedCard sees both. A plain Yellow is never a dismissal.
{
  const oldFilter = (x) => !!(x && x.type === "Card" && x.card === "Red");
  const oldSeen = FLU_CRU.filter(oldFilter);
  check("A1 OLD Red-only filter sees only Xavier (Jesus invisible — the shipped bug)", oldSeen.length === 1 && oldSeen[0].player.name === "Samuel Xavier", JSON.stringify(oldSeen.map((x) => [x.player.name, x.card, x.time])));
  check("A2 isRedCard: YellowRed true, Red true, Yellow false, Goal false",
    isRedCard(JESUS_RED72) === true && isRedCard(XAVIER_RED90) === true &&
    isRedCard(JESUS_YELLOW58) === false && isRedCard(XAVIER_YELLOW90) === false &&
    isRedCard(KAIO_GOAL3) === false,
    JSON.stringify([isRedCard(JESUS_RED72), isRedCard(XAVIER_RED90), isRedCard(JESUS_YELLOW58)]));
  check("A3 isSecondYellow: YellowRed true, Red false, Yellow false",
    isSecondYellow(JESUS_RED72) === true && isSecondYellow(XAVIER_RED90) === false &&
    isSecondYellow(JESUS_YELLOW58) === false,
    JSON.stringify([isSecondYellow(JESUS_RED72), isSecondYellow(XAVIER_RED90)]));
  // The feed path WOULD have confirmed Jesus — verifyRedDecide accepts
  // YellowRed (C6-red-card). The miss is feed delivery + mustCover
  // blindness, not a verification refusal.
  const det = detFor(FLU_CRU, "90'", 0, 1);
  const vJ = verifyRedDecide(det, { home: "Fluminense", away: "Cruzeiro" }, 72, "Jonathan Jesus", "Cruzeiro");
  const vX = verifyRedDecide(det, { home: "Fluminense", away: "Cruzeiro" }, 90, "Samuel Xavier", "Fluminense");
  check("A4 feed verifier confirms Jesus 72' (YellowRed) — C6-red-card", vJ.v === "confirmed" && vJ.why === "C6-red-card", JSON.stringify(vJ));
  check("A5 feed verifier confirms Xavier 90' (Red) — C6-red-card", vX.v === "confirmed" && vX.why === "C6-red-card", JSON.stringify(vX));
  // mcRedKey separates the two dismissals (minute + credited team + player).
  const kJ = mcRedKey(5103724, JESUS_RED72, "Fluminense", "Cruzeiro", 0);
  const kX = mcRedKey(5103724, XAVIER_RED90, "Fluminense", "Cruzeiro", 0);
  check("A6 mcRedKey differs for the two reds (no shared marker)", kJ !== kX, kJ + " vs " + kX);
  check("A7 mcRedKey for Jesus is the mcred: shape", kJ === "mcred:5103724:72:كروزيرو:jjesus", kJ);
}

// ---------- B: live loop posts BOTH reds in one tick (the G1 replay) ----------
let envB;
{
  const env = makeEnv(BASE_ENV);
  envB = env;
  detById.set("5103724", detFor(FLU_CRU, "90'", 0, 1));
  bundleRec = { fmId: 5103724, home: "Fluminense", away: "Cruzeiro", lgName: "Brazilian Serie A", finished: false };
  await seedMcDay(env, 5103724, "bra.1");
  posted.length = 0;
  const out = await mustCoverTick(env);
  const reds = out.filter((e) => e.kind === "red");
  check("B1 live tick posts TWO reds (Jesus 72' + Xavier 90')", reds.length === 2 && reds.every((r) => r.posted === true), JSON.stringify(reds.map((r) => [r.player, r.min, r.posted, r.skip])));
  const jesus = reds.find((r) => r.player === "Jonathan Jesus");
  const xavier = reds.find((r) => r.player === "Samuel Xavier");
  check("B2 Jesus red posts at 72'", !!jesus && jesus.min === "72", JSON.stringify(jesus));
  check("B3 Xavier red posts at 90'", !!xavier && xavier.min === "90", JSON.stringify(xavier));
  check("B4 both mcred: markers written", (await env.STATE.get(mcRedKey(5103724, JESUS_RED72, "Fluminense", "Cruzeiro", 0))) === "1" && (await env.STATE.get(mcRedKey(5103724, XAVIER_RED90, "Fluminense", "Cruzeiro", 0))) === "1", [...env._store.keys()].filter((k) => k.startsWith("mcred:")).join(","));
  const capJ = posted.find((t) => t.includes("بطاقة حمراء") && t.includes("72"));
  const capX = posted.find((t) => t.includes("بطاقة حمراء") && t.includes("90"));
  check("B5 Jesus caption reaches Buffer (بطاقة حمراء + 72)", !!capJ, (capJ || "").slice(0, 100));
  check("B6 Xavier caption reaches Buffer (بطاقة حمراء + 90)", !!capX, (capX || "").slice(0, 100));
  // The second-yellow reason rides on the card (toArabic red branch).
  toArabic(`🟥 Second Yellow (off) 72' — Jonathan Jesus (Cruzeiro). Fluminense 0–1 Cruzeiro. Brazilian Serie A`, "mustcover");
  check("B7 Jesus card reason is إنذار ثانٍ (second yellow)", getCard().red && getCard().red.reason === "إنذار ثانٍ", JSON.stringify(getCard().red));
  toArabic(`🟥 Red Card 90' — Samuel Xavier (Fluminense). Fluminense 0–1 Cruzeiro. Brazilian Serie A`, "mustcover");
  check("B8 Xavier card reason is طرد مباشر (straight red)", getCard().red && getCard().red.reason === "طرد مباشر", JSON.stringify(getCard().red));
  const goal = out.find((e) => e.kind === "goal");
  check("B9 Kaio Jorge 3' goal still posts in the same tick", !!goal && goal.posted === true && goal.player === "Kaio Jorge", JSON.stringify(goal));
}

// ---------- C: second tick does not re-post either red ----------
{
  const env = envB;
  const mark = posted.length;
  const out2 = await mustCoverTick(env);
  check("C1 second tick re-posts NEITHER red", !out2.some((e) => e.kind === "red" && e.posted === true), JSON.stringify(out2.map((e) => [e.kind, e.player, e.posted, e.skip])));
  check("C2 second tick posts nothing new at all", posted.length === mark, `posted ${mark} -> ${posted.length}`);
}

// ---------- D: same-player re-report a minute off still dedupes ----------
// Distinct fixture from B (CLAIM_MEM is module-level: reusing B's captions
// in a fresh env would collide for the wrong reason). Al Hilal vs Al Ittihad
// (sau.1, both big): Benzema YellowRed 72' + Neves Red 90'. Tick 1 posts
// both; tick 2 re-lists Benzema at 71' (FotMob/actor minute wobble): the
// scorer keys {72,71} held by the 72' post collide with {71,70}, so
// mcPublish refuses — the same dismissal must never post twice.
{
  const env = makeEnv(BASE_ENV);
  const BENZ_GOAL22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, player: { name: "Karim Benzema" }, homeScore: 0, awayScore: 0 };
  const BENZ_RED72 = { type: "Card", card: "YellowRed", time: 72, timeStr: "72", isHome: false, player: { name: "Karim Benzema" }, homeScore: 0, awayScore: 1, cardReason: { defaultText: "Foul" } };
  const NEVES_RED90 = { type: "Card", card: "Red", time: 90, timeStr: "90", isHome: true, player: { name: "Ruben Neves" }, homeScore: 1, awayScore: 0 };
  detById.set("6050998", detFor([BENZ_GOAL22, BENZ_RED72, NEVES_RED90], "90'", 1, 0, "Al Hilal", "Al Ittihad"));
  bundleRec = { fmId: 6050998, home: "Al Hilal", away: "Al Ittihad", lgName: "Saudi Pro League", finished: false };
  await seedMcDay(env, 6050998, "sau.1");
  posted.length = 0;
  const out1 = await mustCoverTick(env); // tick 1: both reds post
  const reds1 = out1.filter((e) => e.kind === "red");
  check("D0 setup: tick 1 posts both reds (Benzema 72' + Neves 90')", reds1.length === 2 && reds1.every((r) => r.posted === true), JSON.stringify(reds1.map((r) => [r.player, r.min, r.posted])));
  // Tick 2: Benzema re-listed at 71' (same player/team, minute -1); Neves
  // stays 90'. A FRESH env is used because fmDetails caches per-env: the
  // same env would re-read tick 1's det and never see the 71' listing. The
  // dedupe still bites because the minute keys live in module-level
  // CLAIM_MEM (claimOnce consults it before the store): tick 1's {72,71}
  // scorer keys collide with the re-report's {71,70}, so mcPublish refuses.
  const env2 = makeEnv(BASE_ENV);
  const BENZ_RED71 = { ...BENZ_RED72, time: 71, timeStr: "71" };
  detById.set("6050998", detFor([BENZ_GOAL22, BENZ_RED71, NEVES_RED90], "90'", 1, 0, "Al Hilal", "Al Ittihad"));
  bundleRec = { fmId: 6050998, home: "Al Hilal", away: "Al Ittihad", lgName: "Saudi Pro League", finished: false };
  await seedMcDay(env2, 6050998, "sau.1");
  posted.length = 0;
  const out2 = await mustCoverTick(env2);
  const benz2 = out2.filter((e) => e.kind === "red" && e.player === "Karim Benzema");
  check("D1 71' re-report of Benzema does NOT post again", benz2.length > 0 && benz2.every((r) => r.posted === false), JSON.stringify(benz2));
  check("D2 no new red caption reaches Buffer on the re-report tick", posted.filter((t) => t.includes("بطاقة حمراء")).length === 0, `red captions ${posted.filter((t) => t.includes("بطاقة حمراء")).length}`);
  check("D3 no mcred: marker for the phantom 71' minute", (await env2.STATE.get(mcRedKey(6050998, BENZ_RED71, "Al Hilal", "Al Ittihad", 0))) === null, mcRedKey(6050998, BENZ_RED71, "Al Hilal", "Al Ittihad", 0));
}

// ---------- E: FT missed-red sweep posts BOTH reds when both were missed ----------
// Distinct fixture from B (same CLAIM_MEM reason). Palmeiras vs Flamengo
// (bra.1, both big), finished 0-1: Pedro 3', Gerson YellowRed 72', Veiga
// Red 90', nothing pre-posted. The sweep (cap 2) must recover exactly the
// two dismissals, before the FT card.
{
  const env = makeEnv(BASE_ENV);
  const PEDRO_GOAL3 = { type: "Goal", time: 3, timeStr: "3", isHome: false, player: { name: "Pedro" }, homeScore: 0, awayScore: 0 };
  const GERSON_RED72 = { type: "Card", card: "YellowRed", time: 72, timeStr: "72", isHome: false, player: { name: "Gerson" }, homeScore: 0, awayScore: 1, cardReason: { defaultText: "Foul" } };
  const VEIGA_RED90 = { type: "Card", card: "Red", time: 90, timeStr: "90", isHome: true, player: { name: "Raphael Veiga" }, homeScore: 0, awayScore: 1 };
  detById.set("5103800", detForFT([PEDRO_GOAL3, GERSON_RED72, VEIGA_RED90], 0, 1, "Palmeiras", "Flamengo"));
  bundleRec = { fmId: 5103800, home: "Palmeiras", away: "Flamengo", lgName: "Brazilian Serie A", finished: true };
  await seedMcDay(env, 5103800, "bra.1");
  posted.length = 0;
  const out = await mustCoverTick(env);
  const swept = out.filter((e) => e.kind === "red" && e.sweep === true);
  const ft = out.find((e) => e.kind === "ft");
  check("E1 FT sweep posts BOTH missed reds (Gerson 72' + Veiga 90')", swept.length === 2 && swept.every((r) => r.posted === true), JSON.stringify(swept.map((r) => [r.player, r.min, r.posted])));
  check("E2 swept reds come BEFORE the FT post", !!ft && swept.every((r) => out.indexOf(r) < out.indexOf(ft)), `ft@${out.indexOf(ft)} reds@${swept.map((r) => out.indexOf(r)).join(",")}`);
  check("E3 FT itself still posts after the sweep", !!ft && ft.posted === true, JSON.stringify(ft));
  check("E4 no sweep_cap entry: exactly 2 reds fit the cap of 2", !out.some((e) => e.skip === "sweep_cap"), JSON.stringify(out.map((e) => e.skip).filter(Boolean)));
}

// ---------- F: feed-vs-mustCover replay — feed-posted red blocks only itself ----------
// Distinct fixture from B (same CLAIM_MEM reason). São Paulo vs Corinthians
// (bra.1, both big): Depay YellowRed 72' + Lucas Moura Red 90'. The feed
// path posted Lucas Moura's red (ev: claim seeded exactly as the R3 pattern
// in test-red-mustcover); mustCover must still post Depay.
{
  const env = makeEnv(BASE_ENV);
  const YURI_GOAL3 = { type: "Goal", time: 3, timeStr: "3", isHome: false, player: { name: "Yuri Alberto" }, homeScore: 0, awayScore: 0 };
  const DEPAY_RED72 = { type: "Card", card: "YellowRed", time: 72, timeStr: "72", isHome: false, player: { name: "Memphis Depay" }, homeScore: 0, awayScore: 1, cardReason: { defaultText: "Foul" } };
  const LUCAS_RED90 = { type: "Card", card: "Red", time: 90, timeStr: "90", isHome: true, player: { name: "Lucas Moura" }, homeScore: 0, awayScore: 1 };
  detById.set("5103900", detFor([YURI_GOAL3, DEPAY_RED72, LUCAS_RED90], "90'", 0, 1, "São Paulo", "Corinthians"));
  bundleRec = { fmId: 5103900, home: "São Paulo", away: "Corinthians", lgName: "Brazilian Serie A", finished: false };
  await seedMcDay(env, 5103900, "bra.1");
  const rawL = `🟥 Red Card 90' — Lucas Moura (São Paulo). São Paulo 0–1 Corinthians. ${LG_EN["bra.1"]}`;
  const ar0 = toArabic(rawL, "mustcover");
  const resolved = tagify(await resolve(ar0, env));
  const evk = "ev:" + await sha16(evKey("red", resolved));
  await env.STATE.put(evk, "1"); // feed path already posted Lucas Moura
  posted.length = 0;
  const out = await mustCoverTick(env);
  const reds = out.filter((e) => e.kind === "red");
  const depay = reds.find((r) => r.player === "Memphis Depay");
  const lucas = reds.find((r) => r.player === "Lucas Moura");
  check("F1 feed-posted Lucas Moura is blocked (skip:publish, not posted)", !!lucas && lucas.posted === false && lucas.skip === "publish", JSON.stringify(lucas));
  check("F2 Depay still posts despite Lucas Moura's block", !!depay && depay.posted === true && depay.min === "72", JSON.stringify(depay));
  check("F3 only the Depay caption reaches Buffer", posted.filter((t) => t.includes("بطاقة حمراء")).length === 1 && posted.some((t) => t.includes("بطاقة حمراء") && t.includes("72")), JSON.stringify(posted.map((t) => t.slice(0, 40))));
}

// ---------- G: same-team edge — two dismissals, same team, same minute ----------
// Two different players, same team, same minute 72': the scorer keys differ
// by surname and the exact-minute alias is owner-scoped (N-P2-1), so both
// must post — a second red in the same minute is not a duplicate.
{
  const env = makeEnv(BASE_ENV);
  const RED_A = { type: "Card", card: "YellowRed", time: 72, timeStr: "72", isHome: true, player: { name: "Ali Lajami" }, homeScore: 1, awayScore: 0 };
  const RED_B = { type: "Card", card: "Red", time: 72, timeStr: "72", isHome: true, player: { name: "Salem Al Dawsari" }, homeScore: 1, awayScore: 0 };
  const GOAL = { type: "Goal", time: 30, timeStr: "30", isHome: true, player: { name: "Malcom" }, homeScore: 0, awayScore: 0 };
  detById.set("6050999", detFor([GOAL, RED_A, RED_B], "75'", 1, 0, "Al Hilal", "Al Ittihad"));
  bundleRec = { fmId: 6050999, home: "Al Hilal", away: "Al Ittihad", lgName: "Saudi Pro League", finished: false };
  await seedMcDay(env, 6050999, "sau.1");
  posted.length = 0;
  const out = await mustCoverTick(env);
  const reds = out.filter((e) => e.kind === "red");
  check("G1 same-team same-minute: BOTH reds post", reds.length === 2 && reds.every((r) => r.posted === true), JSON.stringify(reds.map((r) => [r.player, r.min, r.posted, r.skip])));
  check("G2 two red captions reach Buffer", posted.filter((t) => t.includes("بطاقة حمراء")).length === 2, JSON.stringify(posted.map((t) => t.slice(0, 40))));
}

// ---------- H: claim layer — no E1-style collision between the two reds ----------
// Both red captions claim their minute keys on ONE shared store: unlike the
// Kabongo brace (same scorer, adjacent minutes, shared scorer key), Jesus
// 72' and Xavier 90' differ in scorer AND minute, so both claims succeed.
{
  const env = makeEnv(BASE_ENV);
  const rawJ = `🟥 Second Yellow (off) 72' — Jonathan Jesus (Cruzeiro). Fluminense 0–1 Cruzeiro. Brazilian Serie A`;
  const rawX = `🟥 Red Card 90' — Samuel Xavier (Fluminense). Fluminense 0–1 Cruzeiro. Brazilian Serie A`;
  const arJ = tagify(await resolve(toArabic(rawJ, "mustcover"), env));
  const arX = tagify(await resolve(toArabic(rawX, "mustcover"), env));
  const kJ = await claimMinKeys(env, "red", arJ, "feed");
  const kX = await claimMinKeys(env, "red", arX, "feed");
  check("H1 Jesus 72' claims minute keys (non-null, non-empty)", Array.isArray(kJ) && kJ.length > 0, JSON.stringify(kJ));
  check("H2 Xavier 90' claims minute keys too (no collision with Jesus)", Array.isArray(kX) && kX.length > 0, JSON.stringify(kX));
  const kJ2 = await claimMinKeys(env, "red", arJ, "feed");
  check("H3 same Jesus caption re-claimed returns null (still dedupes)", kJ2 === null, JSON.stringify(kJ2));
}

console.log(`\n${n - fails}/${n} passed`);
if (fails) process.exit(1);
