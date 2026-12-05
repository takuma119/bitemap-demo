/* v5 map screens: home, nearby list, place, dice, search, street, walking, arrival, stamp, night, away. */
(() => {
"use strict";
const { ic, cr, food, pos, esc, mapLayer, lbl, pal, mePill, sheetSearch, coin, face, page, tf, bang } = window.V5;
const V5 = window.V5, P = V5.PLACES, ME = V5.ME;
const sheetH = 141;

function townChrome(o = {}) {
  const a = V5.anchors("town-day");
  const stalls = a.stalls || [];
  const ramen = stalls.find(s => s.name === "拉麵職人") || stalls[0];
  let h = stalls.filter(s => s !== ramen).map(s => lbl(s, { go: "map-place" })).join("");
  if (o.people !== false) {
    const kinds = [["bun", ""], ["pudding", ""], ["tomato", ""], ["corn", ""], ["taro", ""], ["bun", ""], ["pudding", ""]];
    const spots = (a.spots || []).filter(p => p.y > 190 && p.y < 853 - sheetH - 100).slice(0, 7);
    h += spots.map((p, i) => `<div class="pal shadow" data-go="ghost-card" data-stranger="${i}" style="${pos(p)};width:40px;pointer-events:auto;cursor:pointer"><div class="bob" style="animation-delay:${(i * .37).toFixed(2)}s">${cr(kinds[i % kinds.length][0])}</div></div>`).join("");
    if (a.friend) h += pal("taro", a.friend, { size: 46, cls: "shadow" }) + `<span class="name-pill" style="${pos(a.friend, 0, 4)}">${ic("user", "ic-s")}阿哲</span>`;
  }
  if (ramen && o.bubble !== false) {
    h += `<div class="bubble" style="${pos(ramen, 0, -6)}" data-go="map-place"><b>拉麵職人</b><small>3 人想約飯 · 12:30</small>` +
      `<div class="faces">${face("bun")}${face("pudding")}${face("tomato")}</div><span class="tag">${ic("msg", "ic-s")}想約飯</span></div>`;
  }
  if (a.player) h += pal(ME.sp, a.player, { cls: "me", size: 60 });
  return h;
}
function mapTop(extra = "") {
  return `<div class="fl" style="top:58px;left:16px">${mePill()}</div>` +
    `<div class="fl" style="top:62px;right:16px"><button class="rb" aria-label="通知" style="position:relative">${ic("bell")}<span class="bdg" style="position:absolute;top:-4px;right:-4px;min-width:10px;height:10px;padding:0"></span></button></div>` + extra;
}
function strangersSay(root, ctx) {
  const els = [...root.querySelectorAll("[data-stranger]")];
  if (!els.length) return;
  const map = root.querySelector(".map");
  let last = -1, n = 0;
  const say = () => {
    if (document.hidden || root.querySelector(".say.show")) return;
    let i = Math.floor(Math.random() * els.length);
    if (i === last) i = (i + 1) % els.length;
    last = i;
    const el = els[i];
    const b = document.createElement("div");
    b.className = "say";
    b.textContent = V5.SAY[(n++ + i) % V5.SAY.length];
    b.style.left = el.style.left;
    b.style.top = `calc(${el.style.top} - 46px)`;
    map.appendChild(b);
    requestAnimationFrame(() => b.classList.add("show"));
    ctx.timer(() => { b.classList.remove("show"); ctx.timer(() => b.remove(), 300); }, 3200);
  };
  ctx.timer(say, 1400);
  ctx.every(say, 6500);
}

V5.screen("map-home", {
  sec: "map", zh: "地圖首頁", en: "Map home", from: "v2", tab: "map", key: 1,
  changes: [
    "Layout unchanged (you said ok).",
    "Colour now carries meaning here: 誰看得到我 is sky (privacy), 想約飯？ is tomato (eat together), the 營業中 filter stays leaf (open), your level reads in butter (rewards) and the locate button is leaf (your spot)."
  ],
  body: (ctx, o) => mapLayer("town-day", townChrome()) + mapTop(
    `<div class="fl" style="top:122px;left:16px;display:flex;gap:8px"><button class="pill" data-act="people">${ic("users", "ic-s")}附近 12 人</button><button class="pill sky" data-go="visibility">${ic("eye", "ic-s")}誰看得到我 · 大概位置</button></div>`) +
    `<div class="fl" style="bottom:${82 + sheetH + 12}px;left:16px"><button class="pill coral" data-go="intent">${ic("msg", "ic-s")}想約飯？</button></div>` +
    `<div class="fl" style="bottom:${82 + sheetH + 12}px;right:16px"><button class="rb" aria-label="回到我的位置" style="color:var(--c-leaf)">${ic("locate")}</button></div>` +
    `<div class="sheet"><button class="handle" data-go="map-half" aria-label="展開"></button>${sheetSearch()}</div>`,
  mount(root, ctx, o) {
    if (o.asBase) return;
    strangersSay(root, ctx);
    root.querySelector("[data-act=people]").addEventListener("click", e => {
      const b = e.currentTarget; b.classList.toggle("off");
      root.querySelectorAll("[data-stranger], .say").forEach(x => { x.style.display = b.classList.contains("off") ? "none" : ""; });
      b.style.opacity = b.classList.contains("off") ? .55 : 1;
    });
  }
});

V5.screen("map-half", {
  sec: "map", zh: "附近店家", en: "Nearby list", from: "v2", tab: "map",
  changes: [
    "今日精選 is v2's row of horizontal cards again: icon in a white circle, name and time at the bottom, tinted by cuisine. In v4 a layout bug squashed that row.",
    "The list now runs under the tab bar and scrolls, so the empty strip above the tabs is gone; two more places fill the sheet.",
    "Place tiles take their cuisine tint; open times stay leaf and the 想約飯 line stays tomato."
  ],
  body: () => {
    const picks = [["ramen", "12:30"], ["beef", "今天"], ["curry", "18:30"], ["douhua", "今晚"]];
    const list = ["ramen", "bento", "beef", "egg", "curry", "douhua"].map(k => {
      const p = P[k];
      const social = k === "ramen" ? "阿哲 上週來過 · 3 人想約飯 12:30" : k === "bento" ? "附近 2 人想約飯" : "";
      return `<button class="row" data-go="map-place">${tf(p.cat, 40, { cls: "l" })}<span class="tx"><b>${p.name}</b><small><i class="dot"></i> <span class="open-t">營業中</span> · 至 ${p.until} · 步行 ${p.walk} 分</small><small>${p.cuisine} · ${p.price} · 再訪 <b class="re">${p.re}%</b>（${p.n} 人）</small>${social ? `<small class="social">${ic("users", "ic-s")} ${social}</small>` : ""}</span>${ic("chev", "faint")}</button>`;
    }).join("");
    return mapLayer("town-day", townChrome({ bubble: false })) +
      `<div class="sheet half"><button class="handle" data-go="map-home" aria-label="收合"></button>` +
      `<div class="half-sc"><div class="sec-t" style="margin-top:0">今日精選<span>午餐 · 依再訪率</span></div>` +
      `<div class="picks">${picks.map(([k, t]) => `<button class="pick" data-go="map-place" style="--cat:${V5.catVar(P[k].cat)}"><span class="pk-ic">${food(P[k].cat, 22)}</span><b>${P[k].name}</b><small>${t} · 步行 ${P[k].walk} 分</small></button>`).join("")}</div>` +
      `<div class="rows flat">${list}</div></div></div>`;
  }
});

V5.screen("map-place", {
  sec: "map", zh: "店家卡片", en: "Place card", from: "v3", tab: "map", key: 1,
  changes: [
    "Margins evened out: everything in the sheet lines up on one 20 px edge (title, info, photos, buttons), the info lines are spaced evenly, and the buttons get more room above the tab bar.",
    "時間不對 is underlined so it reads as a link, as on v3."
  ],
  body: () => {
    const a = V5.anchors("town-day"), p = P.ramen;
    const st = (a.stalls || []).find(x => x.name === p.name) || { x: 196, y: 352, name: p.name, cat: "ramen" };
    const photo = (label, k, tint) => `<div class="pl-photo" style="background:linear-gradient(150deg,var(--c-inset) 30%,${tint})">${k}<span>${label}</span></div>`;
    return mapLayer("town-day", lbl(st, { sel: true }) + (a.player ? pal(ME.sp, a.player, { cls: "me", size: 60 }) : "")) + mapTop() +
      `<div class="sheet place"><div class="handle"></div>` +
      `<div class="pl-hd"><h2 class="big-t">${p.name}</h2><button class="rb" data-back aria-label="關閉">${ic("x")}</button></div>` +
      `<div class="pl-info"><span class="muted"><i class="dot"></i> <span class="open-t">營業中</span> · 到 ${p.until}</span>` +
      `<span class="muted pl-l"><span class="tag">${ic("walk", "ic-s")}步行 3 分</span>Google ★${p.g}（${p.gn}）· 朋友去過 2</span>` +
      `<span class="muted pl-l pl-sp"><span>${ic("clock", "ic-s")} 營業時間 · 3 天前確認</span><button class="link u" style="font-size:13.5px">時間不對</button></span>` +
      `<span class="social pl-l">${ic("users", "ic-s")} 阿哲 12 分前在這裡蓋章</span></div>` +
      `<div class="pl-ph">${photo("招牌", food("ramen", 40), "var(--t-ramen)")}${photo("店門口", `<span style="color:var(--c-coral-hi)">${ic("pin", "ic-l")}</span>`, "#F5D6C8")}${photo("走 3 分", `<span style="color:var(--c-leaf)">${ic("walk", "ic-l")}</span>`, "#D5EAD9")}</div>` +
      `<div class="pl-act"><button class="b ink" data-go="map-nav">出發</button><button class="b coral" data-go="meal-new">約飯</button><button class="b line" style="padding:0" aria-label="收藏">${ic("bookmark")}</button><button class="b line" style="padding:0" aria-label="分享">${ic("share")}</button></div></div>`;
  }
});

/* ---- dice: v2 roll, reworked result card ---- */
/* v2 roll (screens-map.js:401-416): a pulsing ring hops across six stalls every 183 ms (12 hops from 100 ms),
   lands on the pick, turns butter with three pops at 2560 ms, then the card rises. */
const DICE_ORDER = ["ramen", "curry", "bento", "beef", "douhua"];
V5.screen("map-dice", {
  sec: "map", zh: "今天吃什麼", en: "Dice pick", from: "v2", tab: "map",
  changes: ["The tile behind the food icon is a faint tint of its cuisine instead of solid beige.", "Roll, result card and buttons unchanged from v4."],
  body: (ctx) => {
    const k = DICE_ORDER[(ctx.state.roll || 0) % DICE_ORDER.length], p = P[k];
    const a = V5.anchors("town-day");
    return mapLayer("town-day", (a.stalls || []).map(s => lbl(s)).join("") + `<span class="spot" id="spot" hidden><i></i></span>` + (a.player ? pal(ME.sp, a.player, { cls: "me", size: 60 }) : "")) +
      `<div class="scrim" id="dice-scrim" hidden data-back></div>` +
      `<div class="modal bot dice-card" id="dice-card" hidden style="background:var(--c-bg)">` +
      `<div style="display:flex;align-items:center;gap:6px;color:var(--c-coral-text);font-weight:650;font-size:14px">${ic("dice", "ic-s")}就決定是這家！</div>` +
      `<h2 class="big-t" style="font-size:30px;margin-top:-6px">今天吃${p.cuisine}</h2>` +
      `<div class="card flat" style="flex-direction:row;align-items:center;gap:14px">${tf(p.cat, 44, { cls: "l", style: "--c-cat-mix:26%" })}<span style="display:flex;flex-direction:column;gap:3px;min-width:0"><b style="font-size:19px">${p.name}</b><small class="muted" style="font-size:13.5px">${p.cuisine} · ${p.price} · 再訪 ${p.re}%（${p.n} 人）</small><small style="font-size:13.5px"><i class="dot"></i> <span class="open-t">營業中</span><span class="muted"> · 至 ${p.until} · 步行 ${p.walk} 分</span></small></span></div>` +
      `<div class="b2"><button class="b ink" data-go="map-nav">出發</button><button class="b line" data-act="reroll">再抽一次</button></div><button class="b coral full" data-go="meal-new">揪人一起吃</button></div>`;
  },
  mount(root, ctx, o) {
    const spot = root.querySelector("#spot"), card = root.querySelector("#dice-card"), scrim = root.querySelector("#dice-scrim");
    const stalls = V5.anchors("town-day").stalls || [];
    const pick = P[DICE_ORDER[(ctx.state.roll || 0) % DICE_ORDER.length]].name;
    const win = stalls.find(s => s.name === pick) || stalls[0];
    if (!win) { card.hidden = false; scrim.hidden = false; return; }
    const cycle = stalls.filter(s => s !== win).slice(0, 5).concat([win]);
    const at = s => { spot.style.left = (s.x / 394 * 100) + "%"; spot.style.top = ((s.y + 16) / 853 * 100) + "%"; };
    const result = () => { at(win); spot.classList.add("win"); scrim.hidden = false; card.hidden = false; card.classList.add("rise"); };
    if (o.asBase || matchMedia("(prefers-reduced-motion: reduce)").matches) { spot.hidden = false; result(); return; }
    spot.hidden = false; at(cycle[0]);
    const step = 2200 / 12;
    for (let k = 0; k < 12; k++) ctx.timer(() => at(cycle[k % cycle.length]), 100 + k * step);
    ctx.timer(result, 100 + 12 * step + 260);
    root.querySelector("[data-act=reroll]").addEventListener("click", () => { ctx.state.roll = (ctx.state.roll || 0) + 1; V5.render("map-dice", { keep: true }); });
  }
});

V5.screen("map-search", {
  sec: "map", zh: "搜尋", en: "Search", from: "v2", tab: "map",
  changes: [
    "店家, 料理 and 地點 get v2's hairline running to the edge, so the results read as sections.",
    "Removed 「ㄋㄖㄇ」 next to 店家.",
    "The best match is tinted by its cuisine; the 注音 hint is a sky tip (a hint, not a success)."
  ],
  body: () => {
    const row = (k, hl) => { const p = P[k]; return `<button class="row${hl ? " best" : ""}" data-go="map-place" style="--cat:${V5.catVar(p.cat)}">${tf(p.cat, 32)}<span class="tx"><b>${hl ? "實踐路 牛肉麵" : p.name}</b><small>${p.cuisine} · ${p.price} · 步行 ${p.walk} 分 · 再訪 ${p.re}%</small></span>${ic("chev", "faint")}</button>`; };
    return mapLayer("town-day", "") +
      `<div class="sheet srch"><div class="handle"></div>` +
      `<div class="search" style="flex:none">${ic("search")}<span class="q">ㄋㄖㄇ</span><button class="rb" data-back style="width:28px;height:28px;border:0;background:var(--c-inset)">${ic("x", "ic-s")}</button></div>` +
      `<div class="sec-t">最近搜尋</div><div class="chips">${["ramen 拉麵", "noodles 牛肉麵", "dessert 豆花"].map(x => { const [k, z] = x.split(" "); return `<button class="chip sm">${food(k)}${z}</button>`; }).join("")}</div>` +
      `<div class="sec-t">現在想吃</div><div class="chips">${[["moon", "宵夜"], ["user", "一個人吃"], ["coin", "$150 內吃飽"], ["walk", "不用排隊"], ["pin", "下雨不想走遠"]].map(([i, z]) => `<button class="chip sm">${i === "coin" ? coin() : ic(i, "ic-s")}${z}</button>`).join("")}</div>` +
      `<div class="sec-l">店家</div><div class="rows flat">${row("beef", true)}${row("ramen")}</div>` +
      `<div class="tip">${ic("search", "ic-s")}注音也找得到：ㄋㄖㄇ → 牛肉麵</div>` +
      `<div class="sec-l">料理</div><div class="rows flat">${[["noodles", "牛肉麵", "紅燒、清燉、番茄 · 附近 4 家"], ["noodles", "牛肉湯", "湯品 · 附近 2 家"]].map(([k, n, x]) => `<button class="row">${tf(k, 30)}<span class="tx"><b>${n}</b><small>${x}</small></span>${ic("chev", "faint")}</button>`).join("")}</div>` +
      `<div class="sec-l">地點</div><div class="rows flat"><button class="row"><span class="tile" style="color:var(--c-coral-hi)">${ic("pin")}</span><span class="tx"><b>實踐路</b><small>中壢區 · 附近 23 家營業中</small></span>${ic("chev", "faint")}</button></div></div>`;
  }
});

/* street: v2's street camera (captured clean), stall bubbles where v2 had them */
V5.screen("map-street", {
  sec: "map", zh: "街上視角", en: "Street view", from: "v2", tab: "map", key: 1,
  changes: ["The other stalls show their name bubbles again (巷口咖哩, 阿嬤便當, 實踐路牛肉麵), where v2 had them.", "The scene is v2's street camera, captured from the v2 prototype, so the bubbles sit on the right stalls."],
  body: () => mapLayer("street2",
      lbl({ name: "巷口咖哩", x: 102.5, y: 234 }, { go: "map-place" }) + lbl({ name: "阿嬤便當", x: 74.5, y: 522 }, { go: "map-place" }) + lbl({ name: "實踐路牛肉麵", x: 320.5, y: 522 }, { go: "map-place" }) +
      `<div class="bubble st2" style="${pos({ x: 197.5, y: 412 })}" data-go="map-place"><b>拉麵職人</b><small>3 人想約飯 · 12:30</small><div class="faces">${face("bun")}${face("pudding")}${face("tomato")}</div></div>`) +
    `<div class="fl" style="top:58px;left:16px"><button class="rb" data-back aria-label="返回">${ic("back")}</button></div>` +
    `<div class="sheet"><div class="handle"></div><div style="display:flex;align-items:baseline;gap:8px"><b style="font-size:22px;font-family:var(--f-disp);font-weight:400">拉麵職人</b><span class="muted">· 25 公尺</span></div>` +
    `<span class="muted" style="font-size:14px;margin-top:-6px"><i class="dot"></i> <span class="open-t">營業中</span> · 至 21:00 · 步行 4 分</span>` +
    `<div class="b2"><button class="b ink" data-go="map-nav">出發</button><button class="b coral" data-go="map-place">看店家</button></div></div>`
});

/* nav: v2 exactly (screens-map.js:555-590, town.css:146-184/564-600); scene = v2's nav camera */
const TURN = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5v6a4 4 0 0 0 4 4h6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="m15 11 4 4-4 4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const navSheet = (head) => `<div class="sheet notab nav2"><div class="handle"></div><div class="nv-arr">${head}</div>` +
  `<div class="nv-etas"><span class="nv-eta">${cr("pudding", { size: 22 })}小美 <b>3 分</b></span><span class="nv-eta here">${cr("taro", { size: 22 })}阿哲 <b>已到 ✓</b></span></div>` +
  `<div class="nv-act"><button class="b line" data-back>結束</button><button class="nv-demo" data-go="map-arrive">${ic("pin", "ic-s")}模擬抵達</button></div></div>`;
V5.screen("map-nav", {
  sec: "map", zh: "導航", en: "Walking over", from: "v2", tab: null, key: 1,
  changes: ["Follows v2 exactly: v2's walking camera right behind your 食靈 (captured from the v2 prototype), the dark turn card 「右轉 中北路 · 再走 80 公尺 · 12:24 抵達」 with the 步行 tag, and the sheet with 4 分鐘, the two ETAs, 結束 and 模擬抵達."],
  body: () => mapLayer("nav2", "") +
    `<div class="fl navcard"><span class="nv-turn">${TURN}</span><span class="nv-main"><b>右轉 中北路</b><span>再走 80 公尺 · 12:24 抵達</span></span><span class="nv-walk">步行</span></div>` +
    navSheet(`<b>4 分鐘</b><span>· 300 公尺 · 12:24 抵達</span>`)
});

/* arrival: v3's card (screens-map.js:787-833, town.css:999-1032) with the new rule:
   蓋章 works at once; untouched, it stamps itself after a 3-minute stay */
V5.screen("map-arrive", {
  sec: "map", zh: "抵達", en: "Arrival", from: "v3", tab: null, key: 1,
  changes: [
    "Follows v3: the street you just reached with the route chip and 小美 under a dim, the nav sheet peeking below, and v3's card with the ring around your 食靈.",
    "蓋章 works the moment you arrive. If you don't press it, the stamp goes on by itself once you've stayed 3 minutes; the ring fills over those 3 minutes.",
    "Press it early and the stamp only counts after the 3 minutes (the ink dries on the next screen). The demo clock runs ×16, so here 3 minutes take about 11 seconds."
  ],
  body: () => mapLayer("arrive3", pal("pudding", { x: 197.5, y: 158 }, { size: 38 }) + `<span class="name-pill" style="${pos({ x: 197.5, y: 159 })}">小美</span>`) +
    `<div class="fl" style="top:54px;left:0;right:0;display:flex;justify-content:center"><span class="routechip">${ic("walk", "ic-s")}拉麵職人・到了</span></div>` +
    navSheet(`<b>到了</b><span>· 12:24 抵達</span>`) + `<div class="scrim"></div>` +
    `<div class="modal arr anim-up"><div class="arr-ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="trk" cx="60" cy="60" r="52"/><circle class="fil" cx="60" cy="60" r="52"/></svg><span class="arr-art">${cr(ME.sp, { size: 60 })}</span></div>` +
    `<span class="arr-k">抵達 · 12:24</span><h3 class="arr-t">到了！拉麵職人</h3><p class="arr-l">待滿 3 分鐘，自動蓋章</p>` +
    `<div class="arr-act"><button class="b coral" data-go="stamp">蓋章</button><button class="b line" data-back>先不用</button></div></div>`,
  mount(root, ctx, o) {
    if (o.asBase) return;
    V5.stayStart = Date.now();
    const fil = root.querySelector(".arr-ring .fil"), C = 326.7;
    const tick = () => {
      const left = V5.stayLeft();
      fil.style.strokeDashoffset = (C * left / V5.STAY_MS).toFixed(1);
      if (left <= 0) { V5.stayStart = null; V5.go("stamp-dry", { auto: true }); }
    };
    tick(); ctx.every(tick, 120);
  }
});

const ring = (pct, size = 168, col = "var(--c-coral-hi)") => { const r = size / 2 - 7, c = 2 * Math.PI * r; return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="position:absolute;inset:0;transform:rotate(-90deg)"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--c-line)" stroke-width="7"/><circle class="ring-p" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - pct)).toFixed(1)}" data-c="${c.toFixed(1)}"/></svg>`; };
V5.ring = ring;
V5.screen("stamp", {
  sec: "map", zh: "蓋章", en: "Stamp", from: "mix", tab: null, key: 1,
  changes: [
    "The countdown digits are gone. The ring around the stamp still fills while the ink dries, and the screen moves on by itself once you've stayed 3 minutes.",
    "「蓋章！」 is optically centred: the ！ no longer pulls the word to the left.",
    "Removed the 「示範：快轉」 link. The demo clock runs ×16 (設定 → 計時加快), so here 3 minutes take about 11 seconds."
  ],
  body: () => mapLayer("arrive3", "", { dim: true }) +
    `<div class="modal notab bot anim-up" style="align-items:center;text-align:center;gap:12px">` +
    `<div style="position:relative;width:168px;height:168px;display:grid;place-items:center">${ring(0.02)}<div class="splat" style="width:128px;height:128px;border-radius:50%;background:var(--c-coral-soft);display:grid;place-items:center">${food("ramen", 76)}</div><div class="stool">${food("ramen", 76)}</div></div>` +
    `<h2 class="big-t" style="font-size:32px">${bang("蓋章！")}</h2><p class="muted" style="margin:-10px 0 0;font-size:14.5px">拉麵職人 · 12:08 · 第一次來</p>` +
    `<div style="display:inline-flex;align-items:center;gap:8px;font-weight:650;font-size:14.5px;color:var(--c-ink-2)"><i class="dot ink-dot" style="background:var(--c-coral-hi)"></i>墨水晾乾中</div>` +
    `<div style="width:100%;border:1.5px dashed var(--c-butter-line);background:var(--c-butter-soft);border-radius:14px;padding:10px 12px;display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;color:var(--c-butter-text)">${food("ramen", 22)}第 22 家！拉麵 3/3 → 解鎖 拉麵帽</div>` +
    `<div class="b2" style="width:100%"><button class="b coral">寫一句留言</button><button class="b line">乾了叫我</button></div></div>`,
  mount(root, ctx, o) {
    if (o.asBase) return;
    if (V5.stayStart === null || V5.stayLeft() <= 0) V5.stayStart = Date.now();
    const p = root.querySelector(".ring-p"), c = +p.dataset.c;
    const tick = () => {
      const left = V5.stayLeft();
      p.setAttribute("stroke-dashoffset", (c * (left / V5.STAY_MS)).toFixed(1));
      if (left <= 0) { V5.stayStart = null; V5.go("stamp-dry"); }
    };
    tick(); ctx.every(tick, 120);
  }
});

V5.screen("stamp-dry", {
  sec: "map", zh: "印章乾了", en: "Stamp counted", from: "v2", tab: null,
  changes: ["「印章乾了！」 is optically centred, like 蓋章.", "When the stamp was put on for you (you stayed 3 minutes without pressing), the stamp drops in here and the line under the title says so."],
  body: (ctx, o) => mapLayer("arrive3", "", { dim: true }) +
    `<div class="modal notab bot anim-up" style="align-items:center;text-align:center;gap:12px">` +
    `<div style="position:relative;width:150px;height:150px;border-radius:50%;background:var(--c-coral-soft);border:7px solid var(--c-coral-hi);display:grid;place-items:center" class="${o.auto ? "splat" : "popin"}">${food("ramen", 74)}<span style="position:absolute;right:-2px;bottom:6px;width:40px;height:40px;border-radius:50%;background:var(--c-leaf);color:#fff;display:grid;place-items:center;border:3px solid var(--c-card)">${ic("check")}</span>${o.auto ? `<div class="stool">${food("ramen", 76)}</div>` : ""}</div>` +
    `<h2 class="big-t" style="font-size:32px">${bang("印章乾了！")}</h2><p class="muted" style="margin:-10px 0 0;font-size:14.5px">${o.auto ? "待滿 3 分鐘，自動幫你蓋好了" : "拉麵職人 · 已收進你的美食護照"}</p>` +
    `<span class="tag butter" style="height:30px;font-size:14px;padding:0 12px">${coin()} +30 Bites</span>` +
    `<button class="b coral full" data-go="map-home">好</button></div>`
});

/* night: v3's night colours (now the app's dark mode) and v3's night town; v4 layout */
V5.screen("map-night", {
  sec: "map", zh: "深夜地圖", en: "Late night", from: "v3", tab: "map", dark: true, key: 1,
  changes: ["v3's night colours: the cool dark slate for the sheet, the tab bar and the pills (this is now the app's whole dark mode), v3's night town, butter moons, and your sleeping 食靈 with a light name pill.", "Everything else as in v4."],
  body: () => mapLayer("night3", lbl({ name: "夜市豆花", x: 106, y: 412 }, { go: "map-place" }) + lbl({ name: "實踐路牛肉麵", x: 270, y: 228 }, { go: "map-place" }) +
      pal(ME.sp, { x: 197.5, y: 397 }, { cls: "me", size: 46, state: "sleep" }) + `<span class="name-pill" style="${pos({ x: 197.5, y: 400 })}">小晴 · Zz</span>`) + mapTop() +
    `<div class="sheet"><div class="handle"></div><div class="ng-head"><span class="ng-pill">${ic("moon", "ic-s")}23:40 · 宵夜</span><span class="ng-count">附近 <b>12</b> 家營業中</span></div>` +
    `<div class="ng-note">${ic("moon", "ic-s")}<span>23:00–07:00 大家的食靈都回家睡覺 · 明天 07:00 再出來</span></div>` +
    `<button class="row" data-go="map-place" style="padding:4px 0">${tf("dessert", 32)}<span class="tx"><b>夜市豆花</b><small><span class="open-t">營業中</span> · 至 24:00 · 步行 7 分</small></span>${ic("chev", "faint")}</button></div>`
});

/* away: v3 as it was (screens-map.js:871-901), v3's far view captured clean */
const AWAY_FIGS = [[154.5, 350, "bun"], [141, 351, "taro"], [200.5, 383, "corn"], [222, 384.5, "pudding"], [137, 388, "tomato"], [173, 402.5, "bun"], [168.5, 411, "taro"], [193, 414, "corn"]];
const at = (x, y) => `left:${(x / 394 * 100).toFixed(2)}%;top:${(y / 853 * 100).toFixed(2)}%`;
V5.screen("map-away", {
  sec: "map", zh: "不在附近", en: "Away from campus", from: "v3", tab: "map",
  changes: ["Back to v3 as it was: v3's far view of the town, the pill 「你不在附近・先逛逛中原」, the cluster of 食靈 with the 阿嬤便當 / 夜市豆花 signs, the 夜市一帶・12 人 and 實踐路一帶・6 人 zones, and 附近 61 家營業中 under the chips."],
  body: () => mapLayer("away3",
      AWAY_FIGS.map(([x, y, sp]) => `<div class="pal" style="${pos({ x: x + 19, y: y + 36 })};width:38px">${cr(sp)}</div>`).join("") +
      `<span class="aw-bub" style="${at(107, 382)}">想吃拉麵・到 13:00・還差 2 人</span>` +
      lbl({ name: "阿嬤便當", x: 157, y: 417 }) + `<span class="aw-zone" style="${at(178.5, 402)}">實踐路一帶・6 人</span>` +
      lbl({ name: "夜市豆花", x: 197.5, y: 437.5 }) + `<span class="aw-zone" style="${at(159, 431.5)}">夜市一帶・12 人</span>`) +
    `<div class="fl" style="top:54px;left:13px"><span class="pill aw-pill">你不在附近・先逛逛中原</span></div>` +
    `<div class="fl" style="bottom:${82 + sheetH + 42}px;right:14px"><button class="rb" style="color:var(--c-leaf)" aria-label="回到我的位置">${ic("locate")}</button></div>` +
    `<div class="sheet"><div class="handle"></div>${sheetSearch()}<span class="aw-count">附近 <b>61</b> 家營業中</span></div>`
});
})();
