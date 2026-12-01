// test-fix-everything-r3-wg15-f03.mjs — Round-3 re-slice of worker PR #165 (wg15-F03)
// to LIVE kahwa-goalbot/worker.js.
//
// ytParseTeams split hyphenated team names: its separator alternation had a
// bare "-" alternative, so the lazy first group matched the shortest split
// first and the hyphen inside "Paris Saint-Germain" was taken as the team
// separator: "Paris Saint-Germain vs Real Madrid" parsed as
// { a: "Paris Saint", b: "Germain vs Real Madrid" }, and ytRun published the
// press post with the garbled names.
//
// Fix (ported from worker PR #165): drop the bare "-" alternative (spaced
// " - ", scorelines "2-1" and "vs" still separate). An unspaced "A-B" title
// now returns null (skipped) instead of posting garbled teams.
// Live goalbot differs from the fork here: ytParseTeams gained a g60 rework
// (okTeams guard + two fallback patterns for "INTER-GENOA 4-0" / "(1-3)");
// the fix touches only the first regex, and the fallbacks still cover the
// hyphen-joined scoreline formats. ytParseTeams/ytRun are exported by
// worker.js, so this test imports them directly (no temp-copy trick).
//
// No network: global fetch is stubbed (YouTube RSS, everything else 404).
// Run: node test-fix-everything-r3-wg15-f03.mjs (exit 0 = all pass)
import { test } from "node:test";
import assert from "node:assert/strict";
import { ytParseTeams, ytRun } from "./worker.js";

class KV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v, o) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { keys: [] }; }
}

const now = Date.now();
const iso = (d) => new Date(d).toISOString();

function ytXml(title) {
  return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><entry><yt:videoId>vid1</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=vid1"/><published>${iso(now - 30 * 60000)}</published></entry></feed>`;
}

test("F03 ytParseTeams: hyphenated team with vs parses whole (no split inside the name)", () => {
  assert.deepEqual(ytParseTeams("Paris Saint-Germain vs Real Madrid"),
    { a: "Paris Saint-Germain", b: "Real Madrid", hs: undefined, as: undefined });
});

test("F03 ytParseTeams: hyphenated team with scoreline parses whole", () => {
  assert.deepEqual(ytParseTeams("Paris Saint-Germain 2-1 Real Madrid | Highlights"),
    { a: "Paris Saint-Germain", b: "Real Madrid", hs: "2", as: "1" });
});

test("F03 ytParseTeams: ordinary separators still work (spaced hyphen, vs, scoreline)", () => {
  assert.deepEqual(ytParseTeams("Real Madrid - Barcelona | Highlights"),
    { a: "Real Madrid", b: "Barcelona", hs: undefined, as: undefined });
  assert.deepEqual(ytParseTeams("Real Madrid vs Barcelona"),
    { a: "Real Madrid", b: "Barcelona", hs: undefined, as: undefined });
  assert.deepEqual(ytParseTeams("Real Madrid 2-1 Barcelona | Highlights"),
    { a: "Real Madrid", b: "Barcelona", hs: "2", as: "1" });
});

test("F03 ytParseTeams: unspaced A-B returns null (skipped, never garbled)", () => {
  assert.equal(ytParseTeams("Real Madrid-Barcelona | Highlights"), null);
});

test("F03 ytRun dry: PSG press conference posts with the correct team names", async () => {
  const kv = new KV();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("feeds/videos.xml")) {
      const xml = u.includes("channel_id=UCTv-XvfzLX3i4IGWAm4sbmA")
        ? ytXml("Press Conference | Paris Saint-Germain vs Real Madrid")
        : `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"></feed>`;
      return { ok: true, status: 200, json: async () => ({}), text: async () => (xml) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => ("") };
  };
  const env = { STATE: kv, KV_BUDGET: "false" };
  const out = await ytRun(env, true);
  assert.equal(out.length, 1, "press post built");
  const msg = out[0].message;
  assert.ok(msg.includes("باريس سان جيرمان"), "full team name Paris Saint-Germain in the message: " + msg.slice(0, 120));
  assert.ok(msg.includes("ريال مدريد"), "Real Madrid in the message");
  assert.ok(!/Germain/i.test(msg), "no garbled 'Germain' fragment in the message");
  assert.ok(!/\bVs\b/.test(msg), "no leaked 'Vs' separator in the message");
});
