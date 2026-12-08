const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function taipeiDayIndex(ms: number): number {
  return Math.floor((ms + TAIPEI_OFFSET_MS) / DAY_MS);
}

function taipeiMonthDay(ms: number): { month: number; day: number } {
  const d = new Date(ms + TAIPEI_OFFSET_MS);
  return { month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/**
 * Formats a notification timestamp relative to `now` in Asia/Taipei:
 * - < 60 s: 剛剛
 * - < 60 min: {n} 分鐘前
 * - same Taipei calendar day: {n} 小時前
 * - yesterday in Taipei: 昨天
 * - older: {M}月{D}日
 */
export function formatNotificationTime(createdAt: number, now: number): string {
  const diffMs = Math.max(0, now - createdAt);
  if (diffMs < 60_000) return '剛剛';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} 分鐘前`;

  const dayDiff = taipeiDayIndex(now) - taipeiDayIndex(createdAt);
  if (dayDiff <= 0) {
    return `${Math.max(1, Math.floor(diffMs / 3_600_000))} 小時前`;
  }
  if (dayDiff === 1) return '昨天';

  const { month, day } = taipeiMonthDay(createdAt);
  return `${month}月${day}日`;
}
