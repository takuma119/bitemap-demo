import { normalizePhone, type VisibilityMode } from '@bitemap/shared';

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

/** The stored E.164 becomes the national 「0912 345 678」. */
export function formatSafetyPhone(phone: string): string {
  const e164 = normalizePhone(phone) ?? phone;
  if (!e164.startsWith('+8869') || e164.length !== 13) return phone;
  const national = `0${e164.slice(4)}`;
  return `${national.slice(0, 4)} ${national.slice(4, 7)} ${national.slice(7)}`;
}
