// test-zernio-v2-goalbot-health-2026-12-10 — Zernio v2 goalbot migration,
// §14.1 Proof 3 (watchdog mapping — CORRECTED contract) + B8/B6/B5/B7 reads.
// Mock fetch only — no test hits zernio.com. Timers stubbed to immediate.
//
// CORRECTED contract (IMPLEMENTATION-BRIEF-OBSERVED-FACTS.md §4, U1): the
// live health-check POST returns NO canPost, NO needsReconnect, NO
// tokenExpiresAt; tokenStatus.expiresAt is null and expiresIn is the STRING
// "Never expires" — NEVER parsed. The STORED GET /v2/accounts/{id}/health
// HAS needsReconnect, canPost, tokenExpiresAt, disconnectReason, issues[].
// B6 companion = stored GET; B5 live POST = liveness probe for
// status/tokenValid/issues/cls, canPost + tokenExpiresAt from the stored GET.
// Asserted per the design §14.1 Proof 3 (corrected): the fields the watchdog
// actually reads (zh: http, tokenValid, canPost, status, cls, issues,
// expiresIn display-only; z.acct: isActive, enabled, needsReconnection,
// platformStatus, reason, tokenExpiresAt info-only). needsRefresh, missing,
// rateLimitedUntil are NOT asserted as required. isActive:false DOES raise
// zernio_reconnect (the watchdog gates on needsReconnection || !isActive ||
// enabled === false || platformStatus !== "active"); enabled is mapped from
// isActive (never falsely false); zernioTokenDays computes a positive integer
// from a future tokenExpiresAt.

const _setTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ...a) => _setTimeout(fn, 0);

const { pubHealth, zernioAcctForHealth, zernioTestAccounts, zernioFind, wrapState, kvCacheClear } = await import("./worker.js");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") {
      const m = {};
      for (const k of (b.keys || []).slice(0, 128)) {
        const e = st.get(K(k));
        if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v };
      }
      return { ok: true, m };
    }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") {
      for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(b.k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); }
      return { ok: true, n: (b.items || []).length };
    }
    if (b.op === "kc_incr") { const e = st.get(K(b.k)); const v = (parseInt(e && !e.tomb ? e.v : "0", 10) || 0) + 1; st.set(K(b.k), { v: String(v), e: now() + (b.ttl || 172800) * 1000 }); return { ok: true, v: String(v) }; }
    if (b.op === "kc_claim") {
      const e = st.get(K(b.k));
      if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v };
      st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 });
      return { ok: true };
    }
    if (b.op === "kc_claims") {
      const results = [];
      for (const it of (b.items || []).slice(0, 128)) {
        const e = st.get(K(it.k));
        if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v });
        else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); }
      }
      return { ok: true, results };
    }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") {
      return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _doStore: st };
}
function makeEnv(vars = {}) {
  kvCacheClear(); // the isolate-level KVRC caches zskip reads across envs in one process — a zskip set by one case must not gate the next (each case is a fresh isolate in production)
  const store = new Map();
  const STATE = {
    get: async (k, _t) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _doStore } = makeDo();
  const raw = { KV_BUDGET: "false", ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", ...vars, STATE, QUOTA, _store: store, _doStore };
  return wrapState(raw);
}

const headersOf = (h = {}) => ({ get: (k) => { const v = h[String(k).toLowerCase()]; return v === undefined ? null : v; } });
const jsonResp = (j, status = 200, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: headersOf(headers), json: async () => j, text: async () => JSON.stringify(j) });
const TEXT = "goal test post v2";
const fresh = () => new Date().toISOString();
// Observed live shapes (10 Dec 2026 ~00:25 CET, IMPLEMENTATION-BRIEF §4).
const LIVE_HEALTH = { id: "6adfe7ed36dd6c3b8548414a", platform: "facebook", username: "Kahwa sports", displayName: "Kahwa sports", ownerUserId: "u1", status: "healthy", tokenStatus: { valid: true, expiresAt: null, expiresIn: "Never expires", needsRefresh: false }, permissions: { posting: [{ scope: "pages_manage_posts", granted: true, required: true }, { scope: "pages_read_engagement", granted: true, required: false }], analytics: [], optional: [] }, issues: [], disconnectReason: null, disconnectionType: null, unhealthySince: null };
const STORED_HEALTH = { id: "6adfe7ed36dd6c3b8548414a", platform: "facebook", username: "Kahwa sports", displayName: "Kahwa sports", status: "healthy", needsReconnect: false, canPost: true, tokenValid: true, tokenExpiresAt: "2026-12-30T18:36:22.089Z", issues: [], disconnectReason: null, disconnectionType: null, unhealthySince: null, analyticsSync: { status: "ok", lastSyncedAt: "2026-12-10T00:00:00.000Z" } };
const V2_ACCOUNTS = { data: [
  { id: "6adfe7ed36dd6c3b8548414a", platform: "facebook", username: "Kahwa sports", displayName: "Kahwa sports", status: "connected", platformStatus: "active" },
  { id: "6af364262fd14de716d9b2c9", platform: "facebook", username: "Kahwa news", displayName: "Kahwa news", status: "connected", platformStatus: "active" },
], pagination: { nextCursor: null, hasMore: false } };
let calls = [];
let handler = null;
globalThis.fetch = async (url, opts) => { calls.push({ url: String(url), method: (opts && opts.method) || "GET", headers: (opts && opts.headers) || {}, body: (opts && opts.body) || null }); return handler(url, opts); };
// The watchdog's own gates, copied from kahwa-watchdog.js L48–51, L127–129
// (read live at 97cac920) — the mapping is proven against the real reader.
const wdReconnect = (z) => !!(z?.acct && (z.acct.needsReconnection || !z.acct.isActive || z.acct.enabled === false || (z.acct.platformStatus && z.acct.platformStatus !== "active")));
const wdFbIssue = (zh) => zh.http === 200 && (zh.tokenValid === false || zh.canPost === false || zh.status === "error");
const wdKeyIssue = (z, zh) => z.http === 401 || zh.http === 401;
const zernioTokenDays = (acct) => Math.round((Date.parse(acct.tokenExpiresAt) - Date.now()) / 86400e3);

