// test-reslice-w21-wg41-f01-2026-12-01.mjs — wg41-F01: cxChain's guard loop
// double-decoded layer text UNGUARDED, so a '%' in a layer (cenc '%' ->
// '%25') threw URIError out of cxChain. Patched: mirror the t2Render
// g125 F3 guard — undecodable layer -> {err: "guard layer undecodable"}.
// (A) FAILs on pristine (throws), PASSes patched; (B)/(C) pins pass on both.
// Run: node test-reslice-w21-wg41-f01-2026-12-01.mjs (exit 1 on any FAIL)
import { cxChain } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
const layer = (txt) => `l_text:Cairo@google_30_700:${txt},co_rgb:FFFFFF/fl_layer_apply,g_center,x_0,y_0`;

// (A) '%' in layer text (cenc form: "100%25") -> patched {err}, pristine throws URIError
{
  globalThis.fetch = async () => jsonResp({ public_id: "cxm_ok" });
  let r, threw = null;
  try { r = await cxChain({}, "kahwa_br/cxm_qual_v2", [layer("فريق 100%25")], "cxm"); } catch (e) { threw = e; }
  check("(A) '%' layer -> {err: 'guard layer undecodable'} (not a throw)", !threw && r && r.err === "guard layer undecodable",
    threw ? "threw " + threw.constructor.name + ": " + threw.message : JSON.stringify(r));
  globalThis.fetch = realFetch;
}
// (B) pin: plain Arabic layer still renders
{
  globalThis.fetch = async () => jsonResp({ public_id: "cxm_ok" });
  let r, threw = null;
  try { r = await cxChain({}, "kahwa_br/cxm_qual_v2", [layer("ليفربول")], "cxm"); } catch (e) { threw = e; }
  check("(B) plain layer -> card + story", !threw && r && typeof r.card === "string" && r.card.includes("cxm_ok") && typeof r.story === "string",
    threw ? "threw " + threw.message : JSON.stringify(r));
  globalThis.fetch = realFetch;
}
// (C) pin: a space in the original text (cenc form "%20") survives the guard's
// double decode intact — the guard sees the Cloudinary-rendered text, not a
// silently mis-decoded one ("ليفربول الكبير", not "ليفربول%20الكبير")
{
  globalThis.fetch = async () => jsonResp({ public_id: "cxm_ok" });
  let r, threw = null;
  try { r = await cxChain({}, "kahwa_br/cxm_qual_v2", [layer("ليفربول%20الكبير")], "cxm"); } catch (e) { threw = e; }
  check("(C) 'ليفربول%20الكبير' layer -> card (space survives the double decode)", !threw && r && typeof r.card === "string" && r.card.includes("cxm_ok"),
    threw ? "threw " + threw.message : JSON.stringify(r));
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
