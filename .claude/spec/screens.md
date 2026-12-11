# Screens

The 45 v5 screens, made real, and the screens v5 lacks. For **layout, copy and motion**, the prototype is exact: find the screen with `grep -n 'V5.screen("<id>"' design/v5-prototype/js/*.js` (`body()` is the markup, `mount()` the behaviour). This file says **what real data fills each screen and what every control really does**. Rule numbers (§n) point to `rules.md`; API names point to `data-and-api.md`.

Conventions:
- Each screen keeps its prototype id as its route: `/map-home`, `/meal/:id` … (`/` = map-home). Overlays (`base` in the prototype: ghost-card, ghost-eat, wave, intent, precise, chengju) render over their base screen with a scrim, as in v5.
- Tabs: 地圖 `/` · 約飯 `/meals` · 排行榜 `/rank` · 個人 `/me`. The 約飯 badge = unread meal + DM messages + pending invites and requests.
- Copy in 「」 is the v5 string with real values substituted. `{x}` marks a variable.
- Every list has loading (skeleton rows), empty and error states, composed from v5 components (§7).

## 1. Map (12)

### map-home · 地圖首頁 — `/` (tab 地圖)
- **Map** (D1): the real map around me in the diorama camera (`design.md` §7). Overlays:
  - Place labels (`.lbl`: food icon + name + leaf dot when open; no dot and dimmed when closed) for places in view, decluttered (§16).
  - Stall bubbles (`.bubble`) on places with open tables or friends' meals today: 「{place} / {n} 人想約飯 · {HH:MM}」 with up to 3 faces (friends first). At most 3 bubbles on screen.
  - Ghosts: strangers per the privacy engine (§3), 40 px, bobbing. Their active intents rotate through the `.say` bubble on v5's timing (first at 1.4 s, then every 6.5 s, shown 3.2 s, one at a time). Mock strangers (`rules.md` §20) wander and post intents like real users, so the map is alive from day one.
  - Friends: named creature plus name pill, at their shop or coarse area (§3.4); precise-sharing friends get a live dot.
  - Me: my 食靈 with the leaf ring at my GPS fix (exact; only I see it).
- **Top:** me-pill (creature, name, Lv, Bites) → `me`; bell with a dot when notifications are unread → `notifications` (new, §7).
- **Second row:** 「附近 {n} 人」 (§3.5) toggles the ghost layer (local preference). 「誰看得到我 · {大概位置|只有好友|隱身}」 → `visibility` (label mapping anon / count / hidden).
- 「想約飯？」 → `intent`, shown as a coral pill beside the locate button above the bottom sheet. It moves with the locate button when the sheet collapses. While an intent is active it reads 「想約飯中 · 到 {HH:MM}」 and opens the same sheet with 更新／結束.
- A white calendar pill 「我的飯局」 sits just below the notification bell. Its count combines the saved meal draft and active meals, excluding meal history. It toggles a right-aligned popover with a close button and independently scrollable content, capped at about half the viewport. A yellow draft row opens `/meal-new`; active rows show title, time, restaurant or candidate count, and status and open `/meal`; the footer opens `/meals-home`. Tapping outside or pressing Escape dismisses the popover. It leaves the map camera and search sheet geometry intact.
- Locate (leaf icon) recentres on me with an animated fly-to.
- **Sheet (collapsed):** search field → `map-search`; dice → `map-dice`; chips 營業中 (on by default) plus all 9 cuisines, multi-select. They filter map labels and every list on the map tab (session-persisted). Handle or swipe up → `map-half`.
- **Taps:** ghost → `ghost-card` (or `ghost-eat` while they are checked in somewhere); label or bubble → `map-place`; friend → their DM.
- **Long-press** on the map (signed in) → a small pin with 「在這裡新增店家」 → `place-new` with that position (§21.1).
- **示範位置 on** (§18): a sky pill 「示範位置 · {spot}」 under the second row (tap → `settings`), and the `joystick` overlay bottom-left above the sheet.
- **Automatic switches:** 23:00–07:00 Taipei → `map-night`. Outside every town, or location denied and no town joined → `map-away`. Location denied but a town joined: map centred on the town plus a banner 「開啟定位，看看你附近」.

