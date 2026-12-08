// Sports-audit regression tests — Tue 2026-11-24 morning audit (33 posts).
//
// (a) JSK–MCA FT scorers: the feed's Mahious 85' goal post already carried
// the WRONG scoreline (1–1; the true score at 85' was 1–0), so the old
// scorersBlock keyed by scoreline collapsed Mahious into Benkhemassa's 87'
// post and the FT got NO scorers from the feed. Keying by goal identity
// (minute + credited team + scorer) keeps both goals.
// (b) Amputee WC final FT duplicate: the manual:ft list lives 5 days but
// the posted marker lived 24h, so the first tick after the marker expired
// re-posted the FT (24 Nov 03:08:47Z, 24h01m after the original). Posted
// entries are now pruned from the list, and the marker lives 5 days.
// (c) Card threading: the FT card rendered a stale goal card (0–1 + Mahious
// only) under a 1–1 caption because the module-level CARD is shared across
// concurrent invocations and the missed-goal sweep's toArabic calls replace
// it. Cards are now captured with the caption and threaded explicitly.
// (d) mustCover goals: NO settle hold — a 2-minute hold was tried and
// REVERTED the same day: it broke 11 tests in test-dup-goal-fix (mustCover
// is a FAST backup, FotMob ~1 min; the suite's contract is immediate posting
// at the goal minute). A transient FotMob minute (Mahious first seen at 84',
// corrected to 85') has no signal at post time; the error self-corrects in
// the FT post, which already carries the right minute via the posted-minutes
// mechanism (2026-11-23, item 1). This check pins the revert.
import { scorersBlock, manualFtTick, toArabic } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const src = readFileSync("./worker.js", "utf-8");
const TODAY = new Date().toISOString().slice(0, 10);
const realFetch = globalThis.fetch;

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const Z_OK = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };

// ---------- (a) scorersBlock: wrong scoreline on a goal post keeps both goals ----------
// The real actor posts of 2026-11-23 (algeria.goalbot.dev): Mahious 85' (pen)
// already reads 1–1 (wrong — the score was 1–0 then); Benkhemassa 87' reads 1–1.
{
  const texts = [
    "A. Mahious 85' — Goal for JS Kabylie (penalty). JS Kabylie 1–1 MC Alger. Algerian Ligue 1",
    "M. Benkhemassa 87' — Goal for MC Alger. JS Kabylie 1–1 MC Alger. Algerian Ligue 1",
  ];
  const sc = { home: "JS Kabylie", away: "MC Alger", hs: "1", as: "1", league: "Algerian Ligue 1" };
  const blk = scorersBlock(texts, sc, null);
  check("scorersBlock keeps BOTH goals despite the wrong 1–1 scoreline on the Mahious post", blk !== "" && blk.includes("محيوس") && blk.includes("بن خماسة"), "got: " + JSON.stringify(blk));
  check("scorersBlock keeps both minutes 85' and 87'", blk.includes("85'") && blk.includes("87'"), "got: " + JSON.stringify(blk));
  check("scorersBlock marks the Mahious penalty", blk.includes("ركلة جزاء"), "got: " + JSON.stringify(blk));
}

