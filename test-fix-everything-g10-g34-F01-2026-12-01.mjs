// test-fix-everything-g10-g34-F01-2026-12-01.mjs — firstGoodImage accepts valid WebP/AVIF.
// Brief: kahwa-goalbot-g34-F01.md. Base: goalbot main 911a0d54.
// The content-type gate accepts any image/*, but the magic check recognised only
// JPEG/PNG — a valid WebP/AVIF URL failed validation and the chain fell to text-only.
// Run: node test-fix-everything-g10-g34-F01-2026-12-01.mjs
import { firstGoodImage } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const buf = (bytes) => new Uint8Array(bytes).buffer;
const WEBP = buf([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x00]);
const AVIF = buf([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00]);
const AVIS = buf([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x73, 0x00]);
const JPEG = buf([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const PNG = buf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const CORRUPT = buf([0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd, 0x00, 0x00]); // U+FFFD text round-trip

const byUrl = {
  "https://img.example/webp.webp": ["image/webp", WEBP],
  "https://img.example/avif.avif": ["image/avif", AVIF],
  "https://img.example/avis.avif": ["image/avif", AVIS],
  "https://img.example/pic.jpg": ["image/jpeg", JPEG],
  "https://img.example/pic.png": ["image/png", PNG],
  "https://img.example/bad.jpg": ["image/jpeg", CORRUPT],
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const hit = byUrl[String(url).split("?")[0]] || byUrl[String(url)];
  if (!hit) return { ok: false, status: 404, headers: { get: () => "" }, arrayBuffer: async () => new ArrayBuffer(0) };
  const [ct, ab] = hit;
  return { ok: true, status: 200, headers: { get: (h) => (h.toLowerCase() === "content-type" ? ct : "") }, arrayBuffer: async () => ab };
};
const env = {};

check("valid WebP passes", (await firstGoodImage(["https://img.example/webp.webp"], env)) === "https://img.example/webp.webp", "got " + (await firstGoodImage(["https://img.example/webp.webp"], env)));
check("valid AVIF (ftypavif) passes", (await firstGoodImage(["https://img.example/avif.avif"], env)) === "https://img.example/avif.avif");
check("valid AVIF sequence (ftypavis) passes", (await firstGoodImage(["https://img.example/avis.avif"], env)) === "https://img.example/avis.avif");
check("JPEG still passes", (await firstGoodImage(["https://img.example/pic.jpg"], env)) === "https://img.example/pic.jpg");
check("PNG still passes", (await firstGoodImage(["https://img.example/pic.png"], env)) === "https://img.example/pic.png");
check("corrupt U+FFFD bytes still rejected", (await firstGoodImage(["https://img.example/bad.jpg"], env)) === "");
check("WebP picked over a later corrupt URL in the chain", (await firstGoodImage(["https://img.example/webp.webp", "https://img.example/bad.jpg"], env)) === "https://img.example/webp.webp");

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
