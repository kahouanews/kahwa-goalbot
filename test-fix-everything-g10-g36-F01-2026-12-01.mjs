// test-fix-everything-g10-g36-F01-2026-12-01.mjs — emGoalOf parses the dash-less own-goal sub.
// Brief: kahwa-goalbot-g36-F01.md. Base: goalbot main 911a0d54.
// toArabic builds a scorer-less own-goal sub with NO dash ("هدف عكسي لصالح تركيا في
// الدقيقة 14"). The fallback parser required the em dash, so it fell through to the
// generic branch: the whole prefix became the "team", own:false, wrong crest side.
// Driven through the exported emeraldCardUrl("goal") — the player layer (y=570) and
// the team layer (y=680) pin the parse. Run: node test-fix-everything-g10-g36-F01-2026-12-01.mjs
import { emeraldCardUrl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };
// A layer is `l_text:.../fl_layer_apply,g_...,x_...,y_...` — split on "/" would cut it
// in half, so match whole layers with a regex instead.
const layers = (u) => dec(u).match(/l_text:[^/]+\/fl_layer_apply,[^/]+/g) || [];
const textOf = (layer) => { const m = /l_text:[^:]+:([^,]+)/.exec(layer); return m ? m[1] : ""; };
// Goal branch: player emTR at y=570 -> y_30; team emTR at y=680 -> y_140 (H=1080).
const atY = (ls, y) => ls.filter((l) => new RegExp(`,y_${y}(?![0-9])`).test(l)).map(textOf); // (?![0-9]): y_30 must not match y_303 (scorestrip)

const goalCard = (sub, home = "تركيا", away = "غانا") => emeraldCardUrl("goal", {
  home, away, homeEn: "Turkey", awayEn: "Ghana",
  hcr: null, acr: null, hs: 1, as: 0, lg: "كأس العالم", sub,
});

// (a) dash-less own goal (toArabic scorer-less form)
const dashless = layers(goalCard("هدف عكسي لصالح تركيا في الدقيقة 14"));
check("dash-less OG: team layer is just 'تركيا'", JSON.stringify(atY(dashless, 140)) === JSON.stringify(["تركيا"]), JSON.stringify(atY(dashless, 140)));
check("dash-less OG: player layer is the 'هدف عكسي' label", JSON.stringify(atY(dashless, 30)) === JSON.stringify(["هدف عكسي"]), JSON.stringify(atY(dashless, 30)));
check("dash-less OG: no layer carries the swallowed prefix", !dashless.some((l) => textOf(l).includes("هدف عكسي لصالح تركيا")), JSON.stringify(dashless.map(textOf)));

// (b) dash form still parses (named own goal)
const dash = layers(goalCard("هدف عكسي — كايكي لصالح ريال مدريد في الدقيقة 83", "ريال مدريد", "برشلونة"));
check("dash OG: team layer is 'ريال مدريد'", JSON.stringify(atY(dash, 140)) === JSON.stringify(["ريال مدريد"]), JSON.stringify(atY(dash, 140)));
check("dash OG: player layer is the scorer", JSON.stringify(atY(dash, 30)) === JSON.stringify(["كايكي"]), JSON.stringify(atY(dash, 30)));

// (c) hyphen-minus separator also parses now
const hyph = layers(goalCard("هدف عكسي - كايكي لصالح ريال مدريد في الدقيقة 83", "ريال مدريد", "برشلونة"));
check("hyphen OG: team layer is 'ريال مدريد'", JSON.stringify(atY(hyph, 140)) === JSON.stringify(["ريال مدريد"]), JSON.stringify(atY(hyph, 140)));

// (d) regular goal fallback still parses
const reg = layers(goalCard("جود بيلينغهام (ريال مدريد) في الدقيقة 23", "ريال مدريد", "برشلونة"));
check("regular goal: team + player parse", JSON.stringify(atY(reg, 140)) === JSON.stringify(["ريال مدريد"]) && JSON.stringify(atY(reg, 30)) === JSON.stringify(["جود بيلينغهام"]), JSON.stringify({ t: atY(reg, 140), p: atY(reg, 30) }));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
