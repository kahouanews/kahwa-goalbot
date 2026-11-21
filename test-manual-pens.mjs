// Manual pens FT — Amputee WC SF2 (2026-11-21).
// Ghana 1-1 Turkey after ET, Ghana won 4-3 on penalties. The 03:40 FT cron
// failed because /manual could not carry a shootout result: manualFtTick
// ignored p1/p2 and toArabic rendered a draw. The fix: manualFtTick passes
// opts.pens {p1, p2} (p1 = home shootout, p2 = away shootout, cxFinalPost
// convention) and toArabic renders the winner + shootout in parens.
// Undecided shootout (p1 == p2) or no pens -> exactly today's rendering.
import { manualFtTick, toArabic } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}

const RAW = "🏁 FULLTIME. Ghana 1–1 Turkey. Amputee World Cup";
const SF2_FT_PENS = { key: "amp-sf2-gha-tur-2026-11-20", home: "Ghana", away: "Turkey", hs: 1, as: 1, p1: 4, p2: 3, comp: "Amputee World Cup", round: "SF", date: "2026-11-20", kind: "ft", status: "FT" };

// ---------- (a) decided shootout, home wins ----------
{
  const ar = toArabic(RAW, "manual", { pens: { p1: 4, p2: 3 } });
  check("pens FT posts (not null)", !!ar, String(ar));
  check("pens headline: Ghana wins on pens 4-3 after 1-1 draw", ar && ar.includes("بفوز") && ar.includes("غانا") && ar.includes("بركلات الترجيح 4–3") && ar.includes("بعد التعادل 1–1"), String(ar));
  check("pens headline: Turkey is the loser", ar && ar.includes("على") && ar.includes("تركيا"), String(ar));
  check("pens score lines: Ghana 1 (4) / Turkey 1 (3)", ar && ar.includes("غانا: 1 (4)") && ar.includes("تركيا: 1 (3)"), String(ar));
  check("pens note line present", ar && ar.includes("(ركلات الترجيح بين القوسين)"), String(ar));
  check("pens FT does NOT say draw", ar && !ar.includes("بالتعادل"), String(ar));
  check("pens FT keeps competition line", ar && ar.includes("كأس العالم لكرة القدم للمبتورين"), String(ar));
}

// ---------- (b) decided shootout, away wins ----------
{
  const ar = toArabic(RAW, "manual", { pens: { p1: 3, p2: 4 } });
  check("away pens win: Turkey beats Ghana 4-3", ar && ar.includes("بفوز") && ar.includes("تركيا") && ar.includes("بركلات الترجيح 4–3") && ar.includes("غانا: 1 (3)") && ar.includes("تركيا: 1 (4)"), String(ar));
}

// ---------- (c) undecided shootout (p1 == p2) -> today's draw rendering ----------
{
  const ar = toArabic(RAW, "manual", { pens: { p1: 4, p2: 4 } });
  check("undecided pens falls back to draw", ar && ar.includes("بالتعادل") && !ar.includes("بركلات الترجيح"), String(ar));
}

// ---------- (d) no pens -> unchanged ----------
{
  const ar = toArabic(RAW, "manual");
  check("no pens: draw rendering unchanged", ar && ar.includes("بالتعادل") && ar.includes("غانا: 1") && !ar.includes("بركلات الترجيح"), String(ar));
  const ar2 = toArabic("🏁 FULLTIME. Ghana 2–1 Turkey. Amputee World Cup", "manual");
  check("no pens: win rendering unchanged", ar2 && ar2.includes("بفوز") && ar2.includes("غانا"), String(ar2));
}

// ---------- (e) manualFtTick dry-run with the pens FT entry ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([SF2_FT_PENS]));
  const out = await manualFtTick(env, true);
  check("pens FT dry-run returns 1 result", out.length === 1, JSON.stringify(out));
  check("pens FT posts in dry mode (NOT skipped/gated)", out.some((o) => o.key === SF2_FT_PENS.key && o.posted === true && !o.skip), JSON.stringify(out));
  check("pens FT dry-run sets NO claim key", (await env.STATE.get("manual:ft:" + SF2_FT_PENS.key)) === null);
}

// ---------- (f) FT entry without pens still posts (regression) ----------
{
  const env = makeEnv({ KV_BUDGET: "false" });
  await env.STATE.put("manual:ft", JSON.stringify([{ ...SF2_FT_PENS, key: "amp-sf2-nopens", p1: undefined, p2: undefined }]));
  const out = await manualFtTick(env, true);
  check("FT without pens still posts in dry mode", out.some((o) => o.key === "amp-sf2-nopens" && o.posted === true && !o.skip), JSON.stringify(out));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
