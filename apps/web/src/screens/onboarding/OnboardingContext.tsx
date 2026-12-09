import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';

import type { BudgetBand, ColourKey, SpeciesKey, TasteTag, VisibilityMode } from '@bitemap/shared';

import type { PendingPhoneSignIn, PhoneAuthClient } from '../../auth/phoneAuthClient';

export interface CreatureChoice {
  displayName: string;
  species: SpeciesKey;
  colour: ColourKey;
}

export interface TasteChoice {
  tags: TasteTag[];
  budgetBand: BudgetBand;
}

export interface OnboardingState {
  /** Digits as typed/sent, e.g. `0912345678`, or `''` before the phone step. */
  phone: string;
  /** Server resend window start, used by the countdown. */
  resendAt: number | null;
  expiresAt: number | null;
  creature: CreatureChoice;
  taste: TasteChoice;
  visibility: VisibilityMode;
  /** The live Firebase client while this visit signs in through Firebase. */
  phoneAuthClient: PhoneAuthClient | null;
  /** The SMS attempt the code step confirms; null in OTP mode. */
  pendingSignIn: PendingPhoneSignIn | null;
  /** Background SMS send launched from the phone step; the code step shows it. */
  sendStatus: 'idle' | 'sending' | 'sent' | 'error';
  sendError: string | null;
  setPhone: (phone: string, window?: { resendAt: number; expiresAt: number }) => void;
  setCreature: (next: CreatureChoice) => void;
  setTaste: (next: TasteChoice) => void;
  setVisibility: (mode: VisibilityMode) => void;
  /** Stores (and disposes) the Firebase client; not serialised. */
  setPhoneAuthClient: (client: PhoneAuthClient | null) => void;
  setPendingSignIn: (pending: PendingPhoneSignIn | null) => void;
  setSendStatus: (status: 'idle' | 'sending' | 'sent' | 'error') => void;
  setSendError: (error: string | null) => void;
  setPendingSendPromise: (promise: Promise<PendingPhoneSignIn | null> | null) => void;
  awaitPendingSignIn: () => Promise<PendingPhoneSignIn | null>;
}

const OnboardingContext = createContext<OnboardingState | null>(null);

/** In-progress onboarding answers, shared by the five steps in one visit. */
export function OnboardingProvider({ children }: { children?: ReactNode }) {
  const [phone, setPhoneState] = useState('');
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [creature, setCreatureState] = useState<CreatureChoice>({
    displayName: '',
    species: 'pig',
    colour: 'orig',
  });
  const [taste, setTasteState] = useState<TasteChoice>({ tags: [], budgetBand: '100_200' });
  const [visibility, setVisibilityState] = useState<VisibilityMode>('anon');
  const [phoneAuthClient, setPhoneAuthClientState] = useState<PhoneAuthClient | null>(null);
  const [pendingSignIn, setPendingSignInState] = useState<PendingPhoneSignIn | null>(null);
  const [sendStatus, setSendStatusState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [sendError, setSendErrorState] = useState<string | null>(null);
  const phoneAuthClientRef = useRef<PhoneAuthClient | null>(null);
  const pendingSignInRef = useRef<PendingPhoneSignIn | null>(null);
  const pendingSendPromiseRef = useRef<Promise<PendingPhoneSignIn | null> | null>(null);

  const setPendingSignIn = useCallback((pending: PendingPhoneSignIn | null) => {
    pendingSignInRef.current = pending;
    setPendingSignInState(pending);
  }, []);

  const setSendStatus = useCallback(
    (status: 'idle' | 'sending' | 'sent' | 'error') => setSendStatusState(status),
    [],
  );
  const setSendError = useCallback((error: string | null) => setSendErrorState(error), []);
  const setPendingSendPromise = useCallback(
    (promise: Promise<PendingPhoneSignIn | null> | null) => {
      pendingSendPromiseRef.current = promise;
    },
    [],
  );
  const awaitPendingSignIn = useCallback(async (): Promise<PendingPhoneSignIn | null> => {
    if (pendingSignInRef.current !== null) return pendingSignInRef.current;
    const promise = pendingSendPromiseRef.current;
    if (promise === null) return null;
    try {
      return await promise;
    } catch {
      return null;
    }
  }, []);

  const setPhoneAuthClient = useCallback((next: PhoneAuthClient | null) => {
    const previous = phoneAuthClientRef.current;
    if (previous !== null && previous !== next) previous.dispose();
    phoneAuthClientRef.current = next;
    setPhoneAuthClientState(next);
  }, []);

  // Leaving onboarding ends the visit: drop the reCAPTCHA container with it.
  useEffect(
    () => () => {
      phoneAuthClientRef.current?.dispose();
      phoneAuthClientRef.current = null;
      pendingSignInRef.current = null;
      pendingSendPromiseRef.current = null;
    },
    [],
  );

  const setPhone = useCallback((next: string, window?: { resendAt: number; expiresAt: number }) => {
    setPhoneState(next);
    if (window) {
      setResendAt(window.resendAt);
      setExpiresAt(window.expiresAt);
    }
  }, []);

  const setCreature = useCallback((next: CreatureChoice) => setCreatureState(next), []);
  const setTaste = useCallback((next: TasteChoice) => setTasteState(next), []);
  const setVisibility = useCallback((mode: VisibilityMode) => setVisibilityState(mode), []);

  const value = useMemo<OnboardingState>(
    () => ({
      phone,
      resendAt,
      expiresAt,
      creature,
      taste,
      visibility,
      phoneAuthClient,
      pendingSignIn,
      sendStatus,
      sendError,
      setPhone,
      setCreature,
      setTaste,
      setVisibility,
      setPhoneAuthClient,
      setPendingSignIn,
      setSendStatus,
      setSendError,
      setPendingSendPromise,
      awaitPendingSignIn,
    }),
    [
      phone,
      resendAt,
      expiresAt,
      creature,
      taste,
      visibility,
      phoneAuthClient,
      pendingSignIn,
      sendStatus,
      sendError,
      setPhone,
      setCreature,
      setTaste,
      setVisibility,
      setPhoneAuthClient,
      setPendingSignIn,
      setSendStatus,
      setSendError,
      setPendingSendPromise,
      awaitPendingSignIn,
    ],
  );

  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding(): OnboardingState {
  const value = useContext(OnboardingContext);
  if (value === null) throw new Error('useOnboarding must be used inside <OnboardingProvider>');
  return value;
}
