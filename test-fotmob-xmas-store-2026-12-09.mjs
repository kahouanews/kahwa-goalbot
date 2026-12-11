// test-fotmob-xmas-store-2026-12-09.mjs — FotMob systemic fix, goalbot leg (phases 1–4).
// Canonical parser (§5), F-1 logging (§7, passive + active), read-only KV path (§2.4,
// env.STATE), goalbot-first writer fmValidateAndStore (§3 gate + §4 ladder).
// ALL network is MOCKED (no live FotMob calls, no live KV). ALL fixtures use
// SYNTHETIC constants (generated hex) — never live FotMob values.
// Run: node test-fotmob-xmas-store-2026-12-09.mjs
import { createHash } from "node:crypto";
import { fmXmasParseChunk, fmXmasParseBuildId, fmXmasShapeOk, fmXmasRederive, fmXmasRederiveCandidate, fmLoadConstants, fmValidateAndStore, fmXmasRefreshLast200, fmFetch, fmXmasConsts, fmXmasResetForTest, fmLog } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  " + extra)); cond ? pass++ : fail++; };
const eq = (name, got, want) => ok(name, got === want, `\n  got:  ${got}\n  want: ${want}`);

const realFetch = globalThis.fetch;
const realLog = console.log;
const mockRes = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => { const kk = String(k).toLowerCase(); for (const h of Object.keys(headers)) if (h.toLowerCase() === kk) return headers[h]; return null; } },
  json: async () => body,
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});
const decodeXmas = (v) => JSON.parse(Buffer.from(v, "base64").toString("utf8"));
const serverXmasOk = (headers, relUrl, foo, bt, salt) => {
  const v = (headers || {})["x-mas"];
  if (!v) return false;
  try {
    const outer = JSON.parse(Buffer.from(v, "base64").toString("utf8"));
    if (outer.body.url !== relUrl || outer.body.foo !== foo || String(outer.body.buildTime) !== String(bt)) return false;
    return createHash("md5").update(JSON.stringify(outer.body) + salt).digest("hex").toUpperCase() === outer.signature;
  } catch { return false; }
};
const hdrOf = (init) => ((init && init.headers) || {});
const FMUA = { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "accept": "application/json" } };

// --- Synthetic fixtures (generated hex; never live FotMob values) ---
const SYN_FOO = "production:" + "11".repeat(20);
const SYN_SALT = "22".repeat(32);
const SYN_BT = String(Math.max(Date.now() - 3600000, Number(fmXmasConsts.buildTime) + 3600000)); // newer than the baked floor (monotonicity gate) and inside the ±90d/+7d shape bounds — a fresh baked rotation must not break this fixture (11 Dec 2026)
const NEW_FOO = "production:" + "33".repeat(20);
const NEW_SALT = "44".repeat(32);
const NEW_BT = String(Number(SYN_BT) + 3000000); // newer than SYN_BT
const SYN_BUILD = "synBuildAAA111";
const NEW_BUILD = "synBuildBBB222";
const OLD_BUILD = "synBuildCCC333";
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const TOMORROW = ymdOf(new Date(Date.now() + 86400000));

const makeHome = (buildId, appHash = "abcdef0123456789") =>
  `<html><head><script>window.__NEXT_DATA__={"buildId":"${buildId}"};</script>` +
  `<script src="https://static.fotmob.com/_next/static/chunks/pages/_app-${appHash}.js"></script></head></html>`;
const makeChunk = ({ foo = SYN_FOO, bt = SYN_BT, salt = SYN_SALT, saltVar = "n", saltWrapped = true } = {}) =>
  `x={foo:"${foo}",buildTime:"${bt}"},o=u(\`${saltWrapped ? "${JSON.stringify(" + saltVar + ")}" : ""}${salt}\`);`;
const cand = (o = {}) => ({ foo: SYN_FOO, buildTime: SYN_BT, salt: SYN_SALT, buildId: SYN_BUILD, confidence: "exact_tuple", ...o });
const record = (o = {}) => ({
  schema: 1, foo: SYN_FOO, buildTime: Number(SYN_BT), salt: SYN_SALT, buildId: SYN_BUILD,
  derived_from: "homepage_app_chunk", observed_at: new Date().toISOString(),
  validated_at: new Date().toISOString(), validated_by: "goalbot",
  validation_route: "api-data-matches-date", status: "valid",
  last_200_at: new Date().toISOString(), last_reject_at: null, reject_reason: null, ...o,
});

