// test-fotmob-xmas-2026-12-03.mjs — FotMob x-mas header fix (3 Dec 2026).
// FotMob /api/data/* demands a per-request `x-mas` header (proven live:
// header ON -> 200, header OFF -> 401 `x-mas-rejected: missing`).
// All network is MOCKED here (no live FotMob calls): the mock FotMob gate in
// §D2 re-validates the signature exactly like the real server (MD5 via node
// crypto, independent of the worker's own pure-JS MD5).
// Run: node test-fotmob-xmas-2026-12-03.mjs
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fmMd5Hex, fmXmasFor, fmFetch, fmXmasConsts, fmXmasResetForTest, fmDayBundle } from "./worker.js";

const FOO = "production:12e0674bca18c962a5de820f7cd742ffe27ff975";
const BT = "1796979466816";
const SALT = "9a1cd6f1cb9a4f0e15dcec60c1e9276173bf331d861587e46a83b300940618b5";
const FMUA = { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "accept": "application/json" } };
const EH = { headers: { "user-agent": "Mozilla/5.0" } };

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  " + extra)); cond ? pass++ : fail++; };
const eq = (name, got, want) => ok(name, got === want, `\n  got:  ${got}\n  want: ${want}`);

const realFetch = globalThis.fetch;
const mockRes = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => { const kk = String(k).toLowerCase(); for (const h of Object.keys(headers)) if (h.toLowerCase() === kk) return headers[h]; return null; } },
  json: async () => body,
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});
const decodeXmas = (v) => JSON.parse(Buffer.from(v, "base64").toString("utf8"));
const hdrOf = (init) => ((init && init.headers) || {});
const xmasOf = (init) => hdrOf(init)["x-mas"];

// --- A. pure-JS MD5 (independent reference: node crypto) ---
eq("md5 empty", fmMd5Hex(""), "d41d8cd98f00b204e9800998ecf8427e");
eq("md5 abc", fmMd5Hex("abc"), "900150983cd24fb0d6963f7d28e17f72");
eq("md5 fox", fmMd5Hex("The quick brown fox jumps over the lazy dog"), "9e107d9d372bb6826bd81d3542a419d6");
eq("md5 1000xa", fmMd5Hex("a".repeat(1000)), "cabe45dcc9ae5b66ba86600cca6b8ba8");
for (const s of ["✓", "café ☕", "مرحبا"]) eq(`md5 utf8 ${JSON.stringify(s)} vs crypto`, fmMd5Hex(s), createHash("md5").update(s, "utf8").digest("hex"));

// --- B. golden x-mas vectors (Python reproduction, proven live) — MUST match exactly ---
eq("xmas golden v1 (matches, code 1796283937039)", fmXmasFor("/api/data/matches?date=20261203", 1796283937039), "eyJib2R5Ijp7InVybCI6Ii9hcGkvZGF0YS9tYXRjaGVzP2RhdGU9MjAyNjEyMDMiLCJjb2RlIjoxNzk2MjgzOTM3MDM5LCJmb28iOiJwcm9kdWN0aW9uOjEyZTA2NzRiY2ExOGM5NjJhNWRlODIwZjdjZDc0MmZmZTI3ZmY5NzUiLCJidWlsZFRpbWUiOiIxNzk2OTc5NDY2ODE2In0sInNpZ25hdHVyZSI6IjRFMjgxMjMzMzNERDI2QzkyREM4REMxOTg2MjA4MEY5In0=");
eq("xmas golden v2 (matches, code 1700000000000)", fmXmasFor("/api/data/matches?date=20261203", 1700000000000), "eyJib2R5Ijp7InVybCI6Ii9hcGkvZGF0YS9tYXRjaGVzP2RhdGU9MjAyNjEyMDMiLCJjb2RlIjoxNzAwMDAwMDAwMDAwLCJmb28iOiJwcm9kdWN0aW9uOjEyZTA2NzRiY2ExOGM5NjJhNWRlODIwZjdjZDc0MmZmZTI3ZmY5NzUiLCJidWlsZFRpbWUiOiIxNzk2OTc5NDY2ODE2In0sInNpZ25hdHVyZSI6IjVGOENBOUZFRkFDNDNBODREQzdFQjMyMDBCNDk3MjUyIn0=");
eq("xmas golden v3 (matchDetails 5795528)", fmXmasFor("/api/data/matchDetails?matchId=5795528", 1796283937039), "eyJib2R5Ijp7InVybCI6Ii9hcGkvZGF0YS9tYXRjaERldGFpbHM/bWF0Y2hJZD01Nzk1NTI4IiwiY29kZSI6MTc5NjI4MzkzNzAzOSwiZm9vIjoicHJvZHVjdGlvbjoxMmUwNjc0YmNhMThjOTYyYTVkZTgyMGY3Y2Q3NDJmZmUyN2ZmOTc1IiwiYnVpbGRUaW1lIjoiMTc5Njk3OTQ2NjgxNiJ9LCJzaWduYXR1cmUiOiI0NkNFNjFCQTVDQTlFOEQ0NzY2QjQxRjg1OEU3Nzc1NiJ9");

