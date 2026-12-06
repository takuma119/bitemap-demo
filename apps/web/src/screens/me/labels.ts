import type { VisibilityMode } from '@bitemap/shared';

/** The 誰看得到我 labels from `VISIBILITY_MODES`. */
export function visibilityLabel(mode: VisibilityMode): string {
  switch (mode) {
    case 'anon':
      return '匿名食靈';
    case 'count':
      return '只算人數';
    case 'hidden':
      return '隱身';
  }
}
