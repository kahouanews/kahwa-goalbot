// PR #5 (cards radical fix, 2026-11-28): crestless retry + one xurlBig
// chunk-upload retry.
// (1) xurlBig retries a failed chunk upload ONCE (transient Cloudinary
//     failure); no retry on subrequest-budget errors; persistent failure
//     still throws xurl_chain_fail.
// (2) emeraldLineupsUrl opts.noCrests skips crest resolution entirely —
//     zero crest fetches, layers build clean (emCrest no-ops on null).
// The lineupRun__0 glue (rebuild without crests on validate_empty) is
// fail-safe by construction: it sits inside the existing try/catch, so a
// failure there can only keep the card text-only (the status quo), never
// break a working card; the full suite's existing lineup tests cover the
// normal path.
// Run: node test-lineup-retry-2026-11-28.mjs
import { xurlBig, emeraldLineupsUrl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

// 65 layers x 100 chars = ~6.5K joined -> xurlSplit gives exactly 2 chunks
// -> exactly 1 chunk upload on the success path.
const LAYERS = Array.from({ length: 65 }, (_, i) => "l_text:" + "A".repeat(93));
const env = { STATE: { get: async () => null, put: async () => {}, delete: async () => {} } };

// == A. xurlBig retry ==
console.log("== A. xurlBig chunk-upload retry ==");
{
  let uploads = 0;
  globalThis.fetch = async (u) => {
    if (String(u).includes("api.cloudinary.com")) { uploads++; return uploads === 1 ? new Response("err", { status: 500 }) : jsonResp({ public_id: "kahwa_br/retry_test" }); }
    return new Response("{}", { status: 404 });
  };
  const url = await xurlBig("lineups", LAYERS, "kahwa_emerald_lineups", "w_1080");
  check("upload fails once then succeeds -> URL returned", typeof url === "string" && url.includes("kahwa_br/retry_test"), String(url).slice(0, 120));
  check("exactly 2 upload calls (1 + 1 retry)", uploads === 2, "uploads=" + uploads);
}
{
  let uploads = 0;
  globalThis.fetch = async (u) => {
    if (String(u).includes("api.cloudinary.com")) { uploads++; throw new Error("Too many subrequests by single Worker invocation"); }
    return new Response("{}", { status: 404 });
  };
  let threw = null;
  try { await xurlBig("lineups", LAYERS, "kahwa_emerald_lineups", "w_1080"); } catch (e) { threw = e; }
  check("budget error -> throws the budget error (no retry)", !!threw && /Too many subrequests/.test(String(threw && threw.message)), String(threw && threw.message));
  check("budget error -> exactly 1 upload call", uploads === 1, "uploads=" + uploads);
}
{
  let uploads = 0;
  globalThis.fetch = async (u) => {
    if (String(u).includes("api.cloudinary.com")) { uploads++; return new Response("err", { status: 500 }); }
    return new Response("{}", { status: 404 });
  };
  let threw = null;
  try { await xurlBig("lineups", LAYERS, "kahwa_emerald_lineups", "w_1080"); } catch (e) { threw = e; }
  check("persistent 500 -> throws xurl_chain_fail", !!threw && /xurl_chain_fail/.test(String(threw && threw.message)), String(threw && threw.message));
  check("persistent 500 -> exactly 2 upload calls (1 + 1 retry)", uploads === 2, "uploads=" + uploads);
}
{
  let uploads = 0;
  globalThis.fetch = async (u) => {
    if (String(u).includes("api.cloudinary.com")) { uploads++; return jsonResp({ public_id: "kahwa_br/ok_test" }); }
    return new Response("{}", { status: 404 });
  };
  const url = await xurlBig("lineups", LAYERS, "kahwa_emerald_lineups", "w_1080");
  check("success path unchanged -> 1 upload, URL carries the base", typeof url === "string" && url.includes("kahwa_br/ok_test") && uploads === 1, String(url).slice(0, 120) + " uploads=" + uploads);
}

// == B. emeraldLineupsUrl noCrests ==
console.log("== B. emeraldLineupsUrl noCrests ==");
const xi = (tag) => Array.from({ length: 11 }, (_, i) => ({ n: tag + " لاعب " + (i + 1), j: i + 1, pos: i === 0 ? "GK" : i < 5 ? "DF" : i < 8 ? "MF" : "FW" }));
const luData = { lg: "دوري أبطال إفريقيا", date: "2026-11-28T16:00:00.000Z", label: "official",
  home: { en: "Zamalek SC", ar: "الزمالك", formation: "4-2-3-1", coach: "معتمد جمال", xi: xi("زمالك") },
  away: { en: "Club Africain", ar: "الإفريقي", formation: "4-4-2", coach: "مدرب", xi: xi("إفريقي") } };
{
  let total = 0, uploads = 0;
  globalThis.fetch = async (u) => {
    total++;
    if (String(u).includes("api.cloudinary.com")) { uploads++; return jsonResp({ public_id: "kahwa_br/lu_test" }); }
    return new Response("{}", { status: 404 });
  };
  const url = await emeraldLineupsUrl(env, luData, { noCrests: true });
  check("noCrests -> URL returned (chained base = uploaded public_id)", typeof url === "string" && url.includes("kahwa_br/lu_test"), String(url).slice(-80));
  check("noCrests -> exactly 1 fetch total (the upload only)", total === 1 && uploads === 1, "total=" + total + " uploads=" + uploads);
}
{
  let total = 0, uploads = 0;
  globalThis.fetch = async (u) => {
    total++;
    if (String(u).includes("api.cloudinary.com")) { uploads++; return jsonResp({ public_id: "kahwa_br/lu_test" }); }
    return new Response("{}", { status: 404 });
  };
  const url = await emeraldLineupsUrl(env, luData);
  check("default -> URL returned (chained base = uploaded public_id)", typeof url === "string" && url.includes("kahwa_br/lu_test"), String(url).slice(-80));
  check("default -> crest resolution attempted (fetches beyond the upload)", total > 1 && uploads === 1, "total=" + total + " uploads=" + uploads);
}
globalThis.fetch = realFetch;

console.log(`\nlineup-retry-2026-11-28: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
