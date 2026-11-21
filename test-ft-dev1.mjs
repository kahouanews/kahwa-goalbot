// test-ft-dev1.mjs — developed FT template, dev-1 (2026-11-21, owner approved 00:28 CET).
// FT cards use the new base kahwa_ft_dev1 (baked navy comp band) + 44px comp name
// centred on the band (y centre 225). All other card types keep the old base
// and the old 21px comp geometry. Run: node test-ft-dev1.mjs
import { cardUrl } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name, "->", got); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const has = (name, url, sub) => check(name, url.includes(sub), true);
const lacks = (name, url, sub) => check(name, url.includes(sub), false);

// Extract the comp-layer (gold FFD400, north gravity) size + y from a card URL.
const compLayer = (url) => {
  const m = url.match(/l_text:Cairo@google_(\d+)_700:[^,]+,co_rgb:FFD400\/fl_layer_apply,g_north,x_(-?\d+),y_(-?\d+)/);
  return m ? { size: +m[1], x: +m[2], y: +m[3] } : null;
};

const FT = { lg: "كأس العالم لكرة القدم للمبتورين", home: "مصر", away: "غانا", hs: 0, as: 2 };
const ft = cardUrl("ft", FT);
console.log("FT url:", ft);
has("FT base is kahwa_ft_dev1", ft, "/q_87/kahwa_ft_dev1.jpg");
lacks("FT base is NOT the old kahwa_ft", ft, "/q_87/kahwa_ft.jpg");
const cl = compLayer(ft);
check("FT comp size in [30,44]", cl?.size >= 30 && cl?.size <= 44, true);
check("FT comp size > old 21px line", cl?.size > 21, true);
check("FT comp x 0 (centred)", cl?.x, 0);
check("FT comp y = 225 - size/2", cl?.y, 225 - Math.round(cl.size / 2));

// Long competition name: size shrinks (min 30) but stays on the band, base unchanged.
const LONG_LG = "دوري أبطال أوروبا لكرة القدم للموسم الحالي والتصفيات النهائية الكبرى";
const ftLong = cardUrl("ft", { ...FT, lg: LONG_LG });
const clLong = compLayer(ftLong);
check("long comp size in [30,44]", clLong?.size >= 30 && clLong?.size <= 44, true);
check("long comp y = 225 - size/2", clLong?.y, 225 - Math.round(clLong.size / 2));
has("long comp base still dev1", ftLong, "/q_87/kahwa_ft_dev1.jpg");

// FT with crests + scorers: base and comp geometry unchanged.
const ftFull = cardUrl("ft", { ...FT, hcr: { u: "https://images.fotmob.com/image_resources/logo/teamlogo/45655.png", flag: false }, acr: { u: "https://images.fotmob.com/image_resources/logo/teamlogo/316409.png", flag: false }, hsc: "مبارك 23'\nمبارك 67'", asc: "سليم 54'" });
has("FT+crests+scorers base dev1", ftFull, "/q_87/kahwa_ft_dev1.jpg");
const clFull = compLayer(ftFull);
check("FT+crests+scorers comp size in [30,44]", clFull?.size >= 30 && clFull?.size <= 44, true);
check("FT+crests+scorers comp y = 225 - size/2", clFull?.y, 225 - Math.round(clFull.size / 2));

// FT with no competition: no comp layer, base still dev1.
const ftNoLg = cardUrl("ft", { home: "مصر", away: "غانا", hs: 0, as: 2 });
has("FT no-lg base dev1", ftNoLg, "/q_87/kahwa_ft_dev1.jpg");
check("FT no-lg has no gold comp layer", compLayer(ftNoLg), null);

// Other types: old base + old comp geometry (520 budget, 34px, x 80, y 48).
const goal = cardUrl("goal", FT);
has("goal base kahwa_goal", goal, "/q_87/kahwa_goal.jpg");
lacks("goal base NOT dev1", goal, "kahwa_ft_dev1");
const clGoal = compLayer(goal);
check("goal comp size in [20,34] (csz shrinks to fit 520)", clGoal?.size >= 20 && clGoal?.size <= 34, true);
check("goal comp x 80", clGoal?.x, 80);
check("goal comp y 48", clGoal?.y, 48);

const ko = cardUrl("ko", FT);
has("ko base kahwa_ko", ko, "/q_87/kahwa_ko.jpg");
const clKo = compLayer(ko);
check("ko comp size in [20,34]", clKo?.size >= 20 && clKo?.size <= 34, true);
check("ko comp y 48", clKo?.y, 48);

const ht = cardUrl("ht", FT);
has("ht base kahwa_br/kahwa_ht", ht, "/q_87/kahwa_br/kahwa_ht.jpg");
const clHt = compLayer(ht);
check("ht comp size in [20,34]", clHt?.size >= 20 && clHt?.size <= 34, true);

const red = cardUrl("red", { ...FT, lg: "الدوري الإسباني" });
has("red base kahwa_br/kahwa_red", red, "/q_87/kahwa_br/kahwa_red.jpg");
const clRed = compLayer(red);
check("red comp y 160 (below pill)", clRed?.y, 160);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
