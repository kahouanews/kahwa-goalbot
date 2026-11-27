// test-fwave-misc-2026-11-27.mjs — F-wave misc findings (Infinall Opus chunk 1,
// P1-H, P1-K, P2-M, P2-N, P2-O, P2-Q, P2-S, P2-T) against goalbot main 28d2402c.
//
// Per-finding verdicts (verified live vs main before fixing):
//  P1-H  CONFIRMED — goalScorerRewrite had no inverse (actor OG, verified
//        normal goal) branch; fall-through never set card.goal.own; no-name
//        verified OG kept the actor's wording.
//  P1-K  PARTLY REFUTED, real loss confirmed — the placeholder-survival
//        mechanism is NOT reproducible (resolveNames step 3 transliterates
//        every unresolved name; probed: budget 0 + 7 unknown names -> zero
//        placeholders, guard passes), the rewrite (4240) runs BEFORE resolve
//        (4426), and the dedupe claims ARE released on guard_block — but the
//        HIGH-WATER MARK advanced past a guard_blocked item (only
//        quota_skip/budget held it), so the event was never re-fetched and
//        was lost. Fix: hold-and-retry (guard_block holds the mark).
//  P2-M  CONFIRMED — fmFindMatch pushed the same id from both day bundles.
//  P2-N  CONFIRMED — parseScore slice(1) when neither separator is present.
//  P2-O  CONFIRMED — scorersBlock eval() on feed minute strings.
//  P2-Q  CONFIRMED as a latent defect — only ht/ft kinds call fmStatsFrom
//        today, but any live second-half read got FirstHalf. Fix is clock-
//        gated and keeps FirstHalf for kind "ht" (verifyFtStats requires it).
//  P2-S  CONFIRMED — env_kickoff=true with a comment saying "off". Value
//        matches every other statement (GOALS_ONLY comment, volume rules,
//        Saudi KO automation, live kickoffTick); the comment was stale.
//  P2-T  CONFIRMED — guardFlush re-queue dropped lines past 50 uncounted
//        (reachable: GUARD_BUF can hold 51 lines once the overflow marker
//        is pushed, so a failing flush drops exactly 1).
//
// Run: node test-fwave-misc-2026-11-27.mjs   (exit 1 on any FAIL)
import { readFileSync } from "node:fs";
import {
  goalScorerRewrite, goalInfo, toArabic, pl, tr, parseScore, scorersBlock,
  fmStatsFrom, fmFindMatch, guardText, resolveCheap, cxSetBudget, bufferPost,
} from "./worker.js";
const childMod = await import("./worker.js?child=1"); // separate module instance = separate GUARD_BUF
const childGuardLog = childMod.guardLog, childGuardFlush = childMod.guardFlush;
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 200)));
  cond ? pass++ : fail++;
};

