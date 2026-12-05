/* v5 meal screens: meals home, new meal, 一起滑 deck and its results, roulette, LINE guest, meal page, chat, open table, 成局. */
(() => {
"use strict";
const V5 = window.V5, { ic, cr, food, face, page, coin, esc, tf, bang } = V5, P = V5.PLACES, PE = V5.PEOPLE, ME = V5.ME;
const msg = (who, text) => {
  const me = who === "me";
  const p = me ? { name: "你", sp: ME.sp } : PE[who];
  return `<div class="msg${me ? " me" : ""}"><span class="n">${cr(p.sp)}${esc(p.name)}</span><span class="bb">${esc(text)}</span></div>`;
};
V5.msg = msg;

V5.screen("meals-home", {
  sec: "meals", zh: "約飯", en: "Meals tab", from: "v3", tab: "meals", key: 1,
  changes: [
    "The unread count sits on the same row as 滑選中, to its right; the time moves under them.",
    "Colour says the state: the invitation and 滑選中 are tomato (they want you now), 已決定 is leaf. The meal you're deciding has a tomato tile, the decided one its cuisine tint."
  ],
  body: () => page({
    header: false, tab: true,
    body: `<div class="mh-top"><h1 class="big-t">約飯</h1><div style="display:flex;gap:8px"><button class="b line sm" data-go="friends" style="box-shadow:var(--c-shadow)">${ic("users", "ic-s")}好友</button><button class="b coral sm" data-go="meal-new">${ic("plus", "ic-s")}約飯</button></div></div>` +
      `<div class="card st st-invite"><div style="display:flex;gap:12px;align-items:center">${face("pudding", { size: 40 })}<span style="display:flex;flex-direction:column;gap:2px"><b style="font-size:16px">想睡的珍奶 邀你</b><small class="muted">12:30 拉麵職人 · 「我也想吃拉麵」</small></span></div><div class="b2"><button class="b ink sm" data-go="meal-chat">好啊</button><button class="b line sm">這次不了</button></div></div>` +
      `<div class="sec-t">可加入</div><div class="rows">` +
      `<button class="row" data-go="table"><span class="tile">${ic("flag")}</span><span class="tx"><b>12:30 校門口 · 見面再決定</b><small>3/5 人 · 需要我同意</small></span><span class="tag line" style="margin-left:-4px">開放飯局</span></button>` +
      `<button class="row" data-go="ghost-card"><span class="tile">${cr("taro", { size: 44 })}</span><span class="tx"><b>阿哲 想吃拉麵 · 到 13:00</b><small>好友開著想約飯</small></span><span class="tag coral">想約飯</span></button></div>` +
      `<div class="sec-t">飯局與私訊</div><div class="rows">` +
      `<button class="row" data-go="meal"><span class="tile" style="background:var(--c-coral-soft);color:var(--c-coral-hi)">${ic("users")}</span><span class="tx"><b>午餐四人組</b><small>小美：我想吃咖哩</small></span><span class="end"><span class="er"><span class="tag coral">滑選中</span><span class="bdg flat">2</span></span><span>12:05</span></span></button>` +
      `<button class="row" data-go="dm"><span class="tile">${cr("pudding", { size: 44 })}</span><span class="tx"><b>小美</b><small>12:30 在店門口見</small></span><span class="end"><span>11:48</span></span></button>` +
      `<button class="row" data-go="meal-chat">${tf("ramen", 30)}<span class="tx"><b>一起吃 拉麵職人</b><small>阿哲：我先去佔位子</small></span><span class="end"><span class="tag leaf">已決定</span><span>11:58</span></span></button></div>`
  })
});

/* ---- new meal: wheel time + map meeting point ---- */
const SPOTS = [{ n: "校門口", x: 50, y: 52 }, { n: "圖書館前", x: 26, y: 30 }, { n: "夜市入口", x: 76, y: 70 }, { n: "中北路口", x: 72, y: 26 }, { n: "實踐路", x: 22, y: 74 }];
const HOURS = Array.from({ length: 15 }, (_, i) => String(i + 9)), MINS = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));
V5.screen("meal-new", {
  sec: "meals", zh: "發起約飯", en: "New meal", from: "new", tab: null, key: 1,
  changes: [
    "Same flow as v4 (you said the UX is right); only the look changed.",
    "Each question shows your answer as an ink pill on the right, so the plan reads down the right edge: 今天 12:30 · 校門口 · 一起滑 · 2 人.",
    "The time wheel sits straight on the card, like iOS: the picked row is a soft band and there is no beige block around it.",
    "Picked spots and people are ink (picked); the meeting pin stays tomato; LINE 邀請 uses LINE's green."
  ],
  body: () => {
    const bg = V5.bgSrc("town-day");
    return page({
      title: "發起約飯",
      body: `<div class="card"><div class="q-h"><b>幾點？</b><span class="ans" id="t-sum">今天 12:30</span></div>${V5.wheel("wh-t", [{ items: ["今天", "明天"], sel: 0, w: 90 }, { items: HOURS, sel: 3, w: 64 }, { items: MINS, sel: 6, w: 64 }], ["", ":"])}</div>` +
        `<div class="card"><div class="q-h"><b>在哪集合？</b><span class="ans" id="m-sum">校門口</span></div>` +
        `<div id="mini" class="mini-map">${bg ? `<img src="${bg}" alt="">` : ""}` +
        `<div id="mpin" class="mpin"><span class="lbl sel" id="mlbl">校門口</span><span style="color:var(--c-coral-hi);margin-top:-2px">${ic("pin", "ic-l")}</span></div></div>` +
        `<div class="search" style="height:44px;flex:none">${ic("search", "ic-s")}<span>搜尋地點或店家</span></div>` +
        `<div class="chips" data-one>${SPOTS.slice(0, 3).map((s, i) => `<button class="chip sm${i ? "" : " on"}" data-chip data-spot="${i}">${s.n}</button>`).join("")}<button class="chip sm" data-chip>${food("ramen")}選一家店</button></div></div>` +
        `<div class="card"><div class="q-h"><b>吃什麼？</b><span class="ans" id="f-sum">一起滑</span></div><div class="seg" id="f-seg"><button class="on">一起滑</button><button>已經選好店</button></div></div>` +
        `<div class="card"><div class="q-h"><b>跟誰？</b><span class="ans" id="w-sum">2 人</span></div><div class="whos">${["azhe", "mei", "mia"].map((k, i) => `<button class="who${i < 2 ? " on" : ""}" data-who><span class="who-f"><span class="who-in">${cr(PE[k].sp, { size: 58 })}</span><i class="ck">${ic("check", "ic-s")}</i></span>${PE[k].name}</button>`).join("")}` +
        `<button class="who" data-go="guest"><span class="who-f line"><span style="color:#06C755">${ic("link", "ic-l")}</span></span>LINE 邀請</button></div>` +
        `<div class="hr"></div><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-size:15px">也開放給附近的人</span><button class="tog" aria-label="開放給附近的人"></button></div></div>`,
      foot: `<button class="b coral full" data-go="meal">揪起來</button>`
    });
  },
  mount(root, ctx) {
    const sum = root.querySelector("#t-sum");
    V5.mountWheel(root, "wh-t", [{ sel: 0 }, { sel: 3 }, { sel: 6 }], v => { sum.textContent = `${["今天", "明天"][v[0]]} ${HOURS[v[1]]}:${MINS[v[2]]}`; }, ctx);
    const mini = root.querySelector("#mini"), pin = root.querySelector("#mpin"), lab = root.querySelector("#mlbl"), msum = root.querySelector("#m-sum");
    const place = (x, y, n) => { pin.style.left = x + "%"; pin.style.top = y + "%"; lab.textContent = n; msum.textContent = n; };
    mini.addEventListener("click", e => {
      const r = mini.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 100, y = (e.clientY - r.top) / r.height * 100;
      const near = SPOTS.reduce((a, s) => (Math.hypot(s.x - x, s.y - y) < Math.hypot(a.x - x, a.y - y) ? s : a));
      place(x, Math.max(24, y), Math.hypot(near.x - x, near.y - y) < 16 ? near.n : near.n + "附近");
      root.querySelectorAll("[data-spot]").forEach(c => c.classList.toggle("on", SPOTS[+c.dataset.spot] === near && lab.textContent === near.n));
    });
    root.querySelectorAll("[data-spot]").forEach(c => c.addEventListener("click", () => { const s = SPOTS[+c.dataset.spot]; place(s.x, s.y, s.n); }));
    root.querySelectorAll("#f-seg button").forEach(b => b.addEventListener("click", () => { root.querySelector("#f-sum").textContent = b.textContent; }));
    const wsum = root.querySelector("#w-sum");
    root.querySelectorAll("[data-who]").forEach(b => b.addEventListener("click", () => { b.classList.toggle("on"); wsum.textContent = root.querySelectorAll("[data-who].on").length + " 人"; }));
  }
});

