/**
 * Client-side copy helpers for precise shares (`rules.md` §3.7): the map
 * banner, the visibility row subtitle and the recipient pin share one name
 * format so the same share reads the same everywhere.
 */
import type { PreciseMine } from '@bitemap/shared';

type PreciseTarget = PreciseMine['targets'][number];

/** 「阿哲、小美」, or 「阿哲、小美 等 3 人」 past two targets. */
export function preciseNames(targets: readonly PreciseTarget[]): string {
  const names = targets.map((target) => target.displayName);
  if (names.length <= 2) return names.join('、');
  return `${names.slice(0, 2).join('、')} 等 ${names.length} 人`;
}

/** Whole minutes left, never zero while the share is running. */
export function preciseMinutesLeft(endsAt: number, now: number): number {
  return Math.max(1, Math.ceil((endsAt - now) / 60_000));
}

/** 「剩 {m} 分」. */
export function preciseRemaining(endsAt: number, now: number): string {
  return `剩 ${preciseMinutesLeft(endsAt, now)} 分`;
}

/** 「正在分享位置給 {names} · 剩 {m} 分」. */
export function preciseShareCaption(mine: PreciseMine, now: number): string {
  return `正在分享位置給 ${preciseNames(mine.targets)} · ${preciseRemaining(mine.endsAt, now)}`;
}