// --- Fake KV (raw binding shape: plain get/put/getWithMetadata, no .raw wrapper) ---
class FakeKV {
  constructor() { this.store = new Map(); this.meta = new Map(); this.puts = []; this.gets = []; this.throwGet = false; this.throwPut = false; }
  async get(k) { this.gets.push(k); if (this.throwGet) throw new Error("kv down"); return this.store.has(k) ? this.store.get(k) : null; }
  async put(k, v, o) { this.puts.push(k); if (this.throwPut) throw new Error("kv put down"); this.store.set(k, v); }
  async getWithMetadata(k) { const v = await this.get(k); return { value: v, metadata: this.meta.get(k) || null }; }
  raw(k) { return this.store.has(k) ? this.store.get(k) : null; }
  setRaw(k, v) { this.store.set(k, v); }
}
const makeEnv = (kv) => ({ STATE: kv });
const readCands = (kv) => { const raw = kv.raw("fotmob:xmas:candidates"); return raw ? JSON.parse(raw) : null; };
const captureLogs = () => { const lines = []; console.log = (...a) => { lines.push(a.join(" ")); }; return { lines, restore() { console.log = realLog; } }; };
const xmasLines = (lines) => lines.filter((l) => l.startsWith('{"evt":"xmas"')).map((l) => JSON.parse(l));

// ================= 1. Canonical parser table (§5, §9.1) =================
{
  fmXmasResetForTest();
  const home = makeHome(SYN_BUILD);
  const p = fmXmasParseChunk(makeChunk(), home);
  eq("1a normal chunk -> exact_tuple", p.confidence, "exact_tuple");
  eq("1a normal chunk foo", p.foo, SYN_FOO);
  eq("1a normal chunk buildTime", p.buildTime, SYN_BT);
  eq("1a normal chunk salt", p.salt, SYN_SALT);
  eq("1a buildId from __NEXT_DATA__ (NOT the chunk URL)", p.buildId, SYN_BUILD);
  eq("1a renamed=false", p.renamed, false);
}
{
  fmXmasResetForTest();
  eq("1k buildId absent from homepage -> null", fmXmasParseBuildId("<html>no next data</html>"), null);
  eq("1k parser without buildId still parses the triple", fmXmasParseChunk(makeChunk(), "<html></html>").confidence, "exact_tuple");
  eq("1k parser without buildId reports buildId null", fmXmasParseChunk(makeChunk(), "<html></html>").buildId, null);
}
{
  fmXmasResetForTest();
  const p = fmXmasParseChunk(makeChunk({ saltVar: "t" }), makeHome(SYN_BUILD)); // FotMob renames the salt variable: anchored salt regex fails
  eq("1b renamed variable -> ranked_tuple", p.confidence, "ranked_tuple");
  eq("1b renamed variable values still exact", p.foo + "|" + p.buildTime + "|" + p.salt, SYN_FOO + "|" + SYN_BT + "|" + SYN_SALT);
  eq("1b renamed flag set (silent-rename warn)", p.renamed, true);
}
{
  fmXmasResetForTest();
  // Two unrelated 64-hex strings at EQUAL spread from the foo/buildTime pair -> tie -> ambiguous, never a guess.
  // Geometry: saltA at 0; foo value at 183; buildTime digits at 247; saltB at 430.
  // spreadA = 247 - 0 = 247; spreadB = 430 - 183 = 247 -> tie.
  const fooPart = `foo:"${SYN_FOO}",buildTime:"${SYN_BT}"`;
  const saltA = "55".repeat(32), saltB = "66".repeat(32);
  const chunk = saltA + " ".repeat(114) + fooPart + " ".repeat(169) + saltB;
  const p = fmXmasParseChunk(chunk, makeHome(SYN_BUILD));
  eq("1c multiple 64-hex, tied spread -> ambiguous", p.confidence, "ambiguous");
  eq("1c ambiguous returns no values", p.foo, null);
}
{
  fmXmasResetForTest();
  // Same shape, but saltB much closer than saltA -> strict minimum wins -> ranked_tuple with the nearer salt.
  const fooPart = `foo:"${SYN_FOO}",buildTime:"${SYN_BT}"`;
  const saltA = "55".repeat(32), saltB = "66".repeat(32);
  const chunk = saltA + " ".repeat(114) + fooPart + " ".repeat(10) + saltB;
  const p = fmXmasParseChunk(chunk, makeHome(SYN_BUILD));
  eq("1d multiple 64-hex, strict minimum -> ranked_tuple", p.confidence, "ranked_tuple");
  eq("1d nearest salt wins", p.salt, saltB);
}
{
  fmXmasResetForTest();
  eq("1e missing buildTime -> none", fmXmasParseChunk(`x={foo:"${SYN_FOO}"},o=u(\`\${JSON.stringify(n)}${SYN_SALT}\`);`, makeHome(SYN_BUILD)).confidence, "none");
  eq("1f missing foo -> none", fmXmasParseChunk(`x={buildTime:"${SYN_BT}"},o=u(\`\${JSON.stringify(n)}${SYN_SALT}\`);`, makeHome(SYN_BUILD)).confidence, "none");
  eq("1g missing salt -> none", fmXmasParseChunk(`x={foo:"${SYN_FOO}",buildTime:"${SYN_BT}"};`, makeHome(SYN_BUILD)).confidence, "none");
  const futureBt = String(Date.now() + 8 * 86400000);
  eq("1h future buildTime +8d -> none (shape reject)", fmXmasParseChunk(makeChunk({ bt: futureBt }), makeHome(SYN_BUILD)).confidence, "none");
  ok("1h future buildTime fails the shape gate", !fmXmasShapeOk(SYN_FOO, futureBt, SYN_SALT));
  ok("1h shape gate accepts the synthetic set", fmXmasShapeOk(SYN_FOO, SYN_BT, SYN_SALT));
  ok("1h shape gate rejects a short salt", !fmXmasShapeOk(SYN_FOO, SYN_BT, "22".repeat(10)));
  ok("1h shape gate rejects a non-production foo", !fmXmasShapeOk("production:" + "zz".repeat(20), SYN_BT, SYN_SALT));
}

