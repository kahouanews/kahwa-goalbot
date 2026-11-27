// test-luna-g6-ban.mjs — Luna wave, group G6 (27 Nov 2026):
//   N-P2-4 UAE-ban relaxation is isolate-global and can leak across
//     concurrent gates.
//
// isBanned used to select the relaxed regex from the mutable module-global
// BAN_UAE_NT. Wrappers set it before awaiting the full async operation and
// cleared it only in finally — but the feed loop set it per item with NO
// per-item reset, so the flag persisted across awaits within a run, and any
// concurrent invocation in the same isolate saw it. The gate is now PURE:
// isBanned takes the relaxation as an explicit per-call argument (default
// strict); the policy threads as a value — the feed item (uaeLive, Asian
// Cup finals text), the cup paths (uaeOk, afc.asian.cup / asian), cxPublish
// (uaeFor over extra {lg} / {id}), send2 (7th param). _setBanUae /
// BAN_UAE_NT stay exported for tests but nothing in production reads them.
//   B1  _setBanUae(true) alone no longer relaxes isBanned (strict default).
//   B2  explicit allowUaeNt=true relaxes UAE terms only — Israel stays banned.
//   B3  uaeOk: afc.asian.cup / asian relax (with ASIAN_CUP_UAE), other
//       competitions stay strict.
//   B4  uaeLive: Asian Cup finals text relaxes; qualifiers do not.
//   B5  send2: UAE text passes with the 7th param, refused without it.
//   B6  cxCards: a UAE group is dropped strict, kept relaxed — and an
//       Israel group is dropped even relaxed.
//   B7  cxPublish threads uaeFor(env, extra): {lg:"afc.asian.cup"} and
//       {id:"asian"} relax, {lg:"eng.1"} stays strict.
//
// Run: node test-luna-g6-ban.mjs
import { isBanned, _setBanUae, uaeOk, uaeLive, send2, cxCards, cxPublish } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const UAE_AR = "منتخب الإمارات";
const UAE_EN = "United Arab Emirates";
const ISR_AR = "منتخب إسرائيل";
const CLOCKS = "\n🕐 الجزائر 20:00 | غرينتش 19:00 | السعودية 22:00"; // threeClockOk needs all three words

console.log("== N-P2-4 isBanned is pure ==");
{
  _setBanUae(true); // the old leak: setting the global relaxed every gate
  check("B1 _setBanUae(true) alone does NOT relax isBanned", isBanned(UAE_AR) === true && isBanned(UAE_EN) === true, "global still consulted?");
  check("B1 strict default still bans Israel too", isBanned(ISR_AR) === true, "");
  _setBanUae(false);
}
check("B2 explicit allowUaeNt=true relaxes UAE (ar + en)", isBanned(UAE_AR, true) === false && isBanned(UAE_EN, true) === false, "");
check("B2 explicit allowUaeNt=true does NOT relax Israel", isBanned(ISR_AR, true) === true, "");
{
  const env = { ASIAN_CUP_UAE: "true" };
  check("B3 uaeOk afc.asian.cup relaxes (flag on)", isBanned(UAE_AR, uaeOk(env, "afc.asian.cup")) === false, "");
  check("B3 uaeOk asian relaxes (flag on)", isBanned(UAE_AR, uaeOk(env, "asian")) === false, "");
  check("B3 uaeOk eng.1 stays strict (flag on, wrong comp)", isBanned(UAE_AR, uaeOk(env, "eng.1")) === true, "");
  check("B3 uaeOk afc.asian.cup stays strict when the flag is off", isBanned(UAE_AR, uaeOk({}, "afc.asian.cup")) === true, "");
}
{
  const env = { ASIAN_CUP: "true", ASIAN_CUP_UAE: "true" };
  check("B4 uaeLive: Asian Cup finals text relaxes", uaeLive(env, "Asian Cup\nFinal\nUnited Arab Emirates vs Qatar") === true, "");
  check("B4 uaeLive: qualifier text does NOT relax", uaeLive(env, "Asian Cup\nQualifiers\nUnited Arab Emirates vs Qatar") === false, "");
  check("B4 uaeLive: flag off does NOT relax", uaeLive({}, "Asian Cup\nFinal\nUnited Arab Emirates vs Qatar") === false, "");
}