// --- C. header shape ---
{
  const d = decodeXmas(fmXmasFor("/api/data/matches?date=20261203", 1796283937039));
  eq("shape outer keys", Object.keys(d).join(","), "body,signature");
  eq("shape body keys", Object.keys(d.body).join(","), "url,code,foo,buildTime");
  eq("shape code is a JSON number", typeof d.body.code, "number");
  eq("shape buildTime is a JSON string", typeof d.body.buildTime, "string");
  ok("shape signature is 32 uppercase hex", /^[0-9A-F]{32}$/.test(d.signature));
  eq("shape foo", d.body.foo, FOO);
  eq("shape buildTime", d.body.buildTime, BT);
  ok("fresh code ~ Date.now()", Math.abs(decodeXmas(fmXmasFor("/api/data/matches?date=20261203")).body.code - Date.now()) < 5000);
  ok("different code -> different header", fmXmasFor("/api/data/matches?date=20261203", 1000) !== fmXmasFor("/api/data/matches?date=20261203", 2000));
  ok("different url -> different header", fmXmasFor("/api/data/matches?date=20261203", 1000) !== fmXmasFor("/api/data/matches?date=20261204", 1000));
  eq("shipped constants exposed", fmXmasConsts.foo + "|" + fmXmasConsts.buildTime, FOO + "|" + BT);
}

// --- D. fmFetch with mocked fetch ---
// Mock FotMob gate: behaves like the real server — 401 `x-mas-rejected:
// missing` without a valid signature, 200 with one (signature recomputed
// here with node crypto, independent of the worker's MD5).
const serverXmasOk = (headers, relUrl, foo = FOO, bt = BT, salt = SALT) => {
  const v = (headers || {})["x-mas"];
  if (!v) return false;
  try {
    const outer = JSON.parse(Buffer.from(v, "base64").toString("utf8"));
    if (outer.body.url !== relUrl || outer.body.foo !== foo || outer.body.buildTime !== bt) return false;
    return createHash("md5").update(JSON.stringify(outer.body) + salt).digest("hex").toUpperCase() === outer.signature;
  } catch { return false; }
};
const gateFetch = (calls) => async (url, init) => {
  const u = String(url);
  calls.push({ url: u, init });
  const rel = u.startsWith("https://www.fotmob.com") ? u.slice("https://www.fotmob.com".length) : u;
  if (serverXmasOk(hdrOf(init), rel)) return mockRes(200, { leagues: [] });
  return mockRes(401, "", { "x-mas-rejected": "missing" });
};

{ // D1. 200 passthrough: one call, x-mas present, UA/Accept kept, response returned
  fmXmasResetForTest();
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return mockRes(200, { leagues: [] }); };
  try {
    const r = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA);
    eq("D1 one fetch", calls.length, 1);
    ok("D1 x-mas present + valid", serverXmasOk(hdrOf(calls[0].init), "/api/data/matches?date=20261203"));
    ok("D1 UA kept", hdrOf(calls[0].init)["user-agent"] === FMUA.headers["user-agent"]);
    ok("D1 Accept kept", hdrOf(calls[0].init)["accept"] === "application/json");
    ok("D1 response returned ok", r.ok && r.status === 200);
    eq("D1 body passes through", JSON.stringify(await r.json()), JSON.stringify({ leagues: [] }));
  } finally { globalThis.fetch = realFetch; }
}

