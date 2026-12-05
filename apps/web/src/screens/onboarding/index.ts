import type { ComponentType } from 'react';

import { OnboardCodeScreen } from './OnboardCodeScreen';
import { OnboardCreatureScreen } from './OnboardCreatureScreen';
import { OnboardPhoneScreen } from './OnboardPhoneScreen';
import { OnboardTasteScreen } from './OnboardTasteScreen';
import { OnboardVisibleScreen } from './OnboardVisibleScreen';

export { OnboardingProvider } from './OnboardingContext';
export { OnboardingHeader } from './OnboardingHeader';

/** The five real onboarding screens, keyed by their v5 screen id. */
export const ONBOARDING_SCREENS: Record<string, ComponentType> = {
  'onboard-phone': OnboardPhoneScreen,
  'onboard-code': OnboardCodeScreen,
  'onboard-creature': OnboardCreatureScreen,
  'onboard-taste': OnboardTasteScreen,
  'onboard-visible': OnboardVisibleScreen,
};