// 1i. candidate older than baked defaults: parses fine, the GATE refuses it (monotonicity floor includes baked).
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const bakedBt = fmXmasConsts.buildTime; // the shipped 6th-build buildTime, read from the worker (never hardcoded here)
  const olderBt = String(Number(bakedBt) - 86400000);
  const p = fmXmasParseChunk(makeChunk({ bt: olderBt }), makeHome(OLD_BUILD));
  eq("1i older-than-baked chunk parses (exact_tuple)", p.confidence, "exact_tuple");
  const cap = captureLogs();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/api/data/matches?date=" + TOMORROW)) return mockRes(200, { leagues: [] }); // validation fetch: 200 even so
    return mockRes(404, "");
  };
  let written = false;
  try { written = await fmValidateAndStore(env, { foo: SYN_FOO, buildTime: olderBt, salt: SYN_SALT, buildId: OLD_BUILD, confidence: "exact_tuple" }, {}); } finally { globalThis.fetch = realFetch; cap.restore(); }
  eq("1i older-than-baked candidate is refused (monotonicity)", written, false);
  eq("1i no KV write happened", kv.puts.length, 0);
  ok("1i write_conflict_refused logged", xmasLines(cap.lines).some((l) => l.event === "write_conflict_refused"));
}

// 1j. stale-cached chunk: parses fine, validation must fail, no write.
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const p = fmXmasParseChunk(makeChunk(), makeHome(SYN_BUILD));
  eq("1j stale-cached chunk parses (exact_tuple)", p.confidence, "exact_tuple");
  const cap = captureLogs();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/api/data/matches?date=" + TOMORROW)) return mockRes(401, "", { "x-mas-rejected": "build-too-old" }); // validation fetch 401s: the cached chunk is stale
    return mockRes(404, "");
  };
  let written = true;
  try { written = await fmValidateAndStore(env, { foo: SYN_FOO, buildTime: SYN_BT, salt: SYN_SALT, buildId: SYN_BUILD, confidence: "exact_tuple" }, {}); } finally { globalThis.fetch = realFetch; cap.restore(); }
  eq("1j stale chunk: validation fails -> no write", written, false);
  eq("1j stale chunk: KV stays empty", readCands(kv), null);
  ok("1j gate_refuse (validation_no_200) logged", xmasLines(cap.lines).some((l) => l.event === "gate_refuse" && l.gate_reason === "validation_no_200"));
}

// ================= 2. Validity gate (§3, §9.2) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const cap = captureLogs();
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/api/data/matches?date=" + TOMORROW)) {
      return serverXmasOk(hdrOf(init), "/api/data/matches?date=" + TOMORROW, SYN_FOO, SYN_BT, SYN_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "bad-signature" });
    }
    return mockRes(404, "");
  };
  let written = false;
  try { written = await fmValidateAndStore(env, cand(), {}); } finally { globalThis.fetch = realFetch; cap.restore(); }
  eq("2a signed-fetch 200 -> written", written, true);
  const list = readCands(kv);
  eq("2a one candidate stored", list && list.length, 1);
  eq("2a stored buildId", list && list[0].buildId, SYN_BUILD);
  eq("2a stored buildTime is a JSON number (design §2.2)", typeof (list && list[0].buildTime), "number");
  eq("2a last_good:goalbot written", kv.raw("fotmob:xmas:last_good:goalbot"), JSON.stringify(SYN_BUILD));
  ok("2a gate_pass logged", xmasLines(cap.lines).some((l) => l.event === "gate_pass" && l.validated === true));
}
for (const status of [401, 500]) {
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const cap = captureLogs();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/api/data/matches?date=" + TOMORROW)) return mockRes(status, "");
    return mockRes(404, "");
  };
  let written = true;
  try { written = await fmValidateAndStore(env, cand(), {}); } finally { globalThis.fetch = realFetch; cap.restore(); }
  eq(`2b validation ${status} -> no write`, written, false);
  eq(`2b validation ${status} -> KV stays empty`, readCands(kv), null);
  ok(`2b validation ${status} -> gate_refuse logged`, xmasLines(cap.lines).some((l) => l.event === "gate_refuse" && l.gate_reason === "validation_no_200"));
}

