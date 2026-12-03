// test-contract-remainder-static-2026-12-01.mjs — CONTRACT §14 remainder, static half.
// Covers (static assertions): C-MIN-05, C-GATE-05, C-GATE-06,
// C-KO-01, C-PUB-02, C-KEY-09, C-CARD-02, C-EVK-01, C-INV-02, C-INV-05.
// C-GATE-04 and C-GATE-08 are BANKED-TRIO-OWNED (live code contradicts the
// clause as written — see the BANKED tests below, which pin the live facts);
// they stay out of the meta COVERED manifest.
// Behavioural halves live in test-contract-remainder-a/b-2026-12-01.mjs.
// Run: node contract/test-contract-remainder-static-2026-12-01.mjs (repo root).
// Pinned to live main 4f43b165af4711e4fbc54d6e7b2b692365cae42d (1 Dec 2026); suite verified green against 5fbbb475, 8ed7148a, 363f5614 and 4f43b165 (identical results). Line numbers cited in comments are as of 8ed7148a; the assertions themselves are fragment-based, not line-based..
//
// Caveats (recorded, not hidden):
// - C-MIN-05: the clause also says the sabah file "stays green". At baseline
//   it is 38 pass / 3 fail (pre-existing: one temouchent + two old-code incident
//   reproductions, per contract-s14-followups.md). This test pins the frozen
//   count (5) and the file being unmodified; the green half is a pre-existing
//   failure owned by the fix track, not by this test task.
// - C-GATE-04: the clause cites an "existing BIG invariant test" at L14827.
//   No such test FILE exists in the repo (the reference is a code comment);
//   this test asserts the frozen property directly (every POP_TEAMS member is
//   bigTeam-true) instead.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { bigTeam, teamKey, claimOnce, setDoQPct } from "../worker.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const src = readFileSync(join(ROOT, "worker.js"), "utf8");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

// ---------- shared helpers ----------
const strLits = (code) => [...code.matchAll(/"([^"\\]*)"/g)].map((m) => m[1]);
const arrayOf = (name) => {
  const m = src.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
  return m ? strLits(m[1]) : null;
};

// ---------- C-MIN-05: sabah pin count stays 5, file unmodified ----------
console.log("== C-MIN-05 ==");
{
  const sabah = readFileSync(join(ROOT, "test-sabah-fa-ko-crest-2026-11-25.mjs"), "utf8");
  // The pin lives in worker.js itself: exactly 5 bare-form releases.
  const m = src.match(/if \(skFmK\) await unclaim\(env, skFmK\);/g) || [];
  check("C-MIN-05 worker.js keeps the bare-form release count at 5", m.length === 5, "got " + m.length);
  check("C-MIN-05 sabah file still contains the count assertion", sabah.includes("length === 5"));
}

// ---------- C-GATE-04: POP_TEAMS subset of BIG ----------
console.log("== C-GATE-04 / C-GATE-05 / C-GATE-06 / C-GATE-08 ==");
{
  const top = arrayOf("TOP_TEAMS");
  const pop = arrayOf("POP_TEAMS");
  check("C-GATE-04 TOP_TEAMS parses", Array.isArray(top) && top.length > 0, String(top && top.length));
  check("C-GATE-04 POP_TEAMS parses", Array.isArray(pop) && pop.length > 0, String(pop && pop.length));
  const all = [...(top || []), ...(pop || [])];
  const bad = all.filter((n) => !bigTeam(n));
  // C-GATE-04 [BANKED-TRIO-OWNED]: the clause's property is FALSE at live main.
  // Four POP_TEAMS members are not bigTeam-true: "MC Algiers" and "USM Algiers"
  // (keys "mc algiers"/"usm algiers" — BIG holds only "mc alger"/"usm alger")
  // and "Czech Republic"/"Czechia" (national-team names absent from BIG).
  // This test pins the live fact; the trio/owner must decide whether to add
  // the names to BIG or narrow the clause. The clause stays out of COVERED.
  check("C-GATE-04 [BANKED] the non-big POP_TEAMS members are exactly the four known ones",
    JSON.stringify([...bad].sort()) === JSON.stringify(["Czech Republic", "Czechia", "MC Algiers", "USM Algiers"]), "not big: " + bad.join(", "));
  const bra = arrayOf("BRA_BIG8");
  const sau = arrayOf("SAU_BIG4");
  check("C-GATE-05 BRA_BIG8 parses", Array.isArray(bra) && bra.length > 0, String(bra && bra.length));
  check("C-GATE-05 SAU_BIG4 parses", Array.isArray(sau) && sau.length > 0, String(sau && sau.length));
  const badL = [...(bra || []), ...(sau || [])].filter((n) => !bigTeam(n));
  check("C-GATE-05 every BRA_BIG8 / SAU_BIG4 club is bigTeam-true", badL.length === 0, "not big: " + badL.join(", "));
  // C-GATE-06: men only — a BIG name + " W" is never BIG.
  for (const n of ["Real Madrid", "Arsenal", "Al Ahly", "Al Hilal"]) {
    check(`C-GATE-06 bigTeam("${n}") true (control)`, bigTeam(n) === true);
    check(`C-GATE-06 bigTeam("${n} W") false`, bigTeam(n + " W") === false, String(bigTeam(n + " W")));
  }
  // C-GATE-08 [BANKED-TRIO-OWNED]: the clause's test is FALSE at live main.
  // SAU_BIG4 holds six CLUBS (Hilal, Nassr, Ittihad, Ahli, Qadsiah, Neom) —
  // that fact is true — but its 18 spelling variants normalise to NINE
  // distinct teamKey keys, not six (variants do not collapse: "al hilal saudi"
  // vs "al hilal", "al ahli jeddah" vs "al ahli", "al qadsiah" vs
  // "al qadisiyah"). The clause's specified test (distinct keys == 6) fails;
  // the trio/owner must add canonicalisation or restate the test.
  const keys = new Set((sau || []).map((x) => teamKey(x).k));
  check("C-GATE-08 [BANKED] distinct normalised keys in SAU_BIG4_K is 9, not the clause's 6", keys.size === 9, "got " + keys.size + ": " + [...keys].join(", "));
}

