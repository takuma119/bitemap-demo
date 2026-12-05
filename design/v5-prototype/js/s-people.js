/* v5 people screens: stranger cards, message request, 想約飯, friends, DM, visibility, precise share, safety. */
(() => {
"use strict";
const V5 = window.V5, { ic, cr, food, face, page, esc, tf } = V5, PE = V5.PEOPLE, ME = V5.ME;

function strangerCard(o) {
  const look = `${V5.spName("bun")} · 原味 · 雙縷`;
  return `<div class="modal bot anim-up" style="gap:12px"><div style="display:flex;justify-content:space-between;align-items:flex-start"><div><h2 class="big-t" style="font-size:26px">害羞的蛋餅</h2><small class="muted" style="font-size:13.5px">巷口常客</small></div>${V5.rb("dots", 'aria-label="檢舉或封鎖"')}</div>` +
    `<div style="display:flex;flex-direction:column;align-items:center;gap:4px"><div class="bob">${cr("bun", { size: 128, state: o.eat ? "eat" : "idle" })}</div><small class="muted">${look}</small></div>` +
    `<div class="chips" style="justify-content:center"><span class="tag">早餐</span><span class="tag">甜點</span><span class="tag leaf">赴約 5/5</span><span class="tag">${ic("cap", "ic-s")}同校</span></div>` +
    (o.eat
      ? `<div class="tip" style="color:var(--c-ink-2)"><span style="color:var(--c-sky)">${ic("eye", "ic-s")}</span>對方沒開想約飯，現在不能邀請</div>`
      : `<div style="background:var(--c-coral-soft);color:var(--c-coral-text);border:1px solid var(--c-coral-line);border-radius:14px;padding:12px 14px;font-weight:650;font-size:15px;display:flex;gap:8px;align-items:center">${ic("msg", "ic-s")}想吃拉麵 · 到 13:00 · 還差 2 人</div>` +
        `<button class="b coral full" data-go="wave">傳訊息</button><p class="cap">見面約在店裡 · 對方答應後才看得到彼此的名字</p>`) + `</div>`;
}
V5.screen("ghost-card", {
  sec: "people", zh: "匿名食靈卡", en: "Stranger card", from: "v3", tab: "map", base: "map-home", scrimBack: true, key: 1,
  changes: ["Layout unchanged (you said ok); colours from the new system."],
  body: () => strangerCard({})
});
V5.screen("ghost-eat", {
  sec: "people", zh: "食靈吃東西", en: "Stranger eating", from: "v3", tab: "map", base: "map-home", scrimBack: true,
  changes: ["Layout unchanged (you said ok); the 'can't invite now' line is a sky tip."],
  body: () => strangerCard({ eat: true })
});

V5.screen("wave", {
  sec: "people", zh: "第一次打招呼", en: "First contact", from: "new", tab: "map", base: "map-home", key: 1,
  changes: ["Layout unchanged (you said ok); picked chips are ink."],
  body: () => `<div class="modal bot anim-up" style="gap:14px"><div class="m-hd"><button class="rb" data-back aria-label="關閉">${ic("x")}</button><div class="hd-t">傳訊息</div><span></span></div>` +
    `<div style="display:flex;align-items:center;gap:12px"><span class="tile l">${cr("bun", { size: 62 })}</span><span style="display:flex;flex-direction:column;gap:2px"><b style="font-size:17px">害羞的蛋餅</b><small class="muted">想吃拉麵 · 到 13:00</small></span></div>` +
    `<div style="border:1.5px solid var(--c-line);border-radius:16px;padding:12px 14px;background:var(--c-card);display:flex;flex-direction:column;gap:6px"><textarea id="w-text" rows="3" maxlength="80" style="border:0;outline:0;resize:none;background:none;font-size:16px;line-height:1.45;color:var(--c-ink)">嗨！我也想吃拉麵，13:00 前一起嗎？</textarea><small class="faint" style="align-self:flex-end" id="w-n">18/80</small></div>` +
    `<div class="chips">${["我也想吃拉麵", "剛下課，一起吃？", "可以併桌嗎？"].map(t => `<button class="chip sm" data-sug>${t}</button>`).join("")}</div>` +
    `<button class="b coral full" data-go="friends">送出訊息請求</button><p class="cap">對方接受後才能繼續聊，也才看得到彼此的名字</p></div>`,
  mount(root) {
    const ta = root.querySelector("#w-text"), n = root.querySelector("#w-n");
    const upd = () => { n.textContent = ta.value.length + "/80"; };
    ta.addEventListener("input", upd);
    root.querySelectorAll("[data-sug]").forEach(b => b.addEventListener("click", () => { ta.value = b.textContent; upd(); }));
  }
});

const I_HRS = ["12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22"], I_MINS = ["00", "15", "30", "45"];
V5.screen("intent", {
  sec: "people", zh: "想約飯", en: "Want to eat", from: "v3", tab: "map", base: "map-home", key: 1,
  changes: [
    "「地圖上會這樣顯示」 moved to the top: you see your bubble first and watch it change as you pick.",
    "The time wheel sits straight on the white sheet, like iOS: the picked row is a soft band and there's no beige block around it any more.",
    "The sheet is a little taller and the wheel shows 3 rows, so everything down to 開始想約飯 fits without scrolling."
  ],
  body: () => {
    const bg = V5.bgSrc("town-day");
    return `<div class="modal tall fit anim-up" style="gap:11px"><div class="m-hd"><button class="rb" data-back aria-label="關閉">${ic("x")}</button><div class="hd-t">想約飯？</div><span></span></div>` +
      `<span class="lab">地圖上會這樣顯示</span><div class="i-prev">${bg ? `<img src="${bg}" alt="">` : ""}` +
      `<div class="bubble" style="left:50%;top:46%;min-width:0;padding:7px 12px;background:var(--c-coral-soft)"><b id="i-prev" style="font-size:13.5px;color:var(--c-coral-text)">想吃拉麵 · 到 13:00 · 還差 2 人</b></div><div class="pal me" style="left:50%;top:96%;width:58px">${cr(ME.sp)}</div></div>` +
      `<span class="lab">想吃</span><div class="chips" data-one id="i-food">${["拉麵", "便當", "咖哩", "小吃", "甜的", "隨便"].map((t, i) => `<button class="chip sm${i ? "" : " on"}" data-chip>${t}</button>`).join("")}</div>` +
      `<span class="lab">到幾點</span>${V5.wheel("wh-i", [{ items: I_HRS, sel: 1, w: 70 }, { items: I_MINS, sel: 0, w: 70 }], [":"]).replace('class="wheel"', 'class="wheel c3"')}` +
      `<span class="lab">還可以幾人</span><div class="chips" data-one id="i-n">${["1 人", "2 人", "3 人"].map((t, i) => `<button class="chip sm${i === 1 ? " on" : ""}" data-chip>${t}</button>`).join("")}</div>` +
      `<span class="lab">誰看得到</span><div class="chips" data-one><button class="chip sm on" data-chip>附近的人</button><button class="chip sm" data-chip>只有好友</button></div>` +
      `<button class="b coral full" data-back>開始想約飯</button></div>`;
  },
  mount(root, ctx) {
    const prev = root.querySelector("#i-prev"); let t = [1, 0];
    const upd = () => {
      const f = root.querySelector("#i-food .on"), n = root.querySelector("#i-n .on");
      const fd = f ? f.textContent : "拉麵";
      prev.textContent = `${fd === "隨便" ? "想找人吃飯" : "想吃" + fd} · 到 ${I_HRS[t[0]]}:${I_MINS[t[1]]} · 還差 ${n ? n.textContent.replace(" 人", "") : 2} 人`;
    };
    V5.mountWheel(root, "wh-i", [{ sel: 1 }, { sel: 0 }], v => { t = v; upd(); }, ctx);
    root.addEventListener("click", e => { if (e.target.closest("[data-chip]")) setTimeout(upd, 0); });
  }
});

V5.screen("friends", {
  sec: "people", zh: "好友與邀請", en: "Friends and requests", from: "mix", tab: "meals",
  changes: ["Layout unchanged (you said ok); colours from the new system."],
  body: (ctx) => {
    const tab = ctx.state.ft || "friends";
    const tabs = `<div class="seg">${[["friends", "好友"], ["inv", "邀請", 2], ["req", "陌生訊息", 1]].map(([k, z, n]) => `<button data-tabk="${k}" class="${k === tab ? "on" : ""}">${z}${n ? `<span class="bdg">${n}</span>` : ""}</button>`).join("")}</div>`;
    let body = "";
    if (tab === "friends") {
      body = `<div class="search" style="flex:none;height:46px">${ic("search", "ic-s")}<span>用 ID 或手機號碼找朋友</span></div>` +
        `<div class="card" style="flex-direction:row;align-items:center;gap:12px"><span class="tile l">${cr("corn", { size: 60 })}</span><span style="flex:1;display:flex;flex-direction:column;gap:2px"><b>你和 Mia 一起吃了 巷口咖哩</b><small class="muted">加好友？</small></span><button class="b coral sm">加好友</button></div>` +
        `<div class="sec-t">好友<span>4 位</span></div><div class="rows">${["azhe", "mei", "mia"].map(k => `<button class="row" data-go="dm"><span class="tile">${cr(PE[k].sp, { size: 44 })}</span><span class="tx"><b>${PE[k].name}</b><small>${PE[k].title} · 一起吃過 ${PE[k].ate} 次</small></span><span style="color:var(--c-ink-2)">${ic("msg")}</span></button>`).join("")}</div>`;
    } else if (tab === "inv") {
      body = [["bun", "害羞的蛋餅", "拉麵職人 · 今天 12:30 · 我們兩個", "還剩 3 小時", "我也是拉麵控"], ["pudding", "想睡的珍奶", "夜市豆花 · 今天 20:00 · 我們兩個", "還剩 5 小時", "剛下課，一起吃個飯？"]].map(([s, n, sub, left, q]) =>
        `<div class="card st st-invite"><div style="display:flex;gap:12px;align-items:center"><span class="tile">${cr(s, { size: 44 })}</span><span style="flex:1;display:flex;flex-direction:column;gap:2px"><b>${n}</b><small class="muted">${sub}</small></span><span class="tag">${left}</span></div><div class="inset" style="font-size:15px">「${q}」</div>` +
        `<div style="display:flex;gap:8px;align-items:center"><button class="b coral sm" data-go="meal-chat">好啊</button><button class="b line sm">換個時間</button><button class="link q" style="margin-left:auto">不了，謝謝</button></div></div>`).join("");
    } else {
      body = `<div class="card"><div style="display:flex;gap:12px;align-items:center"><span class="tile">${cr("tomato", { size: 44 })}</span><span style="flex:1;display:flex;flex-direction:column;gap:2px"><b>剛下課的番茄</b><small class="muted">附近 · 想吃拉麵</small></span><span class="tag">2 分鐘前</span></div><div class="inset" style="font-size:15px">嗨！我也想吃拉麵，13:00 前一起嗎？</div>` +
        `<div class="b2"><button class="b coral sm" data-go="dm">接受</button><button class="b line sm">刪除</button></div></div><p class="cap">接受前，對方看不到你的名字，也不知道你讀了</p>`;
    }
    return page({ title: "好友", right: V5.rb("qr", 'aria-label="我的 QR"'), tab: true, body: tabs + body });
  },
  mount(root, ctx) {
    root.querySelectorAll("[data-tabk]").forEach(b => b.addEventListener("click", () => { ctx.state.ft = b.dataset.tabk; V5.render("friends", { keep: true }); }));
  }
});

V5.screen("dm", {
  sec: "people", zh: "私訊", en: "Direct messages", from: "v2", tab: null,
  changes: [
    "剛認識 sits above the name; the 食靈 and the name stay centred on the title bar.",
    "The plan card is white with a leaf edge (decided = leaf, like every decided meal); the 165 safety note is a sky tip.",
    "Share-location in the input bar is sky, the privacy colour."
  ],
  body: () => `<div class="pg"><header class="hd dm-hd"><button class="rb" data-back aria-label="返回">${ic("back")}</button><div class="dm-c">${cr("pudding", { size: 36 })}<span class="dm-n"><span class="tag leaf dm-tag">剛認識</span><b>小美</b></span></div>${V5.rb("dots", 'aria-label="更多"')}</header>` +
    `<div class="pg-sc"><div class="card st st-decided"><div style="display:flex;gap:12px;align-items:center">${tf("ramen", 32)}<span style="display:flex;flex-direction:column;gap:2px"><b style="font-size:16px">拉麵職人 · 今天 12:30</b><small class="muted">你和 小美 · 2 人</small></span><span class="tag leaf" style="margin-left:auto">已決定</span></div><div style="display:flex;gap:8px"><button class="b ink sm" data-go="map-nav">出發</button><button class="b line sm">分享行程</button></div></div>` +
    `<div class="tip top" style="color:var(--c-ink-2);font-weight:500;font-size:13px"><span style="color:var(--c-sky);display:inline-flex">${ic("shield", "ic-s")}</span><span>有人要你加 LINE、轉帳或投資，先小心。可撥 165 反詐騙專線</span></div>` +
    `<div class="chat"><span class="sys">今天 11:48</span>${V5.msg("mei", "好啊，拉麵！")}${V5.msg("me", "12:30 在店門口見")}${V5.msg("mei", "我先去佔位子")}<span class="sys">12:03</span>${V5.msg("mei", "我到附近了，慢慢來")}</div></div>` +
    `<div class="inputbar"><button class="ib loc" data-go="precise" aria-label="分享位置">${ic("pin")}</button><label class="fld"><input id="dm-in" placeholder="說點什麼…"></label><button class="ib coral" aria-label="送出">${ic("send")}</button></div><div style="height:22px;background:var(--c-card)"></div></div>`
});

V5.screen("visibility", {
  sec: "people", zh: "誰看得到我", en: "Who can see me", from: "v3", tab: "me", key: 1,
  changes: ["Layout unchanged (you said ok); privacy rows and icons use sky, the privacy colour."],
  body: (ctx) => {
    const lv = ctx.state.vl || 0;
    const prev = [
      `<div style="display:flex;flex-direction:column;align-items:center;gap:4px">${cr(ME.sp, { size: 96, cls: "bob" })}<b style="font-size:18px">剛下課的布丁</b><small class="muted">每天換一個名字</small></div>`,
      `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 0"><span style="font:400 40px/1 var(--f-disp)">12</span><small class="muted">附近 12 人 · 地圖上看不到你</small></div>`,
      `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 0;color:var(--c-ink-3)">${ic("ghost", "ic-l")}<small>完全不出現在地圖上</small></div>`][lv];
    return page({
      title: "誰看得到我", tab: true,
      body: `<div class="seg">${["匿名食靈", "只算人數", "隱身"].map((t, i) => `<button data-vl="${i}" class="${i === lv ? "on" : ""}">${t}</button>`).join("")}</div>` +
        `<div class="card" style="align-items:center;text-align:center"><span class="lab">附近的人現在看到的你</span>${prev}</div>` +
        `<div class="card tight">${[["pin", "陌生人只知道你在哪一區（約 400 公尺），而且晚 10 分鐘"], ["users", "只有好友看得到你在哪家店"], ["moon", "23:00–07:00 誰都看不到你"]].map(([i, t]) => `<div style="display:flex;gap:10px;align-items:center;font-size:14.5px"><span style="color:var(--c-sky)">${ic(i)}</span>${t}</div>`).join("")}</div>` +
        `<div class="rows"><button class="row"><span class="tile" style="background:var(--c-sky-soft);color:var(--c-sky)">${ic("home")}</span><span class="tx"><b>隱私區域：家</b><small>附近 300 公尺內不顯示你</small></span><span class="link">設定</span></button>` +
        `<button class="row" data-go="precise"><span class="tile" style="background:var(--c-sky-soft);color:var(--c-sky)">${ic("pin")}</span><span class="tx"><b>分享精確位置</b><small>只給你選的好友，時間到就停</small></span>${ic("chev", "faint")}</button></div>`
    });
  },
  mount(root, ctx) { root.querySelectorAll("[data-vl]").forEach(b => b.addEventListener("click", () => { ctx.state.vl = +b.dataset.vl; V5.render("visibility", { keep: true }); })); }
});

/* ---- precise: v2 exactly (screens-social.js:1200-1290), v5 colours ---- */
V5.screen("precise", {
  sec: "people", zh: "分享精確位置", en: "Precise location", from: "v2", tab: "me", base: "visibility", scrimBack: true,
  changes: [
    "Follows v2 exactly: the full explanation (the lead line and all five points), 分享給誰 with the 24-hour rule under it, 分享多久, the 我了解 box, and 開始分享 that only lights up once you tick it.",
    "New colours: the explanation sits in a sky box (privacy), picked friends and the picked duration are ink, the box ticks in ink."
  ],
  body: () => `<div class="modal bot anim-up pr"><div class="m-hd"><button class="rb" data-back aria-label="關閉">${ic("x")}</button><div class="hd-t">分享精確位置</div><span></span></div>` +
    `<div class="pr-info"><p class="lead">你選的好友會在地圖上看到你的即時位置（誤差約 10–50 公尺），直到時間到或你按停止。</p>` +
    ["只有你選的好友看得到，陌生人永遠看不到。", "只在 BiteMap 開著時更新；關掉後，他們看到的是你最後的位置和時間。", "在隱私區裡不會顯示精確位置（可在下方更改）。", "對方可能截圖或轉告別人，請只分享給你信任的人。", "沒有人可以要求你分享。如果有人逼你，這不是你的錯，安全中心有求助管道。"].map(t => `<p>・${t}</p>`).join("") + `</div>` +
    `<div class="pr-g"><span class="lab">分享給誰</span><div class="chips">${[["taro", "阿哲", 1], ["pudding", "小美", 0], ["corn", "Mia", 1]].map(([s, n, on]) => `<button class="chip${on ? " on" : ""}" data-chip>${cr(s, { size: 22 })}${n}</button>`).join("")}</div><small class="pr-hint">最多 10 人。成為好友滿 24 小時後才能分享。</small></div>` +
    `<div class="pr-g"><span class="lab">分享多久</span><div class="chips" data-one>${["15 分鐘", "1 小時", "到飯局結束", "8 小時"].map((t, i) => `<button class="chip sm${i === 1 ? " on" : ""}" data-chip>${t}</button>`).join("")}</div></div>` +
    `<button class="chk" id="p-ok"><span class="bx">${ic("check", "ic-s")}</span>我了解，只分享給我信任的人</button>` +
    `<button class="b coral full" id="p-go" disabled data-back>開始分享</button></div>`,
  mount(root) { const c = root.querySelector("#p-ok"), g = root.querySelector("#p-go"); c.addEventListener("click", () => { c.classList.toggle("on"); g.disabled = !c.classList.contains("on"); }); }
});

/* ---- safety: v3 exactly (screens-social.js:1787-1867) ---- */
V5.screen("safety", {
  sec: "people", zh: "安全中心", en: "Safety", from: "v3", tab: "me",
  changes: [
    "Follows v3 exactly: the shield button is back in the header, 立刻隱身 with its eye-off icon, three separate emergency cards, the 安全聯絡人 card with 新增安全聯絡人, the 我的檢舉 / 封鎖名單 / 檢舉 card, 見面守則 and the closing line.",
    "v3's colours kept: tomato for 立刻隱身 and for the call and edit actions."
  ],
  body: () => page({
    title: "安全中心", tab: true, right: V5.rb("shield", 'aria-label="求助" style="color:var(--c-leaf)"'),
    body: `<button class="b coral full" style="height:54px;font-size:17px">${ic("eyeOff")}立刻隱身</button><p class="cap" style="margin-top:-4px">一鍵讓所有人看不到你，並停止精確分享和想約飯。</p>` +
      `<div class="sf-g"><span class="lab">緊急電話</span>${[["110", "報案", "有立即危險，先離開現場再撥"], ["113", "保護專線", "家暴、性騷擾與跟蹤騷擾諮詢"], ["165", "反詐騙", "對方要你加 LINE、轉帳或投資"]].map(([n, t, s]) => `<a class="sf-emg"><span class="sf-num">${n}</span><span class="sf-tx"><b>${t}</b><small>${s}</small></span><span class="link">撥打</span></a>`).join("")}</div>` +
      `<div class="card"><div class="sf-sec"><b>安全聯絡人</b><span>1/3</span></div><div class="sf-row"><span class="tile m">${cr("pudding", { size: 38 })}</span><span class="tx"><b>小美</b><small>0912 345 678 · 飯後沒回報會通知她</small></span><span class="link">編輯</span></div><button class="sf-add">${ic("plus")}新增安全聯絡人</button></div>` +
      `<div class="card" style="padding-block:4px">${[["我的檢舉", "0 件處理中 · 24 小時內回覆", "查看"], ["封鎖名單", "2 人 · 對方不會知道", "管理"], ["檢舉", "從對話或個人頁的 ⋯ 檢舉，也可以從這裡開始", "檢舉"]].map(([t, s, a]) => `<div class="sf-row"><span class="tx"><b>${t}</b><small>${s}</small></span><span class="link">${a}</span></div>`).join("")}</div>` +
      `<div class="card"><div class="sf-sec"><b>見面守則</b><span>安全小提醒</span></div><ol class="sf-rules">${["第一次見面約在店裡", "對話留在 BiteMap，別急著加 LINE 或談錢", "被拒絕就停"].map((r, i) => `<li><span>${i + 1}</span>${r}</li>`).join("")}</ol></div>` +
      `<p class="cap">BiteMap 不保存你的位置紀錄。需要協助時，安全中心永遠在這裡。</p>`
  })
});
})();
