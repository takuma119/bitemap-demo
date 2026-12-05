# Design system (from v5)

The prototype in `design/v5-prototype/` is the authority. This file indexes what to take from it and adds what a real app needs: the map look, creature composition and states v5 never drew.

## 1. Source files

- `css/phone.css`: all tokens (`:root` light; `.phone.dark` night) and every component style. Port the tokens verbatim into `tokens.css` (`.dark` instead of `.phone.dark`) and port component CSS faithfully. Keep v5 class names so markup reads like the prototype; new classes get a `bm-` prefix.
- `js/kit.js`: component markup builders (`V5.page`, `rb`, `face`, `lbl`, `pal`, `tf` tile, `bang`, `waitDots`, `coin`, `mePill`, `sheetSearch`, `wheel` + `mountWheel`) and the icon paths (`P`, 50 stroke icons on a 24 px grid, stroke 1.9).
- `js/s-system.js`: the colour system page. It explains each colour's job with live examples.
- The review bench (`index.html` inline styles, `js/shell.js`) is **not** app design.

## 2. Colour: one job per colour

| Colour | Token | Job |
|---|---|---|
| Coral (番茄紅) | `--c-coral` #C9452D fill (white text); `--c-coral-hi` #EF6448 dots, rings, pins | Eat together now: the one main button per page, people who want to eat, the 滑選中 state, stamp ink, unread badges |
| Leaf (葉綠) | `--c-leaf` #2A8956 | "It's on": open, decided, arrived ✓, toggles, my position, the active tab |
| Butter (奶油黃) | `--c-butter` #F2C14E, `--c-butter-deep` | Rewards: Bites, levels, unlocks, 成局 |
| Sky (天空藍) | `--c-sky` #3A80AE | Privacy and tips: who can see me, location sharing, hints, safety rules |
| Ink (墨色) | `--c-ink` #152B32 | What you picked and where you're walking: selected chips and options, 出發, the nav card, secondary buttons |

- Every colour has `-soft`, `-line` and `-text` variants; dark mode has its own values (v3 night palette). Use tokens only, never raw hex in components.
- Cuisine tints `--t-ramen … --t-moon` colour place tiles so lists don't look alike.
- Meal state shows on the card's left edge: `st-choose` coral, `st-decided` leaf, `st-done` butter, `st-invite` coral.
- Page `--c-bg` #F2ECE2 (warm paper), cards white with a **hairline border** (`--c-line`), one level of nesting at most, shadows subtle.

## 3. Type

- UI: `--f-ui` = "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", system-ui. Display lines and numbers: `--f-disp` = "Huninn", then the UI stack. Self-host Huninn 400 and Noto Sans TC 400/500/700.
- Sizes and weights per class in `phone.css` (`.big-t`, `.hd-t`, `.sec-t`, `.lab`, `.cap` …).
- **Bang rule:** a centred title ending in a full-width ！ or ？ is shifted right by `.21em` (`transform: translateX(.21em)`, never a negative margin). Applies to 蓋章！, 印章乾了！, 成局！, 就吃 X！, 全員想吃！, 升級！.

## 4. Components (port each; all appear in the prototype)

- **Shell:** page (header with back / title / right slot, scroll area, sticky foot); tab bar (4 tabs; the 約飯 badge); safe-area top band; sheets (`sheet`, `.half`, `.place`, `.srch`, `.notab`, handle); modals (`modal bot`, `.tall`, `.fit`, `anim-up`); scrim (click-to-close only where v5 allows).
- **Controls:**
  - Buttons `b` (coral, ink, leaf, line, sm, full) and round buttons `rb`.
  - Chips: single-select (`data-one`) and multi; `chip sm`; `open` chip.
  - Segmented `seg`; toggle `tog`; radio; checkbox `chk`; field / input with prefix; OTP boxes; inputbar (location sky, send coral); quick-reply `sugg`.
- **Wheel picker:** 36 px rows, 5 visible (180 px) or 3 (108 px, `.c3`); value settles 70 ms after scrolling stops; tap a row to scroll to it; snap; the picked row is a soft band (no beige block).
- **Content:** card (+ `tight`, `flat`, `st-*`); row (tile, text, end slot, chevron); tile (cuisine tint; sizes m, l); tag (coral, leaf, solid-leaf, butter, sky, ink, line); badges (`bdg`, `bdg flat`); pill (sky, coral); tip (sky); inset; progress bars (`prog`, butter, coral); ring (SVG progress); medal (gold, silver, bronze); coin; faces stack; me-pill; wait-dots.
- **Map overlays:** label `lbl` (food icon + name + open dot; `.sel` selected), bubble (title, sub-line, faces, tag), `pal` creature marker (with `me` leaf ring, `shadow`), name pill, `say` bubble, route chip, nav card, spot ring (dice).
- **Feature components:** deck (`dk-*`: front and back cards, stamps 想吃 / 不想吃, hero, facts, why, hint bar, progress, teach hand); roulette (`rl-*`); arrival ring (`arr-*`); stamp (`splat`, `stool`); 成局 table (`cj-*`); passport grid; wardrobe grid; level-up confetti; onboarding steps and poster.

