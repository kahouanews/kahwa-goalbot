// test-fix-everything-r3-wg15-f05.mjs — Round-3 re-slice of worker PR #172 (wg15-F05)
// to LIVE kahwa-goalbot/worker.js.
//
// The YT_POP list kept the accented spelling "barça", but the matcher
// normalised diacritics away first (ytNorm strips ç -> c) and tested the
// normalised team string against the UN-normalised list — so
// ytNorm("Barça Getafe") = "barca getafe" contains neither "barcelona" nor
// "barça", the POP check failed, and a "Barça 3-0 Getafe | Highlights"
// video was skipped. The "barça" entry was dead code.
//
// Fix (ported from worker PR #172): normalise the list entries at comparison
// time (YT_POP.some((k) => n.includes(ytNorm(k)))), so every entry is tested
// in the same normal form as n. ytRun is exported by worker.js, so this test
// imports it directly.
//
// No network: global fetch is stubbed (YouTube RSS, everything else 404).
// Run: node test-fix-everything-r3-wg15-f05.mjs (exit 0 = all pass)
import { test } from "node:test";
import assert from "node:assert/strict";
import { ytRun } from "./worker.js";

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

async function dryRun(title) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("feeds/videos.xml")) {
      const xml = u.includes("channel_id=UCTv-XvfzLX3i4IGWAm4sbmA")
        ? ytXml(title)
        : `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"></feed>`;
      return { ok: true, status: 200, json: async () => ({}), text: async () => (xml) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => ("") };
  };
  return ytRun({ STATE: new KV(), KV_BUDGET: "false" }, true);
}

test("F05 ytRun dry: 'Barça 3-0 Getafe | Highlights' posts (barça entry is live)", async () => {
  const out = await dryRun("Barça 3-0 Getafe | Highlights");
  assert.equal(out.length, 1, "Barça-vs-minnow highlights video posts");
  assert.equal(out[0].kind, "highlights");
});

test("F05 ytRun dry: 'Barcelona 3-0 Getafe | Highlights' still posts (no regression)", async () => {
  const out = await dryRun("Barcelona 3-0 Getafe | Highlights");
  assert.equal(out.length, 1, "Barcelona spelling still posts");
});

test("F05 ytRun dry: 'Atlético 2-0 Sevilla | Highlights' still posts (atletico twin)", async () => {
  const out = await dryRun("Atlético 2-0 Sevilla | Highlights");
  assert.equal(out.length, 1, "Atlético spelling still posts via the atletico twin");
});

test("F05 ytRun dry: a non-POP pair still skips (no regression)", async () => {
  const out = await dryRun("Getafe 1-0 Osasuna | Highlights");
  assert.equal(out.length, 0, "no POP team in either side -> skipped");
});