console.log("== N-P2-4 send2 / cxCards / cxPublish thread the policy ==");
{
  const env = {};
  const msg = `تأهل ${UAE_AR} إلى نهائي كأس آسيا${CLOCKS}`;
  const out1 = [];
  await send2(env, "cup", msg, true, out1, "", true);
  check("B5 send2 with allowUaeNt=true posts the UAE text", out1.length === 1, JSON.stringify(out1));
  const out2 = [];
  await send2(env, "cup", msg, true, out2, "", false);
  check("B5 send2 with allowUaeNt=false refuses the UAE text", out2.length === 0, JSON.stringify(out2));
  const out3 = [];
  await send2(env, "cup", msg, true, out3);
  check("B5 send2 default (no 7th param) is strict", out3.length === 0, JSON.stringify(out3));
  const out4 = [];
  await send2(env, "cup", `تأهل ${ISR_AR} إلى النهائي${CLOCKS}`, true, out4, "", true);
  check("B5 send2 refuses Israel even relaxed", out4.length === 0, JSON.stringify(out4));
}
{
  const C = { id: "asian", k: "afc.asian.cup" };
  const groups = [
    { rows: [{ en: "United Arab Emirates" }, { en: "Qatar" }, { en: "Japan" }, { en: "South Korea" }] },
    { rows: [{ en: "Saudi Arabia" }, { en: "Iraq" }, { en: "Jordan" }, { en: "Oman" }] },
    { rows: [{ en: "Israel" }, { en: "France" }, { en: "Italy" }, { en: "Spain" }] },
  ];
  const strict = cxCards(C, groups);
  check("B6 cxCards strict: UAE group AND Israel group dropped whole", strict.flat().length === 1 && strict.flat()[0].rows[0].en === "Saudi Arabia", JSON.stringify(strict.map((c) => c.map((x) => x.rows[0].en))));
  const relaxed = cxCards(C, groups, true);
  const relaxedGroups = relaxed.flat(); // 2 surviving groups chunk into 1 card of 2
  check("B6 cxCards relaxed: UAE group kept, Israel group STILL dropped", relaxedGroups.length === 2 && relaxedGroups.some((g) => g.rows[0].en === "United Arab Emirates") && !relaxedGroups.some((g) => g.rows[0].en === "Israel"), JSON.stringify(relaxed.map((c) => c.map((x) => x.rows[0].en))));
}
{
  const env = { ASIAN_CUP_UAE: "true" };
  const msg = `تأهل ${UAE_AR} إلى نهائي كأس آسيا${CLOCKS}`;
  const out1 = [];
  const r1 = await cxPublish(env, "cup", msg, "", "", true, out1, { lg: "afc.asian.cup" });
  check("B7 cxPublish {lg:afc.asian.cup} relaxes -> posts", r1 === true && out1.length === 1 && !out1[0].skip, JSON.stringify({ r1, out1 }));
  const out2 = [];
  const r2 = await cxPublish(env, "cup", msg, "", "", true, out2, { lg: "eng.1" });
  check("B7 cxPublish {lg:eng.1} stays strict -> refused", r2 === false && out2.length === 1 && !!out2[0].skip, JSON.stringify({ r2, out2 }));
  const out3 = [];
  const r3 = await cxPublish(env, "cup", msg, "", "", true, out3, { id: "asian" });
  check("B7 cxPublish {id:asian} (group-tick shape) relaxes -> posts", r3 === true && out3.length === 1 && !out3[0].skip, JSON.stringify({ r3, out3 }));
  const out4 = [];
  const r4 = await cxPublish({}, "cup", msg, "", "", true, out4, { lg: "afc.asian.cup" });
  check("B7 cxPublish flag off stays strict -> refused", r4 === false, JSON.stringify({ r4, out4 }));
}

_setBanUae(false); // leave the legacy global as found
console.log(`\nluna-g6-ban: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
