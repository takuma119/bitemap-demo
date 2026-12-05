/* BiteMap v5 prototype kit: data, icons, creature/food helpers, the phone engine and shared components. */
(() => {
"use strict";
const V5 = window.V5 = { screens: {}, order: [], man: null, dark: false, stack: [], cur: null, onNav: null };

V5.SECTIONS = [["system", "系統", "System"], ["map", "地圖", "Map"], ["meals", "約飯", "Meals"], ["people", "人", "People"], ["me", "我的", "Mine"], ["start", "開始", "Onboarding"]];
V5.screen = (id, def) => { V5.screens[id] = Object.assign({ id, tab: null, changes: [] }, def); V5.order.push(id); };

/* ------------------------------------------------------------------ data */
V5.ME = { name: "小晴", handle: "xiaoqing", school: "中原大學", sp: "pig", lv: 12, title: "巷口常客", xp: 820, xpMax: 1050, bites: 1250, today: 40 };
V5.PEOPLE = {
  azhe: { name: "阿哲", sp: "taro", title: "宵夜魂", ate: 5 },
  mei: { name: "小美", sp: "pudding", title: "早餐控", ate: 3 },
  mia: { name: "Mia", sp: "corn", title: "覓食新手", ate: 1 },
  egg: { name: "害羞的蛋餅", sp: "bun", title: "巷口常客", anon: true },
  boba: { name: "想睡的珍奶", sp: "pudding", title: "夜市常客", anon: true },
  tomato: { name: "剛下課的番茄", sp: "tomato", anon: true }
};
V5.PLACES = {
  ramen: { name: "拉麵職人", cat: "ramen", cuisine: "拉麵", price: "$150–250", walk: 4, until: "21:00", re: 86, n: 52, g: "4.5", gn: "812", addr: "實踐路 21 號" },
  bento: { name: "阿嬤便當", cat: "bento", cuisine: "便當", price: "$90–140", walk: 6, until: "19:30", re: 91, n: 38, g: "4.4", gn: "530", addr: "中北路 52 號" },
  beef: { name: "實踐路牛肉麵", cat: "noodles", cuisine: "麵食", price: "$120–200", walk: 8, until: "20:30", re: 78, n: 64, g: "4.2", gn: "1.9k", addr: "實踐路 88 號" },
  curry: { name: "巷口咖哩", cat: "curry", cuisine: "咖哩", price: "$130–180", walk: 5, until: "20:00", re: 73, n: 29, g: "4.1", gn: "1.2k", addr: "中北路 18 巷", why: "香料味重，加飯免費" },
  egg: { name: "早安蛋餅屋", cat: "breakfast", cuisine: "早餐", price: "$40–90", walk: 3, until: "13:30", re: 84, n: 96, g: "4.3", gn: "640", addr: "校門口旁" },
  douhua: { name: "夜市豆花", cat: "dessert", cuisine: "甜點", price: "$50–80", walk: 7, until: "24:00", re: 88, n: 41, g: "4.6", gn: "980", addr: "中原夜市 B12" },
  boba: { name: "珍奶研究所", cat: "drink", cuisine: "飲料", price: "$45–75", walk: 5, until: "22:00", re: 81, n: 47, g: "4.3", gn: "720" }
};
V5.placeByName = n => Object.values(V5.PLACES).find(p => p.name === n);
V5.CATS = [["breakfast", "早餐"], ["bento", "便當"], ["noodles", "麵食"], ["snack", "小吃"], ["dessert", "甜點"], ["ramen", "拉麵"], ["curry", "咖哩"], ["coffee", "咖啡"], ["drink", "飲料"]];
V5.CAT_COLOR = { ramen: "#F08A6C", bento: "#7DB8A0", noodles: "#E3A857", curry: "#E7B44C", breakfast: "#F3C870", dessert: "#E7A2A2", snack: "#B59BD8", coffee: "#B08867", drink: "#C99A6B" };
/* food tints: the CSS var for each cuisine (tiles, today's picks) */
V5.CAT_T = { ramen: "ramen", noodles: "noodles", bento: "bento", curry: "curry", breakfast: "breakfast", dessert: "dessert", drink: "drink", coffee: "coffee", snack: "snack", moon: "moon" };
V5.catVar = c => `var(--t-${V5.CAT_T[c] || "ramen"})`;
/* demo clock: 設定 → 計時加快 ×16, so the 3-minute stay takes 11.25 s here */
V5.SPEED = 16; V5.STAY_MS = 180000 / V5.SPEED;
V5.stayStart = null;
V5.stayLeft = () => (V5.stayStart === null ? V5.STAY_MS : Math.max(0, V5.STAY_MS - (Date.now() - V5.stayStart)));
V5.SAY = ["想吃拉麵…", "有人要一起吃宵夜嗎", "今天好熱，想吃豆花", "排隊中…", "這家咖哩好香", "下課了！", "想找人分食", "第一次來這條街", "便當還有嗎", "吃飽了，好想睡"];

/* ------------------------------------------------------------------ icons */
const P = {
  map: '<path d="M3 6.5l6-3 6 3 6-3v14l-6 3-6-3-6 3z"/><path d="M9 3.5v14M15 6.5v14"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18.2 14.4A6.5 6.5 0 0 1 21.5 20"/>',
  trophy: '<path d="M8 21h8M12 16.5V21M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4.5a3 3 0 0 0 3 4.2M17 6h2.5a3 3 0 0 1-3 4.2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  dots: '<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  walk: '<circle cx="13.5" cy="4.5" r="1.8"/><path d="M10 21l2.2-6.2L10 12l1.2-4.2 4 3 2.8.8M9.2 12.5L7 15.5M12.2 14.8L15 21"/>',
  turn: '<path d="M7 20v-6a4 4 0 0 1 4-4h8"/><path d="M15 6l4 4-4 4"/>',
  msg: '<path d="M4 5h16v11H9.5L4 20z"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="15" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  bowl: '<path d="M3 11.5h18a9 9 0 0 1-18 0z"/><path d="M8.5 8c-.8-1.3.8-2 0-3.5M12.5 8c-.8-1.3.8-2 0-3.5M16.5 8c-.8-1.3.8-2 0-3.5"/>',
  bookmark: '<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>',
  cap: '<path d="M2 9.5l10-5 10 5-10 5z"/><path d="M6 11.5v4.5c3.3 2.2 8.7 2.2 12 0v-4.5M21 10v5"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  gift: '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v8.5h14V12M12 8v12.5M12 8c-2-4-6.5-3-5 0M12 8c2-4 6.5-3 5 0"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z"/>',
  camera: '<path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  hanger: '<path d="M12 7.5a2 2 0 1 1 2-2c0 1.2-2 1.6-2 3.2L3 15.5c-.9.7-.4 2 .7 2h16.6c1.1 0 1.6-1.3.7-2L12 8.7"/>',
  stamp: '<path d="M9 4h6v5l2 3H7l2-3zM5 15h14v3H5zM4 21h16"/>',
  phoneCall: '<path d="M6 3.5l3 .5 1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5.5 3c0 1.1-1 2-2 2C10 20 4 14 4 5.5c0-1 .9-2 2-2z"/>',
  ghost: '<path d="M5 20V10a7 7 0 0 1 14 0v10l-2.3-1.6L14.3 20 12 18.4 9.7 20l-2.4-1.6z"/><circle cx="9.5" cy="10.5" r="1" fill="currentColor"/><circle cx="14.5" cy="10.5" r="1" fill="currentColor"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  edit: '<path d="M4 20h4l11-11-4-4L4 16z"/>',
  sticker: '<path d="M20 12a8 8 0 1 1-8-8h8z"/><path d="M9 10h.01M15 10h.01M9 14.5a4 4 0 0 0 6 0"/>',
  cash: '<rect x="3" y="6.5" width="18" height="11" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5v.01M17.5 14.5v.01"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7c1.9 0 3.5-.6 4.9-1.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  logout: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>'
};
V5.HAND = `<svg viewBox="0 0 24 24" aria-hidden="true" style="width:100%;height:100%"><path d="M9 11.5V5.2a1.6 1.6 0 0 1 3.2 0V10.5M12.2 10.2V3.9a1.6 1.6 0 0 1 3.2 0v6.4M15.4 10.4V5.8a1.6 1.6 0 0 1 3.2 0v7.6c0 4.4-2.7 7.8-6.9 7.8-2.5 0-4.2-1-5.6-3.1L3.6 13.4c-.8-1.3.9-2.8 2.1-1.8L9 14.2" fill="#fff" stroke="#1C2A2F" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
V5.ic = (n, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ""}</svg>`;
const ic = V5.ic;

/* ------------------------------------------------------- assets (manifest) */
const BASE_COL = { pig: "#F06A50", taro: "#9C82D2", corn: "#F2C84B", tomato: "#E4553F", bun: "#F4EEE4", pudding: "#F2B04C" };
const blobCache = {};
function blobSvg(sp, colour) {
  const k = sp + colour;
  if (blobCache[k]) return blobCache[k];
  const c = colour && colour.startsWith("#") ? colour : (BASE_COL[sp] || "#F06A50");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><ellipse cx="50" cy="93" rx="26" ry="5" fill="rgba(0,0,0,.12)"/><path d="M50 22c-20 0-30 16-30 36 0 20 13 32 30 32s30-12 30-32c0-20-10-36-30-36z" fill="${c}"/><path d="M50 8c4 6-3 8 0 14" stroke="#B9B2A6" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="40" cy="55" r="4" fill="#2A2420"/><circle cx="60" cy="55" r="4" fill="#2A2420"/><path d="M45 64q5 4 10 0" stroke="#2A2420" stroke-width="2.5" fill="none" stroke-linecap="round"/><circle cx="34" cy="62" r="4" fill="#fff" opacity=".35"/><circle cx="66" cy="62" r="4" fill="#fff" opacity=".35"/></svg>`;
  return (blobCache[k] = "data:image/svg+xml," + encodeURIComponent(svg));
}
V5.crSrc = (sp = "pig", o = {}) => {
  const m = V5.man && V5.man.creatures;
  if (!m || !m.files) return blobSvg(sp, o.colour);
  const colour = o.colour || "base", state = o.state || "idle";
  const F = m.files;
  const DEF = ["base", "orig"];
  const sameCol = (a, b) => (a || "base") === (b || "base") || (DEF.includes(a || "base") && DEF.includes(b || "base"));
  const match = f => f.species === sp && sameCol(f.colour, colour) && (f.state || "idle") === state && (o.hat ? f.hat === o.hat : !f.hat) && (o.acc ? f.acc === o.acc : !f.acc) && !f.steam;
  let f = F.find(match)
    || F.find(x => x.species === sp && sameCol(x.colour, colour) && (x.state || "idle") === "idle" && !x.hat && !x.acc && !x.steam)
    || F.find(x => x.species === sp && sameCol(x.colour, "base") && (x.state || "idle") === state && !x.hat && !x.acc && !x.steam)
    || F.find(x => x.species === sp && !x.hat && !x.acc && !x.steam);
  return f ? "assets/" + f.file : blobSvg(sp, o.colour);
};
V5.cr = (sp, o = {}) => `<img class="cr ${o.cls || ""}" src="${V5.crSrc(sp, o)}" alt="${o.alt || ""}" draggable="false"${o.size ? ` style="width:${o.size}px"` : ""}${o.style ? ` style="${o.style}"` : ""}>`;
V5.species = () => (V5.man && V5.man.creatures && V5.man.creatures.species) || [["pig", "小火豬"], ["taro", "芋頭"], ["corn", "玉米"], ["tomato", "番茄"], ["bun", "包子"], ["pudding", "布丁"]].map(([id, zh]) => ({ id, zh }));
V5.spName = id => (V5.species().find(s => s.id === id) || {}).zh || id;
const ICON_ALIAS = { noodles: ["noodles", "beef", "beef-noodles", "noodle"], snack: ["snack", "skewer", "night-snack"], drink: ["drink", "boba", "tea", "milktea"], breakfast: ["breakfast", "egg", "danbing"], dessert: ["dessert", "douhua", "sweet"], ramen: ["ramen", "noodles"], bento: ["bento"], curry: ["curry", "japanese"], coffee: ["coffee"], moon: ["latenight"] };
V5.catId = c => {
  if (!c) return "ramen";
  const L = V5.man && V5.man.icons;
  if (L) { if (L.find(x => x.id === c) || ICON_ALIAS[c]) return c; const z = L.find(x => x.zh === c); if (z) return z.id; }
  const zh = { "拉麵": "ramen", "便當": "bento", "麵食": "noodles", "甜點": "dessert", "早餐": "breakfast", "日式": "curry", "咖哩": "curry", "飲料": "drink", "小吃": "snack", "咖啡": "coffee" };
  return zh[c] || c;
};
V5.foodSrc = id => {
  const L = V5.man && V5.man.icons;
  if (L) {
    const names = ICON_ALIAS[id] || [id];
    for (const n of names) { const f = L.find(x => x.id === n); if (f) return "assets/" + f.file; }
    const z = L.find(x => x.zh === id); if (z) return "assets/" + z.file;
  }
  const c = V5.CAT_COLOR[id] || "#E7B44C";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M6 22h36a18 18 0 0 1-36 0z" fill="${c}"/><path d="M6 22h36" stroke="#fff" stroke-width="2" opacity=".6"/><path d="M17 15c-2-3 2-4 0-7M24 15c-2-3 2-4 0-7M31 15c-2-3 2-4 0-7" stroke="#C9BFB0" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
};
V5.food = (id, size) => `<img class="fi" src="${V5.foodSrc(id)}" alt="" draggable="false"${size ? ` style="width:${size}px;height:${size}px"` : ""}>`;
const FALLBACK_ANCHORS = {
  "town-day": { stalls: [{ name: "巷口咖哩", cat: "curry", x: 122, y: 206 }, { name: "早安蛋餅屋", cat: "breakfast", x: 282, y: 206 }, { name: "拉麵職人", cat: "ramen", x: 196, y: 352 }, { name: "阿嬤便當", cat: "bento", x: 102, y: 392 }, { name: "實踐路牛肉麵", cat: "noodles", x: 300, y: 520 }],
    player: { x: 197, y: 430 }, friend: { x: 352, y: 440 },
    spots: [{ x: 70, y: 300 }, { x: 160, y: 250 }, { x: 250, y: 470 }, { x: 330, y: 300 }, { x: 120, y: 520 }, { x: 230, y: 580 }, { x: 300, y: 610 }, { x: 60, y: 460 }, { x: 180, y: 520 }, { x: 345, y: 520 }, { x: 260, y: 300 }, { x: 95, y: 600 }, { x: 205, y: 640 }, { x: 330, y: 650 }] },
  night: { stalls: [{ name: "夜市豆花", cat: "dessert", x: 140, y: 330 }, { name: "實踐路牛肉麵", cat: "noodles", x: 280, y: 280 }], player: { x: 197, y: 450 }, spots: [] },
  street: { stall: { name: "拉麵職人", x: 205, y: 440 }, player: { x: 207, y: 590 } },
  arrive: { stall: { name: "拉麵職人", x: 280, y: 360 }, player: { x: 200, y: 600 } },
  nav: { route: [[205, 700], [208, 640], [212, 590], [218, 540], [224, 500], [230, 470], [234, 440], [236, 420]], dest: { name: "拉麵職人", x: 236, y: 360 }, player: { x: 206, y: 720 } },
  away: { campus: { x: 197, y: 430 }, player: { x: 197, y: 420 } }
};
V5.anchors = view => {
  const b = V5.man && V5.man.bg && V5.man.bg[view];
  const a = b && b.anchors;
  const out = Object.assign({}, FALLBACK_ANCHORS[view] || {}, a || {});
  if (out.stalls) out.stalls = out.stalls.filter(s => V5.placeByName(s.name));
  return out;
};
/* scenes captured clean (no UI) from the v2/v3 prototypes you pointed to */
const BGX = new Set(["street2", "nav2", "arrive3", "away3", "night3"]);
V5.bgSrc = view => {
  if (BGX.has(view)) return `assets/bg/${view}-${V5.dark ? "dark" : "light"}.jpg`;
  const b = V5.man && V5.man.bg && V5.man.bg[view];
  if (!b) return "";
  return "assets/" + (V5.dark ? b.dark : b.light);
};
V5.pos = (p, dx = 0, dy = 0) => `left:${((p.x + dx) / 394 * 100).toFixed(2)}%;top:${((p.y + dy) / 853 * 100).toFixed(2)}%`;

/* ------------------------------------------------------- components */
const esc = V5.esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
V5.page = o => `<div class="pg${o.tab ? " has-tab" : ""}">` +
  (o.header === false ? "" : `<header class="hd">${o.back === false ? "<span></span>" : `<button class="rb" data-back aria-label="返回">${ic("back")}</button>`}` +
  `${o.center || `<div class="hd-t">${o.title || ""}</div>`}${o.right ? o.right : "<span></span>"}</header>`) +
  `<div class="pg-sc"${o.scId ? ` id="${o.scId}"` : ""}>${o.body}</div>${o.foot ? `<div class="pg-foot">${o.foot}</div>` : ""}</div>`;
V5.rb = (icon, attrs = "") => `<button class="rb" ${attrs}>${ic(icon)}</button>`;
V5.face = (sp, o = {}) => `<span class="face"${o.bg ? ` style="background:${o.bg}"` : ""}>${V5.cr(sp, o)}</span>`;
V5.lbl = (s, o = {}) => `<div class="mk" style="${V5.pos(s)}" ${o.go ? `data-go="${o.go}"` : ""}><span class="lbl${o.sel ? " sel" : ""}">${V5.food((V5.placeByName(s.name) || {}).cat || V5.catId(s.cat))}${esc(s.name)}${o.closed ? "" : '<i class="dot"></i>'}</span></div>`;
V5.pal = (sp, p, o = {}) => `<div class="pal ${o.cls || ""}" style="${V5.pos(p)};width:${o.size || 56}px"${o.id ? ` data-pal="${o.id}"` : ""}>${V5.cr(sp, o)}</div>`;
V5.mapLayer = (view, inner = "", o = {}) => {
  const src = V5.bgSrc(view);
  return `<div class="map${o.dim ? " map-dim" : ""}">${src ? `<img class="map-bg" src="${src}" alt="" draggable="false">` : ""}${inner}</div>`;
};
/* place tile tinted by its cuisine */
V5.tf = (cat, size = 32, o = {}) => `<span class="tile${o.cls ? " " + o.cls : ""}" style="--cat:${V5.catVar(cat)}${o.style ? ";" + o.style : ""}">${V5.food(cat, size)}</span>`;
/* centred titles: a trailing ！/？ is optically pulled back (see .bang) */
/* A trailing full-width ！/？ sits in the middle of its em box in TC fonts, so a centred title looks
   pushed left. Shift the whole title right by half the empty space (.21em). Visual only, so the line
   still measures and wraps as normal (a negative margin made short titles wrap). */
V5.bang = s => /[！？]$/.test(String(s)) ? `<span class="bang">${s}</span>` : String(s);
V5.waitDots = `<span class="wait-dots" aria-hidden="true"><i></i><i></i><i></i></span>`;
V5.coin = (l) => `<i class="coin${l ? " l" : ""}"></i>`;
V5.mePill = () => `<button class="me-pill" data-go="me"><span class="av">${V5.cr(V5.ME.sp)}</span><span class="nm"><b>${V5.ME.name}</b><small><span class="lv">Lv.${V5.ME.lv}</span>·${V5.coin()}${V5.ME.bites.toLocaleString()}</small></span></button>`;
V5.sheetSearch = (o = {}) => `<div class="srow"><button class="search" data-go="map-search">${ic("search")}<span>想吃什麼？搜尋店名、料理、地點</span></button><button class="dice-btn" data-go="map-dice" aria-label="今天吃什麼">${ic("dice", "ic-l")}</button></div>` +
  `<div class="chips scroll">${[["open", "營業中"], ...V5.CATS.slice(0, 5)].map(([k, z], i) => `<button class="chip${i === 0 ? " open on" : ""}" data-chip>${V5.food(k)}${z}</button>`).join("")}</div>`;

/* wheel picker: cols = [{items:[label…], sel, w}] */
V5.wheel = (id, cols, sep) => `<div class="wheel" id="${id}">` + cols.map((c, ci) =>
  (ci && sep && sep[ci - 1] ? `<span class="wh-sep">${sep[ci - 1]}</span>` : "") +
  `<div class="wh-col" data-col="${ci}" style="width:${c.w || 70}px"><div class="wh-pad"></div>${c.items.map((t, i) => `<div class="wh-it${i === c.sel ? " on" : ""}" data-i="${i}">${t}</div>`).join("")}<div class="wh-pad"></div></div>`).join("") + `</div>`;
V5.mountWheel = (root, id, cols, onChange, ctx) => {
  const w = root.querySelector("#" + id);
  if (!w) return;
  const vals = cols.map(c => c.sel);
  w.querySelectorAll(".wh-col").forEach(col => {
    const ci = +col.dataset.col, items = [...col.querySelectorAll(".wh-it")];
    col.scrollTop = vals[ci] * 36;
    let t = null;
    const mark = () => {
      const i = Math.max(0, Math.min(items.length - 1, Math.round(col.scrollTop / 36)));
      if (i === vals[ci]) return;
      items.forEach((el, k) => el.classList.toggle("on", k === i));
      vals[ci] = i; onChange && onChange(vals.slice());
    };
    col.addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(mark, 70); }, { passive: true });
    col.addEventListener("click", e => { const it = e.target.closest(".wh-it"); if (it) col.scrollTo({ top: +it.dataset.i * 36, behavior: "smooth" }); });
    ctx && ctx.on(() => clearTimeout(t));
  });
};

/* ------------------------------------------------------- phone engine */
const STATUS = `<div class="ph-status"><span>12:08</span><span class="sb-r">` +
  `<svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>` +
  `<svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M1.5 4.2a9.5 9.5 0 0 1 13 0M4 7a6 6 0 0 1 8 0"/><circle cx="8" cy="10" r="1.2" fill="currentColor" stroke="none"/></svg>` +
  `<svg width="27" height="13" viewBox="0 0 27 13" fill="none"><rect x=".75" y=".75" width="22.5" height="11.5" rx="3.5" stroke="currentColor" opacity=".45"/><rect x="2.5" y="2.5" width="17" height="8" rx="2" fill="currentColor"/><path d="M25 4.5v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".45"/></svg></span></div>`;
const TABS = [["map", "地圖", "map", "map-home"], ["meals", "約飯", "users", "meals-home"], ["rank", "排行榜", "trophy", "rank"], ["me", "我的", "user", "me"]];
const tabBar = cur => `<nav class="ph-tabs">${TABS.map(([k, zh, icon, go]) => `<button class="${k === cur ? "on" : ""}" data-go="${go}" data-tab>${ic(icon)}${zh}${k === "meals" ? '<span class="bdg">2</span>' : ""}</button>`).join("")}</nav>`;

let phone = null, cleanups = [];
const ctx = {
  on: fn => cleanups.push(fn),
  timer: (fn, ms) => { const t = setTimeout(fn, ms); cleanups.push(() => clearTimeout(t)); return t; },
  every: (fn, ms) => { const t = setInterval(fn, ms); cleanups.push(() => clearInterval(t)); return t; },
  state: {}
};
V5.ctx = ctx;
V5.bodyOf = (id, opts) => { const s = V5.screens[id]; return s ? s.body(ctx, opts || {}) : ""; };
V5.render = (id, opts = {}) => {
  const s = V5.screens[id];
  if (!s || !phone) return;
  cleanups.forEach(f => { try { f(); } catch (e) { /* ignore */ } }); cleanups = [];
  ctx.state = opts.keep ? ctx.state : {};
  phone.classList.toggle("dark", !!(s.dark || V5.dark));
  const base = s.base ? `<div class="ph-base" inert>${V5.bodyOf(s.base, { asBase: true })}${V5.screens[s.base].tab ? tabBar(V5.screens[s.base].tab) : ""}</div><div class="scrim"${s.scrimBack ? " data-back" : ""}></div>` : "";
  phone.innerHTML = STATUS + `<div class="ph-view" data-screen="${id}">${base}${s.body(ctx, opts)}</div>` + (s.tab && !s.base ? tabBar(s.tab) : "") + `<div class="ph-home"></div>`;
  if (s.mount) { try { s.mount(phone.querySelector(".ph-view"), ctx, opts); } catch (e) { console.error(e); } }
};
V5.go = (id, opts = {}) => {
  if (!V5.screens[id]) return;
  if (!opts.replace && V5.cur && V5.cur !== id) V5.stack.push(V5.cur);
  if (V5.stack.length > 30) V5.stack.shift();
  V5.cur = id;
  V5.render(id, opts);
  if (V5.onNav && !opts.silent) V5.onNav(id);
};
V5.back = () => {
  const s = V5.screens[V5.cur];
  const prev = V5.stack.pop() || (s && s.backTo) || "map-home";
  V5.cur = prev; V5.render(prev);
  if (V5.onNav) V5.onNav(prev);
};
V5.rerender = () => { if (V5.cur) V5.render(V5.cur, { keep: true }); };
V5.mountPhone = el => {
  phone = el;
  el.addEventListener("click", e => {
    if (el.closest("[data-pinmode='on']")) return;
    const t = e.target;
    const g = t.closest("[data-go]");
    if (g && el.contains(g)) { e.preventDefault(); V5.go(g.dataset.go); return; }
    if (t.closest("[data-back]")) { e.preventDefault(); V5.back(); return; }
    const chip = t.closest("[data-chip]");
    if (chip) { const one = chip.closest("[data-one]"); if (one) one.querySelectorAll("[data-chip]").forEach(c => c.classList.toggle("on", c === chip)); else chip.classList.toggle("on"); }
    const seg = t.closest(".seg button");
    if (seg && !seg.dataset.go && !seg.dataset.tabk) seg.parentElement.querySelectorAll("button").forEach(b => b.classList.toggle("on", b === seg));
    const tog = t.closest(".tog"); if (tog) tog.classList.toggle("on");
  });
};
V5.loadManifest = async () => {
  try { const r = await fetch("assets/manifest.json", { cache: "no-store" }); if (r.ok) V5.man = await r.json(); } catch (e) { V5.man = null; }
};
})();