/* ---- 一起滑: swiping is the only control; the first card shows the gesture until you touch it ---- */
const DECK = ["curry", "bento", "ramen", "beef", "douhua", "egg"];
const WHY = { curry: "香料味重，加飯免費", bento: "排骨大塊，飯可以加", ramen: "豚骨濃，叉燒厚切", beef: "清燉不油，湯可以續", douhua: "花生豆花，冰的熱的都有", egg: "蛋餅皮酥，奶茶大杯" };
const FRIEND = { curry: ["pudding", "小美也想吃"], ramen: ["taro", "阿哲上週來過"] };
const deckCard = (k, i, enter) => {
  const p = P[k], f = FRIEND[k];
  return `<div class="dk ${i ? "back" + i : "front"}${enter ? " enter" : ""}" data-k="${k}" style="--cat:${V5.catVar(p.cat)};z-index:${10 - i}">` +
    `<span class="dk-stamp yes">想吃</span><span class="dk-stamp no">不想吃</span>` +
    `<div class="dk-hero"><span class="tag dk-cat">${p.cuisine}</span>${f ? `<span class="dk-fr">${cr(f[0], { size: 22 })}${f[1]}</span>` : ""}${food(p.cat, 104)}</div>` +
    `<div class="dk-body"><h3>${p.name}</h3><span class="muted dk-addr">${p.addr || ""}</span>` +
    `<div class="dk-facts"><span>${ic("walk", "ic-s")}<b>${p.walk} 分</b><small>步行</small></span><span>${ic("cash", "ic-s")}<b>${p.price.replace("$", "")}</b><small>價位</small></span><span>${ic("clock", "ic-s")}<b>${p.until}</b><small>營業到</small></span></div>` +
    `<span class="dk-why">「${WHY[k]}」</span><small class="faint">Google ★${p.g} · ${p.gn} 則評論</small></div></div>`;
};
V5.screen("choose", {
  sec: "meals", zh: "一起滑", en: "Choosing where", from: "v3", tab: null, key: 1,
  changes: [
    "Swiping is the control now: the big buttons are gone. The first card shows the gesture (it leans right with 想吃, then left with 不想吃, a hand moving with it) until you touch it.",
    "As you drag, the 想吃 / 不想吃 stamp fades in and the matching label under the deck lights up; let go past the line and the card flies off, the next one steps forward.",
    "The card is centred with even margins, the next cards peek out evenly underneath, and a 6-step bar shows how far you are.",
    "Information is laid out like a ticket: the food on its cuisine colour, the name, then walk · price · open until in three columns, the one-line reason and the rating. A friend who wants it shows on the picture."
  ],
  body: (ctx) => {
    const i = ctx.state.i || 0;
    return page({
      title: "一起滑", right: `<span class="hd-t muted" style="font-size:15px;font-weight:600;text-align:right">${Math.min(i + 1, DECK.length)}/${DECK.length}</span>`,
      body: `<div class="dk-prog">${DECK.map((_, j) => `<i class="${j < i ? "done" : j === i ? "cur" : ""}"></i>`).join("")}</div>` +
        `<div class="deck" id="deck">${DECK.slice(i, i + 3).map((k, j) => deckCard(k, j, !!ctx.state.entered)).join("")}<span class="dk-hand">${V5.HAND}</span></div>` +
        `<div class="dk-hint"><span class="h-no">${ic("back", "ic-s")}不想吃</span><span class="h-mid">左右滑</span><span class="h-yes">想吃${ic("chev", "ic-s")}</span></div>` +
        `<p class="cap">大家各自滑，滑完才看得到結果</p>`
    });
  },
  mount(root, ctx) {
    const deck = root.querySelector("#deck"), top = deck.querySelector(".dk.front"), hint = root.querySelector(".dk-hint");
    const hNo = hint.querySelector(".h-no"), hYes = hint.querySelector(".h-yes"), hand = deck.querySelector(".dk-hand");
    if (!top) return;
    const yes = top.querySelector(".dk-stamp.yes"), no = top.querySelector(".dk-stamp.no");
    let teaching = false;
    const stopTeach = () => { if (!teaching) return; teaching = false; top.classList.remove("teach"); hint.classList.remove("teach"); hand.remove(); V5.deckTaught = true; };
    if (!V5.deckTaught && !ctx.state.i) { teaching = true; top.classList.add("teach"); hint.classList.add("teach"); ctx.timer(stopTeach, 6600); } else hand.remove();
    const fly = dir => {
      top.style.transition = "transform .32s cubic-bezier(.5,0,.75,.4), opacity .32s";
      top.style.transform = `translateX(${dir * 520}px) rotate(${dir * 22}deg)`; top.style.opacity = "0";
      (dir > 0 ? hYes : hNo).classList.add("lit");
      ctx.timer(() => { ctx.state.i = (ctx.state.i || 0) + 1; ctx.state.entered = true; if (ctx.state.i >= DECK.length) { V5.go("deck-strip"); return; } V5.render("choose", { keep: true }); }, 280);
    };
    let x0 = null, dx = 0, sc = 1;
    top.addEventListener("pointerdown", e => { stopTeach(); x0 = e.clientX; dx = 0; sc = top.getBoundingClientRect().width / top.offsetWidth || 1; top.setPointerCapture(e.pointerId); top.style.transition = "none"; top.classList.add("drag"); });
    top.addEventListener("pointermove", e => {
      if (x0 === null) return;
      dx = (e.clientX - x0) / sc;
      top.style.transform = `translateX(${dx}px) rotate(${dx / 16}deg)`;
      const t = Math.min(1, Math.abs(dx) / 90);
      yes.style.opacity = dx > 0 ? t : 0; no.style.opacity = dx < 0 ? t : 0;
      hYes.classList.toggle("lit", dx > 45); hNo.classList.toggle("lit", dx < -45);
    });
    const end = () => {
      if (x0 === null) return; x0 = null; top.classList.remove("drag");
      if (Math.abs(dx) > 90) { fly(Math.sign(dx)); return; }
      top.style.transition = "transform .32s cubic-bezier(.2,.9,.3,1.25)"; top.style.transform = "";
      yes.style.opacity = no.style.opacity = 0; hYes.classList.remove("lit"); hNo.classList.remove("lit");
    };
    top.addEventListener("pointerup", end); top.addEventListener("pointercancel", end);
    hNo.addEventListener("click", () => { stopTeach(); fly(-1); });
    hYes.addEventListener("click", () => { stopTeach(); fly(1); });
  }
});

