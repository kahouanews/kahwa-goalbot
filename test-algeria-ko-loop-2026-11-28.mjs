// test-algeria-ko-loop-2026-11-28.mjs — Algeria KO loop wiring (Momo: "اربط").
// The KO loop was blind to Algeria entirely: ESPN_LG lists alg with src
// "tsdb" (TheSportsDB, 429-blocked from Worker egress), and kickoffTick only
// loops ESPN leagues (no src) + fotmob leagues — no tsdb branch existed, so
// the koGatePass Algeria both-big branch was latent. This PR feeds Algeria
// fixtures from the 365Scores leg (srcFootballAlgDay, comp 560, proven live)
// through a new srcFbKoEvent mapper, with the Tier-B both-big gate unchanged
// and NO new lineup posts (KO/goal/FT only).
// LIVE hazard the wiring must survive (verified live 28 Nov 2026): the
// 365Scores leg serves langId=27 (Arabic) — the current-list carries ARABIC
// team names ("اتحاد العاصمة" vs "مولودية الجزائر"). teamKey() strips
// non-Latin characters, so an Arabic name keys to "" and isAlgBig7() is false
// for EVERY club — without the Arabic->Latin bridge in srcFb365Base the gate
// drops every Algeria KO and fmStarted/fixtureTruth can never match the
// fixture against the Latin-named FotMob bundle.
// Covers: (A) srcFbKoEvent mapping, (B) koGatePass Algeria both-big (unchanged),
// (C) Arabic->Latin bridge in srcFb365Base, (D) kickoffTick dry-run: big-big
// pre->in flip fires (dry), (E) one-big gated out, (F) pre-match fixture is
// SEEN by the loop, (G) live game with a goal reaches the loop with its
// scorer, (H) the tsdb path is never consulted for Algeria, (I) source-level
// wiring assertions (branch exists, KO-only: srcFootballAlgDay called from
// the dispatcher + the KO loop's two day-calls).
// Run: node test-algeria-ko-loop-2026-11-28.mjs
import { kickoffTick, srcFbKoEvent, srcFootballAlgDay, srcFbParse365, koGatePass, koDecide, koCaption, isAlgBig7, teamKey, subReset } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

function makeEnv(vars = {}, seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, KV_BUDGET: "false", STATE, _store: store };
}

const NOW = Date.now();
const koISO = (minsAgo) => new Date(NOW - minsAgo * 60000).toISOString();
const utcYmd = (iso) => iso.slice(0, 10).replace(/-/g, "");
// 365Scores game shape (live langId=27 payload: ARABIC team names).
const s365Game = ({ id, home, away, ko, sg = 2, txt = "لم تبدأ", gt = null, hs = -1, as = -1, hid = 1, aid = 2 }) => ({
  id, startTime: ko, statusGroup: sg, statusText: txt, gameTime: gt,
  homeCompetitor: { id: hid, name: home, score: hs },
  awayCompetitor: { id: aid, name: away, score: as },
});
const fmBundle = (matches) => ({ leagues: [{ name: "Ligue 1", ccode: "ALG", matches }] });
const fmMatch = ({ id, home, away, ko, started = true }) => ({
  id, home: { name: home }, away: { name: away },
  status: { started, finished: false, ongoing: started, utcTime: ko },
});
const fmDetails = ({ home, away, ko, hs = 0, as = 0, min = 5 }) => ({
  header: {
    status: { started: true, finished: false, utcTime: ko, liveTime: { short: min + "'" } },
    teams: [{ name: home, score: hs }, { name: away, score: as }],
  },
});

// Install a fetch stub for one tick case. s365: the 365Scores current-list
// payload (returned for any day; the code filters by Algiers day itself).
// s365Detail: single-game payload for 365scores.com/web/game/ (null = 500).
// bundle: FotMob day bundle; details: FotMob matchDetails payload.
function stubFetch({ s365, s365Detail = null, bundle = null, details = null }) {
  const count = { s365list: 0, s365detail: 0, fmBundle: 0, fmDetails: 0, espn: 0, tsdb: 0, other: 0 };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("365scores.com/web/games/current")) { count.s365list++; return jsonResp(s365); }
    if (u.includes("365scores.com/web/game/")) { count.s365detail++; return s365Detail ? jsonResp(s365Detail) : new Response("{}", { status: 500 }); }
    if (u.includes("fotmob.com/api/data/matches?date=")) { count.fmBundle++; return bundle ? jsonResp(bundle) : new Response("{}", { status: 500 }); }
    if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) { count.fmDetails++; return details ? jsonResp(details) : new Response("{}", { status: 500 }); }
    if (u.includes("site.api.espn.com")) { count.espn++; return jsonResp({ events: [] }); }
    if (u.includes("thesportsdb.com")) { count.tsdb++; return new Response("{}", { status: 429 }); }
    count.other++; return new Response("{}", { status: 404 });
  };
  return count;
}

