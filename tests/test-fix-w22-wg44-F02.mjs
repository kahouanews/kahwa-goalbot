// wg44-F02: an empty-string crest from the event payload must fall through
// to the FotMob name search.
// Before the fix `crests.h ?? ...` kept "" (?? only falls through on
// null/undefined), so a TSDB-sourced final rendered with no crest even though
// the name search would have found one. Now `||` is used, matching the
// sibling chain at cxCupJob__0. The test drives the real cxFinalPost and
// checks both that the name search runs (a crest:w2 cache entry appears for
// the team) AND that the found badge reaches the card layers (its FotMob URL
// appears, base64url-encoded, in the Cloudinary chain-upload file field).
//
// Ported from the kahwa-worker fork PR #221 test, with goalbot adaptations:
// goalbot deleted TheSportsDB as a source (owner order, 2026-11-20) and the
// fallback is now cxFmCrest (FotMob badge by team name, seeded/KV/bundle) —
// so the stubbed TSDB searchteams.php is replaced by the FotMob seed: the
// teams are "Al Hilal" (FM_BADGE_SEED['al hilal'] = 2529) and "Al Nassr"
// (FM_BADGE_SEED['al nassr'] = 101918), both resolving to Arabic via tr().
// NOTE: "Al Ahly" does NOT work here — teamKey("Al Ahly").k is "al ahly"
// while the seed key is 'al ahli' (the Saudi Al-Ahli), so the seed lookup
// misses and the badge comes back "none". The second case
// asserts the fallback never runs when both event badges are real: no
// crest:w2 cache entry is written at all.
// No live calls: fetch is fully stubbed. Run:
// node tests/test-fix-w22-wg44-F02.mjs  (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cxFinalPost, FM_BADGE_SEED } from "../worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k, type) {
      const v = m.has(k) ? m.get(k) : null;
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async putBatched(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
    async list() { return { keys: [] }; },
  };
}

const b64url = (u) => Buffer.from(u).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// Every l_fetch:<token> layer in a chain-upload file, decoded back to its URL.
const fetchLayers = (files) => {
  const out = [];
  for (const f of files) {
    for (const m of String(f).matchAll(/l_fetch:([A-Za-z0-9_-]+)/g)) {
      try { out.push(Buffer.from(m[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")); } catch {}
    }
  }
  return out;
};

test("wg44-F02: empty-string crest falls through to the FotMob name search", async (t) => {
  const origFetch = globalThis.fetch;
  const chainUrls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("api.cloudinary.com")) {
      // cxChain uploads a Cloudinary transformation URL built from the layers;
      // the badge reaches the card as an l_fetch:<base64> layer.
      const fd = opts?.body;
      let file = "";
      if (fd && typeof fd.get === "function") file = String(fd.get("file") || "");
      chainUrls.push(file);
      return { ok: true, status: 200, async json() { return { public_id: "kahwa_br/finaltest" }; } };
    }
    return { ok: true, status: 200, async json() { return {}; } };
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const env = { STATE: mockState() };
  const C = { id: "f2", ar: "كأس الاختبار", logo: "cup", noSaudi: false };
  const b = { win: "h", t1: "Al Hilal", t2: "Al Nassr", s1: 2, s2: 1, p1: null, p2: null, ko: Date.now() };
  const out = [];
  const ok = await cxFinalPost(env, C, b, true, true, out, "cxf:test-f02", { h: "", a: "" });
  assert.equal(ok, true, "the final posts (dry)");
  const crestKeys = [...env.STATE.store.keys()].filter((k) => k.startsWith("crest:w2"));
  assert.ok(crestKeys.length >= 1, "the FotMob name search ran (crest:w2 cache entry written)");
  const crestVals = [...env.STATE.store.values()].filter((v) => typeof v === "string");
  assert.ok(crestVals.some((v) => v.includes("images.fotmob.com")), "the name search FOUND a badge (cached value is a FotMob URL, not \"none\")");
  const badge = `https://images.fotmob.com/image_resources/logo/teamlogo/${FM_BADGE_SEED["al hilal"]}.png`;
  assert.ok(fetchLayers(chainUrls).includes(badge), "the found FotMob badge is embedded in the card layers");
});

test("wg44-F02: a real event badge is still used directly (no name search)", async (t) => {
  const origFetch = globalThis.fetch;
  const chainUrls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("api.cloudinary.com")) {
      const fd = opts?.body;
      let file = "";
      if (fd && typeof fd.get === "function") file = String(fd.get("file") || "");
      chainUrls.push(file);
      return { ok: true, status: 200, async json() { return { public_id: "kahwa_br/finaltest" }; } };
    }
    return { ok: true, status: 200, async json() { return {}; } };
  };
  t.after(() => { globalThis.fetch = origFetch; });
  const env = { STATE: mockState() };
  const C = { id: "f2", ar: "كأس الاختبار", logo: "cup", noSaudi: false };
  const b = { win: "h", t1: "Al Hilal", t2: "Al Nassr", s1: 2, s2: 1, p1: null, p2: null, ko: Date.now() };
  const out = [];
  await cxFinalPost(env, C, b, true, true, out, "cxf:test-f02b", { h: "https://example.com/event-badge.png", a: "https://example.com/event-badge2.png" });
  const crestKeys = [...env.STATE.store.keys()].filter((k) => k.startsWith("crest:w2"));
  assert.deepEqual(crestKeys, [], "no name search when both event badges are present");
  assert.ok(fetchLayers(chainUrls).includes("https://example.com/event-badge.png"), "the real event badge is embedded in the card layers");
});
