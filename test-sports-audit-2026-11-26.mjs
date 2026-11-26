// Sports morning audit 2026-11-26 — regression tests for the eight errors.
// Harness copied from test-dup-goal-fix.mjs (makeEnv / makeDo / seedMcDay /
// detFor / fetch router). Run: node test-sports-audit-2026-11-26.mjs
import {
  toArabic, goalInfo, claimMinKeys, fmScorersFrom, postedGoalKey,
  verifyGoalDecide, verifyEspnGoal, fmLineupsFrom, fmUnavailableNames,
  goodAr, NON_ARABIC_LETTERS, PLAYERS_AR, pl, translitName,
  fmLgKey, fmFinishedRecs, fmDetails, mustCoverTick, mcGoalKey,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;

// ---------- harness (from test-dup-goal-fix.mjs) ----------
function makeEnv(vars = {}) {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true" };
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const seedMcDay = async (env, fmId, lg = "uefa.champions") => {
  await env.STATE.put("mcday:" + ymdOf(new Date()), JSON.stringify([{ espnId: "fm" + fmId, fmId, lg, home: "Lille", away: "Bayern München", ko: new Date(Date.now() - 3600000).toISOString() }]));
  await env.STATE.put("mcday:" + ymdOf(new Date(Date.now() - 86400000)), JSON.stringify([]));
};

// ---------- §1 — Merentiel penalty label (error 1) ----------
// Real mustCover raws, Boca 2-0 Independiente Rivadavia, 25 Nov 2026.
// Merentiel 53' was OPEN PLAY (assist Lozano); only Paredes 18' was a pen.
{
  const merentiel = "GOAL! 53' \u2014 Miguel Merentiel scores for Boca Juniors. Boca Juniors 2\u20130 Independiente Rivadavia. Liga Profesional - Clausura - 8th Finals";
  const paredes = "GOAL! 18' \u2014 Leandro Paredes scores for Boca Juniors. Boca Juniors 1\u20130 Independiente Rivadavia. Liga Profesional - Clausura - 8th Finals (pen)";
  const pena = "GOAL! 70' \u2014 Gabriel Pena scores for Boca Juniors. Boca Juniors 1\u20130 River Plate. Liga Profesional - Clausura - 8th Finals"; // scorer name contains "pen"
  const capM = toArabic(merentiel, "mustcover", { isPlayoff: true });
  check("1a Merentiel 53' open play has NO penalty label", !!capM && !capM.includes("(ركلة جزاء)"), JSON.stringify(capM && capM.split("\n")[0]));
  check("1b goalInfo Merentiel pen=false", goalInfo(merentiel)?.pen === false, JSON.stringify(goalInfo(merentiel)));
  const capP = toArabic(paredes, "mustcover", { isPlayoff: true });
  check("1c Paredes 18' pen KEEPS the label", !!capP && capP.includes("(ركلة جزاء)"), JSON.stringify(capP && capP.split("\n")[0]));
  check("1d goalInfo Paredes pen=true (mustCover ' (pen)' suffix)", goalInfo(paredes)?.pen === true, JSON.stringify(goalInfo(paredes)));
  const capN = toArabic(pena, "mustcover", { isPlayoff: true });
  check("1e scorer named Pena has NO penalty label", !!capN && !capN.includes("(ركلة جزاء)"), JSON.stringify(capN && capN.split("\n")[0]));
  const feedPen = "GOAL! 18' \u2014 Leandro Paredes scores for Boca Juniors (penalty). Boca Juniors 1\u20130 Independiente Rivadavia. Liga Profesional - Clausura - 8th Finals";
  check("1f goalInfo feed '(penalty)' after team pen=true", goalInfo(feedPen)?.pen === true, JSON.stringify(goalInfo(feedPen)));
}

// ---------- §2 — Fernandes brace dedupe (error 2a) ----------
// Sporting 2-2 Man Utd, 25 Nov 2026: Fernandes 48' pen + 50' open play.
// The old {gm-1, gm, gm+1} scorer window collided on the shared 49 key and
// the 50' goal was dropped as a duplicate (and never posted).
{
  const env = makeEnv(BASE_ENV);
  const raw48 = "GOAL! 48' \u2014 Bruno Fernandes scores for Manchester United. Sporting CP 1\u20131 Manchester United. UEFA Champions League (pen)";
  const raw50 = "GOAL! 50' \u2014 Bruno Fernandes scores for Manchester United. Sporting CP 1\u20132 Manchester United. UEFA Champions League";
  const cap48 = toArabic(raw48, "mustcover", {});
  const cap50 = toArabic(raw50, "mustcover", {});
  const k48 = await claimMinKeys(env, "goal", cap48, "test");
  check("2a Fernandes 48' pen claims its minute keys", Array.isArray(k48) && k48.length > 0, JSON.stringify(k48));
  const k50 = await claimMinKeys(env, "goal", cap50, "test");
  check("2b Fernandes 50' claims its OWN keys (no collision with 48')", Array.isArray(k50) && k50.length > 0, JSON.stringify(k50));
  const k48b = await claimMinKeys(env, "goal", cap48, "test");
  check("2c same 48' goal re-reported still collides (dup)", k48b === null);
  // 1'-off re-report protection survives: the same goal re-reported at 49' collides on the 48 key.
  const raw49 = "GOAL! 49' \u2014 Bruno Fernandes scores for Manchester United. Sporting CP 1\u20131 Manchester United. UEFA Champions League (pen)";
  const k49 = await claimMinKeys(env, "goal", toArabic(raw49, "mustcover", {}), "test");
  check("2d 48' goal re-reported at 49' still collides", k49 === null);
  // Documented 1'-off cases from the code comments still collide (Saudi red 50'/51' nameless; Abdueli 37'/38' named).
  const env2 = makeEnv(BASE_ENV);
  const red50 = "بطاقة حمراء في الدقيقة 50\n\n🔸 الهلال: 0\n🔸 النصر: 0";
  const red51 = "بطاقة حمراء في الدقيقة 51\n\n🔸 الهلال: 0\n🔸 النصر: 0";
  const r50 = await claimMinKeys(env2, "red", red50, "test");
  const r51 = await claimMinKeys(env2, "red", red51, "test");
  check("2e nameless red 50' then 51' still collide", Array.isArray(r50) && r51 === null, JSON.stringify({ r50, r51 }));
  const env3 = makeEnv(BASE_ENV);
  const raw37 = "GOAL! 37' \u2014 Salem Al-Dawsari scores for Al Hilal. Al Hilal 1\u20130 Al Ittihad. Saudi Pro League";
  const raw38 = "GOAL! 38' \u2014 Salem Al-Dawsari scores for Al Hilal. Al Hilal 1\u20130 Al Ittihad. Saudi Pro League";
  const a37 = await claimMinKeys(env3, "goal", toArabic(raw37, "mustcover", {}), "test");
  const a38 = await claimMinKeys(env3, "goal", toArabic(raw38, "mustcover", {}), "test");
  check("2f same scorer 37' then 38' (1'-off re-report) still collide", Array.isArray(a37) && a38 === null, JSON.stringify({ a37, a38 }));
}

// ---------- §3 — applyPostedMinutes one-to-one (error 2b) ----------
// FT scorers from FotMob for Sporting 2-2 Man Utd, with ONLY the 48' minute
// posted (the 50' goal post never existed). The old greedy loop overwrote the
// 50' goal to 48' (FT read "48'، 48'"); the fix keeps 50'.
{
  const G = (time, timeStr, isHome, name, hs, as, extra = {}) => ({ type: "Goal", time, timeStr, isHome, isGoal: true, player: { name }, homeScore: hs, awayScore: as, ...extra });
  const det = {
    header: { status: { finished: true }, teams: [{ name: "Sporting CP", score: 2 }, { name: "Manchester United", score: 2 }] },
    content: { matchFacts: { events: { events: [
      G(33, "33", true, "Luis Suárez", 0, 0, { goalDescription: "Penalty", suffix: "Pen" }),
      G(48, "48", false, "Bruno Fernandes", 1, 0, { goalDescription: "Penalty", suffix: "Pen" }),
      G(50, "50", false, "Bruno Fernandes", 1, 1),
      G(80, "80", true, "Luis Suárez", 1, 2),
    ] } } },
  };
  const sc = { home: "Sporting CP", away: "Manchester United", hs: 2, as: 2 };
  const posted = new Map([[postedGoalKey("Manchester United", "Bruno Fernandes"), ["48"]]]);
  const fb = fmScorersFrom(det, sc, posted);
  const awayLine = (fb?.away || []).join(" | ");
  check("3a FT lists Fernandes 48' pen AND 50' (not 48' twice)", !!fb && awayLine.includes("48'") && awayLine.includes("50'") && !awayLine.includes("48' (ض.ج)، 48'"), awayLine);
  const postedBoth = new Map([[postedGoalKey("Manchester United", "Bruno Fernandes"), ["48", "50"]]]);
  const fb2 = fmScorersFrom(det, sc, postedBoth);
  check("3b both minutes posted renders 48' + 50'", !!fb2 && (fb2.away || []).join(" ").includes("48'") && (fb2.away || []).join(" ").includes("50'"), (fb2?.away || []).join(" | "));
}

// ---------- §4 — verified minute on a plain confirm (error 3) ----------
// Kaiky OG: the goal post said 83', the VAR post correctly said 82'.
// FotMob had the OG at 82' (removed after the VAR cancellation); the plain
// C1 confirm used to return no minute, so the actor's 83' stood.
{
  const OG = { type: "Goal", time: 82, timeStr: "82", isHome: false, isGoal: true, ownGoal: true, suffix: "OG", goalDescription: "Own goal", player: { name: "Kaique Pereira" }, homeScore: 2, awayScore: 2 };
  const det = {
    header: { status: { started: true, ongoing: true, finished: false, liveTime: { short: "85'", long: "85'" } }, teams: [{ name: "Sporting CP", score: 2 }, { name: "Manchester United", score: 3 }] },
    content: { matchFacts: { events: { events: [OG] } } },
  };
  const sc = { home: "Sporting CP", away: "Manchester United", hs: 2, as: 3 };
  const v83 = verifyGoalDecide(det, sc, 83, "Manchester United");
  check("4a C1 confirm at 83' returns FotMob minute 82' as mmin", v83.v === "confirmed" && v83.mmin === "82", JSON.stringify(v83));
  const v82 = verifyGoalDecide(det, sc, 82, "Manchester United");
  check("4b C1 confirm at the true 82' returns no mmin (nothing to rewrite)", v82.v === "confirmed" && !v82.mmin, JSON.stringify(v82));
}

// ---------- §5 — predicted XI rejected, confirmed XI accepted (error 6) ----------
// Real Boca XI (FotMob matchDetails 1000023197, post-match payload —
// lineupType "standard"): Montero; Lozano, Di Lollo, Herrera, Blanco;
// Belmonte, Paredes, Delgado; Aranda, Merentiel, Villa (4-3-3).
// Real Rivadavia XI: Gómez; Bonifacio, Villalba, Studer, Elordi;
// Leonard Costa, Ríos; Atencio, Sequeira, Fernández; Arce (4-2-3-1).
// Values copied from the live payload fetched 26 Nov 2026.
{
  const XI = (names) => names.map((n, i) => ({ name: n, shirtNumber: String(i + 1), usualPlayingPositionId: 2 }));
  const BOCA_DET = {
    content: { lineup: { lineupType: "standard",
      homeTeam: { name: "Boca Juniors", formation: "4-3-3", starters: XI(["Álvaro Montero", "Leandro Lozano", "Lautaro Di Lollo", "Facundo Herrera", "Lautaro Blanco", "Tomás Belmonte", "Leandro Paredes", "Milton Delgado", "Tomás Aranda", "Miguel Merentiel", "Sebastián Villa"]), coach: { name: "Claudio Úbeda" },
        unavailable: [{ name: "Matías Satas", unavailability: { type: "injury" } }, { name: "Agustín Marchesín", unavailability: { type: "injury" } }] },
      awayTeam: { name: "Independiente Rivadavia", formation: "4-2-3-1", starters: XI(["Emmanuel Gómez", "Ezequiel Bonifacio", "Iván Villalba", "Sheyko Studer", "Juan Elordi", "Leonard Costa", "Gonzalo Ríos", "Rodrigo Atencio", "Luis Sequeira", "Matías Fernández", "Álex Arce"]), coach: { name: "Alfredo Berti" },
        unavailable: [{ name: "José Florentín", unavailability: { type: "suspension", expectedReturnDate: "2026-11-26T01:00:00Z" } }, { name: "Luciano Gómez", unavailability: { type: "injury" } }, { name: "Maximiliano Salas", unavailability: { type: "injury" } }] },
    } },
  };
  const ro = fmLineupsFrom(BOCA_DET);
  check("5a confirmed Boca XI accepted (2 teams x 11)", ro.length === 2 && ro.every((r) => r.xi.length === 11), ro.map((r) => r.team + ":" + r.xi.length).join(", "));
  check("5b Boca XI has Belmonte, not Ascacíbar", ro[0].xi.some((p) => p.n === "Tomás Belmonte") && !ro[0].xi.some((p) => p.n.includes("Ascacíbar")), ro[0].xi.map((p) => p.n).join(", "));
  check("5c Rivadavia XI has Ríos, Studer, Atencio (not Florentín/Osella/Bucca)", ro[1].xi.some((p) => p.n === "Gonzalo Ríos") && ro[1].xi.some((p) => p.n === "Sheyko Studer") && ro[1].xi.some((p) => p.n === "Rodrigo Atencio") && !ro[1].xi.some((p) => p.n === "José Florentín"), ro[1].xi.map((p) => p.n).join(", "));
  // Predicted payload (same shape as the live future match 6112535, Inter Club
  // d'Escaldes vs FC København, fetched 26 Nov 2026): full 11-man XI, but
  // lineupType "predicted" — it must NEVER be posted as "التشكيلة الرسمية".
  const PREDICTED_DET = { content: { lineup: { lineupType: "predicted",
    homeTeam: { name: "Inter Club d'Escaldes", formation: "4-3-3", starters: XI(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"]), coach: { name: "X" }, unavailable: [] },
    awayTeam: { name: "FC København", formation: "4-3-3", starters: XI(["L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V"]), coach: { name: "Y" }, unavailable: [] } } } };
  check("5d predicted XI rejected (empty)", fmLineupsFrom(PREDICTED_DET).length === 0);
  // A "standard" XI containing a suspended starter is stale too: swap Ríos
  // for the suspended Florentín and the whole XI must be rejected.
  const STALE_DET = JSON.parse(JSON.stringify(BOCA_DET));
  STALE_DET.content.lineup.awayTeam.starters[6] = { name: "José Florentín", shirtNumber: "8", usualPlayingPositionId: 2 };
  check("5e standard XI with a suspended starter rejected", fmLineupsFrom(STALE_DET).length === 0);
  // No lineup at all still returns [] (unchanged).
  check("5f no lineup returns []", fmLineupsFrom({ content: {} }).length === 0);
}

// ---------- §7 — name-table script purity (error 7) + error-8 data ----------
// Lautaro Blanco was cached as "لۆتارو بلانكو" (gemini+phonetic) — ۆ (U+06C6)
// is Kurdish, not Arabic. goodAr must reject it; the dict entry shadows the
// stale KV cache (dict is consulted first in resolveNames).
{
  check("7a goodAr rejects ۆ (U+06C6)", goodAr("لۆتارو بلانكو", "Lautaro Blanco", "P") === false);
  check("7b goodAr accepts the fixed spelling", goodAr("لاوتارو بلانكو", "Lautaro Blanco", "P") === true);
  const badCps = [0x06A4, 0x06A5, 0x06A6, 0x06A9, 0x06AF, 0x067E, 0x0686, 0x0698, 0x06BA, 0x06C5, 0x06C6, 0x06C7, 0x06C8, 0x06C9, 0x06CA, 0x06CB, 0x06CC, 0x06CD, 0x06CE, 0x06D0, 0x06D2, 0x06D5];
  const allRejected = badCps.every((cp) => NON_ARABIC_LETTERS.test("x" + String.fromCodePoint(cp) + "x"));
  check("7c every non-standard letter in the set is rejected", allRejected);
  const stdCps = [0x0627, 0x0628, 0x062A, 0x062B, 0x062C, 0x062D, 0x062E, 0x062F, 0x0630, 0x0631, 0x0632, 0x0633, 0x0634, 0x0635, 0x0636, 0x0637, 0x0638, 0x0639, 0x063A, 0x0641, 0x0642, 0x0643, 0x0644, 0x0645, 0x0646, 0x0647, 0x0648, 0x0649, 0x064A, 0x0629, 0x0623, 0x0624, 0x0625, 0x0626];
  check("7d no standard Arabic letter is rejected", stdCps.every((cp) => !NON_ARABIC_LETTERS.test(String.fromCodePoint(cp))));
  const badValues = Object.entries(PLAYERS_AR).filter(([, v]) => NON_ARABIC_LETTERS.test(v));
  check("7e PLAYERS_AR sweep: no value contains a non-standard letter", badValues.length === 0, JSON.stringify(badValues.slice(0, 3)));
  check("7f pl('Lautaro Blanco') = لاوتارو بلانكو (dict shadows stale cache)", pl("Lautaro Blanco", "Boca Juniors") === "لاوتارو بلانكو", pl("Lautaro Blanco", "Boca Juniors"));
  check("7g pl('Tomás Cuello') = توماس كويلو", pl("Tomás Cuello", "Athletico Paranaense") === "توماس كويلو", pl("Tomás Cuello", "Athletico Paranaense"));
  check("7h pl('Emmanuel Gómez') = إيمانويل غوميز", pl("Emmanuel Gómez", "Independiente Rivadavia") === "إيمانويل غوميز", pl("Emmanuel Gómez", "Independiente Rivadavia"));
  // Error 8 — no bot error: the sources give "Kaio" / "Tomás Cuello" and the
  // pipeline transliterates them correctly ("Caio"/"Coelho" were verifier
  // back-transliteration artifacts of the Arabic كايو/كويلو).
  check("8a translitName('Kaio') = كايو", translitName("Kaio") === "كايو", translitName("Kaio"));
  check("8b translitName('Tomás Cuello') = توماس كويلو", translitName("Tomás Cuello") === "توماس كويلو", translitName("Tomás Cuello"));
}

// ---------- fetch router (for §4-C4, §6, §8, §9, §10) ----------
const posted = []; // captured Buffer post texts, in order
let bundleMode = "empty"; // "empty" | "boca" | "ucl7"
let fm9999Calls = 0;
const isoAgo = (mins) => new Date(Date.now() - mins * 60000).toISOString();
const BOCA_LINEUP_DET = { content: { lineup: { lineupType: "standard",
  homeTeam: { name: "Boca Juniors", formation: "4-3-3", starters: ["Álvaro Montero", "Leandro Lozano", "Lautaro Di Lollo", "Facundo Herrera", "Lautaro Blanco", "Tomás Belmonte", "Leandro Paredes", "Milton Delgado", "Tomás Aranda", "Miguel Merentiel", "Sebastián Villa"].map((n, i) => ({ name: n, shirtNumber: String(i + 1), usualPlayingPositionId: 2 })), coach: { name: "Claudio Úbeda" },
    unavailable: [{ name: "Matías Satas" }, { name: "Agustín Marchesín" }] },
  awayTeam: { name: "Independiente Rivadavia", formation: "4-2-3-1", starters: ["Emmanuel Gómez", "Ezequiel Bonifacio", "Iván Villalba", "Sheyko Studer", "Juan Elordi", "Leonard Costa", "Gonzalo Ríos", "Rodrigo Atencio", "Luis Sequeira", "Matías Fernández", "Álex Arce"].map((n, i) => ({ name: n, shirtNumber: String(i + 1), usualPlayingPositionId: 2 })), coach: { name: "Alfredo Berti" },
    unavailable: [{ name: "José Florentín" }, { name: "Luciano Gómez" }, { name: "Maximiliano Salas" }] } } } };
const BOCA_BUNDLE = { leagues: [{ name: "Liga Profesional", ccode: "ARG", matches: [{ id: 1000023197, home: { name: "Boca Juniors" }, away: { name: "Independiente Rivadavia" }, status: { started: true, finished: false, utcTime: isoAgo(60) } }] }] };
const UCL7_BUNDLE = { leagues: [{ name: "Champions League", ccode: "INT", matches: [6106301, 6106302, 6106303, 6106304, 6106305, 6106306, 6106307].map((id, i) => ({ id, home: { name: "Team H" + i }, away: { name: "Team A" + i }, status: { started: true, finished: true, cancelled: false, utcTime: isoAgo(60) } })) }] };
const LILLE_DET = {
  header: { status: { started: true, ongoing: false, finished: true, cancelled: false, liveTime: { short: "FT", long: "FT" } }, teams: [{ name: "Lille", score: 2 }, { name: "Bayern München", score: 1 }] },
  general: { matchTimeUTCDate: isoAgo(60) },
  content: { matchFacts: { events: { events: [
    { type: "Goal", time: 15, timeStr: "15", isHome: false, isGoal: true, player: { name: "Dayot Upamecano" }, homeScore: 0, awayScore: 0 },
    { type: "Goal", time: 62, timeStr: "62", isHome: true, isGoal: true, player: { name: "Ayase Ueda" }, homeScore: 0, awayScore: 1 },
    { type: "Goal", time: 65, timeStr: "65", isHome: true, isGoal: true, ownGoal: true, suffix: "OG", goalDescription: "Own goal", player: { name: "Aleksandar Pavlović" }, homeScore: 1, awayScore: 1 },
  ] } } },
};
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=6106310")) return { ok: true, json: async () => LILLE_DET };
  if (u.includes("matchDetails?matchId=1000023197")) return { ok: true, json: async () => BOCA_LINEUP_DET };
  if (u.includes("matchDetails?matchId=9999999")) { fm9999Calls++; return { ok: true, json: async () => (fm9999Calls === 1 ? { tag: "A", header: { status: { finished: false } } } : { tag: "B", header: { status: { finished: true } } }) }; }
  if (u.includes("matches?date=")) return { ok: true, json: async () => (bundleMode === "boca" ? BOCA_BUNDLE : bundleMode === "ucl7" ? UCL7_BUNDLE : { leagues: [] }) };
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) return { ok: true, json: async () => ({ events: [{ id: "401933000", competitions: [{ competitors: [{ homeAway: "home", team: { displayName: "Sporting CP" } }, { homeAway: "away", team: { displayName: "Manchester United" } }] }] }] }) };
  if (u.includes("site.api.espn.com") && u.includes("/summary")) return { ok: true, json: async () => ({ header: { competitions: [{ details: [{ clock: { displayValue: "82'" }, team: { displayName: "Manchester United" }, scoringPlay: true }] }] } }) };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};

// ---------- §4-C4 — ESPN second source returns the verified minute ----------
{
  const env = makeEnv(BASE_ENV);
  const sc = { home: "Sporting CP", away: "Manchester United", hs: 2, as: 3, league: "UEFA Champions League" };
  const v = await verifyEspnGoal(env, sc, 83, "Manchester United");
  check("4c C4-ESPN confirm at 83' returns minute 82' as mmin", v.v === "confirmed" && v.mmin === "82", JSON.stringify(v));
  const v2 = await verifyEspnGoal(env, sc, 82, "Manchester United");
  check("4d C4-ESPN confirm at the true 82' returns no mmin", v2.v === "confirmed" && !v2.mmin, JSON.stringify(v2));
}

// ---------- §6 — fmUnavailableNames (error 6, ESPN-path cross-check) ----------
{
  bundleMode = "boca";
  const env = makeEnv(BASE_ENV);
  const un = await fmUnavailableNames(env, "Boca Juniors", "Independiente Rivadavia", ymdOf(new Date()));
  check("6a unavailable set contains suspended Florentín", !!un && un.has("florentin"), JSON.stringify(un && [...un]));
  check("6b unavailable set does NOT contain starters Belmonte/Merentiel", !!un && !un.has("belmonte") && !un.has("merentiel"), JSON.stringify(un && [...un]));
  bundleMode = "empty";
  const env2 = makeEnv(BASE_ENV); // fresh env: no cached bundle/det from the call above
  const un2 = await fmUnavailableNames(env2, "Boca Juniors", "Independiente Rivadavia", ymdOf(new Date()));
  check("6c unresolvable FotMob match returns null (fail-open)", un2 === null, JSON.stringify(un2 && [...un2]));
}

// ---------- §8 — missed-goal sweep re-runs after the FT post (error 5) ----------
// Lille 2-1 Bayern, 25 Nov 2026: Upamecano 15', Ueda 62' posted; Pavlovic OG
// 65' never posted (FotMob listed it after the FT post). mcft: is already set.
{
  bundleMode = "empty";
  const env = makeEnv(BASE_ENV);
  await seedMcDay(env, "6106310");
  await env.STATE.put("mcft:6106310", "1");
  const evs = LILLE_DET.content.matchFacts.events.events;
  await env.STATE.put(mcGoalKey("6106310", evs[0], "Lille", "Bayern München", 0), "1"); // Upamecano posted
  await env.STATE.put(mcGoalKey("6106310", evs[1], "Lille", "Bayern München", 1), "1"); // Ueda posted
  posted.length = 0;
  const out = await mustCoverTick(env, false);
  const sweepGoals = (out || []).filter((o) => o.kind === "goal" && o.sweep);
  check("8a sweep posts exactly the missing Pavlovic OG (no dup of Upamecano/Ueda)", sweepGoals.length === 1 && sweepGoals[0].min === "65", JSON.stringify(sweepGoals));
  check("8b exactly one Buffer post, and it is the OG", posted.length === 1 && posted[0].includes("هدف عكسي") && posted[0].includes("65"), JSON.stringify(posted[0] && posted[0].split("\n")[0]));
  check("8c no FT post for an already-posted FT", !(out || []).some((o) => o.kind === "ft" && o.posted), JSON.stringify(out));
}

// ---------- §9 — fmFinishedRecs: UCL visible + unposted FTs first (error 4) ----------
{
  // 4d: FotMob's day bundle names the UCL league BARE "Champions League"
  // (ccode INT) — fmLgKey used to return "" for it, so fmLiveRecs +
  // fmFinishedRecs were blind to every UCL match and the FT branch ran only
  // for matches seeded by a posted lineup.
  check("9a fmLgKey bare 'Champions League' + INT = uefa.champions", fmLgKey("Champions League", "INT") === "uefa.champions");
  check("9b fmLgKey 'AFC Champions League Two' + INT stays uncovered", fmLgKey("AFC Champions League Two - E", "INT") === "");
  check("9c fmLgKey bare name with a domestic ccode stays uncovered", fmLgKey("Champions League", "ENG") === "");
  // 4b: 7 finished UCL matches, 6 feed-posted (sweep-only) + 1 unposted.
  // The unposted FT must come FIRST under the cap-6 limit.
  bundleMode = "ucl7";
  const env = makeEnv(BASE_ENV);
  for (const id of [6106301, 6106302, 6106303, 6106305, 6106306, 6106307]) await env.STATE.put("ev:ft:fm" + id, "1");
  const recs = await fmFinishedRecs(env, [ymdOf(new Date())]);
  check("9d unposted FT is first under cap 6", recs.length === 6 && recs[0].fmId === "6106304", JSON.stringify(recs.map((r) => r.fmId)));
  check("9e all 7 UCL matches are visible (not just the first 6 in bundle order)", recs.some((r) => r.fmId === "6106304") && recs.length === 6, JSON.stringify(recs.map((r) => r.fmId)));
  bundleMode = "empty";
}

// ---------- §10 — fmDetails fresh retry (error 4c) ----------
// The FT/HT 45s retry used to re-fetch through the per-invocation cache and
// get the SAME stale det back. fresh=true must drop the cache entry first.
{
  const env = {};
  const d1 = await fmDetails(env, "9999999");
  const d2 = await fmDetails(env, "9999999");
  check("10a second fmDetails call returns the cached det (same object)", d1 === d2 && d1.tag === "A", JSON.stringify(d1));
  const d3 = await fmDetails(env, "9999999", true);
  check("10b fresh=true re-fetches live (new det)", d3 !== d1 && d3.tag === "B", JSON.stringify(d3));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