{ // D2. FAIL-PROOF: old code (plain fetch, no x-mas) -> 401; new code (fmFetch) -> 200, same mock server
  fmXmasResetForTest();
  const calls = [];
  globalThis.fetch = gateFetch(calls);
  try {
    const oldRes = await fetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA);
    eq("D2 old code (no x-mas) -> 401", oldRes.status, 401);
    eq("D2 old code rejection reason", oldRes.headers.get("x-mas-rejected"), "missing");
    const newRes = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA);
    eq("D2 new code (fmFetch) -> 200", newRes.status, 200);
    ok("D2 new code sent a valid x-mas", serverXmasOk(hdrOf(calls[calls.length - 1].init), "/api/data/matches?date=20261203"));
  } finally { globalThis.fetch = realFetch; }
}

{ // D3/D4. 401 missing / url-mismatch / malformed -> returned as-is, NO retry
  for (const reason of ["missing", "url-mismatch", "malformed"]) {
    fmXmasResetForTest();
    const calls = [];
    globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return mockRes(401, "", { "x-mas-rejected": reason }); };
    try {
      const r = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA);
      eq(`D3 401 ${reason} -> no retry (1 call)`, calls.length, 1);
      eq(`D3 401 ${reason} -> 401 returned`, r.status, 401);
    } finally { globalThis.fetch = realFetch; }
  }
}

{ // D5. 401 code-expired, server 2h ahead -> retry once WITH adopted skew
  fmXmasResetForTest();
  const calls = [];
  const serverNow = Date.now() + 2 * 3600000;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1) return mockRes(401, "", { "x-mas-rejected": "code-expired", date: new Date(serverNow).toUTCString() });
    return mockRes(200, { leagues: [] });
  };
  try {
    const r = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA);
    eq("D5 code-expired -> retry once (2 calls)", calls.length, 2);
    eq("D5 retry -> 200", r.status, 200);
    const code2 = decodeXmas(xmasOf(calls[1].init)).body.code;
    ok("D5 retry code adopts ~+2h skew", Math.abs(code2 - serverNow) < 10000, `code2=${code2} serverNow=${serverNow}`);
  } finally { globalThis.fetch = realFetch; }
}

{ // D6. 401 code-expired, server 30 min ahead (drift <= 1h) -> retry once WITHOUT adopting skew
  fmXmasResetForTest();
  const calls = [];
  const serverNow = Date.now() + 30 * 60000;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1) return mockRes(401, "", { "x-mas-rejected": "code-expired", date: new Date(serverNow).toUTCString() });
    return mockRes(200, { leagues: [] });
  };
  try {
    const r = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA);
    eq("D6 small-drift code-expired -> retry once (2 calls)", calls.length, 2);
    eq("D6 retry -> 200", r.status, 200);
    const code2 = decodeXmas(xmasOf(calls[1].init)).body.code;
    ok("D6 retry code stays ~now (skew NOT adopted)", Math.abs(code2 - Date.now()) < 10000, `code2=${code2}`);
  } finally { globalThis.fetch = realFetch; }
}

