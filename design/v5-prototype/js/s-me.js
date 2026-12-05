/* v5 "mine" screens (me, Bites, card, passport, wardrobe, level up, rankings, settings) and onboarding. */
(() => {
"use strict";
const V5 = window.V5, { ic, cr, food, face, page, coin, esc, tf, bang } = V5, P = V5.PLACES, PE = V5.PEOPLE, ME = V5.ME;

V5.screen("me", {
  sec: "me", zh: "我的", en: "Mine", from: "v2", tab: "me", key: 1,
  changes: ["Your 食靈 is centred in the circle (it sat low and was cut off at the bottom).", "Level progress is butter, the rewards colour, so the ring, the level bar and the Bites card read as one family; the header card is plain white so it doesn't melt into the Bites card.", "Tile icons follow the colours: privacy and safety are sky, 換裝 (spending Bites) is butter."],
  body: () => {
    const pct = ME.xp / ME.xpMax;
    const tile = (icon, t, s, go, extra = "") => `<button class="card tight" data-go="${go}" style="align-items:flex-start;text-align:left;gap:6px"><span class="tile" style="width:40px;height:40px;border-radius:12px">${icon}</span>${extra}<b style="font-size:15px">${t}</b><small class="muted">${s}</small></button>`;
    return page({
      title: "我的", back: false, right: V5.rb("gear", 'data-go="settings" aria-label="設定"'), tab: true,
      body: `<div class="card" style="align-items:center;text-align:center;gap:6px">` +
        `<div style="position:relative;width:150px;height:150px;display:grid;place-items:center">${V5.ring(pct, 150, "var(--c-butter-deep)")}<div style="width:120px;height:120px;border-radius:50%;background:var(--c-butter-soft);display:grid;place-items:center"><div style="transform:translateY(-10px)">${cr(ME.sp, { size: 92 })}</div></div></div>` +
        `<h2 class="big-t" style="font-size:30px">${ME.name}</h2><small class="muted">@${ME.handle} · ${ic("cap", "ic-s")} ${ME.school}</small>` +
        `<div style="width:100%;display:flex;flex-direction:column;gap:6px;margin-top:6px"><div style="display:flex;justify-content:space-between;font-size:13px"><b>Lv.${ME.lv} · ${ME.title}</b><span class="muted" style="font-variant-numeric:tabular-nums">${ME.xp}/${ME.xpMax.toLocaleString()}</span></div><div class="prog butter"><i style="width:${(pct * 100).toFixed(0)}%"></i></div></div></div>` +
        `<button class="card" data-go="bites" style="flex-direction:row;align-items:center;justify-content:space-between;background:var(--c-butter-soft);box-shadow:none;border:1.5px solid var(--c-butter-line);text-align:left"><span style="display:flex;flex-direction:column;gap:2px"><b style="font-size:16px">Bites</b><small style="color:var(--c-butter-text)">今天 +${ME.today} · 用來換裝</small></span><span style="display:flex;align-items:center;gap:8px;font:400 34px/1 var(--f-disp)">${coin(1)}${ME.bites.toLocaleString()}</span></button>` +
        `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">` +
        tile(`<span style="color:var(--c-butter-text)">${ic("star")}</span>`, "美食名片", `Lv.${ME.lv} ${ME.title}`, "bitecard") +
        tile(`<span class="faces">${face("taro")}${face("pudding")}</span>`, "好友 4", "一起吃過 3 位", "friends") +
        tile(food("ramen", 26), "美食護照", "21/140", "passport") +
        tile(`<span style="color:var(--c-butter-text)">${ic("hanger")}</span>`, "換裝", "3 件現在就能解鎖", "wardrobe") +
        tile(`<span style="color:var(--c-sky)">${ic("eye")}</span>`, "誰看得到我", "匿名食靈", "visibility") +
        tile(`<span style="color:var(--c-sky)">${ic("shield")}</span>`, "安全中心", "隨時隱身、檢舉", "safety") + `</div>`
    });
  }
});

V5.screen("bites", {
  sec: "me", zh: "Bites", en: "Bites", from: "new", tab: "me", key: 1,
  changes: ["Layout unchanged (you said ok); colours from the new system."],
  body: (ctx) => {
    const done = !!ctx.state.checked, bal = ME.bites + (done ? 10 : 0);
    const days = [10, 10, 10, 10, 10, 10, 50];
    return page({
      title: "Bites", tab: true,
      body: `<div class="card" style="align-items:center;text-align:center;gap:8px;padding:22px 16px"><span style="display:flex;align-items:center;gap:10px;font:400 44px/1 var(--f-disp)">${coin(1)}<span id="b-bal">${bal.toLocaleString()}</span></span><small class="muted">今天已賺 ${ME.today + (done ? 10 : 0)} / 100</small><div class="prog" style="width:70%"><i style="width:${ME.today + (done ? 10 : 0)}%;background:var(--c-butter)"></i></div></div>` +
        `<div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><b>每日簽到</b><span class="muted" style="font-size:13px">連續第 5 天</span></div>` +
        `<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px">${days.map((b, i) => { const st = i < 4 || (i === 4 && done) ? "done" : i === 4 ? "today" : ""; return `<span style="display:flex;flex-direction:column;align-items:center;gap:4px;padding:8px 0;border-radius:12px;font-size:12px;font-weight:650;${st === "done" ? "background:var(--c-butter-soft);color:var(--c-butter-text)" : st === "today" ? "border:2px solid var(--c-butter);color:var(--c-ink)" : "background:var(--c-inset);color:var(--c-ink-3)"}">${st === "done" ? ic("check", "ic-s") : coin()}+${b}<small style="font-weight:500">${i === 4 ? "今天" : "第" + (i + 1) + "天"}</small></span>`; }).join("")}</div>` +
        `<button class="b ${done ? "leaf" : "coral"} full" id="b-check"${done ? " disabled" : ""}>${done ? "今天簽到了" : "簽到 +10"}</button></div>` +
        `<div class="sec-t">怎麼賺</div><div class="rows">${[["stamp", "蓋章（待滿 3 分鐘）", "+30", "一天最多 4 次"], ["users", "成局（一起吃到）", "+40", "每位到場的人"], ["sparkle", "第一次去新店", "+20", ""], ["edit", "寫一句留言", "+5", ""], ["star", "升級", "+100", ""]].map(([i, t, b, s]) => `<div class="row"><span class="tile" style="width:40px;height:40px;color:var(--c-butter-text);background:var(--c-butter-soft)">${ic(i)}</span><span class="tx"><b style="font-size:15px">${t}</b>${s ? `<small>${s}</small>` : ""}</span><b style="color:var(--c-butter-text)">${b}</b></div>`).join("")}</div>` +
        `<div class="sec-t">換什麼<span>換裝</span></div><button class="card" data-go="wardrobe" style="flex-direction:row;gap:10px;align-items:center;text-align:left">${[["hat", (wList("hats")[1] || [])[0]], ["hat", (wList("hats")[2] || [])[0]], ["acc", (wList("accs")[0] || [])[0]]].map(([k, id]) => `<span class="tile" style="width:56px;height:56px">${cr("pig", { size: 52, hat: k === "hat" ? id : undefined, acc: k === "acc" ? id : undefined })}</span>`).join("")}<span style="flex:1;display:flex;flex-direction:column;gap:2px;margin-left:4px"><b>帽子、配件、配色</b><small class="muted">200–600 Bites</small></span>${ic("chev", "faint")}</button>` +
        `<p class="cap">Bites 不影響排行榜，也不能換現金</p>`
    });
  },
  mount(root, ctx) { const b = root.querySelector("#b-check"); if (b) b.addEventListener("click", () => { ctx.state.checked = true; V5.render("bites", { keep: true }); }); }
});

V5.screen("bitecard", {
  sec: "me", zh: "美食名片", en: "Food card", from: "v2", tab: "me", key: 1,
  changes: ["Not reviewed in v4. Colours from the new system: the level reads in butter (rewards)."],
  body: () => page({
    title: "美食名片", tab: true,
    body: `<div class="seg"><button class="on">我的</button><button>阿哲</button></div>` +
      `<div class="card" style="background:linear-gradient(160deg,var(--c-coral-soft),var(--c-card) 45%);gap:14px"><div style="display:flex;justify-content:space-between;align-items:center"><small class="muted" style="font-weight:650">BiteMap 美食名片</small><span class="tag butter">Lv.${ME.lv}</span></div>` +
      `<div style="display:flex;gap:14px;align-items:center"><span style="width:78px;height:78px;border-radius:50%;border:3px solid var(--c-leaf);background:var(--c-card);display:grid;place-items:end center;overflow:hidden;flex:none">${cr(ME.sp, { size: 76, style: "margin-bottom:-6px" })}</span><span style="display:flex;flex-direction:column;gap:3px"><b style="font:400 26px/1.1 var(--f-disp)">${ME.name}</b><small class="muted">@${ME.handle} · ${ic("cap", "ic-s")} ${ME.school}</small><b style="color:var(--c-butter-text);font-size:14px">Lv.${ME.lv} ${ME.title}</b></span></div>` +
      `<div class="chips"><span class="tag">拉麵派</span><span class="tag">宵夜型</span><span class="tag">甜點胃</span></div><div class="hr" style="border-top:1px dashed var(--c-line-2);background:none"></div>` +
      `<div style="display:grid;grid-template-columns:repeat(3,1fr);text-align:center">${[["48", "印章"], ["11", "料理"], ["9", "成局"]].map(([n, t]) => `<span><b style="font:400 26px/1.1 var(--f-disp);display:block">${n}</b><small class="muted">${t}</small></span>`).join("")}</div></div>` +
      `<button class="b coral full">${ic("share", "ic-s")}分享月食記</button><p class="cap">陌生人只看得到料理標籤</p>`
  })
});

V5.screen("passport", {
  sec: "me", zh: "美食護照", en: "Passport", from: "v2", tab: "me",
  changes: ["Layout unchanged (you said ok). Stamps and the stamp count are tomato (stamp ink); the progress to each unlock is butter (rewards)."],
  body: () => {
    const got = ["ramen", "noodles", "dessert", "breakfast", "bento", "drink", "snack", "ramen", "coffee", "dessert", "curry", "ramen", "noodles", "dessert", "breakfast", "bento", "drink", "snack", "ramen", "coffee", "dessert"];
    return page({
      title: "美食護照", tab: true,
      body: `<div class="card" style="background:linear-gradient(120deg,var(--c-coral-soft),var(--c-card) 60%)"><div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-size:17px">中原商圈</b><span style="font:400 30px/1 var(--f-disp)">21<small class="muted" style="font-size:15px">/140</small></span></div><div class="prog coral"><i style="width:15%"></i></div><small class="muted">最近蓋的 21 家 · 還有 119 家在附近等你</small></div>` +
        `<div class="card"><b style="font-size:17px">印章</b><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:7px">${Array.from({ length: 30 }, (_, i) => i < got.length ? `<span style="aspect-ratio:1;border-radius:12px;background:var(--c-coral-soft);display:grid;place-items:center">${food(got[i], 30)}</span>` : `<span style="aspect-ratio:1;border-radius:12px;border:1.5px dashed var(--c-line-2)"></span>`).join("")}</div></div>` +
        `<div class="card"><b style="font-size:17px">料理裝備</b>${[["拉麵", 2, "拉麵碗帽"], ["甜點", 2, "甜點帽"], ["咖啡", 1, "咖啡杯帽"]].map(([c, n, u]) => `<div style="display:flex;flex-direction:column;gap:6px"><div style="display:flex;justify-content:space-between;font-size:14px"><b>${c} ${n}/3</b><span class="muted">解鎖 ${u}</span></div><div class="prog butter"><i style="width:${n / 3 * 100}%"></i></div></div>`).join("")}</div>`
    });
  }
});

/* ---- wardrobe: v3 look, unlock with Bites or by playing ---- */
const W_FALLBACK = { colours: [["base", "原味"], ["douhua", "豆花色"], ["matcha", "抹茶"], ["taro", "芋泥"], ["choco", "巧克力"], ["sesame", "芝麻"]], hats: [["ramen", "拉麵碗帽"], ["chef", "廚師帽"], ["leaf", "嫩芽"]], accs: [["chopsticks", "筷子"], ["scarf", "圍巾"]] };
const wList = k => { const m = V5.man && V5.man.creatures; const L = m && m[k]; return L && L.length ? L.map(x => [x.id, x.zh || x.id]) : W_FALLBACK[k]; };
const price = (kind, i) => kind === "species" ? (i === 0 ? 0 : i === 3 ? "成局 5 次" : 600) : kind === "colours" ? (i === 0 ? 0 : i === 2 ? "吃 5 家甜點" : 300) : kind === "hats" ? (i === 0 ? 0 : i === 1 ? 450 : "拉麵 3/3") : (i === 0 ? 250 : 400);
V5.screen("wardrobe", {
  sec: "me", zh: "換裝", en: "Wardrobe", from: "v3", tab: "me", key: 1,
  changes: ["Layout unchanged (you said ok); colours from the new system."],
  body: (ctx) => {
    const st = ctx.state, tab = st.wt || "hats";
    st.owned = st.owned || {}; st.sel = st.sel || {};
    const bal = ME.bites - (st.spent || 0);
    const kinds = { species: V5.species().map(s => [s.id, s.zh]), colours: wList("colours"), hats: wList("hats"), accs: wList("accs") };
    const cur = { sp: st.sel.species || "pig", colour: st.sel.colours || (kinds.colours[0] || ["orig"])[0], hat: st.sel.hats || (kinds.hats[0] || [])[0], acc: st.sel.accs };
    const items = kinds[tab] || [];
    const pick = st.pick;
    const grid = items.map(([id, zh], i) => {
      const pr = price(tab, i), owned = pr === 0 || st.owned[tab + id], on = (st.sel[tab] || (tab === "hats" && i === 0 ? id : tab === "species" && i === 0 ? id : tab === "colours" && i === 0 ? id : null)) === id;
      const img = tab === "species" ? cr(id, { size: 54 }) : tab === "colours" ? cr(cur.sp, { size: 54, colour: id }) : cr("pig", { size: 54, hat: tab === "hats" ? id : undefined, acc: tab === "accs" ? id : undefined });
      const tagH = owned ? `<span style="color:var(--c-leaf);font-size:11.5px;font-weight:700">${on ? "穿著中" : "已擁有"}</span>` : typeof pr === "number" ? `<span style="color:var(--c-butter-text);font-size:11.5px;font-weight:700;display:inline-flex;gap:3px;align-items:center">${coin()}${pr}</span>` : `<span class="faint" style="font-size:11.5px;font-weight:600">${pr}</span>`;
      return `<button data-w="${tab}|${id}|${i}" style="border-radius:18px;background:var(--c-card);padding:10px 4px 8px;display:flex;flex-direction:column;align-items:center;gap:2px;border:2px solid ${on || pick === tab + id ? "var(--c-ink)" : "transparent"};box-shadow:var(--c-shadow);${!owned && typeof pr !== "number" ? "opacity:.6" : ""}">${img}<b style="font-size:13px">${esc(zh)}</b>${tagH}</button>`;
    }).join("");
    const pv = pick ? pick : null;
    let foot = `<button class="b coral full" data-back>完成</button>`;
    if (pv) { const [k, id, i] = pv.split("|"); const pr = price(k, +i); if (typeof pr === "number" && pr > 0 && !st.owned[k + id]) foot = `<button class="b coral full" data-act="buy"${bal < pr ? " disabled" : ""}>${coin()} 用 ${pr} Bites 解鎖</button>`; }
    const pvSel = pv ? pv.split("|") : null;
    const show = Object.assign({}, cur); if (pvSel) { const map = { species: "sp", colours: "colour", hats: "hat", accs: "acc" }; show[map[pvSel[0]]] = pvSel[1]; }
    const nm = (k, id) => { const f = (kinds[k] || []).find(x => x[0] === id); return f ? f[1] : ""; };
    return page({
      title: "換裝", tab: true,
      body: `<div class="card" style="align-items:center;gap:6px;padding:18px 16px 14px"><span class="tag butter" style="position:absolute;top:14px;right:14px">${coin()} ${bal.toLocaleString()}</span><div class="popin" style="width:150px;height:150px;border-radius:50%;background:radial-gradient(circle,var(--c-butter-soft),transparent 70%);display:grid;place-items:center">${cr(show.sp, { size: 140, colour: show.colour, hat: show.sp === "pig" ? show.hat : undefined, acc: show.sp === "pig" ? show.acc : undefined })}</div>` +
        `<b style="font-size:15px">${esc([nm("species", show.sp), nm("colours", show.colour), show.hat ? nm("hats", show.hat) : ""].filter(Boolean).join(" · "))}</b></div>` +
        `<div class="seg">${[["species", "種類"], ["colours", "顏色"], ["hats", "帽子"], ["accs", "配件"]].map(([k, z]) => `<button data-wt="${k}" class="${k === tab ? "on" : ""}">${z}</button>`).join("")}</div>` +
        `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">${grid}</div><p class="cap">陌生人只看得到種類、顏色和帽子</p>`,
      foot
    });
  },
  mount(root, ctx) {
    const st = ctx.state;
    root.querySelectorAll("[data-wt]").forEach(b => b.addEventListener("click", () => { st.wt = b.dataset.wt; st.pick = null; V5.render("wardrobe", { keep: true }); }));
    root.querySelectorAll("[data-w]").forEach(b => b.addEventListener("click", () => {
      const [k, id, i] = b.dataset.w.split("|"), pr = price(k, +i);
      if (pr === 0 || st.owned[k + id]) { st.sel[k] = id; st.pick = null; } else st.pick = b.dataset.w;
      V5.render("wardrobe", { keep: true });
    }));
    const buy = root.querySelector("[data-act=buy]");
    if (buy) buy.addEventListener("click", () => { const [k, id, i] = st.pick.split("|"); st.owned[k + id] = true; st.spent = (st.spent || 0) + price(k, +i); st.sel[k] = id; st.pick = null; V5.render("wardrobe", { keep: true }); });
  }
});

V5.screen("levelup", {
  sec: "me", zh: "升級", en: "Level up", from: "v2", tab: null,
  changes: ["Layout unchanged (you said ok). The glow behind your 食靈 is butter now: levels are rewards."],
  body: () => {
    const conf = Array.from({ length: 26 }, (_, i) => { const x = (i * 37) % 100, d = (i * 0.27) % 3, c = ["var(--c-leaf)", "var(--c-butter)", "var(--c-coral-hi)"][i % 3]; return `<i style="position:absolute;left:${x}%;top:-20px;width:${i % 2 ? 8 : 6}px;height:${i % 2 ? 12 : 6}px;border-radius:${i % 2 ? 2 : 50}px;background:${c};opacity:.75;animation:fall ${3.5 + (i % 4) * .6}s linear ${d.toFixed(2)}s infinite"></i>`; }).join("");
    return `<div class="pg" style="background:radial-gradient(circle at 50% 36%,var(--c-butter-soft),var(--c-bg) 62%)"><div style="position:absolute;inset:0;overflow:hidden;pointer-events:none">${conf}</div>` +
      `<header class="hd"><span></span><span></span><button class="link" data-back style="color:var(--c-ink-2);justify-self:end">略過</button></header>` +
      `<div class="pg-sc" style="align-items:center;justify-content:center;text-align:center;gap:10px"><div class="hop" style="animation-iteration-count:2">${cr(ME.sp, { size: 150 })}</div><h1 class="big-t" style="font-size:44px">升級！</h1><span class="muted" style="font-size:16px">Lv.13 · ${ME.title}</span>` +
      `<div style="display:flex;flex-direction:column;gap:8px;align-items:center;margin-top:6px"><span class="tag butter" style="height:34px;font-size:14.5px;padding:0 14px">${ic("star", "ic-s")} 解鎖：手持道具欄位</span><span class="tag butter" style="height:34px;font-size:14.5px;padding:0 14px">${coin()} +100 Bites</span></div></div>` +
      `<div class="pg-foot" style="padding-bottom:40px"><button class="b coral full" data-go="wardrobe">去換裝</button><button class="b line full" data-back>太好了</button></div></div>`;
  }
});

V5.screen("rank", {
  sec: "me", zh: "排行榜", en: "Rankings", from: "v2", tab: "rank", key: 1,
  changes: ["Layout unchanged (you said ok). The top three numbers are gold, silver and bronze instead of three unrelated colours; place tiles take their cuisine tint."],
  body: (ctx) => {
    const t = ctx.state.rt || "place";
    const places = [["bento", 91, 38], ["douhua", 88, 41], ["ramen", 86, 52], ["egg", 84, 96], ["boba", 81, 47], ["beef", 78, 64], ["curry", 73, 29]];
    const people = [["taro", "阿哲", 64, "宵夜魂"], ["pig", "小晴 · 你", 48, "巷口常客"], ["pudding", "小美", 41, "早餐控"], ["corn", "Mia", 17, "覓食新手"]];
    const num = i => i < 3 ? `<b class="medal m${i + 1}">${i + 1}</b>` : `<b style="width:26px;text-align:center;font:400 19px/1 var(--f-disp);color:var(--c-ink-3)">${i + 1}</b>`;
    const list = t === "place"
      ? places.map(([k, r, n], i) => `<button class="row" data-go="map-place">${num(i)}${tf(P[k].cat, 32)}<span class="tx"><b>${P[k].name}</b><small>再訪 ${r}%（${n} 人）· ${P[k].cuisine}</small></span>${ic("chev", "faint")}</button>`).join("")
      : people.map(([s, n, c, ti], i) => `<div class="row"${i === 1 ? ' style="background:var(--c-leaf-soft);margin:0 -10px;padding:13px 10px;border-radius:14px"' : ""}>${num(i)}<span class="tile">${cr(s, { size: 44 })}</span><span class="tx"><b>${n}</b><small>${ti}</small></span><b style="font-size:15px">${c} 家</b></div>`).join("");
    return page({
      title: "排行榜", back: false, tab: true,
      body: `<div class="seg"><button data-rt="place" class="${t === "place" ? "on" : ""}">店家榜</button><button data-rt="people" class="${t === "people" ? "on" : ""}">餐客榜</button></div>` +
        (t === "place" ? `<div class="chips" data-one>${["本週熱門", "一個人吃", "$150 內", "宵夜"].map((z, i) => `<button class="chip sm${i ? "" : " on"}" data-chip>${z}</button>`).join("")}</div>` : `<div class="sec-t" style="margin-top:0">本月吃過的店</div>`) +
        `<div class="rows">${list}</div><p class="cap">${t === "place" ? "至少 10 人回訪才上榜 · Bites 不影響排名" : "只有好友看得到這個榜"}</p>`
    });
  },
  mount(root, ctx) { root.querySelectorAll("[data-rt]").forEach(b => b.addEventListener("click", () => { ctx.state.rt = b.dataset.rt; V5.render("rank", { keep: true }); })); }
});

V5.screen("settings", {
  sec: "me", zh: "設定", en: "Settings", from: "v3", tab: "me",
  changes: ["Added 登出 at the bottom, in full view above the tab bar (the rows are a touch tighter to make room).", "Row icons follow the colours: privacy and safety are sky, account rows are neutral."],
  body: () => page({
    title: "設定", tab: true, scId: "set-sc",
    body: `<div class="card"><b>外觀</b><div class="seg">${[["sys", "系統"], ["light", "淺色"], ["dark", "深色"]].map(([k, z]) => `<button data-theme-set="${k}" class="${(k === "dark" && V5.dark) || (k === "light" && !V5.dark) ? "on" : ""}">${z}</button>`).join("")}</div></div>` +
      `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><span style="display:flex;flex-direction:column;gap:2px"><b>示範模式</b><small class="muted">店家是真的；人和飯局是示範用的</small></span><button class="tog on" aria-label="示範模式"></button></div><div class="hr"></div>` +
      [["示範位置", "校門口"], ["搖桿移動", "開啟"], ["計時加快", "×16"]].map(([a, b]) => `<div style="display:flex;justify-content:space-between;font-size:15px"><span>${a}</span><span class="muted">${b}</span></div>`).join("") + `</div>` +
      `<div class="rows">${[["eye", "誰看得到我", "匿名食靈", "visibility", 1], ["shield", "安全中心", "隨時隱身、檢舉", "safety", 1], ["phone", "手機號碼", "+886 912 345 678", "", 0], ["link", "連結 LINE／Google", "尚未綁定", "", 0]].map(([i, t, x, g, sky]) => `<button class="row"${g ? ` data-go="${g}"` : ""}><span class="tile" style="width:42px;height:42px;${sky ? "background:var(--c-sky-soft);color:var(--c-sky)" : "color:var(--c-ink-2)"}">${ic(i)}</span><span class="tx"><b>${t}</b><small>${x}</small></span>${ic("chev", "faint")}</button>`).join("")}</div>` +
      `<button class="b line full logout">${ic("logout", "ic-s")}登出</button>`
  }),
  mount(root) { root.querySelectorAll("[data-theme-set]").forEach(b => b.addEventListener("click", () => { const k = b.dataset.themeSet; V5.setDark(k === "dark" ? true : k === "light" ? false : null); })); }
});

/* ---------------- onboarding ---------------- */
const obHead = n => `<header class="hd"><button class="rb" data-back aria-label="返回">${ic("back")}</button><div class="steps">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</div><span class="muted" style="font-size:14px;text-align:right">${n}/5</span></header>`;
V5.screen("onboard-phone", {
  sec: "start", zh: "手機號碼", en: "Phone number", from: "v2", tab: null,
  changes: ["The headline is set as three short lines, one idea each: 今天吃什麼 / 跟誰吃 / 一起決定, the last in tomato. No more line breaking after the comma.", "Your 食靈 asks 「餓了嗎？」 from a small bubble, so the page opens with the character instead of a sentence."],
  body: () => `<div class="pg" style="background:radial-gradient(circle at 50% 22%,var(--c-coral-soft),var(--c-bg) 50%)">${obHead(1)}<div class="pg-sc" style="justify-content:center;gap:14px;padding-bottom:70px">` +
    `<div class="ob-hero"><span class="ob-say">餓了嗎？</span><div class="bob">${cr(ME.sp, { size: 104 })}</div></div><h1 class="ob-poster"><span>今天吃什麼</span><span>跟誰吃</span><span class="hl">一起決定</span></h1>` +
    `<label class="lab" for="ob-ph" style="margin-top:8px">你的手機號碼</label><div class="field"><span class="pre">+886</span><input id="ob-ph" inputmode="tel" value="0912 345 678"></div>` +
    `<button class="b coral full" data-go="onboard-code">傳送驗證碼</button><div style="display:flex;justify-content:space-between;align-items:center;font-size:13.5px"><button style="text-decoration:underline;font-weight:600">已綁定 LINE 或 Google？</button><span class="muted">${ic("shield", "ic-s")} 僅限 18 歲以上</span></div></div></div>`
});
V5.screen("onboard-code", {
  sec: "start", zh: "驗證碼", en: "Code", from: "v2", tab: null,
  changes: ["Layout unchanged (you said ok); colours from the new system."],
  body: () => `<div class="pg">${obHead(2)}<div class="pg-sc" style="gap:14px"><h1 class="big-t" style="font-size:28px;margin-top:10px">輸入 6 位數驗證碼</h1><span class="muted" style="font-size:14.5px;margin-top:-6px">已傳到 +886 912 345 678，5 分鐘內有效</span>` +
    `<label style="position:relative;display:grid;grid-template-columns:repeat(6,1fr);gap:8px">${[0, 1, 2, 3, 4, 5].map(i => `<span class="otp" style="height:62px;border-radius:14px;border:2px solid ${i ? "var(--c-line)" : "var(--c-coral-hi)"};background:var(--c-card);display:grid;place-items:center;font:400 28px/1 var(--f-disp)"></span>`).join("")}<input id="otp" inputmode="numeric" maxlength="6" aria-label="驗證碼" style="position:absolute;inset:0;opacity:0"></label>` +
    `<div style="display:flex;justify-content:space-between;font-size:14px"><span class="faint">重新傳送（58 秒）</span><button style="text-decoration:underline;font-weight:650" data-act="fill">自動填入</button></div></div></div>`,
  mount(root, ctx) {
    const inp = root.querySelector("#otp"), boxes = [...root.querySelectorAll(".otp")];
    const draw = () => { const v = inp.value.replace(/\D/g, "").slice(0, 6); inp.value = v; boxes.forEach((b, i) => { b.textContent = v[i] || ""; b.style.borderColor = i === Math.min(v.length, 5) ? "var(--c-coral-hi)" : v[i] ? "var(--c-leaf-line)" : "var(--c-line)"; }); if (v.length === 6) ctx.timer(() => V5.go("onboard-creature"), 450); };
    inp.addEventListener("input", draw);
    root.querySelector("[data-act=fill]").addEventListener("click", () => { const code = "482913"; let i = 0; ctx.every(() => { if (i <= 6) { inp.value = code.slice(0, i++); draw(); } }, 110); });
  }
});
V5.screen("onboard-creature", {
  sec: "start", zh: "選你的食靈", en: "Pick your creature", from: "v2", tab: null, key: 1,
  changes: ["Removed the birth year row.", "The picked species is outlined in ink (picked), not green."],
  body: (ctx) => {
    const st = ctx.state, sp = st.sp || "pig";
    const cols = wList("colours").slice(0, 6);
    const col = st.col || (cols[0] || ["orig"])[0];
    const hex = id => { const c = V5.man && V5.man.creatures && V5.man.creatures.colours; const f = c && c.find(x => x.id === id); return (f && f.hex) || ["#F06A50", "#EFE6D6", "#8DBF7A", "#B49AD8", "#8A5A3C", "#3A3532"][cols.findIndex(x => x[0] === id)] || "#ccc"; };
    return `<div class="pg">${obHead(3)}<div class="pg-sc" style="gap:12px">` +
      `<label class="lab" for="ob-nm">大家要怎麼叫你？</label><div class="field" style="margin-top:-6px"><input id="ob-nm" value="${ME.name}" maxlength="10"></div>` +
      `<div class="card" style="align-items:center;gap:4px;padding:14px"><div class="${st.hop ? "popin" : ""}" style="height:130px;display:grid;place-items:end center">${cr(sp, { size: 130, colour: col })}</div><b>${V5.spName(sp)}</b><small class="muted">這是你在地圖上的樣子</small></div>` +
      `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">${V5.species().map(s => `<button data-sp="${s.id}" style="border-radius:16px;padding:8px 0 6px;background:var(--c-card);border:2px solid ${s.id === sp ? "var(--c-ink)" : "var(--c-line)"};box-shadow:${s.id === sp ? "0 0 0 1px var(--c-ink)" : "none"};display:flex;flex-direction:column;align-items:center;gap:0;font-size:13px;font-weight:650;color:var(--c-ink)">${cr(s.id, { size: 50 })}${esc(s.zh)}</button>`).join("")}</div>` +
      `<div style="display:flex;justify-content:center;gap:12px">${cols.map(([id, zh]) => `<button data-col="${id}" aria-label="${esc(zh)}" style="width:34px;height:34px;border-radius:50%;background:${hex(id)};border:3px solid var(--c-card);box-shadow:0 0 0 2px ${id === col ? "var(--c-ink)" : "var(--c-line)"}"></button>`).join("")}</div>` +
      `</div>` +
      `<div class="pg-foot" style="padding-bottom:36px"><button class="b coral full" data-go="onboard-taste">下一步</button></div></div>`;
  },
  mount(root, ctx) {
    root.querySelectorAll("[data-sp]").forEach(b => b.addEventListener("click", () => { ctx.state.sp = b.dataset.sp; ctx.state.hop = 1; V5.render("onboard-creature", { keep: true }); }));
    root.querySelectorAll("[data-col]").forEach(b => b.addEventListener("click", () => { ctx.state.col = b.dataset.col; ctx.state.hop = 1; V5.render("onboard-creature", { keep: true }); }));
  }
});
V5.screen("onboard-taste", {
  sec: "start", zh: "口味", en: "Taste", from: "v2", tab: null,
  changes: ["The title ties the picks to you: 「你是哪一派？」. The three you choose become the tags on your 美食名片 (拉麵派 · 宵夜型 · 甜點胃), which is what friends and nearby people see.", "Picked chips are ink."],
  body: () => `<div class="pg">${obHead(4)}<div class="pg-sc" style="gap:12px"><h1 class="big-t" style="font-size:28px;margin-top:6px">你是哪一派？</h1><span class="muted" style="font-size:14.5px;margin-top:-6px">選 3 個，會放上你的美食名片 · 已選 <b id="t-n" style="color:var(--c-ink)">0</b>/3</span>` +
    `<div class="chips" id="t-chips">${[["ramen", "拉麵派"], ["noodles", "麵食派"], ["dessert", "甜點胃"], ["coffee", "咖啡因"], ["breakfast", "早餐控"], ["bento", "便當派"], ["snack", "小吃控"], ["drink", "手搖控"], ["curry", "咖哩派"]].map(([k, z]) => `<button class="chip" data-t>${food(k)}${z}</button>`).join("")}<button class="chip" data-t>${ic("moon", "ic-s")}宵夜型</button></div>` +
    `<b style="margin-top:10px">一餐通常花多少？</b><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px" data-one>${["$100 內", "$100–200", "$200–400", "看心情"].map((t, i) => `<button class="chip${i === 1 ? " on" : ""}" data-chip style="justify-content:center;height:46px">${t}</button>`).join("")}</div></div>` +
    `<div class="pg-foot" style="padding-bottom:36px"><div class="b2"><button class="b line" data-go="onboard-visible">略過</button><button class="b coral" data-go="onboard-visible">下一步</button></div></div></div>`,
  mount(root) {
    const n = root.querySelector("#t-n");
    root.querySelectorAll("[data-t]").forEach(b => b.addEventListener("click", () => {
      const on = root.querySelectorAll("[data-t].on").length;
      if (!b.classList.contains("on") && on >= 3) return;
      b.classList.toggle("on"); n.textContent = root.querySelectorAll("[data-t].on").length;
    }));
  }
});
V5.screen("onboard-visible", {
  sec: "start", zh: "位置與可見度", en: "Location and visibility", from: "v2", tab: null,
  changes: ["Layout unchanged (you said ok). The picked option is outlined in ink; privacy rows (home zone, school email) and the rule numbers are sky."],
  body: (ctx) => {
    const v = ctx.state.v || 0;
    const prev = [`${cr(ME.sp, { size: 64 })}<span style="display:flex;flex-direction:column;gap:2px"><b>剛下課的布丁</b><small class="muted">附近的人看到的你</small></span>`, `<span style="font:400 30px/1 var(--f-disp);width:64px;text-align:center">12</span><span class="muted">只算進附近人數，地圖上不出現</span>`, `<span style="width:64px;display:grid;place-items:center;color:var(--c-ink-3)">${ic("ghost", "ic-l")}</span><span class="muted">完全不出現在地圖上</span>`][v];
    return `<div class="pg">${obHead(5)}<div class="pg-sc" style="gap:12px"><h1 class="big-t" style="font-size:27px;margin-top:6px">讓地圖找到你附近好吃的</h1>` +
      `<div class="card"><div style="display:flex;gap:12px;align-items:center"><span class="tile" style="color:var(--c-coral-hi)">${ic("pin")}</span><span style="display:flex;flex-direction:column;gap:2px"><b>你在 中原大學 附近</b><small class="muted">要加入中原的小鎮嗎？</small></span></div><div class="b2"><button class="b line sm">開啟定位</button><button class="b coral sm">加入</button></div></div>` +
      `<div class="card"><b>在地圖上，別人會看到你嗎？</b>${[["大概位置", "推薦 · 約 400 公尺 · 只在開著時"], ["只有好友", "其他人只算進人數"], ["隱身", "完全不出現在地圖上"]].map(([t, s], i) => `<button class="radio${i === v ? " on" : ""}" data-v="${i}"><span class="rd"></span><span class="tx"><b>${t}</b><small>${s}</small></span></button>`).join("")}` +
      `<div style="display:flex;align-items:center;gap:12px;border:1.5px dashed var(--c-line-2);border-radius:16px;padding:8px 14px;min-height:80px">${prev}</div></div>` +
      `<div class="rows"><button class="row"><span class="tile" style="background:var(--c-sky-soft);color:var(--c-sky)">${ic("home")}</span><span class="tx"><b>設定家的位置</b><small>附近 300 公尺不顯示你</small></span>${ic("chev", "faint")}</button><button class="row"><span class="tile" style="background:var(--c-sky-soft);color:var(--c-sky)">${ic("cap")}</span><span class="tx"><b>驗證學校信箱</b><small>顯示 🎓 同校</small></span>${ic("chev", "faint")}</button></div>` +
      `<div class="card tight"><b>見面三守則</b>${["第一次見面約在店裡", "對話留在 BiteMap，別急著加 LINE 或談錢", "被拒絕就停，別人也會這樣尊重你"].map((t, i) => `<div style="display:flex;gap:10px;align-items:center;font-size:14px"><span style="width:22px;height:22px;border-radius:50%;background:var(--c-sky-soft);color:var(--c-sky-text);display:grid;place-items:center;font-size:12px;font-weight:700;flex:none">${i + 1}</span>${t}</div>`).join("")}</div></div>` +
      `<div class="pg-foot" style="padding-bottom:36px"><button class="b coral full" data-go="map-home">開始</button></div></div>`;
  },
  mount(root, ctx) { root.querySelectorAll("[data-v]").forEach(b => b.addEventListener("click", () => { ctx.state.v = +b.dataset.v; V5.render("onboard-visible", { keep: true }); })); }
});
})();