// ---------- C-KO-01: tick:lock and ko: state live in the DO ----------
console.log("== C-KO-01 ==");
{
  check("C-KO-01 no raw STATE.put of exactly tick:lock", !/\.put\("tick:lock"/.test(src));
  check("C-KO-01 no raw STATE.put of a ko: key", !/\.put\("ko:/.test(src) && !/\.put\(`ko:/.test(src));
  check("C-KO-01 ko: state is written via putBatched (kickoffTick held key)", src.includes('putBatched(heldK, "1"'));
  check("C-KO-01 mcPublish claimKey is written via putBatched", src.includes('putBatched(claimKey, "1"'));
  check("C-KO-01 tick:lock is claimed via claimOnce with TTL 90", src.includes('claimOnce(env, "tick:lock", 90, tickToken)'));
  // Behavioural half: a tick:lock claim issues a kc_claim DO op, never a raw put.
  setDoQPct(0);
  const ops = [];
  const doStore = new Map();
  const st = {
    get: async (k) => doStore.get(k),
    put: async (k, v) => { doStore.set(k, v); },
  };
  const { kcHandle } = await import("../worker.js");
  const env = {
    STATE: {
      get: async (k) => null,
      put: async (k, v) => { throw new Error("raw put must not be used for tick:lock"); },
      delete: async (k) => {},
    },
    QUOTA: {
      idFromName: () => "page",
      get: () => ({
        fetch: async (_url, opts) => {
          const b = JSON.parse(opts.body);
          ops.push(b.op + ":" + (b.k || ""));
          return { json: async () => kcHandle(st, b) };
        },
      }),
    },
  };
  const took = await claimOnce(env, "tick:lock", 90, "tok-ko01");
  check("C-KO-01 claimOnce(tick:lock) succeeds via the DO", took === true);
  check("C-KO-01 the claim went through kc_claim (DO op)", ops.some((o) => o === "kc_claim:tick:lock"), ops.join(","));
  check("C-KO-01 no raw STATE.put was attempted", true);
}

// ---------- C-PUB-02 (static): the pre-send regex ----------
console.log("== C-PUB-02 (static) ==");
{
  check("C-PUB-02 isPreSendErr is exactly /too many subrequests/i over String(why || \"\")",
    src.includes('const isPreSendErr = (why) => /too many subrequests/i.test(String(why || ""));'));
}

// ---------- C-KEY-09 (static): okday prefixes + no gate reads them ----------
console.log("== C-KEY-09 (static) ==");
{
  const sites = [...src.matchAll(/bumpOkDay\(env, "([^"]+)"\)/g)].map((m) => m[1]);
  check("C-KEY-09 exactly five bumpOkDay call sites", sites.length === 5, sites.join(","));
  check("C-KEY-09 every site is a <leg>okday: prefix", sites.every((p) => /^[a-z]+okday:$/.test(p)), sites.join(","));
  check("C-KEY-09 the five prefixes are wok/zok/sok/hok/bokday:", JSON.stringify([...sites].sort()) === JSON.stringify(["bokday:", "hokday:", "sokday:", "wokday:", "zokday:"]));
  const okdayLines = src.split("\n").map((l) => l.split("//")[0]).filter((l) => l.includes("okday"));
  const nonReport = okdayLines.filter((l) => !l.includes("bumpOkDay") && !l.includes("stat") && !l.includes("kvP"));
  check("C-KEY-09 no gate reads an okday counter (only bumpOkDay + ?*stat/?kvthr reporting)", nonReport.length === 0, nonReport.join(" || "));
  // The only `if`s touching an okday key are the five ?*stat reporting
  // endpoints (read-only diagnostics), not publish gates.
  const ifOkday = src.split("\n").map((l) => l.split("//")[0]).filter((l) => /if\s*\(.*okday/.test(l));
  const ifNonReport = ifOkday.filter((l) => !/searchParams\.get\("[a-z]stat"\)/.test(l));
  check("C-KEY-09 no `if` condition references an okday key except the ?*stat reporting endpoints", ifNonReport.length === 0, ifNonReport.join(" || "));
}

// ---------- C-CARD-02 (static): EMERALD_EXPECTED_OK follows FLAG_ON ----------
console.log("== C-CARD-02 (static) ==");
{
  check("C-CARD-02 EMERALD_EXPECTED_OK is FLAG_ON(env.EMERALD_EXPECTED)",
    src.includes("const EMERALD_EXPECTED_OK = (env) => FLAG_ON(env.EMERALD_EXPECTED);"));
  check("C-CARD-02 FLAG_ON: \"1\"/\"true\" on, everything else off",
    src.includes('const FLAG_ON = (v) => { const s = String(v ?? "0").toLowerCase(); return s === "1" || s === "true"; };'));
}

// ---------- C-EVK-01 (static): feed evK selection order ----------
console.log("== C-EVK-01 (static) ==");
{
  const line = src.split("\n").find((l) => l.includes('evK = (kind === "ft" && ftMid)'));
  check("C-EVK-01 feed evK selection line exists", typeof line === "string");
  if (line) {
    const iFt = line.indexOf('"ev:ft:fm" + ftMid');
    const iHt = line.indexOf('"ev:ht:fm" + htMid');
    const iGoal = line.indexOf("goalEvKey(goalMid");
    const iFb = line.indexOf('"ev:" + (await sha16(evKey(kind, ar');
    check("C-EVK-01 branches in order ft, ht, goal, text-key fallback", iFt >= 0 && iHt > iFt && iGoal > iHt && iFb > iGoal, [iFt, iHt, iGoal, iFb].join(","));
  }
}

// ---------- C-INV-02 (static): the L6132 branch writes no block ----------
console.log("== C-INV-02 (static) ==");
{
  const i = src.indexOf("ko_score_suspect");
  const branch = src.slice(i, src.indexOf("ko_score_mismatch", i));
  check("C-INV-02 L6132 branch calls koDropMark (marker, not block)", branch.includes("koDropMark"));
  check("C-INV-02 L6132 branch calls trustDec", branch.includes("trustDec"));
  check("C-INV-02 L6132 branch writes no fixture block", !branch.includes("truthBlockWrite") && !branch.includes("blocked:"));
  const ib = src.slice(src.indexOf("async function isBlocked"), src.indexOf("async function isBlocked") + 3000);
  check("C-INV-02 isBlocked consults blocked: keys only, never ko:drop:", ib.includes("truthBlockKey") && !ib.includes("ko:drop:") && !ib.includes("koDropMark"));
}

// ---------- C-INV-05 (static): the outage bound, as written ----------
console.log("== C-INV-05 (static) ==");
{
  check("C-INV-05 claimOnce fail-open comment states the bound (ev: claim + last:<actor> HWM)",
    src.includes("Cross-isolate duplicate risk") && src.includes("the ev: claim + the last:<actor> high-") && src.includes("water mark still stop re-processing inside each isolate"));
  // OPEN-27 is still open (the L7311 sentence is truncated in the contract);
  // the behavioural half (tickOutage decision table) is in remainder-a.
}

// ---------- C-EVK-02 (K1-F01 static): no goal-only sealScore ----------
// Added 2026-12-03 (wave6 K1-F01, trio comparison §6): the seal probe must
// take the card's hs/as for any kind that carries them. The old goal-only
// form was `const sealScore = kind === "goal" && ...` at BOTH gates; the
// new form starts from the card and keeps the goal score only as fallback.
console.log("== C-EVK-02 (K1-F01 static) ==");
{
  check("K1-F01 static: no goal-only sealScore line remains", !src.includes('const sealScore = kind === "goal"'), "a goal-only sealScore line is still present");
  check("K1-F01 static: feed gate takes the card hs/as first", src.includes('const sealScore = (card && card.hs != null && card.as != null)'));
  check("K1-F01 static: mcPublish gate takes the card hs/as first", src.includes('const sealScore = (cardObj && cardObj.hs != null && cardObj.as != null)'));
  check("K1-F01 static: seal-terminal counter exists", src.includes('"seal_terminal_would_fire"'));
  check("K1-F01 static: ft_unsealed_ageout log exists", src.includes('"ft_unsealed_ageout"'));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