V5.screen("meal", {
  sec: "meals", zh: "飯局", en: "The meal page", from: "v3", tab: null, key: 1,
  changes: ["v3's tomato outline is back on the left edge of the state card (tomato = 滑選中).", "Picked chips are ink (black), as on v3."],
  body: () => page({
    title: "午餐四人組", right: V5.rb("dots", 'aria-label="更多"'),
    body: `<div class="card st st-choose"><div style="display:flex;align-items:center;gap:8px"><span class="tag coral">滑選中</span><b style="font-size:16px">12:10 · 校門口</b><span class="muted" style="margin-left:auto;font-size:13px">3/4 人滑完</span></div>` +
      `<span class="lab">想吃什麼？</span><div class="chips">${["拉麵", "便當", "咖哩", "小吃", "甜的"].map(t => `<button class="chip sm" data-chip>${t}</button>`).join("")}<button class="chip sm on" data-chip>都可以</button></div>` +
      `<span class="lab">預算</span><div class="chips" data-one><button class="chip sm" data-chip>$100 內</button><button class="chip sm" data-chip>$200 內</button><button class="chip sm on" data-chip>都可以</button></div>` +
      `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;text-align:center;font-size:13px;font-weight:600">${[["pig", "小晴", "✓"], ["pudding", "小美", "✓"], ["corn", "Mia", "✓"], ["taro", "阿哲", "5/8"]].map(([s, n, st]) => `<span style="display:flex;flex-direction:column;align-items:center;gap:2px">${cr(s, { size: 50 })}${n}<small style="color:${st === "✓" ? "var(--c-leaf-text)" : "var(--c-ink-3)"};font-weight:700">${st}</small></span>`).join("")}</div>` +
      `<div style="display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center"><button class="b coral" data-go="choose">開始滑</button><button class="link" data-go="deck-strip">現在決定</button></div></div>` +
      `<div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><b>飯局聊天</b><span class="muted" style="font-size:13px">11:52</span></div><div class="chat">${msg("mei", "我想吃咖哩")}${msg("me", "先滑一輪，人到了再決定")}</div>` +
      `<button class="b line full sm" data-go="meal-chat">${ic("msg", "ic-s")}打開聊天<span class="bdg flat">2</span></button></div>`
  })
});