console.log("== P1-H: goalScorerRewrite inverse OG direction ==");
// H1. Actor OG, verified NORMAL goal by the same player: caption must be
// re-rendered as a normal goal and card.goal.own must be false.
{
  const raw = "Lucas Vázquez 65' — Own goal, for Barcelona. Real Madrid 0–1 Barcelona. La Liga";
  const ar = toArabic(raw, "test");
  const card = { goal: { min: "65", player: pl("Lucas Vázquez"), team: "برشلونة", teamEn: "Barcelona", side: "right", own: true }, sub: `هدف عكسي — ${pl("Lucas Vázquez")} لصالح برشلونة في الدقيقة 65` };
  const out = goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Lucas Vázquez", false);
  const first = out.split("\n")[0];
  check("H1-inverse-first-line", first === `⚽ هدف! ${pl("Lucas Vázquez", "Barcelona")} يسجل لـبرشلونة في الدقيقة 65`, first);
  check("H1-inverse-card-own-false", card.goal.own === false, JSON.stringify(card.goal));
  check("H1-inverse-card-player", card.goal.player === pl("Lucas Vázquez", "Barcelona"), JSON.stringify(card.goal));
  check("H1-inverse-card-sub", card.sub === `${pl("Lucas Vázquez", "Barcelona")} (برشلونة) في الدقيقة 65`, card.sub);
  check("H1-inverse-no-og-marker", !out.includes("هدف عكسي"), first);
}
// H2. Inverse, nameless (Amputee) OG line: re-rendered as a normal goal with
// the verified scorer's name.
{
  const raw = "GOAL! 14' — Own goal, for Turkey. Turkey 0–0 Ghana. Amputee World Cup";
  const ar = toArabic(raw, "test");
  const card = { goal: { min: "14", player: "هدف عكسي", team: tr("Turkey"), teamEn: "Turkey", side: "left", own: true }, sub: `هدف عكسي لصالح ${tr("Turkey")} في الدقيقة 14` };
  const out = goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Lamine Yamal", false);
  const first = out.split("\n")[0];
  check("H2-inverse-nameless-first-line", first === `⚽ هدف! ${pl("Lamine Yamal", "Turkey")} يسجل لـ${tr("Turkey")} في الدقيقة 14`, first);
  check("H2-inverse-nameless-card-own-false", card.goal.own === false, JSON.stringify(card.goal));
}
// H3. Handled direction, first line does NOT match the OG regex: the caption
// cannot be re-rendered, but the card must still carry the verified OG-ness.
{
  const raw = "Lorenzo Pirola 31' — Goal for Olympiacos. Olympiacos 1–0 AC Milan. UEFA Europa League";
  const ar = "⚽ هدف لـأولمبياكوس! سجل بييرولا\n\n🔸 أولمبياكوس: 1\n🔸 ميلان: 0";
  const card = { goal: { min: "31", player: pl("Lorenzo Pirola", "Olympiacos"), team: "أولمبياكوس", teamEn: "Olympiacos", side: "left", own: false }, sub: `${pl("Lorenzo Pirola", "Olympiacos")} (أولمبياكوس) في الدقيقة 31` };
  const out = goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Mike Maignan", true);
  check("H3-fallthrough-card-own-true", card.goal.own === true, JSON.stringify(card.goal));
  check("H3-fallthrough-caption-unchanged", out === ar, out.split("\n")[0]);
}
// H4. Verified OG with NO player name: caption cannot be re-rendered, but the
// card must still carry the verified OG-ness (both the no-mscorer and the
// no-gt.p shapes).
{
  const raw = "Lorenzo Pirola 31' — Goal for Olympiacos. Olympiacos 1–0 AC Milan. UEFA Europa League";
  const ar = toArabic(raw, "test");
  const card1 = { goal: { min: "31", player: pl("Lorenzo Pirola", "Olympiacos"), team: "أولمبياكوس", teamEn: "Olympiacos", side: "left", own: false }, sub: "x" };
  const out1 = goalScorerRewrite(ar, card1, goalInfo(raw.split("\n")[0]), "", true);
  check("H4-no-mscorer-card-own-true", card1.goal.own === true, JSON.stringify(card1.goal));
  check("H4-no-mscorer-caption-unchanged", out1 === ar, out1.split("\n")[0]);
  const card2 = { goal: { min: "31", player: "x", team: "أولمبياكوس", teamEn: "Olympiacos", side: "left", own: false }, sub: "x" };
  const out2 = goalScorerRewrite(ar, card2, { min: "31", p: "", team: "Olympiacos", og: false }, "Mike Maignan", true);
  check("H4-no-gt-p-card-own-true", card2.goal.own === true, JSON.stringify(card2.goal));
  check("H4-no-gt-p-caption-unchanged", out2 === ar, out2.split("\n")[0]);
}
// H5. Regressions (E2 cases 11/12): name-only swap keeps own=false; agreed
// name + OG-ness is byte-identical with the card untouched.
{
  const raw = "Diogo Silva 49' — Goal for Olympiacos. Olympiacos 2–0 AC Milan. UEFA Europa League";
  const ar = toArabic(raw, "test");
  const card = { goal: { min: "49", player: pl("Diogo Silva", "Olympiacos"), team: "أولمبياكوس", teamEn: "Olympiacos", side: "left", own: false }, sub: `${pl("Diogo Silva", "Olympiacos")} (أولمبياكوس) في الدقيقة 49` };
  goalScorerRewrite(ar, card, goalInfo(raw.split("\n")[0]), "Jota Silva", false);
  check("H5-name-swap-own-stays-false", card.goal.own === false, JSON.stringify(card.goal));
  const raw2 = "Lucas Vázquez 65' — Own goal, for Barcelona. Real Madrid 0–1 Barcelona. La Liga";
  const ar2 = toArabic(raw2, "test");
  const card2 = { goal: { min: "65", player: pl("Lucas Vázquez"), team: "برشلونة", teamEn: "Barcelona", side: "right", own: true }, sub: `هدف عكسي — ${pl("Lucas Vázquez")} لصالح برشلونة في الدقيقة 65` };
  const before2 = JSON.stringify(card2);
  const out2 = goalScorerRewrite(ar2, card2, goalInfo(raw2.split("\n")[0]), "Lucas Vázquez", true);
  check("H5-agreed-unchanged", out2 === ar2 && JSON.stringify(card2) === before2, out2.split("\n")[0]);
}

