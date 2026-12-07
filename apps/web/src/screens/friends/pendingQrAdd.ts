/**
 * The QR landing token (`/my-qr?add=…`) survives sign-in and onboarding in
 * sessionStorage, so the add can finish once an onboarded session exists.
 */
import { FRIEND_ERRORS } from '@bitemap/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';

const PENDING_QR_KEY = 'bm.qrAdd';

const QR_ERROR_COPY: readonly string[] = [
  FRIEND_ERRORS.QR_EXPIRED,
  FRIEND_ERRORS.QR_INVALID,
  FRIEND_ERRORS.QR_SELF,
];

export function rememberPendingQrAdd(token: string): void {
  try {
    window.sessionStorage.setItem(PENDING_QR_KEY, token);
  } catch {
    // Storage blocked: the landing effect still adds for this visit.
  }
}

export function readPendingQrAdd(): string | null {
  try {
    return window.sessionStorage.getItem(PENDING_QR_KEY);
  } catch {
    return null;
  }
}

export function clearPendingQrAdd(): void {
  try {
    window.sessionStorage.removeItem(PENDING_QR_KEY);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

/** The toast copy for a rejected QR token (QR_* errors only). */
export function qrErrorMessage(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  if (typeof message === 'string' && QR_ERROR_COPY.includes(message)) return message;
  return FRIEND_ERRORS.QR_INVALID;
}

/**
 * Finishes a pending QR add after a first-run onboarding. Mounted once by the
 * app shell, it does nothing until there is an onboarded session and a stored
 * token; success lands on 好友 with the toast.
 */
export function PendingQrAdd(): null {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const add = useMutation(trpc.friends.addByQr.mutationOptions());
  const fired = useRef(false);
  const ready = session.data != null && session.data.onboardingDone;

  useEffect(() => {
    if (!ready || fired.current) return;
    const token = readPendingQrAdd();
    if (token === null) return;
    fired.current = true;
    clearPendingQrAdd();
    add.mutate(
      { token },
      {
        onSuccess: (data) => {
          void navigate('/friends', {
            replace: true,
            state: { toast: `已和 ${data.user.displayName} 成為好友` },
          });
        },
        onError: (error) => {
          void navigate('/friends', { state: { toast: qrErrorMessage(error) } });
        },
      },
    );
  }, [add, navigate, ready]);

  return null;
}