V5.screen("deck-strip", {
  sec: "meals", zh: "滑完了", en: "Deck finished", from: "v3", tab: null,
  changes: ["「等 阿哲 滑完」 ends in animated dots (…), so it reads as still waiting; the 5/8 count stays on 阿哲's chip.", "Places use their cuisine tints; the leader stays leaf."],
  body: () => {
    const rows = [["curry", ["pig", "pudding", "corn"]], ["bento", ["pig", "corn"]], ["ramen", ["pudding"]]];
    return page({
      title: "一起滑",
      body: `<div class="card"><h2 class="big-t" style="font-size:26px">你滑完了</h2><span class="muted" style="font-size:14px;margin-top:-6px;display:inline-flex;align-items:center">等 阿哲 滑完${V5.waitDots}</span>` +
        `<div class="chips">${[["小晴", 1], ["小美", 1], ["Mia", 1], ["阿哲", 0]].map(([n, d]) => `<span class="tag${d ? " leaf" : ""}">${n} ${d ? "✓" : "5/8"}</span>`).join("")}</div></div>` +
        `<div class="sec-t">最多人想吃</div><div class="rows">${rows.map(([k, who], i) => `<div class="row${i === 0 ? " lead" : ""}">${i === 0 ? `<span class="tile" style="background:var(--c-card)">${food(P[k].cat, 32)}</span>` : tf(P[k].cat, 32)}<span class="tx"><b>${P[k].name}</b><span class="faces" style="margin-top:2px">${who.map(s => face(s)).join("")}</span></span><span style="display:flex;align-items:center;gap:4px;font-weight:700;font-size:17px;color:${i === 0 ? "var(--c-leaf-text)" : "var(--c-ink-2)"}">${ic("bowl", "ic-s")}${who.length}</span></div>`).join("")}</div>` +
        `<p class="cap">12:10 沒有全員想吃的店，就吃最多人想吃的那家</p>`,
      foot: `<button class="b coral full" data-go="deck-win">現在決定</button><button class="b line full" data-go="roulette">等大家滑完</button>`
    });
  }
});

