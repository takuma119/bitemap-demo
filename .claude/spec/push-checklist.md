# Real-device push and PWA checklist (for WP6.5)

Written by Claude for WP6.1 (2026-12-08). Run it after WP6.3 (public HTTPS hostname), on one iPhone (iOS 16.4+, Safari) and one Android phone (current Chrome). Tick each line or open a ticket with the device, OS version and a screenshot.

## Server setup (once, by the user)

- Generate VAPID keys: `pnpm --filter @bitemap/server vapid:keys` (prints a pair; nothing is written to disk).
- Put `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:` the user's address, or the site URL) in the server env (`~/.config/bitemap/env` or the systemd unit), never in the repo. Leave `PUSH_TRANSPORT` unset (it becomes `webpush` when both keys are set).
- Restart; `notifications.pushConfig` must return the public key (設定 → 通知 is no longer greyed out).

## iPhone (Safari, iOS 16.4+)

1. Open the HTTPS URL in Safari. 設定 → 通知 says 「加到主畫面後才能開啟通知」, and the install card explains 「點分享 → 加入主畫面」.
2. Share → 加入主畫面. The home-screen icon is the BiteMap creature on cream, not a screenshot; the name is BiteMap.
3. Open from the home screen: no Safari bars (standalone); the status bar area is not covered by app chrome.
4. Sign in (OTP), 設定 → 通知 → on → the iOS permission prompt appears → 允許. The toggle stays on after closing and reopening the app.
5. Close the app fully (swipe it away). From a second account (desktop browser), invite the phone's user to a meal → a notification 「{name} 邀你 {HH:MM} 吃飯」 arrives within ~30 s with the BiteMap icon.
6. Tap it → the app opens on that meal's invite, not on the map home.
7. With the app open and in front, send another invite → an in-app toast and bell dot, **no** system notification (the open tab suppresses push).
8. Send 3 DMs from the second account while the app is closed → the lock screen shows one BiteMap notification per conversation (later ones replace earlier ones), body 「{name}：{text}」. Tap → the DM.
9. Message request from a stranger (ghost) while closed → body exactly 「有人傳訊息給你」, no name or text.
10. 乾了叫我 on a dwelling stamp, close the app, wait 3 min near the place (or use 示範位置 ×16) → 「印章乾了！{place} +{n} Bites」.
11. 設定 → 通知 → off → send an invite while closed → nothing arrives.
12. Delete the home-screen app and reinstall → push is off until turned on again (old subscription is gone; the server drops it on the first `410`).

## Android (Chrome)

1. Open the HTTPS URL. Within a visit or two the install card 「把 BiteMap 加到主畫面」 appears on 通知 / 設定 → 安裝 → Chrome's install dialog → installed app icon (maskable: no white square around the creature).
2. ✕ on the card hides it for 14 days (reload: still hidden).
3. Repeat iPhone steps 4–11 in the installed app; also check push works in a normal Chrome tab without installing (Android allows it).
4. Notification shows the small monochrome badge icon in the status bar (not a white square).
5. Long-press the app icon → app info shows BiteMap's notification channel; turning it off in Android settings stops pushes, and turning BiteMap's toggle back on in 設定 doesn't crash.

## Both

- Airplane mode while the app is open → reload shows the cached app shell (or the offline banner), not the browser's dinosaur page.
- Ship a new build → reopening the installed app picks up the new version within one reload (the service worker isn't stuck on an old shell).
- No push payload shown anywhere contains a location, a phone number or a stranger's name.
- Map interactive in < 3 s on 4G from a cold start of the installed app (WP6.5 performance line).
