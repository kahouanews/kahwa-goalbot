// test-red-mustcover-2026-11-24.mjs — live red cards via the FotMob backup
// (spec: sadd-goal-fix-2026-11-24/radical/04-red-cards.md, Waad 45+2' —
// Al Nassr 2-1 Al Sadd, AFC CL Elite, 24 Nov 2026). The feed path always
// posted reds; mustCoverTick had NO red branch, so one missed actor post
// meant no post at all. The worker now has: mcRedKey, isRedCard,
// isSecondYellow, a live red branch in mustCoverTick, an FT missed-red
// sweep (cap 2), mcPublish evK2 extended to "red", and the toArabic red
// regex hardened for ESPN-style 45'+2'. This file pins R1-R8.
//
// VERIFIED FotMob Card shape (live matchDetails payload for match 6050103,
// 18 events: 3 Goal, 6 Card, 7 Substitution, 2 Half):
//   { type:"Card", card:"Red", time:45, overloadTime:2, timeStr:"45 + 2",
//     player:{ name:"Mohammed Waad" }, isHome:false, homeScore:1, awayScore:1 }
// Cards carry pre-event homeScore/awayScore; timeStr carries spaces
// ("45 + 2") — the branch strips whitespace like the goals loop does.
// isSecondYellow: 2026-11-28 (sports audit G1) the discriminator DOES exist
// — card:"YellowRed" (Fluminense–Cruzeiro 5103724: Jonathan Jesus 72',
// second yellow after a 58' first yellow; Samuel Xavier 90' is card:"Red").
// The old "always false, posts only via the feed path" is superseded:
// mustCover now posts second-yellow reds too (live branch + FT sweep).
// R7 below pins the new behaviour.
//
// KEY NOTE (probe-verified, spec §5 got this wrong): mcRedKey's team tail
// is teamKey(credited).k = "al sadd" (WITH a space), NOT "alsadd" —
// mcred:6050103:45+2:al sadd:mwaad. Assertions below compute the key via
// mcRedKey() instead of hard-coding the spec's literal.
//
// Harness: copied from test-felix-lateness-2026-11-24.mjs (26/26) —
// makeEnv/fetch-stub/Buffer-capture, distinct fixture (different teams)
// per mustCover section (CLAIM_MEM: ev:/minute keys are CAPTION-derived,
// so a different fmId alone does NOT avoid collisions). mustCoverTick is
// called WITHOUT dry (dry=true returns from mcPublish before claiming,
// so no mcred: marker would ever be set — the marker assertions need
// the real publish path through the Buffer stub, exactly like the Felix
// and Sadd files do).
import {
  mustCoverTick, toArabic, mcRedKey, isRedCard, isSecondYellow,
  evKey, sha16, resolve, tagify, getCard, LG_EN,
} from "./worker.js";

let n = 0, fails = 0;
function check(name, ok, detail = "") {
  n++;
  if (ok) console.log(`ok ${n} - ${name}`);
  else { fails++; console.log(`FAIL ${n} - ${name} ${detail}`); }
}

