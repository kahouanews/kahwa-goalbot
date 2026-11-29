// test-goalbot-fixes-2026-11-21.mjs — Task B goalbot fixes (Sat 21 Nov 2026).
// G1 mcGoalKey romanisation + "?" collapse (code-trace class 11)
// G2 claimMinKeys ±1 drops adjacent-minute goals (class 12)
// G3 fmClock stoppage truncation + 0-clock C2 blind-confirm (class 14)
// G4 missed-penalty fallback CARD.sub (O-76 "ضربة جزاء ضائعة لمن؟")
// G5 mustCoverTick HT branch with scorers+minutes (O-74, dev-1 covered FT only)
// Run: node test-goalbot-fixes-2026-11-21.mjs
import { mcGoalKey, claimMinKeys, minScorerKey, fmClock, verifyGoalDecide, goalMin, toArabic, getCard, mustCoverTick, cardUrl, cleanTeamAr, LR } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const fakeEnv = () => {
  const m = new Map();
  return { KV_BUDGET: "false", STATE: { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } }, _store: m };
};
const day = "2026-11-21";
const scoreLines = "🔸 🇸🇦 الأهلي: 0\n🔸 🇸🇦 النصر: 1";

console.log("== G1. mcGoalKey: romanisation + unnamed ==");
{
  const gShort = { time: 14, timeStr: "14", isHome: false, player: { name: "C. Ronaldo" } };
  const gFull = { time: 14, timeStr: "14", isHome: false, player: { name: "Cristiano Ronaldo" } };
  check("G1a C. Ronaldo == Cristiano Ronaldo (same key)", mcGoalKey("5970153", gShort, "Al Ahli", "Al Nassr FC") === mcGoalKey("5970153", gFull, "Al Ahli", "Al Nassr FC"), mcGoalKey("5970153", gShort, "Al Ahli", "Al Nassr FC") + " vs " + mcGoalKey("5970153", gFull, "Al Ahli", "Al Nassr FC"));
  const gA1 = { time: 37, timeStr: "37", isHome: true, player: { name: "Abdueli Behram" } };
  const gA2 = { time: 37, timeStr: "37", isHome: true, player: { name: "Abduweli Behram" } };
  check("G1b Abdueli Behram == Abduweli Behram (same key)", mcGoalKey("1", gA1, "China", "Bahrain") === mcGoalKey("1", gA2, "China", "Bahrain"));
  const gU1 = { time: 14, timeStr: "14", isHome: false, player: { name: "" }, homeScore: 0, awayScore: 0 };
  const gU2 = { time: 14, timeStr: "14", isHome: false, player: { name: "" }, homeScore: 0, awayScore: 1 };
  check("G1c two unnamed same-minute goals differ (pre-goal score)", mcGoalKey("1", gU1, "A", "B") !== mcGoalKey("1", gU2, "A", "B"), mcGoalKey("1", gU1, "A", "B") + " vs " + mcGoalKey("1", gU2, "A", "B"));
  const gU3 = { time: 14, timeStr: "14", isHome: false, player: { name: "" } };
  check("G1d unnamed without scores differs by index", mcGoalKey("1", gU3, "A", "B", 0) !== mcGoalKey("1", gU3, "A", "B", 1));
  const gX = { time: 14, timeStr: "14", isHome: false, player: { name: "Galeno" } };
  check("G1e different scorers same minute differ", mcGoalKey("5970153", gFull, "Al Ahli", "Al Nassr FC") !== mcGoalKey("5970153", gX, "Al Ahli", "Al Nassr FC"));
  const gTbd = { time: 14, timeStr: "14", isHome: false, player: { name: "TBD" }, homeScore: 0, awayScore: 0 };
  check("G1f placeholder scorer TBD treated as unnamed (pre-score key)", mcGoalKey("1", gTbd, "A", "B") === mcGoalKey("1", gU1, "A", "B"));
}