// == A. srcFbKoEvent mapping ==
console.log("== A. srcFbKoEvent mapping ==");
{
  const L = { k: "alg" };
  const m = srcFbKoEvent(L, { id: "s365:4890799", home: "MC Alger", away: "USM Alger", st: "in", ko: Date.parse("2026-11-30T18:00:00.000Z") });
  check("mapper id kept", m?.id === "s365:4890799", JSON.stringify(m?.id));
  check("mapper date is KO ISO", m?.date === "2026-11-30T18:00:00.000Z", JSON.stringify(m?.date));
  check("mapper st kept", m?.st === "in", JSON.stringify(m?.st));
  check("mapper lgName is LG_EN", m?.lgName === "Algerian Ligue 1", JSON.stringify(m?.lgName));
  check("mapper home/away kept", m?.home + " v " + m?.away === "MC Alger v USM Alger");
  check("mapper null without teams", srcFbKoEvent(L, { id: "s365:1", ko: Date.now(), st: "pre", home: "", away: "USM Alger" }) === null);
  check("mapper null without ko", srcFbKoEvent(L, { id: "s365:1", st: "pre", home: "MC Alger", away: "USM Alger" }) === null);
}

// == B. koGatePass Algeria both-big (UNCHANGED by this PR) ==
console.log("== B. koGatePass Algeria both-big ==");
check("gate MCA-USMA passes", koGatePass({ home: "MC Alger", away: "USM Alger" }, "Algerian Ligue 1") === "");
check("gate CRB-JSK passes", koGatePass({ home: "CR Belouizdad", away: "JS Kabylie" }, "Algerian Ligue 1") === "");
check("gate MCA-Akbou blocked", koGatePass({ home: "MC Alger", away: "Olympique Akbou" }, "Algerian Ligue 1") === "algeria");
check("gate 0-big blocked", koGatePass({ home: "Olympique Akbou", away: "ASO Chlef" }, "Algerian Ligue 1") === "algeria");
check("gate lg key alg works", koGatePass({ home: "MC Alger", away: "USM Alger" }, "alg") === "");
check("isAlgBig7 MC Alger", isAlgBig7("MC Alger") === true);
check("isAlgBig7 Akbou false", isAlgBig7("Olympique Akbou") === false);

// == C. Arabic -> Latin bridge in srcFb365Base ==
console.log("== C. Arabic->Latin bridge (live 365Scores names) ==");
{
  // teamKey on a raw Arabic name keys to "" — the hazard this bridge exists for.
  check("teamKey Arabic keys empty (hazard)", teamKey("مولودية الجزائر").k === "");
  const parsed = srcFbParse365({ games: [
    s365Game({ id: 4890799, home: "اتحاد العاصمة", away: "مولودية الجزائر", ko: koISO(5), sg: 3, txt: "مباشر", gt: 5, hs: 0, as: 0 }),
    s365Game({ id: 4890800, home: "أولمبي أقبو", away: "شباب بلوزداد", ko: koISO(5), sg: 2, txt: "لم تبدأ" }),
    s365Game({ id: 4890801, home: "النادي الرياضي القسنطيني", away: "شبيبة القبائل", ko: koISO(5), sg: 2, txt: "لم تبدأ" }),
  ] });
  check("bridge USMA", parsed[0]?.home === "USM Alger", JSON.stringify(parsed[0]?.home));
  check("bridge MCA", parsed[0]?.away === "MC Alger", JSON.stringify(parsed[0]?.away));
  check("bridge Akbou", parsed[1]?.home === "Olympique Akbou", JSON.stringify(parsed[1]?.home));
  check("bridge CSC full Arabic name", parsed[2]?.home === "CS Constantine", JSON.stringify(parsed[2]?.home));
  check("bridge keeps lg alg", parsed.every((g) => g.lg === "alg"));
  check("bridged names pass the big-7 gate", isAlgBig7(parsed[0].home) && isAlgBig7(parsed[0].away));
  check("bridged small club still gated", isAlgBig7(parsed[1].home) === false);
  const unknown = srcFbParse365({ games: [s365Game({ id: 1, home: "نادي غير معروف", away: "مولودية الجزائر", ko: koISO(5) })] });
  check("unknown Arabic name passes through unchanged", unknown[0]?.home === "نادي غير معروف", JSON.stringify(unknown[0]?.home));
}