// ---------- harness (copied from test-felix-lateness-2026-11-24.mjs) ----------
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
const detFor = (events, clockShort, hs, as, home = "Al Nassr FC", away = "Al-Sadd") => ({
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
// Fetch router: FotMob details per fmId + one-match day bundle (set per
// section) + Buffer (captures posted texts) + Cloudinary (image OK) +
// Bluesky/ESPN empty.
const detById = new Map();
let bundleRec = null; // { fmId, home, away, lgName, finished }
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

// ---------- canned events (real FotMob Card shape, see header) ----------
const RON13 = { type: "Goal", time: 13, timeStr: "13", isHome: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 };
const WAAD22 = { type: "Goal", time: 22, timeStr: "22", isHome: false, player: { name: "Mohammed Waad" }, homeScore: 1, awayScore: 0 };
const WAAD_RED = { type: "Card", card: "Red", time: 45, overloadTime: 2, timeStr: "45 + 2", player: { name: "Mohammed Waad" }, isHome: false, homeScore: 1, awayScore: 1 };
const DAW_RED60 = { type: "Card", card: "Red", time: 60, timeStr: "60", player: { name: "Salem Al Dawsari" }, isHome: true, homeScore: 1, awayScore: 0 };
const MAL13 = { type: "Goal", time: 13, timeStr: "13", isHome: true, player: { name: "Malcom" }, homeScore: 0, awayScore: 0 };
const NAMELESS_RED70 = { type: "Card", card: "Red", time: 70, timeStr: "70", player: null, isHome: true, homeScore: 1, awayScore: 0 };
const BEN22 = { type: "Goal", time: 22, timeStr: "22", isHome: true, player: { name: "Karim Benzema" }, homeScore: 0, awayScore: 0 };
const IBANEZ_RED55 = { type: "Card", card: "Red", time: 55, timeStr: "55", player: { name: "Roger Ibañez" }, isHome: false, homeScore: 1, awayScore: 0 };
const DAW30 = { type: "Goal", time: 30, timeStr: "30", isHome: true, player: { name: "Salem Al Dawsari" }, homeScore: 0, awayScore: 0 };
const RON52 = { type: "Goal", time: 52, timeStr: "52", isHome: false, player: { name: "Cristiano Ronaldo" }, homeScore: 1, awayScore: 0 };
const KOUL_RED80 = { type: "Card", card: "Red", time: 80, timeStr: "80", player: { name: "Kalidou Koulibaly" }, isHome: true, homeScore: 1, awayScore: 1 };

// ---------- R7: mcRedKey stable (position-independent) + discriminators ----------
{
  const k0 = mcRedKey(6050103, WAAD_RED, "Al Nassr FC", "Al-Sadd", 0);
  const k5 = mcRedKey(6050103, WAAD_RED, "Al Nassr FC", "Al-Sadd", 5);
  check("R7 mcRedKey is position-independent (idx 0 == idx 5)", k0 === k5, k0 + " vs " + k5);
  check("R7 mcRedKey has the mcred: shape (minute + credited team + player)", k0 === "mcred:6050103:45+2:السد:mwaad", k0); // 2026-11-27 (P2-29): Arabic team component
  check("R7 mcRedKey differs for a different minute", mcRedKey(6050103, { ...WAAD_RED, timeStr: "51", time: 51 }, "Al Nassr FC", "Al-Sadd", 0) !== k0, k0);
  check("R7 mcRedKey differs for a different player", mcRedKey(6050103, { ...WAAD_RED, player: { name: "Cristiano Ronaldo" } }, "Al Nassr FC", "Al-Sadd", 0) !== k0, k0);
  check("R7 isRedCard: Red true, Yellow false, Goal false", isRedCard(WAAD_RED) === true && isRedCard({ type: "Card", card: "Yellow" }) === false && isRedCard({ type: "Goal" }) === false, JSON.stringify([isRedCard(WAAD_RED), isRedCard({ type: "Card", card: "Yellow" })]));
  check("R7 isSecondYellow: YellowRed true, Red false, Yellow false", isSecondYellow({ type: "Card", card: "YellowRed" }) === true && isSecondYellow(WAAD_RED) === false && isSecondYellow({ type: "Card", card: "Yellow" }) === false, JSON.stringify([isSecondYellow({ type: "Card", card: "YellowRed" }), isSecondYellow(WAAD_RED)])); // 2026-11-28 (sports audit G1): the discriminator exists — card:"YellowRed" (Jesus 72', Fluminense–Cruzeiro 5103724). The old "always false" pin is superseded.
  check("R7 isRedCard: YellowRed true (second yellow IS a dismissal)", isRedCard({ type: "Card", card: "YellowRed" }) === true, String(isRedCard({ type: "Card", card: "YellowRed" }))); // 2026-11-28 (sports audit G1): the old Red-only filter blinded mustCover to second yellows — both branches (live + FT sweep) now see them.
}

// ---------- R8: ESPN-style minute parses ----------
{
  const espn = toArabic("🟥 Red Card 45'+2' — Mohammed Waad (Al Sadd). Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite", "afc.goalbot.dev");
  check("R8 ESPN-style 45'+2' parses (non-null, بطاقة حمراء + 45+2)", !!espn && espn.includes("بطاقة حمراء") && espn.includes("45+2"), (espn || "").slice(0, 120));
  check("R8 ESPN-style minute normalises to 45+2' on the card (CARD.red.min)", getCard().red && getCard().red.min === "45+2'", JSON.stringify(getCard().red));
  const plain = toArabic("🟥 Red Card 45+2' — Mohammed Waad (Al Sadd). Al Nassr FC 2–1 Al-Sadd. AFC Champions League Elite", "afc.goalbot.dev");
  check("R8 plain 45+2' still parses (no regression from the hardening)", !!plain && plain.includes("بطاقة حمراء") && plain.includes("45+2"), (plain || "").slice(0, 120));
}

// ---------- R1+R2: live red posts via mustCover, second tick does not re-post ----------
// Fixture: Al Nassr FC vs Al-Sadd, 6050103, clock 47' — the real Waad match.
let envR1;
{
  const env = makeEnv(BASE_ENV);
  envR1 = env;
  detById.set("6050103", detFor([RON13, WAAD22, WAAD_RED], "47'", 2, 1));
  bundleRec = { fmId: 6050103, home: "Al Nassr FC", away: "Al-Sadd", lgName: "AFC Champions League Elite West", finished: false };
  await seedMcDay(env, 6050103, "afc.champions");
  posted.length = 0;
  const out = await mustCoverTick(env);
  const red = out.find((e) => e.kind === "red");
  check("R1 live red posts via mustCover (Waad 45+2', posted:true)", !!red && red.posted === true && red.min === "45+2" && red.player === "Mohammed Waad", JSON.stringify(out.map((e) => [e.kind, e.player, e.min, e.posted, e.skip])));
  const key = mcRedKey(6050103, WAAD_RED, "Al Nassr FC", "Al-Sadd", 0);
  check("R1 mcred: marker written (mcRedKey)", (await env.STATE.get(key)) === "1", key + " -> " + JSON.stringify(await env.STATE.get(key)));
  const cap = posted.find((t) => t.includes("بطاقة حمراء"));
  check("R1 red caption carries بطاقة حمراء + 45+2 + محمد وعد", !!cap && cap.includes("45+2") && cap.includes("محمد وعد"), (cap || "").slice(0, 120));
}
{
  const env = envR1;
  const mark = posted.length;
  const out2 = await mustCoverTick(env);
  check("R2 second tick does NOT re-post the same red (no kind:red posted:true)", !out2.some((e) => e.kind === "red" && e.posted === true), JSON.stringify(out2.map((e) => [e.kind, e.player, e.posted, e.skip])));
  check("R2 second tick posts nothing new at all (marker blocks goals + red)", posted.length === mark, `posted ${mark} -> ${posted.length}`);
}

// ---------- R3: a feed-posted red already posted blocks mustCover ----------
// Fixture: Al Hilal vs Al Ittihad, 6050107 — distinct teams from R1/R2 so
// no CLAIM_MEM caption key collides. The feed path's claim is
// "ev:" + sha16(evKey("red", <resolved+tagified Arabic caption>)) — the
// exact construction mcPublish uses (resolve + tagify BEFORE evKey, so the
// seed must be computed the same way, not from toArabic's raw output).
{
  const env = makeEnv(BASE_ENV);
  detById.set("6050107", detFor([DAW_RED60], "62'", 1, 0, "Al Hilal", "Al Ittihad"));
  bundleRec = { fmId: 6050107, home: "Al Hilal", away: "Al Ittihad", lgName: "Saudi Pro League", finished: false };
  await seedMcDay(env, 6050107, "sau.1");
  const raw3 = `🟥 Red Card 60' — Salem Al Dawsari (Al Hilal). Al Hilal 1–0 Al Ittihad. ${LG_EN["sau.1"]}`;
  const ar0 = toArabic(raw3, "mustcover");
  const resolved = tagify(await resolve(ar0, env));
  const evk = "ev:" + await sha16(evKey("red", resolved));
  await env.STATE.put(evk, "1"); // feed path already posted this exact red
  posted.length = 0;
  const out = await mustCoverTick(env);
  const red = out.find((e) => e.kind === "red");
  check("R3 feed-posted red blocks mustCover (skip:publish, not posted)", !!red && red.posted === false && red.skip === "publish", JSON.stringify(out.map((e) => [e.kind, e.player, e.posted, e.skip])));
  check("R3 no duplicate red caption reaches Buffer", !posted.some((t) => t.includes("بطاقة حمراء")), JSON.stringify(posted.map((t) => t.slice(0, 40))));
  const key = mcRedKey(6050107, DAW_RED60, "Al Hilal", "Al Ittihad", 0);
  check("R3 blocked red leaves NO mcred: marker (mcPublish releases the claim on evK2 failure)", (await env.STATE.get(key)) === null, key + " -> " + JSON.stringify(await env.STATE.get(key)));
}

// ---------- R4: nameless red skipped ----------
// Fixture: Al Hilal vs Al Ittihad, 6050108 — distinct fmId from R3's
// 6050107 (same teams, different fixture id AND different events, so no
// CLAIM_MEM caption collision). The red has player:null (v81 rule, now on
// the FotMob path too). A Malcom goal in the same tick proves the tick
// itself ran. (First draft used Al-Shabab as the away team — the goal was
// then dropped by the Saudi both-big gate, skip:"saudi", which proves
// nothing about reds; Ittihad passes the gate.)
{
  const env = makeEnv(BASE_ENV);
  detById.set("6050108", detFor([MAL13, NAMELESS_RED70], "72'", 1, 0, "Al Hilal", "Al Ittihad"));
  bundleRec = { fmId: 6050108, home: "Al Hilal", away: "Al Ittihad", lgName: "Saudi Pro League", finished: false };
  await seedMcDay(env, 6050108, "sau.1");
  posted.length = 0;
  const out = await mustCoverTick(env);
  check("R4 nameless red posts nothing (no kind:red entry at all)", !out.some((e) => e.kind === "red"), JSON.stringify(out.map((e) => [e.kind, e.player, e.posted, e.skip])));
  check("R4 nameless red sets NO mcred: marker", [...env._store.keys()].filter((k) => k.startsWith("mcred:")).length === 0, [...env._store.keys()].filter((k) => k.startsWith("mcred:")).join(","));
  check("R4 the tick still ran (Malcom 13' goal posts)", out.some((e) => e.kind === "goal" && e.player === "Malcom" && e.posted === true), JSON.stringify(out.map((e) => [e.kind, e.player, e.posted])));
}

// ---------- R5: goals unaffected (goal + red in the same tick) ----------
// Fixture: Al Ittihad vs Al Ahli, 6050200 — Benzema 22' goal + Ibañez 55'
// red, clock 60'. Both must post; the red branch must not disturb the
// goals loop (order or scores).
{
  const env = makeEnv(BASE_ENV);
  detById.set("6050200", detFor([BEN22, IBANEZ_RED55], "60'", 1, 0, "Al Ittihad", "Al Ahli"));
  bundleRec = { fmId: 6050200, home: "Al Ittihad", away: "Al Ahli", lgName: "Saudi Pro League", finished: false };
  await seedMcDay(env, 6050200, "sau.1");
  posted.length = 0;
  const out = await mustCoverTick(env);
  const goal = out.find((e) => e.kind === "goal");
  const red = out.find((e) => e.kind === "red");
  check("R5 goal in the same tick still posts normally", !!goal && goal.posted === true && goal.player === "Karim Benzema" && goal.min === "22", JSON.stringify(out.map((e) => [e.kind, e.player, e.min, e.posted, e.skip])));
  check("R5 red in the same tick posts alongside the goal", !!red && red.posted === true && red.min === "55" && red.player === "Roger Ibañez", JSON.stringify(out.map((e) => [e.kind, e.player, e.min, e.posted])));
  check("R5 both captions reach Buffer (⚽ goal + 🟥 red)", posted.some((t) => t.startsWith("⚽")) && posted.some((t) => t.includes("بطاقة حمراء")), JSON.stringify(posted.map((t) => t.slice(0, 30))));
}

// ---------- R6: FT sweep posts a missed red ----------
// Fixture: Al Hilal vs Al Nassr FC, 6050111, FINISHED 1-1 — Dawsari 30',
// Ronaldo 52', Koulibaly 80' red, nothing pre-posted. The missed-goal
// sweep and the missed-red sweep both run before the FT card.
{
  const env = makeEnv(BASE_ENV);
  detById.set("6050111", detForFT([DAW30, RON52, KOUL_RED80], 1, 1, "Al Hilal", "Al Nassr FC"));
  bundleRec = { fmId: 6050111, home: "Al Hilal", away: "Al Nassr FC", lgName: "Saudi Pro League", finished: true };
  await seedMcDay(env, 6050111, "sau.1");
  posted.length = 0;
  const out = await mustCoverTick(env);
  const red = out.find((e) => e.kind === "red" && e.sweep === true);
  const ft = out.find((e) => e.kind === "ft");
  check("R6 FT sweep posts the missed red (sweep:true, posted:true)", !!red && red.posted === true && red.min === "80" && red.player === "Kalidou Koulibaly", JSON.stringify(out.map((e) => [e.kind, e.player, e.min, e.posted, e.sweep, e.skip])));
  check("R6 swept red comes BEFORE the FT post", !!red && !!ft && out.indexOf(red) < out.indexOf(ft), `red@${out.indexOf(red)} ft@${out.indexOf(ft)}`);
  check("R6 FT itself still posts after the sweep", !!ft && ft.posted === true, JSON.stringify(ft));
  check("R6 swept red caption reaches Buffer", posted.some((t) => t.includes("بطاقة حمراء") && t.includes("80")), JSON.stringify(posted.map((t) => t.slice(0, 40))));
}

console.log(`\n${n - fails}/${n} passed`);
if (fails) process.exit(1);