V5.screen("deck-win", {
  sec: "meals", zh: "全員想吃", en: "Everyone wants it", from: "v3", tab: null, key: 1,
  changes: ["Layout unchanged (you said ok); colours from the new system.", "「就吃 巷口咖哩！」 is optically centred."],
  body: () => page({
    title: "一起滑",
    body: `<div class="card" style="align-items:center;text-align:center;gap:10px;padding:22px 16px"><span style="color:var(--c-coral-text);font-weight:700;font-size:14px">${bang("全員想吃！")}</span><h2 class="big-t" style="font-size:30px">${bang("就吃 巷口咖哩！")}</h2>` +
      `<div style="display:flex;gap:6px;justify-content:center">${["pig", "pudding", "corn", "taro"].map((s, i) => `<div class="hop" style="animation-delay:${i * .12}s">${cr(s, { size: 66 })}</div>`).join("")}</div><span class="muted" style="font-size:14px">12:10 校門口集合，一起走 4 分</span></div>` +
      `<div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><b>接下來</b><span class="muted" style="font-size:13px">步行 4 分</span></div><span style="font-size:14px">小美 3 分 · 阿哲 5 分 · <span class="open-t">Mia 已到 ✓</span></span><button class="b line full sm">我到了</button></div>`,
    foot: `<button class="b ink full" data-go="map-nav">一起走過去</button><button class="b line full">分享到 LINE</button>`
  })
});