// ---------- (b) manual FT: live post, prune, and NO re-post after marker expiry ----------
{
  const env = makeEnv({ ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  const FT = { key: "amputee-final-ft-audit-2026-11-22", home: "Ghana", away: "Morocco", hs: 1, as: 0, comp: "Amputee World Cup", round: "Final", date: "2026-11-22", kind: "ft", status: "FT" };
  await env.STATE.put("manual:ft", JSON.stringify([FT]));
  globalThis.fetch = async () => Z_OK;
  const out = await manualFtTick(env, false);
  check("live manual FT posts once", out.length === 1 && out[0].posted === true, JSON.stringify(out));
  check("live manual FT sets the posted marker", (await env.STATE.get("manual:ft:amputee-final-ft-audit-2026-11-22")) === "1");
  const listAfter = await env.STATE.get("manual:ft", "json");
  check("posted FT entry is PRUNED from the manual:ft list", Array.isArray(listAfter) && listAfter.length === 0, JSON.stringify(listAfter));
  // Simulate the 24h marker expiry that caused the 24 Nov duplicate: delete
  // the marker and run the tick again — the pruned list must NOT re-fire.
  await env.STATE.delete("manual:ft:amputee-final-ft-audit-2026-11-22");
  const out2 = await manualFtTick(env, false);
  check("after marker expiry, the pruned FT does NOT re-post", out2.length === 0, JSON.stringify(out2));
  globalThis.fetch = realFetch;
}

// ---------- (c) card threading + (d) settle hold: source-level wiring ----------
check("run() snapshots the card synchronously with the caption", src.includes("const card = CARD; // 2026-11-24 (sports audit, JSK–MCA FT card): snapshot"));
check("run() FT/HT branch re-asserts the score from the caption", src.includes("if (sc0 && card) { card.hs = sc0.hs; card.as = sc0.as; } // 2026-11-24 (sports audit, JSK–MCA FT card)"));
check("mcPublish takes an explicit cardObj and prefers it over global CARD", src.includes("async function mcPublish(env, ar, kind, top, ev, claimKey, dry, cardObj, score = \"\", goalMinStr = \"\", token = null)") && src.includes("const card = cardObj || CARD;")); // 2026-11-27 (audit E1): + optional score param; 2026-11-29 (Auxerre fix): + trailing token = null (stale-owner commit check)
check("manual:ft marker TTL is 5 days (not 24h)", src.includes('claimKey.startsWith("manual:ft:") ? 86400 * 5 : 86400'));
check("manualFtTick prunes posted entries from the list", src.includes("const kept = list.filter((x) => !postedKeys.has(`manual:ft:${x.key || [x.home, x.away, x.date].join(\"|\")}`));"));
check("mustCover FT passes its captured card to mcPublish", src.includes("mcPublish(env, ar, \"ft\", top, ev, `mcft:${rec.fmId}`, dry, fcard, hs + \"-\" + as)")); // 2026-12-08 (Q-071): FT site :11874 passes the header score, no token; the :12222 FT site passes score + token
check("mustCover HT passes its captured card to mcPublish", src.includes("mcPublish(env, ar, \"ht\", top, ev, key, dry, hcard, hs + \"-\" + as, token)")); // 2026-12-08 (Q-071): HT site :12418 passes header score + token
check("mustCover goal passes its captured card to mcPublish", src.includes("mcPublish(env, ar, \"goal\", top, ev, key, dry, gcard, h + \"-\" + a, min, token)")); // 2026-11-27 (audit E1): + frozen post-goal score; (P1-18): + goal minute for the canonical key; 2026-12-08 (Q-071): goal site :12365 also passes token
check("missed-goal sweep passes its captured card to mcPublish", src.includes("mcPublish(env, sar, \"goal\", top, ev, skey, dry, scard, sh + \"-\" + sa, smin, token)")); // 2026-11-27 (audit E1): + frozen post-goal score; (P1-18): + goal minute for the canonical key; 2026-12-08 (Q-071): sweep site :12154 also passes token
check("NO blanket settle hold on mustCover goals (reverted 2026-11-24 — breaks the fast-backup contract, see worker.js note)", !src.includes('skip: "unsettled"'));
check("scorersBlock keys by goal identity (minute + team + scorer)", src.includes("byGoal.set(`${g.min}|${teamKey(g.team).k}|${playerKey(g.p || \"\")}`, g);"));

// ---------- (e) the live Mahious minute: toArabic of the corrected 85' goal ----------
{
  const g = "GOAL! 85' — A. Mahious scores for JS Kabylie (pen). JS Kabylie 1–0 MC Alger. Algerian Ligue 1";
  const ar = await toArabic(g, "algeria.goalbot.dev");
  check("corrected Mahious 85' (pen) goal builds with the penalty", ar !== null && ar.startsWith("⚽") && ar.includes("85") && (ar.includes("ركلة جزاء") || ar.includes("ض.ج") || ar.includes("جزاء")), "got: " + (ar || "null").slice(0, 120));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