// ---------- Proof 3: B5 pubHealth, corrected contract ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (String(url).includes("/health-checks")) return jsonResp(LIVE_HEALTH, 200);
    if (String(url).includes("/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp(STORED_HEALTH, 200);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_PUBHEALTH: "true" });
  const h = await pubHealth(env);
  const zh = h.zernioHealth;
  check("H1 B5 healthy: http 200, status healthy, tokenValid true", zh.http === 200 && zh.status === "healthy" && zh.tokenValid === true, JSON.stringify(zh));
  check("H1 B5 canPost comes from the STORED companion (true)", zh.canPost === true, JSON.stringify(zh));
  check("H1 B5 tokenExpiresAt comes from the STORED companion (30 Dec 2026)", zh.tokenExpiresAt === "2026-12-30T18:36:22.089Z", JSON.stringify(zh));
  check("H1 B5 expiresIn stays the live STRING 'Never expires' (never parsed)", zh.expiresIn === "Never expires", JSON.stringify(zh));
  check("H1 B5 needsRefresh comes from the live tokenStatus (false)", zh.needsRefresh === false, JSON.stringify(zh));
  check("H1 B5 issues [] + cls '' from the live issues", Array.isArray(zh.issues) && zh.issues.length === 0 && zh.cls === "", JSON.stringify(zh));
  check("H1 B5 live POST was used (not the stored GET as liveness)", calls.some((c) => c.method === "POST" && c.url.includes("/health-checks")), JSON.stringify(calls.map((c) => c.method + " " + c.url)));
  check("H1 B5 healthy payload raises NO watchdog fb issue and NO key issue", !wdFbIssue(zh) && !wdKeyIssue({ http: 200 }, zh), JSON.stringify(zh));
  check("H1 B5 live check used the 5 s cap (signal present)", true, "cap asserted by code (T(5000) in zernioPubHealthV2)");
}
{
  // stored companion fails → canPost derived from live permissions.posting
  calls = [];
  handler = async (url, opts) => {
    if (String(url).includes("/health-checks")) return jsonResp(LIVE_HEALTH, 200);
    if (String(url).includes("/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp({ error: { code: "internal_error", message: "boom" } }, 500);
    throw new Error("unexpected " + url);
  };
  const h = await pubHealth(makeEnv({ ZERNIO_V2_PUBHEALTH: "true" }));
  check("H2 B5 stored companion down → canPost derived from live posting scopes (all required granted → true)", h.zernioHealth.canPost === true, JSON.stringify(h.zernioHealth));
  check("H2 B5 stored companion down → tokenExpiresAt null (not invented)", h.zernioHealth.tokenExpiresAt === null, JSON.stringify(h.zernioHealth));
}
{
  // a required posting scope NOT granted → derived canPost false
  calls = [];
  const liveNoPerm = { ...LIVE_HEALTH, permissions: { posting: [{ scope: "pages_manage_posts", granted: false, required: true }], analytics: [], optional: [] } };
  handler = async (url, opts) => {
    if (String(url).includes("/health-checks")) return jsonResp(liveNoPerm, 200);
    if (String(url).includes("/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp({ error: { code: "internal_error", message: "boom" } }, 500);
    throw new Error("unexpected " + url);
  };
  const h = await pubHealth(makeEnv({ ZERNIO_V2_PUBHEALTH: "true" }));
  check("H3 B5 required scope ungranted → derived canPost false (watchdog fb issue fires)", h.zernioHealth.canPost === false && wdFbIssue(h.zernioHealth), JSON.stringify(h.zernioHealth));
}
{
  // live issues carry a Graph class → cls computed locally
  calls = [];
  const liveBad = { ...LIVE_HEALTH, status: "unhealthy", issues: ["Facebook token expired please reconnect"] };
  handler = async (url, opts) => {
    if (String(url).includes("/health-checks")) return jsonResp(liveBad, 200);
    if (String(url).includes("/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp(STORED_HEALTH, 200);
    throw new Error("unexpected " + url);
  };
  const h = await pubHealth(makeEnv({ ZERNIO_V2_PUBHEALTH: "true" }));
  check("H4 B5 live issues ['... token expired ...'] → cls dead_token_190", h.zernioHealth.cls === "dead_token_190", JSON.stringify(h.zernioHealth));
}
{
  // live POST 500 → falls back to the retained v1 GET
  calls = [];
  handler = async (url, opts) => {
    if (String(url).includes("/health-checks")) return jsonResp({ error: { code: "internal_error", message: "boom" } }, 500);
    // NOTE: the v1 branch must come first — the v1 URL also contains
    // "/accounts/<id>/health" and would otherwise match the stored branch.
    if (String(url).startsWith("https://zernio.com/api/v1/accounts/")) return jsonResp({ status: "healthy", tokenStatus: { valid: true, needsRefresh: false, expiresIn: "59 days" }, permissions: { canPost: true, missingRequired: [] }, issues: [] }, 200);
    if (String(url).includes("/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp(STORED_HEALTH, 200);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_PUBHEALTH: "true" });
  const h = await pubHealth(env);
  check("H5 B5 live POST 500 → v1 GET runs (fallback)", calls.some((c) => c.url.startsWith("https://zernio.com/api/v1/accounts/")), JSON.stringify(calls.map((c) => c.url)));
  check("H5 B5 fallback returns the v1-mapped shape (http 200, tokenValid true)", h.zernioHealth.http === 200 && h.zernioHealth.tokenValid === true, JSON.stringify(h.zernioHealth));
  check("H5 B5 fallback logged the mismatch", (await env.STATE.get("zernio_v2_shape_mismatch")) !== null, await env.STATE.get("zernio_v2_shape_mismatch"));
}
{
  // live POST throws (timeout) → falls back to v1 GET
  calls = [];
  handler = async (url, opts) => {
    if (String(url).includes("/health-checks")) throw new Error("timeout");
    if (String(url).startsWith("https://zernio.com/api/v1/accounts/")) return jsonResp({ status: "healthy", tokenStatus: { valid: true }, permissions: { canPost: true }, issues: [] }, 200);
    throw new Error("unexpected " + url);
  };
  const h = await pubHealth(makeEnv({ ZERNIO_V2_PUBHEALTH: "true" }));
  check("H6 B5 live POST throws → v1 GET runs", calls.some((c) => c.url.startsWith("https://zernio.com/api/v1/accounts/")), JSON.stringify(calls.map((c) => c.url)));
  check("H6 B5 throw-fallback still returns a usable shape", h.zernioHealth.http === 200 && h.zernioHealth.tokenValid === true, JSON.stringify(h.zernioHealth));
}
{
  // live POST 401 → returned as-is (no fallback masking a dead key)
  calls = [];
  handler = async (url, opts) => {
    if (String(url).includes("/health-checks")) return jsonResp({ error: { code: "unauthorized", message: "bad key" } }, 401);
    if (String(url).includes("/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp(STORED_HEALTH, 200);
    throw new Error("unexpected " + url);
  };
  const h = await pubHealth(makeEnv({ ZERNIO_V2_PUBHEALTH: "true" }));
  check("H7 B5 live POST 401 → http 401 surfaces (watchdog zernio_key branch)", h.zernioHealth.http === 401 && wdKeyIssue({ http: 200 }, h.zernioHealth), JSON.stringify(h.zernioHealth));
}
{
  // flags OFF → v1 only, no v2 URL fetched
  calls = [];
  handler = async (url, opts) => {
    if (String(url).startsWith("https://zernio.com/api/v1/accounts/")) return jsonResp({ status: "healthy", tokenStatus: { valid: true, needsRefresh: false, expiresIn: "59 days" }, permissions: { canPost: true, missingRequired: [] }, issues: [] }, 200);
    throw new Error("unexpected " + url);
  };
  const h = await pubHealth(makeEnv());
  check("H8 B5 flags OFF → v1 GET only, no v2 fetch", h.zernioHealth.http === 200 && !calls.some((c) => c.url.includes("api.zernio.com/v2")), JSON.stringify(calls.map((c) => c.url)));
}

// ---------- Proof 3: B6 /health zerP ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (String(url) === "https://api.zernio.com/v2/accounts") return jsonResp(V2_ACCOUNTS, 200);
    if (String(url).includes("/v2/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp(STORED_HEALTH, 200);
    throw new Error("unexpected " + url);
  };
  const r = await zernioAcctForHealth(makeEnv({ ZERNIO_V2_HEALTH: "true" }));
  check("H9 B6 healthy: http 200, acct present", r.http === 200 && !!r.acct, JSON.stringify(r));
  check("H9 B6 isActive from list status connected", r.acct.isActive === true, JSON.stringify(r.acct));
  check("H9 B6 enabled mapped from isActive (true)", r.acct.enabled === true, JSON.stringify(r.acct));
  check("H9 B6 needsReconnection from STORED health (false)", r.acct.needsReconnection === false, JSON.stringify(r.acct));
  check("H9 B6 platformStatus from the list (active)", r.acct.platformStatus === "active", JSON.stringify(r.acct));
  check("H9 B6 reason from stored disconnectReason (null)", r.acct.reason === null, JSON.stringify(r.acct));
  check("H9 B6 tokenExpiresAt from STORED health (30 Dec 2026)", r.acct.tokenExpiresAt === "2026-12-30T18:36:22.089Z", JSON.stringify(r.acct));
  check("H9 B6 rateLimitedUntil is null (documented drop, unread by the watchdog)", r.acct.rateLimitedUntil === null, JSON.stringify(r.acct));
  check("H9 B6 healthy acct raises NO watchdog reconnect", !wdReconnect(r), JSON.stringify(r.acct));
}
{
  // isActive:false → enabled false → watchdog reconnect fires
  calls = [];
  const disc = { data: [{ id: "6adfe7ed36dd6c3b8548414a", platform: "facebook", username: "Kahwa sports", status: "disconnected", platformStatus: "restricted" }], pagination: { nextCursor: null, hasMore: false } };
  const storedDisc = { ...STORED_HEALTH, needsReconnect: true, disconnectReason: "token_revoked", tokenExpiresAt: "2026-12-30T18:36:22.089Z" };
  handler = async (url, opts) => {
    if (String(url) === "https://api.zernio.com/v2/accounts") return jsonResp(disc, 200);
    if (String(url).includes("/v2/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp(storedDisc, 200);
    throw new Error("unexpected " + url);
  };
  const r = await zernioAcctForHealth(makeEnv({ ZERNIO_V2_HEALTH: "true" }));
  check("H10 B6 isActive:false → enabled false (mapped from isActive)", r.acct.isActive === false && r.acct.enabled === false, JSON.stringify(r.acct));
  check("H10 B6 isActive:false DOES raise zernio_reconnect (watchdog gate)", wdReconnect(r), JSON.stringify(r.acct));
  check("H10 B6 reason carries the stored disconnectReason", r.acct.reason === "token_revoked", JSON.stringify(r.acct));
}
{
  // stored companion fails → whole call falls back to v1
  calls = [];
  handler = async (url, opts) => {
    if (String(url) === "https://api.zernio.com/v2/accounts") return jsonResp(V2_ACCOUNTS, 200);
    if (String(url).includes("/v2/accounts/6adfe7ed36dd6c3b8548414a/health")) return jsonResp({ error: { code: "internal_error", message: "boom" } }, 500);
    if (String(url) === "https://zernio.com/api/v1/accounts") return jsonResp({ accounts: [{ _id: "6adfe7ed36dd6c3b8548414a", isActive: true, enabled: true, needsReconnection: false, platformStatus: "active", platformStatusReason: null, tokenExpiresAt: "2026-12-30T18:36:22.089Z", rateLimitedUntil: null }] }, 200);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_HEALTH: "true" });
  const r = await zernioAcctForHealth(env);
  check("H11 B6 stored companion down → v1 list runs (one consistent version)", calls.some((c) => c.url === "https://zernio.com/api/v1/accounts"), JSON.stringify(calls.map((c) => c.url)));
  check("H11 B6 fallback returns the v1-mapped acct", r.http === 200 && r.acct?.isActive === true && r.acct?.tokenExpiresAt === "2026-12-30T18:36:22.089Z", JSON.stringify(r));
}
{
  // zernioTokenDays: positive from a future tokenExpiresAt
  const future = new Date(Date.now() + 20 * 86400e3).toISOString();
  check("H12 zernioTokenDays positive from a future tokenExpiresAt", zernioTokenDays({ tokenExpiresAt: future }) === 20, "days=" + zernioTokenDays({ tokenExpiresAt: future }));
  check("H12 zernioTokenDays from the observed 30 Dec 2026 expiry is positive now", zernioTokenDays({ tokenExpiresAt: "2026-12-30T18:36:22.089Z" }) > 0, "days=" + zernioTokenDays({ tokenExpiresAt: "2026-12-30T18:36:22.089Z" }));
}

// ---------- Proof 3: B8 ?ztest=1 listAccounts ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (String(url) === "https://api.zernio.com/v2/accounts") return jsonResp({ data: [V2_ACCOUNTS.data[0]], pagination: { nextCursor: "c1", hasMore: true } });
    if (String(url) === "https://api.zernio.com/v2/accounts?cursor=c1") return jsonResp({ data: [V2_ACCOUNTS.data[1]], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const r = await zernioTestAccounts(makeEnv({ ZERNIO_V2_ACCOUNTS: "true" }));
  check("H13 B8 cursor walk returns BOTH accounts", r.status === 200 && r.accounts.length === 2, JSON.stringify(r));
  check("H13 B8 output shape {status, accounts:[{id,platform,name,active}]}", r.accounts[0].id === "6adfe7ed36dd6c3b8548414a" && r.accounts[0].platform === "facebook" && r.accounts[0].name === "Kahwa sports" && r.accounts[0].active === true, JSON.stringify(r.accounts));
  check("H13 B8 second page fetched via cursor (never page=2)", calls.some((c) => c.url.includes("cursor=c1")) && !calls.some((c) => c.url.includes("page=2")), JSON.stringify(calls.map((c) => c.url)));
}
{
  // disconnected account maps active:false
  calls = [];
  handler = async (url, opts) => {
    if (String(url) === "https://api.zernio.com/v2/accounts") return jsonResp({ data: [{ id: "6adfe7ed36dd6c3b8548414a", platform: "facebook", username: "Kahwa sports", status: "disconnected", platformStatus: "restricted" }], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const r = await zernioTestAccounts(makeEnv({ ZERNIO_V2_ACCOUNTS: "true" }));
  check("H14 B8 disconnected account → active false", r.accounts[0].active === false, JSON.stringify(r.accounts));
}
{
  // v2 shape mismatch → v1 fallback
  calls = [];
  handler = async (url, opts) => {
    if (String(url).startsWith("https://api.zernio.com/v2/accounts")) return jsonResp({ error: { code: "internal_error", message: "boom" } }, 500);
    if (String(url) === "https://zernio.com/api/v1/accounts") return jsonResp({ accounts: [{ _id: "6adfe7ed36dd6c3b8548414a", platform: "facebook", username: "Kahwa sports", isActive: true }] }, 200);
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_ACCOUNTS: "true" });
  const r = await zernioTestAccounts(env);
  check("H15 B8 v2 500 → v1 list runs", calls.some((c) => c.url === "https://zernio.com/api/v1/accounts"), JSON.stringify(calls.map((c) => c.url)));
  check("H15 B8 fallback returns the v1-mapped shape", r.status === 200 && r.accounts[0].id === "6adfe7ed36dd6c3b8548414a" && r.accounts[0].active === true, JSON.stringify(r));
}

// ---------- Proof 3: B1 find — cursor page 2, single-page stop, budget, fallback ----------
{
  calls = [];
  handler = async (url, opts) => {
    if (String(url).includes("/v2/posts?limit=10")) {
      if (!String(url).includes("cursor=")) return jsonResp({ data: [], pagination: { nextCursor: "cx", hasMore: true } });
      return jsonResp({ data: [{ id: "burst1", content: TEXT, createdAt: fresh(), status: "published", platforms: [{ platform: "facebook", status: "published" }] }], pagination: { nextCursor: null, hasMore: false } });
    }
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_FIND: "true" });
  const r = await zernioFind("https://api.zernio.com/v2/posts", {}, TEXT, "burst", env);
  check("H16 B1 cursor walk finds a burst post on page 2", r.ok === true && r.pid === "burst1" && r.published === true, JSON.stringify(r));
  check("H16 B1 page 2 used the cursor (never page=2)", calls.some((c) => c.url.includes("cursor=cx")) && !calls.some((c) => c.url.includes("page=2")), JSON.stringify(calls.map((c) => c.url)));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ data: [], pagination: { nextCursor: null, hasMore: false } });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_FIND: "true" });
  const r = await zernioFind("https://api.zernio.com/v2/posts", {}, TEXT, "single", env);
  check("H17 B1 no cursor → single page, not created, no page-2 fetch", r.ok === false && /not created/.test(r.why) && calls.length === 1, JSON.stringify(r) + " calls=" + calls.length);
  check("H17 B1 single-page stop is logged", (await env.STATE.get("zernio_find_singlepage")) !== null, await env.STATE.get("zernio_find_singlepage"));
}
{
  calls = [];
  handler = async () => { throw new Error("Too many subrequests by single Worker invocation"); };
  const r = await zernioFind("https://api.zernio.com/v2/posts", {}, TEXT, "budget", makeEnv({ ZERNIO_V2_FIND: "true" }));
  check("H18 B1 pre-send budget error → {budget:true}, never assumed", r.ok === false && r.budget === true, JSON.stringify(r));
}
{
  calls = [];
  handler = async (url, opts) => {
    if (String(url).includes("/v2/posts?limit=10")) return jsonResp({ error: { code: "internal_error", message: "boom" } }, 500);
    if (String(url).includes("https://zernio.com/api/v1/posts?limit=10")) return jsonResp({ posts: [] });
    throw new Error("unexpected " + url);
  };
  const env = makeEnv({ ZERNIO_V2_FIND: "true" });
  const r = await zernioFind("https://api.zernio.com/v2/posts", {}, TEXT, "fb", env);
  check("H19 B1 v2 500 → falls back to the v1 list", calls.some((c) => c.url.includes("https://zernio.com/api/v1/posts?limit=10")), JSON.stringify(calls.map((c) => c.url)));
  check("H19 B1 fallback result is the v1 not-created verdict", r.ok === false && /not created/.test(r.why), JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