/* ---- tie: 平手 → 3-2-1 → the strip spins and ticks → the winner pops ---- */
V5.screen("roulette", {
  sec: "meals", zh: "平手轉盤", en: "Tie roulette", from: "v3", tab: null, key: 1,
  changes: [
    "It says what's coming: on 平手 a 3-2-1 countdown runs next to 「轉盤決定」 (with a 現在轉 button), and the two places take turns glowing, so nobody wonders what happens next.",
    "The spin has weight: it starts fast with a motion blur, the pointer ticks at every card, and it eases onto the winner.",
    "The winner pops with a small burst, then the plan and 出發. 再看一次 replays the whole thing.",
    "Same result on every phone, said once under the countdown."
  ],
  body: () => page({
    title: "一起滑",
    body: `<div class="rl">` +
      `<div class="card rl-s" data-st="0" style="align-items:center;text-align:center;padding:22px 16px"><span class="tag coral">平手</span><h2 class="big-t" style="font-size:27px">兩家一樣多人想吃</h2>` +
      `<div class="rl-two">${["curry", "bento"].map((k, i) => `<div class="rl-cand" style="animation-delay:${i * .6}s">${tf(P[k].cat, 46, { cls: "l" })}<b>${P[k].name}</b><span class="muted" style="font-size:13px;display:inline-flex;align-items:center;gap:3px">${ic("bowl", "ic-s")}2 人</span></div>`).join(`<span class="rl-vs">VS</span>`)}</div>` +
      `<div class="rl-count"><span class="rl-ring"><svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="22" fill="none" stroke="var(--c-line)" stroke-width="4"/><circle class="rl-arc" cx="26" cy="26" r="22" fill="none" stroke="var(--c-coral-hi)" stroke-width="4" stroke-linecap="round" stroke-dasharray="138.2" stroke-dashoffset="138.2"/></svg><b id="rl-n">3</b></span>` +
      `<span class="rl-ct"><b>轉盤決定</b><small class="muted">每支手機轉出來都一樣</small></span><button class="b ink sm" data-act="spin-now">現在轉</button></div></div>` +
      `<div class="card rl-s" data-st="1" hidden style="padding:20px 0 22px;overflow:hidden;align-items:center"><span class="lab">轉盤決定中…</span><div class="rl-win"><span class="rl-ptr"></span>` +
      `<div class="rl-strip" id="strip">${Array.from({ length: 18 }, (_, i) => { const k = i % 2 ? "bento" : "curry"; return `<div class="rl-it" style="--cat:${V5.catVar(P[k].cat)}">${food(P[k].cat, 54)}<b>${P[k].name}</b></div>`; }).join("")}</div><div class="rl-frame"></div></div></div>` +
      `<div class="rl-s" data-st="2" hidden style="display:flex;flex-direction:column;gap:12px"><div class="card rl-res"><div class="rl-burst" aria-hidden="true">${Array.from({ length: 16 }, (_, i) => `<i style="--a:${(i * 22.5).toFixed(1)}deg;--d:${58 + (i % 3) * 16}px"></i>`).join("")}</div>` +
      `${tf("bento", 64, { cls: "l", style: "width:96px;height:96px;border-radius:28px" })}<h2 class="big-t" style="font-size:30px">${bang("就吃 阿嬤便當！")}</h2><span class="muted" style="font-size:14px">12:10 校門口集合，一起走 6 分</span><button class="b ink full" data-go="map-nav">出發</button></div>` +
      `<div class="card"><div style="display:flex;justify-content:space-between"><b>接下來</b><span class="muted" style="font-size:13px">步行 6 分</span></div><span style="font-size:14px">小美 3 分 · 阿哲 5 分 · <span class="open-t">Mia 已到 ✓</span></span></div><button class="link q" data-act="replay" style="align-self:center">再看一次</button></div></div>`
  }),
  mount(root, ctx) {
    const show = n => root.querySelectorAll(".rl-s").forEach(s => { s.hidden = +s.dataset.st !== n; });
    const strip = root.querySelector("#strip"), ptr = root.querySelector(".rl-ptr"), nEl = root.querySelector("#rl-n"), arc = root.querySelector(".rl-arc");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, cd = 0, stage = 0;
    ctx.on(() => { cancelAnimationFrame(raf); clearInterval(cd); });
    const spin = () => {
      if (stage !== 0) return; stage = 1; clearInterval(cd); show(1);
      const W = 140, GAP = 10, PITCH = W + GAP, LAND = 15;
      const win = strip.parentElement.clientWidth, x1 = win / 2 - (10 + LAND * PITCH + W / 2);
      const D = reduce ? 1 : 3600, t0 = performance.now();
      let last = -1, lastX = 0;
      const ease = t => 1 - Math.pow(1 - t, 4);
      const frame = now => {
        const t = Math.min(1, (now - t0) / D), x = x1 * ease(t);
        strip.style.transform = `translateX(${x.toFixed(1)}px)`;
        const v = Math.abs(x - lastX); lastX = x;
        strip.style.filter = v > 7 ? `blur(${Math.min(3, v / 9).toFixed(1)}px)` : "none";
        const idx = Math.floor((win / 2 - x - 10 + GAP / 2) / PITCH);
        if (idx !== last) { last = idx; ptr.classList.remove("tick"); void ptr.offsetWidth; ptr.classList.add("tick"); }
        if (t < 1) raf = requestAnimationFrame(frame);
        else { strip.style.filter = "none"; root.querySelectorAll(".rl-it")[LAND].classList.add("won"); ctx.timer(() => { stage = 2; show(2); }, 700); }
      };
      raf = requestAnimationFrame(frame);
    };
    const run = () => {
      cancelAnimationFrame(raf); clearInterval(cd); stage = 0; show(0);
      strip.style.transform = "translateX(0)"; strip.style.filter = "none";
      root.querySelectorAll(".rl-it.won").forEach(e => e.classList.remove("won"));
      let n = 3; nEl.textContent = n;
      arc.style.transition = "none"; arc.style.strokeDashoffset = "138.2"; void arc.getBoundingClientRect();
      arc.style.transition = "stroke-dashoffset 3s linear"; arc.style.strokeDashoffset = "0";
      cd = setInterval(() => { n -= 1; if (n <= 0) { spin(); return; } nEl.textContent = n; nEl.classList.remove("popin"); void nEl.offsetWidth; nEl.classList.add("popin"); }, 1000);
    };
    root.querySelector("[data-act=spin-now]").addEventListener("click", spin);
    root.querySelector("[data-act=replay]").addEventListener("click", run);
    run();
  }
});

V5.screen("guest", {
  sec: "meals", zh: "LINE 訪客", en: "LINE guest", from: "v3", tab: null, key: 1,
  changes: ["Layout unchanged (you said ok); colours from the new system."],
  body: () => `<div class="pg"><div style="display:flex;justify-content:center;padding:8px 0 4px"><span class="tag leaf" style="height:28px;font-size:13px;padding:0 12px">${ic("bowl", "ic-s")} BiteMap</span></div>` +
    `<div class="pg-sc" style="justify-content:center;gap:16px;padding-bottom:40px"><div class="card" style="align-items:center;text-align:center;gap:10px;padding:24px 18px">${cr("pig", { size: 110, cls: "bob" })}<h1 class="big-t" style="font-size:28px">小晴 揪你吃午餐</h1>` +
    `<span class="muted" style="font-size:15px">12:10 · 校門口集合 · 見面再一起決定</span><div style="display:flex;align-items:center;gap:8px;font-size:14px" class="muted"><span class="faces">${face("pudding")}${face("taro")}</span>小美、阿哲 也在</div></div>` +
    `<label class="lab" for="g-nick" style="margin-bottom:-8px">你的暱稱</label><div class="field"><input id="g-nick" value="Mia" maxlength="12"></div>` +
    `<button class="b coral full" data-go="choose">開始滑</button><p class="cap">不用註冊、不用手機號碼</p></div></div>`
});

