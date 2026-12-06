/** User-facing copy for the contribution procedures' domain failures. */
import type { ContribError } from '@bitemap/shared';

const DEFAULT_MESSAGES: Record<ContribError | 'not-found', string> = {
  'outside-town': '這裡不在小鎮範圍內',
  'daily-limit': '今天新增的店家已達上限',
  'too-far': '一次最多移動 50 公尺',
  'not-allowed': '現在不能做這個動作',
  'stale-revert': '請先還原較新的修改',
  'already-reverted': '這筆修改已經還原了',
  'not-found': '找不到這家店',
  'spoof-off': '示範位置沒有開啟',
  'spoof-speed': '示範位置速度太快',
  'mock-world-off': '示範資料沒有開啟',
};

export function contribErrorMessage(
  error: unknown,
  overrides: Partial<Record<string, string>> = {},
): string {
  const message = error instanceof Error ? error.message : '';
  const override = overrides[message];
  if (override !== undefined) return override;
  return DEFAULT_MESSAGES[message as ContribError] ?? '發生錯誤，請再試一次';
}
