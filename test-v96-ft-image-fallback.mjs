// v96 — JSK 2-0 USMA FT lost (2026-11-19 22:08 CET): the goalbot attempted the
// full-time post and it FAILED, never published. ?sstat lastErr: "media fetch 400";
// ?zstat lastErr: "timeout status pending; delete 200".
//
// ROOT CAUSE (proven by live fetch, NOT the crest): the FT card URL is a Cloudinary
// transformation on l7scqr2u whose l_text layers reference the raw font CairoBold.ttf.
// The 18 Nov migration copied 79/79 image bases rilfrzt6 -> l7scqr2u but NOT the raw
// font: /raw/upload/CairoBold.ttf is 404 on l7scqr2u (200 on rilfrzt6, where the
// identical card URL renders 200). Cloudinary answers the card URL with 400
// "Unknown or invalid referenced raw CairoBold.ttf of type authenticated", so the
// image legs (woop/shapeless) throw "media fetch 400" and the post dies. The
// crest-miss (both teams "crest-miss espn" at 19:34Z) is NOT the cause: a card with
// no crests carries no l_fetch crest layer at all (asserted below).
//
// FIX: warmCard (which only verified crest cards and fell back to another broken
// card) is replaced by firstGoodImage: the image is verified BEFORE publishing and
// falls back down [card, crest-less card, SELF_URL static, monobb558 static], then
// to "" (text-only). A broken card can never kill a post again. Applied at all
// three image choke points (feed, kickoff, must-cover). Text format + caps unchanged.
import { toArabic, getCard, cardUrl, firstGoodImage } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// --- reproduce the incident card: JSK 2-0 USMA FT, crest-miss (no hcr/acr) ---
const raw = "🏁 FULLTIME. JS Kabylie 2\u20130 USM Alger. Algerian Ligue 1";
const ar = toArabic(raw, "mustcover");
check("FT caption is the lost post's text", typeof ar === "string" && ar.startsWith("🏁 نهاية المباراة بفوز شبيبة القبائل على اتحاد العاصمة"), JSON.stringify(ar && ar.slice(0, 60)));
const card = getCard();
check("CARD has no crests (crest-miss state)", card && !card.hcr && !card.acr, JSON.stringify(card && { hcr: card.hcr, acr: card.acr }));
const url = cardUrl("ft", card);
check("card URL carries the Cairo@google font layers", url.includes("l_text:Cairo@google_"), url.slice(0, 120));
check("card URL has NO l_fetch crest layer (crest-miss injects nothing broken)", !url.includes("l_fetch:"), url.slice(0, 200));
check("card URL is the l7scqr2u FT card", url.startsWith("https://res.cloudinary.com/l7scqr2u/image/upload/") && url.endsWith("/q_87/kahwa_ft_dev1.jpg"), url.slice(-60)); // 2026-11-21 dev-1: FT base is kahwa_ft_dev1 (baked navy comp band); kahwa_ft untouched

// --- stub fetch: Cloudinary card URLs 400 (the live font error), statics per live state ---
const realFetch = globalThis.fetch;
const JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).buffer; // minimal real JPEG header (FF D8 FF E0 + JFIF)
const imgOk = { ok: true, status: 200, headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? "image/jpeg" : null) }, arrayBuffer: async () => JPEG_MAGIC }; // 2026-11-22: firstGoodImage now validates magic bytes, so the stub must carry real JPEG bytes
const imgCorrupt = { ok: true, status: 200, headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? "image/jpeg" : null) }, arrayBuffer: async () => new Uint8Array([0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd, 0x00, 0x10, 0x4a, 0x46]).buffer }; // live monobb558 /img/*.jpg: 200 + image/jpeg header, but U+FFFD-mangled bytes (not a JPEG)
const err400 = { ok: false, status: 400, headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? "application/json; charset=UTF-8" : null) } };
const err404 = { ok: false, status: 404, headers: { get: () => "text/plain" } };
const SELF = "https://kahwa-goalbot.tffhjhfxdguu.workers.dev/img/ft.jpg"; // live SELF_URL: /img/ft.jpg 404s
const MONO = "https://kahwa-goalbot.monobb558.workers.dev/img/ft.jpg"; // known-good static (live 200)
const plain = { ...card }; delete plain.hcr; delete plain.acr; delete plain.stats;
const plainUrl = cardUrl("ft", plain);

// 1) incident replay (2026-11-22 update): card 400s, SELF static 404s, monobb558 static 200s BUT its bytes are corrupt (live-verified 22 Nov: U+FFFD header, not a JPEG) -> rejected, text-only, post proceeds instead of dying on every media leg (Mbappe pen 39')
globalThis.fetch = async (u) => (String(u).includes("res.cloudinary.com") ? err400 : String(u).includes("monobb558") ? imgCorrupt : err404);
check("incident replay: corrupt monobb558 static is rejected -> text-only (\"\")", (await firstGoodImage([url, plainUrl, SELF, MONO])) === "");

// 1b) healthy static still works: monobb558 static returns real JPEG bytes -> static image, post proceeds
globalThis.fetch = async (u) => (String(u).includes("res.cloudinary.com") ? err400 : String(u).includes("monobb558") ? imgOk : err404);
check("broken card falls back to a HEALTHY monobb558 static image", (await firstGoodImage([url, plainUrl, SELF, MONO])) === MONO);

// 2) last resort: everything fails -> "" (text-only), post proceeds instead of throwing
globalThis.fetch = async () => err400;
check("all candidates fail -> text-only (\"\")", (await firstGoodImage([url, plainUrl, SELF, MONO])) === "");

// 3) healthy card: first candidate returned unchanged (no behaviour change)
globalThis.fetch = async () => imgOk;
check("healthy card: first candidate returned unchanged", (await firstGoodImage([url, plainUrl, SELF, MONO])) === url);

// 4) warmCard's q_86 retry preserved: q_87 400s, q_86 200s -> q_86 variant
globalThis.fetch = async (u) => (String(u).includes("/q_86/") ? imgOk : err400);
const q86 = url.replace("/q_87/", "/q_86/");
check("q_87 fails but q_86 works -> q_86 variant", (await firstGoodImage([url])) === q86);

// 5) falsy/empty candidates are skipped, not fetched
let fetched = 0;
globalThis.fetch = async () => { fetched++; return imgOk; };
check("empty candidates skipped", (await firstGoodImage(["", null, undefined, MONO])) === MONO && fetched === 1, "fetched=" + fetched);

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
