// test-boxing-src-2026-11-28.mjs — Boxing leg (wiring Phase 2, 28 Nov 2026).
// FightMag WP REST (PRIMARY) / BoxingScene RSS (ALT1) / Wikipedia (ALT2),
// failover PRIMARY->ALT1->ALT2, flag SRC_BOXING default ON since activation
// (28 Nov 2026, Momo: "فعل كل شي" — unset/null = ON, only "0"/"false" = OFF),
// plus the boxingTick wrapper (activation PR).
// Run: node test-boxing-src-2026-11-28.mjs (exit 1 on any FAIL)
import {
  srcBoxingResults, srcBxParseFightmag, srcBxParseRss,
  srcBxParseFightmagText, SRC_BOXING_ON, boxingTick, subReset, subCount, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

// ---------- fixtures: real shapes, inline payloads ----------
// FightMag live payload shape verified 28 Nov 2026 17:00 CET via browser.open
// (post 87852, Kabayel–Hysa live blog — preview-only at read time).
const FM_PREVIEW_POST = {
  id: 87852, date: "2026-11-28T00:00:00", date_gmt: "2026-11-28T05:00:00",
  modified: "2026-11-27T22:11:46", modified_gmt: "2026-11-28T03:11:46",
  slug: "boxing-agit-kabayel-vs-nelson-hysa-live-results", status: "publish",
  link: "https://www.fightmag.com/boxing-agit-kabayel-vs-nelson-hysa-live-results/",
  title: { rendered: "Live results: Agit Kabayel defends title against Nelson Hysa" },
  content: { rendered: "<p>Agit Kabayel defends his WBC heavyweight title against Nelson Hysa tonight (Saturday, November 28) at Merkur Spiel-Arena in Dusseldorf, Germany.</p><p>Germany\u2019s Kabayel (27-0, 19 KOs) makes the first defense of the belt.</p><p>The live blog will cover the main card results.</p>" },
};
const FM_RESULT_POST = {
  id: 87852, modified_gmt: "2026-11-28T23:15:00",
  link: "https://www.fightmag.com/boxing-agit-kabayel-vs-nelson-hysa-live-results/",
  title: { rendered: "Live results: Agit Kabayel defends title against Nelson Hysa" },
  content: { rendered: "<p>Agit Kabayel def. Nelson Hysa by TKO in round 5 at 1:23 to retain his WBC heavyweight title.</p><p>Granit Shala def. Kolbeinn Kristinsson by unanimous decision (98-92, 97-93, 99-91).</p>" },
};
// BoxingScene RSS shape from ../verify/boxingscene_rss.xml (28 Nov 2026).
const RSS_SNIPPET = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
<title><![CDATA[BoxingScene.com - Full Text RSS Feed]]></title>
<item><title><![CDATA[Heavyweight Emanuel Odiase outpoints Mike Perez in Germany]]></title>
<description><![CDATA[Heavyweight Emanuel Odiase claimed the biggest scalp of his career with a unanimous decision victory over Cuba\u2019s Mike Perez at Europa-Park in Rust, Germany]]></description>
<link>https://www.boxingscene.com/articles/heavyweight-emanuel-odiase-outpoints-veteran-mike-perez-to-remain-unbeaten-in-germany</link>
<pubDate>Fri, 27 Nov 2026 22:45:18 GMT</pubDate></item>
<item><title><![CDATA[Andy Cruz drops Artur Subkhankulov twice, claims vacant IBF 135lbs title]]></title>
<description><![CDATA[Andy Cruz dropped Artur Subkhankulov twice on his way to the title.]]></description>
<link>https://www.boxingscene.com/articles/andy-cruz-drops-artur-subkhankulov-twice-claims-vacant-ibf-title</link>
<pubDate>Fri, 27 Nov 2026 20:00:00 GMT</pubDate></item>
<item><title><![CDATA[David Morrell returns to winning ways with first-round stoppage]]></title>
<description><![CDATA[David Morrell got back in the win column on Friday night.]]></description>
<link>https://www.boxingscene.com/articles/david-morrell-returns-to-winning-ways</link>
<pubDate>Fri, 27 Nov 2026 19:00:00 GMT</pubDate></item>
<item><title><![CDATA[Agit Kabayel-Nelson Hysa weigh-in results for title matchup]]></title>
<description><![CDATA[The two heavyweights hit the scales on Friday.]]></description>
<link>https://www.boxingscene.com/articles/kabayel-hysa-weigh-in-results</link>
<pubDate>Fri, 27 Nov 2026 18:00:00 GMT</pubDate></item>
</channel></rss>`;

// ---------- mocked network + env ----------
let fetchCalls = [];
let fmMode = "result"; // result | preview | empty | 500 | throw
let bsMode = "ok";     // ok | 500 | throw
let wkMode = "ok";     // ok | 500
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  fetchCalls.push(u);
  if (u.includes("fightmag.com")) {
    if (fmMode === "500") return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
    if (fmMode === "throw") throw new Error("network down");
    const posts = fmMode === "empty" ? [] : fmMode === "preview" ? [FM_PREVIEW_POST] : [FM_RESULT_POST];
    return { ok: true, status: 200, json: async () => posts, text: async () => JSON.stringify(posts) };
  }
  if (u.includes("boxingscene.com")) {
    if (bsMode === "500") return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
    if (bsMode === "throw") throw new Error("network down");
    return { ok: true, status: 200, text: async () => RSS_SNIPPET, json: async () => ({}) };
  }
  if (u.includes("wikipedia.org")) {
    if (wkMode === "500") return { ok: false, status: 500, text: async () => "" };
    return { ok: true, status: 200, text: async () => "<html><body>Agit Kabayel is a German professional boxer.</body></html>" };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
};
function fakeEnv(extra = {}) {
  const store = new Map(Object.entries(extra));
  return {
    SRC_BOXING: "1", ...extra, _store: store,
    STATE: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const reset = () => { fetchCalls = []; subReset(0); };

// ---------- (1) FightMag prose parse: hits ----------
{
  const r = srcBxParseFightmagText("Agit Kabayel def. Nelson Hysa by TKO in round 5 at 1:23 to retain his WBC heavyweight title.");
  ok("1a KO/TKO line: winner Kabayel", r && r.winner === "Agit Kabayel", JSON.stringify(r));
  ok("1b KO/TKO line: loser Hysa, method TKO", r && r.loser === "Nelson Hysa" && r.method === "TKO", JSON.stringify(r));
  ok("1c KO/TKO line: round 5, time 1:23", r && r.round === 5 && r.time === "1:23", JSON.stringify(r));
}
{
  const r = srcBxParseFightmagText("Yabuki def. Fajardo by unanimous decision (116-112, 118-110, 116-112)");
  ok("2a UD line: winner/loser", r && r.winner === "Yabuki" && r.loser === "Fajardo", JSON.stringify(r));
  ok("2b UD line: method unanimous decision + scorecards", r && r.method === "unanimous decision" && r.scores === "116-112,118-110,116-112", JSON.stringify(r));
}
{
  const r = srcBxParseFightmagText("Granit Shala def. Kolbeinn Kristinsson by unanimous decision (98-92, 97-93, 99-91).");
  ok("2c UD line: two-word names + scores", r && r.winner === "Granit Shala" && r.method === "unanimous decision" && r.scores === "98-92,97-93,99-91", JSON.stringify(r));
}
{
  const r = srcBxParseFightmagText("Andy Cruz defeats Artur Subkhankulov by majority decision in round 12.");
  ok("2d defeats-by majority decision", r && r.winner === "Andy Cruz" && r.method === "majority decision", JSON.stringify(r));
}

// ---------- (2) FightMag prose parse: misses -> null, never guessed ----------
{
  const r = srcBxParseFightmagText("Agit Kabayel defends his WBC heavyweight title against Nelson Hysa tonight (Saturday, November 28) at Merkur Spiel-Arena in Dusseldorf, Germany.");
  ok("3a preview 'defends ... against' -> null", r === null, JSON.stringify(r));
}
{
  const r = srcBxParseFightmagText("The live blog will cover the main card results. At the weigh-in a day before the event, Hysa was 13.6 lbs heavier than Kabayel.");
  ok("3b weigh-in / live-blog boilerplate -> null", r === null, JSON.stringify(r));
}
{
  const r = srcBxParseFightmagText("David Morrell returns to winning ways with first-round stoppage");
  ok("3c stoppage headline with no opponent named -> null", r === null, JSON.stringify(r));
}
ok("3d empty string -> null", srcBxParseFightmagText("") === null);
ok("3e null input -> null", srcBxParseFightmagText(null) === null);
ok("3f non-string input -> null", srcBxParseFightmagText(42) === null);

// ---------- (3) FightMag post-array parser ----------
{
  const out = srcBxParseFightmag([FM_RESULT_POST]);
  ok("4a FightMag array: 2 results from one live-blog post", out.length === 2, JSON.stringify(out));
  ok("4b FightMag array: main event first, source_post + modified_gmt carried", out[0] && out[0].winner === "Agit Kabayel" && out[0].date === "2026-11-28T23:15:00" && out[0].source_post === FM_RESULT_POST.link, JSON.stringify(out[0]));
  ok("4c FightMag array: undercard UD parsed with scores", out[1] && out[1].winner === "Granit Shala" && out[1].scores === "98-92,97-93,99-91", JSON.stringify(out[1]));
}
ok("4d FightMag array: preview-only post -> [] (no guess)", srcBxParseFightmag([FM_PREVIEW_POST]).length === 0);
ok("4e FightMag array: empty array -> []", srcBxParseFightmag([]).length === 0);
ok("4f FightMag array: garbage input -> [] (never throws)", srcBxParseFightmag(null).length === 0 && srcBxParseFightmag("nope").length === 0);

// ---------- (4) BoxingScene RSS parser ----------
{
  const out = srcBxParseRss(RSS_SNIPPET);
  ok("5a RSS: 2 parseable results (Odiase + Cruz)", out.length === 2, JSON.stringify(out.map((r) => r.winner)));
  const od = out.find((r) => r.winner === "Emanuel Odiase");
  ok("5b RSS: Odiase outpoints Perez (division word stripped)", !!od && od.loser === "Mike Perez" && od.method === "decision", JSON.stringify(od));
  ok("5c RSS: Odiase source_post + pubDate carried", !!od && od.source_post && od.source_post.includes("boxingscene.com") && od.date === "Fri, 27 Nov 2026 22:45:18 GMT", JSON.stringify(od));
  const cz = out.find((r) => r.winner === "Andy Cruz");
  ok("5d RSS: Cruz drops+claims -> win certain, method null (not guessed)", !!cz && cz.loser === "Artur Subkhankulov" && cz.method === null, JSON.stringify(cz));
  ok("5e RSS: Morrell no-opponent + weigh-in titles skipped", !out.some((r) => r.winner && r.winner.includes("Morrell")) && !out.some((r) => (r.event || "").includes("weigh-in")), JSON.stringify(out.map((r) => r.event)));
}
ok("5f RSS: empty string -> []", srcBxParseRss("").length === 0);
ok("5g RSS: garbage -> [] (never throws)", srcBxParseRss("not xml at all").length === 0);

// ---------- (5) entry: flag OFF short-circuit ----------
{
  reset(); fmMode = "result";
  const env = fakeEnv({ SRC_BOXING: "0" });
  const out = await srcBoxingResults(env);
  ok("6a flag OFF -> via off, ok false, no results", out.ok === false && out.via === "off" && out.results.length === 0, JSON.stringify(out));
  ok("6b flag OFF -> zero fetches (short-circuit before network)", fetchCalls.length === 0, fetchCalls.join(","));
  ok("6c flag helper: ('1') true, ('0')/('false') false, unset/null/'' true (default ON since activation)", SRC_BOXING_ON({ SRC_BOXING: "1" }) === true && SRC_BOXING_ON({ SRC_BOXING: "0" }) === false && SRC_BOXING_ON({ SRC_BOXING: "false" }) === false && SRC_BOXING_ON({}) === true && SRC_BOXING_ON({ SRC_BOXING: null }) === true && SRC_BOXING_ON({ SRC_BOXING: "" }) === true);
}

// ---------- (6) entry: FightMag happy path + cache + posts/modified_gmt ----------
{
  reset(); fmMode = "result";
  const env = fakeEnv();
  const out = await srcBoxingResults(env);
  ok("7a FightMag up -> via fightmag, ok true, 2 results", out.ok === true && out.via === "fightmag" && out.results.length === 2, JSON.stringify(out));
  ok("7b FightMag up -> posts carry modified_gmt for caller polling", Array.isArray(out.posts) && out.posts.length === 1 && out.posts[0].modified_gmt === "2026-11-28T23:15:00" && out.posts[0].id === 87852, JSON.stringify(out.posts));
  ok("7c FightMag up -> exactly 1 fetch (no ALT fetches)", fetchCalls.length === 1 && fetchCalls[0].includes("fightmag"), fetchCalls.join(","));
  ok("7d FightMag up -> SUB_N counted once", subCount(env) === 1, String(subCount(env)));
  const out2 = await srcBoxingResults(env);
  ok("7e second call within TTL 60 -> KV cache, still 1 fetch total", fetchCalls.length === 1 && out2.via === "fightmag" && out2.results.length === 2, fetchCalls.join(","));
}

// ---------- (7) entry: empty posts list -> ok with results:[] ----------
{
  reset(); fmMode = "empty";
  const env = fakeEnv();
  const out = await srcBoxingResults(env);
  ok("8a empty posts list -> ok, via fightmag, results []", out.ok === true && out.via === "fightmag" && out.results.length === 0, JSON.stringify(out));
  ok("8b empty posts list -> no failover fetch (leg is UP)", fetchCalls.length === 1, fetchCalls.join(","));
}

// ---------- (8) entry: preview-only live blog -> ok, results [], posts for polling ----------
{
  reset(); fmMode = "preview";
  const env = fakeEnv();
  const out = await srcBoxingResults(env);
  ok("9a preview-only live blog -> ok, via fightmag, results [] (no guess)", out.ok === true && out.via === "fightmag" && out.results.length === 0, JSON.stringify(out));
  ok("9b preview-only live blog -> posts[0].modified_gmt present", Array.isArray(out.posts) && out.posts[0].modified_gmt === "2026-11-28T03:11:46", JSON.stringify(out.posts));
}

// ---------- (9) entry: failover order ----------
{
  reset(); fmMode = "500"; bsMode = "ok";
  const env = fakeEnv();
  const out = await srcBoxingResults(env);
  ok("10a FightMag 500 -> failover to BoxingScene (never throws)", out.ok === true && out.via === "boxingscene" && out.results.length === 2, JSON.stringify(out));
  ok("10b failover order: fightmag tried before boxingscene", fetchCalls[0].includes("fightmag") && fetchCalls[1].includes("boxingscene"), fetchCalls.join(" | "));
}
{
  reset(); fmMode = "500"; bsMode = "500"; wkMode = "ok";
  const env = fakeEnv();
  const out = await srcBoxingResults(env);
  ok("11a FightMag 500 + RSS 500 -> Wikipedia leg (records only)", out.ok === true && out.via === "wikipedia" && out.results.length === 0 && typeof out.note === "string" && out.note.includes("never a result alone"), JSON.stringify(out));
  ok("11b failover order: wikipedia tried last", fetchCalls[2].includes("wikipedia"), fetchCalls.join(" | "));
}
{
  reset(); fmMode = "throw"; bsMode = "throw"; wkMode = "500";
  const env = fakeEnv();
  const out = await srcBoxingResults(env);
  ok("12a all three legs down -> ok false, via none (never throws)", out.ok === false && out.via === "none" && out.results.length === 0, JSON.stringify(out));
}
{
  reset(); fmMode = "500"; bsMode = "ok";
  const env = fakeEnv();
  await srcBoxingResults(env);
  await guardFlush(env);
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  ok("12b leg failure is guard-logged (src_bx_fail)", log.some((l) => l.what === "src_bx_fail"), JSON.stringify(log.map((l) => l.what)));
}

// ---------- (10) activation: flag default ON + boxingTick ----------
// 13a: flag UNSET -> leg fetches (default ON since activation 28 Nov 2026).
{
  reset(); fmMode = "result";
  const env = fakeEnv({ SRC_BOXING: undefined });
  const out = await srcBoxingResults(env);
  ok("13a flag UNSET -> ON: leg fetches, via fightmag, 2 results", out.ok === true && out.via === "fightmag" && out.results.length === 2 && fetchCalls.length === 1, JSON.stringify(out) + " | " + fetchCalls.join(","));
}
// 13b: boxingTick happy path — summary + guard-log with modified_gmt.
{
  reset(); fmMode = "result";
  const env = fakeEnv();
  const out = await boxingTick(env);
  ok("13b boxingTick happy path -> summary {ok, via, results, posts}", out.ok === true && out.via === "fightmag" && out.results.length === 2 && Array.isArray(out.posts) && out.posts.length === 1, JSON.stringify(out));
  await guardFlush(env);
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  const line = log.find((l) => l.what === "src_bx_tick");
  ok("13c boxingTick guard-logs src_bx_tick with modified_gmt", !!line && line.text.includes("via=fightmag") && line.text.includes("results=2") && line.text.includes("modified_gmt=2026-11-28T23:15:00"), JSON.stringify(line));
}
// 13d: boxingTick preview-only live blog -> ok, results [], posts present.
{
  reset(); fmMode = "preview";
  const env = fakeEnv();
  const out = await boxingTick(env);
  ok("13d boxingTick preview-only -> ok, results [], posts[0].modified_gmt present (poll, no failover)", out.ok === true && out.via === "fightmag" && out.results.length === 0 && Array.isArray(out.posts) && out.posts[0].modified_gmt === "2026-11-28T03:11:46", JSON.stringify(out));
  ok("13e boxingTick preview-only -> no failover fetch (1 fetch total)", fetchCalls.length === 1 && fetchCalls[0].includes("fightmag"), fetchCalls.join(","));
}
// 13f: boxingTick all legs down -> ok:false summary, never throws.
{
  reset(); fmMode = "throw"; bsMode = "throw"; wkMode = "500";
  const env = fakeEnv();
  let threw = false, out = null;
  try { out = await boxingTick(env); } catch { threw = true; }
  ok("13f boxingTick all legs down -> ok:false summary, no throw", threw === false && out && out.ok === false && out.via === "none" && out.results.length === 0 && Array.isArray(out.posts), JSON.stringify(out));
}
// 13g: boxingTick flag "0" -> off, zero fetches.
{
  reset(); fmMode = "result";
  const env = fakeEnv({ SRC_BOXING: "0" });
  const out = await boxingTick(env);
  ok("13g boxingTick flag '0' -> via off, ok false, zero fetches", out.ok === false && out.via === "off" && out.results.length === 0 && fetchCalls.length === 0, JSON.stringify(out) + " | " + fetchCalls.join(","));
}

console.log(`\nboxing-src: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
