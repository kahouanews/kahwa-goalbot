// test-reslice-w21-wg42-f04-2026-12-01.mjs — wg42-F04: cxWikiBoxes gave
// ko = 0 for month-year dates ("December 2026" has no day), so on the live
// 2026-27 Algerian Cup page 62/63 boxes were ko = 0. Patched: month-year
// defaults to the 1st of the month (trio call stands).
// (A)/(C) FAIL on pristine (ko = 0), PASS patched; (B)/(D) pins pass on both.
// Residual risk (in the PR body too): the downstream 14h lastKO gate still
// consumes the defaulted ko — the default narrows the hole, it does not
// close it.
// Run: node test-reslice-w21-wg42-f04-2026-12-01.mjs (exit 1 on any FAIL)
import { cxWikiBoxes } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 500))); cond ? pass++ : fail++; };
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
function fakeEnv() {
  const m = new Map();
  return { STATE: { get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } } };
}
let WT = "";
function stubFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("en.wikipedia.org/w/api.php")) return jsonResp({ parse: { wikitext: WT } });
    return new Response("{}", { status: 404 });
  };
}
const box = (date, time) => `==Round of 64==\n{{Football box\n|date=${date}\n${time ? `|time=${time}\n` : ""}|team1=Algeria\n|team2=Egypt\n|score=2–1\n}}\n`;

// (A) month-year date -> patched ko = 1st of the month 17:00 UTC (Algeria UTC+1), pristine ko = 0
{
  WT = box("December 2026");
  stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page A");
  check("(A) '|date=December 2026' -> ko = Date.UTC(2026,11,1,17,0)", B && B.length === 1 && B[0].ko === Date.UTC(2026, 11, 1, 17, 0), JSON.stringify(B));
  globalThis.fetch = realFetch;
}
// (B) pin: full date still parses exactly as before
{
  WT = box("1 May 2027");
  stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page B");
  check("(B) '|date=1 May 2027' -> ko = Date.UTC(2027,4,1,17,0)", B && B.length === 1 && B[0].ko === Date.UTC(2027, 4, 1, 17, 0), JSON.stringify(B));
  globalThis.fetch = realFetch;
}
// (C) month-year + time -> 1st of the month at time-1h (Algeria UTC+1)
{
  WT = box("January 2027", "20:00");
  stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page C");
  check("(C) '|date=January 2027' + '|time=20:00' -> ko = Date.UTC(2027,0,1,19,0)", B && B.length === 1 && B[0].ko === Date.UTC(2027, 0, 1, 19, 0), JSON.stringify(B));
  globalThis.fetch = realFetch;
}
// (D) pin: unparseable date still -> ko = 0
{
  WT = box("TBD");
  stubFetch();
  const B = await cxWikiBoxes(fakeEnv(), "Test Page D");
  check("(D) '|date=TBD' -> ko = 0", B && B.length === 1 && B[0].ko === 0, JSON.stringify(B));
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