// == D. kickoffTick dry-run: big-big pre->in flip fires ==
console.log("== D. tick dry-run: MCA-USMA flip fires ==");
{
  subReset();
  const KO = koISO(5);
  const gid = "s365:4890799";
  const env = makeEnv({}, { [`ko:${utcYmd(KO)}:${gid}`]: "pre" });
  const count = stubFetch({
    s365: { games: [s365Game({ id: 4890799, home: "اتحاد العاصمة", away: "مولودية الجزائر", ko: KO, sg: 3, txt: "مباشر", gt: 5, hs: 0, as: 0 })] },
    bundle: fmBundle([fmMatch({ id: "5989001", home: "USM Alger", away: "MC Alger", ko: KO })]),
    details: fmDetails({ home: "USM Alger", away: "MC Alger", ko: KO, min: 5 }),
  });
  const out = await kickoffTick(env, true);
  globalThis.fetch = realFetch;
  const e = out.find((x) => x.id === gid);
  check("loop sees the Algeria fixture", !!e, JSON.stringify(out.map((x) => x.lg + ":" + x.id + ":" + (x.why || x.skip))));
  check("big-big KO fires in dry mode", e?.dry === true, JSON.stringify(e));
  check("fired entry lg is alg", e?.lg === "alg");
  check("fired message is a KO caption", typeof e?.message === "string" && e.message.includes("انطلاق"), JSON.stringify(e?.message));
  check("fired message names both clubs", e?.message.includes("مولودية الجزائر") && e?.message.includes("اتحاد العاصمة"), JSON.stringify(e?.message));
  check("no TheSportsDB fetch for Algeria", count.tsdb === 0, "tsdb=" + count.tsdb);
  check("365Scores leg was consulted", count.s365list >= 1, "s365list=" + count.s365list);
}

// == E. kickoffTick dry-run: one-big gated out ==
console.log("== E. tick dry-run: MCA-Akbou gated ==");
{
  subReset();
  const KO = koISO(5);
  const gid = "s365:4890800";
  const env = makeEnv({}, { [`ko:${utcYmd(KO)}:${gid}`]: "pre" });
  const count = stubFetch({
    s365: { games: [s365Game({ id: 4890800, home: "مولودية الجزائر", away: "أولمبي أقبو", ko: KO, sg: 3, txt: "مباشر", gt: 5, hs: 0, as: 0 })] },
    bundle: fmBundle([fmMatch({ id: "5989002", home: "MC Alger", away: "Olympique Akbou", ko: KO })]),
    details: fmDetails({ home: "MC Alger", away: "Olympique Akbou", ko: KO, min: 5 }),
  });
  const out = await kickoffTick(env, true);
  globalThis.fetch = realFetch;
  const e = out.find((x) => x.id === gid);
  check("one-big fixture reaches the loop", !!e, JSON.stringify(out.map((x) => x.lg + ":" + x.id + ":" + (x.why || x.skip))));
  check("one-big KO gated out as algeria", e?.skip === "algeria", JSON.stringify(e));
  check("no TheSportsDB fetch for Algeria", count.tsdb === 0, "tsdb=" + count.tsdb);
}

// == F. kickoffTick dry-run: pre-match fixture is SEEN ==
console.log("== F. tick dry-run: pre-match fixture seen ==");
{
  subReset();
  const KO = new Date(NOW + 2 * 60000).toISOString();
  const gid = "s365:4890801";
  const env = makeEnv({});
  const count = stubFetch({
    s365: { games: [s365Game({ id: 4890801, home: "شباب بلوزداد", away: "شبيبة القبائل", ko: KO, sg: 2, txt: "لم تبدأ" })] },
    bundle: fmBundle([fmMatch({ id: "5989003", home: "CR Belouizdad", away: "JS Kabylie", ko: KO, started: false })]),
    details: null,
  });
  const out = await kickoffTick(env, true);
  globalThis.fetch = realFetch;
  const e = out.find((x) => x.id === gid);
  check("pre-match fixture seen by the loop", !!e, JSON.stringify(out.map((x) => x.lg + ":" + x.id + ":" + (x.why || x.skip))));
  check("pre-match fixture waits (skip pre)", e?.skip === "pre", JSON.stringify(e));
  check("no TheSportsDB fetch for Algeria", count.tsdb === 0, "tsdb=" + count.tsdb);
}

