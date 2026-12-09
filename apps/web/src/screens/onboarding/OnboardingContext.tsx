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
  setPhone: (phone: string, window?: { resendAt: number; expiresAt: number }) => void;
  setCreature: (next: CreatureChoice) => void;
  setTaste: (next: TasteChoice) => void;
  setVisibility: (mode: VisibilityMode) => void;
  /** Stores (and disposes) the Firebase client; not serialised. */
  setPhoneAuthClient: (client: PhoneAuthClient | null) => void;
  setPendingSignIn: (pending: PendingPhoneSignIn | null) => void;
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
  const [pendingSignIn, setPendingSignIn] = useState<PendingPhoneSignIn | null>(null);
  const phoneAuthClientRef = useRef<PhoneAuthClient | null>(null);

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
      setPhone,
      setCreature,
      setTaste,
      setVisibility,
      setPhoneAuthClient,
      setPendingSignIn,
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
      setPhone,
      setCreature,
      setTaste,
      setVisibility,
      setPhoneAuthClient,
    ],
  );

  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding(): OnboardingState {
  const value = useContext(OnboardingContext);
  if (value === null) throw new Error('useOnboarding must be used inside <OnboardingProvider>');
  return value;
}
