// test-perfile-g125-t2render-2026-11-30.mjs — g125: t2Render must fail CLOSED,
// never throw out of the Cloudinary chain and never loop forever.
//
// F1 (B): a fetch-level throw (network/DNS) inside the upload helper escaped
//   t2Render — neither caller (t2Publish legacy branch, t2RoundAlbum) catches
//   it, so the whole table2Tick aborted and every later league lost its slot
//   (cron slot logs table2_throw; /table2 returns 500). Fix: the upload
//   helper returns null on a fetch throw, so the existing
//   {err: "cloudinary chain step N"} path handles it like any other failure.
// F2 (C, latent): a single layer >= 5460 chars left the chunk empty, so the
//   chunk index never advanced and the chain uploaded forever (unbounded
//   Cloudinary calls). No current t2Layers output reaches that length (longest
//   real layer is a few hundred chars), but the loop itself was unbounded.
//   Fix: send an oversize layer alone instead of looping on an empty chunk.
// F3 (C, latent): a '%' in layer text (cenc '%' -> '%25') made the double
//   decodeURIComponent throw URIError, aborting the tick with no guard line.
//   No current producer emits '%' (team names, zone labels, dates, numbers),
//   but the guard loop must not throw. Fix: undecodable layer -> {err}.
// F1-A / F2-A / F3-A FAIL on baseline a0d04e03, PASS fixed. The -B/-C cases
// are pins that pass on both (behaviour that must not change).
//
// No live network: global fetch is stubbed per case. Real t2Layers builds
// the layer lists from a one-row table (the oversize / '%' cases ride on a
// crafted team name, which t2Layers emits verbatim as one l_text layer).
// Run: node test-perfile-g125-t2render-2026-11-30.mjs  (exit 1 on any FAIL)
import * as W from "./worker.js";
const { t2Render } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const C = { key: "eng.1", uefa: false, ar: "الدوري الإنجليزي", lg: "eng.1" };
const row = (ar) => ({ id: "1", ar, rank: 1, P: 4, W: 3, D: 1, L: 0, GF: 8, GA: 4, GD: 4, PTS: 10, note: "", logo: "" });
const T = (ar) => ({ rows: [row(ar)], n: 4 });

// F1-A: fetch throws -> {err}, not a rejection
{
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  let r, threw = null;
  try { r = await t2Render({}, C, T("ليفربول"), "round"); } catch (e) { threw = e; }
  check("F1-A fetch throw -> {err: cloudinary chain step 1}", !threw && r && r.err === "cloudinary chain step 1", threw ? "threw " + threw.constructor.name + ": " + threw.message : JSON.stringify(r));
}
// F1-B pin: non-ok JSON without public_id -> {err} (unchanged)
{
  globalThis.fetch = async () => ({ json: async () => ({}) });
  let r, threw = null;
  try { r = await t2Render({}, C, T("ليفربول"), "round"); } catch (e) { threw = e; }
  check("F1-B no public_id -> {err: cloudinary chain step 1}", !threw && r && r.err === "cloudinary chain step 1", threw ? "threw " + threw.message : JSON.stringify(r));
}
// F1-C pin: happy path -> {card, story} (unchanged)
{
  globalThis.fetch = async () => ({ json: async () => ({ public_id: "t2c_ok" }) });
  let r, threw = null;
  try { r = await t2Render({}, C, T("ليفربول"), "round"); } catch (e) { threw = e; }
  check("F1-C happy path -> card + story", !threw && r && typeof r.card === "string" && r.card.includes("t2c_ok") && r.layers === 12 && r.steps === 1, threw ? "threw " + threw.message : JSON.stringify(r));
}
// F2-A: one oversize layer -> bounded uploads, card returned (never loops).
// The stub returns a public_id, as real Cloudinary does for the empty-chunk
// URL (which IS the base image itself): on baseline the empty chunk keeps
// succeeding, i never advances, and the watchdog fires after 10 uploads.
{
  let calls = 0;
  globalThis.fetch = async () => { calls++; if (calls > 10) throw new Error("WATCHDOG: >10 uploads, loop did not terminate"); return { json: async () => ({ public_id: "t2c_" + calls }) }; };
  let r, threw = null;
  try { r = await t2Render({}, C, T("النادي الرياضي ".repeat(500)), "round"); } catch (e) { threw = e; } // one 42k-char layer: guard-clean (repeated phrase, no typo flag), chunked alone
  check("F2-A oversize layer -> bounded uploads + card", !threw && r && typeof r.card === "string" && calls < 10, threw ? "threw " + threw.message + " calls=" + calls : JSON.stringify(r) + " calls=" + calls);
}
// F3-A: '%' in layer text -> {err: guard layer undecodable}, not a throw
{
  globalThis.fetch = async () => ({ json: async () => ({ public_id: "t2c_ok" }) });
  let r, threw = null;
  try { r = await t2Render({}, C, T("فريق 100%"), "round"); } catch (e) { threw = e; }
  check("F3-A '%' layer -> {err: guard layer undecodable}", !threw && r && r.err === "guard layer undecodable", threw ? "threw " + threw.constructor.name + ": " + threw.message : JSON.stringify(r));
}
// F3-B pin: plain layer text still renders (unchanged)
{
  globalThis.fetch = async () => ({ json: async () => ({ public_id: "t2c_ok" }) });
  let r, threw = null;
  try { r = await t2Render({}, C, T("ليفربول"), "round"); } catch (e) { threw = e; }
  check("F3-B plain layer -> card + story", !threw && r && typeof r.card === "string" && r.card.includes("t2c_ok"), threw ? "threw " + threw.message : JSON.stringify(r));
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