// 2c. write-back on a retry-200 (phase-4 happy path): 401 -> re-derive -> retry 200 -> store.
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url); calls.push({ url: u, init });
    if (u === "https://www.fotmob.com/") return mockRes(200, makeHome(NEW_BUILD));
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, makeChunk({ foo: NEW_FOO, bt: NEW_BT, salt: NEW_SALT }));
    if (u.startsWith("https://www.fotmob.com/api/")) {
      if (u.includes("date=" + TOMORROW)) return serverXmasOk(hdrOf(init), "/api/data/matches?date=" + TOMORROW, NEW_FOO, NEW_BT, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "bad-signature" });
      if (calls.filter((c) => c.url.startsWith("https://www.fotmob.com/api/") && !c.url.includes("date=" + TOMORROW)).length === 1) return mockRes(401, "", { "x-mas-rejected": "build-too-old" });
      return serverXmasOk(hdrOf(init), "/api/data/matches?date=20261203", NEW_FOO, NEW_BT, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "bad-signature" });
    }
    return mockRes(404, "");
  };
  let res = null;
  try { res = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); } finally { globalThis.fetch = realFetch; }
  eq("2c 401 -> re-derive -> retry 200", res && res.status, 200);
  const list = readCands(kv);
  eq("2c re-derived candidate written to KV", list && list.length, 1);
  eq("2c written buildId", list && list[0].buildId, NEW_BUILD);
  eq("2c module constants adopted the new set", fmXmasConsts.foo, NEW_FOO);
}

// ================= 3. Advance-only monotonicity + regression override (§3.4, §6 F1, §9.3) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/api/data/matches?date=" + TOMORROW)) {
      // validation fetch: accept any well-signed candidate (the mock gate checks the signature against the presented constants)
      try { const d = decodeXmas(hdrOf(init)["x-mas"]); return serverXmasOk(hdrOf(init), "/api/data/matches?date=" + TOMORROW, d.body.foo, d.body.buildTime, cand().salt) || serverXmasOk(hdrOf(init), "/api/data/matches?date=" + TOMORROW, d.body.foo, d.body.buildTime, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", {}); } catch { return mockRes(401, "", {}); }
    }
    return mockRes(404, "");
  };
  try {
    const newer = cand({ foo: NEW_FOO, buildTime: NEW_BT, salt: NEW_SALT, buildId: NEW_BUILD });
    eq("3a newer candidate writes first", await fmValidateAndStore(env, newer, {}), true);
    const olderBt = String(Number(NEW_BT) - 86400000);
    const older = cand({ foo: SYN_FOO, buildTime: olderBt, salt: SYN_SALT, buildId: OLD_BUILD });
    const cap = captureLogs();
    let w2 = true;
    try { w2 = await fmValidateAndStore(env, older, {}); } finally { cap.restore(); }
    eq("3b older buildTime refused (monotonicity)", w2, false);
    ok("3b write_conflict_refused logged", xmasLines(cap.lines).some((l) => l.event === "write_conflict_refused"));
    // Regression override: owner sets mode=regress:<olderBuildId> -> the correct-but-older set is admitted (audit-trailed).
    kv.setRaw("fotmob:xmas:mode", "regress:" + OLD_BUILD);
    fmXmasResetForTest(); // clears the write throttle + snapshot, NOT the mock KV
    const cap2 = captureLogs();
    let w3 = false;
    try { w3 = await fmValidateAndStore(env, older, {}); } finally { cap2.restore(); }
    eq("3c regress:<buildId> override admits the older set", w3, true);
    ok("3c regress_override audit line logged", xmasLines(cap2.lines).some((l) => l.outcome === "regress_override"));
    eq("3c store now holds 2 candidates", readCands(kv).length, 2);
    // Expired override (metadata set_at > 30 min ago) -> refused again.
    const thirdBt = String(Number(olderBt) - 86400000);
    const third = cand({ foo: SYN_FOO, buildTime: thirdBt, salt: SYN_SALT, buildId: "synBuildDDD444" });
    kv.setRaw("fotmob:xmas:mode", "regress:synBuildDDD444");
    kv.meta.set("fotmob:xmas:mode", { set_at: Date.now() - 31 * 60000 });
    fmXmasResetForTest();
    eq("3d expired regress override -> refused", await fmValidateAndStore(env, third, {}), false);
    // Override for a DIFFERENT buildId does not admit this one.
    kv.setRaw("fotmob:xmas:mode", "regress:someOtherBuild");
    kv.meta.delete("fotmob:xmas:mode");
    fmXmasResetForTest();
    eq("3e regress override for another buildId -> refused", await fmValidateAndStore(env, third, {}), false);
  } finally { globalThis.fetch = realFetch; }
}

