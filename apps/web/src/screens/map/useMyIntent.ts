/**
 * My active 想約飯 intent (`intents.mine`). Plain fetch rather than the tRPC
 * hooks so the map chrome still renders in the shell's provider-free unit
 * tests; the intent sheet announces changes through a window event so the
 * pill and my map bubble refetch without a shared query client.
 */
import type { MyIntent } from '@bitemap/shared';
import { useEffect, useState } from 'react';

export const INTENT_CHANGED_EVENT = 'bm.intent-changed';

interface IntentEnvelope {
  result?: { data?: MyIntent | null };
}

export function announceIntentChanged(): void {
  window.dispatchEvent(new Event(INTENT_CHANGED_EVENT));
}

/**
 * The intent sheet unmounts on the way back to the map, so the map-home toast
 * it wants to show is queued here and taken once by the newly mounted sheet.
 */
let pendingToast: string | null = null;

export function queueIntentToast(text: string): void {
  pendingToast = text;
}

export function takeIntentToast(): string | null {
  const text = pendingToast;
  pendingToast = null;
  return text;
}

export function useMyIntent(enabled: boolean): MyIntent | null {
  const [intent, setIntent] = useState<MyIntent | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const load = (): void => {
      fetch('/api/trpc/intents.mine')
        .then(async (response) => {
          if (!response.ok) return null;
          const body = (await response.json()) as IntentEnvelope;
          return body.result?.data ?? null;
        })
        .then((data) => {
          if (alive) setIntent(data);
        })
        .catch(() => {
          if (alive) setIntent(null);
        });
    };
    load();
    window.addEventListener(INTENT_CHANGED_EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(INTENT_CHANGED_EVENT, load);
    };
  }, [enabled]);

  return enabled ? intent : null;
}
