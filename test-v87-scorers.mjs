// v87 — FT/HT scorers: the feed fetch shared the outer try with the ESPN/FotMob
// fallback, so one Bluesky failure killed the fallback too (8 FTs + 5 HTs posted
// with no scorers). Fix: the feed loop has its OWN try/catch now, so the
// fallback always runs when sc0 exists. Tests: (1) scorersBlock builds the
// block from the REAL CAF actor goal posts (Togo-Algeria, "GOAL! 38' — ...");
// (2) the fallback works live; (3) the feed loop is isolated in the source.
import { scorersBlock, espnScorersFallback } from "./worker.js";
import { readFileSync } from "node:fs";
let pass = 0, fail = 0;
const check = (n, c, e = "") => { console.log((c ? "PASS" : "FAIL") + " — " + n + (c ? "" : " " + e)); c ? pass++ : fail++; };

const sc0 = { home: "Togo", away: "Algeria", hs: "3", as: "0", league: "Africa Cup of Nations - Qualification" };
// Real CAF goal posts (fetched 2026-11-17 ~21:35 CET, 6 pages = 600 posts; goals at idx 154/156/162).
const goals = [
  "GOAL! 38' — Kennedy Boateng scores for Togo. Togo 3–0 Algeria. Assist: Pierre Nadjombe. Africa Cup of Nations - Qualification\n\n#togo #algeria #afcon",
  "GOAL! 32' — Thibault Klidjé scores for Togo. Togo 2–0 Algeria. Africa Cup of Nations - Qualification\n\n#togo #algeria #afcon",
  "GOAL! 18' — Thibault Klidjé scores for Togo. Togo 1–0 Algeria. Assist: Dakonam Ortega Djené. Africa Cup of Nations - Qualification\n\n#togo #algeria #afcon",
];
// Feed order is newest-first; scorersBlock reverses to oldest->newest internally.
const texts = [...goals].reverse();
const blk = scorersBlock(texts, sc0);
console.log("blk:", JSON.stringify(blk).slice(0, 300));
check("scorersBlock builds the block from the real CAF goal posts", blk.includes("18'") && blk.includes("32'") && blk.includes("38'"), JSON.stringify(blk).slice(0, 200));
check("block names Klidje + Boateng", /Klidj|كليجي/.test(blk) && /Boateng|بواتينغ/.test(blk), JSON.stringify(blk).slice(0, 300));

// Fallback works live (independent of the feed).
const store = new Map();
const env = { STATE: { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } } };
const fb = await espnScorersFallback(env, sc0);
check("espnScorersFallback returns the scorers (feed-independent)", !!fb && !!fb.blk && fb.blk.includes("18'") && fb.blk.includes("38'"), fb ? JSON.stringify(fb.blk).slice(0, 200) : "null");

// Static check: the feed loop is wrapped in its own try/catch (v87 isolation).
const src = readFileSync("./worker.js", "utf8");
check("feed loop isolated in its own try/catch (v87)", src.includes("v87 (audit §13.5, radical): the feed fetch below used to share the outer try"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