// ================= 4. KV read fallback (§6 F3, §9.4) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const r = await fmLoadConstants(env);
  eq("4a KV miss -> baked", r.source, "baked");
  eq("4a KV miss -> baked foo", r.set.foo, fmXmasConsts.foo);
}
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  kv.setRaw("fotmob:xmas:candidates", "{not json");
  const r = await fmLoadConstants(env);
  eq("4b malformed KV JSON -> baked, never throws", r.source, "baked");
}
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  kv.setRaw("fotmob:xmas:candidates", JSON.stringify([record({ last_200_at: new Date(Date.now() - 25 * 3600000).toISOString() })]));
  const r = await fmLoadConstants(env);
  eq("4c stale last_200_at (>24 h) -> baked", r.source, "baked");
}
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  kv.throwGet = true;
  let threw = false, r = null;
  try { r = await fmLoadConstants(env); } catch { threw = true; }
  eq("4d unreachable KV -> never throws", threw, false);
  eq("4d unreachable KV -> baked", r && r.source, "baked");
}

// ================= 5. Multi-candidate (§2.4, §9.5) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const older = record({ foo: SYN_FOO, buildTime: Number(SYN_BT), salt: SYN_SALT, buildId: SYN_BUILD, last_200_at: new Date(Date.now() - 3600000).toISOString(), validated_at: new Date(Date.now() - 3600000).toISOString() });
  const newer = record({ foo: NEW_FOO, buildTime: Number(NEW_BT), salt: NEW_SALT, buildId: NEW_BUILD, last_200_at: new Date(Date.now() - 600000).toISOString(), validated_at: new Date(Date.now() - 600000).toISOString() });
  kv.setRaw("fotmob:xmas:candidates", JSON.stringify([newer, older]));
  kv.setRaw("fotmob:xmas:last_good:goalbot", JSON.stringify(SYN_BUILD)); // this runtime's last-good is the OLDER build (staged rollout)
  const r = await fmLoadConstants(env);
  eq("5a runtime last_good preferred over the newer candidate", r.set.buildId, SYN_BUILD);
  eq("5a needsReproof false (last_200_at 1 h old)", r.needsReproof, false);
  // The last-good candidate 401s -> the ladder tries the next valid candidate (the newer one) -> 200.
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url); calls.push({ url: u, init });
    if (u.startsWith("https://www.fotmob.com/api/")) {
      if (serverXmasOk(hdrOf(init), "/api/data/matches?date=20261203", NEW_FOO, NEW_BT, NEW_SALT)) return mockRes(200, { leagues: [] });
      return mockRes(401, "", { "x-mas-rejected": "build-too-old" });
    }
    if (u === "https://www.fotmob.com/") return mockRes(200, makeHome(NEW_BUILD));
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, makeChunk({ foo: NEW_FOO, bt: NEW_BT, salt: NEW_SALT }));
    return mockRes(404, "");
  };
  let res = null;
  try { res = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); } finally { globalThis.fetch = realFetch; }
  eq("5b rejected last-good -> alternate candidate serves 200", res && res.status, 200);
  eq("5b alternate adopted into module constants", fmXmasConsts.foo, NEW_FOO);
  eq("5b no KV write on the alternate path (last_good untouched)", kv.puts.length, 0);
  // needsReproof: a candidate whose last_200_at is > 6 h old flags re-proof.
  fmXmasResetForTest();
  const kv2 = new FakeKV(); const env2 = makeEnv(kv2);
  kv2.setRaw("fotmob:xmas:candidates", JSON.stringify([record({ last_200_at: new Date(Date.now() - 7 * 3600000).toISOString() })]));
  const r2 = await fmLoadConstants(env2);
  eq("5c last_200_at 7 h old -> needsReproof true", r2.needsReproof, true);
  eq("5c stale-but-trusted candidate still serves (24 h window)", r2.source, "kv");
}

