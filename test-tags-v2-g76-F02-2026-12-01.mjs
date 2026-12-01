// test-tags-v2-g76-F02-2026-12-01.mjs — hashtag method v2, g76 F02 (perfile g76)
// (F02 cases split out of the banked test-tags-v2-g76-2026-11-30.mjs so the
// F01 and F02 PRs each carry their own test file.)
//
// F02 tagsValidate totality: names-as-string (single Arabic word) used to
// pass validation and then inject single-char detect keys (comp tag on
// standalone "و") / pollute idx (input tag "#و" rewritten to the entity);
// null comp/entity/event and non-iterable names used to THROW the
// validator instead of returning errors.
// F02b tgChoose/tgIndex never throw on a malformed dict (publish path).
import {
  tgRetag, tgSplit, tgIndex, tagsValidate, tagsSelftest, TAGS_SEED,
} from "./worker.js";

let fails = 0;
function ok(name, cond, extra) {
  if (cond) console.log("PASS " + name);
  else { fails++; console.log("FAIL " + name + (extra !== undefined ? " :: " + JSON.stringify(extra) : "")); }
}
function clone(o) { return structuredClone(o); }

// ---------- seed itself stays valid ----------
ok("seed validates clean", tagsValidate(TAGS_SEED).length === 0, tagsValidate(TAGS_SEED));
ok("seed selftest clean", tagsSelftest(TAGS_SEED).length === 0, tagsSelftest(TAGS_SEED));

// ---------- F02: names-as-string rejected ----------
const badEnt = clone(TAGS_SEED);
badEnt.entities = { "#يوفنتوس": { type: "club", names: "يوفنتوس" } };
ok("F02 entity names-as-string rejected", tagsValidate(badEnt).some((s) => s.startsWith("name ")), tagsValidate(badEnt));
const badComp = clone(TAGS_SEED);
badComp.comps.ucl.names = "الأوروبي";
ok("F02 comp names-as-string rejected", tagsValidate(badComp).some((s) => s.startsWith("name ")), tagsValidate(badComp));

// ---------- F02: validator returns errors, never throws, on malformed shapes ----------
function errsNoThrow(label, mut) {
  const d = clone(TAGS_SEED);
  mut(d);
  try { const e = tagsValidate(d); ok("F02 " + label + " returns errors", e.length > 0, e); }
  catch (err) { ok("F02 " + label + " returns errors (threw!)", false, String(err)); }
}
errsNoThrow("null entity", (d) => { d.entities = { "#x": null }; });
errsNoThrow("null comp", (d) => { d.comps = { ucl: null }; });
errsNoThrow("null event", (d) => { d.events = [null]; });
errsNoThrow("numeric names", (d) => { d.entities = { "#ريال_مدريد": { type: "club", names: 5 } }; });
errsNoThrow("non-array generic", (d) => { d.generic = 5; });
errsNoThrow("non-array drop", (d) => { d.drop = 5; });
errsNoThrow("non-array events", (d) => { d.events = 5; });
errsNoThrow("non-object comps", (d) => { d.comps = 5; });

// ---------- F02: malformed dicts can no longer inject via tgIndex / tgChoose ----------
const { names } = tgIndex(badComp);
ok("F02 no single-char detect keys from string names", !names.some(([k]) => k.length === 1), names.filter(([k]) => k.length === 1).slice(0, 3));
const outMis = tgSplit(tgRetag("ريال مدريد و برشلونة", "post", [], badComp, null))[1];
ok("F02 no comp tag injected by standalone 'و'", !outMis.includes("#دوري_أبطال_أوروبا"), outMis);
const outIdx = tgSplit(tgRetag("مباراة اليوم\n\n#و", "post", [], badEnt, null))[1];
ok("F02 input tag '#و' not rewritten to entity", !outIdx.includes("#يوفنتوس"), outIdx);
let threw = false;
try {
  tgRetag("مباراة اليوم", "post", [], { schema: "kahwa-tags/1", generic: 5, drop: 5, comps: { ucl: null }, entities: { "#x": null }, events: [null] }, null);
  tgIndex({ comps: { ucl: null }, entities: null, events: 5 });
} catch { threw = true; }
ok("F02b tgRetag/tgIndex never throw on malformed dict", !threw);

console.log(fails === 0 ? "ALL PASS" : fails + " FAILURES");
process.exit(fails ? 1 : 0);
