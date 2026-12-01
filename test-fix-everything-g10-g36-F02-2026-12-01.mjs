// test-fix-everything-g10-g36-F02-2026-12-01.mjs — scorestrip team names never overlap the crests.
// Brief: kahwa-goalbot-g36-F02.md. Base: goalbot main 911a0d54.
// The csz 20px floor pinned long names wider than their budget (a 23-char away name
// rendered ~294px vs the 230 budget, ~35px into the crest), and the away budget was
// 3px short even at exactly-max-width (span 675-905 vs crest edge 902). Driven through
// the exported emeraldCardUrl("goal"): the scorestrip name layers (y=843) are measured
// with the code's own width factor (EM_AR_F 0.64) and must clear both crests.
// Run: node test-fix-everything-g10-g36-F02-2026-12-01.mjs
import { emeraldCardUrl, csz } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };
const layers = (u) => dec(u).match(/l_text:[^/]+\/fl_layer_apply,[^/]+/g) || [];
const sizeOf = (layer) => { const m = /google_(\d+)_700/.exec(layer); return m ? +m[1] : null; };
// Scorestrip (y=843 -> y_303): home name centred x=282 (x_-258), away centred x=790 (x_250).
const stripName = (ls, xTag) => ls.find((l) => l.includes(",y_303") && l.includes(`,x_${xTag}`));

const HOME = "الكونغو الديمقراطية"; // 19 chars, from the live dictionary
const AWAY = "سانت فنسنت والغرينادين"; // longest live dictionary name
const url = emeraldCardUrl("goal", {
  home: HOME, away: AWAY, homeEn: "DR Congo", awayEn: "Saint Vincent and the Grenadines",
  hcr: null, acr: null, hs: 1, as: 0, lg: "كأس العالم",
  sub: `جود بيلينغهام (${HOME}) في الدقيقة 23`,
});
const ls = layers(url);
const homeLayer = stripName(ls, -258), awayLayer = stripName(ls, 250);
const homeSize = homeLayer ? sizeOf(homeLayer) : null;
const awaySize = awayLayer ? sizeOf(awayLayer) : null;
const w = (size, name) => size * 0.64 * [...name].length;

check("home name layer found", homeSize !== null, "layers=" + JSON.stringify(ls.map((l) => l.slice(0, 60))));
check("away name layer found", awaySize !== null, "layers=" + JSON.stringify(ls.map((l) => l.slice(0, 60))));
if (homeSize !== null) {
  const hw = w(homeSize, HOME);
  check(`home name (${[...HOME].length} chars) clears the home crest (left edge ${Math.round(282 - hw / 2)} > 178)`, 282 - hw / 2 > 178, `size=${homeSize} width=${hw.toFixed(0)}`);
  check(`home name clears the score (right edge ${Math.round(282 + hw / 2)} < 437)`, 282 + hw / 2 < 437, `size=${homeSize} width=${hw.toFixed(0)}`);
}
if (awaySize !== null) {
  const aw = w(awaySize, AWAY);
  check(`away name (${[...AWAY].length} chars) clears the away crest (right edge ${Math.round(790 + aw / 2)} <= 902)`, 790 + aw / 2 <= 902, `size=${awaySize} width=${aw.toFixed(0)}`);
  check(`away name clears the score (left edge ${Math.round(790 - aw / 2)} > 640)`, 790 - aw / 2 > 640, `size=${awaySize} width=${aw.toFixed(0)}`);
}
// Mechanism pin: the min-12 floor lets a 23-char name shrink to 15px; the old min-20 floor pinned it at 20px.
check("csz shrinks a 23-char name to 15px with min 12", csz("x".repeat(23), 224, 41, 0.64, 12) === 15, "got " + csz("x".repeat(23), 224, 41, 0.64, 12));
check("csz with the old min 20 pins the same name at 20px", csz("x".repeat(23), 224, 41, 0.64, 20) === 20, "got " + csz("x".repeat(23), 224, 41, 0.64, 20));
// Short names are unaffected: an 8-char name still renders at the full 41px
// (224 / (0.64*8) = 43 -> capped at the 41 max).
check("short name still renders at 41px", csz("x".repeat(8), 224, 41, 0.64, 12) === 41, "got " + csz("x".repeat(8), 224, 41, 0.64, 12));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