// ================= 6. Throttle alignment (§4, §9.6) =================
{
  fmXmasResetForTest();
  let homes = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u === "https://www.fotmob.com/") { homes++; return mockRes(200, makeHome(NEW_BUILD)); }
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, makeChunk({ foo: NEW_FOO, bt: NEW_BT, salt: NEW_SALT }));
    return mockRes(404, "");
  };
  try {
    eq("6a first re-derive succeeds", await fmXmasRederive(), true);
    eq("6a one homepage fetch", homes, 1);
    eq("6b second re-derive inside 10 min is throttled (no fetch)", await fmXmasRederive(), false);
    eq("6b still one homepage fetch", homes, 1);
  } finally { globalThis.fetch = realFetch; }
}
{
  // No retry on identical constants (goalbot behaviour, locked in by test): 401 -> re-derive finds the SAME set -> 3 calls, 401 returned.
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = String(url); calls.push(u);
    if (u === "https://www.fotmob.com/") return mockRes(200, makeHome("synBuildBaked"));
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, makeChunk({ foo: fmXmasConsts.foo, bt: fmXmasConsts.buildTime, salt: fmXmasConsts.salt }));
    if (u.startsWith("https://www.fotmob.com/api/")) return mockRes(401, "", { "x-mas-rejected": "bad-signature" });
    return mockRes(404, "");
  };
  let res = null;
  try { res = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); } finally { globalThis.fetch = realFetch; }
  eq("6c identical re-derive -> no retry (3 calls: api, home, chunk)", calls.length, 3);
  eq("6c identical re-derive -> 401 returned", res && res.status, 401);
  eq("6c identical re-derive -> no KV write", kv.puts.length, 0);
}

// ================= 7. Cache-busted second re-derive (§4 step 4, §9.7) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url); calls.push({ url: u, init });
    if (u === "https://www.fotmob.com/") return mockRes(200, makeHome("synBuildBaked"), { age: "4000" }); // stale homepage edge
    if (u.includes("xmasbust=")) {
      if (u.startsWith("https://www.fotmob.com/")) return mockRes(200, makeHome(NEW_BUILD), { age: "0" });
      return mockRes(200, makeChunk({ foo: NEW_FOO, bt: NEW_BT, salt: NEW_SALT })); // busted chunk: the NEW set
    }
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, makeChunk({ foo: fmXmasConsts.foo, bt: fmXmasConsts.buildTime, salt: fmXmasConsts.salt })); // first chunk: the SAME (stale) set
    if (u.startsWith("https://www.fotmob.com/api/")) {
      if (u.includes("date=" + TOMORROW)) return serverXmasOk(hdrOf(init), "/api/data/matches?date=" + TOMORROW, NEW_FOO, NEW_BT, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "bad-signature" });
      return serverXmasOk(hdrOf(init), "/api/data/matches?date=20261203", NEW_FOO, NEW_BT, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "build-too-old" });
    }
    return mockRes(404, "");
  };
  let res = null;
  try { res = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); } finally { globalThis.fetch = realFetch; }
  eq("7a cache-busted re-derive heals the call -> 200", res && res.status, 200);
  const bustedHome = calls.find((c) => c.url.includes("xmasbust=") && c.url.startsWith("https://www.fotmob.com/"));
  ok("7b second homepage fetch carries the cache-defeating parameter", !!bustedHome);
  eq("7b busted homepage fetch uses cache:no-store", bustedHome && bustedHome.init && bustedHome.init.cache, "no-store");
  ok("7c busted chunk fetch happened", calls.some((c) => c.url.includes("xmasbust=") && c.url.startsWith("https://static.fotmob.com/")));
  const list = readCands(kv);
  eq("7d busted set written to KV after the retry 200", list && list.length, 1);
  eq("7d written buildId is the busted build", list && list[0].buildId, NEW_BUILD);
}

// ================= 8. Write-back throttle (§2.3, §3.5, §9.8) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/api/data/matches?date=" + TOMORROW)) {
      try { const d = decodeXmas(hdrOf(init)["x-mas"]); return serverXmasOk(hdrOf(init), "/api/data/matches?date=" + TOMORROW, d.body.foo, d.body.buildTime, d.body.foo === NEW_FOO ? NEW_SALT : SYN_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", {}); } catch { return mockRes(401, "", {}); }
    }
    return mockRes(404, "");
  };
  try {
    eq("8a first-ever write lands", await fmValidateAndStore(env, cand(), {}), true);
    eq("8a two KV puts (candidates + last_good)", kv.puts.length, 2);
    eq("8b immediate re-write of the same fresh candidate: stored, no extra write", await fmValidateAndStore(env, cand(), {}), true);
    eq("8b still two KV puts", kv.puts.length, 2);
    // Age the stored last_200_at past 30 min, then re-write inside the 10-min per-candidate throttle -> refused.
    const aged = readCands(kv); aged[0].last_200_at = new Date(Date.now() - 40 * 60000).toISOString();
    kv.setRaw("fotmob:xmas:candidates", JSON.stringify(aged));
    const cap = captureLogs();
    let w = true;
    try { w = await fmValidateAndStore(env, cand(), {}); } finally { cap.restore(); }
    eq("8c refresh inside the 10-min write throttle -> refused", w, false);
    eq("8c still two KV puts", kv.puts.length, 2);
    ok("8c write_throttle logged", xmasLines(cap.lines).some((l) => l.event === "gate_refuse" && l.gate_reason === "write_throttle"));
    // The throttle is per-isolate: a fresh isolate (reset) may refresh.
    fmXmasResetForTest();
    eq("8d after throttle expiry (fresh isolate) the refresh lands", await fmValidateAndStore(env, cand(), {}), true);
    ok("8d refresh wrote (puts grew)", kv.puts.length > 2);
  } finally { globalThis.fetch = realFetch; }
}

