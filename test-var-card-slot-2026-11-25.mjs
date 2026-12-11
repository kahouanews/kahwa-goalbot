// VAR-cancellation card slot (2026-11-26, Momo order 25 Nov 23:53 CET + go-ahead 26 Nov 00:12 CET).
// Covers: (a) template present — VAR_CARD slot builds + cardImageFor routes var
// through it (dry + non-dry with fetch mocked to JPEG); (b) template missing
// (Cloudinary asset absent — fetch 404) — cardImageFor non-dry returns "" +
// var_card_missing, never emerald_card_fail, never a goal card; (c) the real
// Kaiky 82'/83' correction renders minute + standing score only (no CARD.goal
// on the retraction path — player line is NEVER invented); (d) no regression
// on goal/ft/ht/red/ko (dry + legacy) and pen still text-only.
// No network: fetch is stubbed; guard log captured via an in-memory STATE stub.
// NOTE on §5(b) of VAR-SLOT-FIX-REPORT.md: the old line "varCardUrl on a card
// without goal data returns ''" is SUPERSEDED by the DECIDED §4 data contract
// (player line ONLY from CARD.goal; retraction path renders minute + score
// only). varCardUrl therefore never throws on missing goal data — it renders
// the score-only layout. The missing-template behaviour is proven by the
// fetch-404 path in (b) instead, which is the only place a missing Cloudinary
// asset can be observed (URL building cannot check existence).
// Shared fixtures: Santos 0-2 Gremio (Amuzu 14') + the real Kaiky case
// (Sporting CP 2–2 Man Utd, correction 82', FotMob 6106279, FT 2-2).
import { VAR_CARD, varCardUrl, emeraldCardUrl, cardImageFor, cardUrl, statsCardUrl, toArabic, getCard, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };
const LEGACY_BASES = ["kahwa_ft_dev1", "kahwa_br/kahwa_ht", "kahwa_br/kahwa_red", "kahwa_stats_pro3", "/kahwa_goal.", "/kahwa_ko.", "/kahwa_ht.", "/kahwa_red.", "/kahwa_ft.", "/kahwa_lineup."];

// ---- shared fixtures ----
const card = {
  home: "سانتوس", away: "غريميو", hs: "0", as: "2",
  sub: "فرانسيس أموزو (غريميو) في الدقيقة 14",
  lg: "الدوري البرازيلي", homeEn: "Santos", awayEn: "Gremio", lgEn: "Serie A",
  goal: { min: "14", player: "فرانسيس أموزو", team: "غريميو", teamEn: "Gremio", side: "right", own: false },
  hcr: { u: "https://example.com/crest-santos.png" }, acr: { u: "https://example.com/crest-gremio.png" },
};
const noStats = { ...card };
const noCrests = { ...card }; delete noCrests.hcr; delete noCrests.acr;
// Real Kaiky correction card (retraction path: NO CARD.goal — only the minute,
// from toArabic's VARX branch, + the standing score). Crests kept: the scorestrip
// renders both sides, exactly as the live correction post's 2-2 line.
const kaiky = {
  home: "سبورتينغ لشبونة", away: "مانشستر يونايتد", hs: "2", as: "2",
  sub: "دوري أبطال أوروبا", lg: "دوري أبطال أوروبا", homeEn: "Sporting CP", awayEn: "Manchester United", lgEn: "UEFA Champions League",
  min: "82",
  hcr: { u: "https://example.com/crest-sporting.png" }, acr: { u: "https://example.com/crest-united.png" },
};
const kaikyNoMin = { ...kaiky }; delete kaikyNoMin.min;

