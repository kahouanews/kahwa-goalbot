// PR #8 (cards radical fix, 2026-11-28): monogram fallback — a missing crest
// no longer leaves an empty slot. emCrest now takes the team name: when the
// crest is null it pushes a Cloudinary l_text monogram (club initials, white
// 900, same centre/size as the crest) instead of nothing, so a two-team card
// never ships with one logo (the Espérance–Wiliete KO card, 28 Nov). No
// fetch, no R2, no new binding. The miss itself is still logged
// (cardCrests nmReview for KO/goal/FT; emeraldLineupsUrl nmReview "crest-miss
// lineup" added here for the lineup path, which never logged one).
// Run: node test-crest-monogram-2026-11-28.mjs
import { crestInitials, emeraldLineupLayers, emeraldLineupsUrl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;

// == 1. crestInitials ==
console.log("== crestInitials ==");
for (const [name, want] of [
  ["Wiliete Benguela", "WB"], ["Maghreb As De Fès", "MA"], ["Club Africain", "CA"],
  ["RS Berkane", "RB"], ["Colombe Sportiv du Dja et Lobo", "CS"], ["Espérance", "ES"],
  ["Zamalek SC", "ZS"], ["Al Ahly", "AA"], ["AS FAR", "AF"], ["Real Madrid", "RM"],
  ["", ""], [null, ""], ["Al-Hilal", "AH"],
]) check(`crestInitials(${JSON.stringify(name)}) === ${JSON.stringify(want)}`, crestInitials(name) === want, JSON.stringify(crestInitials(name)));

// == 2. emeraldLineupLayers (PURE): monogram replaces a missing crest, real crest kept ==
console.log("== emeraldLineupLayers ==");
const xi11 = (prefix) => Array.from({ length: 11 }, (_, i) => ({ n: `${prefix} Player ${i + 1}`, j: i + 1, pos: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] }));
const side = (en, ar, hcr) => ({ en, ar, formation: "4-3-3", coach: "Coach", hcr, xi: xi11(en.split(" ")[0]) });
const CREST = { u: "https://images.fotmob.com/image_resources/logo/teamlogo/8153.png" };
{
  const L = emeraldLineupLayers({ lg: "دوري أبطال إفريقيا", date: "2026-11-28T16:00:00Z", home: side("Espérance", "الترجي", CREST), away: side("Wiliete Benguela", "ويليتي", null) });
  const fetches = L.filter((x) => x.startsWith("l_fetch:"));
  check("one-crest: exactly one l_fetch crest layer", fetches.length === 1, JSON.stringify(fetches.length));
  check("one-crest: home crest layer present", fetches[0].includes("w_37,h_37"), JSON.stringify(fetches[0]));
  const mono = L.filter((x) => x.includes("l_text:") && x.includes(":WB,co_rgb:F2FBF7"));
  check("one-crest: away monogram WB layer present", mono.length === 1, JSON.stringify(mono));
  check("one-crest: monogram at the crest centre (x=591-540=51, y=434-675=-241)", mono.length === 1 && mono[0].includes("x_51,y_-241"), JSON.stringify(mono[0] || ""));
  check("one-crest: monogram font is 20px 900 (37 * 0.55)", mono.length === 1 && mono[0].includes("l_text:Cairo@google_20_900:WB"), JSON.stringify(mono[0] || ""));
}
{
  const L = emeraldLineupLayers({ lg: "دوري أبطال إفريقيا", date: "2026-11-28T16:00:00Z", home: side("Espérance", "الترجي", null), away: side("Wiliete Benguela", "ويليتي", null) });
  check("no-crest: zero l_fetch layers", L.filter((x) => x.startsWith("l_fetch:")).length === 0, String(L.filter((x) => x.startsWith("l_fetch:")).length));
  check("no-crest: both monograms present (ES + WB)", L.some((x) => x.includes(":ES,co_rgb:F2FBF7")) && L.some((x) => x.includes(":WB,co_rgb:F2FBF7")), JSON.stringify(L.filter((x) => x.includes("co_rgb:F2FBF7")).length));
}
{
  const L = emeraldLineupLayers({ lg: "دوري أبطال إفريقيا", date: "2026-11-28T16:00:00Z", home: side("Espérance", "الترجي", CREST), away: side("Wiliete Benguela", "ويليتي", CREST) });
  check("both-crests: two l_fetch layers, zero monograms", L.filter((x) => x.startsWith("l_fetch:")).length === 2 && !L.some((x) => x.includes(":WB,co_rgb:F2FBF7") || x.includes(":ES,co_rgb:F2FBF7")), String(L.filter((x) => x.startsWith("l_fetch:")).length));
}

// == 3. emeraldLineupsUrl end-to-end: unresolvable crests -> monograms + nmReview ==
console.log("== emeraldLineupsUrl ==");
{
  // xurlBig chunks a long layer list: it uploads intermediate chunks and the
  // RETURNED url holds only the last chunk's layers — so the monograms are
  // proven from the upload POST bodies (each chunk's `file` url), not the
  // returned url.
  const uploadedFiles = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("api.cloudinary.com")) { try { const f = opts?.body?.get?.("file"); if (f) uploadedFiles.push(String(f)); } catch {} return { ok: true, status: 200, json: async () => ({ public_id: "kahwa_br/mono_test" }) }; }
    return { ok: true, status: 200, json: async () => ({ leagues: [], events: [] }) };
  };
  const store = new Map();
  const env = { STATE: { get: async (k, fmt) => { if (!store.has(k)) return null; const v = store.get(k); if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } } return v; }, put: async (k, v) => { store.set(k, String(v)); }, putBatched: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } } };
  // AS FAR + Durban City: neither seeded (PR #1 seeds are wiliete/maghreb-fes/berkane/colombe) and the stubbed bundle is empty, so crestFor resolves neither.
  const url = await emeraldLineupsUrl(env, { lg: "كأس الكونفدرالية", date: "2026-11-28T19:00:00Z", home: side("AS FAR", "الجيش الملكي", null), away: side("Durban City", "دوربان سيتي", null) });
  check("end-to-end: URL built (string)", typeof url === "string" && url.length > 0, String(url).slice(0, 120));
  // Short layer lists return the layered URL directly (no upload); long ones
  // chunk-upload — the monograms are in the returned url, the upload bodies,
  // or both, so check the union.
  const allLayers = String(url) + " " + uploadedFiles.join(" ");
  check("end-to-end: both monograms composed (AF + DC)", allLayers.includes(":AF,co_rgb:F2FBF7") && allLayers.includes(":DC,co_rgb:F2FBF7"), JSON.stringify({ urlLen: String(url).length, uploads: uploadedFiles.length }));
  const names = JSON.parse(store.get("rev:names") || "[]");
  check("end-to-end: both misses logged as crest-miss lineup", names.filter((x) => x.how === "crest-miss lineup").length === 2, JSON.stringify(names));
  globalThis.fetch = realFetch;
}

console.log(`\ncrest-monogram-2026-11-28: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