console.log("== G2. claimMinKeys: adjacent-minute goals ==");
{
  const goal44 = `⚽ هدف! محمد صلاح يسجل للأهلي في الدقيقة 44\n\n${scoreLines}`;
  const goal45 = `⚽ هدف! عمر مرموش يسجل للأهلي في الدقيقة 45\n\n${scoreLines}`;
  const env = fakeEnv();
  const k44 = await claimMinKeys(env, "goal", goal44, "test", day);
  check("G2a 44' goal claims 3 keys (2 scorer + 1 exact scorer-less)", Array.isArray(k44) && k44.length === 3, JSON.stringify(k44)); // 2026-11-26 (sports audit, Fernandes 48'+50'): scorer window shrank from {gm-1, gm, gm+1} to {gm, gm-1} — a 2'-apart brace no longer collides; the count is 3, the protection is unchanged
  const k45 = await claimMinKeys(env, "goal", goal45, "test", day);
  check("G2b 45' goal by a DIFFERENT scorer still claims (no false drop)", Array.isArray(k45) && k45.length === 3, JSON.stringify(k45));
  // Same event re-reported a minute off, romanisation differs (v74/v81 shape): must still collide.
  const env2 = fakeEnv();
  await claimMinKeys(env2, "goal", "⚽ هدف! أبْدُوإيلي بهرام يسجل للصين في الدقيقة 37\n\n🔸 🇨🇳 الصين: 1\n🔸 🇧🇭 البحرين: 2", "test", day);
  const g38 = await claimMinKeys(env2, "goal", "⚽ هدف! أبْدُوَلي بَهْرَام يسجل للصين في الدقيقة 38\n\n🔸 🇨🇳 الصين: 1\n🔸 🇧🇭 البحرين: 2", "test", day);
  check("G2c same goal re-reported at 38' still blocked (±1 via scorer keys)", g38 === null, JSON.stringify(g38));
  // Saudi shape: nameless 50' red, then named 51' Lajami — must collide.
  const env3 = fakeEnv();
  const cap50 = "🟥 بطاقة حمراء (السعودية) في الدقيقة 50\n\n🔸 🇸🇦 السعودية: 1\n🔸 🇺🇿 أوزبكستان: 2";
  const cap51 = "🟥 بطاقة حمراء لعلي لاجامي (السعودية) في الدقيقة 51\n\n🔸 🇸🇦 السعودية: 1\n🔸 🇺🇿 أوزبكستان: 2";
  const r50 = await claimMinKeys(env3, "red", cap50, "test", day);
  check("G2d nameless 50' red claims 3 keys (scorer-less ±1)", Array.isArray(r50) && r50.length === 3, JSON.stringify(r50));
  const r51 = await claimMinKeys(env3, "red", cap51, "test", day);
  check("G2e named 51' red blocked by the nameless 50' claim", r51 === null, JSON.stringify(r51));
  // minScorerKey units
  // 2026-11-23 (sports audit, Esposito duplicate): sibilants collapse to
  // one class in the KEY only (ص/ز/ظ/ذ/ث -> س), so "صلاح" keys as "سلاح"
  // and collides with a "سلاح" rendering of the same scorer.
  check("G2f minScorerKey goal surname (sibilant-normalised)", minScorerKey("goal", goal44) === "سلاح", minScorerKey("goal", goal44));
  check("G2f2 صلاح vs سلاح renderings of one scorer collide", minScorerKey("goal", goal44) === minScorerKey("goal", goal44.replace("صلاح", "سلاح")));
  check("G2g minScorerKey strips diacritics (بَهْرَام -> بهرام)", minScorerKey("goal", "⚽ هدف! أبْدُوَلي بَهْرَام يسجل للصين في الدقيقة 38") === "بهرام", minScorerKey("goal", "⚽ هدف! أبْدُوَلي بَهْرَام يسجل للصين في الدقيقة 38"));
  check("G2h minScorerKey nameless red is empty", minScorerKey("red", cap50) === "");
  check("G2i minScorerKey VAR is empty", minScorerKey("var", "❌ إلغاء الهدف بعد العودة لتقنية الفيديو في الدقيقة 78") === "");
  // Stoppage minutes use TRUE minutes: 90+4' and 90+3' renderings of one goal collide.
  const env4 = fakeEnv();
  await claimMinKeys(env4, "goal", `⚽ هدف! محمد صلاح يسجل للأهلي في الدقيقة 90+4\n\n${scoreLines}`, "test", day);
  const g903 = await claimMinKeys(env4, "goal", `⚽ هدف! محمد صلاح يسجل للأهلي في الدقيقة 90+3\n\n${scoreLines}`, "test", day);
  check("G2j 90+4' vs 90+3' same scorer collide (true minutes)", g903 === null, JSON.stringify(g903));
}