console.log("== P1-K: guard_block must hold-and-retry, not block-and-lose ==");
// K1. The Opus budget mechanism does NOT survive resolveCheap: step 3
// transliterates every unresolved name, so no placeholder ever reaches the
// guard even with the budget exhausted (locks in the refutation).
{
  cxSetBudget(0);
  const names = ["Zzqxjk Wobbleton", "Qwerty Asdfgh", "Xyzzy Plugh", "Fnord Blorp", "Quux Corge", "Grault Garply", "Waldo Fred"];
  const txt = "⚽ هدف! " + names.map((n) => `{{P:${n}@@Real Madrid}}`).join(" ") + "\n\n🔸 ريال مدريد: 1";
  const out = await resolveCheap(txt, null);
  check("K1-budget-0-no-placeholder-left", !/\{\{[TP]:/.test(out), out.slice(0, 120));
  check("K1-budget-0-guard-passes", guardText(out).block === false, JSON.stringify(guardText(out).issues));
  cxSetBudget(5);
}
// K2. The fix: run__0 holds the high-water mark on guard_block (same as
// quota_skip/budget), so the next tick re-fetches and retries the event.
check("K2-guard-block-holds-hwm",
  src.includes('if (okb === "quota_skip" || okb === "budget" || okb === "guard_block") blockedAny = true;'),
  "run__0 still advances the HWM past a guard_blocked item");
// K3. Ordering that makes the hold safe: the guard runs BEFORE any dedupe
// claim is taken, so a held item retries clean (bufferPost returns
// guard_block with zero STATE writes).
{
  const puts = [];
  const env = { STATE: { get: async () => null, put: async (k, v) => { puts.push(k); }, putBatched: async () => {} } };
  const via = await bufferPost(env, "⚽ هدف! {{P:Foo Bar@@Real Madrid}} يسجل لـريال مدريد في الدقيقة 10", "");
  check("K3-guard-block-before-claim", via === "guard_block" && puts.length === 0, `${via} puts=${puts.length}`);
}

console.log("== P2-M: fmFindMatch dedupes prefix candidates across day bundles ==");
// Same stubbed bundle for both dates; Newcastle (actor) vs Newcastle United
// (FotMob) matches by prefix ONLY, so the id is pushed once per bundle.
{
  const store = new Map();
  const env = { STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } } };
  const bundle = { leagues: [
    { id: 1, name: "Premier League", ccode: "ENG", matches: [
      { id: 777001, home: { id: 11, name: "Newcastle United" }, away: { id: 12, name: "Brentford" }, status: { started: true, finished: false } },
      { id: 777002, home: { id: 13, name: "Arsenal" }, away: { id: 14, name: "Chelsea" }, status: { started: true, finished: false } },
    ] },
  ] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => bundle };
    throw new Error("unexpected fetch: " + url);
  };
  check("M1-prefix-dup-across-bundles", (await fmFindMatch(env, { home: "Newcastle", away: "Brentford" }, "")) === 777001,
    String(await fmFindMatch(env, { home: "Newcastle", away: "Brentford" }, "")));
  check("M2-exact-still-returns", (await fmFindMatch(env, { home: "Arsenal", away: "Chelsea" }, "")) === 777002);
  check("M3-no-match-still-null", (await fmFindMatch(env, { home: "Liverpool", away: "Everton" }, "")) === null);
  globalThis.fetch = realFetch;
}

console.log("== P2-N: parseScore with no separator ==");
{
  const s = parseScore("Barcelona 2–0 Real Madrid. La Liga");
  check("N1-home-not-truncated", !!s && s.home === "Barcelona", s ? s.home : "null");
  check("N1-away-and-league", !!s && s.away === "Real Madrid" && s.league === "La Liga", JSON.stringify(s));
  const s2 = parseScore("⚽ KICKOFF — Real Madrid 0–0 Barcelona. La Liga");
  check("N2-dash-format-unchanged", !!s2 && s2.home === "Real Madrid" && s2.away === "Barcelona", JSON.stringify(s2));
}

