import {
  ADMIN_ERRORS,
  REPORT_KINDS,
  type AdminErrorCode,
  type AdminTargetKind,
  type MockStatus,
} from '@bitemap/shared';

export const ADMIN_ERROR_ZH: Record<AdminErrorCode, string> = {
  [ADMIN_ERRORS['not-found']]: '找不到目標資料',
  [ADMIN_ERRORS['cannot-ban-admin']]: '不能停權管理員',
  [ADMIN_ERRORS['cannot-ban-self']]: '不能停權自己',
  [ADMIN_ERRORS['not-banned']]: '使用者目前不是停權狀態',
  [ADMIN_ERRORS['same-place']]: '不能合併同一家店',
  [ADMIN_ERRORS['place-not-active']]: '店家狀態無法執行此操作',
  [ADMIN_ERRORS['not-hidden']]: '目標目前不是隱藏狀態',
};

export function adminErrorMessage(error: unknown, fallback = '操作失敗，請再試一次'): string {
  let raw = '';
  if (typeof error === 'string') {
    raw = error;
  } else if (typeof error === 'object' && error !== null && 'message' in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string') raw = msg;
  }
  if (raw in ADMIN_ERROR_ZH) {
    return ADMIN_ERROR_ZH[raw as AdminErrorCode];
  }
  return fallback;
}

export const REPORT_REASON_ZH: Record<string, string> = {
  ...Object.fromEntries(REPORT_KINDS.map((entry) => [entry.key, entry.zh])),
  harass: '騷擾',
  scam: '詐騙',
  inappropriate: '不當內容',
  impersonation: '冒充他人',
  other: '其他',
};

export const TARGET_KIND_ZH: Record<AdminTargetKind, string> = {
  place: '店家',
  photo: '照片',
  comment: '留言',
  user: '使用者',
  message: '訊息',
  meal: '飯局',
};

export type MockCountKey = keyof MockStatus['counts'];

export const MOCK_COUNT_LABELS: ReadonlyArray<{ key: MockCountKey; label: string }> = [
  { key: 'users', label: '使用者' },
  { key: 'places', label: '店家' },
  { key: 'visits', label: '造訪' },
  { key: 'meals', label: '飯局' },
  { key: 'intents', label: '想約飯' },
  { key: 'conversations', label: '對話' },
  { key: 'messages', label: '訊息' },
  { key: 'friendships', label: '好友' },
];

export function formatRelativeTime(ts: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return '剛剛';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小時前`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} 天前`;
}

export function sumMoved(moved: Record<string, number>): number {
  return Object.values(moved).reduce((acc, n) => acc + n, 0);
}
