// test-port-wg14-repost-2026-12-01.mjs — Port wg14 repost filter from kahwa-worker #107 (wg14-F02).
//
// Old goalbot code (live main 72b3d015):
//   L5617  feed.map((f) => f.post).filter((p) => !f_isRepost(p))
//   L12109 function f_isRepost(p) { return !p || p.author?.handle === undefined; }
// Two defects: (1) repost-ness lives on the feed ITEM (reason), not the post —
// the old filter ran on the mapped post, so a repost's post (a real post with a
// real author handle) sailed through; (2) the old f_isRepost doubled as a
// malformed-post drop (no author handle -> "repost"), conflating two things.
// Fix (worker #107, wg14-F02): filter reposts on the feed ITEM before mapping,
// then keep the old malformed-post drop as a second filter; f_isRepost checks
// reason.$type === "app.bsky.feed.defs#reasonRepost". Pins are the actor's own
// posts (no reason) and stay.
//
// Each case FAILS on pristine main and PASSES with the fix. Run:
//   node test-port-wg14-repost-2026-12-01.mjs
import { readFileSync } from "node:fs";

const mod = await import("./worker.js");
const f_isRepost = mod.f_isRepost;
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };
// On pristine main f_isRepost is not exported: safe wrapper returns a sentinel
// instead of throwing, so every case below FAILS (not the file) pre-fix.
const isR = (x) => (typeof f_isRepost === "function" ? f_isRepost(x) : "NO_EXPORT");

const REPOST_TYPE = "app.bsky.feed.defs#reasonRepost";
const pinPost = { uri: "at://did:plc:actor/app.bsky.feed.post/pin1", author: { handle: "actor.bsky.social" }, record: { text: "pinned" } };
const repostPost = { uri: "at://did:plc:other/app.bsky.feed.post/r1", author: { handle: "other.bsky.social" }, record: { text: "reposted" } };

// (a) f_isRepost true ONLY for reason.$type === reasonRepost.
check("export pin — f_isRepost is importable from worker.js", typeof f_isRepost === "function", typeof f_isRepost);
check("(a) repost item (reasonRepost) -> true", isR({ reason: { $type: REPOST_TYPE }, post: repostPost }) === true, String(isR({ reason: { $type: REPOST_TYPE }, post: repostPost })));
check("(a) pin item (no reason) -> false", isR({ post: pinPost }) === false, String(isR({ post: pinPost })));
check("(a) plain post item (no reason) -> false", isR({ post: repostPost }) === false, String(isR({ post: repostPost })));
check("(a) other reason $type (reasonPin) -> false", isR({ reason: { $type: "app.bsky.feed.defs#reasonPin" }, post: pinPost }) === false, String(isR({ reason: { $type: "app.bsky.feed.defs#reasonPin" }, post: pinPost })));
check("(a) malformed: null -> false", isR(null) === false, String(isR(null)));
check("(a) malformed: undefined -> false", isR(undefined) === false, String(isR(undefined)));
check("(a) malformed: {} -> false", isR({}) === false, String(isR({})));
check("(a) malformed: reason null -> false", isR({ reason: null, post: pinPost }) === false, String(isR({ reason: null, post: pinPost })));
check("(a) malformed: reason without $type -> false", isR({ reason: {}, post: pinPost }) === false, String(isR({ reason: {}, post: pinPost })));

// (b) L5617 pipeline on a mixed feed: repost + pin + malformed post (no author
// handle) -> ONLY the pin's post survives. Replicates the live expression.
const feed = [
  { reason: { $type: REPOST_TYPE }, post: repostPost },
  { post: pinPost },
  { post: { uri: "at://did:plc:actor/app.bsky.feed.post/bad1", record: { text: "no author" } } },
];
let items;
try {
  items = feed.filter((f) => !f_isRepost(f)).map((f) => f.post).filter((p) => p && p.author?.handle !== undefined);
} catch (e) { items = "THREW:" + String(e && e.message || e); }
check("(b) mixed feed -> exactly 1 survivor", Array.isArray(items) && items.length === 1, JSON.stringify(items));
check("(b) survivor is the pin's post", Array.isArray(items) && items[0] === pinPost, JSON.stringify(items));

// (c) Source pins: the new shapes are in worker.js, the old ones are gone.
check("(c) src: L5617 filters reposts on the feed ITEM before mapping", src.includes("feed.filter((f) => !f_isRepost(f)).map((f) => f.post).filter((p) => p && p.author?.handle !== undefined)"));
check("(c) src: f_isRepost checks reasonRepost", src.includes('f.reason.$type === "app.bsky.feed.defs#reasonRepost"'));
check("(c) src: old f_isRepost (author-handle check) is gone", !src.includes("function f_isRepost(p) { return !p || p.author?.handle === undefined; }"));
check("(c) src: f_isRepost is exported", src.includes("f_isRepost") && /export \{[^}]*\bf_isRepost\b[^}]*\}/.test(src));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