console.log("== G3. fmClock / verifyGoalDecide true minutes + blind clock ==");
{
  const detAt = (short, events = []) => ({ header: { status: { started: true, ongoing: true, finished: false, liveTime: { short, long: short } }, teams: [{ name: "Al Ahli", score: 0 }, { name: "Al Nassr FC", score: 1 }] }, content: { matchFacts: { events: { events } } } });
  check("G3a fmClock 90+4' -> 94", fmClock(detAt("90+4'")) === 94, String(fmClock(detAt("90+4'"))));
  check("G3b fmClock 45+2' -> 47", fmClock(detAt("45+2'")) === 47, String(fmClock(detAt("45+2'"))));
  check("G3c fmClock HT + no events -> 0", fmClock(detAt("HT")) === 0, String(fmClock(detAt("HT"))));
  check("G3d fmClock HT + events to 45 -> 45", fmClock(detAt("HT", [{ type: "Goal", time: 45, overloadTime: 0 }])) === 45, String(fmClock(detAt("HT", [{ type: "Goal", time: 45, overloadTime: 0 }]))));
  check("G3e goalMin 90+4 -> 94", goalMin("90+4") === 94, String(goalMin("90+4")));
  // Blind clock must NOT C2-confirm: no events, liveTime HT, claimed 10' goal.
  const blind = detAt("HT", []);
  const vBlind = verifyGoalDecide(blind, { home: "Al Ahli", away: "Al Nassr FC", hs: "1", as: "0" }, 10, "Al Ahli");
  check("G3f blind clock (HT, no events) -> unknown, NOT confirmed", vBlind.v === "unknown" && vBlind.why === "U2-clock-unknown", JSON.stringify(vBlind));
  // Ripart class: claimed 90+8' (true 98), FotMob goal time 90 overload 8 -> C1 confirmed.
  const ripart = { type: "Goal", time: 90, overloadTime: 8, isHome: true, player: { name: "Renaud Ripart" }, homeScore: 2, awayScore: 1 };
  const det98 = { header: { status: { started: true, ongoing: true, finished: false, liveTime: { short: "90+8'", long: "90+8'" } }, teams: [{ name: "Troyes", score: 3 }, { name: "Le Havre", score: 1 }] }, content: { matchFacts: { events: { events: [ripart] } } } };
  const vR = verifyGoalDecide(det98, { home: "Troyes", away: "Le Havre", hs: "3", as: "1" }, "90+8", "Troyes");
  check("G3g claimed 90+8' vs FotMob 90+8' -> C1 confirmed", vR.v === "confirmed" && vR.why === "C1-minute-team", JSON.stringify(vR));
  // Claimed 90+2' (true 92) vs FotMob 90+8' (true 98): NOT C1 (6 apart).
  const vR2 = verifyGoalDecide(det98, { home: "Troyes", away: "Le Havre", hs: "3", as: "1" }, "90+2", "Troyes");
  check("G3h claimed 90+2' vs FotMob 90+8' -> NOT C1", vR2.why !== "C1-minute-team", JSON.stringify(vR2));
}

console.log("== G4. missed-penalty fallback CARD.sub (O-76) ==");
{
  const rawNamed = "PENALTY MISSED! 67' — Omar Marmoush's penalty is missed for Egypt. Egypt 0–0 Morocco. Friendlies";
  const capNamed = toArabic(rawNamed, "test");
  check("G4a named missed pen posts with player+team+minute sub", capNamed && getCard() && getCard().sub === "عمر مرموش (مصر) في الدقيقة 67", JSON.stringify(getCard() && getCard().sub));
  const rawBare = "PENALTY MISSED! 67' — saved by the keeper. Egypt 0–0 Morocco. Friendlies";
  const capBare = toArabic(rawBare, "test");
  check("G4b unnamed missed-pen fallback still posts", capBare !== null && capBare.includes("ضربة جزاء ضائعة"), JSON.stringify(capBare && capBare.slice(0, 60)));
  check("G4c unnamed missed-pen card sub carries the minute (was: league, no sub line)", getCard() && getCard().sub === "ضربة جزاء ضائعة في الدقيقة 67", JSON.stringify(getCard() && getCard().sub));
  const urlBare = cardUrl("pen", getCard());
  check("G4d unnamed missed-pen card renders the sub line (sub !== lg is cardUrl's render condition)", getCard().sub !== getCard().lg && urlBare.includes("l_text:"), urlBare.slice(0, 120));
}

