// collision-proof-baseline.mjs — group TEAMS + TEAMS_EXTRA by teamKey, list collisions.
// Run against a worker.js copy: node collision-proof-baseline.mjs
import { teamKey, TEAMS, TEAMS_EXTRA } from "./worker.js";
const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
const groups = new Map();
for (const n of names) {
  const k = teamKey(n).k;
  if (!groups.has(k)) groups.set(k, new Map());
  const g = groups.get(k);
  g.set(arOf(n), (g.get(arOf(n)) || new Set()).add(n));
}
const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
console.log("names:", names.length, "| distinct keys:", groups.size);
for (const [k, g] of collisions) {
  console.log("COLLISION key=" + JSON.stringify(k));
  for (const [ar, ns] of g) console.log("   ar=" + JSON.stringify(ar) + " names=" + JSON.stringify([...ns]));
}
console.log("total collisions:", collisions.length);
