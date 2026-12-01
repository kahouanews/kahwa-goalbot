// test-fix-everything-r3-wg43-f04.mjs — Round-3 re-slice of worker PR #217 (wg43-F04)
// to LIVE kahwa-goalbot/worker.js.
//
// A "names not ready" slug must not abort the whole round tick.
// Before the fix the gate did `return ""`, so one slug whose names were not
// yet resolved blocked every later slug of the same competition that tick
// (and skipped the cxWikiKO tail). Now it `continue`s like its neighbours.
// The fixture uses lastKO 4h ago: old enough to skip the separate <3h
// "names not verified yet" wait branch, young enough to stay postable.
// No live calls: cupDay is served from seeded STATE, Wikipedia + Cloudinary
// are stubbed.
// Live-goalbot adaptations vs the fork test (worker PR #217):
//  - resolveNames now reads the t4: cache (B3-Q1 flush), not t3: — seeds use
//    t4: keys. The slug-2 names need no seeds at all: they are real dict
//    teams (teamLookup hits TEAMS), so the cache-read phonetic gates cannot
//    interfere.
//  - imports come from "./worker.js" (cxRoundTick/teamKey are exported).
// Run: node test-fix-everything-r3-wg43-f04.mjs (exit 0 = all pass)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cxRoundTick, teamKey } from "./worker.js";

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
    async delete(k) { m.delete(k); },
  };
}

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const NOW = Date.now();
const KO = new Date(NOW - 4 * 3600000).toISOString(); // 4h ago

const ev = (slug, id, home, away) => ({
  id, slug, win: "h", home, away, hid: "", aid: "", hl: "", al: "", hs: 2, as: 1, date: KO,
});

test("wg43-F04: names-not-ready on the first slug does not block the second", async (t) => {
  const origFetch = globalThis.fetch;
  const cloudinary = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.cloudinary.com")) {
      cloudinary.push(u);
      return { ok: true, status: 200, async json() { return { public_id: "kahwa_br/cxrtest" }; } };
    }
    if (u.includes("wikipedia.org")) return { ok: true, status: 200, async json() { return { query: { pages: [] } }; } };
    return { ok: true, status: 200, async json() { return {}; } };
  };
  t.after(() => { globalThis.fetch = origFetch; });

  // Slug 2 names resolve from the TEAMS dict; slug 1 winners are Chinese:
  // resolveNames' last-resort transliterator strips every non-Latin
  // character, so it returns "" for them and the names gate fires. (The
  // losers stay Latin: cupNorm strips Chinese to "", so four all-Chinese
  // ties would dedupe to one inside cxRoundTies.)
  const seed = { ["cxr:t4cup"]: JSON.stringify({ _bf: 1 }) };
  seed[`cup:test.lg:${ymd(new Date(NOW - 86400000))}`] = JSON.stringify([
    ev("quarterfinals", "q1", "北京国安", "Zanzibar Rovers"),
    ev("quarterfinals", "q2", "广州恒大", "Harbour Athletic"),
    ev("quarterfinals", "q3", "天津津门虎", "Palm Rovers"),
    ev("quarterfinals", "q4", "深圳新鹏城", "Cedar Athletic"),
  ]);
  seed[`cup:test.lg:${ymd(new Date(NOW))}`] = JSON.stringify([
    ev("semifinals", "s1", "Real Madrid", "Barcelona"),
    ev("semifinals", "s2", "Liverpool", "Arsenal"),
  ]);
  const env = { STATE: mockState(seed) };
  const C = { id: "t4cup", src: "espn", lg: "test.lg", slugs: { quarterfinals: [4, "نصف النهائي"], semifinals: [2, "النهائي"] }, ar: "كأس الاختبار", logo: "cup" };
  const out = [];
  const r = await cxRoundTick(env, C, NOW, true, out, true);
  assert.equal(r, "posted", "the second slug posts even though the first slug's names are not ready");
  assert.ok(out.some((x) => x.skip === "names not ready"), "the first slug is recorded as skipped");
  assert.ok(out.some((x) => x.kind === "cxround" && x.slug === "semifinals"), "the second slug's round card posts");
  assert.ok(cloudinary.length > 0, "the card chain ran for the second slug");
});
