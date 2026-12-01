// test-fix-everything-g10-g31-F01-2026-12-01.mjs — FM_BADGE_SEED header count + duplicate guard.
// Brief: kahwa-goalbot-g31-F01.md. Base: goalbot main 911a0d54.
// The header froze at "84 clubs" while the map grew to 90, and a hand-added duplicate
// literal key would silently take the LAST value (JS semantics) with no failing test.
// This pins the count, the header text, and uniqueness of literal keys + ids.
// Run: node test-fix-everything-g10-g31-F01-2026-12-01.mjs
import { FM_BADGE_SEED } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const keys = Object.keys(FM_BADGE_SEED);
const ids = Object.values(FM_BADGE_SEED);
check("seed has 90 clubs", keys.length === 90, "got " + keys.length);
check("seed ids are unique (90)", new Set(ids).size === 90, "unique=" + new Set(ids).size);

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
check("header says 90 clubs", src.includes("FotMob badge seed map — 90 clubs"), "header still stale");
check("header no longer says 84 clubs", !src.includes("badge seed map — 84 clubs"), "stale 84 found");
check("no other '84 clubs' reference remains", !src.includes("84 clubs"), "stale 84 elsewhere");

// Source-level duplicate scan: Object.keys() collapses duplicate literal keys, so
// scan the literal text itself — a duplicate key in source is the silent value-swap.
const start = src.indexOf("const FM_BADGE_SEED = {");
const end = src.indexOf("\n};", start);
const block = src.slice(start, end);
const entries = [...block.matchAll(/"([^"]+)":\s*(\d+)/g)];
const seenKeys = new Map(), dupKeys = [];
for (const [, k] of entries) { if (seenKeys.has(k)) dupKeys.push(k); seenKeys.set(k, 1); }
const seenIds = new Map(), dupIds = [];
for (const [, , v] of entries) { if (seenIds.has(v)) dupIds.push(v); seenIds.set(v, 1); }
check("literal entries counted (90)", entries.length === 90, "got " + entries.length);
check("no duplicate literal keys in source", dupKeys.length === 0, "dups: " + dupKeys.join(","));
check("no duplicate literal ids in source", dupIds.length === 0, "dups: " + dupIds.join(","));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
