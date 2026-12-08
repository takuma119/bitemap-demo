import type { ComponentType } from 'react';

import { BiteCardScreen } from './BiteCardScreen';
import { BitesScreen } from './BitesScreen';
import { BlockListScreen } from './BlockListScreen';
import { DeleteAccountScreen } from './DeleteAccountScreen';
import { HomeZoneScreen } from './HomeZoneScreen';
import { PrivacyPolicyScreen, TermsOfServiceScreen } from './LegalPage';
import { LevelUpScreen } from './LevelUpScreen';
import { MeScreen } from './MeScreen';
import { MyReportsScreen } from './MyReportsScreen';
import { PassportScreen } from './PassportScreen';
import { PreciseScreen } from './PreciseScreen';
import { ProfileEditScreen } from './ProfileEditScreen';
import { SafetyScreen } from './SafetyScreen';
import { SettingsScreen } from './SettingsScreen';
import { VisibilityScreen } from './VisibilityScreen';
import { WardrobeScreen } from './WardrobeScreen';

export { LegalPage } from './LegalPage';
export { LevelUpWatcher } from './LevelUpWatcher';
export { SafetyContactScreen } from './SafetyContactScreen';
export { SafetyScreen } from './SafetyScreen';

/** The me-area screens, keyed by their v5 / registry screen id. */
export const ME_SCREENS: Record<string, ComponentType> = {
  me: MeScreen,
  bites: BitesScreen,
  bitecard: BiteCardScreen,
  passport: PassportScreen,
  levelup: LevelUpScreen,
  wardrobe: WardrobeScreen,
  settings: SettingsScreen,
  visibility: VisibilityScreen,
  'home-zone': HomeZoneScreen,
  'profile-edit': ProfileEditScreen,
  'delete-account': DeleteAccountScreen,
  'legal-privacy': PrivacyPolicyScreen,
  'legal-terms': TermsOfServiceScreen,
  safety: SafetyScreen,
  'safety-reports': MyReportsScreen,
  'safety-blocks': BlockListScreen,
};

/**
 * `me`-area overlays: they render over their base (`precise` over
 * `visibility`), so ScreenFrame draws the base and scrim around them.
 */
export const ME_OVERLAY_SCREENS: Record<string, ComponentType> = {
  precise: PreciseScreen,
};