console.log("== G5. mustCoverTick HT branch ==");
{
  const realFetch = globalThis.fetch;
  const RONALDO = { type: "Goal", time: 14, timeStr: "14", isHome: false, isGoal: true, player: { name: "Cristiano Ronaldo" }, homeScore: 0, awayScore: 0 };
  const detHT = {
    header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "HT", long: "HT" } }, teams: [{ name: "Al Ahli", score: 0 }, { name: "Al Nassr FC", score: 1 }] },
    content: { matchFacts: { events: { events: [RONALDO] } } },
  };
  const det46 = {
    header: { status: { started: true, ongoing: true, finished: false, cancelled: false, liveTime: { short: "46'", long: "46'" } }, teams: [{ name: "Al Ahli", score: 0 }, { name: "Al Nassr FC", score: 1 }] },
    content: { matchFacts: { events: { events: [RONALDO] } } },
  };
  let detNow = detHT;
  const posted = [];
  const makeEnv = () => {
    const store = new Map();
    const STATE = { get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; }, put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
    STATE.raw = STATE;
    return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", STATE, _store: store };
  };
  const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("matchDetails?matchId=")) return { ok: true, json: async () => detNow };
    if (u.includes("matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
    if (u.includes("api.buffer.com")) {
      try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
    }
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
  const env = makeEnv();
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: "5970153", fmId: "5970153", lg: "sau.1" }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
  detNow = detHT;
  const mark0 = posted.length;
  const outHT = await mustCoverTick(env);
  const htOut = outHT.find((o) => o.kind === "ht");
  // CONTRACT CHANGE 2026-11-24 (Al-Sadd Waad 22', late recovery): this env is
  // FRESH — Ronaldo 14' was never posted anywhere — so the HT tick now posts
  // the HT summary AND the missed goal (2 posts, HT first). In production the
  // goal already posted at 14' (mcgoal marker), so a live HT tick posts only
  // the HT. Was: exactly 1 post (the HT); the stale guard dropped the goal.
  check("G5a HT tick posts exactly 2 (the HT + the never-posted Ronaldo 14' recovery)", posted.length - mark0 === 2, JSON.stringify(outHT.map((o) => [o.kind, o.posted, o.skip])));
  check("G5a2 first post is the Ronaldo 14' goal (goals post before the HT — Pass A E6)", (posted[mark0] || "").startsWith("⚽") && (posted[mark0] || "").includes("رونالدو"), (posted[mark0] || "").slice(0, 80));
  check("G5b HT out entry is kind ht, posted", !!htOut && htOut.posted === true, JSON.stringify(htOut));
  check("G5c HT caption is the halftime post", (posted[mark0 + 1] || "").includes("نهاية الشوط الأول"), (posted[mark0 + 1] || "").slice(0, 80));
  check("G5d HT caption carries scorers + minutes (رونالدو 14')", (posted[mark0 + 1] || "").includes("رونالدو") && (posted[mark0 + 1] || "").includes("14'"), (posted[mark0 + 1] || "").slice(0, 200));
  check("G5e mcht: marker set in STATE", (await env.STATE.get("mcht:5970153")) != null, "mcht:5970153=" + JSON.stringify(await env.STATE.get("mcht:5970153")));
  const outHT2 = await mustCoverTick(env);
  check("G5f second HT tick posts nothing new (mcht claimed)", posted.length - mark0 === 2, JSON.stringify(outHT2.map((o) => [o.kind, o.posted, o.skip])));
  detNow = det46;
  const env2 = makeEnv();
  await env2.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: "5970153", fmId: "5970153", lg: "sau.1" }]));
  await env2.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
  const mark2 = posted.length;
  const out46 = await mustCoverTick(env2);
  check("G5g 46' (2nd half) posts no HT", !out46.some((o) => o.kind === "ht") && posted.length === mark2, JSON.stringify(out46.map((o) => [o.kind, o.posted, o.skip])));
  globalThis.fetch = realFetch;
}

// ---------- G6. Item 3 locks: cleanTeamAr + LR (O-120) ----------
console.log("== G6. cleanTeamAr / LR locks (O-120) ==");
check("G6a cleanTeamAr strips leading منتخب + trailing لكرة القدم", cleanTeamAr("منتخب سويسرا لكرة القدم") === "سويسرا", cleanTeamAr("منتخب سويسرا لكرة القدم"));
check("G6b cleanTeamAr strips اتحاد…لكرة القدم (Liechtenstein case)", cleanTeamAr("اتحاد ليختنشتاين لكرة القدم") === "ليختنشتاين", cleanTeamAr("اتحاد ليختنشتاين لكرة القدم"));
check("G6c cleanTeamAr strips leading نادي", cleanTeamAr("نادي الهلال") === "الهلال", cleanTeamAr("نادي الهلال"));
check("G6d cleanTeamAr leaves a plain Arabic name alone", cleanTeamAr("وفاق سطيف") === "وفاق سطيف", cleanTeamAr("وفاق سطيف"));
check("G6e LR parenthesises the formation (no missing space)", LR("4-2-3-1") === " (\u202A4-2-3-1\u202C)", JSON.stringify(LR("4-2-3-1")));
check("G6f LR passes a parenthesised formation through", LR("(4-3-3)") === " (\u202A(4-3-3)\u202C)", JSON.stringify(LR("(4-3-3)")));

console.log(`\nTOTAL: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
