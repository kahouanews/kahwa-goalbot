// v93 (2026-11-17, ~23:16 CET): ActivePieces overflow was a FALSE POSITIVE — the goalbot's AP calls
// never reached the flow and never could have posted, for TWO independent reasons:
// (1) WRONG WEBHOOK URL: wrangler.toml AP_WEBHOOK pointed at ykuVqQRUO10wye1zEZxHw, but the only
//     flow ("Kahwa Publish") has live webhook 7oxZN8zM9XynmeiL3A9ux (suffix = flow id). AP's endpoint
//     answers HTTP 200 for ANY POST ("request received"), so the worker logged "failover_posted via
//     activepieces" while nothing ran. Proven: project Runs Nov 9-17 = exactly ONE run (Nov 14, a manual
//     curl test with empty body); NO runs on Nov 17, so the 3 FT posts sent ~21:56-21:58 CET never executed.
// (2) WRONG PAYLOAD SHAPE: the worker sent {message, image}, but the flow reads body.text (Message),
//     body.image_url (Link) and routes on body.target_page === "Kahwa sports" (case-insensitive).
//     Without target_page the Router takes the empty Otherwise branch and the run still "succeeds"
//     with no post and no error — exactly what the Nov 14 run did.
// Fix: correct URL in wrangler.toml + payload {target_page:"Kahwa sports", text, image_url} at all 3
// AP call sites (foPost, feed loop, koPublish). Make's {message, image, source} payload is UNCHANGED
// (Make expects that shape) — this test asserts AP sites only.
// (2026-11-19 Make verification fix: all AP/Make webhook calls now go through makeAccept,
// which returns {accepted, postId} and never treats a 2xx as a verified publish. The payload
// shapes below are UNCHANGED — only the call is routed through makeAccept.)
import { readFileSync } from "node:fs";
let pass = 0, fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + "  " + name); cond ? pass++ : fail++; };

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const toml = readFileSync(new URL("./wrangler.toml", import.meta.url), "utf8");

// (1) correct webhook URL, wrong one gone
ok("wrangler.toml AP_WEBHOOK is the flow's live webhook (7oxZN8zM9XynmeiL3A9ux)",
  toml.includes('AP_WEBHOOK = "https://cloud.activepieces.com/api/v1/webhooks/7oxZN8zM9XynmeiL3A9ux"'));
ok("wrong webhook id ykuVqQRUO10wye1zEZxHw appears nowhere",
  !src.includes("ykuVqQRUO10wye1zEZxHw") && !toml.includes("ykuVqQRUO10wye1zEZxHw"));

// (2) all AP webhook sites send the flow's payload shape (via makeAccept since 2026-11-19)
const apFetches = src.split("makeAccept(env, env.AP_WEBHOOK").slice(1);
ok("exactly 3 AP webhook call sites (via makeAccept)", apFetches.length === 3);
apFetches.forEach((chunk, i) => {
  const body = chunk.slice(0, chunk.indexOf("});"));
  ok(`AP site ${i + 1} sends target_page "Kahwa sports"`, body.includes('target_page: "Kahwa sports"'));
  ok(`AP site ${i + 1} sends text:`, /text:\s*(text|ar)\b/.test(body));
  ok(`AP site ${i + 1} sends image_url:`, /image_url:\s*(image|ev\.image)/.test(body));
  ok(`AP site ${i + 1} does NOT send the old {message, image} shape`, !body.includes("message:"));
});

// (3) Make payload untouched (Make expects {message, image, source}).
// Split on "makeAccept(env, env.MAKE_WEBHOOK, " (with comma) so MAKE_WEBHOOK2/3 are not counted.
const makeFetches = src.split("makeAccept(env, env.MAKE_WEBHOOK, ").slice(1);
ok("exactly 3 Make webhook call sites (unchanged, via makeAccept)", makeFetches.length === 3);
ok("Make sites still send {message, image, source}",
  makeFetches.every((c) => c.slice(0, 400).includes("message:") && c.slice(0, 400).includes("source:")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
