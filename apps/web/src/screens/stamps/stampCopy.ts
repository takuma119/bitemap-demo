/**
 * Copy and geometry shared by the arrival, stamp and stamp-dry screens.
 * Pure so the RTL tests can pin a server instant and read the same strings the
 * screens render (`screens.md` map-arrive / stamp / stamp-dry).
 */
import {
  formatHHMM,
  taipeiMinute,
  type StampsVisitGear,
  type StampsVisitRewards,
} from '@bitemap/shared';
import type { VisitMethod } from '@bitemap/shared';

/** `(serverNow − arrivedAt) / dwellMs`, clamped to 0…1. */
export function ringFraction(now: number, arrivedAt: number, dwellMs: number): number {
  if (dwellMs <= 0) return 1;
  const raw = (now - arrivedAt) / dwellMs;
  return Math.min(1, Math.max(0, raw));
}

/** The stroke offset for a ring of `circumference` that is `fraction` full. */
export function ringDashOffset(fraction: number, circumference: number): number {
  return circumference * (1 - Math.min(1, Math.max(0, fraction)));
}

/** The dwell copy's minute count; the ×16 demo dwell still reads 3. */
export function dwellMinutes(dwellMs: number): number {
  return Math.max(1, Math.round(dwellMs / 60_000));
}

export function arrivalStampcopy(dwellMs: number): string {
  return `待滿 ${dwellMinutes(dwellMs)} 分鐘，自動蓋章`;
}

/** 「抵達 · HH:MM」 in Taipei, from the server's arrival instant. */
export function formatArrival(arrivedAt: number): string {
  return formatHHMM(taipeiMinute(arrivedAt));
}

export function arrivalLine(arrivedAt: number): string {
  return `抵達 · ${formatArrival(arrivedAt)}`;
}

/** 「第一次來」 or 「第 n 次來」. */
export function visitNumberLabel(firstVisit: boolean, visitNumber: number): string {
  return firstVisit ? '第一次來' : `第 ${visitNumber} 次來`;
}

/** The auto/manual line under the stamp-dry title. */
export function stampDryLine(method: VisitMethod | null, placeName: string): string {
  return method === 'auto' ? '待滿 3 分鐘，自動幫你蓋好了' : `${placeName} · 已收進你的美食護照`;
}

/** The butter reward tag; null when there is no reward payload. */
export function stampRewardText(rewards: StampsVisitRewards | null): string | null {
  if (rewards === null) return null;
  if (rewards.stampCapped && rewards.stampBites === 0) return '今天的蓋章獎勵領完了';
  return `+${rewards.stampBites} Bites`;
}

/** 「第一次來 +20」 when that reward actually landed. */
export function firstVisitRewardText(rewards: StampsVisitRewards | null): string | null {
  if (rewards === null || rewards.firstVisitBites <= 0) return null;
  return `第一次來 +${rewards.firstVisitBites}`;
}

export interface GearStripNumbers {
  /** The place count the strip announces (this visit included when it will count). */
  n: number;
  /** The cuisine count shown against the hat's requirement. */
  k: number;
}

/**
 * The reward strip's numbers. While a first visit is still dwelling, this
 * place will be new, so the strip previews it as already counted; a revisit
 * (or a counted visit) uses the server's current totals.
 */
export function gearStripNumbers(
  gear: StampsVisitGear,
  distinctPlaces: number,
  dwelling: boolean,
  firstVisit: boolean,
): GearStripNumbers {
  const includeThisVisit = dwelling && firstVisit;
  return {
    n: includeThisVisit ? distinctPlaces + 1 : distinctPlaces,
    k: includeThisVisit ? gear.count + 1 : gear.count,
  };
}

/** The full butter strip line, or null when there is no gear preview. */
export function gearStripText(
  gear: StampsVisitGear | null,
  cuisineZh: string,
  distinctPlaces: number,
  dwelling: boolean,
  firstVisit: boolean,
): string | null {
  if (gear === null || gear.unlocked) return null;
  const { n, k } = gearStripNumbers(gear, distinctPlaces, dwelling, firstVisit);
  return `第 ${n} 家！${cuisineZh} ${k}/${gear.need} → 解鎖 ${gear.hatZh}`;
}
