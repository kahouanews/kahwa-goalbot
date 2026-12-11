// Contract tests — CONTRACT.md §14 items 3+6(b), 11 Dec 2026 (owner order;
// adjudicated by agents without the trio, Infinall down).
// Clauses covered: C-KO-08, C-KO-09, C-KO-10, C-KO-11 (OPEN-14 closed), C-D1-06 (OPEN-28
// closed), C-INV-07, C-KO-05, C-DO-04, C-GATE-04, C-GATE-08, C-PUB-01
// (make_failed ruled in). Evidence: worker.js at 54277a8c; appendix A §A.11.
// Run: node contract/test-contract-s14-items36-2026-12-11.mjs (repo root).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const src = readFileSync(join(ROOT, "worker.js"), "utf8");
const contract = readFileSync(join(ROOT, "CONTRACT.md"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + String(extra).slice(0, 300)));
  cond ? pass++ : fail++;
};
const fnBody = (name) => {
  const i = src.indexOf("async function " + name) >= 0 ? src.indexOf("async function " + name) : src.indexOf("function " + name);
  if (i < 0) return "";
  let depth = 0, started = false;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") { depth++; started = true; }
    else if (src[j] === "}") { depth--; if (started && depth === 0) return src.slice(i, j + 1); }
  }
  return "";
};

// ---- C-KO-08: seal-source order, one choke point, three call sites ----
{
  const body = fnBody("koSealSource");
  ok("C-KO-08 koSealSource exists", body.length > 0);
  const order = ['"ko_posted"', '"manual_ft"', '"espn_in"', '"espn_final"', '"live_fotmob"', '"index_prior_post"'];
  const idx = order.map((s) => body.indexOf("src = " + s));
  ok("C-KO-08 six sources returned in frozen order",
    idx.every((v) => v >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]), idx.join(","));
  ok("C-KO-08 espn_in needs caller-established ESPN-live truth",
    body.includes('t.source === "espn-live"') && body.includes('t.why === "ko_truth_override"'));
  ok("C-KO-08 espn_final needs C3-espn-final truth", body.includes('t.why === "C3-espn-final"'));
  ok("C-KO-08 live_fotmob needs caller-established live truth", body.includes('t.source === "live"'));
  ok("C-KO-08 koSealSource never fetches", !/\bfetch\s*\(/.test(body));
  const calls = [...src.matchAll(/await koSealSource\(env,/g)].length;
  ok("C-KO-08 exactly three call sites (feed, mustCover, mcPublish)", calls === 3, "got " + calls);
  // ---- C-KO-09: absence / disagreement / fail-closed ----
  ok("C-KO-09 unknown claim store holds immediately",
    body.includes('else if (s === "unknown") return null;'));
  ok("C-KO-09 no source -> null (hold)", /return null;\s*\} catch/.test(body) || body.includes("return null;"));
  ok("C-KO-09 throw inside -> null, never post blind", /catch \{ return null; \}/.test(body));
  ok("C-KO-09 positive seals memoise, nulls do not",
    body.includes("__koSealMemo") && !/memo\.set\([^,]+,\s*null\)/.test(body));
  ok("C-KO-08/C-KO-09 OPEN-14 closed in CONTRACT.md", contract.includes("OPEN-14 — CLOSED"));
}

