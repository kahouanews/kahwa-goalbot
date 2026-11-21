import { teamKey, NAT_ISO, teamLookup, tr, translitName } from "./worker.js";
const names = [
  "Saint Vincent and the Grenadines",
  "Saint Vincent and The Grenadines",
  "French Guiana",
  "St Vincent and the Grenadines",
  "Saint Vincent",
];
for (const n of names) {
  const k = teamKey(n).k;
  console.log(`"${n}"`);
  console.log(`  teamKey: "${k}" | NAT_ISO: ${NAT_ISO[k] || "(MISSING)"}`);
  console.log(`  teamLookup: ${JSON.stringify(teamLookup(n))}`);
  console.log(`  tr: ${tr(n)}`);
}
// What does translitName produce for the latin form? (the last-resort path)
console.log("\ntranslitName tests:");
console.log('  "Saint Vincent Grenadines" ->', translitName("Saint Vincent Grenadines"));
console.log('  "French Guiana" ->', translitName("French Guiana"));
