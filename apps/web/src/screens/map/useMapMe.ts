/**
 * The slice of `me.get` the map chrome shows (me-pill, bell dot, 誰看得到我).
 * Uses plain fetch rather than the tRPC hooks so the map chrome still renders
 * in the shell's provider-free unit tests; the profile call is skipped until
 * the public session query says someone is signed in (a 401 would log a
 * console error).
 */
import type { ColourKey, SpeciesKey, VisibilityMode } from '@bitemap/shared';
import { useEffect, useState } from 'react';

export interface MapMe {
  displayName: string;
  level: number;
  bitesBalance: number;
  species: SpeciesKey;
  colour: ColourKey;
  visibility: VisibilityMode;
  unread: { notifications: number };
}

export interface MapMeState {
  me: MapMe | null;
  /** False until the `me.get` fetch settles; always true when there is nothing to fetch. */
  loaded: boolean;
}

interface MeEnvelope {
  result?: { data?: MapMe };
}

export function useMapMe(enabled: boolean): MapMeState {
  const [state, setState] = useState<MapMeState>({ me: null, loaded: false });

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    fetch('/api/trpc/me.get', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = (await response.json()) as MeEnvelope;
        return body.result?.data ?? null;
      })
      .then((data) => {
        if (alive) setState({ me: data, loaded: true });
      })
      .catch(() => {
        if (alive) setState({ me: null, loaded: true });
      });
    return () => {
      alive = false;
    };
  }, [enabled]);

  return enabled ? state : { me: null, loaded: true };
}