## 5. Creatures (食靈)

- **Source art:** `assets/creatures/*.svg`, 256×256. One rig: `g.cr-rig > g.cr-body`. The body is a species path with a two-stop radial gradient, plus species details (e.g. the bun's pleats), feet, eyes, cheeks and mouth; extra groups `cr-bowl` (eat), `cr-zz` (sleep) and `cr-steam`. States animate by root class: `cr-a-walk` (bob 1.05 s + sway), `cr-a-eat` (chew 0.52 s + bowl lift), `cr-a-sleep` (breathe 3.4 s, closed eyes, drifting zz), `cr-a-hop` (0.9 s).
- **Build a parametric `<Creature species colour state hat acc size/>`** that composes SVG from extracted parts. Don't ship 82 fixed files.
  - **Colour palettes:** per species × colour, the gradient stops plus detail-stroke and feet colours. Extract them from the `*-{colour}-idle.svg` files; the manifest lists 6 colours with display hex.
  - **States:** idle, walk, eat, sleep (and hop for celebrations). `anon` files equal idle, so strangers use idle with their own colours.
  - **Hats (6) and accessories (11)** exist only on the pig. Extract each as a layer by diffing `pig-base-idle-hat-*.svg` / `-acc-*.svg` against the plain pig. Place them on other species with a per-species anchor table (head top, hand point) measured from each body path. Deliver a contact sheet (6 species × 6 hats × 3 accessories) as PNG for the user's review.
  - **Centring:** centre on the visual bounds of body + hat, not the 256 box (user's v4 note: 「center the character in the circle」).
- Steam variants (`pig-base-idle-steam-1..5`) are unused in v1.

## 6. Food icons

`assets/icons/`: bento, breakfast, coffee, dessert, drink, hotpot, japanese, korean, latenight, noodles, open, ramen, snack. Cuisine → icon: ramen→ramen, noodles→noodles, bento→bento, curry→japanese, breakfast→breakfast, dessert→dessert, drink→drink, coffee→coffee, snack→snack, late night→latenight; hotpot and korean are extra cuisines for mapping (`kit.js` `ICON_ALIAS`, `catId`).

## 7. The map look (new: v5 used painted plates)

- **Goal:** the real map should read like v5's `town-day` and `night3` scenes (`assets/bg/*.jpg`). A calm paper diorama under the v5 overlays.
- **Light style:** land `--c-bg`; roads white with `--c-line` casing and generous widths; buildings `fill-extrusion` in warm cream, with a slightly darker side via the extrusion vertical gradient, heights × 0.6 (toy-low); parks `--t-bento`; water `--c-mapsky`; sparse street names in `--c-ink-2` with a paper halo; no POI icons (BiteMap draws its own labels); no transit clutter.
- **Night style:** the dark tokens (land `#192125`, roads `#2C383D`, buildings slate, water `#172C39`, labels `#9EB0B2`). Used for dark theme and forced on `map-night`.
- **Cameras** (MapLibre; touch rotate and pitch off on browse maps):

| Preset | Zoom | Pitch | Bearing | Used by |
|---|---|---|---|---|
| browse (diorama) | 18.2 | 50° | 0 | map-home, half, place, dice, search, night |
| street | 19.6 | 72° | toward the place | zoom past ~19 on a browse map |
| nav | 19.2 | 65° | heading | map-nav (player ~70% down the screen) |
| away | 14.8 | 35° | 0 | map-away |

- **Overlay sizes** (at 394 px width): me 60 px with leaf ring; ghosts 40 px bobbing (staggered delays 0.37 s); friends 46 px plus name pill; labels per `.lbl`; bubbles per `.bubble`. Collapsed sheet height 141 px; floating pills at top 58 / 122 px and above the sheet (v5 positions).
- **Optional later polish (WP6.8):** 3D toy stalls and trees through a three.js custom layer, matching the v2/v3 scene style.

## 8. Motion (numbers from v5; keep them)

- **Deck:** drag rotation = dx/16 deg; hint lights at |dx| > 45 px; fly-off at |dx| > 90 px → translateX(±520 px) rotate(±22°), opacity 0, 320 ms `cubic-bezier(.5,0,.75,.4)`; next card after 280 ms; snap back 320 ms `cubic-bezier(.2,.9,.3,1.25)`; stamps fade with |dx|/90; teach animation until first touch or 6.6 s.
- **Dice:** 12 hops over 2.2 s starting at 100 ms (≈183 ms each); result at ≈ 2.56 s with three pops; card rises.
- **Roulette:** countdown 3 s (ring linear), strip W 140 / GAP 10 / landing index 15, 3.6 s easeOutQuart `1−(1−t)^4`, blur when moving > 7 px/frame (≤ 3 px), pointer tick per card, winner +700 ms, burst of 16 particles.
- **Arrival ring:** circumference 326.7, updated every 120 ms. **Stamp:** splat + stool drop (CSS in `phone.css`).
- **Ambient:** ghost bob; say bubbles first at 1.4 s, every 6.5 s, shown 3.2 s; wait-dots; hop (0.12 s stagger); confetti; `popin`; `anim-up`.
- **Wheel:** 36 px rows, 70 ms settle. **OTP:** advance 450 ms after the 6th digit.
- `prefers-reduced-motion`: deck flies without rotation, dice and roulette jump to the result, and confetti and bob are off.

## 9. The user's review rules (v4 → v5, `data/old.json`; still binding)

- 成局 card = v2 exactly (round table, turning plates, creatures hopping with ✓).
- Deck: swiping is the control (no big buttons), the gesture is taught on the first card, the card is centred, info is laid out like a ticket.
- deck-strip: 「等 X 滑完」 ends with animated dots.
- dm: 剛認識 above the name; name and creature centred in the title bar.
- intent: 「地圖上會這樣顯示」 at the top; the time wheel sits straight on the sheet, iOS-style; the coral bubble must not blend into the background.
- map-arrive: v3 layout; the button works at once; the stamp counts after 3 min (auto).
- map-away and map-night: v3 (night colours). map-nav: v2 exactly. precise: v2 exactly (colours v5). safety: v3 exactly.
- map-dice: faint cuisine tint behind the icon. map-half: 今日精選 as horizontal cards; no empty strip above the tabs.
- map-place: one 20 px edge for all sheet content; 時間不對 underlined. map-search: hairlines between sections; no stray text by 店家. map-street: other stalls' bubbles visible.
- me: creature centred in the circle. meal: coral left edge on the state card; picked chips ink. meal-chat: the plan band contrasts with the title (white band). meals-home: unread count on the right, same row as 滑選中.
- Onboarding: no birth year; three-line headline (今天吃什麼 / 跟誰吃 / 一起決定) with the creature asking 「餓了嗎？」; the taste title 「你是哪一派？」.
- Settings: 登出 at the bottom. Stamp: no countdown digits. Roulette: say what's coming (countdown) and give the spin weight.
- General (the user's words, paraphrased): colours must carry meaning; cards must not blend into the page or each other.

## 10. New screens

Compose only from §4 components and §2 tokens. One coral action at most. Sky for privacy and safety content. Bang for 「！」 titles. Show each new screen to the user before its phase closes.

Patterns for the contribution and mock-world UI (`rules.md` §18, §20–21; screens in `screens.md` §7):
- **Rating:** 「★4.6（1,284）」 as a muted ink line in the place sheet and on choose/deck cards. Never coral, leaf or butter (those colours have other jobs), and never the word "Google".
- **Crowd tags:** `tag line` chips with the count (「一個人吃 OK · 12」). My own vote shows as an ink-filled tag (picked = ink). Tags under 3 votes appear only in the vote sheet.
- **Contributor and freshness lines:** 「由{name}新增」 and 「營業時間 · {n} 天前確認」 are small muted lines; 「營業時間正確」 / 「時間不對」 / 「編輯資訊」 are underlined text links, not buttons.
- **place-new:** meal-new's question cards (`q-h` plus answer pill), one question per card, with the single coral 「新增店家」 at the foot. The 在哪裡 card shows a map preview with a fixed centre pin (the map moves under it, like v5's meeting-point picker). The duplicate dialog is a `modal bot` with candidate rows (tile, name, distance, 「是這家」) and a line button 「都不是，新增」.
- **Hours editor:** a 「每天一樣」 toggle on top; then 7 rows (一 … 日), each with a 休息 toggle and open/close `.c3` wheels in 30-minute steps; a 「不確定」 chip clears the hours.
- **Photos:** a 3-tile row in the place sheet. Uploading shows a ring on the new tile; a failure shows a sky tip with 重試. The viewer is a dark scrim with a `modal fit` caption (uploader, date, 檢舉 / 刪除).
- **示範位置:** the sky pill on the map plus a 56 px joystick in round-button style (knob 24 px, travel 28 px), bottom-left above the sheet; the rim means run.

## 11. Layout

- Design width 394 (height 853). Supports 360–430 px. Desktop ≥ 600 px: a centred column at phone width.
- Safe areas: top band `max(env(safe-area-inset-top), 12px)` on phones; the tab bar respects the bottom inset.
- Light/dark: system / light / dark from settings (stored locally); `map-night` forces dark.