console.log("== P2-O: scorersBlock sorts without eval ==");
{
  const texts = [
    "Other Player 90+' — Goal for Real Madrid. Real Madrid 2–0 Barcelona. La Liga",
    "First Player 45' — Goal for Real Madrid. Real Madrid 2–0 Barcelona. La Liga",
  ];
  const sc = { home: "Real Madrid", away: "Barcelona", hs: "2", as: "0" };
  let blk = null, threw = "";
  try { blk = scorersBlock(texts, sc, []); } catch (e) { threw = String(e && e.message || e); }
  check("O1-90-plus-does-not-throw", threw === "", threw);
  check("O1-block-has-both-minutes", !!blk && blk.includes("45'") && blk.includes("90+'"), String(blk).slice(0, 160));
  check("O1-sorted-ascending", !!blk && blk.indexOf("45'") < blk.indexOf("90+'"), String(blk).slice(0, 160));
}

console.log("== P2-Q: fmStatsFrom live second-half reads All ==");
{
  const per = (poss, shots, ot, corners, passes, passPct) => ({ stats: [{ stats: [
    { key: "BallPossesion", stats: [poss, 100 - poss] },
    { key: "total_shots", stats: [shots, 5] },
    { key: "ShotsOnTarget", stats: [ot, 2] },
    { key: "corners", stats: [corners, 3] },
    { key: "accurate_passes", rawStats: [{ value: passPct * 5, total: 500 }, { value: 400, total: 500 }] },
    { key: "passes", stats: [passes, 480] },
  ] }] });
  const det = {
    header: { status: { finished: false, liveTime: { short: "78'" } } },
    content: { stats: { Periods: { FirstHalf: per(40, 6, 2, 4, 250, 90), All: per(55, 14, 6, 9, 520, 90) } } },
  };
  const live = fmStatsFrom(det, "live");
  check("Q1-live-78-uses-All", !!live && live._period === "All" && live.home.poss === "55" && live.home.shots === "14", JSON.stringify(live));
  const ht = fmStatsFrom(det, "ht");
  check("Q2-ht-keeps-FirstHalf", !!ht && ht._period === "FirstHalf" && ht.home.poss === "40", JSON.stringify(ht));
  const ftDet = { header: { status: { finished: true, liveTime: { short: "FT" } } }, content: { stats: { Periods: { FirstHalf: per(40, 6, 2, 4, 250, 90), All: per(55, 14, 6, 9, 520, 90) } } } };
  const ft = fmStatsFrom(ftDet, "ft");
  check("Q3-ft-uses-All", !!ft && ft._period === "All" && ft.home.poss === "55", JSON.stringify(ft));
}

console.log("== P2-S: env_kickoff value and comment agree ==");
{
  const m = src.match(/const env_kickoff = (true|false); \/\/ (.*)/);
  check("S1-value-is-true", !!m && m[1] === "true", m ? m[0] : "line not found");
  check("S1-comment-says-on-not-off", !!m && !/\boff\b/i.test(m[2]), m ? m[2] : ""); // word-boundary: "kickoffs" itself contains "off"
  const ko = toArabic("⚽ KICKOFF — Real Madrid 0–0 Barcelona. La Liga", "test");
  check("S2-kickoff-renders", typeof ko === "string" && ko.startsWith("🔔 انطلاق المباراة"), String(ko).slice(0, 80));
}

console.log("== P2-T: guardFlush counts lines dropped past the 50-row cap ==");
{
  // 55 log lines -> GUARD_BUF holds 51 entries (50 lines + overflow marker),
  // GUARD_OVERFLOW_N = 5. A flush whose KV get throws re-queues 50 and must
  // count the 1 dropped line (N -> 6); a good flush then carries the marker.
  for (let i = 0; i < 55; i++) await childGuardLog({}, "t2_overflow_probe", "line " + i, ["t"]);
  const failEnv = { STATE: { get: async () => { throw new Error("kv down"); }, putBatched: async () => {} } };
  await childGuardFlush(failEnv);
  const captured = [];
  const goodEnv = { STATE: { get: async () => "[]", putBatched: async (_k, v) => { captured.push(JSON.parse(v)); } } };
  await childGuardFlush(goodEnv);
  const flat = captured.flat();
  const marker = flat.find((l) => l && l.what === "guard_overflow");
  check("T1-overflow-counted", !!marker && /6 oldest line\(s\) dropped/.test(marker.text), marker ? marker.text : "no marker in " + flat.length + " lines");
  check("T1-batch-preserved-50-lines", flat.length === 50 && !!marker, "lines=" + flat.length);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
