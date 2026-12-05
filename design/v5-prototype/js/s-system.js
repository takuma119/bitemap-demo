/* v5 system screen: the colour system, shown with the real components that use each colour. */
(() => {
"use strict";
const V5 = window.V5, { ic, cr, food, esc } = V5;

const COLOURS = [
  { k: "coral", zh: "番茄紅", m: "現在一起吃", use: "每頁唯一的主要按鈕、想約飯的人、滑選中的飯局、印章墨水、未讀",
    demo: () => `<button class="b coral sm">揪起來</button><span class="tag coral">3 人想約飯</span><span class="tag coral">滑選中</span><span class="bdg flat">2</span>` },
  { k: "leaf", zh: "葉綠", m: "可以了", use: "營業中、已決定、到了 ✓、開關、你在地圖上的位置、現在的分頁",
    demo: () => `<span style="display:inline-flex;align-items:center;gap:5px;font-size:13.5px"><i class="dot"></i><span class="open-t">營業中</span></span><span class="tag leaf">${ic("check", "ic-s")}已決定</span><span class="tag leaf">阿哲 已到</span><span class="tog on" aria-hidden="true"></span>` },
  { k: "butter", zh: "奶油黃", m: "獎勵", use: "Bites、等級、解鎖、成局",
    demo: () => `<span style="display:inline-flex;align-items:center;gap:5px;font:400 20px/1 var(--f-disp)">${V5.coin(1)}1,250</span><span class="tag butter">+30 Bites</span><span class="tag butter">Lv.12</span><span class="tag butter">解鎖 拉麵帽</span>` },
  { k: "sky", zh: "天空藍", m: "隱私和提示", use: "誰看得到我、分享位置、小提示",
    demo: () => `<span class="pill sky" style="box-shadow:none;border:1px solid var(--c-line)">${ic("eye", "ic-s")}大概位置</span><span class="tip" style="padding:7px 10px">${ic("search", "ic-s")}注音也找得到</span>` },
  { k: "ink", zh: "墨色", m: "你選的、正在走的", use: "選中的選項、出發、導航卡、次要按鈕",
    demo: () => `<span class="chip sm on">都可以</span><span class="chip sm">$100 內</span><button class="b ink sm">出發</button>` }
];
const FOODS = [["ramen", "拉麵"], ["noodles", "麵食"], ["bento", "便當"], ["curry", "咖哩"], ["breakfast", "早餐"], ["dessert", "甜點"], ["drink", "飲料"], ["coffee", "咖啡"], ["snack", "小吃"]];

V5.screen("colours", {
  sec: "system", zh: "色彩系統", en: "Colour system", from: "new", tab: null, key: 1,
  changes: [
    "New in v5, from your overall note: each colour now has one job, so a colour tells you what is happening.",
    "Tomato = eat together now (the one main button, people who want to eat, 滑選中, stamp ink, unread). Leaf = it's on (open, decided, arrived, toggles, the active tab). Butter = rewards (Bites, levels, unlocks, 成局). Sky = privacy and tips. Ink = what you picked and where you're walking.",
    "Picked chips and options are ink everywhere, as you asked on the meal page. Green no longer means 'selected', so it can mean 'open' and 'decided'.",
    "Every cuisine has its own tile tint, so lists of places stop looking alike.",
    "A meal card shows its state on the left edge: tomato while choosing, leaf once decided, butter after 成局.",
    "Cards get a hairline edge instead of leaning on shadow, so white cards no longer melt into the beige page or into each other.",
    "Dark mode uses v3's cool night colours everywhere (you picked them for the night map).",
    "Screens you marked ok keep their layout and copy; they only pick up these colours."
  ],
  body: () => V5.page({
    title: "色彩系統", back: false,
    body: `<p class="cs-lead">每個顏色只做一件事。<br>看到顏色，就知道發生什麼事。</p>` +
      COLOURS.map(c => `<div class="card cs-c"><div class="cs-h"><span class="cs-sw" style="--m:var(--c-${c.k});--s:var(--c-${c.k}-soft, var(--c-inset))"></span><span class="cs-t"><b>${c.zh}</b><span style="color:var(--c-${c.k === "ink" ? "ink" : c.k + "-text"})">${c.m}</span></span></div>` +
        `<small class="muted cs-use">${c.use}</small><div class="cs-demo">${c.demo()}</div></div>`).join("") +
      `<div class="card cs-c"><div class="cs-h"><span class="cs-sw cs-sw-food"></span><span class="cs-t"><b>料理色</b><span class="muted">一眼看出是什麼店</span></span></div>` +
      `<div class="cs-foods">${FOODS.map(([k, z]) => `<span class="cs-food">${V5.tf(k, 30, { cls: "m" })}<small>${z}</small></span>`).join("")}</div></div>` +
      `<div class="card cs-c"><div class="cs-h"><span class="cs-t" style="margin-left:2px"><b>飯局狀態</b><span class="muted">看卡片左邊的顏色</span></span></div>` +
      `<div class="cs-states">${[["st-choose", "coral", "滑選中", "大家在滑"], ["st-decided", "leaf", "已決定", "拉麵職人 12:30"], ["st-done", "butter", "成局", "5 人都到了"]].map(([st, t, a, b], i) => `<div class="card flat st ${st} cs-st"><span class="tag ${t}">${a}</span><small class="muted">${b}</small></div>${i < 2 ? `<span class="faint cs-arrow">${ic("chev", "ic-s")}</span>` : ""}`).join("")}</div></div>` +
      `<div class="card cs-c"><div class="cs-h"><span class="cs-t" style="margin-left:2px"><b>版面</b><span class="muted">米色頁面、白卡片、細邊線</span></span></div>` +
      `<div class="cs-page"><div class="cs-mini"><span class="tile m" style="--cat:${V5.catVar("ramen")}">${food("ramen", 24)}</span><span><b>拉麵職人</b><small class="muted">步行 4 分</small></span></div><div class="cs-mini"><span class="tile m" style="--cat:${V5.catVar("curry")}">${food("curry", 24)}</span><span><b>巷口咖哩</b><small class="muted">步行 5 分</small></span></div></div>` +
      `<small class="muted cs-use">卡片靠一條細邊線分開，不靠陰影。卡片裡最多再放一層。</small></div>`
  })
});
})();
