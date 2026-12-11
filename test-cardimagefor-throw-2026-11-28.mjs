// 3b-i-1 P0 (Fable chunk 2, F-wave round 2 batch 1-D): the VAR and POTW/TOTW
// branches of cardImageFor sit OUTSIDE the outer try (worker L3706) and their
// catches rethrow non-budget errors (`throw e`, L3686/L3700), while the generic
// emerald branch degrades the same errors to "" via the outer catch (L3725).
// A non-budget error escaping the VAR branch crashes the caller instead of
// degrading to text-only.
//
// Exact trigger pinned here (verified live on unpatched f0137932): a null card
// reaches the VAR branch's unguarded `card.hcr` read (L3688) AFTER the card
// URL validated — varCardUrl(null) builds a score-only URL, firstGoodImage
// returns it, then `card.hcr` throws TypeError. The generic branch degrades
// the SAME null card to "" (its `card.hcr` read is inside the outer try).
// The POTW/TOTW branch is the same shape (same outer-try gap, same `throw e`);
// its builders are placeholders returning "" today (potwCardUrl/totwCardUrl),
// so it early-returns before any throw site — the test pins that it never
// throws and stays "" so the shared outer try protects it when templates land.
//
// Budget signal (must NOT change): a subrequest-budget error from
// firstGoodImage still returns the UNVALIDATED card URL (inner catch,
// card_validate_budget) — no caller depends on a throw from cardImageFor:
// the awards call sites swallow all throws (L4703/L4781 `catch { image = "" }`)
// and the ko/mustcover sites log card_build_throw; the budget behaviour is the
// inner-catch return-image, which the fix preserves untouched.
// No network: fetch is stubbed; guard log captured via an in-memory STATE stub.
import { cardImageFor, varCardUrl, emeraldCardUrl, cardUrl, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const jpegFetch = async () => ({ ok: true, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => JPEG.buffer });

const flushed = [];
const fakeEnv = { CARD_TEMPLATE: "emerald", STATE: { get: async () => "[]", putBatched: async (k, v) => { flushed.push([k, v]); } } };
const guardWhats = async () => { await guardFlush(fakeEnv); const out = flushed.flatMap(([, v]) => { try { return JSON.parse(v); } catch { return []; } }); flushed.length = 0; return out.map((l) => l.what); };

// Shared fixture: Santos 0-2 Gremio (Amuzu 14'), same as test-var-card-slot.
const card = {
  home: "سانتوس", away: "غريميو", hs: "0", as: "2",
  sub: "فرانسيس أموزو (غريميو) في الدقيقة 14",
  lg: "الدوري البرازيلي", homeEn: "Santos", awayEn: "Gremio", lgEn: "Serie A",
  goal: { min: "14", player: "فرانسيس أموزو", team: "غريميو", teamEn: "Gremio", side: "right", own: false },
  hcr: { u: "https://example.com/crest-santos.png" }, acr: { u: "https://example.com/crest-gremio.png" },
};
const uVar = varCardUrl(card);

// ---- (A) DISCRIMINATING: VAR + null card, validated image ----
// Pre-fix: throws TypeError (card.hcr, L3688, outside the outer try).
// Post-fix: degrades to "" via the shared outer catch.
{
  globalThis.fetch = jpegFetch;
  await guardFlush(fakeEnv); flushed.length = 0;
  let threw = null, result = undefined;
  try { result = await cardImageFor(fakeEnv, "var", null, "mustcover", false, null, "caption"); }
  catch (e) { threw = e; }
  check("(A) VAR + null card: does NOT throw", threw === null, threw ? String(threw && threw.message || threw) : "");
  check("(A) VAR + null card: degrades to text-only ''", result === "", JSON.stringify(result));
  const whats = await guardWhats();
  check("(A) VAR + null card: outer catch logs var_card_missing (BL-06 rename)", whats.includes("var_card_missing"), JSON.stringify(whats));
}

// ---- (B) Parity control: generic branch degrades the SAME null card ----
{
  globalThis.fetch = jpegFetch;
  await guardFlush(fakeEnv); flushed.length = 0;
  let threw = null, result = undefined;
  try { result = await cardImageFor(fakeEnv, "goal", null, "mustcover", false, null, "caption"); }
  catch (e) { threw = e; }
  check("(B) goal + null card: does NOT throw (generic outer catch)", threw === null, threw ? String(threw && threw.message || threw) : "");
  check("(B) goal + null card: degrades to text-only ''", result === "", JSON.stringify(result));
}

// ---- (C) POTW/TOTW + null card: placeholder builders early-return "" ----
{
  globalThis.fetch = jpegFetch;
  let threw = null, rPotw = undefined, rTotw = undefined;
  try { rPotw = await cardImageFor(fakeEnv, "potw", null, "awards", false, null, "caption"); } catch (e) { threw = e; }
  try { rTotw = await cardImageFor(fakeEnv, "totw", null, "awards", false, null, "caption"); } catch (e) { threw = threw || e; }
  check("(C) potw/totw + null card: do NOT throw", threw === null, threw ? String(threw && threw.message || threw) : "");
  check("(C) potw + null card: text-only '' (placeholder template)", rPotw === "", JSON.stringify(rPotw));
  check("(C) totw + null card: text-only '' (placeholder template)", rTotw === "", JSON.stringify(rTotw));
}

// ---- (D) POTW/TOTW with real cards: still "" (placeholders), never throw ----
{
  globalThis.fetch = jpegFetch;
  let threw = null, rPotw = undefined, rTotw = undefined;
  try { rPotw = await cardImageFor(fakeEnv, "potw", { name: "Kylian Mbappé", club: "Real Madrid", round: 5 }, "awards", false, null, "caption"); } catch (e) { threw = e; }
  try { rTotw = await cardImageFor(fakeEnv, "totw", { xi: Array.from({ length: 11 }, (_, i) => ({ name: "P" + i, team: "Real Madrid", slot: "MF", rating: 8 })), round: 5 }, "awards", false, null, "caption"); } catch (e) { threw = threw || e; }
  check("(D) potw/totw with real cards: do NOT throw", threw === null, threw ? String(threw && threw.message || threw) : "");
  check("(D) potw with real card: text-only '' (placeholder template)", rPotw === "", JSON.stringify(rPotw));
  check("(D) totw with real card: text-only '' (placeholder template)", rTotw === "", JSON.stringify(rTotw));
}

// ---- (E) Budget signal preserved (VAR): budget error -> unvalidated URL ----
{
  globalThis.fetch = async () => { throw new Error("Too many subrequests by single Worker invocation"); };
  await guardFlush(fakeEnv); flushed.length = 0;
  let threw = null, result = undefined;
  try { result = await cardImageFor(fakeEnv, "var", card, "mustcover", false, null, "caption"); }
  catch (e) { threw = e; }
  check("(E) VAR budget error: does NOT throw", threw === null, threw ? String(threw && threw.message || threw) : "");
  check("(E) VAR budget error: returns the UNVALIDATED var URL (post with card)", result === uVar, String(result).slice(0, 120));
  const whats = await guardWhats();
  check("(E) VAR budget error: logs card_validate_budget", whats.includes("card_validate_budget"), JSON.stringify(whats));
  check("(E) VAR budget error: does NOT log emerald_card_fail", !whats.includes("emerald_card_fail"), JSON.stringify(whats));
}

// ---- (F) Non-budget fetch throw (VAR): degrades to "" via firstGoodImage ----
{
  globalThis.fetch = async () => { throw new TypeError("boom: fetch failed"); };
  await guardFlush(fakeEnv); flushed.length = 0;
  let threw = null, result = undefined;
  try { result = await cardImageFor(fakeEnv, "var", card, "mustcover", false, null, "caption"); }
  catch (e) { threw = e; }
  check("(F) VAR non-budget fetch throw: does NOT throw", threw === null, threw ? String(threw && threw.message || threw) : "");
  check("(F) VAR non-budget fetch throw: degrades to text-only ''", result === "", JSON.stringify(result));
  const whats = await guardWhats();
  check("(F) VAR non-budget fetch throw: logs var_card_missing", whats.includes("var_card_missing"), JSON.stringify(whats));
}

globalThis.fetch = realFetch;

// ---- (G) No regression: dry kinds + legacy pen ----
{
  for (const kind of ["goal", "ht", "red", "ko", "ft"]) {
    const got = await cardImageFor(fakeEnv, kind, card, "test", true, null, "");
    check(`(G) dry ${kind}: equals emeraldCardUrl`, got === emeraldCardUrl(kind, card), String(got).slice(0, 120));
  }
  const dryVar = await cardImageFor(fakeEnv, "var", card, "mustcover", true, null, "caption");
  check("(G) dry var: returns the var URL", dryVar === uVar, String(dryVar).slice(0, 150));
  const envLegacy = { CARD_TEMPLATE: "legacy" };
  const penOut = await cardImageFor(fakeEnv, "pen", card, "test", true, null, "caption");
  check("(G) pen kind (BL-04E Q6 pen slot): dry returns the kahwa_emerald_pen URL", typeof penOut === "string" && penOut.includes("kahwa_emerald_pen"), JSON.stringify(penOut));
  const legacyGoal = await cardImageFor(envLegacy, "goal", card, "test", true, null, "");
  check("(G) legacy goal dry: URL equals cardUrl output", legacyGoal === cardUrl("goal", card), String(legacyGoal).slice(0, 120));
}

console.log(`\nCARDIMAGEFOR-THROW: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