V5.screen("meal-chat", {
  sec: "meals", zh: "飯局聊天", en: "Meal chat", from: "mix", tab: null, key: 1,
  changes: [
    "The plan is a white band under the title, so it stands apart from both the title and the chat (the mint band used to melt into the header).",
    "已決定 is a solid leaf badge (decided = leaf everywhere); 阿哲's 已到 chip is leaf too, the others stay neutral.",
    "Share-location in the input bar is sky, the privacy colour. Quick replies are plain chips; 我到了 carries a leaf check."
  ],
  body: () => `<div class="pg"><header class="hd"><button class="rb" data-back aria-label="返回">${ic("back")}</button><div class="hd-t">一起吃 拉麵職人</div>${V5.rb("dots", 'aria-label="更多"')}</header>` +
    `<div class="plan"><div class="plan-r1">${tf("ramen", 28, { cls: "m" })}<h2 class="big-t">拉麵職人</h2><span class="tag solid-leaf">${ic("check", "ic-s")}已決定</span></div>` +
    `<div class="plan-r2"><span>今天 12:30 · 5 人 · 步行 4 分</span><button class="b ink sm" data-go="map-nav">${ic("turn", "ic-s")}導航</button></div>` +
    `<div class="chips"><span class="eta">${cr("pudding", { size: 20 })}小美 3 分</span><span class="eta ok">${cr("taro", { size: 20 })}阿哲 已到 ✓</span><span class="eta">${cr("corn", { size: 20 })}Mia 路上</span></div></div>` +
    `<div class="pg-sc" style="padding-top:14px"><div class="chat"><span class="sys">今天 11:58</span>${msg("azhe", "我先去佔位子，12:20 到")}${msg("me", "好，我 12:25 左右到")}<span class="sys leaf">${ic("check", "ic-s")}阿哲 到了</span>${msg("mei", "幫我點一碗豚骨")}${msg("mia", "我在路上，五分鐘")}</div></div>` +
    `<div class="sugg">${["我到了", "等我 5 分", "幫我點", "好啊", "在門口"].map((t, i) => `<button class="chip sm"${i ? "" : ' data-go="chengju"'}>${i ? "" : `<span style="color:var(--c-leaf);display:inline-flex">${ic("check", "ic-s")}</span>`}${t}</button>`).join("")}</div>` +
    `<div class="inputbar"><button class="ib loc" data-go="precise" aria-label="分享位置">${ic("pin")}</button><label class="fld"><input id="mc-in" placeholder="說點什麼…"></label><button class="ib coral" aria-label="送出">${ic("send")}</button></div><div style="height:22px;background:var(--c-card)"></div></div>`
});