// ---- (a) template present ----
check("(a) VAR_CARD === kahwa_emerald_var", VAR_CARD === "kahwa_emerald_var", String(VAR_CARD));
const uVar = varCardUrl(card);
check("(a) varCardUrl (goal data): base kahwa_emerald_var", uVar.includes("/kahwa_emerald_var.jpg"), uVar.slice(0, 120));
check("(a) varCardUrl (goal data): minute layer 166 + player + team present", uVar.includes("l_text:Cairo@google_166_700:14") && dec(uVar).includes("فرانسيس أموزو") && dec(uVar).includes("غريميو"), dec(uVar).slice(0, 400));
check("(a) varCardUrl (goal data): scorestrip scores 0 - 2 present", uVar.includes("l_text:Cairo@google_66_700:2"), uVar.slice(0, 600));
check("(a) varCardUrl (goal data): no legacy base string", !LEGACY_BASES.some((b) => uVar.includes(b)), uVar.slice(0, 200));
check("(a) varCardUrl (goal data): scorer-side (right) emblem is Gremio", uVar.includes(Buffer.from("https://example.com/crest-gremio.png").toString("base64url")), uVar.slice(0, 400));

// ---- (c) Kaiky 82'/83' — minute + standing score only, never a player line ----
const uKaiky = varCardUrl(kaiky);
check("(c) Kaiky: base kahwa_emerald_var", uKaiky.includes("/kahwa_emerald_var.jpg"), uKaiky.slice(0, 120));
check("(c) Kaiky: minute layer 82 at 166", uKaiky.includes("l_text:Cairo@google_166_700:82"), uKaiky.slice(0, 400));
check("(c) Kaiky: scorestrip scores 2 - 2 present", dec(uKaiky).includes("2") && uKaiky.includes("l_text:Cairo@google_66_700:2"), uKaiky.slice(0, 600));
check("(c) Kaiky: NO player name layer (never invented from the retraction key)", !dec(uKaiky).includes("كايكي") && !dec(uKaiky).includes("Kaiky") && !dec(uKaiky).includes("بيريرا"), dec(uKaiky).slice(0, 400));
const uKaikyNoMin = varCardUrl(kaikyNoMin);
check("(c) Kaiky without minute: still renders score-only, never throws, never ''", typeof uKaikyNoMin === "string" && uKaikyNoMin.includes("/kahwa_emerald_var.jpg") && !uKaikyNoMin.includes("l_text:Cairo@google_166_700:"), uKaikyNoMin.slice(0, 200));
check("(c) Kaiky without minute: scorestrip still 2 - 2", uKaikyNoMin.includes("l_text:Cairo@google_66_700:2"), uKaikyNoMin.slice(0, 400));
// toArabic wires the minute: the real mcRetractCheck raw text
const cap = toArabic("VARX 82' — Kaiky Pereira. Sporting CP 2–2 Manchester United. UEFA Champions League", "espn");
const cAfter = getCard();
check("(c) toArabic VARX: caption is the 82' cancellation + 2-2 line", typeof cap === "string" && cap.includes("إلغاء الهدف") && cap.includes("82") && cap.includes("سبورتينغ لشبونة: 2") && cap.includes("مانشستر يونايتد: 2"), String(cap).slice(0, 200));
check("(c) toArabic VARX: CARD.min === '82' (the minute reaches the card)", cAfter && cAfter.min === "82", JSON.stringify(cAfter && { min: cAfter.min, goal: cAfter.goal }));
check("(c) toArabic VARX: CARD.goal stays absent (retraction path)", cAfter && !cAfter.goal, JSON.stringify(cAfter && { goal: cAfter.goal }));
// feed-path VAR rebuild format
const cap2 = toArabic("❌⚽ VAR: Goal Disallowed 82' [Kaiky Pereira]\nSporting CP 2–2 Manchester United\nUEFA Champions League", "espn");
check("(c) toArabic feed VAR: rebuilds to VARX + CARD.min === '82'", typeof cap2 === "string" && cap2.includes("إلغاء الهدف") && getCard() && getCard().min === "82", String(cap2).slice(0, 200));

