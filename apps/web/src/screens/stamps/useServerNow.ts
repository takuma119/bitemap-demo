/**
 * A server-clock instant that animates the dwell ring: one state update per
 * animation frame (or one per second under reduced motion), always cleaned up.
 */
import { useEffect, useState } from 'react';

import { serverNow } from '../../lib/clock-samples';

export function useServerNow(reducedMotion: boolean): number {
  const [now, setNow] = useState(() => serverNow());

  useEffect(() => {
    if (reducedMotion) {
      const timer = window.setInterval(() => setNow(serverNow()), 1_000);
      return () => window.clearInterval(timer);
    }
    let frame = 0;
    const tick = (): void => {
      setNow(serverNow());
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [reducedMotion]);

  return now;
}
