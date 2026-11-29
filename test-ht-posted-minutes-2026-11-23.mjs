// Radical fixes for the 23 Nov sports audit leftovers (items 1, 2, 4) —
// plus the item-3 prevention re-verified by test-sports-audit-2026-11-23.
//
// Item 1 — HT post minute reuse: the HT post read minutes from the FEED
// (FotMob matchDetails at HT time) instead of the minutes the bot itself
// already posted. Atalanta–Inter 22 Nov: FotMob said Esposito's 2nd was
// 33' at HT time, but the page had already posted it at 32' — so the HT
// post showed 33'. Root cause: the mustCover HT branch (and FT branch,
// and the feed path's scorersBlock) built the scorers list straight from
// feed data and never consulted what was posted. Fix: postedGoalMinutes
// reads the bot's own per-match index (mcgoalidx:<fmId>) back from STATE
// and the HT/FT composers (fmScorersFrom, scorersBlock, espnScorersFallback,
// fotmobScorersByTeams) override feed minutes with posted minutes. The
// lookup is EXACT first (initial+surname), with a same-team surname fallback
// (audit E3, 27 Nov 2026): a surname-only rendering ("Esposito" ->
// "eesposito") now JOINS the full-name marker ("fesposito") within ±2' —
// the old deliberate exactness let the FT silently diverge from the posted
// minute (Gouiri 29'/28'). Unnamed scorers never match either.
// Item 2 — typo guard (goalbot side): hasArabicTypo inside guardText — a
// denied token blocks the post (guard_block + guard:log) instead of
// publishing a typo. The worker side lives in checkArabicTypos.
// Item 4 — the duplicate "Brazilian Serie A" key in leagueAr is removed
// (the second copy in the LG_EN-forms block); the mapping is unchanged.
// Run: node test-ht-posted-minutes-2026-11-23.mjs
import { fmScorersFrom, scorersBlock, postedGoalMinutes, mcGoalIdxAppend, guardText, leagueAr, mustCoverTick, mcGoalKey, goalEvKey } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix, limit }) => ({ keys: [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)).slice(0, limit || 1000).map((name) => ({ name })) }),
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ...vars, STATE, _store: store };
}

// ---------- (a) postedGoalMinutes: index entries -> minutes ----------
// KV LIST FIX (2026-11-26): goals are seeded via mcGoalIdxAppend (the
// per-match index), not via raw mcgoal: markers — the raw.list()
// enumeration is gone.
{
  const env = makeEnv();
  await mcGoalIdxAppend(env, "mcgoal:5749751:32:inter:fesposito", 86400);
  await mcGoalIdxAppend(env, "mcgoal:5749751:35:atalanta:eelmas", 86400);
  await mcGoalIdxAppend(env, "mcgoal:5749751:16:inter:fesposito", 86400);
  await env.STATE.put("mcft:5749751", "1"); // not a goal marker — must be ignored
  await env.STATE.put("ev:ft:fm5749751", "1"); // not a goal marker — must be ignored
  const pm = await postedGoalMinutes(env, "5749751");
  check("postedGoalMinutes parses the index entries", pm.size === 2, JSON.stringify([...pm]));
  check("postedGoalMinutes keeps a brace as a list (16' + 32')", [...(pm.get("inter:fesposito") || [])].sort().join(",") === "16,32", JSON.stringify(pm.get("inter:fesposito")));
  check("postedGoalMinutes maps atalanta:eelmas -> [35]", JSON.stringify(pm.get("atalanta:eelmas")) === JSON.stringify(["35"]), JSON.stringify(pm.get("atalanta:eelmas")));
  check("postedGoalMinutes ignores mcft:/ev: keys", !pm.has("mcft:5749751") && ![...pm.keys()].some((k) => k.includes("ev:")), JSON.stringify([...pm.keys()]));
  const empty = await postedGoalMinutes(makeEnv(), "5749751");
  check("postedGoalMinutes is empty with no index", empty.size === 0, JSON.stringify([...empty]));
  const noList = await postedGoalMinutes({ STATE: { get: async () => null, put: async () => {} } }, "5749751");
  check("postedGoalMinutes fails open when STATE has no list()", noList.size === 0, JSON.stringify([...noList]));
}

