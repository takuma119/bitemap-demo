import type { MockStatus } from '@bitemap/shared';

import type { DbHandle } from '../db';

export function mockStatus(
  h: DbHandle,
  opts: { mockWorld: boolean; driverMode: 'off' | 'manual' | 'auto'; driverRunning: boolean },
): MockStatus {
  void h;
  void opts;
  throw new Error('not implemented: mockStatus');
}
