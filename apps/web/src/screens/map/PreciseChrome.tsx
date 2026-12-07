/**
 * Map chrome for precise shares (`screens.md` §3 map-home): my running share's
 * banner with 停止, and the 「{name} 在隱私區域」 chips for friends whose share
 * is inside their home zone. Parity captures keep this out.
 */
import { QueryClientContext, useMutation, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useState } from 'react';

import { useSession } from '../../app/useSession';
import { preciseShareCaption } from '../../lib/precise';
import { useTRPC } from '../../lib/trpc';
import { useLivePreciseShares, usePreciseShares } from '../../map/usePreciseShares';
import { isParity } from '../onboarding/parity';
import { Icon } from '../../ui';

/**
 * The frame's provider-free unit tests render a map without the app's data
 * providers; this chrome simply draws nothing there instead of throwing.
 */
export function PreciseChrome() {
  const client = useContext(QueryClientContext);
  if (client === undefined) return null;
  return <PreciseChromeLive />;
}

function PreciseChromeLive() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { session } = useSession();
  const enabled = session !== null && session.onboardingDone;
  const { mine, visible } = usePreciseShares(enabled);
  const live = useLivePreciseShares(visible);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const stop = useMutation(
    trpc.precise.stop.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.precise.active.queryKey() });
      },
    }),
  );

  if (isParity()) return null;

  const zones = live.filter((share) => share.privacyZone);

  return (
    <>
      {zones.length === 0 ? null : (
        <div className="fl bm-precise-zones">
          {zones.map((share) => (
            <span key={share.sharerId} className="pill bm-precise-zone">
              <Icon name="pin" className="ic-s" />
              {`${share.displayName} 在隱私區域`}
            </span>
          ))}
        </div>
      )}
      {mine === null ? null : (
        <div className="fl bm-precise-banner-wrap">
          <div className="bm-precise-banner" role="status">
            <span className="bm-precise-banner-tx">{preciseShareCaption(mine, now)}</span>
            <button
              type="button"
              className="b line sm"
              disabled={stop.isPending}
              onClick={() => stop.mutate()}
            >
              停止
            </button>
          </div>
        </div>
      )}
    </>
  );
}
