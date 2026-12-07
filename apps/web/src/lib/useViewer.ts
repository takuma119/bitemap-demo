/**
 * Who is looking at the app (WP4.3): a signed-in user, a LINE guest holding a
 * guest cookie, or nobody yet. The realtime stream and the meal screens both
 * need this distinction, since a guest sees one meal without a profile.
 */
import { useQuery } from '@tanstack/react-query';

import { useTRPC } from './trpc';

export type Viewer =
  | { kind: 'loading' }
  | { kind: 'user'; userId: string; onboardingDone: boolean }
  | { kind: 'guest'; mealId: string; nickname: string }
  | { kind: 'anon' };

/** Reads `auth.session` and `guest.session`; a guest only exists without a user. */
export function useViewer(): Viewer {
  const trpc = useTRPC();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const guest = useQuery({ ...trpc.guest.session.queryOptions(), retry: false });

  if (session.isPending || guest.isPending) return { kind: 'loading' };
  if (session.data != null) {
    return {
      kind: 'user',
      userId: session.data.userId,
      onboardingDone: session.data.onboardingDone,
    };
  }
  if (guest.data != null) {
    return { kind: 'guest', mealId: guest.data.mealId, nickname: guest.data.nickname };
  }
  return { kind: 'anon' };
}
