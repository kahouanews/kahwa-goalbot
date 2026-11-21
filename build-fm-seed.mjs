// build-fm-seed.mjs — build the FotMob badge seed map from harvested day bundles
// (17 days) + the Algeria league table. Keys are the worker's own teamKey() output,
// so they match crestFor lookups exactly. Run: node build-fm-seed.mjs
import { teamKey } from "./worker.js";
import { readFileSync, readdirSync } from "node:fs";

const TARGET = new Set([516, 1000001787, 1000001407, 1000001730, 1000001729]); // ALG, KSA, BRA, ARG-playoffs, ARG-regular-season
const LEAGUE_NAME = { 516: "Algeria Ligue 1", 1000001787: "Saudi Pro League", 1000001407: "Brazil Serie A", 1000001730: "Argentina Liga Profesional", 1000001729: "Argentina Liga Profesional" };
const byKey = new Map(); // teamKey -> {id, name, league}
const collisions = [];
const add = (name, id, league) => {
  const k = teamKey(name).k;
  if (!k || !id) return;
  const prev = byKey.get(k);
  if (prev && prev.id !== id) { collisions.push(`${k}: ${prev.id} (${prev.name}, ${prev.league}) vs ${id} (${name}, ${league})`); return; }
  if (!prev) byKey.set(k, { id, name, league });
};

// Algeria league table (full 16 clubs, endpoint leagues?id=516)
const alg = JSON.parse(readFileSync("/tmp/fm-alg.json", "utf8"));
for (const r of (alg.table?.[0]?.data?.table?.all || [])) add(r.name, r.id, "Algeria Ligue 1");

// Day bundles: every match in the 4 target leagues
for (const f of readdirSync("/tmp/fm-bundles")) {
  const j = JSON.parse(readFileSync("/tmp/fm-bundles/" + f, "utf8"));
  for (const lg of (j.leagues || [])) {
    if (!TARGET.has(lg.id)) continue;
    for (const m of (lg.matches || [])) {
      add(m.home?.name, m.home?.id, LEAGUE_NAME[lg.id]);
      add(m.away?.name, m.away?.id, LEAGUE_NAME[lg.id]);
    }
  }
}

const entries = [...byKey.entries()].sort((a, b) => a[0].localeCompare(b[0]));
console.log(`// FotMob badge seed map — ${entries.length} clubs (Algeria Ligue 1, Saudi Pro League, Brazil Serie A, Argentina Liga Profesional)`);
console.log(`// Harvested ${new Date().toISOString().slice(0, 10)} from FotMob day bundles (17 days) + the Algeria league table.`);
console.log(`// Keys are teamKey() output; values are FotMob team ids for https://images.fotmob.com/image_resources/logo/teamlogo/{id}.png`);
console.log(`// Collision rule: one teamKey maps to one id — a collision across the 4 leagues is reported below and the FIRST id wins.`);
if (collisions.length) console.log("// COLLISIONS (same teamKey, different FotMob id — first wins):\n// " + collisions.join("\n// "));
console.log("const FM_BADGE_SEED = {");
let cur = "";
for (const [k, v] of entries) {
  if (v.league !== cur) { cur = v.league; console.log(`  // ${cur}`); }
  console.log(`  ${JSON.stringify(k)}: ${v.id}, // ${v.name}`);
}
console.log("};");
console.error(`TOTAL ${entries.length} clubs, ${collisions.length} collisions`);
const byLeague = {};
for (const [, v] of entries) byLeague[v.league] = (byLeague[v.league] || 0) + 1;
console.error("BY LEAGUE", JSON.stringify(byLeague));
