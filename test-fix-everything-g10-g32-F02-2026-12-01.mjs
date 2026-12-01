// test-fix-everything-g10-g32-F02-2026-12-01.mjs — NAT_ISO covers the formal long forms.
// Brief: kahwa-goalbot-g32-F02.md. Base: goalbot main 911a0d54.
// "Republic of Congo", "Democratic Republic of Congo" and "Swaziland" resolved to
// undefined (no flag/crest arm); the map already keeps long-form twins elsewhere
// ("republic of ireland", "sao tome and principe"), so these three aliases follow
// the same convention. Run: node test-fix-everything-g10-g32-F02-2026-12-01.mjs
import { NAT_ISO, teamKey } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const iso = (name) => NAT_ISO[teamKey(name).k];
check("'Republic of Congo' -> cg", iso("Republic of Congo") === "cg", "got " + JSON.stringify(iso("Republic of Congo")));
check("'Democratic Republic of Congo' -> cd", iso("Democratic Republic of Congo") === "cd", "got " + JSON.stringify(iso("Democratic Republic of Congo")));
check("'Swaziland' -> sz", iso("Swaziland") === "sz", "got " + JSON.stringify(iso("Swaziland")));
// Controls: the short forms that already worked must not move.
check("'Congo' still -> cg", iso("Congo") === "cg", "got " + JSON.stringify(iso("Congo")));
check("'DR Congo' still -> cd", iso("DR Congo") === "cd", "got " + JSON.stringify(iso("DR Congo")));
check("'Eswatini' still -> sz", iso("Eswatini") === "sz", "got " + JSON.stringify(iso("Eswatini")));
check("'Congo DR' still -> cd", iso("Congo DR") === "cd", "got " + JSON.stringify(iso("Congo DR")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
