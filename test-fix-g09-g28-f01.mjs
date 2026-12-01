// test-fix-g09-g28-f01.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g28-F01.
// afFetch's stamp-null branch promised ("direct falls through below") that a
// relay-side failure with AF_RELAY_FALLBACK === "direct" reaches the direct
// fetch — but the unconditional `return null` on the next line made it
// unreachable. The fix guards that return on the stamp being present. It is
// INERT while the fallback const is "skip", so the regression guard is a source
// pin (precedent: test-fwave-phantom-claims H2) plus behavioural controls that
// the skip path still returns null and the relay-OK path still parses.
// A fresh AbortSignal is also created for the direct attempt: the relay attempt
// may have consumed the shared one (timeout path), which would abort the
// direct fetch instantly.
// Run: node test-fix-g09-g28-f01.mjs (worker.js must sit next to it)
import { afFetch } from "./worker.js";
import fs from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const src = fs.readFileSync(new URL("./worker.js", import.meta.url), "utf8");
{
  const i = src.indexOf("async function afFetch");
  const j = src.indexOf("async function afFixtures", i);
  const body = src.slice(i, j);
  check("source pin: stamp-null fall-through is guarded, not an unconditional return", body.includes('if (stamp !== null && stamp !== undefined) return null;') && !body.includes("\n        return null; // relay answered"), "guard missing or old unconditional return still present");
  check("source pin: direct attempt uses a fresh signal", body.includes("const sigD = ") && body.includes("...(sigD ? { signal: sigD } : {})"), "fresh direct signal missing");
}

const env = { API_FOOTBALL_KEY: "test-key", QUOTA_KEY: "test-quota" };
const origFetch = globalThis.fetch;
let relayMode = "fail-nostamp"; // fail-nostamp | ok
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.startsWith("https://8787-agq4jvv5o5c5ojzem7zhgo4jqy.instabox.tech")) {
    if (relayMode === "ok") return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ response: [] }) };
    return { ok: false, status: 502, headers: { get: () => null }, json: async () => null };
  }
  return origFetch(url);
};
{
  relayMode = "fail-nostamp";
  const r = await afFetch(env, "/fixtures/events?fixture=1");
  check("control: relay non-OK without stamp + fallback skip -> null", r === null, JSON.stringify(r));
}
{
  relayMode = "ok";
  const r = await afFetch(env, "/fixtures/events?fixture=1");
  check("control: relay OK -> parsed JSON", r && Array.isArray(r.response), JSON.stringify(r));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
