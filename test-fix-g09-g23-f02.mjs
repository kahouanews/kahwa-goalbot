// test-fix-g09-g23-f02.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g23-F02.
// varInfo truncated a player with initials ("A. Player" -> "A") in the
// no-scoreline fallbacks, so the VAR gates never fired and the item aged out.
// The fix lets the fallback regexes consume leading initials before the name.
// Run: node test-fix-g09-g23-f02.mjs (worker.js must sit next to it)
import { varInfo } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

{
  const v = varInfo("VARX 82' — A. Player. Some note without any scoreline here");
  check("VARX no-scoreline initial keeps full name", eq(v, { min: "82", player: "A. Player" }), JSON.stringify(v));
}
{
  const v = varInfo("❌⚽ VAR: Goal Disallowed 78' — A. Player. Something else");
  check("Goal Disallowed initial keeps full name", eq(v, { min: "78", player: "A. Player" }), JSON.stringify(v));
}
{
  const v = varInfo("VARX 82' — J. R. Smith. Some note without any scoreline here");
  check("VARX two initials keep full name", eq(v, { min: "82", player: "J. R. Smith" }), JSON.stringify(v));
}
{
  const v = varInfo("VARX 82' — A. Player. CR Belouizdad 1–0 CS Constantine. Ligue 1");
  check("control: scoreline-anchored form unchanged", eq(v, { min: "82", player: "A. Player" }), JSON.stringify(v));
}
{
  const v = varInfo("VARX 82' — Kaiky Pereira. Some note without any scoreline here");
  check("control: plain name without initial unchanged", eq(v, { min: "82", player: "Kaiky Pereira" }), JSON.stringify(v));
}
{
  const v = varInfo("❌⚽ VAR: Goal Disallowed 78' — Kaiky Pereira. Something else");
  check("control: Goal Disallowed plain name unchanged", eq(v, { min: "78", player: "Kaiky Pereira" }), JSON.stringify(v));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
