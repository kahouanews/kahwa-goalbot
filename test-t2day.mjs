// Test: t2Day + espnEvents for uefa.nations (diagnose why ?job=fixtures returns []).
// Uses live network (FotMob + ESPN) from the VM.
import { t2Day, espnEvents, koFetchDay } from "./worker.js";

const store = new Map();
const env = {
  STATE: {
    async get(k, type) {
      const v = store.get(k);
      if (v === undefined) return null;
      if (type === "json") { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    async put(k, v) { store.set(k, v); return; },
  },
};

async function run() {
  console.log("=== koFetchDay uefa.nations 20261117 (control, proven) ===");
  try {
    const ko = await koFetchDay(env, "uefa.nations", "20261117");
    console.log("koFetchDay events:", ko.length, "| first:", ko[0] ? `${ko[0].home} vs ${ko[0].away} (${ko[0].st})` : "none");
  } catch (e) { console.log("koFetchDay ERROR:", e.message); }

  console.log("=== t2Day uefa.nations 20261117 (today) ===");
  try {
    const t = await t2Day(env, "uefa.nations", "20261117", 900);
    console.log("t2Day today:", t === null ? "null" : t.length, "| first:", t && t[0] ? `${t[0].home || "?"} vs ${t[0].away || "?"} done=${t[0].done}` : "none");
  } catch (e) { console.log("t2Day today ERROR:", e.message); }

  console.log("=== t2Day uefa.nations 20261116 (yesterday, finished) ===");
  try {
    const t = await t2Day(env, "uefa.nations", "20261116", 900);
    console.log("t2Day yesterday:", t === null ? "null" : t.length, "| done count:", t ? t.filter((x) => x.done).length : 0);
    if (t) t.slice(0, 4).forEach((x) => console.log("   ", x.home || "?", "vs", x.away || "?", "done=", x.done, "ko=", new Date(x.ko).toISOString()));
  } catch (e) { console.log("t2Day yesterday ERROR:", e.message); }

  console.log("=== espnEvents uefa.nations 20261117 ===");
  try {
    const e = await espnEvents(env, "uefa.nations", "20261117", 3600);
    console.log("espnEvents:", e.length, "| first:", e[0] ? `${e[0].home} vs ${e[0].away}` : "none");
  } catch (e) { console.log("espnEvents ERROR:", e.message); }
}
run();
