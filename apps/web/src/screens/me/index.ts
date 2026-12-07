import type { ComponentType } from 'react';

import { DeleteAccountScreen } from './DeleteAccountScreen';
import { HomeZoneScreen } from './HomeZoneScreen';
import { PrivacyPolicyScreen, TermsOfServiceScreen } from './LegalPage';
import { MeScreen } from './MeScreen';
import { ProfileEditScreen } from './ProfileEditScreen';
import { SettingsScreen } from './SettingsScreen';
import { VisibilityScreen } from './VisibilityScreen';

export { LegalPage } from './LegalPage';

/** The me-area screens, keyed by their v5 / registry screen id. */
export const ME_SCREENS: Record<string, ComponentType> = {
  me: MeScreen,
  settings: SettingsScreen,
  visibility: VisibilityScreen,
  'home-zone': HomeZoneScreen,
  'profile-edit': ProfileEditScreen,
  'delete-account': DeleteAccountScreen,
  'legal-privacy': PrivacyPolicyScreen,
  'legal-terms': TermsOfServiceScreen,
};
