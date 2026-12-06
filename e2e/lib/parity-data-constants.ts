/**
 * Values copied from `apps/server/src/seed/parity.ts`. `parity-data.test.ts`
 * re-reads that file and fails on drift, so the copies cannot go stale.
 */

/** Noon on Monday 2026-12-07 in Taipei, the instant the v5 prototype shows. */
export const PARITY_NOW_MS = Date.parse('2026-12-07T12:08:00+08:00');

/** 小晴's fixed position, near 校門口 / 實踐路. */
export const PARITY_ME_POSITION = { lat: 24.957228, lng: 121.240428 } as const;

/** 小晴's profile handle, used for the dev sign-in route. */
export const PARITY_ME_HANDLE = 'xiaoqing';
