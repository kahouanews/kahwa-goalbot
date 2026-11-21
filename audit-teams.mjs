import { NAT_ISO, teamLookup, teamKey } from "./worker.js";
// For each NAT_ISO key, check if teamLookup resolves it (via TEAMS/TEAMS_N).
// teamLookup takes a name; feed names are title-case. We test the key as a name.
const missing = [];
const keys = Object.keys(NAT_ISO);
// Deduplicate by ISO code (keep one representative name per code)
const byIso = {};
for (const k of keys) { if (!byIso[NAT_ISO[k]]) byIso[NAT_ISO[k]] = k; }
const reps = Object.entries(byIso);
console.log("total NAT_ISO keys:", keys.length, "| distinct ISO codes:", reps.length);
for (const [iso, k] of reps) {
  // test with the key in title case (as a feed name would appear)
  const name = k.split(" ").map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
  const ar = teamLookup(name);
  if (!ar) missing.push([k, iso, name]);
}
console.log("\nMISSING from TEAMS (no Arabic name, will fall to Wikipedia/translit):", missing.length);
for (const [k, iso, name] of missing) console.log(`  ${iso} | ${name}`);