### map-half · 附近店家
- 「今日精選 · {slot} · 依再訪率」: 4 horizontal cards from `places.picks` (§15), each with the time hint (a friend's meal time there, else 今天/今晚) and walk minutes.
- Below: nearby places (`places.nearby`, the active chips applied, open first, then score and distance). Each row shows open status, 「至 {close}」, walk minutes, cuisine, price range, 「再訪 {r}%（{n} 人）」 or nothing when there's too little data (§13), plus a social line when one exists: 「{friend} 上週來過」, 「{n} 人想約飯 {HH:MM}」, 「附近 {n} 人想約飯」. Infinite scroll.
- Handle → map-home; card or row → `map-place`.

### map-place · 店家卡片
- Selected label on the map; sheet with: name, 「營業中 · 到 {close}」 (or closed plus the next opening time), walk minutes from me, 「★{rating}（{count}）」 when the place has a rating (mock data, so no "Google" label), 「朋友去過 {n}」, 「營業時間 · {n} 天前確認」, the latest friend stamp 「{friend} {n} 分前在這裡蓋章」, 3 photos (users' photos, §21.5; otherwise v5's placeholder tiles).
- **User contributions** (§21), below the photos in v5's components:
  - Crowd-tag chips (votes toggle; badges at ≥ 3 votes).
  - 「大家說」: the latest 3 comments plus 看全部 → `comments-list`.
  - 「新增照片」 (only for the creator or people who stamped here) → photo upload; tap a photo → `photo-viewer`.
  - 「編輯資訊」 → `place-edit`. 「營業時間正確」 sits next to 「時間不對」 (both underlined links).
  - 「由{name}新增」 for user-added places.
- Current map sheet exposes a full-width, low-emphasis 「查看店家詳情與評價」 control below the photo cards. It shares the existing expanded/collapsed state with drag gestures and the handle; the label and arrow change when expanded. Tapping the rating summary expands the same sheet and smoothly scrolls to 「大家說」. The details area owns the remaining sheet height and scrolls independently; its pinned action row keeps a solid background and separator so long content can scroll fully clear of the controls.
- 出發 → `map-nav` to this place. 約飯 → `meal-new` with this place preset (mode fixed). Bookmark toggles favourite. Share uses the Web Share API with a deep link (LINE share fallback). 「時間不對」 → `place-report` sheet (new). × closes.

### map-dice · 今天吃什麼
- Server picks via `places.dice` (§17): weighted random among places open now, ≤ 10 min walk, matching the chips, excluding earlier picks this session.
- Animation as v5: the ring hops across up to 6 visible labels, then lands on the pick; result card 「就決定是這家！ / 今天吃{cuisine}」 with the place row.
- 出發 → `map-nav`; 再抽一次 rerolls (excluding previous); 揪人一起吃 → `meal-new` preset; scrim → back. Reduced motion: show the result at once.

### map-search · 搜尋
- **The input is real** (v5's was static), autofocused. Live sections as you type (debounced 150 ms, `places.search`, §14):
  - 店家: name, fuzzy and 注音-initials matches. The best match uses its cuisine tint.
  - 料理: cuisine/dish keywords with counts 「附近 {n} 家」.
  - 地點: streets, zones and spots with 「附近 {n} 家營業中」.
  - The 注音 tip 「注音也找得到：{query} → {match}」 appears when the query is 注音.
- Empty query shows 最近搜尋 (my last 5, deletable) and 現在想吃 quick filters: 宵夜 (open late), 一個人吃, $150 內吃飽, 不用排隊 (crowd tag, §21.3), 下雨不想走遠 (≤ 3 min walk). Picking one applies it to the map and goes back.
- No results → 「找不到？新增這家店」 → `place-new` with the query as the name.
- Place → `map-place`; cuisine → applies its chip; location → flies the map there.

### map-street · 街上視角
- Not a separate destination: when I zoom past street level on a browse map (or tap a label while zoomed in), the camera tilts to street view (`design.md` §7). The sheet shows the nearest place: 「{name} · {m} 公尺」, open status and walk minutes. Neighbouring labels and bubbles stay visible (user's v4 note).
- 出發 → `map-nav`; 看店家 → `map-place`; back returns to the diorama camera.

### map-nav · 導航
- Route from `nav.route` (§10). Turn card: maneuver icon, 「{右轉} {street}」, 「再走 {m} 公尺 · {HH:MM} 抵達」, 步行 tag. Sheet: 「{min} 分鐘 · {m} 公尺 · {HH:MM} 抵達」.
- When the trip is for a meal, members' ETA chips show 「{name} {n} 分」 or 「已到 ✓」 (§11). The camera follows my GPS and heading (navigation camera).
- Off route (> 40 m from the line for 15 s) → reroute. Arrival detection (§9) opens `map-arrive`. 結束 ends navigation. 模擬抵達 shows only while 示範位置 is on (§18); it moves the spoofed position to the place's door.

### map-arrive · 抵達
- Opened by arrival detection at the destination (§9). For a place I wasn't navigating to (detected only once I linger), a smaller 「在{place}？蓋章」 prompt appears on the map instead. Both offer 「不是這家？」 → nearby places within 60 m → `stamps.switchPlace`.
- Ring fills over the 3-minute dwell, measured from the server's arrival time. 「抵達 · {HH:MM}」, 「到了！{place}」, 「待滿 3 分鐘，自動蓋章」.
- 蓋章 → `stamp` (manual press; counts at 3 min). 先不用 → skip stamping this visit (cancels the auto stamp). Left alone, it auto-stamps at 3 min → `stamp-dry` (auto copy).
- Route chip 「{place}・到了」; the nav sheet peeks; meal members are shown if they're there.

### stamp · 蓋章
- Ink-drying ring until the dwell reaches 3 min; then → `stamp-dry`.
- 「{place} · {HH:MM} · {第一次來|第 n 次來}」; 「墨水晾乾中」.
- Reward strip from the server's preview: 「第 {n} 家！{cuisine} {k}/3 → 解鎖 {hat}」, or the next relevant milestone.
- 寫一句留言 → `stamp-comment` sheet (new; ≤ 30 chars, +5 Bites once per stamp). 乾了叫我 → push when counted, and I may leave the screen.
- Leaving the geofence before 3 min voids the stamp: the sheet shows 「沒待滿 3 分鐘，這次不算」 with 好.

### stamp-dry · 印章乾了
- Stamp counted. 「{place} · 已收進你的美食護照」 or, when auto-stamped, 「待滿 3 分鐘，自動幫你蓋好了」 with the drop animation.
- Rewards line: 「+30 Bites」 (plus a second tag 「第一次來 +20」 when it applies). Once the daily stamp reward is used up (§12), the tag reads 「今天的蓋章獎勵領完了」.
- 好 → map-home. A level-up queued by these rewards shows `levelup` next. A secondary link 「新增照片」 adds a photo of this place (§21.5).

### map-night · 深夜地圖 (23:00–07:00 Taipei, dark palette forced)
- Night map style; my 食靈 asleep with 「{name} · Zz」. No ghosts, no friends, no counts (privacy rule).
- Sheet: 「{HH:MM} · 宵夜」, 「附近 {n} 家營業中」 (open now within 1.5 km), the 23:00–07:00 note, and the open places list (late-open first).
- Labels and rows → `map-place`; the map pans and zooms.

### map-away · 不在附近
- When I'm outside every town (> 2× radius) or have no fix: the joined (or nearest) town seen from afar (away camera).
- Pill 「你不在附近・先逛逛{town short}」, with a coral button 「用示範位置逛{short}」 that turns on 示範位置 at 校門口 (§18). Zone labels 「{zone}・{n} 人」 (presence counts per zone, shown only when n ≥ 3, §3.6). One aggregated intent bubble 「想吃{food}・到 {HH:MM}・還差 {n} 人」 (the most common active intent; no identities).
- Sheet: search and dice (scoped to the town), 「附近 {n} 家營業中」 = open places in the town. Locate returns to my real position.

## 2. Meals (11)

**2026-12-11 flow update:** 約飯首頁 separates 飯局、聊天、好友 into three peer tabs. Each pane remains mounted and restores its own scroll position when switching; `/meals-home?view=meals|chat|friends` preserves the selected pane. 飯局列開飯局詳情；聊天列依最近訊息排序並提供聊天室搜尋、群組／私訊篩選、陌生訊息入口及未讀數；好友頁重用好友搜尋、好友邀請、QR 和私訊流程。飯局主要清單依草稿、進行中、附近可加入、歷史的次序呈現，邀請位於飯局分頁的獨立邀請區；歷史預設收合並顯示筆數。個人頁以單一登出入口取代重複快捷卡，登出、刪除草稿、替換店家及跨流程選擇一律使用 App 內確認框。發起約飯提供共同選店（可編輯候選清單）與指定店家（單一餐廳）；搜尋和集合點返回後保留草稿。地圖餐廳詳情可加入草稿或投票中的共同選店飯局。滑一滑兩模式都沿用原餐廳卡，只用手勢／左右按鈕快速瀏覽；瀏覽不寫入票選，投票與轉盤只由投票定案流程觸發。

### meals-home · 約飯 — `/meals-home` (tab 約飯)
- Header: `+ 發起約飯` → `meal-new`; tabs 飯局／聊天／好友 are peers. Search/filter state, pane data and scroll positions survive tab changes.
- 飯局分頁：主要清單依序顯示草稿、進行中飯局及附近可加入飯局；飯局邀請顯示在獨立邀請區。草稿更多選單刪除前確認；沒有草稿時不顯示草稿卡。沒有進行中飯局時顯示精簡建立入口。歷史飯局摘要顯示筆數，點擊後進入獨立歷史頁，不在進行中清單下方展開；歷史列表每頁 20 筆，可上一頁／下一頁，沿用游標 API。完整飯局列顯示日期時間、集合點、指定店家或候選數、成員數／頭像與真實狀態，點擊後開詳情。
- 聊天分頁：全部、飯局群組、好友私訊、陌生訊息及各分類的搜尋結果都每頁 5 筆。有資料時顯示頁碼與上一頁／下一頁；換頁後回到列表頂部，下一頁載入失敗時保留當前清單並可重試。聊天室依最近訊息排序，可搜尋名稱與最後訊息，列表顯示最後訊息、時間與未讀數。聊天未讀與底部約飯徽章共用 `conversations.badge`。陌生訊息來源為 `requests.inbox`，可搜尋暱稱與內容，接受後開獨立私訊。
- 好友分頁：重用好友搜尋與新增、好友邀請、我的 QR、美食名片及私訊功能；好友資料取自 `friends.list`，點名字／頭像開好友名片，訊息按鈕開獨立 DM。`/friends` 和個人頁好友數入口沿用同一套好友畫面。
- New users find v5's content here from the starter pack (§20.2); it's mock and hides when 示範資料 is off.
- Pending invite cards (`meals.invitesForMe`): 「{name} 邀你」, 「{HH:MM} {place|spot} · 「{note}」」. 好啊 → join → `meal/:id`; 這次不了 → decline.
- 「可加入」 (`meals.joinable`): open tables nearby (「{HH:MM} {spot} · {見面再決定|place}」, 「{n}/{cap} 人 · {需要我同意}」, tag 開放飯局 → `table/:id`), plus friends' active intents (「{friend} 想吃{food} · 到 {HH:MM}」 → their DM, with the intent shown).
- 飯局清單依最後活動排序並可開飯局詳情；聊天清單依最後訊息排序，保留群組及私訊未讀數，列分別開 `meal-chat/:id` 或 `dm/:id`。

### meal-new · 發起約飯
- **用餐時間**：日期與時間使用可點選欄位；日期可選今天／明天，時間以小時與 5 分鐘刻度挑選。早於現在 + 15 分鐘的時間無效。預設為至少 30 分鐘後最近的 :00 或 :30。
- 建立前不選好友或分享 LINE。可搜尋集合地點與餐廳，以料理及預算篩選，返回後保留時間、集合點、模式、候選店與搜尋條件；指定店家替換需確認。飯局建立後由詳情頁邀請。
- **集合地點**：Mini map tap snaps within 80 m to a town spot；提供集合點／餐廳搜尋、料理與價格篩選，以及分頁瀏覽。
- **吃什麼？** 共同選店 keeps an ordered editable candidate list; 指定店家 keeps one selected restaurant and confirms replacement.
- **開放飯局** toggle reveals approval, women-only and same-school rules when eligible. 揪起來 needs a valid time, meeting point and at least one selected restaurant, then opens the meal detail. Friends and LINE links are available there.
- As built: the mini map is a second MapLibre instance removed on unmount. The `sessionStorage` draft keeps time, meet point, mode, selected places and picker search state across navigation and reload, then clears after successful creation.

### choose · 一起滑 — `/choose?id=:id`
- 2026-12-11：兩種飯局模式都可開啟原有餐廳票券卡。共同選店逐張瀏覽所有候選店；指定店家顯示唯一指定餐廳。保留左右滑卡操作，兩側增加上一家／下一家按鈕。背後第二張卡片維持顯示其圖片與內容，不以空白卡片呈現。
- 2026-12-11 地圖：餐廳有進行中飯局（我的飯局，含候選或已決定的餐廳，或附近的開放飯局）時，地圖標記顯示內容豐富的浮動「有約飯進行中」泡泡（人數、時間與成員頭像），同一餐廳有多組飯局時以堆疊計數呈現；店家卡片（`MapPlaceSheet`）同步顯示「有約飯進行中」區塊，單組時為可點按的飯局卡（我的飯局 → `/meal` 回到飯局、開放飯局 → `/table` 查看飯局），多組時以「有 {n} 組約飯進行中」標頭與逐列選擇器列出各組（標題、人數／容量、時間與飯局類型徽章）。底部主按鈕在已有我的飯局且無草稿時顯示「回到飯局」，否則照常「約飯」／「加入約飯」。
- 2026-12-11 UI：詳情顯示建立／投票／確認餐廳步驟、成員管理入口、候選店篩選和 sticky 確認列；投票與快速瀏覽維持分開。
- 滑動與按鈕只切換瀏覽位置，不寫入 `meal_votes` 或 `meal_swipes`。進度列表示瀏覽位置，最後一張可往前看；餐廳詳情可由卡片下方開啟。投票與撤票在飯局詳情，投票定案後才進入結果或平手轉盤。
- 卡片沿用原有餐廳視覺與欄位；候選店不在舊六張牌內時，以餐廳資料補足卡片。

### meal · 飯局 — `/meal/:id`
- 共同選店顯示所有候選餐廳、即時票數、投票成員與可切換的投票按鈕；投票中可新增候選店。一起滑的介面與手勢用於快速瀏覽，不改變投票。指定店家顯示唯一餐廳並隱藏投票，但仍可開啟一起滑看店。飯局決定後仍可進詳情及群組聊天。
- Title (auto 「{slot}{n}人組」, e.g. 午餐四人組; the host can rename). State card with the state tag, meeting time, point and option count.
- Completing step 1 (`meal-new` → `meal`) and confirming step 2 (`meal` → decision result) replace history so pressing back from step 3 returns to the pre-flow entry instead of step 1 or 2.
- Step 2 no longer renders the cuisine (`想吃什麼？`), budget (`預算`), or `重新發牌` filter block, since candidate restaurants are already chosen in step 1.
- Members row: creature and name. 瀏覽進度只在一起滑頁顯示。
- 一起滑 · 快速看店 → `choose`。現在決定 (host only; others see 「等主揪決定」) → `meals.decideNow` (§8.5) → 投票結果／平手轉盤。
- Chat preview (last 2 messages) and 打開聊天 with the unread badge → `meal-chat/:id`. The ⋯ menu → `meal-menu` (new: leave, cancel (host), report).
- Fixed-place meals show their selected restaurant on the detail page with invite and chat actions.

### deck-strip · 滑完了
- 「你滑完了」, 「等 {names} 滑完」 with animated dots, member chips (✓ / k/6).
- 「最多人想吃」: live tally of places with ≥ 1 like, sorted by likes, with the likers' faces. Leader in leaf. Visible only after I finish (results stay hidden until you finish).
- Caption with the real rule: 「{HH:MM} 沒有全員想吃的店，就吃最多人想吃的那家」 (§8.5).
- 現在決定 (host only) → decide now; 等大家滑完 keeps waiting. When the decision event arrives, everyone moves to `deck-win`, `roulette` or the decided chat.

### deck-win · 全員想吃
- 「全員想吃！」 / 「就吃 {place}！」 (Bang-centred), members' creatures hopping, 「{HH:MM} {spot}集合，一起走 {n} 分」.
- 「接下來」 with live ETAs per member (§11). 我到了 posts 「{name} 到集合點了」 to the meal chat (no stamp, no effect on 成局).
- 一起走過去 → `map-nav` from the spot to the place. 分享到 LINE shares the plan text and a deep link.

### roulette · 平手轉盤
- Shown when the decision is `roulette` (§8.6). Phase 0: 平手 with the tied places (2 shown with VS when 2; a grid when 3–6) and the 3-2-1 ring counting down to the server's `spinStartAt`; 「每支手機轉出來都一樣」. 現在轉 skips my local countdown, but the winner is fixed.
- Phase 1: the strip spins (18 items built from the tied places) and lands on the winner. Phase 2: the result with the plan, 出發 and 接下來. 再看一次 replays locally.
- If I open it after the spin finished, it jumps to phase 2 with 再看一次.
- As built (WP4.4): the clock offset comes from `serverNow` samples on `meals.get`/`meals.deck` (`estimateClockOffset`, smallest round trip). The screen exposes `data-phase`, `data-winner` and `data-result-at` for tests.

### guest · LINE 訪客 — `/j/:token`
- Public page (no account). Host's creature, 「{host} 揪你吃{slot}」, 「{HH:MM} · {spot}集合 · {見面再一起決定|place}」, 「{names} 也在」.
- Nickname (≤ 12, default empty with placeholder) → 開始滑 creates a guest session for this meal only → `choose`. Guests can swipe and chat in this meal, nothing else.
- Invalid or expired link → a friendly dead-end with the BiteMap intro and 「下載／打開 BiteMap」.

### meal-chat · 飯局聊天 — `/meal-chat/:id`
- Header 「一起吃 {place}」 once decided (meal title before). Plan band (white): place tile, name, solid leaf 已決定, 「今天 {HH:MM} · {n} 人 · 步行 {n} 分」, 導航 → `map-nav`. ETA chips per member (§11): 「{n} 分」 / 「已到 ✓」 (leaf) / 「路上」.
- Messages (realtime, §data-and-api events) with system lines (「{name} 到了」, decisions, joins).
- Quick replies: 我到了 (claims arrival; accepted if GPS puts me within 150 m of the place, otherwise it's posted as text and I'm asked to confirm), 等我 5 分, 幫我點, 好啊, 在門口. Each posts a message.
- Input ≤ 500 chars with send. The location button (sky) → `precise` scoped to this meal (duration 到飯局結束 preselected).
- ⋯ → `meal-menu`. When 成局 fires → `chengju` over this screen.
- As built (WP4.5): the message list and composer are shared with `dm` (`screens/chat/ChatThread.tsx`). ETA chips come from `etaChip()` (`packages/shared/src/meals/eta.ts`): arrived → 已到 ✓, ETA ≤ 3 min old → {n} 分, older → 路上, no ETA → name only; deck-win and the roulette result use the same chips. 我到了 sends a fresh fix first; `too_far`/`no_fix` posts 「我到了」 as text and opens 「定位顯示你還沒到 {place}」 with 重新定位 / 好; `window` → toast 「飯局前 30 分鐘才能報到」; guests claim directly. The location button opens `/precise?meal=<id>` with 到飯局結束 preselected.

### table · 開放飯局 — `/table/:id`
- Host card: the host's daily alias (or real name if we're friends), creature, title, 「赴約 {a}/{b}」 (§11.3), 同校 badge if both verified at the same school; 主揪 tag. The host's taste tags.
- 「{HH:MM} · {spot}集合」, 「{n}/{cap} 人」, 「見面再決定吃什麼」 or the place. Seats: members as anonymous 食靈 (匿名食靈) until I join; empty seats dashed.
- Rule tags (sky): 需要我同意, 限女生, 同校.
- 我也要加入: the first time ever, it opens 「見面之前」 (3 rules; the acknowledgement is stored server-side), then sends a join request (or joins directly when no approval is needed). The button becomes 「已送出 · 等主揪同意」. When approved: notification → `meal/:id`; names are revealed to members.
- Ineligible (full, women-only, school) → the button is disabled with the reason.
- As built (WP4.6): ineligible copy 已經滿了 / 限女生 / 限同校 / 已經結束 (`screens/meals/table-action.ts`); a declined request shows 「這次沒有加入」. The ⋯ button shows only for members. Hosts approve in 「想加入的人」 on the meal page (`MealRequests`).

### chengju · 成局 (over meal-chat)
- When at least 2 members have arrived at the place in the meal window (§11.2). Seats = the arrived members (creatures around the table with ✓). 「成局！」, 「{n} 人都到了 · {place}」, 「每人 +40 Bites」.
- 存團照 generates the group image (table plus creatures plus place plus date) client-side → save/share. 分享 shares it. Caption 「這次沒到也沒關係，下次一起！」.
- Shown once per arrived member (on next app open if missed). Late arrivals within the window are added and also get +40.
- Parity data (WP0.6): v5's fifth seat 凱文 is not one of `V5.PEOPLE`, so `seed:parity` seats the stranger 剛下課的番茄 (also a tomato) there. A 成局 parity test masks that seat's name or expects the seeded one.

## 3. People (9)

### ghost-card · 匿名食靈卡 (over map-home)
- `people.ghost(ghostId)`: daily alias, title, creature (species, colour, hat; no accessory for strangers), look line 「{species} · {colour}」, tags (their taste tags, 赴約 a/b, 同校 when both are verified at the same school).
- With an active intent visible to me: the coral strip 「想吃{food} · 到 {HH:MM} · 還差 {n} 人」, then 傳訊息 → `wave`. Caption 「見面約在店裡 · 對方答應後才看得到彼此的名字」.
- ⋯ → `ghost-report` (the `report-block` sheet over map-home, addressed by ghost id; the server resolves the user, lead 2026-12-07, WP3.4). Tapping the scrim closes.

### ghost-eat · 食靈吃東西
- The same card when the stranger is checked in at a place (eating pose) and has no intent: the sky tip 「對方沒開想約飯，現在不能邀請」 and no message button.

### wave · 第一次打招呼 (over map-home)
- To the ghost from the card: alias, 「想吃{food} · 到 {HH:MM}」. Text ≤ 80 chars with counter, prefilled 「嗨！我也想吃{food}，{HH:MM} 前一起嗎？」. Suggestions: 我也想吃{food}, 剛下課，一起吃？, 可以併桌嗎？.
- 送出訊息請求 → `requests.send` (§6) → back to the map with the toast 「已送出，等對方接受」. Limits and errors as in §6.

### intent · 想約飯 (over map-home)
- Preview at the top: my bubble over my creature on the real map snapshot, updating live: 「想吃{food} · 到 {HH:MM} · 還差 {n} 人」 (隨便 → 「想找人吃飯」).
- 想吃 chips (拉麵 便當 咖哩 小吃 甜的 隨便), 到幾點 wheel (from the next quarter hour to 22:45, 15 min steps), 還可以幾人 (1/2/3), 誰看得到 (附近的人 / 只有好友).
- 開始想約飯 → `intents.upsert` → back. When active: the same sheet with 更新 and 結束想約飯.
- No valid time left (night, or after 22:30): the button is disabled with 「今天太晚了，明天再約」 (lead, 2026-12-07, WP3.3).

### friends · 好友與邀請 — `/friends` (tab 約飯)
- Tabs 好友 / 邀請 {n} / 陌生訊息 {n}.
- **好友:** search 「用 ID 或手機號碼找朋友」 (exact @handle, or exact phone if that user allows it); suggestion cards 「你和 {name} 一起吃了 {place}」 + 加好友 (members of my 成局 meals in the last 7 days who aren't friends); 「好友 {n} 位」 list (title, 「一起吃過 {n} 次」 = shared 成局 meals) → `dm`. The QR button → `my-qr` (new: my code plus a scanner).
- **邀請:** meal invites to me with 「還剩 {h} 小時」 until the meal, the note, 好啊 (join) / 換個時間 (opens a DM with the host, prefilled 「可以換個時間嗎？」) / 不了，謝謝 (decline).
- **陌生訊息:** message requests: the sender's alias, 「附近 · 想吃{food}」, time, text. 接受 → DM, names revealed. 刪除 → silently removed (the sender isn't told). Caption 「接受前，對方看不到你的名字，也不知道你讀了」.

### dm · 私訊 — `/dm/:id`
- Header: creature plus name centred; above the name a 剛認識 tag while we've been connected < 7 days (user's v4 note).
- Plan card (white with leaf edge) when we share an upcoming decided meal: 「{place} · {day} {HH:MM}」, 「你和 {name} · {n} 人」, 出發, 分享行程 (Web Share of the plan text, e.g. to a safety contact).
- Sky tip 「有人要你加 LINE、轉帳或投資，先小心。可撥 165 反詐騙專線」 at the top for the first 3 days of a conversation.
- Realtime messages, read state (no read receipts on unaccepted requests), input ≤ 500 chars, location button (sky) → `precise`. ⋯ → report/block/mute.

### visibility · 誰看得到我 — `/visibility`
- Segmented control 匿名食靈 / 只算人數 / 隱身 → `me.setVisibility`. Preview of what others see: today's real alias plus my creature / the nearby count / the ghost icon.
- The three rule lines are the rules the server actually enforces (§3).
- 「隱私區域：家」 → `home-zone` (new: map with a draggable 300 m circle; set or clear). 分享精確位置 → `precise`.

### precise · 分享精確位置 (over visibility, or from chat)
- The 5 explanation lines as v5. 分享給誰: friend chips; friends < 24 h are disabled with the hint; max 10. 分享多久: 15 分鐘 / 1 小時 / 到飯局結束 (only when I'm in a meal today) / 8 小時.
- The consent checkbox is required every time; then 開始分享 → `precise.start`.
- 到飯局結束 is hidden until meals exist (Phase 4).
- While active: a banner on the map tab 「正在分享位置給 {names} · 剩 {m} 分 · 停止」. Recipients see my live position (§3.7).

### safety · 安全中心 — `/safety`
- 立刻隱身: one tap → hidden, stops precise shares, ends my intent (`safety.goInvisible`), with a confirmation toast and undo for 5 s.
- Emergency rows dial `tel:110`, `tel:113`, `tel:165`. The header shield opens the same emergency rows as a sheet.
- 安全聯絡人 (≤ 3): list, add, edit (name, phone) → `safety-contact` sheet (new). 「飯後沒回報會通知{name}」 appears only when D12 is enabled.
- 我的檢舉 (my reports with status) → `/safety/reports`; 封鎖名單 (list plus unblock) → `/safety/blocks`; 檢舉 → `/safety/reports` with the hint 「從對話或個人頁的 ⋯ 檢舉」, since a report needs a target (lead, 2026-12-07, WP3.8).
- Mobile layout groups five icon-led 見面安全守則, 安全聯絡人 with capacity count and an empty state, a quick SOS entry to the emergency-number sheet, three 安全管理 rows, and a 隱私保護 card with the current server visibility state. 「操作說明」 explains the existing go-invisible + undo behavior; emergency actions still dial the existing 110/113/165 numbers. The footer states SOS is not a substitute for emergency response.

## 4. Me (8)

### me · 個人 — `/me` (tab 個人)
- Profile summary shows creature, name, @handle, level, XP progress, friends, completed-meal and explored-place counts; edit profile opens `profile-edit`, 美食名片 opens `bitecard`.
- Bites balance and today's earnings open `bites`; food tracks include passport stamps and shortcuts to saved places and meal history. Visibility remains available as a compact row; gear opens settings. Remove duplicate 美食名片／換裝／安全中心 cards below visibility; show one 登出 button there and confirm with the in-app modal before `auth.logout`.
- 收藏店家 opens `/map-half?view=favorites`, backed by `places.favorites`, with real saved places and links to each place detail. 約飯紀錄 opens `/meals-home?scope=history` and shows past meals only. Friends search has a QR shortcut beside the search field; the QR screen copies the `@handle` beside the code.
- Meals home puts draft and history summary cards above the active-meal list. Draft summary resumes its saved state; history summary expands history. Each meal card shows its time, meeting point, chosen place or candidate count, member count/avatars and current state. Meal creation shows the three-step progress strip.

### bites · Bites
- Balance; 「今天已賺 {e} / 100」 plus bar (§12). Daily check-in: a 7-day strip (+10 ×6, +50 on day 7), 「連續第 {n} 天」, 簽到 +{n} → `bites.checkIn` (once per Taipei day), then disabled 「今天簽到了」.
- 「怎麼賺」 rows from the server's rules config (stamp +30 「一天最多 4 次」, 成局 +40 「每位到場的人」, first visit +20, comment +5, level up +100).
- 「換什麼 · 換裝」 preview → `wardrobe`. Caption 「Bites 不影響排行榜，也不能換現金」.

### bitecard · 美食名片
- Segmented 「我的 / {friend}」 (picker of friends) → shows that card. Card: creature, name, @handle, school, 「Lv.{n} {title}」, 3 taste tags, stats 印章 (counted stamps) / 料理 (distinct cuisines stamped) / 成局 (meals done).
- 分享月食記 generates this month's recap image client-side (stamps, top cuisine, meals) → share/save. Strangers can only ever see the taste tags (API-enforced).

### passport · 美食護照
- 「{town district}」 progress: distinct places stamped / active places in the town, plus bar; 「最近蓋的 {n} 家 · 還有 {m} 家在附近等你」.
- Stamp grid: recent stamps (food icon by cuisine), dashed empties to fill the row; tap → `map-place`. Paginates.
- 料理裝備: per cuisine 「{cuisine} {k}/3 · 解鎖 {hat}」 with butter bars (§12.6). Unlocked ones show 已解鎖.

### wardrobe · 換裝
- Preview of my creature with the picked combination. Tabs 種類 / 顏色 / 帽子 / 配件. 3-column grid from `wardrobe.catalog`: owned (已擁有 / 穿著中), Bites price, or the unlock condition with progress (「拉麵 2/3」).
- Tap an owned item to equip. Tap an unowned priced item to preview it, then 「用 {p} Bites 解鎖」 → `wardrobe.buy` (disabled if I can't afford it). Unlock-only items can't be bought.
- 完成 saves the equipment (`wardrobe.equip`) and goes back. Caption 「陌生人只看得到種類、顏色和帽子」.

### levelup · 升級
- Queued after a level-up event. Confetti, hopping creature, 「升級！」, 「Lv.{n} · {title}」, reward tags (+100 Bites, plus any item unlocked at this level). 去換裝 → `wardrobe`; 太好了 / 略過 → back.

### rank · 排行榜 — `/rank` (tab 排行榜)
- 店家榜 (`rank.places`): filter chips 本週熱門 / 一個人吃 / $150 內 / 宵夜; rows with medal 1–3 (gold, silver, bronze), cuisine tile, name, 「再訪 {r}%（{n} 人）· {cuisine}」 → `map-place`. Caption 「至少 10 人回訪才上榜 · Bites 不影響排名」. While the town has too little data: 「資料累積中」 plus the rating fallback (§13). Mock history fills it from day one.
- 餐客榜 (`rank.friends`): me and my friends by distinct places stamped this month; my row highlighted leaf. Caption 「只有好友看得到這個榜」.

### settings · 設定 — `/settings`
- 外觀 系統/淺色/深色 (local).
- The v5 「示範模式」 card becomes **示範資料** (`me.setMockVisible`, §20.4), caption 「店家、人和飯局都是示範用的」: the toggle shows or hides mock people and meals for me. Below it, always available while the mock world is on: 示範位置 (pick a town spot to stand in), 搖桿移動 (on-map joystick), 計時加快 ×1/×16 (`demo.*`, §18).
- Rows: 誰看得到我, 安全中心, 編輯個人資料 (new `profile-edit`: name, @handle, gender (optional, private), LINE ID (optional; shown only to people I've had a 成局 with), 驗證學校信箱 → `school-verify`), 通知 (push on/off), 手機號碼 (masked; changing the number is later), 連結 LINE／Google (link/unlink, D13), 隱私權政策 / 服務條款, 匯出我的資料, 刪除帳號 (confirm by typing 刪除).
- 登出 → `auth.logout` → `onboard-phone`.

## 5. Onboarding (5)

Five steps with the progress header; back works on each step. Signed-in users never see onboarding again.

### onboard-phone · 手機號碼
- +886 input (accepts 09xxxxxxxx or 9xxxxxxxx; validated). 傳送驗證碼 → `auth.requestOtp` (rate limits and messages per §1) → `onboard-code`.
- 「已綁定 LINE 或 Google？」 starts OAuth login (D13). It only works for linked accounts; otherwise 「這個帳號還沒綁定，請先用手機號碼登入」.
- Footer replacing 「僅限 18 歲以上」: 「僅限 18 歲以上 · 繼續即表示同意服務條款與隱私權政策」 with links (D11).

### onboard-code · 驗證碼
- 6 boxes over one `autocomplete="one-time-code"` input (WebOTP/iOS autofill). Auto-submit at 6 digits after 450 ms (v5 timing) → `auth.verifyOtp`.
- 「已傳到 +886 {phone}，5 分鐘內有效」. 「重新傳送（{s} 秒）」 counts down from 60, then becomes a link.
- Wrong code: shake, boxes reset, 「驗證碼不對，還可以試 {n} 次」. 自動填入 exists only in dev/demo builds (fills the dev code).
- Existing user → map. New user → `onboard-creature`.

### onboard-creature · 選你的食靈
- 「大家要怎麼叫你？」 name (1–10 chars). Species (6) and colour (6) pickers with the live preview and pop animation (both owned free from now on). The @handle is auto-generated (editable later).

### onboard-taste · 口味
- 「你是哪一派？」 pick up to 3 of the 10 taste tags (counter 「已選 {n}/3」) and a budget band. Both 略過 and 下一步 continue (tags may be empty).

### onboard-visible · 位置與可見度
- 開啟定位 triggers the browser permission prompt. When a fix arrives: 「你在 {town} 附近 / 要加入{short}的小鎮嗎？」 加入 → `me.joinTown`. When not near any town: 「附近還沒有小鎮，先加入{nearest} 逛逛？」 plus 「用示範位置逛{short}」 (§18).
- Visibility radio: 大概位置 (anon, recommended) / 只有好友 (count: others only count you) / 隱身 (hidden), with the live preview.
- 設定家的位置 → `home-zone`; 驗證學校信箱 → `school-verify`; 見面三守則 (static).
- 開始 → `me.completeOnboarding` → map.

## 6. The colours page

`colours` in the prototype is a design-system page, not an app screen. It belongs in the dev-only component gallery (`/__gallery`, WP0.3).

## 7. Screens v5 lacks (build from v5 components only)

Each uses existing classes and tokens and goes to the user for a look before the phase closes.

| id | What | Built from |
|---|---|---|
| `notifications` | Bell list: invites, requests, meal updates, stamps dried, level-ups; mark read | `page` + `rows` |
| `place-new` | 新增店家: 店名 / 吃什麼 / 在哪裡 (pin on a mini map; built as a centre pin over the shared map above the sheet, since there's no second WebGL context, lead 2026-12-06) / 價位 / 營業時間 / 一句介紹, then the 「是這家嗎？」 duplicate dialog | meal-new's question cards (`q-h` + answer pill) |
| `place-edit` | Edit name, cuisine, pin (≤ 50 m), price, hours (per-weekday wheel rows with 「每天一樣」), 歇業; plus 「最近修改」 history with 還原 for the creator | `page` + cards + wheel |
| `comments-list` | All comments on a place (creature + name or alias, date, 檢舉; 檢舉 arrives with comment moderation in WP5.2) | `page` + `rows` |
| `place-pin` | Move a place's pin (≤ 50 m ring) for `place-edit`, on the shared map (lead, 2026-12-06, WP2.2) | map overlay + centre pin |
| `photo-viewer` | Full-screen photo with uploader, date, 檢舉 / 刪除 | scrim + `modal` |
| `joystick` overlay | 示範位置's on-map joystick | round button style (`rb`) |
| `place-report` | 時間不對 / 已歇業 / 位置不對 / 其他 + note | `modal bot` + chips |
| `report-block` | Report (reason chips + note) and block, from any ⋯ | `modal bot` |
| `my-qr` | My QR code (signed friend token) + camera scanner | `page` + `card` |
| `profile-edit` | Name, @handle, gender, LINE ID, school | `page` + `field` rows |
| `home-zone` | Set or clear the 300 m home zone on a map (built over the shared map: centre-fixed 300 m circle at flat zoom 15.1, 設在這裡 / 清除; shots in `design/new-screens/home-zone.*.png`, WP3.2) | `page` + map + circle |
| `school-verify` | School email → 6-digit code → 🎓 同校 | onboarding styles |
| `safety-contact` | Add or edit a contact (name, phone) | `modal bot` |
| `stamp-comment` | 寫一句留言 (≤ 30 chars) | `modal bot` like `wave` |
| `place-picker` | Search and pick a place for a meal | `map-search` layout |
| `meal-menu` | Leave meal / cancel (host) / report | `modal bot` |
| `legal/privacy`, `legal/terms` | Policy pages | `page` |
| `delete-account` | Confirm deletion | `page` |
| States | Loading, empty, error, offline banner, location denied, WebGL missing, PWA install prompt, precise-share banner | `tip`, `card`, `pill` |
