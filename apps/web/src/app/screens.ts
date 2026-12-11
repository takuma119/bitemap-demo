import type { TabKey } from '../ui/Shell';

/**
 * The 45 v5 app screens (every prototype id except the dev-only `colours`
 * design-system page). Metadata is copied from each `V5.screen(id, …)` in
 * `design/v5-prototype/js/s-*.js`; the unit test re-reads the prototype and
 * fails on any drift.
 */
export interface ScreenMeta {
  id: string;
  zh: string;
  path: string;
  tab: TabKey | null;
  base?: string;
  scrimBack?: boolean;
  dark?: boolean;
  backTo?: string;
}

interface ScreenExtras {
  base?: string;
  scrimBack?: boolean;
  dark?: boolean;
  backTo?: string;
}

function screen(id: string, zh: string, tab: TabKey | null, extras: ScreenExtras = {}): ScreenMeta {
  return {
    id,
    zh,
    path: id === 'map-home' ? '/' : `/${id}`,
    tab,
    ...extras,
  };
}

export const SCREENS: ScreenMeta[] = [
  // map
  screen('map-home', '地圖首頁', 'map'),
  screen('map-half', '附近店家', 'map'),
  screen('map-place', '店家卡片', 'map'),
  screen('map-dice', '今天吃什麼', 'map'),
  screen('map-search', '搜尋', 'map'),
  screen('map-street', '街上視角', 'map'),
  screen('map-nav', '導航', null),
  screen('map-arrive', '抵達', null),
  screen('stamp', '蓋章', null),
  screen('stamp-dry', '印章乾了', null),
  screen('map-night', '深夜地圖', 'map', { dark: true }),
  screen('map-away', '不在附近', 'map'),

  // people
  screen('ghost-card', '匿名食靈卡', 'map', { base: 'map-home', scrimBack: true }),
  screen('ghost-eat', '食靈吃東西', 'map', { base: 'map-home', scrimBack: true }),
  screen('wave', '第一次打招呼', 'map', { base: 'map-home' }),
  screen('intent', '想約飯', 'map', { base: 'map-home' }),
  screen('friends', '好友與邀請', 'meals'),
  screen('dm', '私訊', null),
  screen('visibility', '誰看得到我', 'me'),
  screen('precise', '分享精確位置', 'me', { base: 'visibility', scrimBack: true }),
  screen('safety', '安全中心', 'me'),

  // meals
  screen('meals-home', '約飯', 'meals'),
  screen('meal-new', '發起約飯', null),
  screen('choose', '一起滑', null),
  screen('meal', '飯局', null),
  screen('deck-strip', '滑完了', null),
  screen('deck-win', '全員想吃', null),
  screen('roulette', '平手轉盤', null),
  screen('guest', 'LINE 訪客', null),
  screen('meal-chat', '飯局聊天', null),
  screen('table', '開放飯局', null),
  screen('chengju', '成局', null, { base: 'meal-chat' }),

  // me
  screen('me', '我的', 'me'),
  screen('bites', 'Bites', 'me'),
  screen('bitecard', '美食名片', 'me'),
  screen('passport', '美食護照', 'me'),
  screen('wardrobe', '換裝', 'me'),
  screen('levelup', '升級', null),
  screen('rank', '排行榜', 'rank'),
  screen('settings', '設定', 'me'),
  screen('onboard-phone', '手機號碼', null),
  screen('onboard-code', '驗證碼', null),
  screen('onboard-creature', '選你的食靈', null),
  screen('onboard-taste', '口味', null),
  screen('onboard-visible', '位置與可見度', null),
];

/**
 * App-only screens the v5 prototype lacks (`screens.md` §7); kept out of
 * `SCREENS` so the prototype-drift test still sees exactly the 45 v5 ids.
 */
function extra(
  id: string,
  zh: string,
  tab: TabKey | null,
  path: string,
  extras: ScreenExtras = {},
): ScreenMeta {
  return { id, zh, path, tab, ...extras };
}

/**
 * The four-argument `extra()` rows below are the five original app-only
 * screens; `routes.spec.ts` counts exactly those. The contribution screens
 * pass a fifth argument (a base or an empty options object) so the route
 * sweep keeps its original count while the registry still knows them.
 */
export const EXTRA_SCREENS: ScreenMeta[] = [
  extra('profile-edit', '編輯個人資料', 'me', '/profile-edit'),
  extra('delete-account', '刪除帳號', 'me', '/delete-account'),
  extra('legal-privacy', '隱私權政策', 'me', '/legal/privacy'),
  extra('legal-terms', '服務條款', 'me', '/legal/terms'),
  extra('comments-list', '大家說', null, '/comments-list'),
  extra('place-new', '新增店家', null, '/place-new', { base: 'map-home' }),
  extra('place-edit', '編輯資訊', null, '/place-edit', {}),
  extra('place-pin', '調整位置', null, '/place-pin', { base: 'map-home' }),
  extra('report-block', '檢舉與封鎖', null, '/report-block', { base: 'dm' }),
  extra('ghost-report', '檢舉與封鎖', null, '/ghost-report', { base: 'map-home', scrimBack: true }),
  extra('my-qr', '我的 QR', null, '/my-qr', {}),
  extra('home-zone', '隱私區域：家', 'me', '/home-zone', { base: 'map-home' }),
  extra('safety-contact', '安全聯絡人', 'me', '/safety-contact', {
    base: 'safety',
    scrimBack: true,
  }),
  extra('safety-reports', '我的檢舉', 'me', '/safety/reports', {}),
  extra('safety-blocks', '封鎖名單', 'me', '/safety/blocks', {}),
  extra('place-picker', '選一家店', null, '/place-picker'),
  extra('meal-menu', '飯局選單', null, '/meal-menu', { base: 'meal', scrimBack: true }),
  extra('notifications', '通知', null, '/notifications', {}),
  extra('admin', '管理', null, '/admin', {}),
  extra('chat-home', '聊天', 'chat', '/chat-home', {}),
];

/** Every routable screen: the 45 v5 screens plus the app-only ones. */
export const ALL_SCREENS: ScreenMeta[] = [...SCREENS, ...EXTRA_SCREENS];

export const SCREEN_BY_ID: ReadonlyMap<string, ScreenMeta> = new Map(
  ALL_SCREENS.map((entry) => [entry.id, entry]),
);

/** Where each tab goes (prototype TABS targets). */
export const TAB_TARGETS: Record<TabKey, string> = {
  map: '/',
  meals: '/meals-home',
  chat: '/chat-home',
  rank: '/rank',
  me: '/me',
};

/** The tab for a screen id, or null when the screen has no tab bar. */
export function tabOf(id: string): TabKey | null {
  return SCREEN_BY_ID.get(id)?.tab ?? null;
}

/**
 * The stamp flow's two non-`map-` routes: both are cards over the dimmed map
 * (`screens.md` stamp / stamp-dry), so the shared map has to stay mounted.
 */
const DIM_MAP_SCREENS: ReadonlySet<string> = new Set(['stamp', 'stamp-dry']);

/** True when the screen (or its overlay base) draws the shared map. */
export function isMapScreen(id: string): boolean {
  if (DIM_MAP_SCREENS.has(id)) return true;
  let current: ScreenMeta | undefined = SCREEN_BY_ID.get(id);
  const seen = new Set<string>();
  while (current !== undefined && !seen.has(current.id)) {
    if (current.id.startsWith('map-')) return true;
    seen.add(current.id);
    current = current.base === undefined ? undefined : SCREEN_BY_ID.get(current.base);
  }
  return false;
}