// D7/D8. 401 bad-signature / build-too-old -> re-derive from live _app chunk, retry once with NEW constants
const NEW_FOO = "production:" + "a".repeat(40);
const NEW_BT = "1796300000000";
const NEW_SALT = "b".repeat(64);
const FAKE_HOME = '<html><head><script src="https://static.fotmob.com/_next/static/chunks/pages/_app-abcdef0123456789.js"></script></head></html>';
const FAKE_CHUNK = 'x={foo:"' + NEW_FOO + '",buildTime:"' + NEW_BT + '"},o=u(`${JSON.stringify(n)}' + NEW_SALT + '`);';
for (const reason of ["bad-signature", "build-too-old"]) {
  fmXmasResetForTest();
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u === "https://www.fotmob.com/") return mockRes(200, FAKE_HOME);
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, FAKE_CHUNK);
    if (u.startsWith("https://www.fotmob.com/api/")) {
      if (calls.filter((c) => c.url.startsWith("https://www.fotmob.com/api/")).length === 1) return mockRes(401, "", { "x-mas-rejected": reason });
      return mockRes(200, { leagues: [] });
    }
    return mockRes(404, "");
  };
  try {
    const r = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA);
    eq(`D7 401 ${reason} -> 4 fetches (api, home, chunk, api)`, calls.length, 4);
    eq(`D7 401 ${reason} -> retry 200`, r.status, 200);
    const retryDec = decodeXmas(xmasOf(calls[3].init));
    eq(`D7 401 ${reason} -> retry uses re-derived foo`, retryDec.body.foo, NEW_FOO);
    eq(`D7 401 ${reason} -> retry uses re-derived buildTime`, retryDec.body.buildTime, NEW_BT);
    ok(`D7 401 ${reason} -> retry signature valid under NEW salt`, serverXmasOk(hdrOf(calls[3].init), "/api/data/matches?date=20261203", NEW_FOO, NEW_BT, NEW_SALT));
    eq(`D7 401 ${reason} -> constants adopted`, fmXmasConsts.foo, NEW_FOO);
  } finally { globalThis.fetch = realFetch; }
  fmXmasResetForTest(); // restore shipped constants for later cases
}

{ // D9. 401 bad-signature but re-derive finds IDENTICAL constants -> NO retry (api, home, chunk only)
  fmXmasResetForTest();
  const calls = [];
  const SAME_CHUNK = 'x={foo:"' + FOO + '",buildTime:"' + BT + '"},o=u(`${JSON.stringify(n)}' + SALT + '`);';
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u === "https://www.fotmob.com/") return mockRes(200, FAKE_HOME);
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, SAME_CHUNK);
    return mockRes(401, "", { "x-mas-rejected": "bad-signature" });
  };
  try {
    const r = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA);
    eq("D9 identical re-derive -> no retry (3 calls)", calls.length, 3);
    eq("D9 identical re-derive -> 401 returned", r.status, 401);
  } finally { globalThis.fetch = realFetch; }
}

{ // D10. non-FotMob URL (ESPN) -> plain passthrough, NO x-mas added
  fmXmasResetForTest();
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return mockRes(200, {}); };
  try {
    const r = await fmFetch("https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard?dates=20261203", EH);
    eq("D10 ESPN -> 1 call", calls.length, 1);
    ok("D10 ESPN -> no x-mas header", !("x-mas" in hdrOf(calls[0].init)));
    ok("D10 ESPN -> init passed through", hdrOf(calls[0].init)["user-agent"] === "Mozilla/5.0");
    eq("D10 ESPN -> 200", r.status, 200);
  } finally { globalThis.fetch = realFetch; }
}

{ // D11. the wrapper signs the EXACT relative URL requested (no url-mismatch by construction)
  fmXmasResetForTest();
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return mockRes(200, {}); };
  try {
    await fmFetch("https://www.fotmob.com/api/data/leagues?id=42&season=2026/2027", FMUA);
    await fmFetch("https://www.fotmob.com/api/data/matchDetails?matchId=5795528", FMUA);
    eq("D11 signed url is the exact relative path+query (leagues)", decodeXmas(xmasOf(calls[0].init)).body.url, "/api/data/leagues?id=42&season=2026/2027");
    eq("D11 signed url is the exact relative path+query (details)", decodeXmas(xmasOf(calls[1].init)).body.url, "/api/data/matchDetails?matchId=5795528");
  } finally { globalThis.fetch = realFetch; }
}

{ // D12. srcFb-style init (bare EH + AbortSignal) passes through; only x-mas is added
  fmXmasResetForTest();
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return mockRes(200, { fixtures: [] }); };
  try {
    const ctl = new AbortController();
    const r = await fmFetch("https://www.fotmob.com/api/data/fixtures?id=516", { ...EH, signal: ctl.signal });
    eq("D12 srcFb init -> 1 call", calls.length, 1);
    ok("D12 srcFb UA kept (Mozilla/5.0)", hdrOf(calls[0].init)["user-agent"] === "Mozilla/5.0");
    ok("D12 srcFb x-mas added", !!xmasOf(calls[0].init));
    ok("D12 srcFb signal passes through", calls[0].init.signal === ctl.signal);
    eq("D12 srcFb -> 200", r.status, 200);
  } finally { globalThis.fetch = realFetch; }
}