// ---- cardImageFor routing (dry + non-dry, fetch stubbed) ----
const flushed = [];
const fakeEnv = { CARD_TEMPLATE: "emerald", STATE: { get: async () => "[]", putBatched: async (k, v) => { flushed.push([k, v]); } } };
await guardFlush(fakeEnv); flushed.length = 0;
const dryVar = await cardImageFor(fakeEnv, "var", card, "mustcover", true, null, "caption");
check("(a) cardImageFor var dry: returns the var URL", dryVar === uVar, String(dryVar).slice(0, 150));
const dryKaiky = await cardImageFor(fakeEnv, "var", kaiky, "mustcover", true, null, "caption");
check("(c) cardImageFor var dry (Kaiky): returns the minute/score URL", dryKaiky === uKaiky, String(dryKaiky).slice(0, 150));
const realFetch = globalThis.fetch;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
globalThis.fetch = async () => ({ ok: true, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => JPEG.buffer });
const wetVar = await cardImageFor(fakeEnv, "var", card, "mustcover", false, null, "caption");
check("(a) cardImageFor var non-dry (JPEG mock): returns the validated var URL", wetVar === uVar, String(wetVar).slice(0, 150));
const wetKaiky = await cardImageFor(fakeEnv, "var", kaiky, "mustcover", false, null, "caption");
check("(c) cardImageFor var non-dry (Kaiky, JPEG mock): returns the validated minute/score URL", wetKaiky === uKaiky, String(wetKaiky).slice(0, 150));
// ---- (b) template missing: Cloudinary asset absent -> fetch 404 ----
globalThis.fetch = async () => ({ ok: false, headers: { get: () => "text/html" }, arrayBuffer: async () => new ArrayBuffer(0) });
await guardFlush(fakeEnv); flushed.length = 0;
const missVar = await cardImageFor(fakeEnv, "var", card, "mustcover", false, null, "caption");
check("(b) template missing (fetch 404): text-only '' returned", missVar === "", JSON.stringify(missVar));
const missKaiky = await cardImageFor(fakeEnv, "var", kaiky, "mustcover", false, null, "caption");
check("(b) template missing (Kaiky, fetch 404): text-only '' returned", missKaiky === "", JSON.stringify(missKaiky));
await guardFlush(fakeEnv);
const logged = flushed.flatMap(([, v]) => { try { return JSON.parse(v); } catch { return []; } });
check("(b) guard log carries var_card_missing (loud fail)", logged.some((l) => l.what === "var_card_missing"), JSON.stringify(logged).slice(0, 300));
check("(b) guard log carries NO emerald_card_fail for the var path", !logged.some((l) => l.what === "emerald_card_fail"), JSON.stringify(logged).slice(0, 300));
check("(b) guard log carries NO goal/legacy URL fallback", !logged.some((l) => /legacy/.test(l.what || "")), JSON.stringify(logged).slice(0, 300));
globalThis.fetch = realFetch;

// ---- (d) no regression ----
for (const kind of ["goal", "ht", "red", "ko", "ft"]) {
  const got = await cardImageFor(fakeEnv, kind, noStats, "test", true, null, "");
  check(`(d) dry ${kind}: cardImageFor equals emeraldCardUrl`, got === emeraldCardUrl(kind, noStats), String(got).slice(0, 120));
}
const envLegacy = { CARD_TEMPLATE: "legacy" };
for (const kind of ["goal", "ht", "red", "ko", "ft"]) {
  const got = await cardImageFor(envLegacy, kind, noStats, "test", true, null, "");
  check(`(d) legacy ${kind}: URL equals cardUrl output`, got === cardUrl(kind, noStats), String(got).slice(0, 120));
}
const penOut = await cardImageFor(fakeEnv, "pen", noStats, "test", true, null, "caption");
check("(d) pen kind (BL-04E Q6 pen slot): dry returns kahwa_emerald_pen URL", typeof penOut === "string" && penOut.includes("kahwa_emerald_pen"), JSON.stringify(penOut));

console.log(`\nVAR-CARD-SLOT: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