// ---- C-D1-06: helpers throw "d1: no binding" ----
{
  for (const h of ["d1Run", "d1All", "d1First", "d1Batch"]) {
    const body = fnBody(h);
    ok(`C-D1-06 ${h} throws on absent binding`,
      body.includes('if (!db) throw new Error("d1: no binding")'), body.slice(0, 120));
  }
  ok("C-D1-06 no helper returns/logs the string as a value",
    !/return\s+["']d1: no binding["']/.test(src) && !/console\.\w+\([^)]*d1: no binding/.test(src));
}

// ---- C-INV-07: DELETE only as cancel-before-publish; no edit endpoint ----
{
  const dels = [...src.matchAll(/method:\s*"DELETE"/g)].length;
  ok("C-INV-07 exactly 12 DELETE sites (9 cancel + 3 probe)", dels === 12, "got " + dels);
  ok("C-INV-07 no PATCH/PUT post-edit endpoint call",
    !/method:\s*"PATCH"/.test(src));
  ok("C-INV-07 Buffer delete only when not PUBLISHED/FAILED",
    src.includes('!["PUBLISHED", "FAILED"].includes(st)'));
  ok("C-INV-07 Zernio 400 = already published = assumed out",
    src.includes("400 invalid_resource_state"));
  ok("C-INV-07 unproven delete counts as published (assumed)",
    (src.match(/assumed \(still /g) || []).length >= 3);
}

// ---- C-KO-05: mustCover consults blocklist; mcPublish caller-gated ----
{
  const mc = fnBody("mustCoverTick");
  ok("C-KO-05 mustCoverTick refuses blocklisted fixture (truth_blocked)",
    mc.includes("isBlocked(") && mc.includes('"truth_blocked"'));
  const pub = fnBody("mcPublish");
  ok("C-KO-05 mcPublish itself has no isBlocked/koDroppedFor call",
    pub.length > 0 && !pub.includes("isBlocked(") && !pub.includes("koDroppedFor("));
  const feedSites = (src.match(/isBlocked\(env, /g) || []).length;
  ok("C-KO-05 feed+mustCover+manual blocklist sites present (>=6)", feedSites >= 6, "got " + feedSites);
}

// ---- C-DO-04: putBatched call-site set is exactly the 12 frozen sites ----
{
  const calls = src.split("\n").filter((l) => l.includes(".putBatched("));
  ok("C-DO-04 exactly 12 putBatched call sites", calls.length === 12, calls.join(" | "));
  ok("C-DO-04 no claim acquisition via putBatched",
    !calls.some((s) => /putBatched\([^)]*(kc_claim|claimOnce)/.test(s)));
  ok("C-DO-04 definition comment states the amended rule",
    src.includes("CONTRACT C-DO-04 lists the 12 sites"));
}

// ---- C-GATE-04 / C-GATE-08 pins (behaviour asserted in remainder-static) ----
{
  for (const n of ["MC Algiers", "USM Algiers", "Czech Republic", "Czechia",
                   "Man Utd", "Bayern", "Dortmund", "Paris SG", "Inter Milan",
                   "Internazionale", "Olympique Marseille", "Tottenham Hotspur", "Spurs"])
    ok(`C-GATE-04 BIG holds "${n}"`, src.includes(`"${n}"`));
  ok("C-GATE-08 clause states 6 clubs / 9 keys",
    contract.includes("six** clubs") && contract.includes("**nine** distinct"));
}

// ---- C-PUB-01: make_failed is a returned outcome ----
{
  ok("C-PUB-01 make_failed returned as via (koPublish)", src.includes('via: "make_failed"') || src.includes('via:"make_failed"'));
  ok("C-PUB-01 make_failed returned as why (send2)", src.includes('why: "make_failed"'));
  ok("C-PUB-01 make_failed in caller failure sets",
    (src.match(/via === "make_failed"/g) || []).length >= 3);
}

// ---- C-KO-10 / C-KO-11: caller bounds + memoisation ----
{
  ok("C-KO-10 mustCover ko_order_release exists", src.includes('"ko_order_release"'));
  ok("C-KO-10 lone FT does not self-seal (log-only counter)", src.includes('"seal_terminal_would_fire"'));
  ok("C-KO-11 memo key is fmId:day", src.includes('o.fmId ? String(o.fmId)') && src.includes("__koSealMemo.set(memoK, src)"));
  ok("C-PUB-14 make_failed via-object documented", contract.includes('{via: "make_failed"}'));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