// == G. live game with a goal reaches the loop with its scorer ==
console.log("== G. live 1-0 game: scorer + loop sees it live ==");
{
  subReset();
  const KO = koISO(25);
  const gid = "s365:4890802";
  const game = s365Game({ id: 4890802, home: "مولودية الجزائر", away: "اتحاد العاصمة", ko: KO, sg: 3, txt: "مباشر", gt: 25, hs: 1, as: 0, hid: 101, aid: 102 });
  const detail = { game: { ...game, events: [{ eventType: { id: 1 }, subTypeId: 1, competitorId: 101, playerId: 555, gameTime: 23 }], members: [{ id: 555, name: "سليم بوشامة" }] } };
  const env = makeEnv({}, { [`ko:${utcYmd(KO)}:${gid}`]: "pre" });
  const count = stubFetch({
    s365: { games: [game] },
    s365Detail: detail,
    bundle: fmBundle([fmMatch({ id: "5989004", home: "MC Alger", away: "USM Alger", ko: KO })]),
    details: fmDetails({ home: "MC Alger", away: "USM Alger", ko: KO, hs: 1, as: 0, min: 25 }),
  });
  const day = await srcFootballAlgDay(env, new Date(Date.parse(KO) + 3600000).toISOString().slice(0, 10).replace(/-/g, ""));
  const g = day.games.find((x) => x.id === gid);
  check("365 leg returns the live game", !!g && g.st === "in", JSON.stringify(g));
  check("goal scorer attached via members[]", g?.scorers?.length === 1 && g.scorers[0].name === "سليم بوشامة" && g.scorers[0].min === 23, JSON.stringify(g?.scorers));
  check("scorer team is the Latin home name", g?.scorers?.[0]?.team === "MC Alger", JSON.stringify(g?.scorers));
  const out = await kickoffTick(env, true);
  globalThis.fetch = realFetch;
  const e = out.find((x) => x.id === gid);
  check("live game with a goal reaches the loop", !!e, JSON.stringify(out.map((x) => x.lg + ":" + x.id + ":" + (x.why || x.skip))));
  check("live game fires in dry mode", e?.dry === true, JSON.stringify(e));
  check("no TheSportsDB fetch for Algeria", count.tsdb === 0, "tsdb=" + count.tsdb);
}

// == H. source-level wiring assertions ==
// 2026-12-06 (FIX 1 PR A, burst lanes): the tsdb loop no longer CALLS srcFootballAlgDay —
// the PREFIX (before the ESPN burst) fetches Algeria with details budget 0 and the loop
// consumes the stored results. The call-site count stays 3 (dispatcher + prefix x2 days);
// the check names below track the prefix-first structure.
console.log("== H. source-level wiring ==");
{
  const src = readFileSync("./worker.js", "utf8");
  check("kickoffTick has the tsdb loop", src.includes('ESPN_LG.filter((x) => x.src === "tsdb")'));
  check("prefix fetches Algeria with details 0", src.includes("srcFootballAlgDay(env, dz, { details: 0 })"));
  check("tsdb loop consumes the prefix results", src.includes("srcAlg.get(dz)"));
  check("tsdb loop uses srcFbKoEvent", src.includes("srcFbKoEvent(L, g)"));
  check("latent comment is gone", !src.includes('latent — Algeria is src:"tsdb" today, unreachable'));
  check("reachable comment present", src.includes("REACHABLE now — kickoffTick feeds Algeria fixtures from the 365Scores leg"));
  check("Arabic bridge present", src.includes("SRCFB_ALG_AR"));
  check("srcFbKoEvent exported", src.includes("export { srcFootballAlgDay, srcFbKoEvent,"));
  // (the definition takes `ymd`, so `env, d` matches only the three call sites)
  const calls = (src.match(/srcFootballAlgDay\(env, d/g) || []).length;
  check("srcFootballAlgDay called from exactly three sites (dispatcher + KO prefix x2 days)", calls === 3, "calls=" + calls);
}

// == I. KO-only: the change adds no lineup path ==
console.log("== I. KO-only scope ==");
{
  const src = readFileSync("./worker.js", "utf8");
  const lu = src.slice(src.indexOf("async function lineupRun"), src.indexOf("async function lineupRun") + 200);
  check("lineupRun does not reference the 365Scores leg", !src.slice(src.indexOf("async function lineupRun")).split("async function mustCoverTick")[0].includes("srcFootballAlgDay"));
  check("no new lineup posts: branch lives only in kickoffTick", (src.match(/for \(const L of ESPN_LG\.filter\(\(x\) => x\.src === "tsdb"\)\)/g) || []).length === 1);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