// ---------- (b) fmScorersFrom: posted minutes beat feed minutes ----------
// Canned HT snapshot: FotMob still says Esposito's 2nd was 33' (stale).
const detHT = { content: { matchFacts: { events: { events: [
  { type: "Goal", time: 16, timeStr: 16, player: { name: "Francesco Pio Esposito" }, isHome: false, overloadTime: 16 },
  { type: "Goal", time: 33, timeStr: 33, player: { name: "Francesco Pio Esposito" }, isHome: false, overloadTime: 33 },
  { type: "Goal", time: 35, timeStr: 35, player: { name: "Eljif Elmas" }, isHome: true, overloadTime: 35 },
] } } } };
const scHT = { home: "Atalanta", away: "Inter", hs: 1, as: 2 };
{
  const fbFeed = fmScorersFrom(detHT, scHT);
  check("without the override the HT block shows the stale 33'", fbFeed && fbFeed.blk.includes("33'"), String(fbFeed && fbFeed.blk));
  const pm = new Map([["inter:fesposito", ["32", "16"]], ["atalanta:eelmas", ["35"]]]);
  const fbPosted = fmScorersFrom(detHT, scHT, pm);
  check("with the override the HT block shows the posted 32'", fbPosted && fbPosted.blk.includes("32'") && !fbPosted.blk.includes("33'"), String(fbPosted && fbPosted.blk));
  check("with the override the brace's first goal keeps its own 16'", fbPosted && fbPosted.blk.includes("16'"), String(fbPosted && fbPosted.blk));
  check("with the override the other minutes are untouched (35')", fbPosted && fbPosted.blk.includes("35'"), String(fbPosted && fbPosted.blk));
  // Stoppage time keeps its form: feed 90+2' + posted 90+1' -> "90+1'", never "91'".
  const detStop = { content: { matchFacts: { events: { events: [
    { type: "Goal", time: 90, timeStr: "90 + 2", player: { name: "Franck Kessié" }, isHome: true, overloadTime: 90 },
  ] } } } };
  const fbStop = fmScorersFrom(detStop, { home: "Atalanta", away: "Inter", hs: 1, as: 0 }, new Map([["atalanta:fkessie", ["90+1"]]]));
  check("stoppage override keeps the 90+1' form", fbStop && fbStop.blk.includes("90+1'") && !fbStop.blk.includes("91'"), String(fbStop && fbStop.blk));
  // No posted minute within ±2' -> feed minute kept (fail open).
  const fbFar = fmScorersFrom(detHT, scHT, new Map([["inter:fesposito", ["45"]]]));
  check("a far posted minute does not override (33' kept)", fbFar && fbFar.blk.includes("33'"), String(fbFar && fbFar.blk));
  const fbEmpty = fmScorersFrom(detHT, scHT, new Map());
  check("an empty posted map changes nothing", fbEmpty && fbEmpty.blk.includes("33'"), String(fbEmpty && fbEmpty.blk));
  // Audit E3 (27 Nov 2026): a surname-only lookup now JOINS the full-name
  // marker on the same team within ±2' — the 33' feed minute takes the
  // posted 32', like the full-name rendering above.
  const detShort = { content: { matchFacts: { events: { events: [
    { type: "Goal", time: 33, timeStr: 33, player: { name: "Esposito" }, isHome: false, overloadTime: 33 },
  ] } } } };
  const fbShort = fmScorersFrom(detShort, { home: "Atalanta", away: "Inter", hs: 0, as: 1 }, pm);
  check("surname-only name joins the full-name posting (33'->32')", fbShort && fbShort.blk.includes("32'") && !fbShort.blk.includes("33'"), String(fbShort && fbShort.blk));
}

// ---------- (c) scorersBlock: same override on the feed path ----------
{
  const texts = [
    "GOAL! 16' — Francesco Pio Esposito scores for Inter. Atalanta 0–1 Inter. Italian Serie A",
    "GOAL! 33' — Francesco Pio Esposito scores for Inter. Atalanta 0–2 Inter. Italian Serie A",
    "GOAL! 35' — Eljif Elmas scores for Atalanta. Atalanta 1–2 Inter. Italian Serie A",
  ];
  const sc = { home: "Atalanta", away: "Inter", hs: 1, as: 2 };
  const blkFeed = scorersBlock(texts, sc);
  check("scorersBlock without the override shows 33'", blkFeed.includes("33'"), blkFeed);
  const pm = new Map([["inter:fesposito", ["32"]]]);
  const blkPosted = scorersBlock(texts, sc, pm);
  check("scorersBlock with the override shows 32'", blkPosted.includes("32'") && !blkPosted.includes("33'"), blkPosted);
}

// ---------- (d) mustCoverTick HT dry-run: the branch fires with the override wired ----------
// Live HT bundle (started, ongoing, not finished) + matchDetails at HT.
const FM_ID = "5749751";
const KO_MS = Date.now() - 50 * 60 * 1000; // KO 50 min ago — HT now
const KO_ISO = new Date(KO_MS).toISOString();
const KO_YMD = KO_ISO.slice(0, 10).replace(/-/g, "");
const bundleLive = (dateYmd) => dateYmd === KO_YMD
  ? { leagues: [{ name: "Serie A", ccode: "ITA", matches: [{ id: +FM_ID, status: { started: true, finished: false, ongoing: true, utcTime: KO_ISO }, home: { name: "Atalanta" }, away: { name: "Inter" } }] }] }
  : { leagues: [] };
