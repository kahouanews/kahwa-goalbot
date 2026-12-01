// g14-F02 (2026-12-01): fmDetails must invalidate the cached HTTP status
// together with the cached promise on fresh=true, so a concurrent reader can
// never pair a fresh null det with a stale status (phantomAudit's 404-vs-
// outage distinction depends on the status belonging to the det it describes).
import { fmDetails } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const det200 = { content: { lineup: null } };
const stubFetch = (impl) => { globalThis.fetch = impl; };
const okResp = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json });

// ---------- 1. fresh=true deletes the stale status synchronously, before the re-fetch resolves ----------
{
  const env = {};
  stubFetch(async (url) => {
    if (!url.includes("matchDetails?matchId=111")) throw new Error("unexpected url " + url);
    return okResp(200, det200);
  });
  const det = await fmDetails(env, "111");
  ok("setup: first fetch returns the det", det === det200);
  ok("setup: status map records 200 after the first fetch", env.__fmDetailsStatus && env.__fmDetailsStatus.get("111") === 200, String(env.__fmDetailsStatus && env.__fmDetailsStatus.get("111")));
  // Second fetch: a deferred 404 — the re-fetch is in flight, not yet resolved.
  let release;
  const pending = new Promise((res) => { release = res; });
  stubFetch(() => pending);
  const freshP = fmDetails(env, "111", true); // do NOT await yet
  ok("fresh: stale status is gone while the re-fetch is still in flight", env.__fmDetailsStatus && !env.__fmDetailsStatus.has("111"), JSON.stringify([...(env.__fmDetailsStatus || new Map()).entries()]));
  // (The __fmDetails entry itself is NOT empty mid-flight: the fresh call
  // synchronously stores the new in-flight promise, which is what dedupes
  // concurrent callers. Only the STATUS must be absent until it resolves.)
  release(okResp(404, {}));
  const det2 = await freshP;
  ok("fresh: re-fetch 404 returns null det", det2 === null, String(det2));
  ok("fresh: status now records the re-fetch 404, not the stale 200", env.__fmDetailsStatus && env.__fmDetailsStatus.get("111") === 404, String(env.__fmDetailsStatus && env.__fmDetailsStatus.get("111")));
}

// ---------- 2. fresh=true with a throwing re-fetch records status 0, never the stale 200 ----------
{
  const env = {};
  stubFetch(async () => okResp(200, det200));
  await fmDetails(env, "222");
  ok("setup: status 200 recorded", env.__fmDetailsStatus.get("222") === 200);
  stubFetch(async () => { throw new Error("fotmob down"); });
  const det = await fmDetails(env, "222", true);
  ok("fresh+throw: det is null", det === null);
  ok("fresh+throw: status is 0 (fetch threw), not the stale 200", env.__fmDetailsStatus.get("222") === 0, String(env.__fmDetailsStatus.get("222")));
}

// ---------- 3. status map exists after any fmDetails call (no lazy-only creation) ----------
{
  const env = {};
  stubFetch(async () => okResp(200, det200));
  await fmDetails(env, "333");
  ok("status map exists on env after a call", env.__fmDetailsStatus instanceof Map);
  // A cache hit (no miss) still leaves the map in place with the recorded status.
  stubFetch(async () => { throw new Error("must not be called on a cache hit"); });
  const det = await fmDetails(env, "333");
  ok("cache hit: returns the cached det without fetching", det === det200);
  ok("cache hit: status map still holds 200", env.__fmDetailsStatus.get("333") === 200);
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