V5.screen("table", {
  sec: "meals", zh: "開放飯局", en: "Open table", from: "v3", tab: null, key: 1,
  changes: ["Layout unchanged (you said ok); colours from the new system.", "The host's rules (需要我同意, 限女生) are sky tags, the privacy/safety colour."],
  body: () => page({
    title: "開放飯局", right: V5.rb("dots", 'aria-label="更多"'),
    body: `<div class="card" style="flex-direction:row;align-items:center;gap:12px"><span class="tile l">${cr("bun", { size: 62 })}</span><span style="flex:1;display:flex;flex-direction:column;gap:3px"><b style="font-size:17px">害羞的蛋餅</b><small class="muted">巷口常客 · 赴約 5/5 · ${ic("cap", "ic-s")} 同校</small></span><span class="tag ink">主揪</span></div>` +
      `<div class="chips"><span class="tag">早餐</span><span class="tag">甜點</span></div>` +
      `<div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><b style="font-size:17px">12:30 · 校門口集合</b><b style="color:var(--c-leaf-text)">3/5 人</b></div><span class="muted" style="font-size:14px;margin-top:-8px">見面再決定吃什麼</span>` +
      `<div style="display:flex;justify-content:center;gap:8px">${[["bun", "主揪"], ["pudding", "匿名食靈"], ["tomato", "匿名食靈"], [null, "空位"], [null, "空位"]].map(([s, n]) => `<span style="width:62px;height:76px;border-radius:16px;${s ? "background:var(--c-leaf-soft);border:1.5px solid var(--c-leaf-line)" : "border:1.5px dashed var(--c-line-2)"};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:11.5px;font-weight:650;color:${s ? "var(--c-leaf-text)" : "var(--c-ink-3)"}">${s ? cr(s, { size: 40 }) : ic("plus")}${n}</span>`).join("")}</div>` +
      `<div class="chips"><span class="tag sky">需要我同意</span><span class="tag sky">限女生</span></div></div>`,
    foot: `<button class="b coral full" id="t-join">我也要加入</button><p class="cap">加入後，大家會看到你的名字和食靈</p>`
  }) + `<div id="t-ack" hidden><div class="scrim" data-act="ack-x"></div><div class="modal notab bot anim-up"><h2 class="big-t" style="font-size:24px">見面之前</h2>` +
    `<div style="display:flex;flex-direction:column;gap:10px;font-size:15px">${["在公開的地方見面", "加入後才看得到名字和聊天", "LINE ID 會先隱藏，一起蓋章後才顯示"].map((t, i) => `<div style="display:flex;gap:10px;align-items:center"><span style="width:24px;height:24px;border-radius:50%;background:var(--c-sky-soft);color:var(--c-sky-text);display:grid;place-items:center;font-size:12px;font-weight:700;flex:none">${i + 1}</span>${t}</div>`).join("")}</div>` +
    `<button class="b coral full" data-act="ack">我知道了，加入</button></div></div>`,
  mount(root) {
    const btn = root.querySelector("#t-join"), box = root.querySelector("#t-ack");
    const joined = () => { btn.textContent = "已送出 · 等主揪同意"; btn.className = "b leaf full"; };
    btn.addEventListener("click", () => { if (V5.ackTable) joined(); else box.hidden = false; });
    root.querySelector("[data-act=ack]").addEventListener("click", () => { V5.ackTable = true; box.hidden = true; joined(); });
    root.querySelector("[data-act=ack-x]").addEventListener("click", () => { box.hidden = true; });
  }
});

/* ---- 成局: v2 exactly (screens-me.js:130-190, me.css:90-127/306-361) ---- */
V5.screen("chengju", {
  sec: "meals", zh: "成局", en: "Ate together", from: "v2", tab: null, key: 1, base: "meal-chat",
  changes: [
    "v2's 成局 card, as you asked: the round table with five slowly turning plates, everyone's 食靈 hopping around it with a ✓, 成局！, 每人 +40 Bites, 存團照 / 分享 and the closing line.",
    "「成局！」 is optically centred, so the ！ no longer pulls it left."
  ],
  body: () => {
    const seats = [["pig", "小晴"], ["taro", "阿哲"], ["pudding", "小美"], ["corn", "Mia"], ["tomato", "凱文"]], R = 96;
    const players = seats.map(([k, n], i) => { const a = (-90 + i * 72) * Math.PI / 180; return `<li class="cj-seat" style="left:calc(50% + ${(Math.cos(a) * R).toFixed(1)}px);top:calc(50% + ${(Math.sin(a) * R).toFixed(1)}px);--d:${(i * .22).toFixed(2)}s"><span class="cj-hop">${cr(k, { size: 46 })}</span><b>${n}<span class="cj-tick">✓</span></b></li>`; }).join("");
    const dots = ["var(--c-coral-hi)", "var(--c-butter)", "var(--c-leaf)", "#4EA397", "#B18BDD"];
    let plates = ""; for (let i = 0; i < 5; i++) plates += `<g transform="rotate(${i * 72} 100 100)"><circle cx="100" cy="48" r="14" fill="var(--c-card)" stroke="var(--c-line)"/><circle cx="100" cy="48" r="5.6" fill="${dots[i]}"/></g>`;
    return `<div class="modal cj anim-up"><div class="cj-top"><span class="tag butter">一起吃飯</span><button class="cj-x" data-back aria-label="關閉">${ic("x", "ic-s")}</button></div>` +
      `<div class="cj-stage"><div class="cj-table"><svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="92" fill="var(--c-inset)"/><circle cx="100" cy="100" r="92" fill="none" stroke="var(--c-line)"/><circle cx="100" cy="100" r="64" fill="var(--c-card)" opacity=".5"/><g class="cj-lazy">${plates}</g><circle cx="100" cy="100" r="15" fill="var(--c-card)" stroke="var(--c-line)"/></svg></div><ul class="cj-seats">${players}</ul></div>` +
      `<h3 class="cj-t">${bang("成局！")}</h3><p class="cj-sub">5 人都到了 · 拉麵職人</p><p style="margin:2px 0"><span class="tag butter">每人 +40 Bites</span></p>` +
      `<div class="cj-act"><button class="b coral">存團照</button><button class="b line">分享</button></div><p class="cap">這次沒到也沒關係，下次一起！</p></div>`;
  }
});
})();