const detLive = () => ({
  header: { status: { started: true, finished: false, ongoing: true, liveTime: { short: "HT" } }, teams: [{ name: "Atalanta", score: 1 }, { name: "Inter", score: 2 }] },
  general: { matchTimeUTCDate: KO_ISO },
  content: { matchFacts: { events: { events: [
    { type: "Goal", time: 16, timeStr: 16, overloadTime: 16, player: { name: "Francesco Pio Esposito" }, isHome: false, homeScore: 0, awayScore: 0 },
    { type: "Goal", time: 32, timeStr: 32, overloadTime: 32, player: { name: "Francesco Pio Esposito" }, isHome: false, homeScore: 0, awayScore: 1 },
    { type: "Goal", time: 35, timeStr: 35, overloadTime: 35, player: { name: "Eljif Elmas" }, isHome: true, homeScore: 0, awayScore: 2 },
  ] } } },
});
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/api/data/matches?date=")) return { ok: true, json: async () => bundleLive(u.split("date=")[1]) };
  if (u.includes("/api/data/matchDetails?matchId=")) return { ok: true, json: async () => detLive() };
  return { ok: false, json: async () => null };
};
try {
  const env = makeEnv();
  // All three first-half goals already posted (markers seeded) — the goal
  // loop must post nothing; only the HT fires.
  const evs = [
    { timeStr: 16, time: 16, overloadTime: 16, player: { name: "Francesco Pio Esposito" }, isHome: false, homeScore: 0, awayScore: 0 },
    { timeStr: 32, time: 32, overloadTime: 32, player: { name: "Francesco Pio Esposito" }, isHome: false, homeScore: 0, awayScore: 1 },
    { timeStr: 35, time: 35, overloadTime: 35, player: { name: "Eljif Elmas" }, isHome: true, homeScore: 0, awayScore: 2 },
  ];
  for (let i = 0; i < evs.length; i++) await env.STATE.put(mcGoalKey(FM_ID, evs[i], "Atalanta", "Inter", i), "1");
  // Production state at HT (2026-11-29 audit Pass A, E2/E6): the score keys
  // for the three first-half goals (16' 0-1, 32' 0-2, 35' 1-2), so the HT
  // gate releases instead of holding up to 8 min.
  await env.STATE.put(goalEvKey(FM_ID, "0-1"), "feed:16");
  await env.STATE.put(goalEvKey(FM_ID, "0-2"), "feed:32");
  await env.STATE.put(goalEvKey(FM_ID, "1-2"), "feed:35");
  const out = await mustCoverTick(env, true);
  const ht = out.filter((o) => o.kind === "ht");
  check("HT dry-run: exactly one HT entry", ht.length === 1, JSON.stringify(out));
  check("HT dry-run: HT posts (posted:true)", ht.length === 1 && ht[0].posted === true, JSON.stringify(ht));
  check("HT dry-run: no goal re-posts (all pre-posted)", out.filter((o) => o.kind === "goal").length === 0, JSON.stringify(out));
} finally {
  globalThis.fetch = realFetch;
}

// ---------- (e) guardText typo guard (item 2, goalbot side) ----------
{
  const g1 = guardText("خسر مانشستر يونايتد أمام منافسهق في المباراة.");
  check("guardText blocks منافسهق", g1.block && g1.issues.some((i) => i.startsWith("arabic-typo")), JSON.stringify(g1.issues));
  const g2 = guardText("قال قايد الفريق إن المباراة كانت صعبة.");
  check("guardText blocks قايد", g2.block && g2.issues.some((i) => i.startsWith("arabic-typo")), JSON.stringify(g2.issues));
  const g3 = guardText("انتهت العباراة بالتعادل.");
  check("guardText blocks العباراة as text", g3.block && g3.issues.some((i) => i.startsWith("arabic-typo")), JSON.stringify(g3.issues));
  const g4 = guardText("قال القايد إن منافسهق كان قويا.");
  check("guardText blocks prefixed forms (القايد، ومنافسهق)", g4.block && g4.issues.some((i) => i.startsWith("arabic-typo")), JSON.stringify(g4.issues));
  const g5 = guardText("سجل مبروووك هدفا جميلا في المباراة.");
  check("guardText blocks triple-letter elongation (مبروووك)", g5.block && g5.issues.some((i) => i.startsWith("arabic-typo")), JSON.stringify(g5.issues));
  const ok1 = guardText("فاز ليفربول على منافسه بأربعة أهداف، وقال قائد الفريق إن القهوة كانت حاضرة.");
  check("guardText passes clean text (منافسه/قائد/القهوة)", !ok1.block, JSON.stringify(ok1.issues));
  const ok2 = guardText("نهاية المباراة بالتعادل بين الفريقين.");
  check("guardText passes المباراة (no العباراة false positive)", !ok2.block, JSON.stringify(ok2.issues));
  const ok3 = guardText("سجل هدفا شاهقا من مسافة بعيدة في الممر الأيمن.");
  check("guardText passes شاهق (4 letters) and الممر (double letter)", !ok3.block, JSON.stringify(ok3.issues));
}

// ---------- (f) leagueAr duplicate key removed (item 4) ----------
{
  check("leagueAr Brazilian Serie A still maps", leagueAr("Brazilian Serie A") === "الدوري البرازيلي", String(leagueAr("Brazilian Serie A")));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
