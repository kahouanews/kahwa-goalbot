// Build the dev-1 render-test matrix URLs (Cloudinary, new cardUrl code).
// Run: node build_matrix.mjs  (prints name -> URL; caller curls each to a PNG)
import { cardUrl } from "./worker.js";
import { writeFileSync } from "node:fs";

const cases = {
  // (a) approved example, no crests
  "a-ghana-egypt": ["ft", { lg: "كأس العالم لكرة القدم للمبتورين", home: "مصر", away: "غانا", hs: 0, as: 2 }],
  // (b) longest competition name
  "b-long-comp": ["ft", { lg: "دوري أبطال أوروبا لكرة القدم للموسم الحالي والتصفيات النهائية الكبرى", home: "مصر", away: "غانا", hs: 0, as: 2 }],
  // (c) longest team names
  "c-long-teams": ["ft", { lg: "الدوري الألماني", home: "بوروسيا مونشنغلادباخ", away: "مانشستر يونايتد", hs: 2, as: 1 }],
  // (d) two-digit score
  "d-two-digit": ["ft", { lg: "الدوري الإنجليزي", home: "مانشستر سيتي", away: "ليستر سيتي", hs: 10, as: 0 }],
  // (e) no-crest fallback (crest-miss state, like the v96 incident)
  "e-no-crest": ["ft", { lg: "الدوري الجزائري", home: "شبيبة القبائل", away: "اتحاد العاصمة", hs: 2, as: 0 }],
  // (f) scorers line + crests (FotMob badge URLs, known-good)
  "f-scorers-crests": ["ft", {
    lg: "الدوري الجزائري", home: "وفاق سطيف", away: "اتحاد بسكرة", hs: 1, as: 2,
    hcr: { u: "https://images.fotmob.com/image_resources/logo/teamlogo/45655.png", flag: false },
    acr: { u: "https://images.fotmob.com/image_resources/logo/teamlogo/316409.png", flag: false },
    hsc: "مبارك 23'\nمبارك 67'", asc: "سليم 54'",
  }],
};

const out = {};
for (const [name, [type, c]] of Object.entries(cases)) {
  const url = cardUrl(type, c);
  out[name] = url;
  console.log(name, "->", url.slice(0, 120) + "...", "| base:", url.includes("kahwa_ft_dev1.jpg") ? "dev1" : "OLD!");
}
writeFileSync("/home/hatch/workspace/kahwa-project/amputee-card-redesign-2026-11-20/ft-adopt-2026-11-21/matrix-urls.json", JSON.stringify(out, null, 2));
console.log("wrote matrix-urls.json");
