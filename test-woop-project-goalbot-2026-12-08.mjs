// WoopSocial project/account check for the goalbot (2026-12-08).
// Usage: node test-woop-project-goalbot-2026-12-08.mjs [path-to-worker.js]
// (default: worker.js in the current directory.)
// Verifies the fix for the goalbot's dead WoopSocial leg (Q-073 finding 3):
// woopPost() and the /health probe called a monobb558-era projectId that
// does not exist in the org of the key now configured on the goalbot, so the
// leg 404s ("project not found"). The key itself is valid (401 vs 404,
// tested live 2026-12-08). The correct ids were verified live on the
// WoopSocial dashboard 2026-12-08 18:37 CET, signed in as
// tffhjhfxdguu@gmail.com: project "Kahwa Sports" (the ONLY project on the
// account), Sports Facebook account (CONNECTED). NO Haya Tech page is
// connected in this project or anywhere else on the account — no Haya id is
// invented here. The goalbot serves Sports via this leg, so the Sports
// account is the correct fallback; env.WOOP_PROJECT / env.WOOP_ACCOUNT
// still override when set (both vars are set live on kahwa-goalbot as plain
// vars; values unverifiable via API).
// The fix replaces the stale literals with named fallback constants at both
// use sites (woopPost + /health probe). Same pattern as PR #393 (worker
// gateway fix, merged 8 Dec 2026).
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

const PROJECT_ID = "191216853639495680";
const ACCOUNT_ID = "193159089465851904";
const STALE_PROJECT = "188444136934735872";
const STALE_ACCOUNT = "188444449943060480";
const NEWS_ID = "193290403296837632"; // connected, but not this leg's page
const workerPath = process.argv[2] || "worker.js";

function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name}() not found`);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) return src.slice(start, j + 1); }
  }
  throw new Error(`unbalanced braces in ${name}()`);
}

const failures = [];
function check(name, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!cond) failures.push(name);
}

const src = readFileSync(workerPath, "utf8");

// 1. The stale monobb558-era ids are gone from the whole file.
check("stale project id is gone from worker.js", !src.includes(STALE_PROJECT),
  src.includes(STALE_PROJECT) ? `still present (${src.split(STALE_PROJECT).length - 1}x)` : "absent");
check("stale account id is gone from worker.js", !src.includes(STALE_ACCOUNT),
  src.includes(STALE_ACCOUNT) ? `still present (${src.split(STALE_ACCOUNT).length - 1}x)` : "absent");

// 2. Named fallback constants hold the live-verified ids, each exactly once.
const pm = src.match(/const\s+WOOP_PROJECT_FALLBACK\s*=\s*"([^"]+)"/);
check("WOOP_PROJECT_FALLBACK constant is declared", !!pm, pm ? `value ${pm[1]}` : "missing");
check("project fallback is the live-verified project id", pm?.[1] === PROJECT_ID,
  pm ? `got ${pm[1]}` : "missing");
const am = src.match(/const\s+WOOP_ACCOUNT_FALLBACK\s*=\s*"([^"]+)"/);
check("WOOP_ACCOUNT_FALLBACK constant is declared", !!am, am ? `value ${am[1]}` : "missing");
check("account fallback is the live-verified Sports account id", am?.[1] === ACCOUNT_ID,
  am ? `got ${am[1]}` : "missing");
check("verified project id occurs exactly once in the file",
  src.split(`"${PROJECT_ID}"`).length - 1 === 1,
  `occurrences: ${src.split(`"${PROJECT_ID}"`).length - 1}`);
check("verified account id occurs exactly once in the file",
  src.split(`"${ACCOUNT_ID}"`).length - 1 === 1,
  `occurrences: ${src.split(`"${ACCOUNT_ID}"`).length - 1}`);

// 3. woopPost() sends env vars, falling back to the constants —
//    never a second literal id.
const postSrc = extractFn(src, "woopPost");
check("woopPost uses env.WOOP_ACCOUNT || WOOP_ACCOUNT_FALLBACK",
  /env\.WOOP_ACCOUNT\s*\|\|\s*WOOP_ACCOUNT_FALLBACK/.test(postSrc));
check("woopPost uses env.WOOP_PROJECT || WOOP_PROJECT_FALLBACK",
  /env\.WOOP_PROJECT\s*\|\|\s*WOOP_PROJECT_FALLBACK/.test(postSrc));
check("woopPost contains no literal 18-digit id",
  !/"\d{18}"/.test(postSrc), "an 18-digit literal remains in woopPost");

// 4. The /health probe (wooP) probes the same ids the publisher will use.
const wooIdx = src.indexOf('const wooP = timed("woop"');
check("/health woop probe exists", wooIdx >= 0);
if (wooIdx >= 0) {
  const probeSrc = src.slice(wooIdx, wooIdx + 1500);
  check("probe uses env.WOOP_PROJECT || WOOP_PROJECT_FALLBACK",
    /env\.WOOP_PROJECT\s*\|\|\s*WOOP_PROJECT_FALLBACK/.test(probeSrc));
  check("probe uses env.WOOP_ACCOUNT || WOOP_ACCOUNT_FALLBACK",
    /env\.WOOP_ACCOUNT\s*\|\|\s*WOOP_ACCOUNT_FALLBACK/.test(probeSrc));
  check("probe contains no literal 18-digit id",
    !/"\d{18}"/.test(probeSrc) && !/projectId=\d{18}/.test(probeSrc),
    "an 18-digit literal remains in the probe");
}

// 5. The News id is not (mis)used here: this leg serves Sports only.
check("News account id is not present in worker.js", !src.includes(NEWS_ID));

if (failures.length) { console.log(`\n${failures.length} FAILURES`); process.exit(1); }
console.log("\nALL CHECKS PASSED");
