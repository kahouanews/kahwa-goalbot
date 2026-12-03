// test-wave6-g5-f1-wiki-ko-zero-2026-12-03.mjs — Wave 6 G5-F1 (P1):
// cxWikiBoxes returns ko = 0 for any footballbox date the parser misses (ISO
// "2026-12-03", abbreviated "3 Dec 2026", slashed "03/12/2026", empty), and
// cxRoundTick read 0 as "infinitely old": now - 0 is always > 14 h, so the
// first tick sealed the round "old" for 200 days and the round / qualified /
// final cards could never post. Live trigger: the 2026-27 Algerian Cup page
// currently renders every Round of 64 date as month-year only.
// (A)/(B)/(C)/(F) FAIL on pristine main 6eefbd87 and PASS with the fix;
// (D)/(E) pin behaviour that must not change.
// Run: node test-wave6-g5-f1-wiki-ko-zero-2026-12-03.mjs (exit 1 on any FAIL)
import { cxWikiBoxes, cxRoundTick } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
function fakeEnv() {
  const m = new Map();
  return { STATE: { _m: m,
    get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } } };
}
let WT = "";
function stubFetch() {
  globalThis.fetch = async (url) => {
    if (String(url).includes("en.wikipedia.org/w/api.php")) return jsonResp({ parse: { wikitext: WT } });
    return new Response("{}", { status: 404 });
  };
}
const box = (date, t1 = "Real Madrid", t2 = "Barcelona", score = "2–1") =>
  `==Round of 64==\n{{footballbox\n|date=${date}\n|team1=${t1}\n|team2=${t2}\n|score=${score}\n}}\n`;
const KO_3DEC = Date.UTC(2026, 11, 3, 17, 0); // no |time= -> 17:00 UTC default

// (A) ISO date parses instead of ko = 0
{
  WT = box("2026-12-03"); stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page A");
  ok("(A) '|date=2026-12-03' -> ko = 3 Dec 2026 17:00Z", B && B.length === 1 && B[0].ko === KO_3DEC, JSON.stringify(B));
  globalThis.fetch = realFetch;
}
// (B) abbreviated month parses instead of ko = 0
{
  WT = box("3 Dec 2026"); stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page B");
  ok("(B) '|date=3 Dec 2026' -> ko = 3 Dec 2026 17:00Z", B && B.length === 1 && B[0].ko === KO_3DEC, JSON.stringify(B));
  globalThis.fetch = realFetch;
}
// (C) slashed DD/MM/YYYY parses instead of ko = 0 (Algerian convention)
{
  WT = box("03/12/2026"); stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page C");
  ok("(C) '|date=03/12/2026' -> ko = 3 Dec 2026 17:00Z", B && B.length === 1 && B[0].ko === KO_3DEC, JSON.stringify(B));
  globalThis.fetch = realFetch;
}
// (D) pin: month-year still defaults to the 1st (wg42-F04 trio call stands)
{
  WT = box("December 2026"); stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page D");
  ok("(D) '|date=December 2026' -> ko = 1 Dec 2026 17:00Z", B && B.length === 1 && B[0].ko === Date.UTC(2026, 11, 1, 17, 0), JSON.stringify(B));
  globalThis.fetch = realFetch;
}
// (E) pin: a genuinely unparseable date stays ko = 0 (unknown, not a fabricated time)
{
  WT = box("TBD"); stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page E");
  ok("(E) '|date=TBD' -> ko = 0", B && B.length === 1 && B[0].ko === 0, JSON.stringify(B));
  globalThis.fetch = realFetch;
}
// (F) round tick: a complete round whose ties all carry ko = 0 must NEVER seal "old"
{
  WT = box("", "Real Madrid", "Barcelona") + box("", "Paris Saint-Germain", "Marseille");
  stubFetch();
  const env = fakeEnv();
  const C = { id: "algcup", src: "wiki", page: "Test Page F", ar: "كأس الجزائر", logo: "algcup",
    win: [["2026-12-03", "2027-05-02"]], secs: { "Round of 64": [2, "دور الـ32"] }, final: "Final" };
  const PK = "cxrp:algcup:Round of 64";
  const r = await cxRoundTick(env, C, Date.parse("2026-12-05T12:00:00Z"), false, [], null);
  ok("(F) ko=0 round: tick returns 'ready' (not swallowed by an old-seal)", r === "ready", "r=" + JSON.stringify(r));
  ok("(F) ko=0 round: pk is NOT sealed 'old' (200-day poison gone)", (await env.STATE.get(PK)) === null, "pk=" + JSON.stringify(await env.STATE.get(PK)));
  globalThis.fetch = realFetch;
}

console.log(`\nwave6-g5-f1: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