// --- E. fmDayBundle integration (mocked): bundle parses AND the request carries x-mas ---
{
  fmXmasResetForTest();
  const calls = [];
  const bundle = { leagues: [{ name: "English Premier League", ccode: "ENG", matches: [{ id: 5795528, home: { name: "Tottenham" }, away: { name: "Fulham" }, status: { started: true, finished: false } }] }] };
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return mockRes(200, bundle); };
  try {
    const j = await fmDayBundle({}, "20261203");
    eq("E fmDayBundle returns the bundle", JSON.stringify(j), JSON.stringify(bundle));
    eq("E fmDayBundle fetched once", calls.length, 1);
    ok("E fmDayBundle request carries valid x-mas", serverXmasOk(hdrOf(calls[0].init), "/api/data/matches?date=20261203"));
  } finally { globalThis.fetch = realFetch; }
}
{
  fmXmasResetForTest();
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return mockRes(401, "", { "x-mas-rejected": "missing" }); };
  try {
    const j = await fmDayBundle({}, "20261203");
    eq("E fmDayBundle 401 -> null (fail-closed, unchanged)", j, null);
    eq("E fmDayBundle 401 -> no retry", calls.length, 1);
  } finally { globalThis.fetch = realFetch; }
}

// --- F. source-level guard: NO FotMob /api fetch remains unwrapped ---
{
  const src = readFileSync("./worker.js", "utf8");
  const rawApiFetches = [...src.matchAll(/await fetch\([^)]*fotmob\.com\/api[^)]*\)/g)].map((m) => m[0]);
  eq("F no raw fetch() of fotmob.com/api remains", rawApiFetches.length, 0);
  const wrapped = [...src.matchAll(/await fmFetch\([^)]*fotmob\.com\/api[^)]*\)/g)].length;
  const site = (s) => src.split(s).length - 1;
  ok("F all 9 FotMob api sites go through fmFetch", site("await fmFetch(`https://www.fotmob.com/api/data/matches?date=${d}`, FMUA, env)") === 1
    && site("await fmFetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA, env)") === 2 // referee + cup leg
    && site('await fmFetch("https://www.fotmob.com/api/data/leagues?id=112&season=2026", FMUA, env)') === 1
    && site("await fmFetch(`https://www.fotmob.com/api/data/matches?date=${ymd}`, FMUA, env)") === 1
    && site("await fmFetch(SRCFB_FM_URL,") === 1 && site("await fmFetch(SRCFB_FM_DETAILS_URL(") === 1
    && site("await fmFetch(FM_UCL_LEAGUE,") === 1,
    `ref-day=${site("await fmFetch(`https://www.fotmob.com/api/data/matches?date=${d}`, FMUA, env)")} ref/cup-details=${site("await fmFetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA, env)")} arg=${site('await fmFetch("https://www.fotmob.com/api/data/leagues?id=112&season=2026", FMUA, env)')} day=${site("await fmFetch(`https://www.fotmob.com/api/data/matches?date=${ymd}`, FMUA, env)")} srcfb=${site("await fmFetch(SRCFB_FM_URL,")}/${site("await fmFetch(SRCFB_FM_DETAILS_URL(")} awards=${site("await fmFetch(FM_UCL_LEAGUE,")}`);
  ok("F mcCountedFetch routes through fmFetch", src.includes("const res = await fmFetch(url, init, env);")); // 2026-12-09 (FotMob systemic fix): env threaded so the KV store is reachable from the counted path
  ok("F x-mas helper present", src.includes("function fmXmasFor(") && src.includes("function fmMd5Hex(") && src.includes("function fmXmasRederive("));
  ok("F systemic-fix helpers present", src.includes("function fmXmasParseChunk(") && src.includes("function fmLoadConstants(") && src.includes("function fmValidateAndStore(") && src.includes("function fmLog(") && src.includes("function fmXmasRederiveCandidate("));
}

fmXmasResetForTest();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