// ================= 9. Kill switch (§6 F9, §9.9) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  kv.setRaw("fotmob:xmas:candidates", JSON.stringify([record()]));
  kv.setRaw("fotmob:xmas:mode", "off");
  const r = await fmLoadConstants(env);
  eq("9a mode=off -> baked, KV candidate ignored", r.source, "baked");
  eq("9a mode=off -> baked foo served", r.set.foo, fmXmasConsts.foo); // fmXmasConsts is the baked set after reset
  // The fetch still works via the legacy path (401 -> re-derive -> retry), with no KV writes.
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url); calls.push(u);
    if (u === "https://www.fotmob.com/") return mockRes(200, makeHome(NEW_BUILD));
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, makeChunk({ foo: NEW_FOO, bt: NEW_BT, salt: NEW_SALT }));
    if (u.startsWith("https://www.fotmob.com/api/")) {
      if (u.includes("date=" + TOMORROW)) return mockRes(200, { leagues: [] });
      return serverXmasOk(hdrOf(init), "/api/data/matches?date=20261203", NEW_FOO, NEW_BT, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "build-too-old" });
    }
    return mockRes(404, "");
  };
  let res = null;
  try { res = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); } finally { globalThis.fetch = realFetch; }
  eq("9b mode=off -> legacy path serves the fetch (200)", res && res.status, 200);
  eq("9b mode=off -> no KV writes", kv.puts.length, 0);
  // Second fetch in the same isolate: the mode=off snapshot is cached, no KV re-read.
  const getsBefore = kv.gets.length;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("https://www.fotmob.com/api/")) return serverXmasOk(hdrOf(init), "/api/data/matches?date=20261203", NEW_FOO, NEW_BT, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "build-too-old" });
    if (u === "https://www.fotmob.com/") return mockRes(200, makeHome(NEW_BUILD));
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, makeChunk({ foo: NEW_FOO, bt: NEW_BT, salt: NEW_SALT }));
    return mockRes(404, "");
  };
  try { await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); } finally { globalThis.fetch = realFetch; }
  eq("9c mode=off snapshot cached: no KV re-read on the second fetch", kv.gets.length, getsBefore);
  // And the writer refuses while the switch is off.
  fmXmasResetForTest();
  globalThis.fetch = async () => mockRes(200, { leagues: [] });
  let w = true;
  try { w = await fmValidateAndStore(env, cand({ buildId: NEW_BUILD, foo: NEW_FOO, buildTime: NEW_BT, salt: NEW_SALT }), { status: 200, fresh: true }); } finally { globalThis.fetch = realFetch; }
  eq("9d mode=off -> writer refuses", w, false);
}

// ================= 10. F-1 log shape (§7, §9.10) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  kv.setRaw("fotmob:xmas:candidates", JSON.stringify([record()]));
  const cap = captureLogs();
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("https://www.fotmob.com/api/")) return serverXmasOk(hdrOf(init), "/api/data/matches?date=20261203", SYN_FOO, SYN_BT, SYN_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "build-too-old" });
    return mockRes(404, "");
  };
  try {
    await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); // KV hit 200
    kv.setRaw("fotmob:xmas:mode", "off"); // the next resolve reads mode=off (snapshot aged out? no — reset first)
    fmXmasResetForTest();
    await fmLoadConstants(env); // mode=off path (no fetch involved)
  } finally { globalThis.fetch = realFetch; cap.restore(); }
  const lines = xmasLines(cap.lines);
  ok("10a at least one F-1 line was emitted", lines.length >= 1);
  const required = ["evt", "isolate", "phase", "src", "event", "runtime", "buildId_before", "buildId_after", "validated", "kv_hit", "subreq_ext", "subreq_int", "latency_ms", "outcome", "foo8", "salt8", "homepage_age", "chunk_bytes", "ts"];
  ok("10b every line carries the §7 shape", lines.every((l) => required.every((k) => k in l)));
  ok("10c isolate is 8 hex chars and stable across the sequence", lines.length > 0 && /^[0-9a-f]{8}$/.test(lines[0].isolate) && lines.every((l) => l.isolate === lines[0].isolate));
  ok("10d foo8/salt8 are exactly 8 hex chars (truncated)", lines.every((l) => /^[0-9a-f]{8}$/.test(l.foo8) && /^[0-9a-f]{8}$/.test(l.salt8)));
  const fullFoo = SYN_FOO, fullSalt = SYN_SALT, fullNewFoo = NEW_FOO, fullNewSalt = NEW_SALT;
  ok("10e NO full foo/salt anywhere in the output (grep-asserted)", !cap.lines.some((l) => l.includes(fullFoo) || l.includes(fullSalt) || l.includes(fullNewFoo) || l.includes(fullNewSalt)));
  ok("10f a kv-hit 200 line exists", lines.some((l) => l.event === "resolve_store_hit" && l.outcome === "200" && l.kv_hit === true));
}

