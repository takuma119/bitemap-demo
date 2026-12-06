import type { ComponentType } from 'react';

import { DeleteAccountScreen } from './DeleteAccountScreen';
import { PrivacyPolicyScreen, TermsOfServiceScreen } from './LegalPage';
import { MeScreen } from './MeScreen';
import { ProfileEditScreen } from './ProfileEditScreen';
import { SettingsScreen } from './SettingsScreen';

export { LegalPage } from './LegalPage';

/** The me-area screens, keyed by their v5 / registry screen id. */
export const ME_SCREENS: Record<string, ComponentType> = {
  me: MeScreen,
  settings: SettingsScreen,
  'profile-edit': ProfileEditScreen,
  'delete-account': DeleteAccountScreen,
  'legal-privacy': PrivacyPolicyScreen,
  'legal-terms': TermsOfServiceScreen,
};