// ================= 11. Writer-throw fallback (§6 F6, §9.11) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  kv.throwPut = true; // reads fine, every put throws
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === "https://www.fotmob.com/") return mockRes(200, makeHome(NEW_BUILD));
    if (u.startsWith("https://static.fotmob.com/")) return mockRes(200, makeChunk({ foo: NEW_FOO, bt: NEW_BT, salt: NEW_SALT }));
    if (u.startsWith("https://www.fotmob.com/api/")) {
      if (u.includes("date=" + TOMORROW)) return serverXmasOk(hdrOf(init), "/api/data/matches?date=" + TOMORROW, NEW_FOO, NEW_BT, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "bad-signature" });
      return serverXmasOk(hdrOf(init), "/api/data/matches?date=20261203", NEW_FOO, NEW_BT, NEW_SALT) ? mockRes(200, { leagues: [] }) : mockRes(401, "", { "x-mas-rejected": "build-too-old" });
    }
    return mockRes(404, "");
  };
  const cap = captureLogs();
  let res = null;
  try { res = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); } finally { globalThis.fetch = realFetch; cap.restore(); }
  eq("11a writer throws -> old path still serves the fetch (200)", res && res.status, 200);
  ok("11b kv_write_failed logged", xmasLines(cap.lines).some((l) => l.event === "kv_write_failed"));
  eq("11c nothing stored (puts all threw)", readCands(kv), null);
}

// ================= 12. Logging-never-blocks (§6 F8, §9.12) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  globalThis.fetch = async () => mockRes(200, { leagues: [] });
  const origLog = console.log;
  console.log = () => { throw new Error("log sink down"); };
  let res = null, threw = false;
  try { res = await fmFetch("https://www.fotmob.com/api/data/matches?date=20261203", FMUA, env); } catch { threw = true; } finally { console.log = origLog; globalThis.fetch = realFetch; }
  eq("12a throwing log sink -> fetch still succeeds", threw, false);
  eq("12b throwing log sink -> 200 returned", res && res.status, 200);
  console.log = () => { throw new Error("log sink down"); };
  let logThrew = false;
  try { fmLog("resolve_store_hit", { outcome: "200" }); } catch { logThrew = true; } finally { console.log = origLog; }
  eq("12c fmLog itself never throws", logThrew, false);
}

// ================= 13. Read-side gate (§3, §9.13) =================
{
  fmXmasResetForTest();
  const kv = new FakeKV(); const env = makeEnv(kv);
  const badSchema = record({ schema: 2, buildId: "synBadSchema" });
  const badShape = record({ salt: "zz", buildId: "synBadShape" });
  const suspect = record({ foo: NEW_FOO, buildTime: Number(NEW_BT), salt: NEW_SALT, buildId: NEW_BUILD, status: "suspect", last_reject_at: new Date().toISOString(), reject_reason: "build-too-old", last_200_at: new Date(Date.now() - 300000).toISOString(), validated_at: new Date(Date.now() - 300000).toISOString() });
  const valid = record({ last_200_at: new Date(Date.now() - 3600000).toISOString(), validated_at: new Date(Date.now() - 3600000).toISOString() });
  kv.setRaw("fotmob:xmas:candidates", JSON.stringify([badSchema, badShape, suspect, valid]));
  const rawBefore = kv.raw("fotmob:xmas:candidates");
  // last_good points at the suspect -> still tried for its own runtime.
  kv.setRaw("fotmob:xmas:last_good:goalbot", JSON.stringify(NEW_BUILD));
  const r1 = await fmLoadConstants(env);
  eq("13a suspect pointed at by last_good is still tried", r1.set.buildId, NEW_BUILD);
  // No last_good -> the valid set wins over the suspect, even though the suspect is fresher (valid-before-suspect ordering).
  fmXmasResetForTest();
  kv.setRaw("fotmob:xmas:last_good:goalbot", JSON.stringify("no-such-build"));
  const r2 = await fmLoadConstants(env);
  eq("13b valid candidate preferred over a fresher suspect", r2.set.buildId, SYN_BUILD);
  eq("13c consumer never deletes shared KV (malformed entries intact)", kv.raw("fotmob:xmas:candidates"), rawBefore);
  // A store of ONLY malformed entries -> baked, never throw.
  fmXmasResetForTest();
  kv.setRaw("fotmob:xmas:candidates", JSON.stringify([badSchema, badShape]));
  const r3 = await fmLoadConstants(env);
  eq("13d all-malformed store -> baked", r3.source, "baked");
}

fmXmasResetForTest();
globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
